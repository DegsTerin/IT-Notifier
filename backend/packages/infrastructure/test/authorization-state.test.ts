import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readSync, renameSync,
  rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthorizationStore, digest, encodeState, type State } from '../src/authorization-state.js';

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, readSync: vi.fn(fs.readSync) };
});

let root: string, store: AuthorizationStore, grant: string, binding: string, state: State;
const revoked = { generation: 2, status: 'revoked', approvalId: null, grantSha256: null } as const;
const read = () => store.readApproval('api');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'it-notifier-state-'));
  store = new AuthorizationStore(root, process.getuid!());
  mkdirSync(store.grants, { recursive: true, mode: 0o700 });
  mkdirSync(store.bindings, { recursive: true, mode: 0o700 });
  grant = join(store.grants, 'api.json');
  binding = join(store.bindings, 'api.json');
  const approvalId = randomUUID();
  const text = JSON.stringify({ purpose: 'api', approvalId, generation: 1 });
  writeFileSync(grant, text, { mode: 0o600 });
  linkSync(grant, binding);
  state = { schemaVersion: 1, stateVersion: 2, purposes: {
    api: { generation: 1, approvalId, status: 'approved', grantSha256: digest(text) }, worker: revoked,
  } };
  writeFileSync(store.stateFile, encodeState(state), { mode: 0o600 });
  expect(read()).toBe(text);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(readSync).mockReset();
  rmSync(root, { recursive: true, force: true });
});

it('rejects identical bytes copied after removal even with an unchanged approved state', () => {
  const original = read();
  unlinkSync(grant);
  expect(read).toThrow();
  copyFileSync(binding, grant);
  expect(readFileSync(grant, 'utf8')).toBe(original);
  expect(statSync(binding).ino).not.toBe(statSync(grant).ino);
  expect(read).toThrow();
  // Match the link count as well. Only the device/inode comparison can now distinguish the copies.
  linkSync(grant, join(root, 'other'));
  linkSync(binding, join(root, 'other-binding'));
  expect(read).toThrow('Unbound grant');
});

it('rejects an in-place change even though both names still share the same inode', () => {
  writeFileSync(grant, read() + '\n');
  expect(statSync(binding).ino).toBe(statSync(grant).ino);
  expect(read).toThrow('digest mismatch');
});

it('rejects the original grant even after the entire configuration directory is restored', () => {
  const original = read();
  renameSync(store.grants, join(root, 'old'));
  mkdirSync(store.grants, { mode: 0o700 });
  writeFileSync(grant, original, { mode: 0o600 });
  expect(read).toThrow();
  state.purposes.api = revoked;
  writeFileSync(store.stateFile, encodeState(state));
  expect(read).toThrow('Revoked decision');
});

it('demonstrates the boundary of trust when all local authority is rolled back together', () => {
  const previous = encodeState(state);
  const original = read();
  state.purposes.api = revoked;
  writeFileSync(store.stateFile, encodeState(state));
  expect(read).toThrow('Revoked decision');
  unlinkSync(grant);
  unlinkSync(binding);
  writeFileSync(grant, original, { mode: 0o600 });
  linkSync(grant, binding);
  writeFileSync(store.stateFile, previous);
  expect(read()).toBe(original);
});

it.each(['state', 'grant', 'binding', 'ancestor'])('rejects a symbolic link for %s', target => {
  const path = { state: store.stateFile, grant, binding, ancestor: join(root, 'var/lib') }[target]!;
  const original = join(root, 'original');
  renameSync(path, original);
  symlinkSync(original, path);
  expect(read).toThrow();
});

it.each(['state', 'grant', 'binding', 'ancestor'])('rejects unsafe permissions for %s', target => {
  const path = { state: store.stateFile, grant, binding, ancestor: join(root, 'etc') }[target]!;
  chmodSync(path, 0o777);
  expect(read).toThrow(/Unsafe authorisation/);
});

