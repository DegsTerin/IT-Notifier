import { n03InventoryVersion, n03Policy, n03Scope, type CollectionEvidence, type EvidenceProvenance,
  type Measurement, type ObservedSample } from '../src/index.js';

export const now = 2_000_000;
export const cpu = 'wsl-linux-exporter-cpu';
export const memory = 'windows-exporter-memory';
export const disk = 'windows-exporter-disk';

export function point(value: number, at = now): ObservedSample {
  return { kind: 'observed', value, checkedAt: at, observedAt: at, validUntil: at + 45_000 };
}
export function series(key: string, values: readonly number[], end = now): Measurement[] {
  return values.map((value, i) => {
    const at = end - (values.length - 1 - i) * 30_000;
    const sample = point(value, at);
    if (key.endsWith('-cpu')) return { ...sample, kind: 'derived', calculationFrom: at - 300_000, calculationUntil: at };
    if (key === 'pg-connectivity') return { ...sample, exporter: { up: true, observedAt: at } };
    return sample;
  });
}

export const request: EvidenceProvenance = {
  scopeId: n03Scope, policyVersion: n03Policy.version, inventoryVersion: n03InventoryVersion,
  sourceId: 'prometheus', requestId: 'request', evaluationId: 'evaluation', evaluationSequence: 1,
  evaluatedAt: now, deadlineAt: now + 25_000, leaseGeneration: 1, authorizationGeneration: 1,
  ownerId: 'owner', attemptId: 'attempt',
};
export function operation(key: string, outcome: CollectionEvidence['outcome'] = 'VALID',
  context: EvidenceProvenance = request): CollectionEvidence {
  const target = key === 'probe' ? { kind: 'probe' } as const
    : { kind: context.sourceId === 'prometheus' ? 'range' : 'health', key } as const;
  const common = { ...context, ...target, operationId: 'op-' + key, requestedAt: now };
  if (outcome === 'TIMEOUT' || outcome === 'CONNECTION_FAILED' || outcome === 'CANCELLED') {
    return { ...common, outcome, endedAt: now + 3000 };
  }
  return { ...common, outcome, responseId: 'result-' + key, receivedAt: now + 100 };
}
