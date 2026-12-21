import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { X509Certificate } from 'node:crypto';
import {
  fsyncSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync,
  statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareConnection } from '../src/connection-policy.js';
import { administer } from '../src/authorization-admin.js';
import { AuthorizationStore, type Purpose } from '../src/authorization-state.js';

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, renameSync: vi.fn(fs.renameSync), fsyncSync: vi.fn(fs.fsyncSync),
    writeFileSync: vi.fn(fs.writeFileSync), linkSync: vi.fn(fs.linkSync) };
});

// Same inert offline certificate as the policy tests. No sockets or server configuration.
const der = 'MIH1MIGooAMCAQICAQEwBQYDK2VwMBcxFTATBgNVBAMMDHRlc3QuaW52YWxpZDAeFw0yNDAxMDEwMDAwMDBaFw0zNDAxMDEwMDAwMDBaMBcxFTATBgNVBAMMDHRlc3QuaW52YWxpZDAqMAUGAytlcAMhAEJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCoxkwFzAVBgNVHREEDjAMggpkYi5pbnZhbGlkMAUGAytlcANBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const pem = '-----BEGIN CERTIFICATE-----\n' + der + '\n-----END CERTIFICATE-----\n';
let root: string, store: AuthorizationStore;

function approval(purpose: Purpose, expectedVersion: number) {
  return {
    action: 'approve', purpose, expectedVersion, groupId: process.getgid!() || (purpose === 'api' ? 1 : 2),
    grant: {
      approvedBy: 'test-maintainer', operation: 'readiness', profile: 'persistent-local',
      purpose, host: '127.0.0.1', port: 5432, database: 'it_notifier', user: 'it_notifier_' + purpose,
      revision: 'a'.repeat(40), file: join(root, 'cert.pem'), servername: 'db.invalid',
      fingerprint: new X509Certificate(pem).fingerprint256,
      validFrom: '2026-01-01T00:00:00.000Z', validUntil: '2027-01-01T00:00:00.000Z',
    },
  } as const;
}
function revoke(purpose: Purpose | 'both', expectedVersion: number) {
  return administer(store, { action: 'revoke', purpose, expectedVersion });
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 5, 1));
  root = mkdtempSync(join(tmpdir(), 'it-notifier-admin-'));
  store = new AuthorizationStore(root, process.getuid!());
  mkdirSync(store.grants, { recursive: true, mode: 0o700 });
  mkdirSync(store.bindings, { recursive: true, mode: 0o700 });
  writeFileSync(join(root, 'cert.pem'), pem);
  const initial = administer(store, { action: 'initialise' });
  expect(initial.stateVersion).toBe(1);
  for (const purpose of ['api', 'worker'] as const) {
    expect(() => store.readApproval(purpose)).toThrow('Revoked decision');
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  rmSync(root, { recursive: true, force: true });
});

it('publishes distinct identities, preserves the other purpose and revokes both in one rename', () => {
  const api = administer(store, approval('api', 1));
  const original = store.readApproval('api');
  const worker = administer(store, approval('worker', api.stateVersion));
  const independent = new AuthorizationStore(root, process.getuid!());
  const workerText = independent.readApproval('worker');
  expect(workerText).not.toBe(original);
  const denied = revoke('api', worker.stateVersion);
  expect(() => independent.readApproval('api')).toThrow('Revoked decision');
  expect(store.readApproval('worker')).toBe(workerText);
  const path = join(store.grants, 'api.json');
  expect(readFileSync(path, 'utf8')).toBe(original);
  expect(statSync(path).nlink).toBe(1);
  const next = administer(store, approval('api', denied.stateVersion));
  expect(next.purposes.api.approvalId).not.toBe(api.purposes.api.approvalId);
  expect(next.purposes.api.generation).toBeGreaterThan(denied.purposes.api.generation);
  expect(independent.readApproval('api')).not.toBe(original);
  expect(statSync(path).nlink).toBe(2);
  expect(statSync(path).mode & 0o777).toBe(0o640);
  vi.mocked(renameSync).mockClear();
  revoke('both', next.stateVersion);
  expect(renameSync).toHaveBeenCalledExactlyOnceWith(expect.any(String), store.stateFile);
  for (const purpose of ['api', 'worker'] as const) {
    expect(() => independent.readApproval(purpose)).toThrow('Revoked decision');
  }
});

