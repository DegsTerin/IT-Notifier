import { describe, expect, it } from 'vitest';
import { catalogue, hosts, sources, type Source } from '@it-notifier/contracts';
import { initialIncidentState, type IncidentState } from '@it-notifier/domain';
import {
  canonicalContent, incidentInventory, normaliseResult, prepareEvaluation, permitsTransition,
  type CheckResult, type EvaluationSnapshot, type SourceResult,
} from '../src/index.js';

const lease = { evaluationId: 'a', ownerId: 'b', leaseGeneration: 2, attemptId:'attempt',
  evaluatedAt:200,evaluationSequence:2,deadlineAt:300,inventoryVersion:'v',authorizationGeneration:5 };
const evaluation = {
  ...lease, status: 'collecting', leaseUntil: 400,
  contentFingerprint: null, stateVersion: null,
} as const;
const snapshot: EvaluationSnapshot = {
  state: initialIncidentState(), stateVersion: 1, evaluation, cursor: 1, skipped: [], now: 210, results: [],
};

function complete(sourceId: Source, status: CheckResult['status'] = 'CLEAR') {
  return { sourceId, outcome: 'COMPLETE', checks: catalogue.filter(d => d.source === sourceId)
    .map(({ key }) => ({ key, status: key === 'wsl-linux-exporter' ? status : 'CLEAR' as const })) } as const;
}

const clear = sources.map(id => complete(id));
function accept(state: IncidentState, at: number, results: SourceResult[]) {
  const result = prepareEvaluation({
    ...snapshot, state, evaluation: { ...evaluation, evaluatedAt: at }, results:results.map(normaliseResult), now: 300,
  }, { ...lease,evaluatedAt:at }, 1, 5);
  if (result.disposition !== 'accepted') throw new Error('Expected an accepted decision.');
  return result;
}
const baseline = accept(initialIncidentState(), 10, clear).nextState;
const firing = accept(baseline, 20, [complete('prometheus', 'WARNING')]);

describe('N02 inventory and terminal evidence', () => {
  it('pins the whole contract and only the three check feeds', () => {
    expect(incidentInventory.hosts).toEqual(hosts);
    expect(incidentInventory.catalogue).toEqual(catalogue);
    expect(incidentInventory.sources).toEqual(sources.map(sourceId => ({ sourceId, kind: 'checks' })));
    for (const part of [incidentInventory, incidentInventory.hosts, incidentInventory.sources,
      ...incidentInventory.sources, incidentInventory.catalogue, ...incidentInventory.catalogue]) {
      expect(Object.isFrozen(part)).toBe(true);
    }
  });
  it('requires all configured sources before the first baseline', () => {
    expect(prepareEvaluation({ ...snapshot, results: [complete('prometheus')] }, lease, 1, 5))
      .toEqual({ disposition: 'pending', pendingSources: ['prometheus-health', 'grafana-health'] });
  });
  it('finishes early only on complete durable collection', () => {
    const result = prepareEvaluation({ ...snapshot, results: [...clear].reverse() }, lease, 1, 5);
    expect(result).toMatchObject({ disposition: 'accepted', events: [] });
    if (result.disposition === 'accepted') expect(result.results.map(r => r.sourceId)).toEqual(sources);
  });
  it('does not infer an outage or a recovery at the deadline', () => {
    const expired = accept(firing.nextState, 30, []);
    expect(expired.results.map(r => r.outcome)).toEqual(['MISSING', 'MISSING', 'MISSING']);
    expect(expired.events).toEqual([]);
    expect(expired.nextState.sources).toEqual(firing.nextState.sources);
    expect(expired.nextState.active).toEqual(firing.nextState.active);
  });
  it.each(['TIMEOUT', 'CONNECTION_FAILED'] as const)('uses only a durable %s for unavailability', outcome => {
    const result = { sourceId: 'prometheus', outcome } as const;
    const beforeBaseline = accept(initialIncidentState(), 10, [result]);
    expect(beforeBaseline.nextState.sources).toEqual([]);
    expect(beforeBaseline.events).toEqual([]);
    const down = accept(firing.nextState, 30, [result]);
    expect(down.events.map(e => e.type)).toEqual(['source.unavailable']);
    expect(accept(down.nextState, 40, [result]).events).toEqual([]);
    const stale = accept(down.nextState, 50, [{ sourceId: 'prometheus', outcome: 'INVALID' }]);
    expect(stale.nextState.sources).toEqual(down.nextState.sources);
    expect(stale.events).toEqual([]);
    expect(accept(stale.nextState, 60, clear).events.map(e => e.type)).toEqual(['source.recovered', 'incident.resolved']);
  });
  it('rejects missing, duplicate and foreign checks as inconclusive', () => {
    const valid = complete('prometheus');
    for (const checks of [[], valid.checks.slice(1), valid.checks.map(() => valid.checks[0]!),
      [{ key: 'new', status: 'CLEAR' as const }, ...valid.checks.slice(1)]]) {
      const invalid = { ...valid, checks };
      expect(normaliseResult(invalid).outcome).toBe('INVALID');
      expect(accept(firing.nextState, 30, [invalid]).nextState.active).toEqual(firing.nextState.active);
    }
  });
  it('canonicalises check order and suppresses indirect database signals', () => {
    const result = complete('prometheus');
    const canonical = normaliseResult({ ...result, checks: [...result.checks].reverse() });
    expect(canonical).toEqual(normaliseResult(result));
    if (canonical.outcome !== 'COMPLETE') throw new Error();
    expect(canonical.checks.filter(c => c.status === 'INDIRECT')).toHaveLength(3);
  });
  it('rejects unknown feeds, fabricated deadline results and duplicate observations', () => {
    expect(() => normaliseResult({ sourceId: 'alerts' as Source, outcome: 'INVALID' })).toThrow();
    expect(() => prepareEvaluation({ ...snapshot, results: [{ sourceId: 'prometheus', outcome: 'MISSING' }] },
      lease, 1, 5)).toThrow();
    expect(() => accept(baseline, 20, [...clear, ...clear])).toThrow();
  });
  it('emits one stable event for each eligible change and keeps silent history', () => {
    const critical = complete('prometheus', 'CRITICAL');
    const opened = accept(baseline, 20, [critical]);
    expect(opened.events[0]?.type).toBe('incident.critical');
    expect(firing.events[0]?.type).toBe('incident.warning');
    const escalated = accept(firing.nextState, 30, [critical]);
    expect(escalated.events[0]?.type).toBe('incident.escalated');
    expect(accept(firing.nextState, 30, [critical])).toEqual(escalated);
    const reduction = accept(escalated.nextState, 40, [complete('prometheus', 'WARNING')]);
    expect(reduction.events).toEqual([]);
    expect(reduction.changes).toMatchObject([{ kind: 'downgraded', version: 3, eventId: null }]);
    const resolved = accept(reduction.nextState, 50, clear);
    expect(resolved.events[0]?.type).toBe('incident.resolved');
    for (const step of [opened, firing, escalated, resolved]) {
      expect(step.events.map(e => e.eventId)).toEqual(step.changes.map(c => c.eventId));
    }
  });
});

