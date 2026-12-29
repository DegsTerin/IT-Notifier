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
