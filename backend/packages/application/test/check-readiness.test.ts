import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { checkReadiness, type ReadinessProbe, type ReadinessResult } from '../src/index.js';

describe('checkReadiness', () => {
  it('uses the exact asynchronous probe and result types', () => {
    expectTypeOf<ReadinessProbe>().toEqualTypeOf<() => Promise<boolean>>();
    expectTypeOf<ReadinessResult>().toEqualTypeOf<'ready' | 'not-ready' | 'probe-error'>();
    expectTypeOf(checkReadiness).toEqualTypeOf<(probe: ReadinessProbe) => Promise<ReadinessResult>>();
  });

  it('calls the probe once per check and does not cache results', async () => {
    const probe = vi.fn<ReadinessProbe>().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(checkReadiness(probe)).resolves.toBe('ready');
    expect(probe).toHaveBeenCalledTimes(1);
    await expect(checkReadiness(probe)).resolves.toBe('not-ready');
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('waits for each concurrent probe independently', async () => {
    const first = Promise.withResolvers<boolean>();
    const second = Promise.withResolvers<boolean>();
    const firstResult = checkReadiness(() => first.promise);
    const secondResult = checkReadiness(() => second.promise);

    second.resolve(false);
    await expect(secondResult).resolves.toBe('not-ready');
    first.resolve(true);
    await expect(firstResult).resolves.toBe('ready');
  });

  it('handles a synchronous throw without exposing details', async () => {
    const probe = vi.fn<ReadinessProbe>(() => {
      throw new Error('internal detail');
    });
    await expect(checkReadiness(probe)).resolves.toBe('probe-error');
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it.each([new Error('internal detail'), 'unexpected rejection'])(
    'handles rejection without leaking details or retrying (%#)',
    async (reason) => {
      const probe = vi.fn<ReadinessProbe>().mockRejectedValue(reason);
      await expect(checkReadiness(probe)).resolves.toBe('probe-error');
      expect(probe).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['true', 1, 0, null, undefined])('rejects non-boolean probe values (%#)', async (value) => {
    // @ts-expect-error A JavaScript probe can violate the declared return type.
    await expect(checkReadiness(async () => value)).resolves.toBe('probe-error');
  });
});
