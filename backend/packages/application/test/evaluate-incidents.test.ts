import { describe, expect, it } from 'vitest';
import {
  initialIncidentState, type ExpectedSource, type IncidentEvaluation, type IncidentEvidence,
  type IncidentObservationBatch, type IncidentState, type SourceObservation,
} from '@it-notifier/domain';
import { evaluateIncidents } from '../src/index.js';

const target = { environmentId: 'ubuntu-wsl2', targetId: 'node-exporter', conditionType: 'availability' };
const warning: IncidentEvidence = { identity: target, status: 'WARNING' };
const critical: IncidentEvidence = { identity: target, status: 'CRITICAL' };
function alerts(sourceId: string, ...evidence: IncidentEvidence[]): SourceObservation {
  return { kind: 'alerts', sourceId, availability: 'AVAILABLE', evidence };
}
const prometheus = { kind: 'alerts', sourceId: 'prometheus' } as const;
const grafana = { kind: 'alerts', sourceId: 'grafana' } as const;
const inventory = [prometheus, grafana] as const;
function batch(
  observations: readonly SourceObservation[], expectedSources: readonly ExpectedSource[] = inventory,
): IncidentObservationBatch {
  return { expectedSources, observations };
}

const down = { kind: 'alerts', sourceId: 'grafana', availability: 'UNAVAILABLE' } as const;
const clear = [alerts('prometheus'), alerts('grafana')];
const baseline = evaluateIncidents(initialIncidentState(), batch(clear), 100).nextState;
const firing = [alerts('prometheus', warning), alerts('grafana', warning)];
const opened = evaluateIncidents(baseline, batch(firing), 200);
const outage = evaluateIncidents(opened.nextState, batch([alerts('prometheus'), down]), 300);
function restore(state: IncidentState): IncidentState {
  return JSON.parse(JSON.stringify(state));
}

// Freeze a private JSON copy, including every nested inventory entry and identity.
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

