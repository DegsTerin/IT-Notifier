import { targetStatuses, type TargetStatus } from '@it-notifier/domain';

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
