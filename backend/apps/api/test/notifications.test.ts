import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApi } from '../src/app.js';
import { notificationOrigin } from '../src/notification-routes.js';
import { PushFailure, type DeviceRegistry } from '@it-notifier/application';

const prefix = '/api/v1/notifications/';
const origin = 'http://127.0.0.1:4173';
const headers = { origin, host: '127.0.0.1:41838', 'sec-fetch-site': 'same-site' };
const id = randomUUID();
const payload = {
  id, label: 'Windows · Chrome', subscription: {
    endpoint: 'https://fcm.googleapis.com/test',
    keys: { auth: 'a'.repeat(22), p256dh: 'b'.repeat(87) }
  }
};

function fixture(allowedOrigin = origin) {
  const store = {
    summary: vi.fn<DeviceRegistry['summary']>(async () => []),
    publicKey: 'public', device: vi.fn(async () => null), register: vi.fn(async () => id),
    change: vi.fn(async () => true), test: vi.fn(async () => id), detail: vi.fn(async () => null),
  } satisfies DeviceRegistry;
  const app = buildApi({
    readinessProbe: async () => true, notifications: { store, origin: allowedOrigin },
    privateApi: { snapshot: async () => { throw new Error('Unexpected snapshot request'); } },
  });
  return { app, store };
}