describe('evaluating a complete incident cycle', () => {
  it('N01-T11 correlates equivalent sources without reopening on handover', () => {
    expect(opened.events.map(e => e.type)).toEqual(['incident.warning']);
    expect(opened.nextState.active).toHaveLength(1);
    const first = evaluateIncidents(baseline, batch([alerts('prometheus', warning), alerts('grafana')]), 200);
    const next = evaluateIncidents(first.nextState, batch([alerts('prometheus'), alerts('grafana', warning)]), 300);
    expect(next.events).toEqual([]);
    expect(next.nextState.active).toEqual(first.nextState.active);
  });

  it('N01-T12 uses the highest valid severity across sources', () => {
    const mixed = [alerts('prometheus', warning), alerts('grafana', critical)];
    const direct = evaluateIncidents(baseline, batch(mixed), 200);
    expect(direct.events.map(e => e.type)).toEqual(['incident.critical']);
    const next = evaluateIncidents(opened.nextState, batch(mixed), 300);
    expect(next.events.map(e => e.type)).toEqual(['incident.escalated']);
    expect(next.nextState.active[0]?.consolidatedSeverity).toBe('CRITICAL');
  });

  it('N01-T13 keeps the unavailable contributor until it reliably clears', () => {
    expect(outage.events.map(e => e.type)).toEqual(['source.unavailable']);
    expect(outage.nextState.active).toEqual(opened.nextState.active);
    for (const availability of ['UNKNOWN', 'INCOMPLETE', 'UNAVAILABLE'] as const) {
      const next = evaluateIncidents(outage.nextState, batch([alerts('prometheus'), { ...down, availability }]), 400);
      expect(next.disposition).toBe(availability === 'INCOMPLETE' ? 'incomplete' : 'accepted');
      expect(next.events).toEqual([]);
      expect(next.nextState.sources).toEqual(outage.nextState.sources);
      expect(next.nextState.active).toEqual(opened.nextState.active);
    }
  });

  it('N01-T14 rejects a replay using only serialised state and the original cycle time', () => {
    const first = evaluateIncidents(restore(baseline), batch(firing), 200);
    expect(first.events.map(e => e.type)).toEqual(['incident.warning']);
    const saved = JSON.stringify(first.nextState);
    const restored: IncidentState = JSON.parse(saved);
    expect(restored.lastEvaluatedAt).toBe(200);
    for (const observations of [firing, clear, [down], [alerts('grafana', critical)]]) {
      const replay = evaluateIncidents(restored, batch(observations), 200);
      expect(replay.disposition).toBe('same-time');
      expect(replay.events).toEqual([]);
      expect(replay.nextState).toBe(restored);
      expect(JSON.stringify(restored)).toBe(saved);
    }
    const later = evaluateIncidents(restored, batch(clear), 201);
    expect(later.events.map(e => e.type)).toEqual(['incident.resolved']);
  });

  it('N01-T15 restores silent baselines without replay after restart', () => {
    const initial = evaluateIncidents(initialIncidentState(), batch(firing), 100);
    expect(initial.events).toEqual([]);
    const next = evaluateIncidents(restore(initial.nextState), batch(firing), 200);
    expect(next.events).toEqual([]);
    expect(next.nextState.active).toEqual(initial.nextState.active);
    const higher = evaluateIncidents(restore(next.nextState), batch([alerts('prometheus', warning), alerts('grafana', critical)]), 300);
    expect(higher.events.map(e => e.type)).toEqual(['incident.escalated']);
  });

  it('N01-T16 keeps Linux Exporters in separate environments independent', () => {
    const hyperv = { ...warning, identity: { ...target, environmentId: 'ubuntu-hyperv' } };
    const both = evaluateIncidents(baseline, batch([alerts('prometheus', warning, hyperv), alerts('grafana')]), 200);
    expect(new Set(both.events.map(e => e.eventId)).size).toBe(2);
    const next = evaluateIncidents(both.nextState, batch([alerts('prometheus', hyperv), alerts('grafana')]), 300);
    expect(next.events.map(e => e.type)).toEqual(['incident.resolved']);
    expect(next.nextState.active.map(i => i.identity)).toEqual([hyperv.identity]);
  });

  it('N01-T19 orders sources, evidence, state and events deterministically', () => {
    const other = { ...warning, identity: { ...target, conditionType: 'capacity' } };
    const a = evaluateIncidents(baseline, batch([alerts('prometheus', warning, critical, other, warning), down]), 200);
    const b = evaluateIncidents(baseline, batch([down, alerts('prometheus', other, critical, warning)], [grafana, prometheus]), 200);
    expect(a.events).toHaveLength(3);
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('keeps serialised state independent of provider metadata and identity property order', () => {
    const alternate = {
      conditionType: target.conditionType, targetId: target.targetId,
      environmentId: target.environmentId, providerId: 'internal-label',
    };
    const equivalent = { ...warning, identity: alternate };
    const a = evaluateIncidents(baseline, batch([alerts('prometheus', equivalent, warning), alerts('grafana')]), 200);
    const b = evaluateIncidents(baseline, batch([alerts('prometheus', warning, equivalent), alerts('grafana')]), 200);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(a)).not.toContain('internal-label');
  });

  it('N01-T21 silently adds a new source and independently baselines new checks', () => {
    const added = evaluateIncidents(opened.nextState, batch(
      [...firing, alerts('new-feed', critical)], [...inventory, { sourceId: 'new-feed', kind: 'alerts' }],
    ), 300);
    expect(added.disposition).toBe('accepted');
    expect(added.events).toEqual([]);
    expect(added.nextState.active[0]?.consolidatedSeverity).toBe('CRITICAL');
    const checks = { kind: 'checks', sourceId: 'direct', availability: 'AVAILABLE' } as const;
    const withChecks = (...evidence: IncidentEvidence[]) =>
      batch([...clear, { ...checks, evidence }], [...inventory, checks]);
    const first = evaluateIncidents(baseline, withChecks(), 200);
    const second = evaluateIncidents(first.nextState, withChecks(warning), 300);
    expect(second.events).toEqual([]);
    expect(second.nextState.active).toHaveLength(1);
    const third = evaluateIncidents(second.nextState, withChecks(critical), 400);
    expect(third.events.map(e => e.type)).toEqual(['incident.escalated']);
  });

  it('N01-T22 evaluates frozen inputs without mutating them', () => {
    const state = restore(opened.nextState);
    const original = JSON.stringify(state);
    for (const source of state.sources) {
      Object.freeze(source.conditions);
      Object.freeze(source);
    }
    Object.freeze(state.sources);
    Object.freeze(state.active);
    Object.freeze(state);
    const observations = Object.freeze([Object.freeze(down), Object.freeze(alerts('prometheus'))]);
    const next = evaluateIncidents(state, batch(observations), 300);
    expect(next).toEqual(outage);
    expect(JSON.stringify(state)).toBe(original);
  });

  it('N01-T23 rejects older cycles without changing serialised state, even after a silent cycle', () => {
    const silent = evaluateIncidents(outage.nextState, batch([alerts('prometheus'), down]), 500);
    expect(silent.disposition).toBe('accepted');
    expect(silent.changes).toEqual([]);
    expect(silent.events).toEqual([]);
    const saved = JSON.stringify(silent.nextState);
    const restored: IncidentState = JSON.parse(saved);
    expect(restored.lastEvaluatedAt).toBe(500);
    for (const at of [499, 300, 200, 0]) {
      for (const observations of [clear, [alerts('prometheus', critical)], [alerts('late-source', warning)]]) {
        const older = evaluateIncidents(restored, batch(observations), at);
        expect(older.disposition).toBe('regressive');
        expect(older.events).toEqual([]);
        expect(older.nextState).toBe(restored);
        expect(JSON.stringify(older.nextState)).toBe(saved);
      }
    }
    expect(evaluateIncidents(restored, batch(clear), 501).events).toHaveLength(2);
  });

  it('N01-T24 records source recovery and incident resolution independently', () => {
    const next = evaluateIncidents(restore(outage.nextState), batch(clear), 400);
    expect(next.events.map(e => e.type)).toEqual(['source.recovered', 'incident.resolved']);
    expect(new Set(next.events.map(e => e.eventId)).size).toBe(2);
    expect(next.nextState.active).toEqual([]);
    expect(evaluateIncidents(next.nextState, batch(clear), 500).events).toEqual([]);
  });

  const prometheusOnly = evaluateIncidents(
    initialIncidentState(), batch([alerts('prometheus')], [prometheus]), 100,
  ).nextState;

  it('N01-T25 retains a warning trigger alongside a new critical baseline, including after restoration', () => {
    const mixed = [alerts('prometheus', warning), alerts('grafana', critical)];
    const result = evaluateIncidents(prometheusOnly, batch(mixed), 200);
    const reversed = evaluateIncidents(prometheusOnly, batch([...mixed].reverse(), [grafana, prometheus]), 200);
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(result));
    const restored: IncidentEvaluation = JSON.parse(JSON.stringify(result));
    expect(restored).toStrictEqual(result);
    for (const evaluation of [result, restored]) {
      expect(evaluation.disposition).toBe('accepted');
      expect(evaluation.nextState.active).toEqual([
        { identity: target, openedAt: 200, version: 1, consolidatedSeverity: 'CRITICAL' },
      ]);
      expect(evaluation.events).toEqual([{
        type: 'incident.warning', eventSeverity: 'WARNING', triggerSeverity: 'WARNING',
        incident: evaluation.nextState.active[0], evaluatedAt: 200,
        eventId: expect.any(String),
      }]);
      expect(evaluation.changes).toMatchObject([{
        kind: 'opened', consolidatedSeverity: 'CRITICAL', previousConsolidatedSeverity: null,
        eventId: result.events[0]!.eventId,
      }]);
      expect(evaluation.nextState.sources.map(s => s.conditions[0]?.sourceSeverity))
        .toEqual(['CRITICAL', 'WARNING']); // Grafana, Prometheus
    }
    const replay = evaluateIncidents(restored.nextState, batch(mixed), 200);
    expect(replay).toMatchObject({ disposition: 'same-time', events: [], changes: [] });
    expect(replay.nextState).toBe(restored.nextState);
    const steady = evaluateIncidents(restored.nextState, batch(mixed), 300);
    expect(steady).toMatchObject({ disposition: 'accepted', events: [], changes: [] });
    expect(steady.nextState.active).toEqual(result.nextState.active);

    const lower = evaluateIncidents(steady.nextState, batch([alerts('prometheus', warning), alerts('grafana')]), 400);
    expect(lower.events).toEqual([]);
    expect(lower.nextState.active[0]?.consolidatedSeverity).toBe('WARNING');
    const higher = evaluateIncidents(lower.nextState, batch([alerts('prometheus', critical), alerts('grafana')]), 500);
    expect(higher.events.map(e => e.type)).toEqual(['incident.escalated']);
    expect(evaluateIncidents(higher.nextState, batch(clear), 600).events.map(e => e.type)).toEqual(['incident.resolved']);
  });

  it('N01-T26 keeps a critical trigger when a new feed establishes a warning baseline', () => {
    const mixed = [alerts('prometheus', critical), alerts('grafana', warning)];
    const result = evaluateIncidents(prometheusOnly, batch(mixed), 200);
    expect(result.events).toMatchObject([{
      type: 'incident.critical', eventSeverity: 'CRITICAL', triggerSeverity: 'CRITICAL',
      incident: { consolidatedSeverity: 'CRITICAL' },
    }]);
    expect(result.nextState.active).toHaveLength(1);
    expect(evaluateIncidents(prometheusOnly, batch([...mixed].reverse()), 200)).toEqual(result);
  });

  it('N01-T27 preserves a legitimate escalation and never escalates on baseline evidence alone', () => {
    const warningState = evaluateIncidents(prometheusOnly, batch([alerts('prometheus', warning)], [prometheus]), 200);
    const both = batch([alerts('prometheus', critical), alerts('grafana', critical)]);
    const higher = evaluateIncidents(warningState.nextState, both, 300);
    expect(higher.events.map(e => e.type)).toEqual(['incident.escalated']);
    const mixed = batch([alerts('prometheus', warning), alerts('grafana', critical)]);
    const silent = evaluateIncidents(warningState.nextState, mixed, 300);
    expect(silent.events).toEqual([]);
    expect(silent.changes).toMatchObject([{ consolidatedSeverity: 'CRITICAL', eventId: null }]);
    expect(evaluateIncidents(silent.nextState, mixed, 400).events).toEqual([]);
    const first = evaluateIncidents(prometheusOnly, batch([alerts('prometheus'), alerts('grafana', critical)]), 200);
    expect(first.events).toEqual([]);
    expect(first.changes).toMatchObject([{ kind: 'baseline', eventId: null }]);
  });

  it('N01-T28 waits for all sources, even before the first baseline', () => {
    const initial = initialIncidentState();
    const missing = evaluateIncidents(initial, batch([]), 100);
    expect(missing).toEqual({
      disposition: 'incomplete', pendingSources: ['grafana', 'prometheus'], nextState: initial,
      events: [], changes: [],
    });
    const first = evaluateIncidents(initial, batch([alerts('prometheus', warning)]), 100);
    expect(first.nextState).toBe(initial);
    expect(first).toMatchObject({ disposition: 'incomplete', pendingSources: ['grafana'] });

    const partial = evaluateIncidents(baseline, batch([alerts('prometheus')]), 200);
    expect(partial).toMatchObject({ disposition: 'incomplete', pendingSources: ['grafana'], changes: [], events: [] });
    expect(partial.nextState).toBe(baseline);
    expect(partial.nextState.lastEvaluatedAt).toBe(100);
    const complete = batch([alerts('prometheus'), alerts('grafana', critical)]);
    const next = evaluateIncidents(restore(partial.nextState), complete, 200);
    expect(next).toStrictEqual(evaluateIncidents(baseline, complete, 200));
    expect(next.disposition).toBe('accepted');
    expect(next.nextState.lastEvaluatedAt).toBe(200);
    expect(next.events.map(e => e.type)).toEqual(['incident.critical']);
    expect(evaluateIncidents(next.nextState, complete, 200))
      .toMatchObject({ disposition: 'same-time', changes: [], events: [] });
  });

  it('N01-T28 rejects empty, duplicate, unexpected, removed or inconsistent inventory entries', () => {
    const invalid = [
      batch([], []), batch(clear, [prometheus, grafana, grafana]),
      batch([...clear, alerts('extra')]), batch([alerts('prometheus')], [prometheus]),
      batch(clear, [prometheus, { ...grafana, kind: 'checks' }]),
      batch([alerts('prometheus'), { ...down, kind: 'checks' }]),
      batch(clear, [...inventory, { sourceId: ' ', kind: 'alerts' }]),
    ];
    for (const input of invalid) expect(() => evaluateIncidents(baseline, input, 200)).toThrow();
  });

  it('N01-T29 admits explicit unavailability without inferring a target recovery', () => {
    expect(outage.disposition).toBe('accepted');
    expect(outage.nextState.lastEvaluatedAt).toBe(300);
    expect(outage.nextState.active).toEqual(opened.nextState.active);
    expect(outage.events.map(e => e.type)).toEqual(['source.unavailable']);
    expect(outage.changes).toEqual([{ kind: 'source', ...outage.events[0] }]);
    const initial = evaluateIncidents(initialIncidentState(), batch([alerts('prometheus'), down]), 100);
    expect(initial).toMatchObject({ disposition: 'accepted', changes: [], events: [] });
    expect(initial.nextState.sources.map(s => s.sourceId)).toEqual(['prometheus']);
    const ready = evaluateIncidents(initial.nextState, batch(clear), 200);
    expect(ready).toMatchObject({ disposition: 'accepted', events: [], changes: [] });
  });

  it('N01-T30 discards incomplete work and accepts an empty feed at the same time', () => {
    const partial = batch([alerts('prometheus', critical), { ...down, availability: 'INCOMPLETE' }]);
    const wait = evaluateIncidents(opened.nextState, partial, 300);
    expect(wait).toMatchObject({ disposition: 'incomplete', pendingSources: ['grafana'], changes: [], events: [] });
    expect(wait.nextState).toBe(opened.nextState);
    const completed = batch([alerts('prometheus', critical), alerts('grafana')]);
    const result = evaluateIncidents(wait.nextState, completed, 300);
    expect(result).toStrictEqual(evaluateIncidents(opened.nextState, completed, 300));
    expect(result.events.map(e => e.type)).toEqual(['incident.escalated']);
    expect(result.nextState.lastEvaluatedAt).toBe(300);
    const empty = evaluateIncidents(result.nextState, batch(clear), 400);
    expect(empty.events.map(e => e.type)).toEqual(['incident.resolved']);
  });

  it('N01-T31 cannot admit two legitimate cycles in the same millisecond', () => {
    const first = evaluateIncidents(baseline, batch(firing), 200);
    expect(first.disposition).toBe('accepted');
    const state = restore(first.nextState);
    const second = evaluateIncidents(state, batch(clear), 200);
    expect(second).toEqual({ disposition: 'same-time', nextState: state, events: [], changes: [] });
    expect(second.nextState).toBe(state);
    expect(state.lastEvaluatedAt).toBe(200);
    expect(state.active).toEqual(first.nextState.active);
  });

  it('N01-T32 ignores divergent evidence at the confirmed timestamp after a restart', () => {
    const state = restore(outage.nextState);
    const changed = batch([alerts('prometheus', critical), alerts('grafana')]);
    const result = evaluateIncidents(state, changed, 300);
    expect(result).toEqual({ disposition: 'same-time', nextState: state, events: [], changes: [] });
    expect(result.nextState).toBe(state);
    expect(state).toEqual(outage.nextState);
  });

  it('N01-T33 preserves deeply frozen state, inventory and evidence for every disposition', () => {
    const input = batch([alerts('prometheus', critical), down]);
    const cases = [
      [input, 300, 'accepted'], [batch([alerts('prometheus', critical)]), 300, 'incomplete'],
      [input, 200, 'same-time'], [input, 199, 'regressive'],
    ] as const;
    for (const [original, at, disposition] of cases) {
      const state = restore(opened.nextState);
      const frozen: IncidentObservationBatch = JSON.parse(JSON.stringify(original));
      const saved = JSON.stringify([state, frozen]);
      const expected = evaluateIncidents(restore(opened.nextState), original, at);
      const actual = evaluateIncidents(deepFreeze(state), deepFreeze(frozen), at);
      expect(actual.disposition).toBe(disposition);
      expect(actual).toStrictEqual(expected);
      expect(JSON.stringify([state, frozen])).toBe(saved);
      expect(Object.isFrozen(state.active[0]!.identity)).toBe(true);
      expect(Object.isFrozen(frozen.expectedSources[0])).toBe(true);
      if (actual.disposition !== 'accepted') expect(actual.nextState).toBe(state);
    }
  });

  it('rejects invalid cycle times and conflicting source snapshots', () => {
    for (const at of [NaN, Infinity, 101.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => evaluateIncidents(baseline, batch(clear), at)).toThrow();
    }
    expect(() => evaluateIncidents(baseline, batch([down, alerts('grafana')]), 200)).toThrow();
  });
});
