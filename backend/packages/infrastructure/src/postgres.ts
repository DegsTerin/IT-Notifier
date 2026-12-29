import type { Database } from './database.js';
import { repository } from './monitoring-store.js';
import { assertCleanEnvironment, prepareConnection, type Purpose, type Capability } from './connection-policy.js';
import type { RuntimeEnvironment } from './runtime-config.js';
import type { RuntimeLimits } from './runtime-limits.js';
import type { Report } from './runtime-events.js';

interface Client {
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  on(event: 'error', listener: () => void): void;
  off(event: 'error', listener: () => void): void;
  release(destroy?: boolean): void;
}

interface Pool {
  connect(): Promise<Client>;
  end(): Promise<void>;
  readonly totalCount?: number;
  readonly idleCount?: number;
  readonly waitingCount?: number;
  on(event: 'error' | 'release', listener: () => void): void;
  on(event: 'connect' | 'remove', listener: (client: Client) => void): void;
}

export function poolOptions(url: string, env: RuntimeEnvironment, limits: RuntimeLimits) {
  return preparePool(url, env, limits).options;
}

export function preparePool(url: string, env: RuntimeEnvironment, limits: RuntimeLimits, purpose?: Purpose) {
  const { options, assertAccess, capability } = prepareConnection(url, env, purpose);
  return {
    assertAccess, capability,
    options: {
      ...options,
      ...(purpose && env.RUNTIME_PROFILE === 'persistent-local' ? { enableChannelBinding: true } : {}),
      max: limits.poolMax,
      connectionTimeoutMillis: limits.connectMs,
      statement_timeout: limits.statementMs,
      query_timeout: limits.queryMs,
      idleTimeoutMillis: limits.idleMs,
    },
  };
}

// Keep an error listener across the gap between pool checkout and the query.
// Only the owner of a checkout may release it. Idle errors belong to the pool.
export class ClientGuard {
  private readonly watched = new WeakSet<object>();
  private readonly compromised = new WeakSet<object>();

  watch(client: Pick<Client, 'on'>) {
    if (this.watched.has(client)) return;
    this.watched.add(client);
    client.on('error', () => this.retire(client));
  }

  retire(client: object) {
    this.compromised.add(client);
  }

  failed(client: object) {
    return this.compromised.has(client);
  }
}

// pg-pool removes its idle error handler on checkout. Watch each physical
// connection before the first checkout, including the gap before connect resolves.
export function guardedQueries(pool: import('pg').Pool) {
  const guard = new ClientGuard();
  pool.on('connect', client => guard.watch(client));
  type Query = (sql: string, args?: unknown[]) => Promise<import('pg').QueryResult>;
  return async function withClient<T>(work: (query: Query) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let discard = true;
    function checkConnection() {
      if (guard.failed(client)) throw new Error('Database connection interrupted.');
    }
    try {
      const result = await work(async (sql, args) => {
        checkConnection();
        const response = await client.query(sql, args);
        checkConnection();
        return response;
      });
      checkConnection();
      discard = false;
      return result;
    } finally {
      client.release(discard);
    }
  };
}

type Rows = Record<string, unknown>[];
interface Statement<T> {
  sql: string;
  values?: unknown[];
  decode(rows: Rows): T;
}

function check<T>(
  client: Client, ms: number, signal: AbortSignal, guard: ClientGuard, assertAccess: () => void,
  statement: Statement<T>,
): Promise<T> {
  const deadline = performance.now() + ms;
  const eligible = () => !signal.aborted && !guard.failed(client) && performance.now() < deadline;
  return new Promise((resolve, reject) => {
    let finished = false;
    function finish(valid: boolean, value?: T) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', interrupt);
      client.off('error', interrupt);
      // A blocked event loop can run the result continuation before the due timer.
      const ok = valid && eligible();
      try {
        client.release(!ok);
      } catch {
        // Ownership has already transferred. Never retry a release.
        reject(new Error('Database check failed.'));
        return;
      }
      if (ok && !guard.failed(client)) resolve(value as T);
      else reject(new Error('Database check failed.'));
    }
    const interrupt = () => finish(false);
    const timer = setTimeout(interrupt, ms);
    client.on('error', interrupt);
    signal.addEventListener('abort', interrupt, { once: true });
    if (!eligible()) return interrupt();
    try {
      assertAccess();
      if (!eligible()) return interrupt();
      const pending = statement.values ? client.query(statement.sql, statement.values) : client.query(statement.sql);
      void pending.then(({ rows }) => {
        if (finished) return;
        assertAccess();
        if (!eligible()) return interrupt();
        finish(true, statement.decode(rows));
      }).catch(interrupt);
    } catch {
      interrupt();
    }
  });
}

// One ticket follows a logical checkout through deferred pool construction.
// Cancellation only wakes a client still waiting for a transport slot.
export class Acquisition {
  readonly deadline: number;
  expired = false;
  onCancel?: () => void;

  constructor(ms: number) {
    this.deadline = performance.now() + ms;
  }
}

