import { checkReadiness, type ReadinessProbe, type ReadinessResult } from '@it-notifier/application';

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
