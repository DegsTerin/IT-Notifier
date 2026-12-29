import type { Source } from '@it-notifier/contracts';
import type { IncidentState } from '@it-notifier/domain';
import type { Inventory } from './resource-checks.js';
import { incidentInventory, orderedResults, type DurableResult } from './incident-canonical.js';
import { decide } from './incident-decision.js';

export type EvaluationStatus = 'collecting' | 'incomplete' | 'ready' | 'committed' | 'rejected' | 'abandoned';

// Rejection is a terminal state recognised on read. No definitive rejection
// causes were supplied for this revision. A transient failure cannot create it.
export function permitsTransition(from: EvaluationStatus, to: EvaluationStatus) {
  if (from === 'collecting' || from === 'incomplete') {
    return to === 'ready' || to === 'abandoned' || (to !== from && (to === 'collecting' || to === 'incomplete'));
  }
  return from === 'ready' && to === 'committed';
}

export interface Reservation {
  readonly evaluationId: string;
  readonly ownerId: string;
  readonly attemptId: string;
  readonly leaseMs: number;
  readonly deadlineMs: number;
}
export type Recovery = Omit<Reservation, 'deadlineMs'> & { readonly previousGeneration: number };
export interface EvaluationView {
  readonly evaluationId: string;
  readonly evaluationSequence: number;
  readonly evaluatedAt: number;
  readonly deadlineAt: number;
  readonly leaseUntil: number;
  readonly leaseGeneration: number;
  readonly authorizationGeneration: number;
  readonly inventoryVersion: string;
  readonly status: EvaluationStatus;
  readonly stateVersion: number | null;
  readonly contentFingerprint: string | null;
}

export interface CollectionAttempt {
  readonly evaluationId: string;
  readonly evaluationSequence: number;
  readonly evaluatedAt: number;
  readonly inventoryVersion: string;
  readonly deadlineAt: number;
  readonly ownerId: string;
  readonly attemptId: string;
  readonly leaseGeneration: number;
  readonly authorizationGeneration: number;
}

export interface CollectionRequest extends CollectionAttempt {
  readonly sourceId: Source;
  readonly requestId: string;
}
// The issuer retains the evidence privately. Copying these fields conveys no rights.
export interface TerminalResponse {
  readonly requestId: string;
  readonly responseId: string;
}
export interface IncidentCollectionExecutor {
  collect(attempt: CollectionAttempt, source: Source): Promise<TerminalResponse>;
}
export type RecoveryReceipt = {
  readonly generation: number;
  readonly leaseUntil: number;
  readonly superseded: boolean;
  readonly attempt: CollectionAttempt | null;
};
export interface Abandonment {
  readonly evaluationId: string;
  readonly operationId: string;
  readonly reasonCode: string;
  readonly approvalReference: string;
  readonly stateVersion: number;
}
export interface AbandonmentReceipt extends Abandonment {
  readonly actor: string;
  readonly abandonedAt: number;
  readonly authorizationGeneration: number;
}

export interface EvaluationSnapshot {
  readonly evaluation: EvaluationView;
  readonly stateVersion: number;
  readonly cursor: number;
  readonly skipped: readonly { readonly sequence: number; readonly status: 'rejected' | 'abandoned' }[];
  readonly state: IncidentState;
  readonly results: readonly DurableResult[];
  readonly now: number;
}

export type Outcome = 'confirmed' | 'rejected' | 'absent' | 'conflict' | 'superseded' | 'unknown';
export interface Reconciliation {
  unresolved(evaluationId?: string): Promise<readonly string[]>;
  reconcile(operationId: string): Promise<Outcome>;
}
export interface IncidentWriter extends Reconciliation, IncidentCollectionExecutor {
  reserve(request: Reservation): Promise<RecoveryReceipt>;
  recover(request: Recovery): Promise<RecoveryReceipt>;
  record(response: TerminalResponse): Promise<EvaluationView>;
  prepare(attempt: CollectionAttempt): Promise<EvaluationView>;
  inspect(evaluationId: string): Promise<EvaluationSnapshot | null>;
  nextPending(): Promise<EvaluationSnapshot | null>;
  finalise(attempt: CollectionAttempt, stateVersion: number, contentFingerprint: string): Promise<EvaluationView>;
}
export interface IncidentAdministrator extends Reconciliation {
  abandon(request: Abandonment): Promise<AbandonmentReceipt>;
  receipt(operationId: string): Promise<AbandonmentReceipt | null>;
}
export interface InventoryAdministrator extends Reconciliation {
  materialise(): Promise<string>;
}

export function prepareEvaluation(snapshot: EvaluationSnapshot, attempt: CollectionAttempt,
  stateVersion: number, authorizationGeneration: number, inventory: Inventory = incidentInventory) {
  const { evaluation: e, cursor, results, now, state, skipped } = snapshot;
  if (attempt.evaluationId !== e.evaluationId || attempt.evaluationSequence !== e.evaluationSequence ||
      attempt.evaluatedAt !== e.evaluatedAt || attempt.deadlineAt !== e.deadlineAt ||
      attempt.inventoryVersion !== e.inventoryVersion || attempt.leaseGeneration !== e.leaseGeneration ||
      attempt.authorizationGeneration !== authorizationGeneration || e.authorizationGeneration !== authorizationGeneration) {
    throw new Error('Stale incident attempt.');
  }
  if (e.status === 'committed' && e.stateVersion === stateVersion + 1) {
    return { disposition: 'replay', evaluation: e } as const;
  }
  if (now >= e.leaseUntil || stateVersion !== snapshot.stateVersion ||
      e.evaluationSequence !== cursor + skipped.length + 1 ||
      skipped.some((s, i) => s.sequence !== cursor + i + 1 || !['abandoned', 'rejected'].includes(s.status)) ||
      e.status === 'abandoned' || e.status === 'committed' || e.status === 'rejected') {
    throw new Error('Evaluation expired, out of order or stale.');
  }
  if (e.status !== 'ready' && results.some(r => r.outcome === 'MISSING')) throw new Error('Unsealed result.');
  const { ordered, pending } = orderedResults(results, e.status !== 'ready' && now >= e.deadlineAt, inventory);
  if (pending.length) {
    if (e.status === 'ready') throw new Error('Invalid frozen inputs.');
    return { disposition: 'pending', pendingSources: pending } as const;
  }
  return { ...decide(state, ordered, e.evaluatedAt, inventory), results: ordered };
}
