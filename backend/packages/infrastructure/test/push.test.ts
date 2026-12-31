import { pushIcons, catalogue, sources } from '@it-notifier/contracts';
import { presentationCode } from '@it-notifier/application';
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ECDH } from 'node:crypto';
import { pushTarget, deviceRegistry, deliveryQueue } from '../src/push.js';
import { pushVault, wirePayload, allowedAddress, checkSubscription, retrySeconds, validVapidContact } from '../src/push-transport.js';

// The standard P-256 generator is public test data. No VAPID credentials are created.
const point = ECDH.convertKey(Buffer.from('036b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296', 'hex'),
  'prime256v1').toString('base64url');
const subscription = { endpoint: 'https://web.push.apple.com/fake', keys: { auth: Buffer.alloc(16).toString('base64url'), p256dh: point } };
const vault = pushVault(Buffer.alloc(32, 1).toString('base64url'), Buffer.alloc(32, 2).toString('base64url'), 'v1');
const env = {
  RUNTIME_PROFILE: 'isolated-test', PUSH_DISPATCH_ENABLED: 'yes', PUSH_SCOPE_ID: 'demo',
  N02_TEST_SYSTEM_ID: '123', PUSH_DATABASE_URL: 'postgres://n02_test_push_worker:fixture@127.0.0.1:55432/it_notifier_test_n02_fixture?sslmode=disable'
};

it('permits a public HTTPS contact without credentials or query data for VAPID', () => {
  expect(validVapidContact('mailto:operator@example.org')).toBe(true);
  expect(validVapidContact('https://example.org/contact')).toBe(true);
  for (const value of ['','http://example.org/','https://private@example.org/','https://example.org/?id=private',
    'https://example.org/#data']) expect(validVapidContact(value)).toBe(false);
});

it('restricts the dispatcher to its own explicit isolated identity', () => {
  expect(pushTarget(env, 'worker')).toMatchObject({ scope: 'demo', owner: 'local' });
  expect(pushTarget({ ...env, PUSH_DISPATCH_ENABLED: 'true' }, 'worker').actor).toBe('n02_test_push_worker');
  expect(() => pushTarget({ ...env, PUSH_DISPATCH_ENABLED: 'false' }, 'worker')).toThrow();
  expect(pushTarget({ ...env, GITHUB_ALLOWED_USER_ID: '42' }, 'worker').owner).toBe('local');
  for (const patch of [{ RUNTIME_PROFILE: 'persistent-local' }, { PUSH_DISPATCH_ENABLED: '' }, { PGHOST: 'other' },
  ...['5432', 'it_notifier', 'n02_test_push_api'].map((v, i) => ({
    PUSH_DATABASE_URL: env.PUSH_DATABASE_URL.replace(
      ['55432', 'it_notifier_test_n02_fixture', 'n02_test_push_worker'][i]!, v)
  }))]) {
    expect(() => pushTarget({ ...env, ...patch }, 'worker')).toThrow();
  }
  expect(() => pushTarget({ ...env, PUSH_API_ENABLED: 'yes' }, 'api')).toThrow();
});

