import { expectTypeOf, it } from 'vitest';
import type { LivenessResponse, ReadinessResponse } from '../src/index.js';

it('keeps liveness separate from public readiness outcomes', () => {
  expectTypeOf<LivenessResponse>().toEqualTypeOf<Readonly<{ status: 'live' }>>();
  expectTypeOf<ReadinessResponse>().toEqualTypeOf<Readonly<{ status: 'ready' | 'not-ready' }>>();
});
