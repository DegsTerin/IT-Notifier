import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { Client, Pool } from 'pg';
import { createShutdown } from '../src/lifecycle.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthorizationStore, type State } from '../src/authorization-state.js';
import { guardedQueries, managePool, poolOptions } from '../src/postgres.js';

const limits = { poolMax: 2, connectMs: 30, statementMs: 40, queryMs: 50, idleMs: 60, shutdownMs: 70 };
const testProfile = { RUNTIME_PROFILE: 'isolated-test' };
const url = 'postgres://tester:synthetic@127.0.0.1:5555/it_notifier_test_pool?sslmode=verify-full';
const valid = { rows: [{ '?column?': 1 }] };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  const count = vi.getTimerCount();
  vi.useRealTimers();
  expect(count).toBe(0);
});

function fixture() {
  const client = { query: vi.fn(async (_sql: string) => valid), release: vi.fn(), on: vi.fn(), off: vi.fn() };
  const pool = { connect: vi.fn(async () => client), end: vi.fn(async () => {}), on: vi.fn() };
  const report = vi.fn();
  const db = managePool(pool, {}, limits, report);
  return { db, client, pool, report };
}

it.each(['checkout','query','commit'])('discards a disconnected preview client during %s', async when => {
  function connection() {
    return Object.assign(new EventEmitter(), {query:vi.fn(async (_sql:string) => valid),release:vi.fn()});
  }
  const broken = connection();
  const healthy = connection();
  const pool = Object.assign(new EventEmitter(), {connect: vi.fn(async () => healthy)});
  pool.connect.mockImplementationOnce(async () => {
    pool.emit('connect',broken);
    if (when === 'checkout') broken.emit('error',new Error('Connection lost'));
    return broken;
  });
  broken.query.mockImplementation(async sql => {
    if (sql === (when === 'query' ? 'SELECT 1' : 'COMMIT')) broken.emit('error',new Error('Disconnected'));
    return valid;
  });
  const withClient = guardedQueries(pool as unknown as Pool);
  await expect(withClient(async query => {
    await query('SELECT 1');
    await query('COMMIT');
  })).rejects.toThrow('connection interrupted');
  expect(broken.release.mock.calls).toEqual([[true]]);
  expect(broken.query).toHaveBeenCalledTimes(when === 'checkout' ? 0 : when === 'query' ? 1 : 2);
  pool.emit('connect',healthy);
  await expect(withClient(query => query('SELECT 1'))).resolves.toEqual(valid);
  await expect(withClient(query => query('SELECT 1'))).resolves.toEqual(valid);
  expect(healthy.listenerCount('error')).toBe(1);
  expect(healthy.release.mock.calls).toEqual([[false],[false]]);
});

it('supplies explicit pool settings without a second source of connection parameters', () => {
  expect(poolOptions(url, testProfile, limits)).toEqual({
    host: '127.0.0.1', user: 'tester', password: 'synthetic', port: 5555, database: 'it_notifier_test_pool',
    ssl: { rejectUnauthorized: true }, max: 2, connectionTimeoutMillis: 30,
    statement_timeout: 40, query_timeout: 50, idleTimeoutMillis: 60,
  });
});

it('refuses acquisition when an override appears after pool initialisation', async () => {
  const env: Record<string, string> = {};
  const { pool, report } = fixture();
  const db = managePool(pool, env, limits, report);
  env.PGOPTIONS = '-c statement_timeout=0';
  await expect(db.probe()).rejects.toThrow('environment overrides');
  expect(pool.connect).not.toHaveBeenCalled();
  await db.close();
});

it('keeps API and Worker limits independent and additive', () => {
  const api = poolOptions(url, testProfile, limits);
  const worker = poolOptions(url, testProfile, { ...limits, poolMax: 3 });
  expect(api.max + worker.max).toBe(5);
  expect([api.max, worker.max]).toEqual([2, 3]);
});

it('discards a checkout delivered after revocation without running a query', async () => {
  const client = { query: vi.fn(async () => valid), release: vi.fn(), on: vi.fn(), off: vi.fn() };
  const held = Promise.withResolvers<typeof client>();
  const pool = { connect: vi.fn(() => held.promise), end: vi.fn(async () => {}), on: vi.fn() };
  let authorised = true;
  const db = managePool(pool, {}, limits, vi.fn(), undefined, undefined, undefined, () => {
    if (!authorised) throw new Error('Database access denied.');
  });
  const pending = expect(db.probe()).rejects.toThrow('acquisition interrupted');
  authorised = false;
  held.resolve(client);
  await pending;
  expect(client.release.mock.calls).toEqual([[true]]);
  expect(client.query).not.toHaveBeenCalled();
  await expect(db.probe()).rejects.toThrow('access denied');
  expect(pool.connect).toHaveBeenCalledTimes(1);
  await db.close();
});

it('rejects queued work on expiry and discards an in-flight result exactly once', async () => {
  const response = Promise.withResolvers<typeof valid>();
  const client = { query: vi.fn(() => response.promise), release: vi.fn(), on: vi.fn(), off: vi.fn() };
  const pool = { connect: vi.fn(async () => client), end: vi.fn(async () => {}), on: vi.fn() };
  const end = Date.now() + 5;
  const db = managePool(pool, {}, { ...limits, poolMax: 1 }, vi.fn(), undefined, undefined, undefined, () => {
    if (Date.now() >= end) throw new Error('Database access denied.');
  });
  const first = expect(db.probe()).rejects.toThrow('Database check failed');
  await vi.advanceTimersByTimeAsync(0);
  const queued = expect(db.probe()).rejects.toThrow('acquisition interrupted');
  await vi.advanceTimersByTimeAsync(5);
  response.resolve(valid);
  await Promise.all([first, queued]);
  expect(pool.connect).toHaveBeenCalledTimes(1);
  expect(client.query).toHaveBeenCalledTimes(1);
  expect(client.release.mock.calls).toEqual([[true]]);
  await db.close();
});

it.each(['checkout', 'before-query', 'result'] as const)(
  'rechecks a shared revocation at %s, discards once and stops queued work', async phase => {
    const store = new AuthorizationStore();
    const decision: State = { schemaVersion: 1, stateVersion: 1, purposes: {
      api: { generation: 1, status: 'approved', approvalId: '11111111-1111-4111-8111-111111111111',
        grantSha256: 'a'.repeat(64) },
      worker: { generation: 1, status: 'revoked', approvalId: null, grantSha256: null },
    } };
    const revoke = () => {
      decision.stateVersion++;
      decision.purposes.api = { generation: 2, status: 'revoked', approvalId: null, grantSha256: null };
    };
    // Keep the real two-read decision check and replace only local storage.
    vi.spyOn(store, 'readState').mockImplementation(() => structuredClone(decision));
    vi.spyOn(store, 'readGrant').mockImplementation((_purpose, current) => {
      if (current.status !== 'approved') throw new Error('Revoked decision.');
      return 'original';
    });
    const response = Promise.withResolvers<typeof valid>();
    const client = { query: vi.fn(() => response.promise), release: vi.fn(), on: vi.fn(), off: vi.fn() };
    const checkout = Promise.withResolvers<typeof client>();
    const pool = { connect: vi.fn(() => checkout.promise), end: vi.fn(async () => {}), on: vi.fn() };
    const check = () => { store.readApproval('api'); };
    const db = managePool(pool, {}, { ...limits, poolMax: 1 }, vi.fn(), undefined, undefined, undefined, check);
    check();
    const first = expect(db.probe()).rejects.toThrow(phase === 'checkout' ? 'acquisition interrupted' : 'check failed');
    const queued = expect(db.probe()).rejects.toThrow('acquisition interrupted');
    if (phase === 'checkout') revoke();
    if (phase === 'before-query') client.on.mockImplementationOnce(revoke);
    checkout.resolve(client);
    if (phase === 'result') {
      await vi.advanceTimersByTimeAsync(0);
      expect(client.query).toHaveBeenCalledTimes(1);
      revoke();
      response.resolve(valid);
    }
    await Promise.all([first, queued]);
    expect(check).toThrow('Revoked decision');
    expect(client.query).toHaveBeenCalledTimes(phase === 'result' ? 1 : 0);
    expect(client.release.mock.calls).toEqual([[true]]);
    expect(pool.connect).toHaveBeenCalledTimes(1);
    await db.close();
  },
);

