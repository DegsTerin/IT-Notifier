import { describe, expect, it } from 'vitest';
import {
  transitionIncidents, transitionSource, type ActiveIncident, type IncidentEvidence,
  type SourceBaseline, type SourceObservation,
} from '../src/index.js';

const identity = { environmentId: 'ubuntu-wsl2', targetId: 'postgresql', conditionType: 'availability' };
const source = { sourceId: 'prometheus', kind: 'alerts' } as const;
function snapshot(...statuses: IncidentEvidence['status'][]): SourceObservation {
  return { ...source, availability: 'AVAILABLE', evidence: statuses.map(status => ({ identity, status })) };
}

function cycle(
  baseline: SourceBaseline | undefined, previous: readonly ActiveIncident[],
  at: number, ...statuses: IncidentEvidence['status'][]
) {
  const next = transitionSource(baseline, snapshot(...statuses), at);
  return { baseline: next.baseline, ...transitionIncidents(previous, [next], at) };
}

describe('incident transitions', () => {
  const healthy = cycle(undefined, [], 1);
  const warning = cycle(healthy.baseline, [], 2, 'WARNING');
  const critical = cycle(healthy.baseline, [], 2, 'CRITICAL');

  it('N01-T01 establishes an empty successful baseline silently', () => {
    expect(healthy.baseline?.conditions).toEqual([]);
    expect(healthy.events).toEqual([]);
    expect(healthy.active).toEqual([]);
  });

  it('N01-T02 records existing warnings and critical incidents without replaying them', () => {
    const input = {
      ...source, availability: 'AVAILABLE', evidence: [
        { identity, status: 'WARNING' },
        { identity: { ...identity, conditionType: 'capacity' }, status: 'CRITICAL' },
      ],
    } as const;
    const first = transitionSource(undefined, input, 1);
    const result = transitionIncidents([], [first], 1);
    expect(result.active.map(i => i.consolidatedSeverity).sort()).toEqual(['CRITICAL', 'WARNING']);
    expect(result.events).toEqual([]);
    expect(result.changes.map(c => [c.kind, c.eventId])).toEqual([['baseline', null], ['baseline', null]]);
    const repeat = transitionSource(first.baseline, input, 2);
    expect(transitionIncidents(result.active, [repeat], 2).events).toEqual([]);
  });

  it('N01-T03 waits for a successful baseline after initial failure', () => {
    const failed = transitionSource(undefined, { ...source, availability: 'UNAVAILABLE' }, 1);
    expect(failed.baseline).toBeUndefined();
    expect(failed.event).toBeUndefined();
    const ready = transitionSource(failed.baseline, snapshot('WARNING'), 2);
    expect(ready.event).toBeUndefined();
    expect(transitionIncidents([], [ready], 2).events).toEqual([]);
  });

  it('N01-T04 opens a warning once', () => {
    expect(warning.events.map(e => e.type)).toEqual(['incident.warning']);
    expect(cycle(warning.baseline, warning.active, 3, 'WARNING').events).toEqual([]);
  });

  it('N01-T05 opens a critical incident once', () => {
    expect(critical.events.map(e => e.type)).toEqual(['incident.critical']);
    expect(cycle(critical.baseline, critical.active, 3, 'CRITICAL').events).toEqual([]);
  });

  it('N01-T06 escalates the same occurrence once', () => {
    const next = cycle(warning.baseline, warning.active, 3, 'CRITICAL');
    expect(next.events.map(e => e.type)).toEqual(['incident.escalated']);
    expect(next.events[0]).toMatchObject({ eventSeverity: 'CRITICAL', triggerSeverity: 'CRITICAL' });
    expect(next.active[0]).toMatchObject({ openedAt: 2, version: 2, consolidatedSeverity: 'CRITICAL' });
    expect(cycle(next.baseline, next.active, 4, 'CRITICAL').events).toEqual([]);
  });

  it('N01-T07 lowers severity silently and versions a later escalation independently', () => {
    const lower = cycle(critical.baseline, critical.active, 3, 'WARNING');
    expect(lower.events).toEqual([]);
    expect(lower.active[0]).toMatchObject({ openedAt: 2, version: 2, consolidatedSeverity: 'WARNING' });
    const higher = cycle(lower.baseline, lower.active, 4, 'CRITICAL');
    expect(higher.events[0]?.type).toBe('incident.escalated');
    expect(higher.active[0]?.version).toBe(3);
  });

  it('N01-T34 keeps consecutive history versions across a silent reduction and re-escalation', () => {
    const lower = cycle(critical.baseline, critical.active, 3, 'WARNING');
    const higher = cycle(lower.baseline, lower.active, 4, 'CRITICAL');
    const resolved = cycle(higher.baseline, higher.active, 5);
    const steps = [critical, lower, higher, resolved];
    const history = steps.flatMap(step => step.changes);
    expect(history.map(c => [
      c.kind, c.previousVersion, c.version, c.previousConsolidatedSeverity, c.consolidatedSeverity,
    ])).toEqual([
      ['opened', null, 1, null, 'CRITICAL'],
      ['downgraded', 1, 2, 'CRITICAL', 'WARNING'],
      ['escalated', 2, 3, 'WARNING', 'CRITICAL'],
      ['resolved', 3, 4, 'CRITICAL', null],
    ]);
    expect(history.every(c => c.openedAt === 2)).toBe(true);
    expect(history.map(c => c.identity)).toEqual([identity, identity, identity, identity]);
    expect(history.map(c => c.evaluatedAt)).toEqual([2, 3, 4, 5]);
    expect(history.map(c => c.eventId)).toEqual(steps.map(step => step.events[0]?.eventId ?? null));
    expect(steps.flatMap(step => step.events.map(e => e.type)))
      .toEqual(['incident.critical', 'incident.escalated', 'incident.resolved']);
    expect(JSON.parse(JSON.stringify(history))).toEqual(history);
  });

  it('N01-T08 resolves once on a valid empty alert feed', () => {
    const next = cycle(critical.baseline, critical.active, 3);
    expect(next.events.map(e => e.type)).toEqual(['incident.resolved']);
    expect(next.active).toEqual([]);
    expect(cycle(next.baseline, next.active, 4).events).toEqual([]);
  });

  it('N01-T09 reports only the first failure in an outage', () => {
    const failed = { ...source, availability: 'UNAVAILABLE' } as const;
    const first = transitionSource(healthy.baseline, failed, 2);
    expect(first.event?.type).toBe('source.unavailable');
    expect(transitionSource(first.baseline, failed, 3).event).toBeUndefined();
  });

  it('N01-T10 reports a single recovery for the same outage', () => {
    const failed = transitionSource(healthy.baseline, { ...source, availability: 'UNAVAILABLE' }, 2);
    const next = transitionSource(failed.baseline, snapshot(), 3);
    expect(next.event).toMatchObject({ type: 'source.recovered', unavailableSince: 2 });
    expect(next.event?.eventId).not.toBe(failed.event?.eventId);
    expect(transitionSource(next.baseline, snapshot(), 4).event).toBeUndefined();
  });

  it('N01-T17 preserves last reliable evidence through stale, missing or indirect checks', () => {
    for (const status of ['UNKNOWN', 'STALE', 'INDIRECT'] as const) {
      expect(cycle(healthy.baseline, [], 2, status).active).toEqual([]);
      const next = cycle(critical.baseline, critical.active, 3, status);
      expect(next.active).toEqual(critical.active);
      expect(next.events).toEqual([]);
    }
    const checks = { ...snapshot('CRITICAL'), kind: 'checks' } as const;
    const first = transitionSource(undefined, checks, 1);
    const missing = transitionSource(first.baseline, { ...snapshot(), kind: 'checks' }, 2);
    expect(missing.baseline).toEqual(first.baseline);
    const cleared = transitionSource(missing.baseline, { ...snapshot('CLEAR'), kind: 'checks' }, 3);
    expect(transitionIncidents(critical.active, [cleared], 3).events[0]?.type).toBe('incident.resolved');
  });

  it('N01-T18 creates a distinct occurrence after resolution', () => {
    const resolved = cycle(critical.baseline, critical.active, 3);
    const reopened = cycle(resolved.baseline, resolved.active, 4, 'CRITICAL');
    expect(reopened.events.map(e => e.type)).toEqual(['incident.critical']);
    expect(reopened.events[0]?.eventId).not.toBe(critical.events[0]?.eventId);
    expect(reopened.active[0]).toMatchObject({ openedAt: 4, version: 1 });
  });

  it('N01-T20 pending and suppressed signals cannot open or resolve incidents', () => {
    for (const status of ['PENDING', 'SUPPRESSED'] as const) {
      expect(cycle(healthy.baseline, [], 2, status).events).toEqual([]);
      expect(cycle(critical.baseline, critical.active, 3, status).active).toEqual(critical.active);
    }
  });
});
