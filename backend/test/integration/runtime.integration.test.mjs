// Opt-in only. The caller provisions a dedicated disposable cluster and a free API port.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { Socket, createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { healthRoutes } from '@it-notifier/contracts';
import { loadApiConfig } from '@it-notifier/infrastructure';
import { loadRuntimeLimits } from '@it-notifier/infrastructure/runtime';
import { managePool, poolOptions } from '../../packages/infrastructure/dist/postgres.js';

// Synthetic budgets belong exclusively to this test harness.
const profile = {
  RUNTIME_PROFILE: 'isolated-test', DB_POOL_MAX: '2', DB_CONNECT_TIMEOUT_MS: '1000',
  DB_STATEMENT_TIMEOUT_MS: '500', DB_QUERY_TIMEOUT_MS: '1500',
  DB_IDLE_TIMEOUT_MS: '4000', SHUTDOWN_TIMEOUT_MS: '3000',
};
const limits = loadRuntimeLimits(profile);
const workerProfile = { ...profile, DB_POOL_MAX: '1' };
const workerLimits = loadRuntimeLimits(workerProfile);
const host = '127.0.0.1';

function isolatedTarget() {
  const { TEST_DATABASE_URL, DATABASE_URL, API_PORT, RUNTIME_PROFILE, RUN_ISOLATED_INTEGRATION } = process.env;
  if (RUN_ISOLATED_INTEGRATION !== 'yes' || RUNTIME_PROFILE !== profile.RUNTIME_PROFILE) {
    throw new Error('Explicit isolated test opt-in required.');
  }
  const { port } = loadApiConfig({ DATABASE_URL, API_PORT });
  const direct = poolOptions(TEST_DATABASE_URL, profile, limits);
  const runtime = poolOptions(DATABASE_URL, profile, limits);
  for (const target of [direct, runtime]) {
    if (target.host !== host || target.ssl !== false || target.port === port ||
        !/^it_notifier_test_[a-z0-9_]{1,40}$/.test(target.database)) {
      throw new Error('Expected a disposable IPv4 loopback test target.');
    }
  }
  if (direct.database !== runtime.database || direct.port !== runtime.port) {
    throw new Error('Runtime and test URLs must identify the same isolated target.');
  }
  return { direct, port, runtimeUrl: DATABASE_URL };
}

async function until(condition) {
  const deadline = Date.now() + 8000;
  while (!await condition()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for test condition.');
    await delay(30);
  }
}

async function unavailableEndpoint(t, runtimeUrl) {
  // Accept TCP but never reply to the handshake. Only the test owns this listener.
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.once('close', () => sockets.delete(socket));
  });
  server.listen(0, host);
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  const url = new URL(runtimeUrl);
  url.port = String(server.address().port);
  return url.href;
}

// The opt-in suite owns this relay. Injected transports let local tests exercise
// partial failures without binding a port or examining forwarded payloads.
export async function responseRelay(t, target, makeServer = createServer, makeSocket = () => new Socket()) {
  if (target.host !== host || target.ssl !== false) throw new Error('Invalid relay destination.');
  const destination = { host, port: target.port };
  const pairs = new Set();
  let failed = false;
  let closing;
  const server = makeServer((downstream) => {
    const open = new Set();
    const closed = Promise.withResolvers();
    const pair = { downstream, disconnect, closed: closed.promise };
    pairs.add(pair);
    let stopping = false;

    function disconnect() {
      if (stopping) return;
      stopping = true;
      for (const socket of open) socket.destroy();
    }
    function fail() {
      failed = true;
      disconnect();
    }
    function track(socket) {
      open.add(socket);
      socket.on('error', fail);
      socket.once('end', disconnect);
      socket.once('close', () => {
        open.delete(socket);
        disconnect();
        if (!open.size) {
          pairs.delete(pair);
          closed.resolve();
        }
      });
    }

    track(downstream);
    if (closing || failed) return disconnect();
    try {
      const upstream = makeSocket();
      pair.upstream = upstream;
      track(upstream);
      upstream.connect(destination);
      if (stopping) return;
      downstream.pipe(upstream);
      if (!stopping) upstream.pipe(downstream);
    } catch {
      fail();
    }
  });

  function close() {
    closing ??= Promise.resolve().then(async () => {
      const stopped = new Promise((resolve, reject) => {
        if (!server.listening) return resolve();
        server.close(error => error ? reject(new Error('Relay close failed.')) : resolve());
      });
      for (const pair of pairs) pair.disconnect();
      const results = await Promise.allSettled([stopped, ...Array.from(pairs, pair => pair.closed)]);
      if (pairs.size || results.some(result => result.status === 'rejected')) {
        throw new Error('Relay cleanup failed.');
      }
    });
    return closing;
  }
  t.after(close);
  server.on('error', () => {
    failed = true;
    for (const pair of pairs) pair.disconnect();
  });
  try {
    server.listen(0, host);
    await once(server, 'listening');
  } catch {
    await close();
    throw new Error('Relay startup failed.');
  }
  return {
    port: server.address().port,
    close,
    pauseReplies() {
      assert.ok(!failed && pairs.size === 1);
      const [{ upstream, downstream, closed }] = pairs;
      upstream.unpipe(downstream);
      upstream.pause();
      assert.ok(upstream.isPaused());
      const sent = upstream.bytesWritten;
      const received = downstream.bytesWritten;
      return {
        async submitted() {
          // Local submission only. This does not establish server execution.
          await until(() => failed || closing || upstream.bytesWritten > sent);
          assert.ok(!failed && !closing && downstream.bytesWritten === received);
        },
        async disconnected() {
          await closed;
          assert.ok(!failed && downstream.bytesWritten === received);
        },
      };
    },
  };
}

