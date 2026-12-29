import {
  transitionIncidents, transitionSource,
  type EvaluationChange, type IncidentEvaluation, type IncidentObservationBatch, type IncidentState, type SourceEvent,
  type SourceBaseline, type SourceObservation, type SourceTransition,
} from '@it-notifier/domain';

function inspectBatch(previous: ReadonlyMap<string, SourceBaseline>, batch: IncidentObservationBatch) {
  const { expectedSources, observations } = batch;
  if (!Array.isArray(expectedSources) || !expectedSources.length || !Array.isArray(observations)) {
    throw new Error('An explicit source inventory and observations are required.');
  }

  const expected = new Map<string, SourceObservation['kind']>();
  for (const { sourceId, kind } of expectedSources) {
    if (typeof sourceId !== 'string' || !sourceId.trim() || expected.has(sourceId) ||
        (kind !== 'alerts' && kind !== 'checks')) throw new Error('Invalid source inventory.');
    expected.set(sourceId, kind);
  }
  for (const [id, baseline] of previous) {
    if (expected.get(id) !== baseline.kind) throw new Error('Established source removed or changed.');
  }

  const incoming = new Map<string, SourceObservation>();
  for (const observation of observations) {
    const { sourceId, kind, availability } = observation;
    if (!expected.has(sourceId) || expected.get(sourceId) !== kind || incoming.has(sourceId)) {
      throw new Error('Unexpected, inconsistent or duplicate source.');
    }
    if (availability === 'AVAILABLE') {
      if (!Array.isArray(observation.evidence)) throw new Error('Missing source evidence.');
    } else if (availability !== 'UNAVAILABLE' && availability !== 'UNKNOWN' && availability !== 'INCOMPLETE') {
      throw new Error('Invalid source availability.');
    }
    incoming.set(sourceId, observation);
  }

  const ids = [...expected.keys()].sort();
  const pendingSources = ids.filter(id => !incoming.has(id) || incoming.get(id)?.availability === 'INCOMPLETE');
  return { ids, incoming, pendingSources };
}

/**
 * Resubmit the entire batch with its original time to complete a partial cycle.
 * No fragments are held here. Equal timestamps cannot distinguish a replay
 * from another legitimate evaluation, even if the supplied evidence differs.
 */
export function evaluateIncidents(
  previousState: IncidentState, batch: IncidentObservationBatch, evaluatedAt: number,
): IncidentEvaluation {
  if (!Number.isSafeInteger(evaluatedAt)) throw new Error('Invalid cycle time.');
  if (previousState.lastEvaluatedAt !== null && evaluatedAt <= previousState.lastEvaluatedAt) {
    const disposition = evaluatedAt === previousState.lastEvaluatedAt ? 'same-time' : 'regressive';
    return { disposition, nextState: previousState, events: [], changes: [] };
  }

  const previous = new Map(previousState.sources.map(source => [source.sourceId, source]));
  const { ids, incoming, pendingSources } = inspectBatch(previous, batch);
  if (pendingSources.length) {
    return { disposition: 'incomplete', pendingSources, nextState: previousState, events: [], changes: [] };
  }

  const sources: SourceBaseline[] = [];
  const transitions: SourceTransition[] = [];
  const events: SourceEvent[] = [];
  const changes: EvaluationChange[] = [];
  for (const id of ids) {
    const change = transitionSource(previous.get(id), incoming.get(id)!, evaluatedAt);
    if (change.baseline) sources.push(change.baseline);
    if (change.event) {
      events.push(change.event);
      changes.push({ kind: 'source', ...change.event });
    }
    transitions.push(change);
  }
  const result = transitionIncidents(previousState.active, transitions, evaluatedAt);
  return {
    disposition: 'accepted',
    nextState: { lastEvaluatedAt: evaluatedAt, sources, active: result.active },
    changes: [...changes, ...result.changes],
    events: [...events, ...result.events],
  };
}