export function managePool(
  pool: Pool,
  env: RuntimeEnvironment,
  limits: RuntimeLimits,
  report: Report,
  transports: ReadonlyMap<object, PromiseWithResolvers<void>> = new Map(),
  acquire: (ticket: Acquisition) => Promise<Client> = () => pool.connect(),
  guard = new ClientGuard(),
  assertAccess: () => void = () => assertCleanEnvironment(env),
  capability?: Capability,
): Database {
  pool.on('error', () => report('database.pool_error'));
  // Own the wait queue. A pg-pool waiter can time out during a replacement
  // handshake and return its late client to the idle pool without delivering it.
  const queue = new Set<() => void>();
  const acquiring = new Set<() => void>();
  const running = new Set<Promise<void>>();
  let permits = 0;
  const active = new Set<AbortController>();
  const connected = new Set<object>();
  let removed: (() => void) | undefined;
  let closing: Promise<void> | undefined;

  pool.on('connect', (client) => {
    guard.watch(client);
    connected.add(client);
  });
  pool.on('remove', (client) => {
    connected.delete(client);
    if (!connected.size) removed?.();
    queueMicrotask(dispatch);
  });
  pool.on('release', () => queueMicrotask(dispatch));

  function dispatch() {
    // Even a checkout of an idle client can be deferred until the next tick.
    // Let that checkout settle before requesting another client from the driver.
    while (!closing && queue.size && permits < limits.poolMax) {
      // A re-entrant idle failure can temporarily leave more idle entries
      // than clients. These counters schedule checkouts, never physical slots.
      const total = Math.max(connected.size, pool.totalCount ?? 0);
      const occupied = Math.max(0, total - (pool.idleCount ?? 0));
      if (pool.waitingCount || occupied >= limits.poolMax) return;
      const next = queue.values().next().value!;
      queue.delete(next);
      next();
    }
  }

  async function run<T>(statement: Statement<T>): Promise<T> {
    if (closing) throw new Error('Database closed.');
    assertAccess();
    const ticket = new Acquisition(limits.connectMs);
    const result = Promise.withResolvers<T>();
    const timer = setTimeout(expire, limits.connectMs);

    function expire() {
      if (ticket.expired) return;
      ticket.expired = true;
      clearTimeout(timer);
      ticket.onCancel?.();
      queue.delete(start);
      acquiring.delete(expire);
      result.reject(new Error('Database acquisition interrupted.'));
    }

    async function execute() {
      let client: Client;
      try {
        assertAccess();
        if (performance.now() >= ticket.deadline) return expire();
        client = await acquire(ticket);
      } catch {
        expire();
        return;
      }
      clearTimeout(timer);
      acquiring.delete(expire);
      if (ticket.expired || closing || guard.failed(client) || performance.now() >= ticket.deadline) {
        client.release(true);
        expire();
        return;
      }
      try {
        assertAccess();
        if (performance.now() >= ticket.deadline) throw new Error();
      } catch {
        client.release(true);
        expire();
        return;
      }
      const operation = new AbortController();
      active.add(operation);
      // A deferred checkout has left the native queue. Admit other free slots.
      dispatch();
      try {
        result.resolve(await check(client, limits.queryMs, operation.signal, guard, assertAccess, statement));
      } catch {
        result.reject(new Error('Database check failed.'));
      } finally {
        active.delete(operation);
      }
    }

    function start() {
      if (performance.now() >= ticket.deadline) return expire();
      // Keep the permit until the driver actually settles, even after cancellation.
      permits++;
      const task = execute().catch(() => {
        expire();
        report('database.pool_error');
      });
      running.add(task);
      void task.then(() => {
        running.delete(task);
        permits--;
        dispatch();
      });
    }

    acquiring.add(expire);
    queue.add(start);
    dispatch();
    return result.promise;
  }

  function close() {
    if (!closing) {
      closing = Promise.resolve().then(async () => {
        await Promise.all(running);
        let poolFailed = false;
        try {
          await pool.end();
        } catch {
          poolFailed = true;
        }
        // Admissions are stopped. Even a failed pool shutdown must wait for
        // outstanding transports, under the existing lifecycle deadline.
        while (transports.size) {
          await Promise.all(Array.from(transports.values(), transport => transport.promise));
        }
        if (poolFailed) throw new Error('Database shutdown failed.');
        // end() can resolve before the final client.end callback and remove event.
        if (connected.size) await new Promise<void>((resolve) => { removed = resolve; });
      });
      for (const cancel of acquiring) cancel();
    }
    return closing;
  }

  function forceClose() {
    void close().catch(() => report('database.pool_error'));
    for (const operation of active) operation.abort();
  }

  function probe() {
    if (closing) return Promise.resolve(false);
    return run({ sql: 'SELECT 1', decode(rows) {
      if (rows.length !== 1 || rows[0]?.['?column?'] !== 1) throw new Error('Invalid probe.');
      return true;
    } });
  }

  const db: Database = { probe, close, forceClose };
  if (!capability) return db;
  const repo = repository(capability.namespace, (sql, values) => run({ sql, values, decode: rows => rows }));
  if (capability.operation === 'snapshot-read') return { ...db, snapshot: repo.snapshot };
  if (capability.operation === 'monitoring-write') return { ...db, monitoring: repo.monitoring };
  throw new Error('Invalid capability.');
}
