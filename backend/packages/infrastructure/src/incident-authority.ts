import { incidentInventory, resourceInventory, resourceScope, type Inventory, normaliseForInventory, normaliseResult, type CollectionRequest, type SourceResult } from '@it-notifier/application';
import { randomUUID } from 'node:crypto';
import { validNamespace } from './monitoring-store.js';

export type Capability = 'incident-write' | 'incident-abandon' | 'incident-inventory-admin' | 'incident-authorization-admin';
export interface Approval {
  readonly actor: string;
  readonly approvalId: string;
  readonly manifestSha256: string;
}
export interface IncidentAuthority extends Approval {
  readonly namespace: string;
  readonly scopeId: string;
  readonly generation: number;
  readonly capability: Capability;
  readonly revision: string;
  readonly validFrom: number;
  readonly validUntil: number;
  readonly database: string;
  readonly clusterId: string;
  readonly port: number;
}
export interface EpochChange extends Approval {
  readonly operationId: string;
  readonly target: Exclude<Capability, 'incident-authorization-admin'>;
  readonly expected: number;
  readonly approved: boolean;
}
export interface Client {
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; command: string }>;
  release(destroy?: boolean): void;
  on(event: 'error', listener: () => void): void;
  off(event: 'error', listener: () => void): void;
}
export interface Pool { connect(): Promise<Client> }
export interface Limits {
  readonly connectMs: number;
  readonly statementMs: number;
  readonly queryMs: number;
  readonly transactionMs: number;
  readonly shutdownMs: number;
}
export interface Witness {
  readonly uncertain?: boolean;
  readonly failurePhase?: 'generation-conflict' | 'rejected' | 'revocation-pending-database';
  readonly operationId: string;
  readonly evaluationId?: string;
  readonly request: string;
  readonly context: string;
  readonly actor: string;
  readonly generation: number;
  readonly capability: Capability;
  readonly change?: EpochChange;
}
export class AuthorityInvalidated extends Error {
  constructor() { super('Incident authority invalidated.'); }
}
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const hash = /^[0-9a-f]{64}$/;
export function match(value: string, pattern = uuid) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('Invalid incident identifier.');
  return value;
}
export function integer(value: number, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid counter.');
  return value;
}
export function checkApproval(a: Approval) {
  match(a.actor, /^n02_test_[a-z0-9_]{1,54}$/);
  match(a.approvalId);
  match(a.manifestSha256, hash);
}
export const targets = ['incident-write','incident-abandon','incident-inventory-admin'];

export type EpochPhase = 'requested' | 'revocation-pending-database' | 'confirmed' |
  'rejected' | 'generation-conflict' | 'indeterminate';
export interface EpochSnapshot extends Approval {
  readonly target: EpochChange['target'];
  readonly generation: number;
  readonly approved: boolean;
}
interface LocalEpoch {
  current?: EpochSnapshot;
  invalidation?: number;
  readonly revoked: Set<number>;
  intent?: EpochChange;
  origin?: string;
  request?: string;
  phase?: EpochPhase;
  running?: Promise<number>;
}
export interface SyntheticCollection {
  readonly result: SourceResult;
  readonly ready?: Promise<void>;
}
// Keep the package declarations usable by consumers without DOM or Node globals.
export interface CollectionSignal {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void, options: { once: true }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}
export interface Binding {
  readonly inventory: Inventory;
  readonly authority: IncidentAuthority;
  readonly context: string;
  readonly pool: Pool;
  readonly limits: Limits;
  readonly check: () => void;
  readonly pending: Map<string, Witness>;
  readonly close: () => void;
  readonly administer: (change: EpochChange, work: () => Promise<number>) => Promise<number>;
  readonly resolved: (operationId: string, target: EpochChange['target'], epoch: EpochSnapshot | undefined, confirmed: boolean) => void;
  readonly execute: (request: CollectionRequest, signal: CollectionSignal) => Promise<SourceResult & { readings?: Record<string,number> }>;
}
const bindings = new WeakMap<object, Binding>();
export interface IncidentHandle { readonly context: string }
export function binding(handle: IncidentHandle) {
  const b = bindings.get(handle);
  if (!b) throw new AuthorityInvalidated();
  b.check();
  return b;
}

function sameApproval(a: Approval, b: Approval) {
  return a.actor === b.actor && a.approvalId === b.approvalId && a.manifestSha256 === b.manifestSha256;
}

function updateEpoch(state: LocalEpoch, next: EpochSnapshot) {
  if (state.current && state.current.generation > next.generation) return;
  if (!next.approved) state.revoked.add(next.generation - 1);
  state.current = Object.freeze({ ...next });
}

// The fixture owns the script before any requests are issued. No writer-facing
// completion callback can replace a request's input, even with identical bytes.
export function isolatedIncidentContext(profile: 'isolated-test', limits: Limits,
  script: readonly SyntheticCollection[] = []) {
  return createContext(profile, limits, script);
}

