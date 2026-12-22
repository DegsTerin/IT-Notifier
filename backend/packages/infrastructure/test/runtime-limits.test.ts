import { expect, it } from 'vitest';
import { loadRuntimeLimits } from '../src/runtime-limits.js';

const env = {
  DB_POOL_MAX: '2', DB_CONNECT_TIMEOUT_MS: '30', DB_STATEMENT_TIMEOUT_MS: '40',
  DB_QUERY_TIMEOUT_MS: '50', DB_IDLE_TIMEOUT_MS: '60', SHUTDOWN_TIMEOUT_MS: '70',
};

it('maps each explicit limit and freezes it', () => {
  const limits = loadRuntimeLimits(env);
  expect(limits).toStrictEqual({
    poolMax: 2, connectMs: 30, statementMs: 40, queryMs: 50, idleMs: 60, shutdownMs: 70,
  });
  expect(Object.isFrozen(limits)).toBe(true);
});

it.each(Object.keys(env))('requires a bounded positive decimal for %s', (key) => {
  for (const value of [undefined, '', ' ', '0', '-1', '+1', '1.2', '1e2', '2147483648']) {
    expect(() => loadRuntimeLimits({ ...env, [key]: value })).toThrow(key);
  }
});

it.each(['50', '51'])('requires server timeout below client timeout (%s)', (value) => {
  expect(() => loadRuntimeLimits({ ...env, DB_STATEMENT_TIMEOUT_MS: value })).toThrow('shorter');
});
