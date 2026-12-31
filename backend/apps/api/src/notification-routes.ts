import type { FastifyInstance } from 'fastify';
import { localPushOwner, PushFailure, type DeviceRegistry } from '@it-notifier/application';
import { deviceLabels, type DeviceLabel } from '@it-notifier/contracts';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function fields(input: unknown, keys: string[]) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== keys.length ||
    !keys.every(k => Object.hasOwn(input, k))) throw new PushFailure(400);
  return input as Record<string, unknown>;
}
function text(value: unknown, format: RegExp = uuid) {
  if (typeof value !== 'string' || !format.test(value)) throw new PushFailure(400);
  return value;
}

const previewOrigin = 'http://127.0.0.1:4173';
const privateOrigin = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.home\.arpa$/;
const prefix = '/api/v1/notifications/';

export function notificationOrigin(env: Readonly<Record<string, string | undefined>>, port: number) {
  const preview = env.PUSH_PREVIEW === 'yes';
  const origin = env.PUSH_PRIVATE_ORIGIN;
  if (env.PUSH_API_ENABLED !== 'yes' && !preview && !origin) return undefined;
  if (env.PUSH_API_ENABLED !== 'yes' || port !== 41838 || preview === Boolean(origin) ||
    (origin && !privateOrigin.test(origin))) throw new Error('Invalid push origin.');
  return preview ? previewOrigin : origin;
}

export function notificationActions(store: DeviceRegistry, owner: string) {
  return {
    config: async (input: unknown) => {
      fields(input, []);
      return { publicKey: store.publicKey, resourceAlerts: store.resourceAlerts === true };
    },
    device: async (input: unknown) => ({
      device: await store.device(owner, text(fields(input, ['id']).id)),
    }),
    'device-summary': async (input: unknown) => {
      const { id } = fields(input, ['id']);
      const rows = await store.summary(owner, id === null ? null : text(id));
      return { devices: rows.map(({ label, state, marker, current }) => ({ label, state, marker, current })) };
    },
    register: async (input: unknown) => {
      const body = fields(input, ['id', 'label', 'subscription']);
      const sub = fields(body.subscription, ['endpoint', 'keys']);
      const keys = fields(sub.keys, ['auth', 'p256dh']);
      if (!deviceLabels.includes(body.label as DeviceLabel)) throw new PushFailure(400);
      return {
        id: await store.register(owner, text(body.id), body.label as DeviceLabel, {
          endpoint: text(sub.endpoint, /^https:\/\/[^\s]{1,2040}$/),
          keys: { auth: text(keys.auth, /^[\w-]{22}$/), p256dh: text(keys.p256dh, /^[\w-]{87}$/) },
        })
      };
    },
    preferences: async (input: unknown) => {
      const { id, enabled } = fields(input, ['id', 'enabled']);
      if (typeof enabled !== 'boolean') throw new PushFailure(400);
      if (!await store.change(owner, text(id), enabled ? 'active' : 'disabled')) throw new PushFailure(404);
      return { ok: true };
    },
    remove: async (input: unknown) => {
      if (!await store.change(owner, text(fields(input, ['id']).id), 'removed')) throw new PushFailure(404);
      return { ok: true };
    },
    test: async (input: unknown) => {
      const { id, testId } = fields(input, ['id', 'testId']);
      return { id: await store.test(owner, text(id), text(testId)) };
    },
    details: async (input: unknown) => {
      const { deviceId, id } = fields(input, ['deviceId', 'id']);
      const result = await store.detail(owner, text(deviceId), text(id));
      if (!result) throw new PushFailure(404);
      return result;
    },
  };
}

// Single-user development surface. Network isolation is essential because
// non-browser clients can supply arbitrary Origin headers and device IDs.
export function notificationRoutes(app: FastifyInstance, store: DeviceRegistry, origin: string) {
  if (origin !== previewOrigin && !privateOrigin.test(origin)) throw new Error('Invalid push origin.');
  const actions = notificationActions(store, localPushOwner);
  for (const [path, action] of Object.entries(actions)) {
    const url = prefix + path;
    app.register(async routes => {
      routes.addHook('onRequest', async (req, reply) => {
        if (req.raw.url !== url) return reply.code(404).send({ error: 'not-found' });
        if (req.raw.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== '127.0.0.1:41838' ||
          req.headers.origin !== origin || req.headers.authorization || req.headers.cookie) {
          return reply.code(403).send({ error: 'forbidden' });
        }
        // The preview uses two ports on the same site. The private HTTPS proxy uses one origin.
        if (['register', 'preferences', 'remove', 'test'].includes(path) &&
          req.headers['sec-fetch-site'] !== (origin === previewOrigin ? 'same-site' : 'same-origin')) {
          return reply.code(403).send({ error: 'forbidden' });
        }
        reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin');
      });
      routes.options(url, async (req, reply) => {
        if (req.headers['access-control-request-method'] !== 'POST' ||
          req.headers['access-control-request-headers']?.toLowerCase() !== 'content-type') return reply.code(403).send();
        return reply.header('Access-Control-Allow-Headers', 'Content-Type')
          .header('Access-Control-Allow-Methods', 'POST').code(204).send();
      });
      routes.post(url, { bodyLimit: 4096 }, async (req, reply) => {
        if (req.headers['transfer-encoding'] || req.headers['content-type']?.split(';')[0] !== 'application/json') {
          return reply.code(400).send({ error: 'invalid-request' });
        }
        try { return await action(req.body); }
        catch (error) {
          return reply.code(error instanceof PushFailure ? error.status : 503).send({ error: 'notification-request-failed' });
        }
      });
    });
  }
}
