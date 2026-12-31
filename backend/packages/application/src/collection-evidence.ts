import type { CollectionRequest } from './incident-cycle.js';
import type { PolicyVersion } from './evaluation-policy.js';
import { n03Inventory, n03InventoryVersion, n03Scope } from './n03-inventory.js';

export interface EvidenceProvenance extends CollectionRequest {
  readonly scopeId: typeof n03Scope;
  readonly policyVersion: PolicyVersion;
}
export interface EvidenceTiming {
  readonly requestedAt: number;
  readonly receivedAt: number;
}

type Operation =
  | { readonly kind: 'probe'; readonly key?: never }
  | { readonly kind: 'range' | 'health'; readonly key: string };

// A single source request can require several HTTP operations. IDs are references,
// never authorisation handles. A missing request has no synthetic response.
export type CollectionEvidence = EvidenceProvenance & Operation & {
  readonly operationId: string;
  readonly requestedAt: number;
} & (
  | (EvidenceTiming & { readonly responseId: string; readonly outcome: 'VALID' | 'EMPTY' | 'INCONCLUSIVE' | 'NEGATIVE' | 'INVALID' })
  | { readonly outcome: 'TIMEOUT' | 'CONNECTION_FAILED' | 'CANCELLED'; readonly endedAt: number;
      readonly responseId?: never; readonly receivedAt?: never }
);

export type EvidenceEligibility = 'ELIGIBLE' | 'WRONG_CONTEXT' | 'INVALID_TIME' | 'LATE' | 'INTERRUPTED';

const contextFields = [
  'scopeId','evaluationId','evaluationSequence','attemptId','ownerId','authorizationGeneration','leaseGeneration',
  'inventoryVersion','policyVersion','evaluatedAt','deadlineAt','requestId','sourceId',
] as const;

export function validEvidenceRequest(request: EvidenceProvenance): boolean {
  return request.scopeId === n03Scope && request.inventoryVersion === n03InventoryVersion &&
    n03Inventory.sources.some(s => s.sourceId === request.sourceId) &&
    (request.policyVersion === 'n03-a-v1' || /^synthetic-[a-z0-9-]{1,48}$/.test(request.policyVersion)) &&
    [request.evaluationId, request.attemptId, request.ownerId, request.requestId, request.policyVersion]
      .every(id => typeof id === 'string' && id.trim().length > 0) &&
    [request.evaluationSequence, request.authorizationGeneration, request.leaseGeneration]
      .every(n => Number.isSafeInteger(n) && n > 0) &&
    Number.isSafeInteger(request.evaluatedAt) && request.evaluatedAt >= 0 &&
    Number.isSafeInteger(request.deadlineAt) && request.deadlineAt > request.evaluatedAt;
}

export function evidenceEligibility(request: EvidenceProvenance, operation: CollectionEvidence): EvidenceEligibility {
  if (!validEvidenceRequest(request) || typeof operation.operationId !== 'string' || !operation.operationId.trim() ||
      request.requestId === operation.operationId || contextFields.some(field => operation[field] !== request[field])) {
    return 'WRONG_CONTEXT';
  }
  if (operation.kind === 'probe') {
    if (request.sourceId !== 'prometheus' || operation.key !== undefined) return 'WRONG_CONTEXT';
  } else {
    const check = n03Inventory.catalogue.find(d => d.key === operation.key);
    if (!check || check.source !== request.sourceId || check.coverage !== 'DIRECT' ||
        operation.kind !== (check.method === 'http_health' ? 'health' : 'range')) return 'WRONG_CONTEXT';
  }
  const failed = ['CANCELLED', 'TIMEOUT', 'CONNECTION_FAILED'].includes(operation.outcome);
  if (failed !== ('endedAt' in operation) ||
      (failed && ('receivedAt' in operation || 'responseId' in operation))) return 'WRONG_CONTEXT';
  const endedAt = 'endedAt' in operation ? operation.endedAt : operation.receivedAt;
  if (!Number.isSafeInteger(operation.requestedAt) || !Number.isSafeInteger(endedAt) ||
      operation.requestedAt < request.evaluatedAt || endedAt < operation.requestedAt) return 'INVALID_TIME';
  if (endedAt >= request.deadlineAt) return 'LATE';
  if (operation.outcome === 'CANCELLED') return 'INTERRUPTED';
  if (operation.outcome === 'TIMEOUT' || operation.outcome === 'CONNECTION_FAILED') return 'ELIGIBLE';
  if (!['VALID', 'NEGATIVE', 'EMPTY', 'INCONCLUSIVE', 'INVALID'].includes(operation.outcome) ||
      typeof operation.responseId !== 'string' || !operation.responseId.trim() ||
      operation.responseId === operation.operationId || operation.responseId === request.requestId ||
      (operation.outcome === 'NEGATIVE' && operation.kind !== 'health') ||
      (['EMPTY','INCONCLUSIVE'].includes(operation.outcome) && operation.kind !== 'range')) return 'WRONG_CONTEXT';
  return 'ELIGIBLE';
}

export interface ObservedSample {
  readonly kind: 'observed';
  readonly value: number;
  readonly observedAt: number;
  readonly checkedAt: number;
  readonly validUntil: number;
  readonly exporter?: { readonly up: boolean; readonly observedAt: number };
}
export interface DerivedMeasurement extends Omit<ObservedSample, 'kind'> {
  readonly kind: 'derived';
  readonly calculationFrom: number;
  readonly calculationUntil: number;
}
export type Measurement = ObservedSample | DerivedMeasurement;
