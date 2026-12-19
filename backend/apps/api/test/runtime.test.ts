import { expect, it, vi } from 'vitest';
import { healthRoutes } from '@it-notifier/contracts';
import { apiRuntime } from '../src/runtime.js';
import { buildApi, type ApiDependencies } from '../src/app.js';

const limits = { poolMax: 2, connectMs: 30, statementMs: 40, queryMs: 50, idleMs: 60, shutdownMs: 70 };
const env = { DATABASE_URL: 'postgres://db.invalid/example', API_PORT: '12345' };

function fixture() {
  const db = { probe: vi.fn(async () => false), close: vi.fn(async () => {}), forceClose: vi.fn() };
  const open = vi.fn(async () => db);
  const report = vi.fn();
  return { db, open, report };
}

it('requires an explicit port before allocating a pool', async () => {
  const { open, report } = fixture();
  await expect(apiRuntime(open)({ DATABASE_URL: env.DATABASE_URL }, limits, report)).rejects.toThrow('API_PORT');
  expect(open).not.toHaveBeenCalled();
});

it('binds only loopback and keeps the API live when the database is unavailable', async () => {
  const { db, open, report } = fixture();
  const build = vi.fn((options: ApiDependencies) => buildApi(options));
  const service = await apiRuntime(open, build)(env, limits, report);
  const app = build.mock.results[0]!.value as ReturnType<typeof buildApi>;
  const listen = vi.spyOn(app, 'listen').mockImplementation(async () => 'mock');
  try {
    await service.start();
    expect(listen).toHaveBeenCalledWith({ host: '127.0.0.1', port: 12345 });
    expect(open).toHaveBeenCalledWith(env.DATABASE_URL, env, limits, report);
    expect(db.probe).not.toHaveBeenCalled();
    expect((await app.inject(healthRoutes.live)).statusCode).toBe(200);
    expect((await app.inject(healthRoutes.ready)).statusCode).toBe(503);
    expect(db.probe).toHaveBeenCalledTimes(1);
  } finally {
    await service.close();
  }
  expect(db.close).toHaveBeenCalledTimes(1);
});

it('prevents a late readiness result from overriding shutdown', async () => {
  const { db, open, report } = fixture();
  const build = vi.fn((options: ApiDependencies) => buildApi(options));
  const service = await apiRuntime(open, build)(env, limits, report);
  const probe = build.mock.calls[0]![0].readinessProbe;
  const pending = Promise.withResolvers<boolean>();
  db.probe.mockReturnValueOnce(pending.promise);
  const result = probe();
  const closing = service.close();
  pending.resolve(true);
  await expect(result).resolves.toBe(false);
  await expect(probe()).resolves.toBe(false);
  expect(db.probe).toHaveBeenCalledTimes(1);
  await closing;
});

it('releases the pool when application composition fails', async () => {
  const { db, open, report } = fixture();
  const compose = apiRuntime(open, () => { throw new Error('sensitive'); });
  await expect(compose(env, limits, report)).rejects.toThrow(/^API composition failed\.$/);
  expect(db.forceClose).toHaveBeenCalledTimes(1);
});

it('drains the API pool after a partial start failure without binding a port', async () => {
  const { db, open, report } = fixture();
  const build = vi.fn((options: ApiDependencies) => buildApi(options));
  const service = await apiRuntime(open, build)(env, limits, report);
  const app = build.mock.results[0]!.value as ReturnType<typeof buildApi>;
  vi.spyOn(app, 'listen').mockImplementation(async () => { throw new Error('synthetic bind failure'); });
  await expect(service.start()).rejects.toThrow('synthetic bind failure');
  expect(app.server.listening).toBe(false);
  await service.close();
  expect(db.close).toHaveBeenCalledTimes(1);
  expect(db.probe).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledWith(env.DATABASE_URL, env, expect.objectContaining({ poolMax: 2 }), report);
});