it('rejects a different owner and absent state or binding', () => {
  expect(() => new AuthorizationStore(root, process.getuid!() + 1).readApproval('api')).toThrow('Unsafe');
  unlinkSync(store.stateFile);
  expect(read).toThrow(/ENOENT/);
  writeFileSync(store.stateFile, encodeState(state), { mode: 0o600 });
  expect(read()).toBeTruthy();
  unlinkSync(binding);
  expect(read).toThrow();
});

it.each(['truncated', 'invalid-utf8', 'oversized', 'duplicate', 'checksum', 'version', 'extra', 'unsafe-counter'])(
  'fails closed on %s state without changing any grant', scenario => {
    const data = encodeState(state);
    const damaged = {
      truncated: data.slice(0, -2), 'invalid-utf8': Buffer.from([0xff]), oversized: ' '.repeat(16385),
      duplicate: '{"stateVersion":2,' + data.slice(1), checksum: data.replace('"checksum":"', '"checksum":"0'),
      version: data.replace('"stateVersion":2', '"stateVersion":3'), extra: '{"x":1,' + data.slice(1),
      'unsafe-counter': data.replace('"generation":1', '"generation":9007199254740992'),
    }[scenario]!;
    writeFileSync(store.stateFile, damaged);
    expect(read).toThrow();
  },
);

it.each(['generation', 'approvalId', 'purpose', 'legacy'])('rejects %s mismatches even with a matching digest', field => {
  const value = JSON.parse(read());
  if (field === 'legacy') {
    delete value.approvalId;
    delete value.generation;
  } else {
    value[field] = { generation: 2, approvalId: randomUUID(), purpose: 'worker' }[field];
  }
  const changed = JSON.stringify(value);
  writeFileSync(grant, changed);
  state.purposes.api.grantSha256 = digest(changed);
  writeFileSync(store.stateFile, encodeState(state));
  expect(read).toThrow('identity mismatch');
});

it.each(['api', 'worker'] as const)('rechecks the applicable decision across an overlapping %s change', purpose => {
  const original = read();
  const readGrant = store.readGrant.bind(store);
  vi.spyOn(store, 'readGrant').mockImplementationOnce((role, decision) => {
    const text = readGrant(role, decision);
    state.stateVersion++;
    state.purposes[purpose] = { ...revoked, generation: 3 };
    writeFileSync(store.stateFile, encodeState(state));
    return text;
  });
  if (purpose === 'api') expect(read).toThrow('Decision changed');
  else expect(read()).toBe(original);
});

it('enforces the persisted decision in a fresh Node process with the same intact grant', () => {
  const module = new URL('../dist/authorization-state.js', import.meta.url).href;
  const child = () => {
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', [
      'import { AuthorizationStore } from ' + JSON.stringify(module) + ';',
      'const store = new AuthorizationStore(process.argv[1], process.getuid());',
      'try { store.readApproval("api"); console.log("approved"); }',
      'catch (error) { if (error.message !== "Revoked decision.") throw error; console.log("revoked"); }',
    ].join('\n'), root], {
      env: { OPENSSL_CONF: '' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000, encoding: 'utf8',
    });
    expect(run.error).toBeUndefined();
    expect(run.signal).toBeNull();
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toBe('');
    return run.stdout.trim();
  };
  expect(child()).toBe('approved');
  state.purposes.api = revoked;
  writeFileSync(store.stateFile, encodeState(state));
  expect(child()).toBe('revoked');
});

it.each(['api', 'worker'] as const)('discards a detached state descriptor on atomic %s revocation', purpose => {
  const original = read();
  const replacement = join(store.directory, 'next');
  state.stateVersion++;
  state.purposes[purpose] = { ...revoked, generation: 3 };
  writeFileSync(replacement, encodeState(state), { mode: 0o600 });
  const readBytes = vi.mocked(readSync).getMockImplementation()!;
  vi.mocked(readSync).mockImplementationOnce((...args) => {
    const count = readBytes(...args);
    renameSync(replacement, store.stateFile);
    return count;
  });
  if (purpose === 'api') expect(read).toThrow('Revoked decision');
  else expect(read()).toBe(original);
});