async function sessionId(client) {
  const result = await client.query('SELECT pg_backend_pid() AS pid');
  const pid = result.rows[0]?.pid;
  assert.ok(Number.isInteger(pid) && pid > 0);
  return pid;
}

export async function prepareProbe(pool, active, relay, failure) {
  const client = await pool.connect();
  let prepared = false;
  try {
    const pid = await sessionId(client);
    assert.equal(await active([pid]), 1);
    const paused = relay?.pauseReplies();
    let timedOutOnServer = false;
    if (failure === 'server deadline') {
      // Only this synthetic probe substitutes a slow query for SELECT 1.
      const query = client.query.bind(client);
      client.query = async () => {
        try { return await query('SELECT pg_sleep(3)'); }
        catch (error) { timedOutOnServer = error.code === '57014'; throw error; }
      };
    }
    prepared = true;
    return { pid, paused, timedOutOnServer: () => timedOutOnServer };
  } finally {
    client.release(!prepared);
  }
}

function launch(t, component, target, url = target.runtimeUrl) {
  const entry = fileURLToPath(new URL('../../apps/' + component + '/dist/main.js', import.meta.url));
  const env = { ...(component === 'api' ? profile : workerProfile), DATABASE_URL: url };
  if (component === 'api') env.API_PORT = String(target.port);
  const child = spawn(process.execPath, [entry], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const events = [];
  let unsafeOutput = false;
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      try {
        const record = JSON.parse(line);
        if (Object.keys(record).sort().join() !== 'component,event,level,timestamp' ||
            record.component !== component || !['info', 'error'].includes(record.level) ||
            !Number.isFinite(Date.parse(record.timestamp)) ||
            !/^(?:(api|worker)\.start(ed|_failed)|database\.pool_error|runtime\.shutdown_(started|completed|failed))$/.test(record.event)) {
          unsafeOutput = true;
        } else events.push(record.event);
      } catch { unsafeOutput = true; }
    }
  });
  child.stderr.on('data', () => { unsafeOutput = true; });
  const closed = once(child, 'close');
  const running = () => child.exitCode === null && child.signalCode === null;
  t.after(async () => {
    if (running()) child.kill('SIGKILL');
    await closed;
    assert.ok(!unsafeOutput && buffer === '', 'Unexpected process output suppressed.');
  });
  return {
    running,
    async started() {
      await until(() => events.includes(component + '.started') || !running());
      assert.ok(events.includes(component + '.started') && running());
    },
    async failed() {
      await until(() => !running());
      assert.equal((await closed)[0], 1);
      assert.ok(events.includes(component + '.start_failed'));
      assert.ok(!events.includes(component + '.started'));
    },
    async stop(signal) {
      assert.ok(child.kill(signal));
      await until(() => !running());
      assert.equal((await closed)[0], 0);
      assert.equal(events.filter((e) => e === 'runtime.shutdown_completed').length, 1);
    },
  };
}

async function health(port, path, code, status) {
  const response = await fetch('http://' + host + ':' + port + path, {
    signal: AbortSignal.timeout(5000), redirect: 'error',
  });
  assert.equal(response.status, code);
  assert.deepEqual(await response.json(), { status });
}