it('prevents a competing writer and rejects stale updates after the lock is released', () => {
  const read = store.readState.bind(store);
  const competitor = new AuthorizationStore(root, process.getuid!());
  vi.spyOn(store, 'readState').mockImplementationOnce(() => {
    expect(() => administer(competitor, { action: 'revoke', purpose: 'both', expectedVersion: 1 }))
      .toThrow(/flock/);
    return read();
  });
  const current = administer(store, approval('api', 1));
  expect(() => revoke('both', 1)).toThrow('Stale administrative decision');
  expect(read()).toEqual(current);
  expect(() => administer(store, { action: 'initialise' })).toThrow('Existing');
  expect(() => administer(store, { action: 'recover', versionFloor: 42 })).toThrow('versioned revocation');
});

it.each(['missing', 'corrupt'])('requires explicit recovery after %s state and never reconstructs approval', mode => {
  const approved = administer(store, approval('api', 1));
  expect(store.readApproval('api')).toBeTruthy();
  if (mode === 'missing') unlinkSync(store.stateFile);
  else writeFileSync(store.stateFile, '{');
  expect(() => administer(store, approval('api', approved.stateVersion))).toThrow();
  expect(() => administer(store, { action: 'initialise' })).toThrow();
  const recovered = administer(store, { action: 'recover', versionFloor: approved.stateVersion });
  expect(recovered.stateVersion).toBeGreaterThan(approved.stateVersion);
  expect(() => store.readApproval('api')).toThrow('Revoked decision');
  expect(() => store.readApproval('worker')).toThrow('Revoked decision');
});

it.each([{ approvalId: 'reuse' }, { generation: 4 }, { purpose: 'worker' }, { revision: 'bad' },
  { servername: 'other.invalid' }, { user: 'other' }, { approvedBy: '' }, { password: 'invalid' }])(
  'refuses unsafe input before changing a decision (%#)', change => {
    const request = approval('api', 1);
    expect(() => administer(store, { ...request, grant: { ...request.grant, ...change } })).toThrow();
    expect(store.readState().stateVersion).toBe(1);
    expect(() => store.readApproval('api')).toThrow('Revoked decision');
  },
);

const fail = () => { throw new Error('simulated I/O failure'); };
it.each(['write', 'sync', 'rename', 'directory-sync'])('never reports successful revocation after failed %s', phase => {
  const current = administer(store, approval('api', 1));
  const original = store.readApproval('api');
  if (phase === 'write') vi.mocked(writeFileSync).mockImplementationOnce(fail);
  if (phase === 'sync') vi.mocked(fsyncSync).mockImplementationOnce(fail);
  if (phase === 'rename') vi.mocked(renameSync).mockImplementationOnce(fail);
  if (phase === 'directory-sync') {
    vi.mocked(fsyncSync).mockImplementationOnce(vi.mocked(fsyncSync).getMockImplementation()!)
      .mockImplementationOnce(fail);
  }
  expect(() => revoke('api', current.stateVersion)).toThrow('simulated I/O failure');
  if (phase === 'directory-sync') expect(() => store.readApproval('api')).toThrow('Revoked decision');
  else expect(store.readApproval('api')).toBe(original); // Denial was never published.
});

it.each(['grant', 'link', 'binding-sync', 'activation'])('remains revoked when replacement fails at %s', phase => {
  const current = administer(store, approval('api', 1));
  expect(store.readApproval('api')).toBeTruthy();
  if (phase === 'link') vi.mocked(linkSync).mockImplementationOnce(fail);
  if (phase === 'binding-sync') {
    const link = vi.mocked(linkSync).getMockImplementation()!;
    vi.mocked(linkSync).mockImplementationOnce((path, destination) => {
      link(path, destination);
      vi.mocked(fsyncSync).mockImplementationOnce(fail);
    });
  }
  if (phase === 'grant' || phase === 'activation') {
    const rename = vi.mocked(renameSync).getMockImplementation()!;
    let count = 0;
    vi.mocked(renameSync).mockImplementation((from, to) => {
      if (++count === (phase === 'grant' ? 2 : 3)) fail();
      rename(from, to);
    });
  }
  expect(() => administer(store, approval('api', current.stateVersion))).toThrow('simulated I/O failure');
  expect(() => store.readApproval('api')).toThrow('Revoked decision');
});

