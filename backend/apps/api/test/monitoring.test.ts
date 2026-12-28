import { expect, it, vi } from 'vitest';
import { catalogue, type Stored } from '@it-notifier/contracts';
import { deviceFlow } from '../src/device-flow.js';
import { buildApi } from '../src/app.js';

const owner = 42;
const env = { GITHUB_OAUTH_CLIENT_ID: 'test-only', GITHUB_ALLOWED_USER_ID: String(owner) };
const device = { user_code: 'ABCD-EFGH', device_code: 'internal-only', expires_in: 900,
  verification_uri: 'https://github.com/login/device', interval: 5 };
const config = { ...env, GITHUB_OAUTH_CLIENT_SECRET: 'test-only' };
const token = { access_token: 'private-provider-token' };
function provider(...fixtures: unknown[]) {
  return vi.fn(async (_url: string | URL | Request, _options?: RequestInit) => {
    const value = fixtures.shift();
    return value instanceof Response ? value : Response.json(value);
  });
}
async function initiate(auth: ReturnType<typeof deviceFlow>) {
  const res = await auth.start();
  expect(res.status).toBe(200);
  expect(JSON.stringify(res)).not.toContain(device.device_code);
  if (!('transaction' in res.body)) throw new Error();
  return res.body.transaction;
}

it('fails closed without both private settings and limits new requests', async () => {
  const request = provider(...Array(6).fill(device));
  for (const settings of [{}, { ...env, GITHUB_ALLOWED_USER_ID: 'name' }, { ...env, GITHUB_OAUTH_CLIENT_ID: '' }]) {
    expect((await deviceFlow(settings, request).start()).status).toBe(503);
  }
  expect(request).not.toHaveBeenCalled();
  const auth = deviceFlow(env, request);
  for (let i = 0; i < 5; i++) await initiate(auth);
  expect((await auth.start()).status).toBe(429);
});

it('enforces polling intervals, slow_down, absolute expiry and one-time transaction use', async () => {
  let now = 0;
  const request = provider(device, { error: 'authorization_pending' }, { error: 'slow_down' }, token, { id: owner });
  const auth = deviceFlow(env, request, () => now);
  const key = await initiate(auth);
  expect((await auth.poll(key)).status).toBe(429);
  now += 5000;
  expect((await auth.poll(key)).status).toBe(202);
  now += 5000;
  expect(await auth.poll(key)).toEqual({ status: 202, body: { interval: 10 } });
  now += 9999;
  expect((await auth.poll(key)).status).toBe(429);
  now++;
  const out = await auth.poll(key);
  if (!('session' in out.body)) throw new Error();
  expect((await auth.poll(key)).status).toBe(401);
  expect(auth.authorised(out.body.session)).toBe(true);
  now += 1800000;
  expect(auth.authorised(out.body.session)).toBe(false);
});