export function isolatedResourceContext(limits: Limits, collect: Binding['execute']) {
  return createContext('isolated-test', limits, [], collect);
}

function createContext(profile: 'isolated-test', limits: Limits, script: readonly SyntheticCollection[],
  collect?: Binding['execute']) {
  if (profile !== 'isolated-test') throw new AuthorityInvalidated();
  const bounds = Object.freeze({ ...limits });
  for (const n of [bounds.connectMs,bounds.statementMs,bounds.queryMs,bounds.transactionMs,bounds.shutdownMs]) {
    integer(n, 1, 2147483647);
  }
  if (bounds.statementMs >= bounds.queryMs || bounds.queryMs > bounds.transactionMs) throw new Error('Invalid limits.');
  const scenarios = script.map(({result,ready}) => ({ result:normaliseResult(result),ready }));
  const journals = new Map<string, Map<string, Witness>>();
  const epochs = new Map<string, LocalEpoch>();
  const pools = new WeakMap<Pool, string>();
  const scope = (a: IncidentAuthority) => JSON.stringify([a.clusterId,a.database,a.namespace,a.scopeId]);
  const latest = new Map<string, number>();
  const completed = new Map<string, { request:string; generation:number }>();
  return Object.freeze({
    bind(pool: Pool, approved: IncidentAuthority, current: () => IncidentAuthority): IncidentHandle {
      const a = Object.freeze({ ...approved });
      checkApproval(a);
      if (collect && a.scopeId !== resourceScope) throw new AuthorityInvalidated();
      integer(a.generation);
      integer(a.port, 1, 65535);
      integer(a.validFrom,0);
      integer(a.validUntil);
      match(a.clusterId, /^[1-9][0-9]{0,19}$/);
      match(a.revision, /^[0-9a-f]{40}$/);
      match(a.database, /^it_notifier_test_n02_[a-z0-9_]{1,42}$/);
      match(a.scopeId, /^[a-z0-9][a-z0-9._-]{0,62}$/);
      if (!validNamespace(a.namespace) || a.namespace === 'public' || a.port === 5432 ||
          ![...targets,'incident-authorization-admin'].includes(a.capability)) throw new AuthorityInvalidated();
      const key = scope(a);
      const principal = JSON.stringify([key,a.port,a.actor,a.capability]);
      if (pools.has(pool) && pools.get(pool) !== principal) throw new AuthorityInvalidated();
      const pending = journals.get(key) ?? new Map<string, Witness>();
      const handle = Object.freeze({ context: randomUUID() });
      const own = key+a.capability;
      const admittedAt = epochs.get(own)?.invalidation ?? 0;
      let invalid = false;
      function check() {
        try {
          const live = current();
          const local = epochs.get(own);
          const durable = local?.current;
          if (invalid || Object.keys(a).some(k => a[k as keyof IncidentAuthority] !== live[k as keyof IncidentAuthority])
            || Date.now() < a.validFrom || Date.now() >= a.validUntil ||
            (latest.get(own) ?? 0) > a.generation || local?.revoked.has(a.generation) ||
            (local?.invalidation ?? 0) !== admittedAt || local?.intent ||
            (durable && (a.generation < durable.generation || (a.generation === durable.generation &&
              (!durable.approved || !sameApproval(a,durable)))))) throw new AuthorityInvalidated();
        } catch {
          invalid = true;
          throw new AuthorityInvalidated();
        }
      }
      check();
      pools.set(pool,principal);
      journals.set(key,pending);
      latest.set(own,a.generation);
      if (a.capability !== 'incident-authorization-admin') {
        const state: LocalEpoch = epochs.get(own) ?? { revoked:new Set<number>() };
        if (!state.intent) updateEpoch(state,{ ...a,target:a.capability,approved:true });
        epochs.set(own,state);
      }
      bindings.set(handle, { inventory:collect ? resourceInventory : incidentInventory, authority:a,context:handle.context,limits:bounds,pool,check,pending,
        close() { invalid=true; },
        async execute(request,signal) {
          check();
          if (a.capability !== 'incident-write' || signal.aborted) throw new AuthorityInvalidated();
          if (collect) {
            const result = await collect(request,signal);
            check();
            if (signal.aborted) throw new AuthorityInvalidated();
            const normal = normaliseForInventory(result, resourceInventory);
            return result.readings && normal.outcome === 'COMPLETE' ? { ...normal, readings:result.readings } : normal;
          }
          const index = scenarios.findIndex(s => s.result.sourceId === request.sourceId);
          if (index < 0) throw new Error('No authorised synthetic collection.');
          const { result,ready } = scenarios.splice(index,1)[0]!;
          if (ready) {
            let stop!: () => void;
            const cancelled = new Promise<never>((_,reject) => {
              stop = () => reject(new Error('Collection interrupted.'));
              signal.addEventListener('abort',stop,{ once:true });
            });
            try { await Promise.race([ready,cancelled]); }
            finally { signal.removeEventListener('abort',stop); }
          }
          check();
          return result;
        },
        administer(change,work) {
          // The store has already checked shutdown. No await or user callback
          // between final authority validation and publishing the local intent.
          if (binding(handle).authority !== a || a.capability !== 'incident-authorization-admin') throw new AuthorityInvalidated();
          const receiptKey = key+change.operationId;
          const request = JSON.stringify([a.actor,a.generation,change]);
          const receipt = completed.get(receiptKey);
          if (receipt) {
            if (receipt.request !== request) throw new Error('Conflicting operation.');
            return Promise.resolve(receipt.generation);
          }
          if (targets.some(t => t !== change.target && epochs.get(key+t)?.intent?.operationId === change.operationId)) {
            throw new Error('Conflicting operation.');
          }
          const id = key+change.target;
          const state: LocalEpoch = epochs.get(id) ?? { revoked:new Set<number>() };
          if (state.intent) {
            if (state.request !== request) throw new Error('Conflicting epoch request.');
            if (state.running) return state.running;
            if (state.phase !== 'revocation-pending-database') throw new Error('Independent reconciliation required.');
          } else {
            const known = state.current;
            if ((latest.get(id) ?? 0) > change.expected ||
                (known && (known.generation !== change.expected || known.approved === change.approved ||
                  (!change.approved && !sameApproval(change,known))))) throw new Error('Stale epoch.');
          }
          if (pending.has(a.capability+change.operationId)) throw new Error('Reconciliation required.');
          if (!change.approved && !state.intent) state.invalidation = (state.invalidation ?? 0)+1;
          state.intent = change;
          state.origin = handle.context;
          state.request = request;
          state.phase = 'requested';
          epochs.set(id,state);
          // Publish the operation before dispatch, including to re-entrant duplicate callers.
          const operation = Promise.resolve().then(work).then(next => {
            if (state.intent === change) {
              updateEpoch(state,{ ...change,generation:next });
              completed.set(receiptKey,{request,generation:next});
              state.phase = 'confirmed';
              delete state.intent;
            }
            return next;
          },error => {
            if (state.intent === change) {
              const witness = pending.get(a.capability+change.operationId);
              state.phase = witness?.failurePhase ?? (witness?.uncertain ? 'indeterminate' :
                error instanceof AuthorityInvalidated || change.approved ? 'rejected' : 'revocation-pending-database');
            }
            throw error;
          }).finally(() => { if (state.running === operation) delete state.running; });
          state.running = operation;
          return operation;
        },
        resolved(operationId,target,epoch,confirmed) {
          if (a.capability !== 'incident-authorization-admin') throw new AuthorityInvalidated();
          const id = key+target;
          const state: LocalEpoch = epochs.get(id) ?? { revoked:new Set<number>() };
          if (state.intent && (state.intent.operationId !== operationId || state.running)) return;
          if (state.intent && state.origin === handle.context) throw new Error('Independent reconciliation required.');
          if (epoch && state.current && epoch.generation < state.current.generation) throw new Error('Stale epoch.');
          if (confirmed && state.intent) {
            const requested = state.intent;
            if (!epoch || epoch.generation <= requested.expected ||
                (epoch.generation === requested.expected+1 &&
                  (epoch.approved !== requested.approved || !sameApproval(epoch,requested)))) {
              throw new Error('Inconsistent epoch receipt.');
            }
          }
          if (epoch) updateEpoch(state,epoch);
          else if (confirmed || state.current) throw new Error('Missing epoch.');
          if (confirmed && state.intent && !state.intent.approved) state.revoked.add(state.intent.expected);
          delete state.intent;
          state.phase = confirmed ? 'confirmed' : 'rejected';
          epochs.set(id,state);
        },
      });
      return handle;
    },
    status(handle: IncidentHandle, target: Capability) {
      const a = binding(handle).authority;
      if (a.capability !== 'incident-authorization-admin' || !targets.includes(target) ||
          !journals.has(scope(a)) || bindings.get(handle)?.pending !== journals.get(scope(a))) throw new AuthorityInvalidated();
      const state = epochs.get(scope(a)+target);
      const current = state?.current;
      const blocked = Boolean(state?.intent);
      return Object.freeze({
        phase:state?.phase ?? 'unknown', operationId:state?.intent?.operationId ?? null,
        generation:current?.generation ?? null, activeGeneration:!blocked && current?.approved ? current.generation : null,
        revokedGenerations:Object.freeze([...(state?.revoked ?? [])]),
        status:blocked ? 'blocked' : current ? current.approved ? 'active' : 'revoked' : 'unknown',
      });
    },
  });
}
