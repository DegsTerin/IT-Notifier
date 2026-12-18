import { describe, expect, expectTypeOf, it } from 'vitest';
import { targetStatuses, type TargetStatus } from '../src/index.js';

describe('target statuses', () => {
  it('contains each documented target status exactly once', () => {
    expect(targetStatuses).toHaveLength(4);
    expect(new Set(targetStatuses)).toEqual(new Set(['UP', 'DEGRADED', 'DOWN', 'UNKNOWN']));
  });

  it('rejects changes to the frozen collection', () => {
    const original = [...targetStatuses];
    expect(Object.isFrozen(targetStatuses)).toBe(true);
    expect(Reflect.set(targetStatuses, 0, 'CHANGED')).toBe(false);
    expect(targetStatuses).toEqual(original);
  });

  it('exposes a readonly collection of the exact status literals', () => {
    expectTypeOf<TargetStatus>().toEqualTypeOf<'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN'>();
    expectTypeOf<(typeof targetStatuses)[number]>().toEqualTypeOf<TargetStatus>();
    expectTypeOf(targetStatuses).toEqualTypeOf<Readonly<typeof targetStatuses>>();
  });
});
