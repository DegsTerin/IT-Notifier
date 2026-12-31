import { evidenceEligibility, validEvidenceRequest, type CollectionEvidence, type EvidenceProvenance } from './collection-evidence.js';
import { n03Inventory } from './n03-inventory.js';
import type { SourceResult } from './incident-canonical.js';

export interface SourceCoverage {
  readonly availability: 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN' | 'INCOMPLETE';
  readonly coverage: 'COMPLETE' | 'PARTIAL' | 'INSUFFICIENT';
  readonly outcome: SourceResult['outcome'] | 'INCOMPLETE' | 'MISSING';
  readonly checks: readonly {
    readonly key: string;
    readonly evidence: 'USABLE' | 'UNKNOWN' | 'INDIRECT' | 'HEALTH_FAILED';
  }[];
}

// Classify transport separately from severity. MISSING here denotes the
// deadline decision only. Sealing an observation remains the writer's job.
export function sourceCoverage(request: EvidenceProvenance, operations: readonly CollectionEvidence[],
  now: number): SourceCoverage {
  if (!validEvidenceRequest(request)) throw new Error('Invalid evidence request.');
  if (!Number.isSafeInteger(now) || now < request.evaluatedAt) throw new Error('Invalid evidence time.');
  const catalogue = n03Inventory.catalogue.filter(d => d.source === request.sourceId);
  const ids = new Set<string>();
  const byKey = new Map<string, CollectionEvidence['outcome']>();
  for (const op of operations) {
    const eligibility = evidenceEligibility(request, op);
    const key = op.key ?? 'probe';
    if (eligibility === 'WRONG_CONTEXT' || eligibility === 'INVALID_TIME' ||
        ('endedAt' in op ? op.endedAt : op.receivedAt) > now || byKey.has(key) ||
        ids.has(op.operationId) || (op.responseId && ids.has(op.responseId))) {
      throw new Error('Invalid or duplicate source evidence.');
    }
    ids.add(op.operationId);
    if (op.responseId) ids.add(op.responseId);
    byKey.set(key, eligibility === 'ELIGIBLE' ? op.outcome : 'CANCELLED');
  }
  const missing = now >= request.deadlineAt ? 'MISSING' : 'INCOMPLETE';
  const direct = catalogue.filter(d => d.coverage === 'DIRECT');
  const replies = direct.map(d => byKey.get(d.key));
  function failure(value: CollectionEvidence['outcome'] | undefined) {
    if (!value || value === 'CANCELLED') return missing;
    return value === 'TIMEOUT' || value === 'CONNECTION_FAILED' ? value : 'INVALID';
  }
  function terminal(): SourceCoverage['outcome'] {
    if (request.sourceId !== 'prometheus') {
      const health = replies[0];
      return health === 'VALID' || health === 'NEGATIVE' ? 'COMPLETE' : failure(health);
    }
    const probe = byKey.get('probe');
    if (probe !== 'VALID') {
      if (replies.some(Boolean)) throw new Error('Range evidence requires a valid probe.');
      return failure(probe);
    }
    if (replies.some(r => !r || r === 'CANCELLED') && now < request.deadlineAt) return 'INCOMPLETE';
    // A valid matrix establishes reachability even when a check has no usable sample.
    if (replies.some(r => r === 'VALID' || r === 'EMPTY' || r === 'INCONCLUSIVE')) return 'COMPLETE';
    if (replies.some(r => !r || r === 'CANCELLED')) return missing;
    return replies.every(r => r === replies[0]) ? failure(replies[0]) : 'INVALID';
  }
  const outcome = terminal();
  const checks = catalogue.map(({ key, coverage }) => {
    const reply = byKey.get(key);
    const evidence = coverage === 'INDIRECT' ? 'INDIRECT' : outcome !== 'COMPLETE' ? 'UNKNOWN'
      : reply === 'NEGATIVE' ? 'HEALTH_FAILED' : reply === 'VALID' ? 'USABLE' : 'UNKNOWN';
    return { key, evidence } as const;
  });
  const count = checks.filter(c => c.evidence === 'USABLE' || c.evidence === 'HEALTH_FAILED').length;
  return {
    outcome, checks,
    availability: outcome === 'COMPLETE' ? 'AVAILABLE' : outcome === 'INCOMPLETE' ? 'INCOMPLETE'
      : outcome === 'TIMEOUT' || outcome === 'CONNECTION_FAILED' ? 'UNAVAILABLE' : 'UNKNOWN',
    coverage: count === direct.length ? 'COMPLETE' : count ? 'PARTIAL' : 'INSUFFICIENT',
  };
}
