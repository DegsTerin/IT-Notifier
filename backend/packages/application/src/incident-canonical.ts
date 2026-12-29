import { catalogue, hosts, sources, type Source } from '@it-notifier/contracts';
import type { Inventory } from './resource-checks.js';
import type { IncidentEvidence } from '@it-notifier/domain';
// A release pins the exact serialised inventory, including sources with no baseline.
export const incidentInventory = Object.freeze({
  hosts: Object.freeze({ ...hosts }),
  sources: Object.freeze(sources.map(sourceId => Object.freeze({ sourceId, kind: 'checks' as const }))),
  catalogue,
});

export type CheckResult = { readonly key: string; readonly status: IncidentEvidence['status'] };
export type SourceResult = { readonly sourceId: Source } & (
  | { readonly outcome: 'COMPLETE'; readonly checks: readonly CheckResult[] }
  | { readonly outcome: 'TIMEOUT' | 'CONNECTION_FAILED' | 'INVALID' }
);
export type DurableResult = SourceResult | { readonly sourceId: Source; readonly outcome: 'MISSING' };

const statuses = new Set(['CLEAR', 'WARNING', 'CRITICAL', 'UNKNOWN', 'STALE', 'INDIRECT', 'PENDING', 'SUPPRESSED']);

// Only trusted collection code supplies terminal causes. A malformed response
// cannot clear checks, establish a baseline or prove an outage.
export function normaliseResult(result: SourceResult): SourceResult {
  return normaliseForInventory(result, incidentInventory);
}

export function normaliseForInventory(result: SourceResult, inventory: Inventory): SourceResult {
  const { sourceId, outcome } = result;
  if (!incidentInventory.sources.some(s => s.sourceId === sourceId)) throw new Error('Unexpected incident source.');
  if (outcome === 'TIMEOUT' || outcome === 'CONNECTION_FAILED' || outcome === 'INVALID') return { sourceId, outcome };
  if (outcome !== 'COMPLETE') throw new Error('Invalid terminal cause.');
  const expected = inventory.catalogue.filter(item => item.source === sourceId);
  const invalid = { sourceId, outcome: 'INVALID' } as const;
  if (!Array.isArray(result.checks) || result.checks.length !== expected.length) return invalid;
  const checks: CheckResult[] = [];
  for (const { key, coverage } of expected) {
    const check = result.checks.find(item => item?.key === key);
    if (!check || !statuses.has(check.status)) return invalid;
    checks.push({ key, status: coverage === 'INDIRECT' ? 'INDIRECT' : check.status });
  }
  return { sourceId, outcome, checks };
}

// One wire representation, using the existing contract's field and catalogue order.
// These functions project values explicitly: JSONB object key order is irrelevant.
export const canonicalInventory = JSON.stringify(incidentInventory);

export function canonicalResult(result: DurableResult, inventory: Inventory = incidentInventory): string {
  const { sourceId } = result;
  if (result.outcome === 'MISSING') {
    if (!incidentInventory.sources.some(s => s.sourceId === sourceId)) throw new Error('Unexpected source.');
    return JSON.stringify({ sourceId, outcome: 'MISSING' });
  }
  const value = normaliseForInventory(result, inventory);
  if (value.outcome !== result.outcome) throw new Error('Invalid stored result.');
  return JSON.stringify(value);
}

export function orderedResults(results: readonly DurableResult[], expired: boolean, inventory: Inventory = incidentInventory) {
  const bySource = new Map<Source, DurableResult>();
  for (const result of results) {
    if (bySource.has(result.sourceId)) throw new Error('Duplicate source.');
    const normal: DurableResult = JSON.parse(canonicalResult(result, inventory));
    bySource.set(normal.sourceId, normal);
  }
  const pending: Source[] = [];
  const ordered: DurableResult[] = [];
  for (const { sourceId } of incidentInventory.sources) {
    const result = bySource.get(sourceId);
    if (result) ordered.push(result);
    else if (expired) ordered.push({ sourceId, outcome: 'MISSING' });
    else pending.push(sourceId);
  }
  return { ordered, pending };
}

export function canonicalContent(results: readonly DurableResult[], inventory: Inventory = incidentInventory) {
  const { ordered, pending } = orderedResults(results, false, inventory);
  if (pending.length) throw new Error('Incomplete content.');
  return JSON.stringify(ordered);
}
