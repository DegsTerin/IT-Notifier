import { expect, it, vi } from 'vitest';
import type { Cycle } from '@it-notifier/contracts';
import { startPolling } from '../src/polling.js';

it('runs without a PWA, drops missed cycles, survives write failure and cancels cleanly', async () => {
  vi.useFakeTimers();
  try {
    const first = Promise.withResolvers<Cycle>();
    const value: Cycle = { test: { status: 'UNKNOWN', availability: 'UNAVAILABLE', errorCode: 'SOURCE_TIMEOUT',
      checkedAt: new Date().toISOString(), observedAt: null } };
    const collect = vi.fn(async () => value).mockReturnValueOnce(first.promise);
    const persist = vi.fn(async () => {}).mockRejectedValueOnce(new Error('private'));
    const report = vi.fn();
    const stop = startPolling({ inventory: async () => true, persist }, report, collect);
    await vi.advanceTimersByTimeAsync(32000);
    expect(collect).toHaveBeenCalledTimes(1);
    first.resolve(value);
    await vi.advanceTimersByTimeAsync(12999);
    expect(report).toHaveBeenCalledExactlyOnceWith('worker.poll_failed');
    expect(collect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(persist).toHaveBeenCalledTimes(2);
    await stop();
    await vi.advanceTimersByTimeAsync(60000);
    expect(collect).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});
