import type { RuntimeEnvironment } from './runtime-config.js';

export type RuntimeLimits = Readonly<{
  poolMax: number;
  connectMs: number;
  statementMs: number;
  queryMs: number;
  idleMs: number;
  shutdownMs: number;
}>;

function positiveInteger(env: RuntimeEnvironment, name: string): number {
  const value = env[name];
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) {
    throw new Error(name + ' is invalid.');
  }
  const parsed = Number(value);
  if (parsed < 1 || parsed > 2_147_483_647) throw new Error(name + ' is out of range.');
  return parsed;
}

export function loadRuntimeLimits(env: RuntimeEnvironment): RuntimeLimits {
  const limits = {
    poolMax: positiveInteger(env, 'DB_POOL_MAX'),
    connectMs: positiveInteger(env, 'DB_CONNECT_TIMEOUT_MS'),
    statementMs: positiveInteger(env, 'DB_STATEMENT_TIMEOUT_MS'),
    queryMs: positiveInteger(env, 'DB_QUERY_TIMEOUT_MS'),
    idleMs: positiveInteger(env, 'DB_IDLE_TIMEOUT_MS'),
    shutdownMs: positiveInteger(env, 'SHUTDOWN_TIMEOUT_MS'),
  };
  if (limits.statementMs >= limits.queryMs) {
    throw new Error('DB_STATEMENT_TIMEOUT_MS must be shorter than DB_QUERY_TIMEOUT_MS.');
  }
  return Object.freeze(limits);
}