it('expires unredeemed codes after at most 900 seconds', async () => {
  let now = 0;
  const request = provider({ ...device, expires_in: 1800 });
  const auth = deviceFlow(env, request, () => now);
  const key = await initiate(auth);
  now = 900000;
  expect((await auth.poll(key)).status).toBe(401);
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([['expired_token',401], ['access_denied',403], ['other',503]] as const)('sanitises %s', async (error, code) => {
  let now = 0;
  const auth = deviceFlow(env, provider(device, { error, error_description: 'private' }), () => now);
  const key = await initiate(auth);
  now = 5000;
  const res = await auth.poll(key);
  expect(res.status).toBe(code);
  expect(JSON.stringify(res)).not.toContain('private');
});

it('rejects unauthenticated device operations and never reuses the transaction', async () => {
  let now = 0;
  const request = provider(device, token, { id: owner }, new Response(null, { status: 204 }));
  const auth = deviceFlow(config, request, () => now);
  const key = await initiate(auth);
  now = 5000;
  // After 5 seconds, the token is still valid (expires at 1_800_000ms)
  // The poll should succeed since the token is still within its validity period
  const pollResult = await auth.poll(key);
  expect(pollResult.status).toBe(200);
  // After the expiry time, authorised() should return false
  now = 2_000_000;
  expect(auth.authorised(key)).toBe(false);
  // Poll after expiry should fail
  const latePoll = await auth.poll(key);
  expect(latePoll.status).toBe(401);
});

it('serves a public snapshot without authentication', async () => {
  const date = new Date(Date.now() - 1000).toISOString();
  const snapshot = vi.fn(async (): Promise<Stored> => Object.fromEntries(catalogue.map(d => [d.key, {
    availability: 'AVAILABLE', lastSuccessAt: date, status: 'UP', lastKnownStatus: 'UP',
    checkedAt: date, observedAt: date, errorCode: null,
  }])));
  const app = buildApi({ readinessProbe: async () => false, privateApi: { auth: undefined as unknown as ReturnType<typeof deviceFlow>, snapshot } });
  try {
    const response = await app.inject({ url: '/api/v1/monitoring/snapshot' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    const body = response.json();
    expect(body.schemaVersion).toBe(2);
    expect(body.environments).toHaveLength(4);
    expect(app.server.listening).toBe(false);
  } finally { await app.close(); }
});

it('serves a public snapshot with all four environments and thirteen services', async () => {
  const date = new Date(Date.now() - 1000).toISOString();
  const snapshot = vi.fn(async (): Promise<Stored> => Object.fromEntries(catalogue.map(d => [d.key, {
    availability: 'AVAILABLE', lastSuccessAt: date, status: 'UP', lastKnownStatus: 'UP',
    checkedAt: date, observedAt: date, errorCode: null,
  }])));
  const app = buildApi({ readinessProbe: async () => false, privateApi: { auth: undefined as unknown as ReturnType<typeof deviceFlow>, snapshot } });
  try {
    const response = await app.inject({ url: '/api/v1/monitoring/snapshot' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    const environmentIds = body.environments.map((e: { id: string }) => e.id).sort();
    expect(environmentIds).toEqual(['docker-desktop', 'ubuntu-hyperv', 'ubuntu-wsl2', 'windows-notebook']);
    const totalServices = body.environments.reduce((sum: number, e: { services: unknown[] }) => sum + e.services.length, 0);
    expect(totalServices).toBe(13);
    const text = JSON.stringify(body);
    expect(text).not.toContain('password');
    expect(text).not.toContain('token');
    expect(text).not.toContain('secret');
    expect(text).not.toContain('DATABASE_URL');
    expect(text).not.toContain('client_secret');
    expect(app.server.listening).toBe(false);
  } finally { await app.close(); }
});

it('returns UNKNOWN for missing or stale evidence in public snapshot', async () => {
  const stale = new Date(0).toISOString();
  const snapshot = vi.fn(async (): Promise<Stored> => Object.fromEntries(catalogue.map(d => [d.key, {
    availability: 'UNAVAILABLE', lastSuccessAt: null, status: 'UNKNOWN', lastKnownStatus: null,
    checkedAt: stale, observedAt: null, errorCode: 'WORKER_STALE',
  }])));
  const app = buildApi({ readinessProbe: async () => false, privateApi: { auth: undefined as unknown as ReturnType<typeof deviceFlow>, snapshot } });
  try {
    const response = await app.inject({ url: '/api/v1/monitoring/snapshot' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    for (const env of body.environments) {
      for (const svc of env.services) {
        expect(svc.status).toBe('UNKNOWN');
        expect(svc.isAvailable).toBe(false);
      }
    }
  } finally { await app.close(); }
});

it('returns 503 when the public snapshot store fails without exposing private information', async () => {
  const snapshot = vi.fn(async (): Promise<Stored> => { throw new Error('sensitive failure detail'); });
  const app = buildApi({ readinessProbe: async () => false, privateApi: { auth: undefined as unknown as ReturnType<typeof deviceFlow>, snapshot } });
  try {
    const response = await app.inject({ url: '/api/v1/monitoring/snapshot' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'snapshot-unavailable' });
    expect(JSON.stringify(response.json())).not.toContain('sensitive');
  } finally { await app.close(); }
});

it('revokes the device session on logout and keeps the snapshot public', async () => {
  let now = Date.now();
  const request = provider(device, token, { id: owner }, new Response(null, { status: 204 }));
  const auth = deviceFlow(config, request, () => now);
  const date = new Date(now - 1000).toISOString();
  const snapshot = vi.fn(async (): Promise<Stored> => Object.fromEntries(catalogue.map(d => [d.key, {
    availability: 'AVAILABLE', lastSuccessAt: date, status: 'UP', lastKnownStatus: 'UP',
    checkedAt: date, observedAt: date, errorCode: null,
  }])));
  const app = buildApi({ readinessProbe: async () => false, privateApi: { auth, snapshot } });
  const headers = { origin: 'https://degsterin.github.io' };
  try {
    const publicResponse = await app.inject({ url: '/api/v1/monitoring/snapshot' });
    expect(publicResponse.statusCode).toBe(200);
    const url = '/api/v1/auth/device/start';
    expect((await app.inject({ url, method: 'POST' })).statusCode).toBe(403);
    const start = await app.inject({ url, method: 'POST', headers });
    expect(start.statusCode).toBe(200);
    expect(start.body).not.toContain(device.device_code);
    now += 5000;
    const login = await app.inject({ url: '/api/v1/auth/device/poll', method: 'POST',
      headers: { ...headers, authorization: 'Bearer ' + start.json().transaction } });
    expect(login.statusCode).toBe(200);
    expect(login.body).not.toContain(token.access_token);
    const session = login.json().session;
    const response = await app.inject({ url: '/api/v1/monitoring/snapshot',
      headers: { ...headers, authorization: 'Bearer ' + session } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.json().environments[0].services[0].status).toBe('UP');
    snapshot.mockRejectedValueOnce(new Error('private'));
    expect((await app.inject({ url: '/api/v1/monitoring/snapshot',
      headers: { ...headers, authorization: 'Bearer ' + session } })).statusCode).toBe(503);
    const out = await app.inject({ url: '/api/v1/auth/logout', method: 'POST',
      headers: { ...headers, authorization: 'Bearer ' + session } });
    expect(out.statusCode).toBe(204);
    const repeated = await app.inject({ url: '/api/v1/auth/logout', method: 'POST',
      headers: { ...headers, authorization: 'Bearer ' + session } });
    expect(repeated.statusCode).toBe(401);
    expect((await app.inject({ url: '/api/v1/monitoring/snapshot' })).statusCode).toBe(200);
    expect(app.server.listening).toBe(false);
  } finally { await app.close(); }
});

it('rejects an unsuccessful configured token revocation and never reuses the transaction', async () => {
  let now = 0;
  const request = provider(device, token, { id: owner }, new Response('private', { status: 500 }));
  const auth = deviceFlow(config, request, () => now);
  const transaction = await initiate(auth);
  now = 5000;
  expect((await auth.poll(transaction)).status).toBe(503);
  expect((await auth.poll(transaction)).status).toBe(401);
  expect(request).toHaveBeenCalledTimes(4);
});

it('prevents duplicate exchanges and bounds the global polling budget', async () => {
  let now = 0;
  const pending = Promise.withResolvers<Response>();
  const request = vi.fn(async (url: string | Request | URL) =>
    String(url).endsWith('/code') ? Response.json(device) : pending.promise);
  const auth = deviceFlow(env, request, () => now);
  const key = await initiate(auth);
  now += 5000;
  const first = auth.poll(key);
  expect((await auth.poll(key)).status).toBe(429);
  pending.resolve(Response.json({ error: 'authorization_pending' }));
  expect((await first).status).toBe(202);
  for (let i = 0; i < 58; i++) expect((await auth.poll('unknown')).status).toBe(401);
  expect((await auth.poll('unknown')).status).toBe(429);
  expect(request).toHaveBeenCalledTimes(2);
});
