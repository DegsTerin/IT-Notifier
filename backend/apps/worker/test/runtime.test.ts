import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { workerRuntime } from '../src/runtime.js';

const limits = { poolMax: 1, connectMs: 30, statementMs: 40, queryMs: 50, idleMs: 60, shutdownMs: 70 };
const env = { DATABASE_URL: 'postgres://db.invalid/example', API_PORT: 'invalid' };

function fixture() {
  const db = { probe: vi.fn(async () => true), close: vi.fn(async () => {}), forceClose: vi.fn() };
  const open = vi.fn(async () => db);
  const release = vi.fn();
  const hold = vi.fn(() => release);
  const report = vi.fn();
  return { db, open, hold, release, report, compose: workerRuntime(open, hold) };
}

it('ignores API_PORT and stays idle after one successful check', async () => {
  const { compose, db, open, hold, release, report } = fixture();
  const service = await compose(env, limits, report);
  expect(open).toHaveBeenCalledWith(env.DATABASE_URL, env, limits, report);
  expect(hold).not.toHaveBeenCalled();
  vi.useFakeTimers();
  try {
    await service.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(db.probe).toHaveBeenCalledTimes(1);
    expect(hold).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(release).not.toHaveBeenCalled();
    await service.close();
    expect(release).toHaveBeenCalledTimes(1);
    expect(db.close).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it.each(['unavailable', 'error'])('fails once without polling on %s', async (reason) => {
  const { compose, db, hold, report } = fixture();
  if (reason === 'error') db.probe.mockRejectedValueOnce(new Error('sensitive'));
  else db.probe.mockResolvedValueOnce(false);
  const service = await compose(env, limits, report);
  await expect(service.start()).rejects.toThrow(/^Worker database check failed\.$/);
  expect(db.probe).toHaveBeenCalledTimes(1);
  expect(hold).not.toHaveBeenCalled();
  await service.close();
  expect(db.close).toHaveBeenCalledTimes(1);
});

it('does not begin an idle wait after a stop during startup', async () => {
  const { compose, db, hold, report } = fixture();
  const pending = Promise.withResolvers<boolean>();
  db.probe.mockReturnValueOnce(pending.promise);
  const service = await compose(env, limits, report);
  const started = service.start();
  await service.close();
  pending.resolve(true);
  await started;
  expect(hold).not.toHaveBeenCalled();
  service.forceClose();
  expect(db.forceClose).toHaveBeenCalledTimes(1);
});

it('never substitutes TEST_DATABASE_URL', async () => {
  const { compose, open, report } = fixture();
  await expect(compose({ TEST_DATABASE_URL: env.DATABASE_URL }, limits, report)).rejects.toThrow('DATABASE_URL');
  expect(open).not.toHaveBeenCalled();
});

it('holds both MessagePorts until shutdown and drains the dedicated pool in isolation', () => {
  const runtime = new URL('../dist/runtime.js', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { Server, Socket } from 'node:net';
    import assert from 'node:assert/strict';
    import { runProcess } from '@it-notifier/infrastructure/runtime';
    import { workerRuntime } from ${JSON.stringify(runtime)};
    Socket.prototype.connect = Server.prototype.listen = () => process.exit(79);
    const env = {
      DATABASE_URL: 'postgres://db.invalid/example', API_PORT: 'invalid',
      DB_POOL_MAX: '3', DB_CONNECT_TIMEOUT_MS: '50', DB_STATEMENT_TIMEOUT_MS: '30',
      DB_QUERY_TIMEOUT_MS: '70', DB_IDLE_TIMEOUT_MS: '80', SHUTDOWN_TIMEOUT_MS: '1000',
    };
    let probes = 0;
    let drained = false;
    const ports = () => process.getActiveResourcesInfo().filter(name => name === 'MessagePort').length;
    const baseline = ports();
    const compose = workerRuntime(async (_url, _env, limits) => {
      assert.equal(limits.poolMax, 3);
      return {
        async probe() { probes++; return true; },
        async close() { await new Promise(resolve => setImmediate(resolve)); drained = true; },
        forceClose() { process.exit(78); },
      };
    });
    await runProcess('worker', env, compose, () => process.exit(77));
    // Only the Worker's own channel should keep this unreferenced timer alive.
    setTimeout(() => {
      assert.equal(probes, 1);
      assert.ok(ports() > baseline);
      process.emit('SIGTERM');
      process.emit('SIGINT');
    }, 25).unref();
    process.once('beforeExit', () => {
      assert.equal(ports(), baseline);
      assert.equal(drained, true);
      assert.equal(probes, 1);
      console.log('drained');
    });
  `], {
    env: { OPENSSL_CONF: '' },
    timeout: 4000,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe('');
  const lines = result.stdout.trim().split('\n');
  expect(lines.pop()).toBe('drained');
  expect(lines.map((line) => JSON.parse(line).event)).toEqual([
    'worker.started', 'runtime.shutdown_started', 'runtime.shutdown_completed',
  ]);
});

it('awaits both the channel disposer and pool shutdown', async () => {
  const { db, open, report } = fixture();
  const ports = Promise.withResolvers<void>();
  const pool = Promise.withResolvers<void>();
  db.close.mockReturnValueOnce(pool.promise);
  const service = await workerRuntime(open, () => () => ports.promise)(env, limits, report);
  await service.start();
  const completed = vi.fn();
  const closing = service.close().then(completed);
  pool.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(completed).not.toHaveBeenCalled();
  ports.resolve();
  await closing;
  expect(completed).toHaveBeenCalledTimes(1);
});