it('does not retry a failed TLS checkout or disclose its cause', async () => {
  const { db, pool, client } = fixture();
  pool.connect.mockRejectedValueOnce(new Error('synthetic untrusted certificate'));
  await expect(db.probe()).rejects.toThrow(/^Database acquisition interrupted\.$/);
  expect(pool.connect).toHaveBeenCalledTimes(1);
  expect(client.query).not.toHaveBeenCalled();
  await db.close();
});

it('checks a single result before releasing a healthy client', async () => {
  const { db, client } = fixture();
  await expect(db.probe()).resolves.toBe(true);
  expect(client.query.mock.calls).toEqual([['SELECT 1']]);
  expect(client.release.mock.calls).toEqual([[false]]);
});

it('never exposes driver details through an idle error event', () => {
  const { pool, report } = fixture();
  expect(pool.on.mock.calls[0]?.[0]).toBe('error');
  pool.on.mock.calls[0]?.[1](new Error('synthetic detail'));
  expect(report.mock.calls).toEqual([['database.pool_error']]);
});

it('discards unexpected rows, server timeouts and transport errors exactly once', async () => {
  const { db, client } = fixture();
  client.query.mockResolvedValueOnce({ rows: [] })
    .mockRejectedValueOnce(Object.assign(new Error('statement timeout'), { code: '57014' }))
    .mockImplementationOnce(() => { throw new Error('transport'); });
  for (let i = 0; i < 3; i++) await expect(db.probe()).rejects.toThrow('Database check failed.');
  expect(client.release.mock.calls).toEqual([[true], [true], [true]]);
});

it('retires a client that emits a connection error while checked out', async () => {
  const { db, client } = fixture();
  const pending = Promise.withResolvers<typeof valid>();
  client.query.mockReturnValueOnce(pending.promise);
  const failed = expect(db.probe()).rejects.toThrow('Database check failed.');
  await vi.advanceTimersByTimeAsync(0);
  const listener = client.on.mock.calls[0]?.[1];
  listener(new Error('sensitive'));
  pending.reject(new Error('late'));
  await failed;
  expect(client.off).toHaveBeenCalledWith('error', listener);
  expect(client.release.mock.calls).toEqual([[true]]);
});

it.each(['resolve', 'reject'])('destroys on timeout and ignores late %s', async (outcome) => {
  const { db, client, pool } = fixture();
  const pending = Promise.withResolvers<typeof valid>();
  client.query.mockReturnValueOnce(pending.promise);
  const check = expect(db.probe()).rejects.toThrow('Database check failed.');
  await vi.advanceTimersByTimeAsync(limits.queryMs);
  await check;
  expect(client.release.mock.calls).toEqual([[true]]);
  if (outcome === 'resolve') pending.resolve(valid);
  else pending.reject(new Error('late'));
  const replacement = { ...client, query: vi.fn(async () => valid), release: vi.fn() };
  pool.connect.mockResolvedValueOnce(replacement);
  await expect(db.probe()).resolves.toBe(true);
  expect(client.release).toHaveBeenCalledTimes(1);
  expect(replacement.release.mock.calls).toEqual([[false]]);
});

it.each(['timeout', 'close'])('discards late acquisitions after %s without SQL', async (reason) => {
  const { db, client, pool } = fixture();
  const pending = Promise.withResolvers<typeof client>();
  pool.connect.mockReturnValueOnce(pending.promise);
  const check = expect(db.probe()).rejects.toThrow('acquisition interrupted');
  const closing = reason === 'close' ? db.close() : undefined;
  if (!closing) await vi.advanceTimersByTimeAsync(limits.connectMs);
  await check;
  expect(pool.end).not.toHaveBeenCalled();
  pending.resolve(client);
  await vi.runAllTimersAsync();
  await closing;
  expect(client.release.mock.calls).toEqual([[true]]);
  expect(client.query).not.toHaveBeenCalled();
});

it('bounds a saturated pool independently of another pool', async () => {
  const api = fixture();
  const worker = fixture();
  api.pool.connect.mockRejectedValueOnce(new Error('saturated'));
  await expect(api.db.probe()).rejects.toThrow('acquisition interrupted');
  await expect(worker.db.probe()).resolves.toBe(true);
  await api.db.close();
  expect(worker.pool.end).not.toHaveBeenCalled();
  await expect(worker.db.probe()).resolves.toBe(true);
  await worker.db.close();
});

it('stops new operations, drains once and destroys active clients on force', async () => {
  const { db, client, pool } = fixture();
  const pending = Promise.withResolvers<typeof valid>();
  client.query.mockReturnValueOnce(pending.promise);
  const check = expect(db.probe()).rejects.toThrow('Database check failed.');
  await vi.advanceTimersByTimeAsync(0);
  const stopping = db.close();
  expect(db.close()).toBe(stopping);
  await expect(db.probe()).resolves.toBe(false);
  db.forceClose();
  db.forceClose();
  await check;
  pending.resolve(valid);
  await stopping;
  expect(pool.end).toHaveBeenCalledTimes(1);
  expect(client.release.mock.calls).toEqual([[true]]);
});

// Use the installed pg-pool queue, release, eviction and end implementation.
// Only the public client transport methods are replaced. No socket is opened.
function instrumented(delay: 'replacement' | 'end' | 'initial') {
  const connected: number[] = [];
  const ended: number[] = [];
  const queries: number[] = [];
  const released: boolean[] = [];
  const events: string[] = [];
  const terminate = vi.fn();
  const settings = { ...limits, poolMax: 1, connectMs: 100, idleMs: 1000 };
  let finishConnect: (() => void) | undefined;
  let finishEnd: (() => void) | undefined;

  class SyntheticClient extends Client {
    constructor() {
      super(poolOptions(url, testProfile, settings));
      const id = connected.length + 1;
      Object.assign(this, {
        connect(done: () => void) {
          connected.push(id);
          if ((delay === 'replacement' && id === 2) || (delay === 'initial' && id === 1)) {
            finishConnect = done;
          } else {
            done();
          }
        },
        async query() { queries.push(id); return valid; },
        end(done: () => void) {
          const finish = () => { ended.push(id); done(); };
          if (delay === 'end') finishEnd = finish;
          else finish();
        },
      });
    }
  }

  const pool = new Pool({ ...poolOptions(url, testProfile, settings), Client: SyntheticClient });
  pool.on('release', (error) => released.push(Boolean(error)));
  const db = managePool(pool, {}, settings, (event) => events.push(event));
  const stop = createShutdown({ ...db, start: async () => {} }, settings.shutdownMs,
    (event) => events.push(event), terminate);
  return {
    pool, db, stop, connected, ended, queries, released, events, terminate,
    finishConnect: () => finishConnect!(), finishEnd: () => finishEnd!(),
  };
}

