import { healthRoutes, type HealthRoute, type HealthRouteName } from '@it-notifier/contracts';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;

type RouteNames = Expect<Equal<HealthRouteName, 'live' | 'ready'>>;
type RoutePaths = Expect<Equal<HealthRoute, '/health/live' | '/health/ready'>>;
type LivePath = Expect<Equal<typeof healthRoutes.live, '/health/live'>>;
type ReadyPath = Expect<Equal<typeof healthRoutes.ready, '/health/ready'>>;

const name: HealthRouteName = 'live';
const path: HealthRoute = healthRoutes[name];

// @ts-expect-error The public contract has no startup route.
const invalidName: HealthRouteName = 'startup';
// @ts-expect-error The health prefix alone is not a route.
const invalidPath: HealthRoute = '/health';
// @ts-expect-error Even assigning the same literal must fail on a readonly property.
healthRoutes.live = '/health/live';