it('seals with fresh nonces and binds ciphertext to the owner, scope and endpoint', () => {
  const one = vault.seal('scope', '42', subscription);
  const two = vault.seal('scope', '42', subscription);
  expect(one.hash).toBe(two.hash);
  expect(one.material).toBe(two.material);
  expect(one.sealed).not.toBe(two.sealed);
  expect(one.sealed).not.toContain(subscription.endpoint);
  expect(vault.open('scope', '42', one.hash, one.sealed)).toEqual(subscription);
  expect(() => vault.open('scope', '43', one.hash, one.sealed)).toThrow();
  expect(() => vault.open('other', '42', one.hash, one.sealed)).toThrow();
  expect(() => vault.open('scope', '42', 'other', one.sealed)).toThrow();
  expect(() => vault.open('scope', '42', one.hash, one.sealed.slice(0, -5))).toThrow();
});
it('keeps other storage partitions and raw subscription data outside the storage port', async () => {
  const call = vi.fn(async (..._args: unknown[]) => '0b054f37-92c1-42ca-a64f-b1c6e7683e46');
  const api = deviceRegistry(call, vault, 'scope', '42', point);
  await expect(api.summary('43', null)).rejects.toMatchObject({ status: 403 });
  await expect(api.device('43', 'id')).rejects.toMatchObject({ status: 403 });
  await expect(api.register('43', 'id', 'Web browser', subscription)).rejects.toMatchObject({ status: 403 });
  await expect(api.test('43', 'id', 'test')).rejects.toMatchObject({ status: 403 });
  await expect(api.change('43', 'id', 'removed')).rejects.toMatchObject({ status: 403 });
  await expect(api.detail('43', 'device', 'id')).rejects.toMatchObject({ status: 403 });
  expect(call).not.toHaveBeenCalled();
  await api.register('42', 'id', 'Web browser', subscription);
  const values = JSON.stringify(call.mock.calls);
  for (const fragment of [subscription.endpoint, point, subscription.keys.auth]) expect(values).not.toContain(fragment);
  expect(api).not.toHaveProperty('claim');
});
it('separates delivery authority from registration and checks the claim token', async () => {
  const row = vault.seal('scope', '42', subscription);
  const call = vi.fn(async (..._args: unknown[]) => ({ ...row, type: 'test', ttl: 120 }));
  const queue = deliveryQueue(call, vault, 'scope', '42');
  expect(await queue.open({ id: 'id', token: 'token', attempt: 1 })).toEqual({ subscription, type: 'test', ttl: 120 });
  expect(call).toHaveBeenCalledWith('open', ['id', 'token']);
  expect(queue).not.toHaveProperty('register');
});
it.each(['http://fcm.googleapis.com/a', 'https://127.0.0.1/x', 'https://web.push.apple.com.attacker.invalid/x',
  'https://evil@web.push.apple.com/x', 'https://web.push.apple.com:8000/x', 'https://localhost/x'])(
    'rejects unauthorised provider %s', endpoint => expect(() => checkSubscription({ ...subscription, endpoint })).toThrow());
