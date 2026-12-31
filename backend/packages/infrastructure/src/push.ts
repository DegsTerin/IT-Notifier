import { resourceInventory, resourceScope, localPushOwner, PushFailure, type DeviceRegistry, type DeliveryQueue } from '@it-notifier/application';
import { deviceLabels, pushEvents, pushIcons, sources, type DeliveryDetail, type PushType } from '@it-notifier/contracts';
import type { RuntimeEnvironment } from './runtime-config.js';
import { connectionOptions, assertCleanEnvironment } from './connection-policy.js';
import { guardedQueries } from './postgres.js';
import { publicPoint, pushVault, webPushSender } from './push-transport.js';

type Purpose = 'api' | 'worker';
const signatures = {
  summary: ['uuid'], device: ['uuid'], register: ['uuid', 'text', 'text', 'text', 'text'], change: ['uuid', 'text'], test: ['uuid', 'uuid'], detail: ['uuid', 'uuid'],
  claim: [], open: ['uuid', 'uuid'], finish: ['uuid', 'uuid', 'text', 'integer', 'integer'],
};
type Method = keyof typeof signatures;
type Call = (name: Method, args?: unknown[]) => Promise<unknown>;
type Vault = ReturnType<typeof pushVault>;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export function pushTarget(env: RuntimeEnvironment, purpose: Purpose) {
  const actor = 'n02_test_push_' + purpose;
  const scope = env.PUSH_SCOPE_ID ?? '';
  const cluster = env.N02_TEST_SYSTEM_ID ?? '';
  const owner = localPushOwner;
  const enabled = purpose === 'api' ? env.PUSH_API_ENABLED === 'yes' :
    env.PUSH_DISPATCH_ENABLED === 'true' || env.PUSH_DISPATCH_ENABLED === 'yes';
  if (env.RUNTIME_PROFILE !== 'isolated-test' || !enabled ||
    !/^[1-9][0-9]{0,19}$/.test(cluster) ||
    !/^[a-z0-9][a-z0-9._-]{0,62}$/.test(scope)) throw new Error('Push development access denied.');
  const options = connectionOptions(env.PUSH_DATABASE_URL ?? '', env);
  if (options.host !== '127.0.0.1' || options.port === 5432 || options.user !== actor ||
    !/^it_notifier_test_n02_[a-z0-9_]+$/.test(options.database)) throw new Error('Invalid push target.');
  return { options, scope, owner, actor, cluster };
}

async function storage(env: RuntimeEnvironment, purpose: Purpose) {
  const { options, scope, owner, actor, cluster } = pushTarget(env, purpose);
  const vault = pushVault(env.PUSH_ENCRYPTION_KEY ?? '', env.PUSH_INDEX_KEY ?? '', env.PUSH_KEY_VERSION ?? '');
  const { Pool } = await import('pg');
  const pool = new Pool({
    ...options, max: 4, connectionTimeoutMillis: 2000, statement_timeout: 3000,
    query_timeout: 4000, idle_in_transaction_session_timeout: 5000
  });
  pool.on('error', () => console.error('push.pool_error'));
  const withClient = guardedQueries(pool);
  const call: Call = async (name, args = []) => {
    const worker = ['claim', 'open', 'finish'].includes(name);
    if ((purpose === 'worker') !== worker || signatures[name].length !== args.length) throw new PushFailure(403);
    assertCleanEnvironment(env);
    return withClient(async query => {
      await query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const identity = await query(`SELECT session_user AS actor,current_user AS principal,current_database() AS db,
        inet_server_port() AS port, host(inet_server_addr()) AS address,current_setting('cluster_name') AS cluster`);
      const row = identity.rows[0];
      if (row?.actor !== actor || row.principal !== actor || row.db !== options.database ||
        row.address !== '127.0.0.1' || row.port !== options.port || row.cluster !== cluster) throw new PushFailure(403);
      const params = ['text', 'text', ...signatures[name]].map((type, i) => '$' + (i + 1) + '::' + type).join(',');
      const reply = await query('SELECT n02_test.push_' + name + '(' + params + ') AS result', [scope, owner, ...args]);
      if (reply.rowCount !== 1 || (await query('COMMIT')).command !== 'COMMIT') throw new Error('Unconfirmed push operation.');
      return reply.rows[0].result;
    }).catch(error => {
      const code = (error as { code?: string })?.code;
      if (code === 'P0101') throw new PushFailure(429);
      if (code === 'P0002') throw new PushFailure(404);
      if (code === '23505') throw new PushFailure(409);
      throw new Error('Push storage unavailable.');
    });
  };
  return { call, vault, scope, owner, close: () => pool.end() };
}

