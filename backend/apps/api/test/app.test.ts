import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { healthRoutes } from '@it-notifier/contracts';
import { buildApi } from '../src/app.js';

function setup() {
  const readinessProbe = vi.fn(async () => true);
  const app = buildApi({ readinessProbe });
  return { app, readinessProbe };
}

let fixture: ReturnType<typeof setup>;
beforeEach(() => { fixture = setup(); });

afterEach(async () => {
  await fixture.app.close();
});

it('reports liveness without consulting PostgreSQL', async () => {
  const { app, readinessProbe } = fixture;
  const response = await app.inject(healthRoutes.live);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toStrictEqual({ status: 'live' });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['content-type']).toContain('application/json');
  expect(readinessProbe).not.toHaveBeenCalled();
  expect(app.server.listening).toBe(false);
});

it('evaluates readiness on each request and recovers without exposing failure details', async () => {
  const { app, readinessProbe } = fixture;
  readinessProbe.mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error('sensitive'))
    .mockImplementationOnce(() => { throw new Error('sensitive'); });
  for (const code of [503, 503, 503, 200]) {
    const response = await app.inject(healthRoutes.ready);
    expect(response.statusCode).toBe(code);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toStrictEqual({ status: code === 200 ? 'ready' : 'not-ready' });
  }
  expect(readinessProbe).toHaveBeenCalledTimes(4);
});

it('requires an explicit readiness dependency', () => {
  // @ts-expect-error Missing probes must also fail at runtime.
  expect(() => buildApi({})).toThrow('readiness probe');
});

it('does not expose additional methods or reflect unknown routes', async () => {
  const { app, readinessProbe } = fixture;
  for (const method of ['POST', 'HEAD'] as const) {
    expect((await app.inject({ method, url: healthRoutes.ready })).statusCode).toBe(404);
  }
  const response = await app.inject('/sensitive');
  expect(response.statusCode).toBe(404);
  expect(response.json()).toEqual({ error: 'not-found' });
  expect(readinessProbe).not.toHaveBeenCalled();
});

it.each(['/x-synthetic%GG', '/health/ready/%E0%A4%A'])('sanitises malformed URLs before routing (%#)', async (url) => {
  const { app, readinessProbe } = fixture;
  const response = await app.inject(url);
  expect(response.statusCode).toBe(400);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.json()).toStrictEqual({ error: 'invalid-request' });
  expect(readinessProbe).not.toHaveBeenCalled();
});

it.each([400, 500])('sanitises HTTP %i errors', async (statusCode) => {
  const { app } = fixture;
  app.get('/test-error', async () => {
    throw Object.assign(new Error('sensitive'), { statusCode });
  });
  const response = await app.inject('/test-error');
  expect(response.statusCode).toBe(statusCode);
  expect(response.json()).toStrictEqual({ error: statusCode === 400 ? 'invalid-request' : 'internal-error' });
});