if (import.meta.main) test('isolated runtime acceptance', { timeout: 90000 }, async (suite) => {
  const target = isolatedTarget();
  const { Pool } = createRequire(new URL('../../packages/infrastructure/package.json', import.meta.url))('pg');
  await suite.test('direct options include explicit credentials and client limits', () => {
    assert.ok(target.direct.user && target.direct.password);
    assert.equal(target.direct.connectionTimeoutMillis, limits.connectMs);
    assert.equal(target.direct.query_timeout, limits.queryMs);
    assert.equal(target.direct.statement_timeout, limits.statementMs);
  });
  const observer = new Pool({ ...target.direct, max: 1 });
  suite.after(() => observer.end());
  const active = async (pids) => {
    const result = await observer.query(
      'SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND pid = ANY($1::int[])', [pids],
    );
    return result.rowCount;
  };

  await suite.test('direct test connection reaches the disposable database without a schema', async () => {
    const result = await observer.query(`
      SELECT current_database() AS db, current_user AS role, host(inet_server_addr()) AS address,
             inet_server_port() AS port, setting::int AS timeout,
             (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS tls
      FROM pg_settings WHERE name = 'statement_timeout' AND unit = 'ms'
    `);
    const session = result.rows[0];
    assert.ok(session.db === target.direct.database && session.role === target.direct.user);
    assert.ok(session.address === host && session.port === target.direct.port);
    assert.equal(session.tls, false);
    assert.equal(session.timeout, limits.statementMs);
  });

  await suite.test('independent processes, live and ready, idle Worker and graceful signals', async (t) => {
    const api = launch(t, 'api', target);
    const worker = launch(t, 'worker', target);
    await Promise.all([api.started(), worker.started()]);
    await health(target.port, healthRoutes.live, 200, 'live');
    await health(target.port, healthRoutes.ready, 200, 'ready');
    await api.stop('SIGTERM');
    await delay(Number(profile.DB_IDLE_TIMEOUT_MS) + 200);
    assert.ok(worker.running());
    await worker.stop('SIGINT');
  });

  await suite.test('failed handshake leaves API live, fails readiness and stops Worker', async (t) => {
    const unavailable = await unavailableEndpoint(t, target.runtimeUrl);
    const api = launch(t, 'api', target, unavailable);
    const worker = launch(t, 'worker', target, unavailable);
    await api.started();
    await health(target.port, healthRoutes.ready, 503, 'not-ready');
    await health(target.port, healthRoutes.live, 200, 'live');
    await worker.failed();
    await api.stop('SIGINT');
  });

  // These two direct pools run in the harness. The child processes above receive
  // independent limits, but their simultaneous peak usage is not measured here.
  await suite.test('two in-process pools enforce independent limits and their sum excludes the observer', async (t) => {
    const first = new Pool({ ...target.direct, max: limits.poolMax });
    const second = new Pool({ ...target.direct, max: workerLimits.poolMax });
    const expected = limits.poolMax + workerLimits.poolMax;
    const held = [];
    t.after(async () => {
      for (const client of held) client.release(true);
      await Promise.all([first.end(), second.end()]);
    });
    for (const [pool, max] of [[first, limits.poolMax], [second, workerLimits.poolMax]]) {
      for (let i = 0; i < max; i++) held.push(await pool.connect());
      assert.equal(pool.totalCount, max);
      assert.equal(pool.idleCount, 0);
      await assert.rejects(async () => {
        const unexpected = await pool.connect();
        unexpected.release(true);
      }, /timeout/i);
      await until(() => pool.waitingCount === 0);
    }
    const ids = await Promise.all(held.map(sessionId));
    assert.equal(new Set(ids).size, expected);
    assert.equal(await active(ids), expected);
    assert.equal(first.totalCount, limits.poolMax);
    assert.equal(second.totalCount, workerLimits.poolMax);
    for (const client of held.splice(0)) client.release(true);
    await until(async () => await active(ids) === 0);
  });

  for (const failure of ['server deadline', 'client deadline', 'forced shutdown']) {
    await suite.test('discards client after ' + failure + ' and verifies backend termination', async (t) => {
      const relay = failure === 'server deadline' ? undefined : await responseRelay(t, target.direct);
      const pool = new Pool({ ...target.direct, port: relay?.port ?? target.direct.port, max: 1 });
      const managed = managePool(pool, profile, limits, () => {});
      t.after(() => { managed.forceClose(); return managed.close(); });
      let completed = false;
      try {
        const { pid, paused, timedOutOnServer } = await prepareProbe(pool, active, relay, failure);
        const started = performance.now();
        const check = assert.rejects(managed.probe(), /Database check failed/);
        await Promise.all([check, (async () => {
          await paused?.submitted();
          if (failure === 'forced shutdown') {
            assert.ok(performance.now() - started < limits.queryMs);
            managed.forceClose();
          }
        })()]);
        if (failure === 'client deadline') assert.ok(performance.now() - started >= limits.queryMs - 1);
        if (failure === 'server deadline') assert.ok(timedOutOnServer());
        await until(async () => pool.totalCount === 0 && pool.waitingCount === 0 && await active([pid]) === 0);
        await paused?.disconnected();
        if (failure !== 'forced shutdown') {
          assert.equal(await managed.probe(), true);
          const replacement = await pool.connect();
          try { assert.notEqual(await sessionId(replacement), pid); }
          finally { replacement.release(true); }
        }
        completed = true;
      } finally {
        managed.forceClose();
        const results = await Promise.allSettled([managed.close(), relay?.close()]);
        // On failure, keep the original exception. The after hooks also await both cleanups.
        if (completed) assert.ok(results.every(result => result.status === 'fulfilled'), 'Runtime cleanup failed.');
      }
    });
  }
});
