import { incidentInventory } from './incident-canonical.js';
import { resourceChecks } from './resource-checks.js';

export const n03Scope = 'incident-collection-v1';
export const n03InventoryVersion = '870b59ab56622d9dc9da0f76fb3ef1648140e576b8ccc4ae30473db74ef53494';

export type N03Check = Readonly<(typeof incidentInventory.catalogue)[number]> | (typeof resourceChecks)[number];
const measurements = resourceChecks.filter(d => ['cpu', 'memory', 'disk', 'disk-data'].includes(d.metric));

export function assertN03Catalogue(entries: readonly Pick<N03Check, 'key' | 'environment' | 'id'>[]): void {
  if (entries.length !== 23 || new Set(entries.map(d => d.key)).size !== entries.length ||
      new Set(entries.map(d => JSON.stringify([d.environment, d.id]))).size !== entries.length) {
    throw new Error('Inconsistent N03 inventory.');
  }
}

const catalogue: readonly N03Check[] = Object.freeze([...incidentInventory.catalogue, ...measurements]);
assertN03Catalogue(catalogue);

// Share the original frozen definitions. Never add checks to an existing pinned scope.
export const n03Inventory = Object.freeze({
  ...incidentInventory,
  catalogue,
});
export const canonicalN03Inventory = JSON.stringify(n03Inventory);

export function n03Check(key: string): N03Check {
  const check = n03Inventory.catalogue.find(d => d.key === key);
  if (!check) throw new Error('Unknown N03 check.');
  return check;
}
