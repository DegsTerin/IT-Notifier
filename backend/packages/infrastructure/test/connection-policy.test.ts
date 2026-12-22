import { spawnSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { digest, encodeState, type State } from '../src/authorization-state.js';
import { createDatabase, createDatabaseFor } from '../src/runtime.js';
import { connectionOptions, prepareConnection } from '../src/connection-policy.js';

const address = 'postgresql://alice:synthetic%40value@127.0.0.1:5555/it_notifier_test_example?sslmode=verify-full';
const invalid = /^PostgreSQL connection configuration is invalid\.$/;
const isolated = { RUNTIME_PROFILE: 'isolated-test' };

it('requires a clean process to supply all connection fields explicitly', () => {
  expect(connectionOptions(address, isolated)).toStrictEqual({
    host: '127.0.0.1', port: 5555, database: 'it_notifier_test_example', user: 'alice',
    password: 'synthetic@value', ssl: { rejectUnauthorized: true },
  });
});

it.each(['127.0.0.1', '[::1]'])('restricts disabled TLS to isolated loopback (%s)', (host) => {
  const local = address.replace('127.0.0.1', host).replace('verify-full', 'disable');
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
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      OPENSSL_CONF: '',
      PGHOST: 'unexpected.invalid',
      PGDATABASE: 'unexpected',
      PGOPTIONS: '-c statement_timeout=0',
    },
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status).toBe(0);
  expect(result.stdout.toString()).toBe('');
  expect(result.stderr.toString()).toBe('');
});

it.each([
  address.replace('alice', ''), address.replace('synthetic%40value', ''),
  address.replace('127.0.0.1', ''), address.replace(':5555', ''), address.replace('5555', '0'),
  address.replace('5555', '65536'), address.replace('it_notifier_test_example', ''),
  address.replace('it_notifier_test_example', 'it_notifier'), address.replace('it_notifier_test_example', 'IT_NOTIFIER'),
  address.replace('it_notifier_test_example', 'it%5Fnotifier'), address.replace('it_notifier_test_example', '%69t_notifier'),
  address.replace('it_notifier_test_example', 'it%255Fnotifier'), address.replace('it_notifier_test_example', 'a/../it_notifier'),
  address.replace('it_notifier_test_example', '%00'), address.replace('it_notifier_test_example', '%xx'),
  address.replace('127.0.0.1', 'db.invalid,other.invalid'), address.replace('127.0.0.1', '%2Ftmp'),
  address.replace('127.0.0.1', 'db.invalid').replace('verify-full', 'disable'),
  address.replace('127.0.0.1', 'db.invalid'),
  address.replace('it_notifier_test_example', 'it_notifier_app'),
  address.replace('it_notifier_test_example', 'it_notifier_test_'),
  address.replace('example', 'x'.repeat(41)),
  address.replace('alice', 'it_notifier_api'), address.replace('alice', 'it_notifier_worker'),
  address.replace('alice', 'it%5Fnotifier_api'), address.replace('verify-full', 'require'),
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
    const db = await createDatabase(${JSON.stringify(address)}, ${JSON.stringify(isolated)}, limits, () => {});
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
  `, phase], {
    env: { OPENSSL_CONF: '' },
    timeout: 4000,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe('');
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
    const db = await createDatabase(${JSON.stringify(address)}, ${JSON.stringify(isolated)}, limits, e => events.push(e));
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
  `, scenario], {
    env: { OPENSSL_CONF: '' },
    timeout: 4000,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe('');
  expect(result.stdout.trim()).toBe('drained');
});

// The DER fixture has a synthetic key and an inert signature. It exercises X509
// parsing and identity checks offline, never a real handshake or trust chain.
import { der, pem, caPem } from './tls-fixtures.js';
const fingerprint = createHash('sha256').update(Buffer.from(der, 'base64'))
  .digest('hex').toUpperCase().match(/../g)!.join(':');
const otherPin = '00:'.repeat(31) + '00';
const persistent = {
  RUNTIME_PROFILE: 'persistent-local',
  DB_API_AUTHORIZATION_FILE: '/etc/it-notifier/api.json',
  DB_WORKER_AUTHORIZATION_FILE: '/etc/it-notifier/worker.json',
  DB_TLS_CA_FILE: '/synthetic/ca.pem', DB_TLS_CA_SHA256: new X509Certificate(caPem).fingerprint256,
  DB_TLS_CERT_FILE: '/synthetic/db.pem',
  DB_TLS_SERVERNAME: 'db.invalid',
  DB_TLS_CERT_SHA256: fingerprint,
  DB_RUNTIME_REVISION: 'a'.repeat(40),
};
const official = 'postgres://it_notifier_api:synthetic@127.0.0.1:5432/it_notifier?sslmode=verify-full';
const workerUrl = official.replace('it_notifier_api', 'it_notifier_worker');