it('blocks local DNS results and bounds retry hints', () => {
  for (const address of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '192.168.1.1']) expect(allowedAddress(address, 4)).toBe(false);
  for (const address of ['::1', 'fc00::1', '::ffff:7f00:1']) expect(allowedAddress(address, 6)).toBe(false);
  expect(allowedAddress('8.8.8.8', 4)).toBe(true);
  expect(retrySeconds('1500')).toBe(900);
  expect(retrySeconds('Thu, 01 Jan 1970 00:02:00 GMT', 0)).toBe(120);
});
const sql = readFileSync(new URL('../../../migrations/010_web_push_delivery.sql', import.meta.url), 'utf8');
it('statically ties incident deliveries to the six immutable Outbox event types', () => {
  expect(sql).toContain('FOREIGN KEY (scope_id,event_id) REFERENCES notification_outbox');
  expect(sql).toContain('UNIQUE (scope_id,event_id,device_id)');
  expect(sql).toContain('CHECK ((event_id IS NULL) <> (test_id IS NULL))');
  expect(sql).toContain('o.evaluation_sequence>s.after_sequence');
  expect(sql.match(/'(incident|source)\.\w+'/g)).toHaveLength(6);
  expect(sql).not.toMatch(/(UPDATE|INSERT INTO|DELETE FROM) notification_outbox|CREATE ROLE|\bGRANT\b/i);
});
it('statically fences claims, expiration, retries and privileged entry points', () => {
  expect(sql).toContain('FOR UPDATE OF q SKIP LOCKED');
  expect(sql).toMatch(/claim_id=p_claim[\s\S]*lease_until>clock_timestamp/);
  expect(sql).toContain('generation=d.generation');
  expect(sql).toContain('d.attempts<5');
  expect(sql).toContain("created_at>clock_timestamp()-interval '1 minute'");
  expect(sql.match(/REVOKE ALL ON FUNCTION push_/g)).toHaveLength(10);
  expect(sql.match(/SECURITY DEFINER/g)).toHaveLength(9);
  expect(sql.match(/PERFORM push_require\(/g)).toHaveLength(9);
  expect(sql.trimEnd().endsWith('COMMIT;')).toBe(true);
});

it('passes an actual N01 transition through the delivery adapter without revealing its internal identity', async () => {
  const { initialIncidentState } = await import('@it-notifier/domain');
  const { evaluateIncidents, pushDispatcher } = await import('@it-notifier/application');
  const source = { sourceId: 'prometheus', kind: 'checks' } as const;
  const identity = { environmentId: 'ubuntu-wsl2', targetId: 'node-exporter', conditionType: 'availability' };
  const batch = (status: 'CLEAR' | 'CRITICAL') => ({
    expectedSources: [source], observations: [{
      ...source, availability: 'AVAILABLE' as const, evidence: [{ identity, status }],
    }]
  });
  const baseline = evaluateIncidents(initialIncidentState(), batch('CLEAR'), 100);
  expect(baseline.events).toEqual([]);
  const decision = evaluateIncidents(baseline.nextState, batch('CRITICAL'), 200);
  expect(decision.events).toHaveLength(1);
  const event = decision.events[0]!;
  const claim = { id: '0b054f37-92c1-42ca-a64f-b1c6e7683e46', token: '0d351af5-5993-446e-b09c-315a453c403b', attempt: 1 };
  const sealed = vault.seal('lab', '42', subscription);
  // Only the SQL boundary and transport are simulated.
  const call = vi.fn(async (method: string, _args?: unknown[]) => {
    if (method === 'claim') return [claim];
    if (method === 'open') return { ...sealed, type: event.type, ttl: 100 };
    if (method === 'finish') return true;
    throw new Error();
  });
  const queue = deliveryQueue(call, vault, 'lab', '42');
  const send = vi.fn(async () => ({ status: 201, retryAfter: 0 }));
  const dispatcher = pushDispatcher(queue, send, () => { throw new Error(); });
  await dispatcher.tick();
  expect(send).toHaveBeenCalledWith({ subscription, type: 'incident.critical', ttl: 100 },
    { id: claim.id, type: 'incident.critical', severity: 'CRITICAL', version: 1 });
  expect(call).toHaveBeenLastCalledWith('finish', [claim.id, claim.token, 'accepted', 201, 0]);
});

it('prepares encrypted Web Push bytes offline without VAPID signing credentials or a network request', async () => {
  const { generateRequestDetails } = await import('web-push');
  const payload = JSON.stringify({ type: 'test', version: 1, id: '00112233-4455-6677-8899-aabbccddeeff' });
  const request = generateRequestDetails(subscription, payload, {
    contentEncoding: 'aes128gcm', TTL: 900, topic: '00112233445566778899aabbccddeeff',
  });
  expect(request.headers['Content-Encoding']).toBe('aes128gcm');
  expect(request.body.includes(payload)).toBe(false);
  expect(request.body.length).toBeGreaterThan(payload.length);
});

it('rejects duplicate claim IDs and non-opaque identifiers before a send', async () => {
  const row = { id: '0b054f37-92c1-42ca-a64f-b1c6e7683e46', token: '0d351af5-5993-446e-b09c-315a453c403b', attempt: 1 };
  for (const claims of [[row, row], [{ ...row, id: 'internal-machine-name' }], [{ ...row, attempt: 6 }]]) {
    const queue = deliveryQueue(async () => claims, vault, 'lab', '42');
    await expect(queue.claim()).rejects.toThrow('Invalid push claims');
  }
});

it('limits lookups to one installation and binds details to its delivery', async () => {
  const call = vi.fn(async (..._args: unknown[]): Promise<unknown> => null);
  const api = deviceRegistry(call, vault, 'scope', 'local', point);
  await expect(api.device('local', 'a')).resolves.toBeNull();
  expect(call).toHaveBeenCalledWith('device', ['a']);
  call.mockResolvedValueOnce({ id: 'b', label: 'Web browser', state: 'active' });
  await expect(api.device('local', 'a')).rejects.toThrow();
  await expect(api.detail('local', 'a', 'delivery')).resolves.toBeNull();
  expect(call).toHaveBeenLastCalledWith('detail', ['a', 'delivery']);
  expect(sql).toContain('d.delivery_id=p_delivery AND d.device_id=p_device');
  expect(sql).not.toContain('push_list');
});

it('projects a private summary without revealing installation IDs, endpoint or key material', async () => {
  const row = { label: 'Windows · Edge', marker: 'a0f1c2', state: 'active', current: true };
  const call = vi.fn(async (..._args: unknown[]): Promise<unknown> => [{ ...row, id: 'private', ...subscription }]);
  const api = deviceRegistry(call, vault, 'scope', 'local', point);
  expect(await api.summary('local', null)).toEqual([row]);
  expect(call).toHaveBeenCalledWith('summary', [null]);
  call.mockResolvedValueOnce([{ ...row, marker: 'a0608d64-d5bb-4aea-868a-2beddf49a273' }]);
  await expect(api.summary('local', null)).rejects.toThrow('Invalid device summary');
  const summary = sql.split('.push_summary(')[1]!.split('$fn$;')[0]!;
  expect(summary).toContain("push_require('n02_test_push_api')");
  expect(summary).toContain('left(device_id::text,6)');
  expect(summary).toContain("state<>'removed'");
  expect(summary).not.toMatch(/sealed|endpoint_hash|material_hash|UPDATE|INSERT|DELETE/);
});

it('prevents private event IDs and arbitrary fields from reaching the push provider', () => {
  const id = 'a0608d64-d5bb-4aea-868a-2beddf49a273';
  const message = { id, host: 'private', endpoint: 'sensitive', severity: 'CRITICAL' };
  expect(JSON.parse(wirePayload('source.unavailable', message.id))).toEqual({
    version: 1, id, type: 'source.unavailable', severity: null,
  });
  expect(() => wirePayload('test', 'private-event-id')).toThrow();
  expect(() => wirePayload('incident.fake' as never, id)).toThrow();
});

it('fails closed before opening a pool or constructing a sender if dispatch is not enabled', async () => {
  const { openPushWorker, openPushApi } = await import('../src/push.js');
  const { PUSH_DISPATCH_ENABLED: _flag, ...disabled } = env;
  await expect(openPushWorker(disabled)).rejects.toThrow('Push development access denied');
  await expect(openPushApi({ PUSH_VAPID_PRIVATE_KEY: 'forbidden' })).rejects.toThrow('Private VAPID key forbidden');
});

it('only identifies registrations in the resource inventory scope as covering resource alerts',()=>{
  const call = vi.fn();
  expect(deviceRegistry(call,vault,'test-n02-devices','local',point).resourceAlerts).toBe(false);
  expect(deviceRegistry(call,vault,'resource-alerts-v1','local',point).resourceAlerts).toBe(true);
  expect(call).not.toHaveBeenCalled();
});

it.each(['v1','v2'])('permits Mozilla Autopush %s delivery on its exact HTTPS origin', version => {
  const endpoint = 'https://updates.push.services.mozilla.com/wpush/'+version+'/opaque-_9=';
  expect(checkSubscription({...subscription,endpoint}).href).toBe(endpoint);
});
it.each([
  'updates.push.services.mozilla.com.evil.invalid/wpush/v2/id',
  'updates.push.services.mozilla.com/v1/fcm/registration',
  'updates.push.services.mozilla.com/wpush/v2/id?x=y',
  'updates.push.services.mozilla.com/wpush/v2/id#',
  'updates.push.services.mozilla.com/wpush/v2/a%2Fb',
  'push.services.mozilla.com/wpush/v2/id',
])('rejects unsupported Mozilla target %s', path => {
  expect(()=>checkSubscription({...subscription,endpoint:'https://'+path})).toThrow();
});

it('maps all service and source identities to fixed presentation codes',()=>{
  for (const target of [...catalogue.map(s=>s.id),...sources]) expect(pushIcons).toContain(presentationCode(target));
  expect(presentationCode('resource-memory','windows-notebook')).toBe('windows-memory');
  expect(presentationCode('resource-disk','private')).toBeUndefined();
  expect(presentationCode('../mysql')).toBeUndefined();
});

it('includes only a catalogue icon in a version two event and preserves anonymous tests', () => {
  const id = 'a0608d64-d5bb-4aea-868a-2beddf49a273';
  for (const icon of pushIcons) {
    expect(JSON.parse(wirePayload('incident.resolved', id, icon))).toEqual({
      id, type:'incident.resolved', version:2, severity:null, icon,
    });
  }
  for (const icon of ['../mysql', 'https://example.invalid/private', ['mysql'], '__proto__']) {
    expect(wirePayload('incident.critical', id, icon as never)).toBe(wirePayload('incident.critical', id));
  }
  expect(wirePayload('test', id, 'mysql')).toBe(wirePayload('test', id));
});
