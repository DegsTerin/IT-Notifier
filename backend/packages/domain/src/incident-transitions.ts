import { canonicalIdentity, incidentKey } from './incident-identity.js';
import type {
  ActiveIncident, IncidentChange, IncidentEvidence, IncidentNotification, IncidentSeverity,
  KnownCondition, SourceBaseline, SourceEvent, SourceObservation,
} from './incident.js';

// A positive signal takes precedence over an inconclusive one. Inconclusive
// evidence cannot confirm recovery, even alongside a conflicting clear.
function rank(status: IncidentEvidence['status']) {
  switch (status) {
    case 'CRITICAL': return 3;
    case 'WARNING': return 2;
    case 'CLEAR': return 0;
    default: return 1;
  }
}

function strongestEvidence(evidence: readonly IncidentEvidence[]) {
  const signals = new Map<string, IncidentEvidence>();
  for (const signal of evidence) {
    const key = incidentKey(signal.identity);
    const existing = signals.get(key);
    if (!existing || rank(signal.status) > rank(existing.status)) signals.set(key, signal);
  }
  return signals;
}

function availabilityEvent(
  type: 'source.unavailable' | 'source.recovered', sourceId: string, unavailableSince: number, evaluatedAt: number,
): SourceEvent {
  return {
    eventId: JSON.stringify([type, sourceId, unavailableSince]),
    type, sourceId, unavailableSince, evaluatedAt,
  };
}

export interface SourceTransition {
  readonly baseline: SourceBaseline | undefined;
  readonly event?: SourceEvent;
  readonly eligible?: ReadonlyMap<string, IncidentSeverity>;
}

export function transitionSource(
  previous: SourceBaseline | undefined, observation: SourceObservation, evaluatedAt: number,
): SourceTransition {
  const { sourceId, kind } = observation;
  if (previous && (previous.sourceId !== sourceId || previous.kind !== kind)) {
    throw new Error('Inconsistent source baseline.');
  }
  if (observation.availability === 'UNAVAILABLE') {
    if (!previous || previous.unavailableSince !== null) return { baseline: previous };
    return {
      baseline: { ...previous, unavailableSince: evaluatedAt },
      event: availabilityEvent('source.unavailable', sourceId, evaluatedAt, evaluatedAt),
    };
  }
  if (observation.availability !== 'AVAILABLE') return { baseline: previous };

  const before = new Map(previous?.conditions.map(item => [incidentKey(item.identity), item]));
  const current = kind === 'checks' ? new Map(before) : new Map<string, KnownCondition>();
  const eligible = new Map<string, IncidentSeverity>();
  for (const [key, { identity, status }] of strongestEvidence(observation.evidence)) {
    if (status === 'CLEAR') {
      if (kind === 'checks') current.set(key, { identity: canonicalIdentity(identity), sourceSeverity: null });
    } else if (status === 'WARNING' || status === 'CRITICAL') {
      current.set(key, { identity: canonicalIdentity(identity), sourceSeverity: status });
      if (previous && (kind === 'alerts' || before.has(key))) eligible.set(key, status);
    } else {
      const known = before.get(key);
      if (known) current.set(key, known);
    }
  }

  const conditions = [...current.keys()].sort().map(key => current.get(key)!);
  const baseline = { sourceId, kind, unavailableSince: null, conditions };
  if (previous && previous.unavailableSince !== null) {
    return {
      baseline, eligible,
      event: availabilityEvent('source.recovered', sourceId, previous.unavailableSince, evaluatedAt),
    };
  }
  return { baseline, eligible };
}

function notificationFor(
  kind: IncidentChange['kind'], trigger: IncidentSeverity | undefined,
  key: string, incident: ActiveIncident, evaluatedAt: number,
): IncidentNotification | undefined {
  const reference = {
    eventId: JSON.stringify(['incident', key, incident.openedAt, incident.version]),
    incident, evaluatedAt,
  };
  if (kind === 'resolved') return { ...reference, type: 'incident.resolved' };
  if (kind === 'opened' && trigger === 'WARNING') {
    return { ...reference, type: 'incident.warning', triggerSeverity: trigger, eventSeverity: trigger };
  }
  if ((kind === 'opened' || kind === 'escalated') && trigger === 'CRITICAL') {
    return {
      ...reference, type: kind === 'opened' ? 'incident.critical' : 'incident.escalated',
      triggerSeverity: trigger, eventSeverity: trigger,
    };
  }
  // Baselines and reductions are silent, as are increases caused solely by a new baseline.
  return undefined;
}

// Correlate after every feed has advanced. A change of reporting source in
// one cycle must never close and reopen the same condition.
export function transitionIncidents(
  previous: readonly ActiveIncident[], sources: readonly SourceTransition[], evaluatedAt: number,
) {
  const before = new Map(previous.map(incident => [incidentKey(incident.identity), incident]));
  const current = new Map<string, KnownCondition>();
  const eligible = new Map<string, IncidentSeverity>();
  for (const source of sources) {
    for (const condition of source.baseline?.conditions ?? []) {
      if (!condition.sourceSeverity) continue;
      const key = incidentKey(condition.identity);
      if (!current.has(key) || condition.sourceSeverity === 'CRITICAL') current.set(key, condition);
      const signal = source.eligible?.get(key);
      if (signal && (!eligible.has(key) || signal === 'CRITICAL')) eligible.set(key, signal);
    }
  }

  const active: ActiveIncident[] = [];
  const events: IncidentNotification[] = [];
  const changes: IncidentChange[] = [];
  const keys = new Set([...before.keys(), ...current.keys()]);
  for (const key of [...keys].sort()) {
    const old = before.get(key);
    const condition = current.get(key);
    const trigger = eligible.get(key);
    const consolidatedSeverity = condition?.sourceSeverity ?? null;
    if (old && old.consolidatedSeverity === consolidatedSeverity) {
      active.push(old);
      continue;
    }

    const version = (old?.version ?? 0) + 1;
    let kind: IncidentChange['kind'];
    let incident: ActiveIncident;
    if (condition && consolidatedSeverity) {
      incident = { identity: condition.identity, consolidatedSeverity, openedAt: old?.openedAt ?? evaluatedAt, version };
      active.push(incident);
      if (!old) kind = trigger ? 'opened' : 'baseline';
      else kind = consolidatedSeverity === 'CRITICAL' ? 'escalated' : 'downgraded';
    } else {
      // The resolution event carries the last active severity, the history ends at null.
      if (!old) continue;
      incident = { ...old, version };
      kind = 'resolved';
    }

    const event = notificationFor(kind, trigger, key, incident, evaluatedAt);
    if (event) events.push(event);
    changes.push({
      kind, identity: incident.identity, openedAt: incident.openedAt, evaluatedAt,
      previousVersion: old?.version ?? null, version,
      previousConsolidatedSeverity: old?.consolidatedSeverity ?? null, consolidatedSeverity,
      eventId: event?.eventId ?? null,
    });
  }
  return { active, events, changes };
}