it('discards a replacement completing after the original queue deadline and recovers capacity', async () => {
  const s = instrumented('replacement');
  const held = await s.pool.connect();
  const expired = expect(s.db.probe()).rejects.toThrow('acquisition interrupted');
  await vi.advanceTimersByTimeAsync(65);
  held.release(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(s.connected).toEqual([1, 2]);
  await vi.advanceTimersByTimeAsync(36);
  await expired;
  expect(s.queries).toEqual([]);
  s.finishConnect();
  await vi.advanceTimersByTimeAsync(0);
  expect(s.ended).toEqual([1, 2]);
  expect(s.released).toEqual([true, true]);
  expect([s.pool.idleCount, s.pool.waitingCount, s.pool.totalCount]).toEqual([0, 0, 0]);
  await expect(s.db.probe()).resolves.toBe(true);
  expect(s.queries).toEqual([3]);
  expect(s.released).toEqual([true, true, false]);
  await s.db.close();
  expect(s.ended).toEqual([1, 2, 3]);
});

it('waits for the last idle client to finish closing after pool.end resolves', async () => {
  const s = instrumented('end');
  await s.db.probe();
  const acquiring = expect(s.db.probe()).rejects.toThrow('acquisition interrupted');
  const stopping = s.stop();
  expect(s.stop()).toBe(stopping);
  await vi.advanceTimersByTimeAsync(20);
  await acquiring;
  expect(s.pool.waitingCount).toBe(0);
  expect(s.ended).toEqual([]);
  expect(s.events).toEqual(['runtime.shutdown_started']);
  s.finishEnd();
  await stopping;
  expect(s.ended).toEqual([1]);
  expect(s.events).toEqual(['runtime.shutdown_started', 'runtime.shutdown_completed']);
  expect(s.terminate).not.toHaveBeenCalled();
});

it('holds the global deadline through delayed disposal and never reports late success', async () => {
  const s = instrumented('end');
  await s.db.probe();
  const stopping = s.stop();
  await vi.advanceTimersByTimeAsync(69);
  expect(s.terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await stopping;
  expect(s.terminate).toHaveBeenCalledTimes(1);
  s.finishEnd();
  await s.db.close();
  expect(s.events).toEqual(['runtime.shutdown_started', 'runtime.shutdown_failed']);
  expect(s.ended).toEqual([1]);
});

it('drains an outstanding handshake and cancels queued acquisitions without executing SQL', async () => {
  const s = instrumented('initial');
  const pending = [s.db.probe(), s.db.probe()].map((p) => expect(p).rejects.toThrow('acquisition interrupted'));
  const stopping = s.stop();
  await vi.advanceTimersByTimeAsync(20);
  await Promise.all(pending);
  expect(s.events).toEqual(['runtime.shutdown_started']);
  expect(s.connected).toEqual([1]);
  s.finishConnect();
  await stopping;
  expect(s.events).toEqual(['runtime.shutdown_started', 'runtime.shutdown_completed']);
  expect(s.released).toEqual([true]);
  expect(s.ended).toEqual([1]);
  expect(s.queries).toEqual([]);
  expect(s.pool.waitingCount).toBe(0);
});

it('waits for a failed connection to emit end even after the driver has rejected acquisition', () => {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { Server, Socket } from 'node:net';
    import assert from 'node:assert/strict';
    import { Client } from 'pg';
    import { createDatabase } from '@it-notifier/infrastructure/runtime';
    Socket.prototype.connect = Server.prototype.listen = () => process.exit(79);
    let failed;
    Client.prototype.connect = function (callback) {
      failed = this;
      setImmediate(() => callback(new Error('synthetic failure')));
    };
    const db = await createDatabase(${JSON.stringify(url)}, ${JSON.stringify(testProfile)}, ${JSON.stringify(limits)}, () => {});
    await assert.rejects(db.probe(), /acquisition interrupted/);
    let closed = false;
    const stopping = db.close().then(() => { closed = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(closed, false);
    failed.emit('end');
    await stopping;
    assert.equal(closed, true);
    console.log('drained');
  `], {
    encoding: 'utf8',
    env: { OPENSSL_CONF: '' },
    timeout: 4000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  expect(child.error).toBeUndefined();
  expect(child.signal).toBeNull();
  expect(child.status, child.stderr).toBe(0);
  expect(child.stderr).toBe('');
  expect(child.stdout.trim()).toBe('drained');
});

it.each(['idle-loss', 'saturation', 'physical-timeout', 'late', 'late-error', 'shutdown', 'recovery'])(
  'bounds managed pg-pool acquisitions during %s', (scenario) => {
    // Exercise the compiled factory and installed pg-pool, including next-tick idle checkout.
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { Socket, Server } from 'node:net';
      import { setTimeout as delay, setImmediate as tick } from 'node:timers/promises';
      import { Client, Pool } from 'pg';
      import { createDatabase } from '@it-notifier/infrastructure/runtime';
      Socket.prototype.connect = Server.prototype.listen = () => process.exit(79);
      const scenario = process.argv[1];
      const physical = scenario === 'physical-timeout';
      const lost = scenario === 'idle-loss' || scenario === 'recovery';
      const settings = { poolMax: 1, connectMs: 160, statementMs: 20, queryMs: 50, idleMs: 2000, shutdownMs: 1000 };
      const clients = [], releases = [], ended = [], queries = [];
      let physicalCount = 0, peakPhysical = 0;
      const original = Pool.prototype.connect;
      let pool, peak = 0, calls = 0, transport = 0;
      Pool.prototype.connect = function () {
        if (!pool) {
          pool = this;
          pool.on('release', (err, c) => releases.push([clients.indexOf(c), Boolean(err)]));
        }
        calls++;
        const promise = original.call(this);
        peak = Math.max(peak, pool.waitingCount);
        return promise;
      };
      const gate = Promise.withResolvers();
      if (physical) {
        // Keep pg.Client.connect and its real timer. Never open a network socket.
        Socket.prototype.connect = function () {
          transport++;
          this.once('error', error => ended.push(error.message));
          return this;
        };
      } else {
        Client.prototype.connect = function (done) {
          const id = clients.push(this) - 1;
          peakPhysical = Math.max(peakPhysical, ++physicalCount);
          if (id === (lost ? 1 : 0)) gate.promise.then(err => done(err));
          else setImmediate(done);
        };
        Client.prototype.query = async function () {
          queries.push(clients.indexOf(this));
          return { rows: [{ '?column?': 1 }] };
        };
        Client.prototype.end = function (done) {
          const id = clients.indexOf(this);
          const finish = () => {
            ended.push(id);
            physicalCount--;
            this.emit('end');
            done();
          };
          if (scenario === 'recovery' && id === 0) setTimeout(finish, 10);
          else setImmediate(finish);
        };
      }
      const db = await createDatabase(${JSON.stringify(url)}, ${JSON.stringify(testProfile)}, settings, () => {});
      const interrupted = () => assert.rejects(db.probe(), /acquisition interrupted/);
      const empty = () => assert.deepEqual([pool.totalCount, pool.idleCount, pool.waitingCount], [0, 0, 0]);
      if (physical) {
        // A simulated socket has no live handle. Keep the loop alive until physical disposal.
        const watchdog = setTimeout(() => process.exit(78), 2500);
        const started = performance.now();
        await interrupted();
        await db.close();
        assert.ok(performance.now() - started >= settings.connectMs - 1);
        clearTimeout(watchdog);
        assert.equal(transport, 1);
        assert.deepEqual(ended, ['timeout expired']);
        empty();
      } else {
        if (lost) {
          assert.equal(await db.probe(), true);
          await tick();
        }
        const started = performance.now();
        const pending = interrupted();
        if (lost) {
          clients[0].emit('error', new Error('synthetic idle loss'));
          // Delay the deferred checkout. Delivery will miss the logical deadline
          // but remain inside the replacement's own physical connection budget.
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
          if (scenario === 'recovery') await delay(20);
          else await tick();
          assert.equal(clients.length, 2);
        }
        if (scenario === 'saturation') {
          await Promise.all(Array.from({ length: 16 }, interrupted));
          assert.equal(calls, 1);
          assert.equal(peak, 0);
        }
        let drained = false;
        const closing = scenario === 'shutdown' ? db.close().then(() => { drained = true; }) : undefined;
        await pending;
        if (!closing) {
          const elapsed = performance.now() - started;
          assert.ok(elapsed >= settings.connectMs - 1 && elapsed < settings.connectMs * 2);
        }
        // Let both due timers run before delivering the delayed replacement.
        if (lost) await delay(25);
        assert.equal(drained, false);
        assert.equal(pool.totalCount, 1);
        if (scenario === 'late-error') {
          gate.resolve(new Error('synthetic failure'));
          await tick();
          physicalCount--;
          clients[0].emit('end');
        } else {
          gate.resolve(null);
        }
        await tick();
        await tick();
        await closing;
        empty();
        assert.deepEqual(queries, lost ? [0] : []);
        if (scenario === 'late-error') {
          assert.deepEqual(releases, []);
        } else {
          assert.deepEqual(ended, lost ? [0, 1] : [0]);
          assert.deepEqual(releases, lost ? [[0, false], [1, true]] : [[0, true]]);
        }
        if (closing) {
          assert.equal(drained, true);
          assert.equal(await db.probe(), false);
        } else {
          const next = clients.length;
          assert.equal(await db.probe(), true);
          assert.equal(queries.at(-1), next);
          assert.deepEqual(releases.at(-1), [next, false]);
        }
        await db.close();
        assert.equal(physicalCount, 0);
        assert.equal(peakPhysical, settings.poolMax);
        assert.ok(peak <= 1);
        empty();
      }
      console.log('drained');
    `, scenario], {
      encoding: 'utf8',
      env: { OPENSSL_CONF: '' },
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(child.error).toBeUndefined();
    expect(child.signal).toBeNull();
    expect(child.status, child.stderr).toBe(0);
    expect(child.stderr).toBe('');
    expect(child.stdout.trim()).toBe('drained');
  },
);

// A subprocess isolates public transport doubles from Vitest and makes an
// unhandled client error observable as a non-zero exit, without process hooks.
function isolated(script: string, scenario: string) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { Socket, Server } from 'node:net';
    import { setImmediate as tick } from 'node:timers/promises';
    import { Client, Pool } from 'pg';
    import { createDatabase } from '@it-notifier/infrastructure/runtime';
    Socket.prototype.connect = Server.prototype.listen = () => process.exit(79);
    const scenario = process.argv[1];
    const settings = { poolMax: 1, connectMs: 2000, statementMs: 10, queryMs: 1000,
      idleMs: 10000, shutdownMs: 3000 };
    const events = [];
    const database = () => createDatabase(
      'postgres://tester:synthetic@127.0.0.1:5555/it_notifier_test_pool?sslmode=disable',
      { RUNTIME_PROFILE: 'isolated-test' }, settings, event => events.push(event));
    let pool, peakQueue = 0;
    const releases = [];
    const connect = Pool.prototype.connect;
    Pool.prototype.connect = function () {
      if (!pool) {
        pool = this;
        pool.on('release', (err, client) => releases.push([client, Boolean(err)]));
      }
      const promise = connect.call(this);
      peakQueue = Math.max(peakQueue, this.waitingCount);
      return promise;
    };
    ${script}
    if (pool) assert.deepEqual([pool.totalCount, pool.idleCount, pool.waitingCount], [0, 0, 0]);
    assert.ok(events.every(event => event === 'database.pool_error'));
    console.log('drained');
  `, scenario], {
    encoding: 'utf8',
    env: { OPENSSL_CONF: '' },
    timeout: 10000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  expect(child.error).toBeUndefined();
  expect(child.signal).toBeNull();
  expect(child.status, child.stderr).toBe(0);
  expect(child.stderr).toBe('');
  expect(child.stdout.trim()).toBe('drained');
}

const protocolFrames = String.raw`
  function frame(type, body) {
    const header = Buffer.alloc(5);
    header[0] = type.charCodeAt(0);
    header.writeUInt32BE(body.length + 4, 1);
    return Buffer.concat([header, body]);
  }
  const ready = frame('Z', Buffer.from('I'));
  const handshake = Buffer.concat([frame('R', Buffer.alloc(4)), ready]);
  const fatal = frame('E', Buffer.from('SFATAL\0C57P01\0MSYNTHETIC_FAILURE\0\0'));
  // RowDescription (one int4 field), DataRow, CommandComplete, ReadyForQuery.
  const row = digit => Buffer.concat([
    frame('T', Buffer.concat([Buffer.from('\x00\x01?column?\0'),
      Buffer.from('000000000000000000170004ffffffff0000', 'hex')])),
    frame('D', Buffer.from('\x00\x01\x00\x00\x00\x01' + digit)),
    frame('C', Buffer.from('SELECT 1\0')), ready,
  ]);
  const result = row('1');
`;

it.each(['auth', 'fatal-after-ready', 'reset-after-ready', 'blocked-result'])(
  'uses the installed client with in-memory PostgreSQL frames during %s', (scenario) => {
    isolated(String.raw`
      const { buildApi } = await import('./apps/api/dist/app.js');
      const { healthRoutes } = await import('@it-notifier/contracts');
      ${protocolFrames}
      const queries = [];
      let connections = 0, closed = 0, blocked = 0;
      Socket.prototype.connect = function () {
        const id = ++connections;
        this.once('close', () => closed++);
        this.end = () => this.destroy();
        this.write = (packet, callback) => {
          if (typeof callback === 'function') setImmediate(callback);
          if (packet[0] === 81) {
            queries.push(id);
            queueMicrotask(() => {
              if (id === 1 && scenario === 'blocked-result') {
                const start = performance.now();
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 70);
                blocked = performance.now() - start;
              }
              this.emit('data', result);
            });
          }
          return true;
        };
        setImmediate(() => {
          this.emit('connect');
          if (id !== 1 || scenario === 'blocked-result') return this.emit('data', handshake);
          if (scenario === 'auth') this.emit('data', fatal);
          if (scenario === 'fatal-after-ready') this.emit('data', Buffer.concat([handshake, fatal]));
          if (scenario === 'reset-after-ready') {
            this.emit('data', handshake);
            return this.destroy(new Error('SYNTHETIC_RESET'));
          }
          this.destroy();
        });
        return this;
      };
      const late = scenario === 'blocked-result';
      if (late) settings.queryMs = 20;
      const db = await database();
      const app = buildApi({ readinessProbe: db.probe });
      const request = () => app.inject({ method: 'GET', url: healthRoutes.ready });
      try {
        const failed = await request();
        assert.equal(failed.statusCode, 503);
        assert.deepEqual(failed.json(), { status: 'not-ready' });
        if (late) assert.ok(blocked >= settings.queryMs);
        assert.deepEqual(queries, late ? [1] : []);
        assert.deepEqual(releases.map(([, discard]) => discard), scenario === 'auth' ? [] : [true]);
        const recovered = await request();
        assert.equal(recovered.statusCode, 200);
        assert.deepEqual(recovered.json(), { status: 'ready' });
        assert.equal(queries.at(-1), 2);
        assert.equal(connections, 2);
      } finally {
        await app.close();
        await db.close();
      }
      assert.equal(closed, connections);
    `, scenario);
  },
);

it.each(['handoff-0', 'handoff-1', 'handoff-2', 'query', 'release', 'release-event', 'idle', 'shutdown'])(
  'keeps a permanent error guard and one release per checkout during %s', (scenario) => {
    isolated(String.raw`
      const clients = [], queries = [], ends = [];
      const fail = client => client.emit('error', new Error('SYNTHETIC_DETAIL'));
      Client.prototype.connect = function (done) {
        const id = clients.push(this);
        setImmediate(() => {
          done();
          if (id === 1 && scenario.startsWith('handoff')) {
            let remaining = Number(scenario.at(-1));
            const step = () => remaining-- > 0 ? queueMicrotask(step) : fail(this);
            step();
          }
        });
      };
      Client.prototype.query = async function () {
        queries.push(this);
        if (this === clients[0] && scenario === 'query') fail(this);
        return { rows: [{ '?column?': 1 }] };
      };
      Client.prototype.end = function (done) {
        ends.push(this);
        if (scenario === 'shutdown') fail(this);
        setImmediate(() => { this.emit('end'); done(); });
      };
      const db = await database();
      const first = db.probe();
      if (scenario === 'release-event') {
        pool.once('release', (_error, client) => fail(client));
      }
      if (scenario === 'release') {
        pool.once('acquire', client => {
          queueMicrotask(() => {
            const release = client.release;
            client.release = discard => { release(discard); fail(client); };
          });
        });
      }
      if (scenario === 'idle' || scenario === 'shutdown') {
        assert.equal(await first, true);
        if (scenario === 'idle') fail(clients[0]);
      } else {
        await assert.rejects(first, /Database (acquisition interrupted|check failed)\./);
      }
      assert.equal(releases.length, 1);
      if (scenario.startsWith('handoff')) assert.equal(queries.length, 0);
      if (scenario.startsWith('handoff') || scenario === 'query') assert.equal(releases[0][1], true);
      // A re-entrant error inside the pool's release event can leave a stale
      // idle entry. Refuse that checkout without SQL or an automatic retry.
      if (scenario === 'release-event') {
        await assert.rejects(db.probe(), /acquisition interrupted/);
        assert.equal(queries.length, 1);
        assert.equal(releases.length, 2);
        assert.equal(releases[1][1], true);
      }
      if (scenario !== 'shutdown') {
        assert.equal(await db.probe(), true);
        assert.equal(clients.length, 2);
        assert.equal(queries.at(-1), clients[1]);
        const listeners = clients[1].listenerCount('error');
        for (let i = 0; i < 8; i++) assert.equal(await db.probe(), true);
        assert.equal(clients[1].listenerCount('error'), listeners);
        assert.equal(releases.length, scenario === 'release-event' ? 11 : 10);
      }
      await db.close();
      assert.equal(ends.length, clients.length);
      assert.equal(new Set(ends).size, clients.length);
    `, scenario);
  },
);

it.each(['boundary', 'late', 'during-validation', 'aborted'])(
  'checks the absolute query budget and cancellation before reuse (%s)', async (scenario) => {
    const { db, client } = fixture();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      client.query.mockImplementationOnce(async () => {
        if (scenario === 'aborted') db.forceClose();
        if (scenario === 'during-validation') {
          return { rows: [{ get '?column?'() { clock.mockReturnValue(limits.queryMs); return 1; } }] };
        }
        clock.mockReturnValue(limits.queryMs + (scenario === 'late' ? 1 : 0));
        return valid;
      });
      await expect(db.probe()).rejects.toThrow('Database check failed.');
      expect(client.release.mock.calls).toEqual([[true]]);
    } finally {
      clock.mockRestore();
      await db.close();
    }
  },
);

it('bounds physical transports across repeated simultaneous loss of four idle clients', () => {
  isolated(`
    settings.poolMax = 4;
    settings.connectMs = settings.queryMs = 5000;
    // These synthetic transports have no OS handle for Socket.ref() to retain.
    Socket.prototype.ref = function () { return this; };
    const live = new Set(), ended = new Set(), draining = new Map();
    let peak = 0, created = 0, queries = 0;
    let barrier;
    function holdFour() {
      barrier = { occupied: new Set(), ready: Promise.withResolvers(), resume: Promise.withResolvers() };
      return barrier;
    }
    Client.prototype.connect = function (done) {
      created++;
      live.add(this);
      peak = Math.max(peak, live.size);
      setImmediate(done);
    };
    Client.prototype.query = async function () {
      assert.ok(live.has(this) && !draining.has(this));
      queries++;
      barrier.occupied.add(this);
      if (barrier.occupied.size === 4) barrier.ready.resolve();
      await barrier.resume.promise;
      return { rows: [{ '?column?': 1 }] };
    };
    Client.prototype.end = function (done) {
      const finish = () => {
        assert.ok(live.delete(this));
        ended.add(this);
        this.emit('end');
        done();
      };
      const pending = draining.get(this);
      if (pending) pending.promise.then(finish);
      else finish();
    };
    const db = await database();
    const wave = n => Promise.all(Array.from({ length: n }, () => db.probe()));
    async function drain(checks, n) {
      await barrier.ready.promise;
      assert.equal(live.size, 4);
      assert.equal(pool.idleCount, 0);
      barrier.resume.resolve();
      assert.deepEqual(await checks, Array(n).fill(true));
      assert.deepEqual([pool.idleCount, pool.waitingCount], [4, 0]);
    }
    holdFour();
    await drain(wave(4), 4);
    for (let round = 0; round < 2; round++) {
      const previous = [...live];
      const before = created;
      holdFour();
      const checks = wave(32);
      assert.equal(pool.waitingCount, 1);
      for (const client of previous) {
        draining.set(client, Promise.withResolvers());
        client.emit('error', new Error('synthetic loss'));
      }
      await tick();
      assert.equal(created, before);
      for (const [index, client] of previous.entries()) {
        draining.get(client).resolve();
        await tick();
        assert.ok(ended.has(client));
        assert.ok(created <= before + index + 1);
      }
      await drain(checks, 32);
      assert.equal(created, before + 4);
      assert.equal(peak, 4);
      assert.equal(peakQueue, 1);
    }
    await db.close();
    assert.equal(queries, 68);
    assert.equal(releases.length, queries);
    assert.equal(created, 12);
    assert.equal(ended.size, created);
    assert.equal(live.size, 0);
  `, 'four-way-loss');
});

it('admits queued probes in FIFO order when a single slot becomes available', async () => {
  const { pool, client } = fixture();
  const db = managePool(pool, {}, { ...limits, poolMax: 1 }, vi.fn());
  const gates = Array.from({ length: 8 }, () => Promise.withResolvers<typeof valid>());
  for (const gate of gates) client.query.mockReturnValueOnce(gate.promise);
  const completed: number[] = [];
  const checks = gates.map((_, i) => db.probe().then(() => completed.push(i)));
  for (const [i, gate] of gates.entries()) {
    await vi.advanceTimersByTimeAsync(0);
    expect(client.query).toHaveBeenCalledTimes(i + 1);
    gate.resolve(valid);
    await vi.advanceTimersByTimeAsync(0);
    expect(completed).toEqual(gates.slice(0, i + 1).map((_, index) => index));
  }
  await Promise.all(checks);
  await db.close();
});

it.each([
  'constructor', 'connect-throw', 'connect-error', 'upstream-error', 'downstream-error',
  'pipe', 'duplicate', 'server-close', 'startup', 'listen-throw', 'partial-close',
  'session-id', 'observer', 'pause', 'import-only',
])('drains the isolated harness without real sockets during %s', (scenario) => {
  isolated(String.raw`
    const { EventEmitter } = await import('node:events');
    const { responseRelay, prepareProbe } = await import('./test/integration/runtime.integration.test.mjs');
    async function exercise() {
      if (scenario === 'import-only') return;
      const fault = () => new Error('synthetic fault');
      if (['session-id', 'observer', 'pause'].includes(scenario)) {
        const disposed = [];
        const client = {
          async query() {
            if (scenario === 'session-id') throw fault();
            return { rows: [{ pid: 123 }] };
          },
          release(discard) { disposed.push(discard); },
        };
        const source = { connect: async () => client };
        const active = async () => scenario === 'observer' ? 0 : 1;
        const relay = { pauseReplies() { throw fault(); } };
        await assert.rejects(prepareProbe(source, active, relay, 'client deadline'));
        assert.deepEqual(disposed, [true]);
        return;
      }

      class Endpoint extends EventEmitter {
        bytesWritten = 0;
        destroyed = 0;
        connect({ host, port }) {
          assert.equal(host, '127.0.0.1');
          assert.equal(port, 5555);
          if (scenario === 'connect-throw') throw fault();
          if (scenario === 'connect-error') queueMicrotask(() => this.emit('error', fault()));
        }
        pipe() { if (scenario === 'pipe') throw fault(); }
        unpipe() {}
        pause() { this.paused = true; }
        isPaused() { return this.paused; }
        destroy() { this.destroyed++; }
      }
      const downstream = new Endpoint(), upstream = new Endpoint();
      const server = new EventEmitter();
      let cleanup, accept, serverClosed, closes = 0;
      const hooks = { after(fn) { cleanup = fn; } };
      server.listen = (port, host) => {
        assert.equal(port, 0);
        assert.equal(host, '127.0.0.1');
        if (scenario === 'listen-throw') throw fault();
        queueMicrotask(() => {
          if (scenario === 'startup') return server.emit('error', fault());
          server.listening = true;
          server.emit('listening');
        });
      };
      server.address = () => ({ port: 5556 });
      server.close = callback => {
        closes++;
        server.listening = false;
        serverClosed = callback;
      };
      const start = responseRelay(hooks, { host: '127.0.0.1', port: 5555, ssl: false },
        handler => { accept = handler; return server; },
        () => { if (scenario === 'constructor') throw fault(); return upstream; });
      if (scenario === 'startup' || scenario === 'listen-throw') {
        await assert.rejects(start, /^Error: Relay startup failed\.$/);
        await cleanup();
        assert.equal(closes, 0);
        return;
      }
      const relay = await start;
      accept(downstream);
      let disconnected = false, observed;
      if (scenario === 'partial-close') {
        const paused = relay.pauseReplies();
        upstream.bytesWritten++;
        await paused.submitted();
        observed = paused.disconnected().then(() => { disconnected = true; });
        downstream.emit('end');
      }
      if (scenario === 'upstream-error') upstream.emit('error', fault());
      if (scenario === 'downstream-error') downstream.emit('error', fault());
      if (scenario === 'duplicate') {
        upstream.emit('end');
        downstream.emit('error', fault());
        upstream.emit('error', fault());
      }
      await tick();
      if (scenario !== 'server-close') assert.equal(downstream.destroyed, 1);
      const closing = relay.close();
      assert.equal(cleanup(), closing);
      let settled = false;
      const drained = closing.then(() => { settled = true; });
      await tick();
      assert.equal(closes, 1);
      assert.equal(downstream.destroyed, 1);
      assert.equal(upstream.destroyed, scenario === 'constructor' ? 0 : 1);
      if (scenario !== 'server-close') serverClosed();
      downstream.emit('close');
      if (scenario !== 'constructor') {
        await tick();
        assert.equal(settled, false);
        assert.equal(disconnected, false);
        upstream.emit('close');
      }
      if (scenario === 'server-close') {
        await tick();
        assert.equal(settled, false);
        serverClosed();
      }
      await drained;
      await observed;
      assert.equal(disconnected, scenario === 'partial-close');
      assert.equal(downstream.destroyed, 1);
      assert.equal(upstream.destroyed, scenario === 'constructor' ? 0 : 1);
      assert.equal(server.listening, false);
    }
    await exercise();
  `, scenario);
});

it('also guards direct pools between the connect event and delivery', () => {
  isolated(`
    const { managePool } = await import('./packages/infrastructure/dist/postgres.js');
    let connections = 0, queries = 0;
    Client.prototype.connect = function (done) {
      const id = ++connections;
      setImmediate(() => {
        done();
        if (id === 1) this.emit('error', new Error('SYNTHETIC_HANDOFF'));
      });
    };
    Client.prototype.query = async function () {
      queries++;
      return { rows: [{ '?column?': 1 }] };
    };
    Client.prototype.end = function (done) { setImmediate(done); };
    const direct = new Pool({ max: 1 });
    const db = managePool(direct, {}, settings, event => events.push(event));
    try {
      await assert.rejects(db.probe(), /acquisition interrupted/);
      assert.equal(queries, 0);
      assert.equal(await db.probe(), true);
      assert.equal(queries, 1);
      assert.equal(connections, 2);
      assert.deepEqual(releases.map(([, discard]) => discard), [true, false]);
    } finally {
      await db.close();
    }
  `, 'direct-pool');
});

// Exercise pg.Client.end itself. A failed Terminate write must not give the
// pool another physical slot. Only the synthetic socket owns the close proof.
it.each(['control', 'throw-1', 'throw-4', 'mixed-4', 'shutdown-4'])(
  'retains physical capacity across failed Terminate writes (%s)', (scenario) => {
    isolated(String.raw`
      ${protocolFrames}
      const max = settings.poolMax = scenario === 'throw-1' ? 1 : 4;
      const failures = scenario === 'control' ? 0 : scenario === 'mixed-4' ? 2 : max;
      const live = new Set(), stranded = [], queries = [];
      let peak = 0, opened = 0, closed = 0;
      const invalid = row('2'); // Trigger release(true) on a well-formed unexpected result.
      Socket.prototype.connect = function () {
        const id = ++opened;
        live.add(this);
        peak = Math.max(peak, live.size);
        this.once('close', () => { assert.ok(live.delete(this)); closed++; });
        this.end = () => this.destroy();
        this.write = (packet, callback) => {
          if (packet[0] === 88 && id <= failures) {
            stranded.push(this);
            throw new Error('SYNTHETIC_TERMINATE_WRITE');
          }
          if (typeof callback === 'function') queueMicrotask(callback);
          if (packet[0] === 81) {
            queries.push(id);
            queueMicrotask(() => this.emit('data', id <= max ? invalid : result));
          }
          return true;
        };
        setImmediate(() => { this.emit('connect'); this.emit('data', handshake); });
        return this;
      };
      const db = await database();
      const wave = () => Promise.allSettled(Array.from({ length: max }, () => db.probe()));
      const first = await wave();
      assert.ok(first.every(r => r.status === 'rejected' && r.reason.message === 'Database check failed.'));
      await tick();
      assert.equal(pool.totalCount, 0);
      assert.equal(stranded.length, failures);
      assert.equal(live.size, failures);
      if (scenario === 'shutdown-4') {
        const { createShutdown } = await import('./packages/infrastructure/dist/lifecycle.js');
        const lifecycle = [];
        let terminated = 0;
        const stop = createShutdown(db, 40, event => lifecycle.push(event), () => terminated++);
        await stop();
        assert.equal(terminated, 1);
        assert.equal(live.size, max);
        for (const socket of stranded) socket.destroy();
        await db.close();
        assert.equal(closed, opened);
        assert.deepEqual(lifecycle, ['runtime.shutdown_started', 'runtime.shutdown_failed']);
        assert.equal(peak, max);
      } else {
        const next = wave();
        await tick();
        assert.ok(opened <= 2 * max - failures);
        assert.equal(peak, max);
        for (const socket of stranded.reverse()) {
          const confirmed = new Promise(resolve => socket.once('close', resolve));
          socket.destroy();
          await confirmed;
          await tick();
          assert.ok(opened <= closed + max);
        }
        assert.ok((await next).every(r => r.status === 'fulfilled' && r.value === true));
        assert.equal(queries.length, max * 2);
        assert.ok(queries.slice(max).every(id => id > max));
        assert.equal(events.length, failures);
        assert.equal(releases.length, queries.length);
        assert.ok(peakQueue <= 1);
        await db.close();
        assert.equal(peak, max);
        assert.equal(live.size, 0);
        assert.equal(opened, closed);
      }
    `, scenario);
  },
);

// Hold the physical disconnect independently of the result of end(callback).
// No test can free a slot merely by completing a pool callback.
const delayedDisconnect = `
  const live = new Set(), failed = new Map(), ended = new Set(), queries = [];
  let endCalls = 0;
  let opened = 0, peak = 0;
  const failure = () => new Error('SYNTHETIC_CLOSE_DETAIL');
  const max = settings.poolMax = scenario.endsWith('-4') ? 4 : 1;
  Client.prototype.connect = function (done) {
    live.add(this);
    peak = Math.max(peak, live.size);
    if (++opened === 1 && scenario === 'connect-throw') throw failure();
    setImmediate(done);
  };
  Client.prototype.query = async function () {
    assert.ok(live.has(this) && !failed.has(this));
    queries.push(this);
    return { rows: [{ '?column?': 1 }] };
  };
  function disconnect(client) {
    assert.ok(live.delete(client));
    client.emit('end');
  }
  Client.prototype.end = function (done) {
    endCalls++;
    ended.add(this);
    if (failed.size < max) {
      failed.set(this, done);
      if (scenario.startsWith('throw')) throw failure();
      queueMicrotask(() => done(failure()));
      return;
    }
    disconnect(this);
    done();
  };
  const db = await database();
  const batch = () => Promise.all(Array.from({ length: max }, () => db.probe()));
  async function loseIdleClients() {
    assert.ok((await batch()).every(Boolean));
    assert.equal(pool.idleCount, max);
    for (const client of [...live]) client.emit('error', failure());
    await tick();
    assert.equal(pool.totalCount, 0);
    assert.equal(failed.size, max);
    assert.equal(live.size, max);
  }
`;

it.each(['throw-1', 'callback-1', 'callback-4', 'connect-throw', 'expired', 'release-event'])(
  'holds reservations after logical removal until disconnect (%s)', (scenario) => {
    isolated(delayedDisconnect + `
      if (scenario === 'connect-throw') {
        await assert.rejects(db.probe(), /acquisition interrupted/);
        assert.equal(queries.length, 0);
      } else if (scenario === 'release-event') {
        const first = db.probe();
        pool.once('release', (_error, client) => client.emit('error', failure()));
        await assert.rejects(first, /Database check failed/);
        await tick();
        assert.deepEqual([pool.totalCount, pool.idleCount], [0, 1]);
        await assert.rejects(db.probe(), /acquisition interrupted/);
        assert.equal(queries.length, 1);
        assert.deepEqual(releases.map(([, discard]) => discard), [false, true]);
        assert.equal(ended.size, 1);
      } else {
        await loseIdleClients();
      }
      assert.equal(failed.size, max);
      assert.ok(events.includes('database.pool_error'));
      const count = queries.length;
      // A duplicate success callback after a failed attempt is not a disconnect.
      for (const done of failed.values()) done();
      if (scenario === 'expired') {
        settings.connectMs = 30;
        await assert.rejects(db.probe(), /acquisition interrupted/);
        settings.connectMs = 2000;
        assert.equal(opened, max);
      }
      const next = batch();
      await tick();
      assert.equal(opened, max);
      assert.equal(queries.length, count);
      for (const [i, client] of [...failed.keys()].reverse().entries()) {
        disconnect(client);
        client.emit('end');
        pool.emit('remove', client);
        await tick();
        assert.equal(opened, max + i + 1);
      }
      assert.ok((await next).every(Boolean));
      assert.equal(queries.length, count + max);
      assert.ok(queries.slice(count).every(client => !failed.has(client)));
      await db.close();
      assert.equal(peak, max);
      assert.equal(live.size, 0);
      assert.equal(ended.size, opened);
      assert.equal(endCalls, opened);
      assert.ok(peakQueue <= 1);
    `, scenario);
  },
);

it.each(['recovered', 'deadline-1', 'deadline-4', 'pool-failure', 'idle-at-shutdown'])(
  'supervises incomplete physical shutdown through a single terminal event (%s)', (scenario) => {
    isolated(delayedDisconnect + `
      const { createShutdown } = await import('./packages/infrastructure/dist/lifecycle.js');
      if (scenario === 'idle-at-shutdown') assert.equal(await db.probe(), true);
      else await loseIdleClients();
      const terminal = [], errors = [];
      let terminations = 0;
      const deadline = scenario.startsWith('deadline');
      const poolFailure = scenario === 'pool-failure';
      if (poolFailure) {
        const close = pool.end.bind(pool);
        pool.end = async () => { await close(); throw failure(); };
      }
      const stop = createShutdown(db, deadline ? 40 : 3000,
        event => terminal.push(event), () => { terminations++; });
      const stopping = stop();
      assert.equal(stop(), stopping);
      const pending = db.close();
      assert.equal(db.close(), pending);
      let settled = false;
      const observed = pending.catch(e => errors.push(e.message)).finally(() => { settled = true; });
      await tick();
      assert.equal(settled, false);
      assert.deepEqual(terminal, ['runtime.shutdown_started']);
      if (deadline) {
        await stopping;
        assert.equal(terminations, 1);
        assert.equal(settled, false);
      }
      for (const client of failed.keys()) disconnect(client);
      await Promise.all([observed, stopping]);
      await tick();
      assert.equal(ended.size, max);
      assert.equal(endCalls, max);
      assert.equal(live.size, 0);
      assert.equal(terminations, deadline || poolFailure ? 1 : 0);
      assert.deepEqual(errors, poolFailure ? ['Database shutdown failed.'] : []);
      assert.deepEqual(terminal, ['runtime.shutdown_started',
        deadline || poolFailure ? 'runtime.shutdown_failed' : 'runtime.shutdown_completed']);
      assert.equal(await db.probe(), false);
    `, scenario);
  },
);

// Exercise the installed pg startup and shutdown paths, including the interval
// before pg attaches its socket listeners. Only the Node transport is synthetic.
it.each([
  'factory', 'handshake', 'throw', 'cleanup-error', 'sync-error', 'timeout',
  'after-listeners', 'delayed', 'shutdown', 'deadline', 'four', 'recovery',
  'duplicate', 'tls-throw', 'throw-timeout', 'cleanup-event', 'inline-close', 'before-connect',
])('H07 protects the transport during %s', (scenario) => {
  isolated(String.raw`
    ${protocolFrames}
    const { createShutdown } = await import('./packages/infrastructure/dist/lifecycle.js');
    const original = [Client.prototype.connect, Client.prototype.end];
    const hooks = () => ['uncaughtException', 'unhandledRejection'].map(e => process.listeners(e));
    const baseline = hooks();
    const failure = () => new Error('SYNTHETIC_OPEN_DETAIL');
    const shutdown = ['shutdown', 'deadline'].includes(scenario);
    const hold = shutdown || ['delayed', 'four', 'duplicate', 'cleanup-error', 'cleanup-event'].includes(scenario);
    const max = settings.poolMax = scenario === 'four' ? 4 : 1;
    const timed = scenario === 'timeout' || scenario === 'throw-timeout';
    if (timed) settings.connectMs = 80;
    const live = new Set(), blocked = [], queries = [], closed = [], timeouts = [];
    let opened = 0, peak = 0, disposals = 0;
    const destroy = Socket.prototype.destroy;
    const confirm = async socket => {
      const closed = new Promise(resolve => socket.once('close', resolve));
      destroy.call(socket);
      await closed;
      await tick();
    };

    if (scenario === 'before-connect') {
      Socket.prototype.setNoDelay = function () {
        this.once('close', () => closed.push(0));
        throw failure();
      };
    }
    Socket.prototype.connect = function (port, host) {
      const id = ++opened;
      live.add(this);
      peak = Math.max(peak, live.size);
      this.once('close', () => {
        assert.ok(live.delete(this));
        closed.push(id);
      });
      if (scenario === 'factory') {
        assert.equal(port, 5555);
        assert.equal(host, '127.0.0.1');
        assert.notEqual(this.connect, Socket.prototype.connect);
        assert.ok(this.listenerCount('error') > 0);
      }
      if (id <= max && scenario !== 'factory') {
        // Count attempted SQL even when the failed transport would reject the write.
        const write = this.write;
        this.write = (packet, ...args) => {
          if (packet[0] === 81) queries.push(id);
          if (scenario === 'after-listeners') return true;
          if (scenario === 'throw-timeout') throw failure();
          return write.call(this, packet, ...args);
        };
        if (scenario === 'inline-close') {
          this.destroy = () => this; // A closed socket will not emit a second close.
          this.emit('close');
          throw failure();
        }
        if (timed) {
          if (scenario === 'throw-timeout') {
            this.destroy = error => {
              if (error?.message !== 'timeout expired') return this;
              timeouts.push(error.message);
              return destroy.call(this, error);
            };
            throw failure();
          }
          this.once('error', error => timeouts.push(error.message));
          return this; // pg.Client's own connection timer must dispose of it.
        }
        if (scenario === 'handshake' || scenario === 'after-listeners') {
          setImmediate(() => {
            if (scenario === 'after-listeners') this.emit('connect');
            this.destroy(failure());
          });
          return this;
        }
        if (hold) {
          blocked.push(this);
          this.destroy = () => {
            disposals++;
            if (scenario === 'cleanup-error' && disposals === 1) throw failure();
            if (scenario === 'cleanup-event') this.emit('error', failure());
            return this; // The test controls when the transport actually closes.
          };
        }
        if (scenario === 'sync-error') {
          this.emit('error', failure());
          return this;
        }
        throw failure();
      }
      this.end = () => this.destroy();
      this.write = (packet, done) => {
        if (typeof done === 'function') queueMicrotask(done);
        if (packet[0] === 81) {
          queries.push(id);
          queueMicrotask(() => this.emit('data', result));
        }
        return true;
      };
      setImmediate(() => { this.emit('connect'); this.emit('data', handshake); });
      return this;
    };

    const db = scenario === 'tls-throw'
      ? await createDatabase(${JSON.stringify(url)},
          ${JSON.stringify(testProfile)}, settings, event => events.push(event))
      : await database();
    const wave = () => Promise.all(Array.from({ length: max }, () => db.probe()));
    const rejected = () => assert.rejects(db.probe(), /^Error: Database acquisition interrupted\.$/);
    const terminal = [];
    let terminated = 0;
    const stop = createShutdown(db, scenario === 'deadline' ? 50 : 2000,
      event => terminal.push(event), () => terminated++);
    if (scenario !== 'factory') {
      const watchdog = timed ? setTimeout(() => process.exit(78), 3000) : undefined;
      await Promise.all(Array.from({ length: max }, rejected));
      await tick();
      assert.equal(opened, scenario === 'before-connect' ? 0 : max);
      assert.deepEqual(queries, []);
      assert.equal(releases.length, 0);
      assert.deepEqual(hooks(), baseline);
      if (timed) {
        await db.close();
        clearTimeout(watchdog);
        assert.deepEqual(timeouts, ['timeout expired']);
      }
      if (hold) {
        assert.equal(disposals, max);
        if (scenario === 'cleanup-error') assert.deepEqual(events, ['database.pool_error']);
        assert.equal(live.size, max);
        assert.equal(pool.totalCount, 0);
        const pending = wave();
        const cancelled = shutdown ? assert.rejects(pending, /acquisition interrupted/) : undefined;
        await tick();
        assert.equal(opened, max);
        assert.equal(queries.length, 0);
        if (shutdown) {
          const stopping = stop();
          assert.equal(stop(), stopping);
          await cancelled;
          await tick();
          assert.deepEqual(terminal, ['runtime.shutdown_started']);
          if (scenario === 'deadline') {
            await stopping;
            assert.equal(terminated, 1);
            assert.equal(live.size, max);
          }
        }
        for (const [i, socket] of blocked.reverse().entries()) {
          await confirm(socket);
          if (scenario === 'duplicate') socket.emit('close');
          assert.equal(opened, shutdown ? max : max + i + 1);
        }
        if (!shutdown) assert.deepEqual(await pending, Array(max).fill(true));
      } else {
        assert.equal(live.size, 0);
      }
    }
    if (scenario === 'factory' || scenario === 'recovery') assert.equal(await db.probe(), true);
    const successful = scenario === 'factory' || scenario === 'recovery' || (hold && !shutdown);
    assert.equal(queries.length, successful ? max : 0);
    assert.ok(queries.every(id => scenario === 'factory' || id > max));
    assert.equal(releases.length, queries.length);
    assert.equal(new Set(releases.map(([client]) => client)).size, releases.length);
    await stop();
    await db.close();
    await tick();
    assert.equal(terminated, scenario === 'deadline' ? 1 : 0);
    assert.deepEqual(terminal, ['runtime.shutdown_started',
      scenario === 'deadline' ? 'runtime.shutdown_failed' : 'runtime.shutdown_completed']);
    if (scenario === 'before-connect') {
      assert.equal(peak, 0);
      assert.deepEqual(closed, [0]);
    } else {
      assert.equal(peak, max);
      assert.equal(closed.length, opened);
    }
    assert.equal(live.size, 0);
    assert.deepEqual([Client.prototype.connect, Client.prototype.end], original);
    assert.deepEqual(hooks(), baseline);
  `, scenario);
});