function validType(value: PushType) {
  return value === 'test' || pushEvents.includes(value);
}
function describe(detail: { type: PushType; state: DeliveryDetail['state']; source?: string; identity?: { environmentId: string; targetId: string } }): DeliveryDetail {
  const { type, state, identity } = detail;
  if (!validType(type) || !['queued', 'sending', 'accepted', 'cancelled', 'failed'].includes(state)) throw new Error();
  const item = resourceInventory.catalogue.find(d => d.environment === identity?.environmentId && d.id === identity.targetId);
  const source = sources.find(s => s === detail.source);
  const description = type === 'test' ? 'Test notification' :
    source ?? (item ? [item.environment, item.name, item.source].join(' · ') : 'Monitoring event');
  return { type, state, description };
}

export function deviceRegistry(call: Call, vault: Vault, scope: string, owner: string, publicKey: string): DeviceRegistry {
  function authorise(subject: string) {
    if (subject !== owner) throw new PushFailure(403);
  }
  return {
    publicKey,
    resourceAlerts: scope === resourceScope,
    async summary(subject, id) {
      authorise(subject);
      const rows = await call('summary', [id]);
      if (!Array.isArray(rows) || rows.length > 20) throw new Error('Invalid device summary.');
      return rows.map(({ label, state, marker, current }) => {
        if (!deviceLabels.includes(label) || !['active', 'disabled', 'expired'].includes(state) ||
          typeof marker !== 'string' || !/^[a-f0-9]{6}$/.test(marker) || typeof current !== 'boolean') {
          throw new Error('Invalid device summary.');
        }
        return { label, state, marker, current };
      });
    },
    async device(subject, id) {
      authorise(subject);
      const data = await call('device', [id]) as Awaited<ReturnType<DeviceRegistry['device']>>;
      if (data === null) return null;
      if (data.id !== id || !deviceLabels.includes(data.label) ||
        !['active', 'disabled', 'expired'].includes(data.state)) throw new Error();
      return { id, label: data.label, state: data.state };
    },
    async register(subject, id, label, subscription) {
      authorise(subject);
      const { hash, material, sealed } = vault.seal(scope, owner, subscription);
      const registered = await call('register', [id, label, hash, material, sealed]);
      if (typeof registered !== 'string' || !uuid.test(registered)) throw new Error('Invalid registration.');
      return registered;
    },
    async change(subject, id, state) {
      authorise(subject);
      return await call('change', [id, state]) === true;
    },
    async test(subject, id, testId) {
      authorise(subject);
      const delivery = await call('test', [id, testId]);
      if (typeof delivery !== 'string' || !uuid.test(delivery)) throw new Error('Invalid delivery.');
      return delivery;
    },
    async detail(subject, deviceId, id) {
      authorise(subject);
      const data = await call('detail', [deviceId, id]);
      return data ? describe(data as Parameters<typeof describe>[0]) : null;
    },
  };
}

export function deliveryQueue(call: Call, vault: Vault, scope: string, owner: string): DeliveryQueue {
  return {
    async claim() {
      const claims = await call('claim');
      if (!Array.isArray(claims) || claims.length > 20 ||
        claims.some(c => !uuid.test(c.id) || !uuid.test(c.token) ||
          !Number.isInteger(c.attempt) || c.attempt < 1 || c.attempt > 5) ||
        new Set(claims.map(c => c.id)).size !== claims.length) throw new Error('Invalid push claims.');
      return claims;
    },
    async open({ id, token }) {
      const data = await call('open', [id, token]) as { hash: string; sealed: string; type: PushType; ttl: number; icon?: unknown } | null;
      if (!data) return null;
      if (!validType(data.type) || !Number.isInteger(data.ttl) || data.ttl < 1) throw new Error();
      const icon = pushIcons.find(name => name === data.icon);
      return { subscription: vault.open(scope, owner, data.hash, data.sealed), type: data.type, ttl: data.ttl,
        ...(icon && data.type !== 'test' ? {icon} : {}) };
    },
    async finish({ id, token }, { outcome, status, delay }) {
      return await call('finish', [id, token, outcome, status ?? null, delay ?? 0]) === true;
    },
  };
}

export async function openPushApi(env: RuntimeEnvironment) {
  if (env.PUSH_VAPID_PRIVATE_KEY) throw new Error('Private VAPID key forbidden in API.');
  const publicKey = publicPoint(env.PUSH_VAPID_PUBLIC_KEY ?? '');
  const { call, vault, scope, owner, close } = await storage(env, 'api');
  return { registry: deviceRegistry(call, vault, scope, owner, publicKey), close };
}

export async function openPushWorker(env: RuntimeEnvironment) {
  pushTarget(env, 'worker');
  const send = webPushSender(env.PUSH_VAPID_PUBLIC_KEY ?? '', env.PUSH_VAPID_PRIVATE_KEY ?? '', env.PUSH_VAPID_SUBJECT ?? '');
  const { call, vault, scope, owner, close } = await storage(env, 'worker');
  return { queue: deliveryQueue(call, vault, scope, owner), send, close };
}