it('keeps the original policy latched across revocation and a new administrative approval', () => {
  const read = store.readApproval.bind(store);
  vi.spyOn(AuthorizationStore.prototype, 'readApproval').mockImplementation(read);
  const request = approval('api', 1);
  const { grant } = request;
  const env = {
    RUNTIME_PROFILE: 'persistent-local', DB_API_AUTHORIZATION_FILE: '/etc/it-notifier/api.json',
    DB_TLS_CERT_FILE: grant.file, DB_TLS_SERVERNAME: grant.servername,
    DB_RUNTIME_REVISION: grant.revision, DB_TLS_CERT_SHA256: grant.fingerprint,
  };
  const prepare = () => prepareConnection(
    'postgres://it_notifier_api:synthetic@127.0.0.1:5432/it_notifier?sslmode=verify-full', env, 'api');
  const current = administer(store, request);
  const original = prepare(), unobserved = prepare();
  original.assertAccess();
  const denied = revoke('api', current.stateVersion);
  expect(original.assertAccess).toThrow('Database access denied.');
  expect(prepare).toThrow(/^PostgreSQL connection configuration is invalid[.]$/);
  administer(store, approval('api', denied.stateVersion));
  prepare().assertAccess();
  expect(original.assertAccess).toThrow('Database access denied.');
  expect(unobserved.assertAccess).toThrow('Database access denied.');
});

it('can revoke both even while the grant directory is absent', () => {
  const current = administer(store, approval('api', 1));
  renameSync(store.grants, join(root, 'backup'));
  revoke('both', current.stateVersion);
  renameSync(join(root, 'backup'), store.grants);
  expect(() => store.readApproval('api')).toThrow('Revoked decision');
});

it('keeps both denials when binding cleanup fails after the atomic state publication', () => {
  const current = administer(store, approval('api', 1));
  renameSync(store.bindings, join(root, 'backup'));
  expect(() => revoke('both', current.stateVersion)).toThrow(/ENOENT/);
  renameSync(join(root, 'backup'), store.bindings);
  expect(() => store.readApproval('api')).toThrow('Revoked decision');
  expect(() => store.readApproval('worker')).toThrow('Revoked decision');
});

it('two independent processes observe individual and joint decisions on their next checks', async () => {
  const api = administer(store, approval('api', 1));
  const active = administer(store, approval('worker', api.stateVersion));
  const module = new URL('../dist/authorization-state.js', import.meta.url).href;
  const script = [
    'import { createInterface } from "node:readline";',
    'import { AuthorizationStore } from ' + JSON.stringify(module) + ';',
    'const store = new AuthorizationStore(process.argv[1], process.getuid());',
    'for await (const _ of createInterface({ input: process.stdin })) {',
    '  try { store.readApproval(process.argv[2]); console.log("approved"); }',
    '  catch (error) { if (error.message !== "Revoked decision.") throw error; console.log("revoked"); }',
    '}',
  ].join('\n');
  function reader(purpose: Purpose) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, root, purpose], {
      env: { OPENSSL_CONF: '' }, stdio: ['pipe', 'pipe', 'pipe'], timeout: 4000,
    });
    const closed = once(child, 'close');
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let stderr = '';
    child.stderr.on('data', data => { stderr += data; });
    return {
      async check() {
        child.stdin.write('check\n');
        return (await lines.next()).value;
      },
      async stop() {
        child.stdin.end();
        const [status, signal] = await closed;
        expect(signal).toBeNull();
        expect(status, stderr).toBe(0);
        expect(stderr).toBe('');
      },
    };
  }
  const readers = [reader('api'), reader('worker')];
  const decisions = () => Promise.all(readers.map(r => r.check()));
  try {
    expect(await decisions()).toEqual(['approved', 'approved']);
    const partial = revoke('api', active.stateVersion);
    expect(await decisions()).toEqual(['revoked', 'approved']);
    const restored = administer(store, approval('api', partial.stateVersion));
    expect(await decisions()).toEqual(['approved', 'approved']);
    revoke('both', restored.stateVersion);
    expect(await decisions()).toEqual(['revoked', 'revoked']);
  } finally {
    await Promise.all(readers.map(r => r.stop()));
  }
});