const directory = '/var/lib/it-notifier/authorization';
const local = vi.hoisted(() => ({
  files: new Map<string, string>(), uid: 0, mode: 0o640, copied: false, reads: 0,
}));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  const handles = new Map<number, string>();
  let next = 10;
  function stat(path: string) {
    const bound = path.startsWith(directory + '/bindings/');
    const state = path === directory + '/state.json';
    const target = bound ? '/etc/it-notifier/' + path.split('/').at(-1)! : path;
    const ino = state ? 1n : target.endsWith('worker.json') ? 2n : local.copied && !bound ? 4n : 3n;
    return {
      isFile: () => true, uid: BigInt(state ? 0 : local.uid), mode: BigInt(state ? 0o640 : local.mode),
      size: BigInt(Buffer.byteLength(local.files.get(target)!)), dev: 1n, ino, nlink: state ? 1n : 2n,
    };
  }
  return {
    ...fs,
    lstatSync: (path: string, options?: { bigint: boolean }) => options?.bigint
      ? stat(path) : { isDirectory: () => true, uid: 0, mode: 0o755 },
    openSync(path: string) {
      local.reads++;
      if (!local.files.has(path) && !path.startsWith(directory + '/bindings/')) {
        throw new Error('sensitive file detail');
      }
      handles.set(++next, path);
      return next;
    },
    closeSync: (fd: number) => handles.delete(fd),
    readFileSync: (fd: number) => local.files.get(handles.get(fd)!),
    readSync: (fd: number, bytes: Buffer) => bytes.write(local.files.get(handles.get(fd)!)!),
    fstatSync: (fd: number, options?: { bigint: boolean }) => options?.bigint
      ? stat(handles.get(fd)!) : { isFile: () => true, size: pem.length },
  };
});

const ids = {
  api: '11111111-1111-4111-8111-111111111111',
  worker: '22222222-2222-4222-8222-222222222222',
};
function publishState(revoke?: 'api' | 'worker' | 'both') {
  function decision(purpose: 'api' | 'worker') {
    if (revoke === purpose || revoke === 'both') {
      return { generation: 2, status: 'revoked', approvalId: null, grantSha256: null } as const;
    }
    return { generation: 1, status: 'approved', approvalId: ids[purpose],
      grantSha256: digest(local.files.get('/etc/it-notifier/' + purpose + '.json') ?? '') } as const;
  }
  const state: State = { schemaVersion: 1, stateVersion: revoke ? 2 : 1,
    purposes: { api: decision('api'), worker: decision('worker') } };
  local.files.set(directory + '/state.json', encodeState(state));
}

function approve(purpose: 'api' | 'worker', changes: Record<string, unknown> = {}) {
  local.files.set('/etc/it-notifier/' + purpose + '.json', JSON.stringify({
    generation: 1, approvalId: ids[purpose], approvedBy: 'test-maintainer', operation: 'readiness', profile: 'persistent-local',
    purpose, host: '127.0.0.1', port: 5432, database: 'it_notifier', user: 'it_notifier_' + purpose,
    revision: persistent.DB_RUNTIME_REVISION, file: persistent.DB_TLS_CERT_FILE,
    caFile: persistent.DB_TLS_CA_FILE, caFingerprint: persistent.DB_TLS_CA_SHA256,
    servername: persistent.DB_TLS_SERVERNAME, fingerprint,
    validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z', ...changes,
  }));
  publishState();
}

// Keep composition tests offline even if a future factory starts eager work.
const pools = vi.hoisted(() => [] as unknown[]);
vi.mock('pg', () => ({
  Client: class {},
  Pool: class {
    constructor(options: unknown) { pools.push(options); }
    on() {}
    async end() {}
  },
}));

