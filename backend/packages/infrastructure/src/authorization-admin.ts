// Offline maintainer entry point. Never import this module from a runtime entry point.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  closeSync, constants, fchmodSync, fchownSync, fstatSync, fsyncSync, linkSync,
  lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { AuthorizationStore, digest, encodeState, type Purpose, type State } from './authorization-state.js';
import { validateGrant } from './connection-policy.js';

type Request =
  | { action: 'initialise' }
  | { action: 'recover'; versionFloor: number }
  | { action: 'revoke'; expectedVersion: number; purpose: Purpose | 'both' }
  | { action: 'approve'; expectedVersion: number; purpose: Purpose; groupId: number; grant: Record<string, unknown> };

function revoked(generation: number) {
  return { generation, status: 'revoked', approvalId: null, grantSha256: null } as const;
}

function syncDirectory(path: string) {
  const fd = openSync(path, constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_RDONLY);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Never truncate an existing file. In particular the old grant may still have two names.
function publish(path: string, contents: string, gid: number) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, contents, 'utf8');
      fchownSync(fd, -1, gid);
      fchmodSync(fd, 0o640);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
  // After rename a failure is indeterminate. Never roll back to the previous approval.
  syncDirectory(dirname(path));
}

function removeBinding(store: AuthorizationStore, purpose: Purpose) {
  store.checkDirectory(store.bindings);
  const path = join(store.bindings, purpose + '.json');
  if (lstatSync(path, { throwIfNoEntry: false })) unlinkSync(path);
  syncDirectory(store.bindings);
}

function update(store: AuthorizationStore, request: Request): State {
  const sharedGroup = lstatSync(store.directory).gid;
  function commit(state: State) {
    const text = encodeState(state);
    publish(store.stateFile, text, sharedGroup);
    if (encodeState(store.readState()) !== text) throw new Error('State publication unconfirmed.');
  }

  const both = ['api', 'worker'] as const;
  if (request.action === 'initialise' || request.action === 'recover') {
    let floor = 0;
    if (request.action === 'initialise') {
      const paths = [store.stateFile, ...both.flatMap(p =>
        [join(store.grants, p + '.json'), join(store.bindings, p + '.json')])];
      if (paths.some(path => lstatSync(path, { throwIfNoEntry: false }))) throw new Error('Existing installation.');
    } else {
      floor = request.versionFloor;
      if (!Number.isSafeInteger(floor) || floor < 1) throw new Error('Missing recovery floor.');
      let current: State | undefined;
      try { current = store.readState(); } catch { /* Recovery can only publish two denials. */ }
      if (current) throw new Error('Use a versioned revocation.');
    }
    const state: State = {
      schemaVersion: 1, stateVersion: floor + 1,
      purposes: { api: revoked(floor + 1), worker: revoked(floor + 1) },
    };
    commit(state);
    for (const purpose of both) removeBinding(store, purpose);
    return state;
  }

  const state = store.readState();
  if (request.expectedVersion !== state.stateVersion) throw new Error('Stale administrative decision.');
  const purpose = request.purpose;
  if (purpose !== 'api' && purpose !== 'worker' && !(request.action === 'revoke' && purpose === 'both')) {
    throw new Error('Invalid purpose.');
  }
  const targets = purpose === 'both' ? both : [purpose];
  for (const target of targets) state.purposes[target] = revoked(state.purposes[target].generation + 1);
  state.stateVersion++;

  if (request.action === 'revoke') {
    // Both purposes, if requested, are revoked by the very same rename.
    commit(state);
    for (const target of targets) removeBinding(store, target);
    return state;
  }
  if (request.action !== 'approve' || purpose === 'both') throw new Error('Invalid action.');

  const { grant, groupId } = request;
  if (!Number.isInteger(groupId) || groupId < 1 || groupId >= 0xffffffff ||
      !grant || typeof grant !== 'object' || Array.isArray(grant) ||
      Object.hasOwn(grant, 'approvalId') || Object.hasOwn(grant, 'generation')) {
    throw new Error('Invalid approval request.');
  }
  if (typeof grant.caFingerprint !== 'string' || typeof grant.caFile !== 'string' ||
      grant.caFingerprint === grant.fingerprint || grant.caFile === grant.file) {
    throw new Error('Independent CA approval required.');
  }
  const approvalId = randomUUID();
  const generation = state.purposes[purpose].generation + 1;
  const text = JSON.stringify({ ...grant, approvalId, generation });
  if (Buffer.byteLength(text) > 16384) throw new Error('Oversized grant.');
  validateGrant(text, purpose);
  const decision = { generation, status: 'approved', approvalId, grantSha256: digest(text) } as const;
  const approved: State = {
    schemaVersion: 1, stateVersion: state.stateVersion + 1, purposes: { ...state.purposes, [purpose]: decision },
  };
  encodeState(approved); // Check counters before changing any files.

  commit(state);
  removeBinding(store, purpose);
  const name = purpose + '.json';
  const path = join(store.grants, name);
  publish(path, text, groupId);
  linkSync(path, join(store.bindings, name));
  syncDirectory(store.bindings);
  const prepared = store.readGrant(purpose, decision);
  validateGrant(prepared, purpose);
  commit(approved);
  return approved;
}

export function administer(store: AuthorizationStore, request: Request): State {
  store.checkDirectory(store.directory);
  const lock = openSync(join(store.directory, 'administration.lock'),
    constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const stat = fstatSync(lock);
    if (!stat.isFile() || stat.uid !== store.owner || stat.nlink !== 1 || (stat.mode & 0o077)) {
      throw new Error('Unsafe administrative lock.');
    }
    // flock on the inherited open file description survives until the parent closes it.
    execFileSync('/usr/bin/flock', ['--exclusive', '--nonblock', '3'], {
      stdio: ['ignore', 'ignore', 'ignore', lock], env: {}, timeout: 5000,
    });
    // A missing grant directory must never prevent durable denial.
    if (request.action === 'approve' || request.action === 'initialise') {
      store.checkDirectory(store.bindings);
      store.checkDirectory(store.grants);
    }
    if (store.owner === 0 && request.action === 'approve') {
      const other = request.purpose === 'api' ? 'worker.json' : 'api.json';
      if (request.groupId === lstatSync(store.directory).gid ||
          request.groupId === lstatSync(join(store.grants, other), { throwIfNoEntry: false })?.gid) {
        throw new Error('Separate grant groups required.');
      }
    }
    return update(store, request);
  } finally {
    closeSync(lock);
  }
}

if (import.meta.main) {
  try {
    if (process.getuid?.() !== 0 || process.argv.length !== 2) throw new Error();
    const store = new AuthorizationStore();
    const text = readFileSync(0, 'utf8').trim();
    const request: Request = JSON.parse(text);
    if (Buffer.byteLength(text) > 32768 || text !== JSON.stringify(request)) throw new Error();
    const keys = {
      initialise: ['action'], recover: ['action', 'versionFloor'],
      revoke: ['action', 'expectedVersion', 'purpose'],
      approve: ['action', 'expectedVersion', 'purpose', 'groupId', 'grant'],
    }[request.action];
    if (!Array.isArray(keys) || Object.keys(request).length !== keys.length ||
        !keys.every(key => Object.hasOwn(request, key))) throw new Error();
    const state = administer(store, request);
    console.log(JSON.stringify({ action: request.action, stateVersion: state.stateVersion,
      api: state.purposes.api.status, worker: state.purposes.worker.status }));
  } catch {
    console.error('Authorisation update failed or unconfirmed. Verify protected state before use.');
    process.exitCode = 1;
  }
}
