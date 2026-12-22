import { describe, expect, expectTypeOf, it } from 'vitest';
import { healthRoutes, type HealthRoute, type HealthRouteName } from '../src/index.js';

describe('health routes', () => {
  it('exposes only the two immutable route identifiers', () => {
    expect(Object.keys(healthRoutes).sort()).toEqual(['live', 'ready']);
    expect(Object.isFrozen(healthRoutes)).toBe(true);
  });

  it('identifies liveness', () => {
    expect(healthRoutes.live).toBe('/health/live');
  });

  it('identifies readiness', () => {
    expect(healthRoutes.ready).toBe('/health/ready');
  });

  it('keeps liveness and readiness distinct', () => {
    expect(healthRoutes.live).not.toBe(healthRoutes.ready);
  });

  it('preserves the exported literal types', () => {
    expectTypeOf<HealthRouteName>().toEqualTypeOf<'live' | 'ready'>();
    expectTypeOf<HealthRoute>().toEqualTypeOf<'/health/live' | '/health/ready'>();
    expectTypeOf(healthRoutes.live).toEqualTypeOf<'/health/live'>();
    expectTypeOf(healthRoutes.ready).toEqualTypeOf<'/health/ready'>();
  });
});