describe('N02 ordering and fencing', () => {
  it.each([
    { deadlineAt: 301 }, { leaseGeneration: 1 }, { evaluationId: 'other' },
  ])('rejects outdated lease %j', stale => {
    expect(() => prepareEvaluation(snapshot, { ...lease, ...stale }, 1, 5)).toThrow();
  });
  it('rejects stale authorisation even if the lease still matches', () => {
    expect(() => prepareEvaluation(snapshot, lease, 1, 6)).toThrow();
  });
  it('checks the cursor, version, lease boundary and evaluation time independently', () => {
    for (const patch of [{ cursor: 0 }, { cursor: 2 }, { stateVersion: 2 }, { now: 400 },
      { state: { ...baseline, lastEvaluatedAt: 200 }, results: clear }]) {
      expect(() => prepareEvaluation({ ...snapshot, ...patch }, lease, 1, 5)).toThrow();
    }
  });
  it('replays only a matching applied version, even after later cycles', () => {
    const applied = { ...evaluation, stateVersion: 2, status: 'committed' as const, contentFingerprint: 'fp' };
    const later = { ...snapshot, evaluation: applied, now: 1000, stateVersion: 10, cursor: 12 };
    expect(prepareEvaluation(later, lease, 1, 5)).toEqual({ disposition: 'replay', evaluation: applied });
    expect(() => prepareEvaluation(later, lease, 2, 5)).toThrow();
    expect(() => prepareEvaluation({ ...snapshot, evaluation: { ...evaluation, status: 'abandoned' } }, lease, 1, 5))
      .toThrow();
  });
});

it('permits only the specified lifecycle edges', () => {
  const edges = {
    collecting:['incomplete','ready','abandoned'], incomplete:['collecting','ready','abandoned'],
    ready:['committed'], committed:[], rejected:[], abandoned:[],
  };
  const states = Object.keys(edges) as (keyof typeof edges)[];
  for (const from of states) for (const to of states) {
    expect(permitsTransition(from,to)).toBe((edges[from] as string[]).includes(to));
  }
});

it('advances over contiguous unconsolidated terminals only', () => {
  const later = { ...evaluation,evaluationSequence:4 };
  const s = { ...snapshot,evaluation:later,results:clear,
    skipped:[{ sequence:2,status:'abandoned' },{ sequence:3,status:'rejected' }] } as const;
  expect(prepareEvaluation(s,later,1,5).disposition).toBe('accepted');
  for (const skipped of [s.skipped.slice(1),[...s.skipped].reverse()]) {
    expect(() => prepareEvaluation({ ...s,skipped },later,1,5)).toThrow();
  }
});

it('orders source and check data before hashing and refuses partial batches', () => {
  const reverse = clear.map(r => ({ ...r,checks:[...r.checks].reverse() })).reverse();
  expect(canonicalContent(reverse)).toBe(canonicalContent(clear));
  expect(() => canonicalContent(clear.slice(1))).toThrow();
  expect(() => canonicalContent([...clear,...clear])).toThrow();
  expect(canonicalContent(sources.map(sourceId => ({ sourceId,outcome:'MISSING' })))).toBe(
    '[{"sourceId":"prometheus","outcome":"MISSING"},{"sourceId":"prometheus-health","outcome":"MISSING"},'+
    '{"sourceId":"grafana-health","outcome":"MISSING"}]');
});

it('orders a source failure and two incident changes independently of input order',()=>{
  const feed = complete('prometheus','WARNING');
  const inputs:SourceResult[] = [
    {...feed,checks:feed.checks.map(c=>c.key==='pg-exporter'?{...c,status:'CRITICAL'}:c)},
    {sourceId:'prometheus-health',outcome:'CONNECTION_FAILED'},
    complete('grafana-health'),
  ];
  const decision = accept(baseline,30,inputs);
  expect(accept(baseline,30,[...inputs].reverse())).toEqual(decision);
  expect(decision.events.map(e=>e.type)).toEqual(['source.unavailable','incident.warning','incident.critical']);
  expect(decision.changes.map(c=>c.eventId)).toEqual(decision.events.map(e=>e.eventId));
  expect(decision.nextState.active).toHaveLength(2);
});
