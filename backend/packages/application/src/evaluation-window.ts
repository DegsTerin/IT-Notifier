import type { IncidentEvidence, IncidentSeverity } from '@it-notifier/domain';
import type { Measurement } from './collection-evidence.js';
import { n03Policy, validateEvaluationPolicy, type EvaluationPolicy, type EvaluationRule, type WindowRule } from './evaluation-policy.js';
import { operatingState, transitionEligibility, type OperatingSchedule, type TransitionEligibility } from './expected-operating-state.js';
import { n03Check } from './n03-inventory.js';

export interface WindowInput {
  readonly key: string;
  readonly policy: EvaluationPolicy;
  readonly evaluatedAt: number;
  readonly previous: IncidentSeverity | 'CLEAR' | null;
  readonly schedule?: OperatingSchedule;
  // Oldest first. Omit unavailable points, leaving a gap in the evaluation grid.
  readonly samples: readonly Measurement[];
}
export interface WindowDecision {
  readonly status: IncidentEvidence['status'];
  readonly eligibility: TransitionEligibility;
  readonly resumeAt: number | null;
}

function validPoint(sample: Measurement, rule: EvaluationRule, key: string, at: number, resumeAt: number | null,
  policy: EvaluationPolicy): 'UNKNOWN' | 'STALE' | 'PENDING' | 'VALID' {
  const { observedAt, checkedAt, validUntil, value } = sample;
  if (![observedAt, checkedAt, validUntil].every(t => Number.isSafeInteger(t) && t >= 0) ||
      observedAt > checkedAt || checkedAt > at || validUntil <= observedAt ||
      !Number.isFinite(value) || value < 0 || value > 100) return 'UNKNOWN';
  if (resumeAt !== null && observedAt < resumeAt) return 'PENDING';
  if (sample.kind === 'derived') {
    if (rule.kind !== 'cpu' || !Number.isSafeInteger(sample.calculationFrom) || sample.calculationFrom < 0 ||
        sample.calculationUntil !== checkedAt || sample.calculationFrom > observedAt ||
        sample.calculationUntil - sample.calculationFrom !== rule.calculationMs) return 'UNKNOWN';
    if (resumeAt !== null && sample.calculationFrom < resumeAt) return 'PENDING';
  } else if (rule.kind === 'cpu' || sample.kind !== 'observed') return 'UNKNOWN';
  if ((rule.kind === 'availability' || rule.kind === 'health') && value !== 0 && value !== 1) return 'UNKNOWN';
  if (key === 'pg-connectivity' && (sample.exporter?.up !== true || sample.exporter.observedAt !== observedAt)) {
    return 'UNKNOWN';
  }
  return at >= validUntil || at - observedAt >= policy.freshnessMs ? 'STALE' : 'VALID';
}

// Each historical point must have been fresh at its own check. Only the right
// edge must also be fresh now. Never count repeated scrapes as distinct evidence.
export function evaluateWindow(input: WindowInput): WindowDecision {
  const { key, previous, evaluatedAt, samples } = input;
  const check = n03Check(key);
  const validation = input.policy === n03Policy ? { ok: true, policy: n03Policy } as const
    : validateEvaluationPolicy(input.policy);
  if (!validation.ok) throw new Error('Invalid evaluation policy.');
  const { policy } = validation;
  const rule = policy.rules[key]!;
  const boundary = operatingState(key, evaluatedAt, input.schedule);
  const { resumeAt } = boundary;
  const eligibility = transitionEligibility(boundary, previous !== null);
  const decide = (status: WindowDecision['status']): WindowDecision => ({ status, eligibility, resumeAt });
  if (check.coverage === 'INDIRECT' || rule.kind === 'indirect') return decide('INDIRECT');
  if (eligibility === 'SUSPENDED') return decide('SUPPRESSED');
  const latest = samples.at(-1);
  if (!latest) return decide('UNKNOWN');
  const current = validPoint(latest, rule, key, evaluatedAt, resumeAt, policy);
  if (current !== 'VALID') return decide(current);
  if (evaluatedAt - latest.checkedAt >= policy.intervalMs) return decide('UNKNOWN');
  if (rule.kind === 'health') return decide(latest.value === 1 ? 'CLEAR' : 'CRITICAL');

  function sustained(window: WindowRule, matches: (value: number) => boolean): boolean {
    let newer: Measurement | undefined;
    for (let i = samples.length - 1; i >= 0; i--) {
      const point = samples[i]!;
      if (newer && (newer.checkedAt - point.checkedAt !== policy.intervalMs ||
          newer.observedAt <= point.observedAt || newer.observedAt > point.validUntil ||
          newer.observedAt - point.observedAt > policy.freshnessMs)) return false;
      if (validPoint(point, rule, key, point.checkedAt, resumeAt, policy) !== 'VALID' || !matches(point.value)) return false;
      if (samples.length - i >= window.minimumPoints && samples.at(-1)!.observedAt - point.observedAt >= window.durationMs) {
        return true;
      }
      newer = point;
    }
    return false;
  }

  const active = previous === 'WARNING' || previous === 'CRITICAL';
  if (rule.kind === 'availability') {
    if (latest.value === 0) return decide(sustained(rule.confirmation, n => n === 0) ? 'CRITICAL' : 'PENDING');
    return decide(!active || sustained(rule.recovery, n => n === 1) ? 'CLEAR' : 'PENDING');
  }

  const { critical, warning } = rule;
  if (critical && sustained(rule.confirmation, n => n > critical.above)) return decide('CRITICAL');
  if (active) {
    if (sustained(warning.recovery.window, n => n <= warning.recovery.atOrBelow)) return decide('CLEAR');
    if (previous === 'CRITICAL') {
      // Points towards full recovery also count towards critical recovery.
      return decide(critical && sustained(critical.recovery.window, n => n <= critical.recovery.atOrBelow)
        ? 'WARNING' : 'PENDING');
    }
  }
  if (latest.value <= warning.above) return decide(active ? 'PENDING' : 'CLEAR');
  return decide(sustained(rule.confirmation, n => n > warning.above) ? 'WARNING' : 'PENDING');
}
