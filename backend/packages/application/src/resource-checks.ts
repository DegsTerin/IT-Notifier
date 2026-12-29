import { catalogue, hosts, type Environment } from '@it-notifier/contracts';
import { incidentInventory, type CheckResult } from './incident-canonical.js';

export const resourceScope = 'resource-alerts-v1';
export const resourceTargets = [
  ['ubuntu-wsl2', 'wsl-linux-exporter'],
  ['ubuntu-hyperv', 'hyperv-linux-exporter'],
  ['windows-notebook', 'windows-exporter'],
] as const;

export const limits = { cpu: 85, memory: 85, disk: 80, traffic: 100 };
export function trafficLimit(value?: string) {
  if (value === undefined) return limits.traffic;
  if (!/^[1-9][0-9]{0,6}$/.test(value)) throw new Error('Invalid traffic limit in Mbps.');
  return Number(value);
}

function resources(environment: Environment, exporter: string) {
  const windows = environment === 'windows-notebook';
  const rules = [
    ['cpu', 'CPU usage'], ['memory', 'Memory usage'], ['traffic-in', 'Inbound traffic'],
    ['traffic-out', 'Outbound traffic'], ['disk', windows ? 'Disk C:' : 'Disk /'],
    ...(environment === 'ubuntu-hyperv' ? [['disk-data', 'Disk /data']] : []),
  ] as const;
  return rules.map(([metric, name]) => Object.freeze({
    environment, id: 'resource-' + metric, key: exporter + '-' + metric, name: name!,
    source: 'prometheus', coverage: 'DIRECT', method: 'prometheus_metric', exporter, metric: metric!,
  } as const));
}
export const resourceChecks = Object.freeze(resourceTargets.flatMap(([env,key]) => resources(env,key)));
export const resourceInventory = Object.freeze({
  ...incidentInventory, catalogue: Object.freeze([...catalogue, ...resourceChecks]),
});
export type Inventory = typeof resourceInventory | typeof incidentInventory;

export function checkName(environment: string, target: string) {
  const def = resourceInventory.catalogue.find(d => d.environment === environment && d.id === target);
  if (!def) throw new Error('Unknown incident target.');
  return { host: hosts[def.environment], name: def.name, key: def.key };
}

// One sample every 30 seconds, with a full five-minute warning window.
// Pending and incomplete evidence never clear an established incident.
export function classifySeries(samples: readonly number[], kind: string, mbps: number): CheckResult['status'] {
  const current = samples.at(-1);
  if (current === undefined || !samples.every(n => Number.isFinite(n) && n >= 0)) return 'UNKNOWN';
  if (kind === 'up') {
    if (!samples.every(n => n === 0 || n === 1)) return 'UNKNOWN';
    if (current === 1) return 'CLEAR';
    return samples.length >= 3 && samples.slice(-3).every(n => n === 0) ? 'CRITICAL' : 'PENDING';
  }
  if (kind === 'traffic-in' || kind === 'traffic-out') return current > mbps ? 'WARNING' : 'CLEAR';
  if (!['memory','cpu','disk','disk-data'].includes(kind) || samples.some(n => n > 100)) return 'UNKNOWN';
  const threshold = kind === 'cpu' ? limits.cpu : kind === 'memory' ? limits.memory : limits.disk;
  if (current <= threshold) return 'CLEAR';
  return samples.length >= 11 && samples.slice(-11).every(n => n > threshold) ? 'WARNING' : 'PENDING';
}
