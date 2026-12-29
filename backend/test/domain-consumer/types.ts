import {
  initialIncidentState, incidentKey, targetStatuses, type TargetStatus, type IncidentState,
  type IncidentEvent, type IncidentSeverity, type SourceObservation,
} from '@it-notifier/domain';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;

type StatusValues = Expect<Equal<TargetStatus, 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN'>>;
type CollectionElement = Expect<Equal<(typeof targetStatuses)[number], TargetStatus>>;

declare function acceptStatus(status: TargetStatus): void;
acceptStatus('UP');
acceptStatus('DEGRADED');
acceptStatus('DOWN');
acceptStatus('UNKNOWN');
targetStatuses.forEach(acceptStatus);

// @ts-expect-error WARNING is not a target status.
acceptStatus('WARNING');
// @ts-expect-error CRITICAL is not a target status.
acceptStatus('CRITICAL');
// @ts-expect-error HEALTHY is not a target status.
acceptStatus('HEALTHY');
// @ts-expect-error Status literals are case-sensitive.
acceptStatus('up');
declare const arbitraryText: string;
// @ts-expect-error An arbitrary string cannot be used as a target status.
acceptStatus(arbitraryText);
// @ts-expect-error Even writing the same value is forbidden on a readonly tuple.
targetStatuses[0] = targetStatuses[0];

type Severity = Expect<Equal<IncidentSeverity, 'WARNING' | 'CRITICAL'>>;
type EventTypes = Expect<Equal<IncidentEvent['type'],
  'incident.warning' | 'incident.critical' | 'incident.escalated' | 'incident.resolved'
  | 'source.unavailable' | 'source.recovered'>>;
const state: IncidentState = initialIncidentState();
const key: string = incidentKey({ environmentId: 'env', targetId: 'target', conditionType: 'availability' });
// @ts-expect-error Cycle progress belongs to the immutable evaluation result.
state.lastEvaluatedAt = 42;
// @ts-expect-error An unavailable feed cannot clear incidents with an empty snapshot.
const unavailable: SourceObservation = { sourceId: 'feed', kind: 'alerts', availability: 'UNAVAILABLE', evidence: [] };

const incident = {
  identity: { environmentId: 'env', targetId: 'target', conditionType: 'availability' },
  consolidatedSeverity: 'CRITICAL', openedAt: 2, version: 1,
} as const;
const reference = { eventId: 'event', evaluatedAt: 2, incident };
const warning: IncidentEvent = {
  ...reference, type: 'incident.warning', eventSeverity: 'WARNING', triggerSeverity: 'WARNING',
};
// @ts-expect-error The critical baseline cannot promote a warning notification.
const promoted: IncidentEvent = { ...warning, eventSeverity: 'CRITICAL' };
// @ts-expect-error Critical openings require critical event severity.
const demoted: IncidentEvent = { ...warning, type: 'incident.critical', triggerSeverity: 'CRITICAL' };
// @ts-expect-error An opening trigger must agree with its event severity.
const mismatched: IncidentEvent = { ...warning, triggerSeverity: 'CRITICAL' };
// @ts-expect-error An escalation requires a critical trigger and event.
const escalation: IncidentEvent = { ...warning, type: 'incident.escalated' };
// @ts-expect-error The consolidated incident snapshot is immutable.
warning.incident.consolidatedSeverity = 'CRITICAL';
// @ts-expect-error Notification severity is immutable.
warning.eventSeverity = 'WARNING';
