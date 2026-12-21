import { spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { createShutdown } from '../src/lifecycle.js';

afterEach(() => { vi.useRealTimers(); });

function setup(close: () => Promise<void>) {
  vi.useFakeTimers();
  const service = { start: async () => {}, close: vi.fn(close), forceClose: vi.fn() };
  const report = vi.fn();
  const terminate = vi.fn();
  const stop = createShutdown(service, 70, report, terminate);
  return { service, report, terminate, stop };
}

it('drains once across concurrent signals and clears the deadline', async () => {
  const { service, stop, terminate, report } = setup(async () => {});
  const first = stop();
  expect(stop()).toBe(first);
  await first;
  expect(service.close).toHaveBeenCalledTimes(1);
  expect(service.forceClose).not.toHaveBeenCalled();
  expect(terminate).not.toHaveBeenCalled();
  expect(report.mock.calls.flat()).toEqual(['runtime.shutdown_started', 'runtime.shutdown_completed']);
  expect(vi.getTimerCount()).toBe(0);
});

it('does not extend shutdown on another signal or report late success', async () => {
  const pending = Promise.withResolvers<void>();
  const { service, stop, terminate, report } = setup(() => pending.promise);
  const first = stop();
  await vi.advanceTimersByTimeAsync(60);
  expect(stop()).toBe(first);
  expect(terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(10);
  await first;
  pending.resolve();
  await vi.runAllTimersAsync();
  expect(service.forceClose).toHaveBeenCalledTimes(1);
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(report.mock.calls.flat()).toEqual(['runtime.shutdown_started', 'runtime.shutdown_failed']);
  expect(vi.getTimerCount()).toBe(0);
});

it('forces cleanup when draining fails', async () => {
  const { service, stop, terminate } = setup(async () => { throw new Error(); });
  await stop();
  expect(service.forceClose).toHaveBeenCalledTimes(1);
  expect(terminate).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  ['composition', 1, ['api.start_failed']],
  ['partial', 1, ['api.start_failed', 'runtime.shutdown_started', 'runtime.shutdown_completed']],
  ['signals', 0, ['api.started', 'runtime.shutdown_started', 'runtime.shutdown_completed']],
  ['pending', 0, ['runtime.shutdown_started', 'runtime.shutdown_completed']],
  ['deadline', 1, ['api.started', 'runtime.shutdown_started', 'runtime.shutdown_failed']],
] as const)('runs an isolated process lifecycle for %s', (scenario, code, expected) => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { Socket, Server } from 'node:net';
    import assert from 'node:assert/strict';
    import { runProcess } from '@it-notifier/infrastructure/runtime';
    Socket.prototype.connect = Server.prototype.listen = () => process.exit(79);
    const scenario = process.argv[1];
    const env = {
      DB_POOL_MAX: '1', DB_CONNECT_TIMEOUT_MS: '50', DB_STATEMENT_TIMEOUT_MS: '30',
      DB_QUERY_TIMEOUT_MS: '70', DB_IDLE_TIMEOUT_MS: '80', SHUTDOWN_TIMEOUT_MS: '100',
    };
    const listeners = () => ['SIGINT', 'SIGTERM'].map((name) => process.listenerCount(name));
    const baseline = listeners();
    let drains = 0;
    const entered = Promise.withResolvers();
    const pending = Promise.withResolvers();
    const running = runProcess('api', env, async () => {
      if (scenario === 'composition') throw new Error('synthetic detail');
      return {
        async start() {
          assert.deepEqual(listeners(), baseline.map(n => n + 1));
          entered.resolve();
          if (scenario === 'partial') throw new Error('synthetic detail');
          if (scenario === 'pending') await pending.promise;
        },
        async close() {
          drains++;
          if (scenario === 'deadline') await new Promise(() => {});
          if (scenario === 'pending') pending.reject(new Error('interrupted'));
        },
        forceClose() {
          assert.equal(drains, 1);
          process.exitCode = 42;
        }
      };
    }, () => process.exit(process.exitCode === 42 ? 1 : 88));
    if (scenario !== 'composition' && scenario !== 'partial') {
      if (scenario === 'pending') await entered.promise;
      else await running;
      process.emit('SIGINT');
      process.emit('SIGTERM');
    }
    await running;
    await new Promise(resolve => setImmediate(resolve));
    if (scenario !== 'deadline') {
      assert.equal(drains, scenario === 'composition' ? 0 : 1);
      assert.deepEqual(listeners(), baseline);
    }
  `, scenario], {
    encoding: 'utf8',
    env: { OPENSSL_CONF: '' },
    timeout: 4000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status, result.stderr).toBe(code);
  expect(result.stderr).toBe('');
  expect(result.stdout).not.toContain('synthetic detail');
  expect(result.stdout.trim().split('\n').map((line) => JSON.parse(line).event)).toEqual(expected);
});

it.each(['blocked', 'in-time', 'repeated'])('checks the monotonic shutdown deadline for %s', (scenario) => {
  const lifecycle = new URL('../dist/lifecycle.js', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { createShutdown } from ${JSON.stringify(lifecycle)};
    const mode = process.argv[1];
    const events = [];
    let closes = 0, forced = 0, terminations = 0;
    const ok = mode === 'in-time';
    const stop = createShutdown({
      async start() {},
      async close() {
        closes++;
        if (mode === 'repeated') await new Promise(resolve => setTimeout(resolve, 70));
        if (mode === 'blocked') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 70);
      },
      forceClose() { forced++; },
    }, ok ? 1000 : 20, e => events.push(e), () => { terminations++; process.exitCode = 1; });
    const start = performance.now();
    const first = stop();
    assert.equal(stop(), first);
    await first;
    if (mode === 'blocked') assert.ok(performance.now() - start >= 20);
    if (!ok) await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(stop(), first);
    assert.deepEqual([closes, forced, terminations], ok ? [1, 0, 0] : [1, 1, 1]);
    assert.deepEqual(events, ['runtime.shutdown_started', ok ? 'runtime.shutdown_completed' : 'runtime.shutdown_failed']);
    console.log('verified');
  `, scenario], {
    encoding: 'utf8',
    env: { OPENSSL_CONF: '' },
    timeout: 4000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  expect(child.error).toBeUndefined();
  expect(child.signal).toBeNull();
  expect(child.status, child.stderr).toBe(scenario === 'in-time' ? 0 : 1);
  expect(child.stderr).toBe('');
  expect(child.stdout.trim()).toBe('verified');
});
