import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { connectionOptions } from '../src/connection-policy.js';

const address = 'postgresql://alice:synthetic%40value@db.invalid:5432/example?sslmode=verify-full';
const isolated = { RUNTIME_PROFILE: 'isolated-test' };

it('requires a clean process to supply all connection fields explicitly', () => {
  expect(connectionOptions(address, {})).toStrictEqual({
    host: 'db.invalid', port: 5432, database: 'example', user: 'alice',
    password: 'synthetic@value', ssl: { rejectUnauthorized: true },
  });
});

it.each(['127.0.0.1', '[::1]'])('restricts disabled TLS to isolated loopback (%s)', (host) => {
  const local = address.replace('db.invalid', host).replace('verify-full', 'disable');
  expect(connectionOptions(local, isolated).ssl).toBe(false);
  expect(() => connectionOptions(local, {})).toThrow('configuration is invalid');
});

it.each([
  'PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPASSFILE',
  'PGSSLMODE', 'PGSSLROOTCERT', 'PGSSLCERT', 'PGSSLKEY', 'PGOPTIONS', 'PGCONNECT_TIMEOUT',
  'PGAPPNAME', 'PGSERVICE', 'PGSERVICEFILE', 'PGUNRECOGNISED',
])('blocks %s even when empty', (name) => {
  for (const value of ['', 'synthetic-conflict']) {
    expect(() => connectionOptions(address, { [name]: value })).toThrow('environment overrides');
  }
});

it('checks the effective process even when the injected environment is clean', () => {
  const moduleUrl = new URL('../dist/connection-policy.js', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    'import { connectionOptions } from ' + JSON.stringify(moduleUrl) + ';' +
    'try { connectionOptions(' + JSON.stringify(address) + ', {}); process.exitCode = 1; }' +
    'catch (error) { if (!error.message.includes("environment overrides")) process.exitCode = 2; }',
  ], {
    env: { PGHOST: 'unexpected.invalid', PGDATABASE: 'unexpected', PGOPTIONS: '-c statement_timeout=0' },
  });
  expect(result.status).toBe(0);
  expect(result.stderr.toString()).toBe('');
});

it.each([
  address.replace('alice', ''), address.replace('synthetic%40value', ''),
  address.replace('db.invalid', ''), address.replace(':5432', ''), address.replace('5432', '0'),
  address.replace('5432', '65536'), address.replace('example', ''),
  address.replace('example', 'it_notifier'), address.replace('example', 'IT_NOTIFIER'),
  address.replace('example', 'it%5Fnotifier'), address.replace('example', '%69t_notifier'),
  address.replace('example', 'it%255Fnotifier'), address.replace('example', 'a/../it_notifier'),
  address.replace('example', '%00'), address.replace('example', '%xx'),
  address.replace('db.invalid', 'db.invalid,other.invalid'), address.replace('db.invalid', '%2Ftmp'),
  address.replace('verify-full', 'disable'), address.replace('verify-full', 'require'),
  address.split('?')[0]!, address + '#fragment', address + '&sslmode=disable',
  ...['host', 'port', 'database', 'user', 'password', 'options', 'statement_timeout', 'x']
    .map((key) => address + '&' + key + '=unexpected'),
])('rejects ambiguous, unsafe or incomplete input without including its contents (%#)', (url) => {
  expect(() => connectionOptions(url, isolated)).toThrow(/^PostgreSQL connection configuration is invalid\.$/);
});

it.each(['queued', 'constructing'])('blocks PG overrides while %s a replacement client', (phase) => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { Socket, Server } from 'node:net';
    import { Client, Pool } from 'pg';
    import { createDatabase } from '@it-notifier/infrastructure/runtime';
    Socket.prototype.connect = Server.prototype.listen = () => process.exit(79);
    const limits = { poolMax: 1, connectMs: 1000, statementMs: 200, queryMs: 500, idleMs: 500, shutdownMs: 1000 };
    const entered = Promise.withResolvers();
    const first = Promise.withResolvers();
    let connects = 0;
    let queries = 0;
    let removed = 0;
    Client.prototype.connect = function (done) { connects++; setImmediate(done); };
    Client.prototype.end = function (done) { removed++; setImmediate(done); };
    Client.prototype.query = function () { queries++; entered.resolve(); return first.promise; };
    const db = await createDatabase(${JSON.stringify(address)}, {}, limits, () => {});
    const held = assert.rejects(db.probe(), /Database check failed/);
    await entered.promise;
    const queued = assert.rejects(db.probe(), /acquisition interrupted|environment overrides/);
    if (process.argv[1] === 'queued') {
      process.env.PGOPTIONS = '-c statement_timeout=0';
    } else {
      const connect = Pool.prototype.connect;
      Pool.prototype.connect = function () {
        process.env.PGOPTIONS = '-c statement_timeout=0';
        return connect.call(this);
      };
    }
    first.reject(new Error('synthetic failure'));
    await Promise.all([held, queued]);
    await db.close();
    assert.deepEqual([connects, queries, removed], [1, 1, 1]);
    console.log('drained');
  `, phase], { env: {}, timeout: 4000, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe('drained');
});

it.each(['idle-loss', 'before-connect', 'recovery'])('isolates late PG overrides during %s', (scenario) => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { Socket, Server } from 'node:net';
    import { Client, Pool } from 'pg';
    import { createDatabase } from '@it-notifier/infrastructure/runtime';
    Socket.prototype.connect = Server.prototype.listen = () => process.exit(79);
    const mode = process.argv[1];
    const clients = [];
    const events = [];
    let queries = 0;
    Client.prototype.connect = function (done) { clients.push(this); setImmediate(done); };
    Client.prototype.end = function (done) { setImmediate(done); };
    Client.prototype.query = async () => { queries++; return { rows: [{ '?column?': 1 }] }; };
    const limits = { poolMax: 1, connectMs: 1000, statementMs: 200, queryMs: 500, idleMs: 2000, shutdownMs: 1000 };
    const db = await createDatabase(${JSON.stringify(address)}, {}, limits, e => events.push(e));
    if (mode === 'before-connect') {
      const connect = Pool.prototype.connect;
      Pool.prototype.connect = function () {
        process.env.PGOPTIONS = 'synthetic';
        return connect.call(this);
      };
      await assert.rejects(db.probe(), /^Error: Database acquisition interrupted[.]$/);
      assert.deepEqual([clients.length, queries], [0, 0]);
    } else {
      assert.equal(await db.probe(), true);
      await new Promise(resolve => setImmediate(resolve));
      const pending = assert.rejects(db.probe(), /^Error: Database acquisition interrupted[.]$/);
      process.env.PGOPTIONS = 'synthetic';
      clients[0].emit('error', new Error('synthetic idle transport loss'));
      await pending;
      assert.deepEqual(events, ['database.pool_error']);
      await assert.rejects(db.probe(), /environment overrides/);
      assert.deepEqual([clients.length, queries], [1, 1]);
      if (mode === 'recovery') {
        delete process.env.PGOPTIONS;
        assert.equal(await db.probe(), true);
        assert.deepEqual([clients.length, queries], [2, 2]);
        assert.notEqual(clients[0], clients[1]);
      }
    }
    await db.close();
    console.log('drained');
  `, scenario], { env: {}, timeout: 4000, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe('');
  expect(result.stdout.trim()).toBe('drained');
});
