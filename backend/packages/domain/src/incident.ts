export type IncidentSeverity = 'WARNING' | 'CRITICAL';

// IDs are canonical catalogue values, never provider labels or display names.
export interface IncidentIdentity {
  readonly environmentId: string;
  readonly targetId: string;
  readonly conditionType: string;
  readonly resourceIdentity?: string;
}

export interface IncidentEvidence {
  readonly identity: IncidentIdentity;
  readonly status: IncidentSeverity | 'CLEAR' | 'UNKNOWN' | 'STALE' | 'INDIRECT' | 'PENDING' | 'SUPPRESSED';
}

export interface ExpectedSource {
  readonly sourceId: string;
  readonly kind: 'alerts' | 'checks';
}

// A successful alerts snapshot is exhaustive. A check needs an explicit clear.
// UNKNOWN is terminal but inconclusive. INCOMPLETE still awaits a response.
export type SourceObservation = ExpectedSource & (
  | { readonly availability: 'AVAILABLE'; readonly evidence: readonly IncidentEvidence[] }
  | { readonly availability: 'UNAVAILABLE' | 'UNKNOWN' | 'INCOMPLETE' }
);

export interface IncidentObservationBatch {
  /** The caller supplies the inventory independently of the responses received. */
  readonly expectedSources: readonly ExpectedSource[];
  readonly observations: readonly SourceObservation[];
}

export interface KnownCondition {
  readonly identity: IncidentIdentity;
  readonly sourceSeverity: IncidentSeverity | null;
}

// Membership means that the feed has completed its first successful cycle.
// Checks retain clear entries to distinguish a new check from a healthy one.
export interface SourceBaseline {
  readonly sourceId: string;
  readonly kind: SourceObservation['kind'];
  readonly unavailableSince: number | null;
  readonly conditions: readonly KnownCondition[];
}

export interface ActiveIncident {
  readonly identity: IncidentIdentity;
  readonly consolidatedSeverity: IncidentSeverity;
  readonly openedAt: number;
  readonly version: number;
}

export interface IncidentState {
  /** UTC milliseconds of the last accepted cycle, including silent ones. Not a unique cycle ID. */
  readonly lastEvaluatedAt: number | null;
  readonly sources: readonly SourceBaseline[];
  readonly active: readonly ActiveIncident[];
}

interface EventReference {
  readonly eventId: string;
  readonly evaluatedAt: number;
}

export interface SourceEvent extends EventReference {
  readonly type: 'source.unavailable' | 'source.recovered';
  readonly sourceId: string;
  readonly unavailableSince: number;
}

// Preferences use eventSeverity. The incident itself may be more severe when
// another feed contributes its first (silent) baseline in the same cycle.
type Trigger<S extends IncidentSeverity> = {
  readonly triggerSeverity: S;
  readonly eventSeverity: S;
};

export type IncidentNotification = EventReference & { readonly incident: ActiveIncident } & (
  | ({ readonly type: 'incident.warning' } & Trigger<'WARNING'>)
  | ({ readonly type: 'incident.critical' } & Trigger<'CRITICAL'>)
  | ({ readonly type: 'incident.escalated' } & Trigger<'CRITICAL'>)
  | { readonly type: 'incident.resolved' }
);

export type IncidentEvent = IncidentNotification | SourceEvent;

/** A null eventId marks a silent change. Resolution ends the occurrence. */
export interface IncidentChange {
  readonly kind: 'baseline' | 'opened' | 'escalated' | 'downgraded' | 'resolved';
  readonly identity: IncidentIdentity;
  readonly openedAt: number;
  readonly evaluatedAt: number;
  readonly previousVersion: number | null;
  readonly version: number;
  readonly previousConsolidatedSeverity: IncidentSeverity | null;
  readonly consolidatedSeverity: IncidentSeverity | null;
  readonly eventId: string | null;
}

export type EvaluationChange = IncidentChange | (SourceEvent & { readonly kind: 'source' });

export type IncidentEvaluation = { readonly nextState: IncidentState } & (
  | {
    readonly disposition: 'accepted';
    readonly events: readonly IncidentEvent[];
    readonly changes: readonly EvaluationChange[];
  }
  | ({
    readonly events: readonly [];
    readonly changes: readonly [];
  } & (
    | { readonly disposition: 'incomplete'; readonly pendingSources: readonly string[] }
    | { readonly disposition: 'same-time' | 'regressive' }
  ))
);

export function initialIncidentState(): IncidentState {
  return { lastEvaluatedAt: null, sources: [], active: [] };
}
