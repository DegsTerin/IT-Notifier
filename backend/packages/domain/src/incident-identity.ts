import type { IncidentIdentity } from './incident.js';

// Project only the catalogue identity into persisted state, in a stable order.
export function canonicalIdentity(identity: IncidentIdentity): IncidentIdentity {
  const { environmentId, targetId, conditionType, resourceIdentity } = identity;
  const required = { environmentId, targetId, conditionType };
  return resourceIdentity === undefined ? required : { ...required, resourceIdentity };
}

// A tuple preserves component boundaries even when IDs contain delimiters.
// Resource absence is distinct from a named resource.
export function incidentKey(identity: IncidentIdentity): string {
  const { environmentId, targetId, conditionType, resourceIdentity } = identity;
  const parts = [environmentId, targetId, conditionType];
  if (resourceIdentity !== undefined) parts.push(resourceIdentity);
  if (parts.some(part => typeof part !== 'string' || !part.trim())) {
    throw new Error('Invalid incident identity.');
  }
  return JSON.stringify(parts);
}
