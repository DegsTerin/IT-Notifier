import { checkReadiness, evaluateIncidents, type ReadinessProbe, type ReadinessResult } from '@it-notifier/application';
import type { IncidentState, IncidentEvaluation, IncidentObservationBatch } from '@it-notifier/domain';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;

type Probe = Expect<Equal<ReadinessProbe, () => Promise<boolean>>>;
type Result = Expect<Equal<ReadinessResult, 'ready' | 'not-ready' | 'probe-error'>>;
type Check = Expect<Equal<typeof checkReadiness, (probe: ReadinessProbe) => Promise<ReadinessResult>>>;

const probe: ReadinessProbe = async () => true;
const result: Promise<ReadinessResult> = checkReadiness(probe);

// @ts-expect-error A probe is required.
checkReadiness();
// @ts-expect-error The probe must return a promise.
checkReadiness(() => true);
// @ts-expect-error The probe must resolve to a boolean.
checkReadiness(async () => 'ready');
// @ts-expect-error Target statuses are not application readiness results.
const invalidResult: ReadinessResult = 'UP';

type Evaluation = Expect<Equal<typeof evaluateIncidents,
  (state: IncidentState, batch: IncidentObservationBatch, evaluatedAt: number) => IncidentEvaluation>>;
declare const state: IncidentState;
declare const batch: IncidentObservationBatch;
const evaluation: IncidentEvaluation = evaluateIncidents(state, batch, 1);
// @ts-expect-error Every evaluation requires the caller's explicit cycle time.
evaluateIncidents(state, batch);
// @ts-expect-error The legacy observations array lacks an independent inventory.
evaluateIncidents(state, batch.observations, 1);
// @ts-expect-error An observations-only object lacks the required inventory.
evaluateIncidents(state, { observations: batch.observations }, 1);
// @ts-expect-error An inventory cannot be extended during evaluation.
batch.expectedSources.push({ sourceId: 'extra', kind: 'checks' });
// @ts-expect-error Historical changes are immutable.
evaluation.changes.pop();

import {
  evaluateWindow, evidenceEligibility, n03Inventory, n03Policy, operatingState, sourceCoverage,
  validateEvaluationPolicy, type CollectionEvidence, type EvidenceEligibility, type EvidenceProvenance,
  type EvaluationPolicy, type OperatingSchedule, type PolicyValidationResult, type ResumptionBoundary,
  type SourceCoverage, type WindowDecision, type WindowInput,
} from '@it-notifier/application';

type EvaluateWindow = Expect<Equal<typeof evaluateWindow, (input: WindowInput) => WindowDecision>>;
type Eligibility = Expect<Equal<typeof evidenceEligibility,
  (request: EvidenceProvenance, operation: CollectionEvidence) => EvidenceEligibility>>;
type Coverage = Expect<Equal<typeof sourceCoverage,
  (request: EvidenceProvenance, operations: readonly CollectionEvidence[], now: number) => SourceCoverage>>;
type ValidatePolicy = Expect<Equal<typeof validateEvaluationPolicy, (input: unknown) => PolicyValidationResult>>;
type OperatingState = Expect<Equal<typeof operatingState,
  (key: string, at: number, schedule?: OperatingSchedule) => ResumptionBoundary>>;

const policy: EvaluationPolicy = n03Policy;
// @ts-expect-error The candidate cannot acquire an operational profile.
const operational: EvaluationPolicy = { ...policy, profile: 'operational' };
// @ts-expect-error Catalogue definitions are shared, immutable values.
n03Inventory.catalogue[0]!.key = 'other';
// @ts-expect-error A rule cannot be replaced during evaluation.
policy.rules['pg-connectivity'] = { kind: 'indirect' };
// @ts-expect-error The caller supplies the evaluation time explicitly.
evaluateWindow({ key: 'pg-connectivity', samples: [], previous: null, policy });
// @ts-expect-error Maintenance requires an end.
operatingState('pg-connectivity', 0, { assignments: [{ key: 'pg-connectivity', state: 'MAINTENANCE', from: 0 }] });
declare const provenance: EvidenceProvenance;
// @ts-expect-error A cancelled operation cannot carry a response identifier.
const cancelled: CollectionEvidence = { ...provenance, operationId: 'query', requestedAt: 1, kind: 'probe', outcome: 'CANCELLED', endedAt: 2, responseId: 'fake' };
