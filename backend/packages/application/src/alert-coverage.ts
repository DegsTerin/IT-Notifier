import { n03Policy, validateEvaluationPolicy } from './evaluation-policy.js';
import { n03Inventory } from './n03-inventory.js';
import { classifySeries, resourceChecks, trafficLimit } from './resource-checks.js';

// Candidate only. Do not change the catalogue or policy on an existing scope.
export const alertScope = 'incident-collection-v2';
export const alertInventoryVersion = '82e14f6d55e950f92a3bc541267c68246cd2b6782fc717e19425ecdef3053c8c';
const traffic = resourceChecks.filter(entry => entry.metric === 'traffic-in' || entry.metric === 'traffic-out');
export const alertInventory = Object.freeze({
  ...n03Inventory, catalogue:Object.freeze([...n03Inventory.catalogue,...traffic]),
});

export function trafficStatus(key: string, mbps: number | null, configuredLimit?: string) {
  const entry = traffic.find(d => d.key === key);
  if (!entry) throw Error('Unknown traffic check.');
  return classifySeries(mbps === null ? [] : [mbps],entry.metric,trafficLimit(configuredLimit));
}

// No hardware selector or threshold is activated by these helpers. Only use
// complete, aligned rates from one observation window. Never expose the input
// labels in a projection or use a transient LUID as the catalogue identity.
export interface EngineRate {
  readonly adapter: string;
  readonly engine: number;
  readonly process: number;
  readonly secondsPerSecond: number;
}

export function busiestEnginePercent(adapter: string, rows: readonly EngineRate[]): number | null {
  if (!adapter) return null;
  const engines = new Map<number,number>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.adapter !== adapter) continue;
    const key = row.engine+'/'+row.process;
    if (seen.has(key) || !Number.isSafeInteger(row.engine) || row.engine < 0 ||
        !Number.isSafeInteger(row.process) || row.process < 0 ||
        !Number.isFinite(row.secondsPerSecond) || row.secondsPerSecond < 0) return null;
    seen.add(key);
    const total = (engines.get(row.engine) ?? 0) + row.secondsPerSecond;
    if (total > 1) return null;
    engines.set(row.engine,total);
  }
  return engines.size ? Math.max(...engines.values()) * 100 : null;
}

export function dedicatedMemoryPercent(usedBytes: number, capacityBytes: number): number | null {
  return Number.isSafeInteger(usedBytes) && Number.isSafeInteger(capacityBytes) &&
    capacityBytes > 0 && usedBytes >= 0 && usedBytes <= capacityBytes ? 100*(usedBytes/capacityBytes) : null;
}

export const proposedThresholds = Object.freeze({
  cpuCritical:95, memoryCritical:95, diskCritical:90, gpuWarning:90, gpuCritical:98,
  dedicatedWarning:90, dedicatedCritical:97,
});

// Opt-in simulation only. The transport rejects synthetic policy versions.
// GPU settings are separate from the inventory until adapter coverage is proven.
type Thresholds = { [K in keyof typeof proposedThresholds]: number };
export function previewThresholds(overrides: Partial<Thresholds> = {}) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides) ||
      Object.keys(overrides).some(key => !Object.hasOwn(proposedThresholds,key))) throw Error('Invalid threshold settings.');
  const settings = Object.freeze({...proposedThresholds,...overrides});
  if (Object.values(settings).some(n => !Number.isFinite(n) || n <= 0 || n >= 100) ||
      settings.gpuWarning >= settings.gpuCritical || settings.dedicatedWarning >= settings.dedicatedCritical) {
    throw Error('Invalid threshold settings.');
  }
  const rules = Object.fromEntries(Object.entries(n03Policy.rules).map(([key,rule]) => {
    if (!('warning' in rule)) return [key,rule];
    const above = settings[`${rule.kind}Critical`];
    const recovery = { window:rule.warning.recovery.window, atOrBelow:above-5 };
    return [key,{...rule,critical:{above,recovery}}];
  }));
  const result = validateEvaluationPolicy({...n03Policy,profile:'synthetic',version:'synthetic-thresholds',rules});
  if (!result.ok) throw Error('Invalid threshold settings.');
  return Object.freeze({settings,policy:result.policy});
}
