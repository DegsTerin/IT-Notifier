import type { Inventory } from './resource-checks.js';
import type { SourceObservation, IncidentEvaluation, IncidentObservationBatch, IncidentState } from '@it-notifier/domain';
import { incidentInventory, type DurableResult } from './incident-canonical.js';
import { evaluateIncidents } from './evaluate-incidents.js';
function observation(result: DurableResult, inventory: Inventory): SourceObservation {
  const source = { sourceId: result.sourceId, kind: 'checks' } as const;
  if (result.outcome === 'MISSING' || result.outcome === 'INVALID') return { ...source, availability: 'UNKNOWN' };
  if (result.outcome !== 'COMPLETE') return { ...source, availability: 'UNAVAILABLE' };
  const evidence = result.checks.map(({ key, status }) => {
    const item = inventory.catalogue.find(d => d.key === key && d.source === source.sourceId)!;
    return { identity: { environmentId: item.environment, targetId: item.id, conditionType: 'availability' }, status };
  });
  return { ...source, availability: 'AVAILABLE', evidence };
}

export type AcceptedDecision = Extract<IncidentEvaluation, { disposition: 'accepted' }>;

// Object order can change on a JSONB round trip. Array order is significant.
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' ||
      Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return Object.keys(left).length === Object.keys(right).length &&
    Object.keys(left).every(k => Object.hasOwn(right, k) && sameData(left[k], right[k]));
}

// Reuse the pure N01 oracle for exact transition, identity, severity, version
// and event checks. Validate the serialisable decision, including silent changes.
export function validateDecision(previous: IncidentState, batch: IncidentObservationBatch,
  evaluatedAt: number, candidate: unknown): asserts candidate is AcceptedDecision {
  const expected = evaluateIncidents(previous, batch, evaluatedAt);
  if (expected.disposition !== 'accepted' || !sameData(expected, candidate)) {
    throw new Error('Inconsistent incident decision.');
  }
}

export function decide(previous: IncidentState, results: readonly DurableResult[], evaluatedAt: number, inventory: Inventory = incidentInventory) {
  const batch = { expectedSources: incidentInventory.sources, observations: results.map(r => observation(r, inventory)) };
  const decision: unknown = JSON.parse(JSON.stringify(evaluateIncidents(previous, batch, evaluatedAt)));
  validateDecision(previous, batch, evaluatedAt, decision);
  return decision;
}
