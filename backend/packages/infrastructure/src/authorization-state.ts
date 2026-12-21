import { createHash } from 'node:crypto';
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readSync, type BigIntStats,
} from 'node:fs';
import { join } from 'node:path';

export type Purpose = 'api' | 'worker';
type Decision = { generation: number } & (
  | { status: 'revoked'; approvalId: null; grantSha256: null }
  | { status: 'approved'; approvalId: string; grantSha256: string }
);
export type State = {
  schemaVersion: 1;
  stateVersion: number;
  purposes: Record<Purpose, Decision>;
};

export function digest(data: string): string {
  return createHash('sha256').update(data).digest('hex');
}

function exact(value: unknown, keys: string[]): void {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every(k => Object.hasOwn(value, k))) {
    throw new Error('Invalid authorisation fields.');
  }
}

function validate(state: State): void {
  exact(state, ['schemaVersion', 'stateVersion', 'purposes']);
  exact(state.purposes, ['api', 'worker']);
  if (state.schemaVersion !== 1 || !Number.isSafeInteger(state.stateVersion) || state.stateVersion < 1) {
    throw new Error('Invalid state version.');
  }
  for (const purpose of ['api', 'worker'] as const) {
    const d = state.purposes[purpose];
    exact(d, ['generation', 'status', 'approvalId', 'grantSha256']);
    if (!Number.isSafeInteger(d.generation) || d.generation < 1 || d.generation > state.stateVersion) {
      throw new Error('Invalid generation.');
    }
    if (d.status === 'revoked' && d.approvalId === null && d.grantSha256 === null) continue;
    if (d.status !== 'approved' || typeof d.approvalId !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(d.approvalId) ||
        typeof d.grantSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(d.grantSha256)) {
      throw new Error('Invalid decision.');
    }
  }
  if (state.purposes.api.approvalId && state.purposes.api.approvalId === state.purposes.worker.approvalId) {
    throw new Error('Repeated approval identity.');
  }
}

// Detect accidental corruption of the entire state, including the version.
// Integrity against a malicious writer still depends on filesystem permissions.
export function encodeState(state: State): string {
  validate(state);
  return JSON.stringify({ ...state, checksum: digest(JSON.stringify(state)) });
}

function unchanged(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino && a.ctimeNs === b.ctimeNs &&
    a.mtimeNs === b.mtimeNs && a.size === b.size && a.nlink === b.nlink &&
    a.mode === b.mode && a.uid === b.uid && a.gid === b.gid;
}

class SupersededState extends Error {}

const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

// Internal filesystem boundary. Production has no URL, environment or CLI override.
// Tests use a private temporary root and their own uid without requiring privileges.
export class AuthorizationStore {
  readonly grants: string;
  readonly directory: string;
  readonly bindings: string;
  readonly stateFile: string;

  constructor(private readonly root = '/', readonly owner = 0) {
    this.grants = join(root, 'etc/it-notifier');
    this.directory = join(root, 'var/lib/it-notifier/authorization');
    this.bindings = join(this.directory, 'bindings');
    this.stateFile = join(this.directory, 'state.json');
  }

  checkDirectory(path: string) {
    let current = this.root;
    for (const part of ['', ...path.slice(this.root.length).split('/').filter(Boolean)]) {
      current = join(current, part);
      const dir = lstatSync(current);
      if (!dir.isDirectory() || dir.uid !== this.owner || (dir.mode & 0o022)) {
        throw new Error('Unsafe authorisation directory.');
      }
    }
  }

  private read(path: string, binding?: string): string {
    const fd = openSync(path, flags);
    try {
      const before = fstatSync(fd, { bigint: true });
      if (!binding && before.nlink === 0n) throw new SupersededState();
      if (!before.isFile() || before.uid !== BigInt(this.owner) || (before.mode & 0o022n) ||
          before.size < 1n || before.size > 16384n || before.nlink !== (binding ? 2n : 1n)) {
        throw new Error('Unsafe authorisation file.');
      }
      const bytes = Buffer.alloc(Number(before.size));
      if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) throw new Error('Incomplete read.');
      if (binding) {
        const link = openSync(binding, flags);
        try {
          if (!unchanged(before, fstatSync(link, { bigint: true })) ||
              !unchanged(before, lstatSync(binding, { bigint: true }))) {
            throw new Error('Unbound grant.');
          }
        } finally {
          closeSync(link);
        }
      }
      if (!unchanged(before, fstatSync(fd, { bigint: true })) ||
          !unchanged(before, lstatSync(path, { bigint: true }))) {
        if (!binding && fstatSync(fd, { bigint: true }).nlink === 0n) throw new SupersededState();
        throw new Error('Unstable authorisation.');
      }
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } finally {
      closeSync(fd);
    }
  }

  readState(): State {
    this.checkDirectory(this.directory);
    let text: string;
    try {
      text = this.read(this.stateFile);
    } catch (error) {
      // A concurrent atomic publication detached the open descriptor. Discard
      // it and read the current name once, even if only the other role changed.
      if (!(error instanceof SupersededState)) throw error;
      this.checkDirectory(this.directory);
      text = this.read(this.stateFile);
    }
    const { checksum, ...state } = JSON.parse(text);
    if (typeof checksum !== 'string' || text !== encodeState(state)) throw new Error('Corrupt state.');
    return state;
  }

  readGrant(purpose: Purpose, decision: Decision): string {
    if (decision.status !== 'approved') throw new Error('Revoked decision.');
    this.checkDirectory(this.grants);
    this.checkDirectory(this.bindings);
    const name = purpose + '.json';
    const text = this.read(join(this.grants, name), join(this.bindings, name));
    if (digest(text) !== decision.grantSha256) throw new Error('Grant digest mismatch.');
    const grant = JSON.parse(text);
    if (text.trim() !== JSON.stringify(grant) || grant.purpose !== purpose ||
        grant.approvalId !== decision.approvalId || grant.generation !== decision.generation) {
      throw new Error('Grant identity mismatch.');
    }
    return text;
  }

  readApproval(purpose: Purpose): string {
    const first = this.readState();
    const original = first.purposes[purpose];
    const text = this.readGrant(purpose, original);
    const last = this.readState();
    const current = last.purposes[purpose];
    // A change to the other purpose alone must not poison this pool.
    if (last.stateVersion < first.stateVersion || current.status !== 'approved' ||
        current.approvalId !== original.approvalId || current.generation !== original.generation ||
        current.grantSha256 !== original.grantSha256) throw new Error('Decision changed.');
    return text;
  }
}
