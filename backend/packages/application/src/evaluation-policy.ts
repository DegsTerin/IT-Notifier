import { sameData } from './incident-decision.js';
import { n03Inventory, n03InventoryVersion, type N03Check } from './n03-inventory.js';

export type PolicyVersion = 'n03-a-v1' | `synthetic-${string}`;
export interface WindowRule {
  readonly durationMs: number;
  readonly minimumPoints: number;
}
export interface RecoveryRule {
  readonly atOrBelow: number;
  readonly window: WindowRule;
}
export interface ThresholdRule {
  readonly above: number;
  readonly recovery: RecoveryRule;
}

type Metric = 'cpu' | 'memory' | 'disk';
export type EvaluationRule =
  | { readonly kind: 'indirect' }
  | { readonly kind: 'health'; readonly unit: 'binary' }
  | { readonly kind: 'availability'; readonly unit: 'binary'; readonly confirmation: WindowRule;
      readonly recovery: WindowRule }
  | { readonly kind: Metric; readonly unit: 'percent'; readonly calculationMs: number;
      readonly confirmation: WindowRule; readonly warning: ThresholdRule; readonly critical?: ThresholdRule };

export interface EvaluationPolicy {
  readonly format: 1;
  readonly profile: 'candidate' | 'synthetic';
  readonly version: PolicyVersion;
  readonly inventoryVersion: typeof n03InventoryVersion;
  readonly intervalMs: number;
  readonly freshnessMs: number;
  readonly suspension: 'require-fresh-window';
  readonly rules: Readonly<Record<string, EvaluationRule>>;
}

const intervalMs = 30_000;
function windowRule(durationMs: number): WindowRule {
  return Object.freeze({ durationMs, minimumPoints: durationMs / intervalMs + 1 });
}
function threshold(above: number): ThresholdRule {
  return Object.freeze({ above, recovery: Object.freeze({ atOrBelow: above - 5, window: windowRule(120_000) }) });
}
function ruleFor(check: N03Check, critical?: Partial<Record<Metric, number>>): EvaluationRule {
  if (check.coverage === 'INDIRECT') return { kind: 'indirect' };
  if (check.method === 'http_health') return { kind: 'health', unit: 'binary' };
  if (!('metric' in check)) {
    return { kind: 'availability', unit: 'binary', confirmation: windowRule(60_000), recovery: windowRule(60_000) };
  }
  const kind = check.metric === 'disk-data' ? 'disk' : check.metric;
  if (kind !== 'cpu' && kind !== 'memory' && kind !== 'disk') throw new Error('Unsupported N03 metric.');
  const warning = threshold(kind === 'disk' ? 80 : 85);
  const limit = critical?.[kind];
  return {
    kind, unit: 'percent', calculationMs: kind === 'cpu' ? 300_000 : 0,
    confirmation: windowRule(300_000), warning,
    ...(limit === undefined ? {} : { critical: threshold(limit) }),
  };
}

function policy(version: PolicyVersion, critical?: Partial<Record<Metric, number>>): EvaluationPolicy {
  const rules = Object.fromEntries(n03Inventory.catalogue.map(d => [d.key, Object.freeze(ruleFor(d, critical))]));
  return Object.freeze({
    format: 1, profile: version === 'n03-a-v1' ? 'candidate' : 'synthetic', version,
    inventoryVersion: n03InventoryVersion, intervalMs, freshnessMs: 45_000,
    suspension: 'require-fresh-window', rules: Object.freeze(rules),
  });
}
export const n03Policy = policy('n03-a-v1');

export type PolicyValidationResult =
  | { readonly ok: true; readonly policy: EvaluationPolicy; readonly canonical: string }
  | { readonly ok: false; readonly reason: 'FORMAT' | 'VERSION' | 'INVENTORY' | 'RULES' | 'CRITICAL' };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Version one is closed. Only a named synthetic fixture may add critical thresholds.
// Rebuild in catalogue order before serialising, independent of input property order.
export function validateEvaluationPolicy(input: unknown): PolicyValidationResult {
  if (!record(input) || input.format !== 1) return { ok: false, reason: 'FORMAT' };
  if (input.inventoryVersion !== n03InventoryVersion) return { ok: false, reason: 'INVENTORY' };
  const version = input.version;
  const synthetic = input.profile === 'synthetic';
  if (typeof version !== 'string' || (synthetic ? !/^synthetic-[a-z0-9-]{1,48}$/.test(version)
    : input.profile !== 'candidate' || version !== n03Policy.version)) return { ok: false, reason: 'VERSION' };
  if (!record(input.rules)) return { ok: false, reason: 'RULES' };
  const thresholds: Partial<Record<Metric, number>> = {};
  for (const [key, base] of Object.entries(n03Policy.rules)) {
    const rule = input.rules[key];
    if (!record(rule)) return { ok: false, reason: 'RULES' };
    if ('critical' in rule) {
      const limit = record(rule.critical) ? rule.critical.above : null;
      if (!synthetic || !('warning' in base) || typeof limit !== 'number' || !Number.isFinite(limit) ||
          limit <= base.warning.above || limit > 100) return { ok: false, reason: 'CRITICAL' };
      thresholds[base.kind] = limit;
    }
  }
  const expected = synthetic ? policy(version as PolicyVersion, thresholds) : n03Policy;
  if (!sameData(input, expected)) return { ok: false, reason: 'RULES' };
  return { ok: true, policy: expected, canonical: JSON.stringify(expected) };
}
