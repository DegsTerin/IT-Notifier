import { describe, expect, it } from 'vitest';
import { incidentKey, type IncidentIdentity } from '../src/index.js';

const target: IncidentIdentity = {
  environmentId: 'ubuntu-wsl2', targetId: 'node-exporter', conditionType: 'availability',
};

describe('canonical incident identity', () => {
  it('N01-T16 distinguishes the two Linux Exporters by environment', () => {
    expect(incidentKey(target)).not.toBe(incidentKey({ ...target, environmentId: 'ubuntu-hyperv' }));
  });

  it('keeps independent targets, conditions and resources separate', () => {
    const identities = [
      target, { ...target, targetId: 'prometheus-api' }, { ...target, conditionType: 'capacity' },
      { ...target, resourceIdentity: '/' }, { ...target, resourceIdentity: '/var' },
    ];
    expect(new Set(identities.map(incidentKey)).size).toBe(identities.length);
    expect(incidentKey({ ...target, targetId: 'a:b', conditionType: 'c' }))
      .not.toBe(incidentKey({ ...target, targetId: 'a', conditionType: 'b:c' }));
    expect(() => incidentKey({ ...target, targetId: ' ' })).toThrow();
  });

  it('ignores provider metadata, severity and object property order', () => {
    const first = { ...target, source: 'prometheus', severity: 'WARNING' };
    const second = { conditionType: target.conditionType, targetId: target.targetId,
      environmentId: target.environmentId, source: 'grafana', severity: 'CRITICAL' };
    expect(incidentKey(first)).toBe(incidentKey(second));
  });
});