it('works without a session and exposes neither login nor a device directory', async () => {
  const { app, store } = fixture();
  try {
    const post = (action: string, body = {}) => app.inject({ method: 'POST', url: prefix + action, headers, payload: body });
    expect((await post('config')).json()).toEqual({ publicKey: 'public', resourceAlerts: false });
    expect((await post('devices')).statusCode).toBe(404);
    expect((await app.inject({ url: prefix + 'devices', headers })).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/v1/auth/device/start', method: 'POST', headers })).statusCode).toBe(404);
    expect((await post('device')).statusCode).toBe(400);
    expect((await post('device', { id })).json()).toEqual({ device: null });
    expect(store.device).toHaveBeenCalledWith('local', id);
    expect((await post('details', { id })).statusCode).toBe(400);
    expect(store.detail).not.toHaveBeenCalled();
  } finally { await app.close(); }
});

it('uses a fixed local partition and never echoes subscription credentials', async () => {
  const { app, store } = fixture();
  try {
    const post = (path: string, body: object) => app.inject({ url: prefix + path, method: 'POST', headers, payload: body });
    expect((await post('register', { ...payload, owner: '43' })).statusCode).toBe(400);
    expect((await post('register', payload)).json()).toEqual({ id });
    expect(store.register).toHaveBeenCalledWith('local', id, payload.label, payload.subscription);
    expect((await post('preferences', { id, enabled: false })).json()).toEqual({ ok: true });
    expect(store.change).toHaveBeenCalledWith('local', id, 'disabled');
    const testId = randomUUID();
    expect((await post('test', { id, testId, type: 'incident.critical' })).statusCode).toBe(400);
    expect((await post('test', { id, testId })).json()).toEqual({ id });
    expect(store.test).toHaveBeenCalledWith('local', id, testId);
    store.test.mockRejectedValueOnce(new PushFailure(429));
    expect((await post('test', { id, testId })).statusCode).toBe(429);
    const delivery = randomUUID();
    expect((await post('details', { id: delivery, deviceId: id })).statusCode).toBe(404);
    expect(store.detail).toHaveBeenCalledWith('local', id, delivery);
    expect((await post('remove', { id })).json()).toEqual({ ok: true });
    expect(store.change).toHaveBeenCalledWith('local', id, 'removed');
    store.register.mockRejectedValueOnce(new Error(payload.subscription.endpoint));
    const failed = await post('register', payload);
    expect(failed.statusCode).toBe(503);
    expect(failed.body).not.toContain('googleapis');
  } finally { await app.close(); }
});
it('limits every operation to the configured private origin and loopback listener', async () => {
  const { app } = fixture();
  try {
    const options = { ...headers, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' };
    const preflight = await app.inject({ url: prefix + 'test', method: 'OPTIONS', headers: options });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe(origin);
    expect((await app.inject({ url: '/health/ready', method: 'OPTIONS', headers: options })).statusCode).toBe(404);
    for (const action of ['config', 'device', 'device-summary', 'register', 'test', 'preferences', 'remove', 'details']) {
      for (const extra of [{ origin: 'https://degsterin.github.io' }, { origin: '' }, { host: 'localhost' },
        { authorization: 'Bearer wrong' }, { cookie: 'session=wrong' }]) {
        expect((await app.inject({ method: 'POST', url: prefix + action, payload: {},
          headers: { ...headers, ...extra } })).statusCode).toBe(403);
      }
      expect((await app.inject({ method: 'POST', url: prefix + action, payload: {}, headers,
        remoteAddress: '192.0.2.1' })).statusCode).toBe(403);
    }
  } finally { await app.close(); }
});

it.each([origin,'https://alerts.home.arpa'])('checks Fetch Metadata before mutations from %s', async allowed => {
  const { app, store } = fixture(allowed);
  const expected = allowed === origin ? 'same-site' : 'same-origin';
  try {
    for (const action of ['register','preferences','remove','test']) {
      for (const site of [undefined,'cross-site','none',expected === 'same-site' ? 'same-origin' : 'same-site']) {
        const response = await app.inject({ method:'POST', url:prefix+action, payload:{ id },
          headers:{ host:headers.host,origin:allowed,...(site ? { 'sec-fetch-site':site } : {}) } });
        expect(response.statusCode).toBe(403);
      }
    }
    expect(store.change).not.toHaveBeenCalled();
    const valid = await app.inject({ method:'POST', url:prefix+'remove', payload:{ id },
      headers:{ ...headers,origin:allowed,'sec-fetch-site':expected } });
    expect(valid.statusCode).toBe(200);
  } finally { await app.close(); }
});

it('requires explicit selection of either loopback preview or one private HTTPS origin', async () => {
  const enabled = { PUSH_API_ENABLED: 'yes' };
  const preview = { ...enabled, PUSH_PREVIEW: 'yes' };
  const secure = { ...enabled, PUSH_PRIVATE_ORIGIN: 'https://alerts.home.arpa' };
  expect(notificationOrigin({}, 41828)).toBeUndefined();
  expect(notificationOrigin(preview, 41838)).toBe(origin);
  expect(notificationOrigin(secure, 41838)).toBe(secure.PUSH_PRIVATE_ORIGIN);
  expect(() => notificationOrigin(preview, 41828)).toThrow();
  for (const config of [enabled, { ...preview, ...secure }, { PUSH_PREVIEW: 'yes' },
    { ...enabled, PUSH_PRIVATE_ORIGIN: 'https://degsterin.github.io' }]) {
    expect(() => notificationOrigin(config, 41838)).toThrow();
  }
  const { app } = fixture(secure.PUSH_PRIVATE_ORIGIN);
  try {
    const res = await app.inject({ method: 'POST', url: prefix + 'config', payload: {},
      headers: { ...headers, origin: secure.PUSH_PRIVATE_ORIGIN } });
    expect(res.statusCode).toBe(200);
  } finally { await app.close(); }
});

it('offers read-only device summaries exclusively on the private API', async () => {
  const { app, store } = fixture();
  const row = { label: 'Windows · Edge', state: 'active', marker: '123abc', current: true } as const;
  const record = { ...row, id, ...payload.subscription };
  store.summary.mockResolvedValue([record]);
  try {
    const url = prefix + 'device-summary';
    expect((await app.inject({ method: 'POST', url, headers, payload: { id } })).json()).toEqual({ devices: [row] });
    expect(store.summary).toHaveBeenCalledWith('local', id);
    expect((await app.inject({ method: 'POST', url, headers, payload: { id: null } })).statusCode).toBe(200);
    expect(store.summary).toHaveBeenCalledWith('local', null);
    expect((await app.inject({ method: 'POST', url, headers, payload: { id, enabled: false } })).statusCode).toBe(400);
    expect(store.change).not.toHaveBeenCalled();
  } finally { await app.close(); }
});

it('integrates private Fastify enrolment, idempotent test, dispatcher and receipt without SQL or network', async () => {
  const { deviceRegistry, deliveryQueue } = await import('@it-notifier/infrastructure/push');
  const { pushDispatcher } = await import('@it-notifier/application');
  const { pushVault } = await import('../../../packages/infrastructure/src/push-transport.js');
  const vault = pushVault(Buffer.alloc(32, 1).toString('base64url'), Buffer.alloc(32, 2).toString('base64url'), 'fixture');
  const { ECDH } = await import('node:crypto');
  const point = ECDH.convertKey(Buffer.from('036b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296', 'hex'),
    'prime256v1').toString('base64url');
  const subscription = { endpoint: 'https://web.push.apple.com/fixture',
    keys: { auth: Buffer.alloc(16).toString('base64url'), p256dh: point } };
  const testId = randomUUID();
  const delivery = randomUUID();
  const claim = randomUUID();
  let receipt: string | undefined;
  let registration: { hash: unknown; sealed: unknown } | undefined;
  // Substitute the typed storage calls while exercising both real adapters.
  async function storage(name: string, args: unknown[] = []) {
    switch (name) {
      case 'register':
        registration = { hash: args[2], sealed: args[4] };
        return args[0];
      case 'test':
        expect(args).toEqual([id, testId]);
        receipt ??= 'queued';
        return delivery;
      case 'claim':
        return receipt === 'queued' ? [{ id: delivery, token: claim, attempt: 1 }] : [];
      case 'open':
        expect(args).toEqual([delivery, claim]);
        return { ...registration, type: 'test', ttl: 120 };
      case 'finish':
        expect(args).toEqual([delivery, claim, 'accepted', 201, 0]);
        receipt = 'accepted';
        return true;
      case 'detail':
        expect(args).toEqual([id, delivery]);
        return { type: 'test', state: receipt };
      default: throw new Error('Unexpected operation');
    }
  }
  const store = deviceRegistry(storage, vault, 'lab', 'local', point);
  const queue = deliveryQueue(storage, vault, 'lab', 'local');
  const send = vi.fn(async () => ({ status: 201, retryAfter: 0 }));
  const report = vi.fn();
  const dispatcher = pushDispatcher(queue, send, report);
  const app = buildApi({ readinessProbe: async () => true, notifications: { origin, store } });
  const post = async (path: string, body: object) => {
    const reply = await app.inject({ url: prefix + path, method: 'POST', headers, payload: body });
    expect(reply.statusCode).toBe(200);
    return reply.json();
  };
  try {
    expect(await post('register', { id, label: payload.label, subscription })).toEqual({ id });
    expect(JSON.stringify(registration)).not.toContain(subscription.endpoint);
    expect(await post('test', { id, testId })).toEqual({ id: delivery });
    await dispatcher.tick();
    expect(await post('test', { id, testId })).toEqual({ id: delivery });
    await dispatcher.tick();
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith({ subscription, type: 'test', ttl: 120 },
      { id: delivery, version: 1, type: 'test', severity: null });
    expect(await post('details', { deviceId: id, id: delivery })).toEqual({
      type: 'test', state: 'accepted', description: 'Test notification',
    });
    expect(report).not.toHaveBeenCalled();
  } finally { await dispatcher.stop(); await app.close(); }
});