describe('persistent process authority', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 5, 1));
    local.uid = 0;
    local.mode = 0o640;
    local.copied = false;
    local.reads = 0;
    local.files.set(persistent.DB_TLS_CA_FILE, caPem);
    local.files.set(persistent.DB_TLS_CERT_FILE, pem);
    approve('api');
    approve('worker');
  });

  afterEach(() => {
    local.files.clear();
    pools.length = 0;
    vi.restoreAllMocks();
  });

  it.each(['api', 'worker'] as const)('binds %s to its role and a single TLS anchor', purpose => {
    const url = purpose === 'api' ? official : workerUrl;
    const { options } = prepareConnection(url, persistent, purpose);
    expect(options).toMatchObject({
      host: '127.0.0.1', port: 5432, database: 'it_notifier', user: 'it_notifier_' + purpose,
      ssl: { ca: caPem, minVersion: 'TLSv1.2', servername: 'db.invalid', rejectUnauthorized: true },
    });
    expect(options).not.toHaveProperty('connectionString');
    const { ssl } = options;
    if (
      typeof ssl !== 'object' ||
      ssl === null ||
      !('checkServerIdentity' in ssl) ||
      typeof ssl.checkServerIdentity !== 'function'
    ) {
      throw new Error('Missing identity check');
    }
    const peer = new X509Certificate(pem).toLegacyObject();
    expect(ssl.checkServerIdentity('db.invalid', peer)).toBeUndefined();
    expect(ssl.checkServerIdentity('other.invalid', peer)).toBeInstanceOf(Error);
    expect(ssl.checkServerIdentity('db.invalid', { ...peer, subjectaltname: 'DNS:other.invalid' }))
      .toBeInstanceOf(Error);
    expect(ssl.checkServerIdentity('db.invalid', { ...peer, fingerprint256: otherPin })).toBeInstanceOf(Error);
    local.files.clear();
    expect(ssl.checkServerIdentity('db.invalid', peer)).toBeInstanceOf(Error);
  });

  it.each(['api', 'worker'] as const)('requires a new purpose-specific approval for %s data', purpose => {
    const url = purpose === 'api' ? official : workerUrl;
    const load = () => prepareConnection(url, persistent, purpose);
    expect(load().capability).toBeUndefined();
    const operation = purpose === 'api' ? 'snapshot-read' : 'monitoring-write';
    const data = { namespace: 'synthetic', manifestSha256: 'c'.repeat(64) };
    approve(purpose, { operation });
    expect(load).toThrow(invalid);
    approve(purpose, { ...data, operation: purpose === 'worker' ? 'snapshot-read' : 'monitoring-write' });
    expect(load).toThrow(invalid);
    approve(purpose, { ...data, operation });
    const current = load();
    expect(current.capability).toEqual({ ...data, operation });
    approve(purpose);
    expect(current.assertAccess).toThrow('denied');
    expect(load().capability).toBeUndefined();
  });

  it('creates separate pinned pools only through the correct process factories', async () => {
    const limits = { poolMax: 2, connectMs: 30, statementMs: 40, queryMs: 50, idleMs: 60, shutdownMs: 70 };
    const report = vi.fn();
    await expect(createDatabase(official, persistent, limits, report)).rejects.toThrow(invalid);
    await expect(createDatabaseFor('api')(workerUrl, persistent, limits, report)).rejects.toThrow(invalid);
    expect(pools).toHaveLength(0);
    const api = await createDatabaseFor('api')(official, persistent, limits, report);
    const worker = await createDatabaseFor('worker')(workerUrl, persistent, { ...limits, poolMax: 1 }, report);
    const ssl = { ca: caPem, minVersion: 'TLSv1.2', servername: 'db.invalid', rejectUnauthorized: true };
    expect(pools).toMatchObject([
      { max: 2, user: 'it_notifier_api', database: 'it_notifier', ssl },
      { max: 1, user: 'it_notifier_worker', database: 'it_notifier', ssl },
    ]);
    local.files.delete('/etc/it-notifier/api.json');
    await expect(api.probe()).rejects.toThrow('Database access denied.');
    await api.close();
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2027, 0, 1));
    await expect(worker.probe()).rejects.toThrow('Database access denied.');
    await worker.close();
    expect(report).not.toHaveBeenCalled();
  });

  it('cannot infer a purpose or profile, cross roles or fall back to the test URL', () => {
    expect(() => connectionOptions(official, persistent)).toThrow(invalid);
    expect(() => prepareConnection(official, persistent, 'worker')).toThrow(invalid);
    expect(() => prepareConnection(workerUrl, persistent, 'api')).toThrow(invalid);
    const { RUNTIME_PROFILE: _, ...missing } = persistent;
    for (const env of [missing, { ...persistent, RUNTIME_PROFILE: 'unknown' }, isolated]) {
      expect(() => prepareConnection(official, env, 'api')).toThrow(invalid);
    }
    expect(() => prepareConnection('', { ...persistent, TEST_DATABASE_URL: official }, 'api')).toThrow(invalid);
    expect(() => prepareConnection(official, { ...persistent, pgHost: '' }, 'api')).toThrow('environment overrides');
  });

  it.each([
    workerUrl, official.replace('/it_notifier?', '/it_notifier_app?'),
    official.replace('/it_notifier?', '/it_notifier_test_lab?'),
    official.replace('/it_notifier?', '/it%5Fnotifier?'),
    official.replace('/it_notifier?', '/%69t_notifier?'),
    official.replace('/it_notifier?', '/IT_NOTIFIER?'),
    official.replace('/it_notifier?', '/it%255Fnotifier?'),
    official.replace('/it_notifier?', '/x/../it_notifier?'),
    official.replace('it_notifier_api', 'it%5Fnotifier_api'),
    official.replace('127.0.0.1', 'localhost'), official.replace('127.0.0.1', '127.1'),
    official.replace('127.0.0.1', '[::1]'), official.replace('5432', '5433'),
    official.replace('5432', '05432'), official.split('?')[0]!,
    official.replace('verify-full', 'disable'), official.replace('verify-full', 'require'),
    official + '&sslmode=disable', official + '&options=unexpected',
  ])('rejects a non-canonical persistent target (%#)', url => {
    expect(() => prepareConnection(url, persistent, 'api')).toThrow(invalid);
  });

  it.each([
    { purpose: 'worker' }, { user: 'other' }, { operation: 'write' }, { database: 'other' },
    { revision: 'b'.repeat(40) }, { approvedBy: '' }, { fingerprint: otherPin },
    { validUntil: '2026-06-01T00:00:00.000Z' }, { validFrom: '2026-12-01T00:00:00.000Z' },
    { validUntil: 'never' }, { extra: true },
  ])('rejects an incompatible or expired approval (%#)', change => {
    approve('api', change);
    expect(() => prepareConnection(official, persistent, 'api')).toThrow(invalid);
  });

  it.each(['api', 'worker'] as const)('requires the configured grant path for %s', purpose => {
    const url = purpose === 'api' ? official : workerUrl;
    const key = purpose === 'api' ? 'DB_API_AUTHORIZATION_FILE' : 'DB_WORKER_AUTHORIZATION_FILE';
    const other = purpose === 'api' ? persistent.DB_WORKER_AUTHORIZATION_FILE : persistent.DB_API_AUTHORIZATION_FILE;
    for (const path of [undefined, '', other, './api.json', '/etc/it-notifier/../it-notifier/api.json']) {
      const env = { ...persistent, [key]: path };
      expect(() => prepareConnection(url, env, purpose)).toThrow(invalid);
    }
    const env = { ...persistent };
    const { assertAccess } = prepareConnection(url, env, purpose);
    env[key] = other;
    expect(assertAccess).toThrow('Database access denied.');
    env[key] = persistent[key];
    expect(assertAccess).toThrow('Database access denied.');
  });

  it('does not resume a revoked pool after the original approval reappears', () => {
    const { assertAccess } = prepareConnection(official, persistent, 'api');
    const original = local.files.get(persistent.DB_API_AUTHORIZATION_FILE)!;
    assertAccess();
    local.files.delete(persistent.DB_API_AUTHORIZATION_FILE);
    expect(assertAccess).toThrow('Database access denied.');
    local.files.set(persistent.DB_API_AUTHORIZATION_FILE, original);
    local.copied = true;
    expect(assertAccess).toThrow('Database access denied.');
    expect(() => prepareConnection(official, persistent, 'api')).toThrow(invalid);
    // Control: the very same bytes on the authorised inode still pass for a fresh policy.
    local.copied = false;
    expect(() => prepareConnection(official, persistent, 'api')).not.toThrow();
    expect(assertAccess).toThrow('Database access denied.');
  });

  it('enforces individual and joint revocation independently of valid grants and pins', () => {
    const api = () => prepareConnection(official, persistent, 'api');
    const worker = () => prepareConnection(workerUrl, persistent, 'worker');
    const a = api(), w = worker();
    a.assertAccess();
    w.assertAccess();
    publishState('api');
    expect(a.assertAccess).toThrow('Database access denied.');
    expect(api).toThrow(invalid);
    w.assertAccess();
    worker().assertAccess();
    publishState('both');
    expect(w.assertAccess).toThrow('Database access denied.');
    expect(worker).toThrow(invalid);
    expect(api).toThrow(invalid);
  });

  it('never consults administrative state for the isolated profile', () => {
    prepareConnection(address, isolated).assertAccess();
    expect(local.reads).toBe(0);
  });

  it('refuses duplicate keys and never returns an approval or credentials in an error', () => {
    const path = persistent.DB_API_AUTHORIZATION_FILE;
    const original = local.files.get(path)!;
    local.files.set(path, '{"user":"unexpected",' + original.slice(1));
    publishState();
    expect(() => prepareConnection(official, persistent, 'api')).toThrow(invalid);
    approve('api', { approvedBy: 'postgres://invalid:synthetic@db.invalid' });
    expect(() => prepareConnection(official, persistent, 'api')).toThrow(invalid);
  });

  it('rejects trailing bytes inside a single PEM block even with the original pin', () => {
    const extra = Buffer.concat([Buffer.from(der, 'base64'), Buffer.from([0])]);
    local.files.set(persistent.DB_TLS_CERT_FILE, pem.replace(der, extra.toString('base64')));
    expect(() => prepareConnection(official, persistent, 'api')).toThrow(invalid);
  });

  it('refuses missing, malformed or writable approvals without exposing local errors', () => {
    const prepare = () => prepareConnection(official, persistent, 'api');
    local.uid = 1000;
    expect(prepare).toThrow(invalid);
    local.uid = 0;
    local.mode = 0o666;
    expect(prepare).toThrow(invalid);
    local.mode = 0o640;
    local.files.set('/etc/it-notifier/api.json', '{');
    expect(prepare).toThrow(invalid);
    local.files.delete('/etc/it-notifier/api.json');
    expect(prepare).toThrow(invalid);
  });

  it('rejects changed or missing public material and multiple anchors', () => {
    const prepare = () => prepareConnection(official, persistent, 'api');
    for (const data of ['invalid', pem + pem, pem.replace(der, 'A' + der.slice(1))]) {
      local.files.set(persistent.DB_TLS_CERT_FILE, data);
      expect(prepare).toThrow(invalid);
    }
    local.files.delete(persistent.DB_TLS_CERT_FILE);
    expect(prepare).toThrow(invalid);
  });

  it('rejects CA replacement, missing IP SAN and pin reuse', () => {
    const { options } = prepareConnection(official, persistent, 'api');
    const peer = new X509Certificate(pem).toLegacyObject();
    if (!options.ssl || !('checkServerIdentity' in options.ssl)) throw new Error();
    expect(options.ssl.checkServerIdentity('db.invalid', { ...peer, subjectaltname: 'DNS:db.invalid' })).toBeInstanceOf(Error);
    const load = () => prepareConnection(official, persistent, 'api');
    local.files.set(persistent.DB_TLS_CA_FILE, pem);
    expect(load).toThrow(invalid);
    local.files.set(persistent.DB_TLS_CA_FILE, caPem);
    approve('api', { caFingerprint: fingerprint });
    expect(load).toThrow(invalid);
    approve('api', { caFingerprint: otherPin });
    expect(() => prepareConnection(official, { ...persistent, DB_TLS_CA_SHA256: otherPin }, 'api')).toThrow(invalid);
  });

  it('rejects mismatched pins and DNS even when the grant matches the supplied settings', () => {
    approve('api', { fingerprint: otherPin });
    expect(() => prepareConnection(official, { ...persistent, DB_TLS_CERT_SHA256: otherPin }, 'api'))
      .toThrow(invalid);
    approve('api', { servername: 'other.invalid' });
    expect(() => prepareConnection(official, { ...persistent, DB_TLS_SERVERNAME: 'other.invalid' }, 'api'))
      .toThrow(invalid);
    expect(() => prepareConnection(official, { ...persistent, DB_TLS_CERT_SHA256: '' }, 'api')).toThrow(invalid);
  });

  it.each([2023, 2035])('rejects a certificate outside its validity period in %i', year => {
    approve('api', { validFrom: '2020-01-01T00:00:00.000Z', validUntil: '2040-01-01T00:00:00.000Z' });
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(year, 0, 1));
    expect(() => prepareConnection(official, persistent, 'api')).toThrow(invalid);
  });

  it('does not adopt a replacement approval into an existing pool', () => {
    const { assertAccess } = prepareConnection(official, persistent, 'api');
    approve('api', { validUntil: '2028-01-01T00:00:00.000Z' });
    expect(assertAccess).toThrow('Database access denied');
  });
});
