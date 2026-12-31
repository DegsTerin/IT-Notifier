// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createLokiCheck } from '../../../ops/cloudflare/loki-readiness.mjs';

const budget = new AbortController().signal;
const stamp = (age = 0) => new Date(Date.now() - age).toISOString();

it.each([
  [200, 'ready\n', 'UP'],
  [503, 'private ingester details', 'DOWN'],
  [200, 'not ready', 'UNKNOWN'],
  [200, 'ready'.padEnd(65), 'UNKNOWN'],
  [401, 'private error', 'UNKNOWN'],
  [302, 'redirect', 'UNKNOWN'],
])('checks readiness on loopback and sanitises response %#', async (status, text, expected) => {
  const request = vi.fn(async () => new Response(text, {status}));
  const checkedAt = stamp(1000);
  const sample = await createLokiCheck(request)(checkedAt, budget);
  expect(request).toHaveBeenCalledWith('http://127.0.0.1:3100/ready', expect.objectContaining({
    method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal),
  }));
  expect(sample).toEqual({checkedAt, status: expected, observedAt: expect.any(String)});
});

it('distinguishes a refused local connection from an inconclusive timeout or cancellation', async () => {
  const failed = code => createLokiCheck(async () => { throw new Error('private', {cause: {code}}); });
  expect((await failed('ECONNREFUSED')(stamp(), budget)).status).toBe('DOWN');
  expect((await failed('ETIMEDOUT')(stamp(), budget)).status).toBe('UNKNOWN');
  expect((await failed('ECONNREFUSED')(stamp(), AbortSignal.abort())).status).toBe('UNKNOWN');
});

it('shares concurrent requests, skips stale or reversed cycles and probes again after a new cycle', async () => {
  const request = vi.fn(async () => new Response('ready'));
  const check = createLokiCheck(request);
  const cycle = stamp(1000);
  expect(check(null, budget)).toBeNull();
  expect(check(stamp(45000), budget)).toBeNull();
  const [first, second] = await Promise.all([check(cycle, budget), check(cycle, budget)]);
  expect(first).toEqual(second);
  expect(check(stamp(15000), budget)).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  await check(stamp(), budget);
  expect(request).toHaveBeenCalledTimes(2);
});
