import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import example from '../../../docs/monitoring-snapshot.example.json';
import { monitoringClient, snapshotPath } from '../../services/monitoring-client';

describe('monitoringClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('exposes the public snapshot path pointing to the Cloudflare Worker', () => {
    expect(snapshotPath).toBe(
      'https://it-notifier-api.degsterin.workers.dev/api/v1/monitoring/snapshot',
    );
  });

  it('fetches the snapshot without authorization header', async () => {
    const mockFetch = vi.mocked(fetch);
    mockFetch.mockResolvedValue(Response.json({ schemaVersion: 2, environments: [] }));
    const client = monitoringClient(mockFetch);
    await client.load();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const call = mockFetch.mock.calls[0];
    expect(call).toBeDefined();
    expect(String(call![0])).toBe(snapshotPath);
    const options = call![1];
    expect(options).toBeDefined();
    const optionsText = JSON.stringify(options);
    expect(optionsText).not.toContain('authorization');
    expect(optionsText).toContain('"credentials":"omit"');
    expect(optionsText).toContain('"cache":"no-store"');
  });

  it('uses VITE_API_BASE_URL when configured', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_API_BASE_URL', 'https://custom.example.com');
    const mod = await import('../../services/monitoring-client');
    expect(mod.snapshotPath).toBe('https://custom.example.com/api/v1/monitoring/snapshot');
    vi.resetModules();
  });

  it('projects the documented example and discards extra fields', async () => {
    const result = await monitoringClient(async () => Response.json({ ...example, debug: 'internal' })).load();
    expect(result?.environments.flatMap(env => env.services)).toHaveLength(14);
    expect(result).not.toHaveProperty('debug');
  });

  it.each([
    {}, { ...example, schemaVersion: 1 }, { ...example, sources: [] },
    { ...example, environments: [...example.environments.slice(1), example.environments[1]] },
  ])('rejects invalid snapshot %#', async value => {
    expect(await monitoringClient(async () => Response.json(value)).load()).toBeNull();
  });

  it.each(['invalid', 'http://example.com', 'https://user@example.com'])(
    'rejects an invalid endpoint without crashing or sending a request (%s)', async base => {
      vi.resetModules();
      vi.stubEnv('VITE_API_BASE_URL', base);
      const { monitoringClient } = await import('../../services/monitoring-client');
      expect(await monitoringClient().load()).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('rejects oversized JSON even without a declared content length', async () => {
    const response = Response.json({ ...example, padding: ' '.repeat(16_384) });
    expect(response.headers.has('content-length')).toBe(false);
    expect(await monitoringClient(async () => response).load()).toBeNull();
  });

  it('returns null on non-ok response', async () => {
    const mockFetch = vi.mocked(fetch);
    mockFetch.mockResolvedValue(new Response(null, { status: 503 }));
    const client = monitoringClient(mockFetch);
    const result = await client.load();
    expect(result).toBeNull();
  });

  it('returns null on fetch error without exposing private info', async () => {
    const mockFetch = vi.mocked(fetch);
    mockFetch.mockRejectedValueOnce(new Error('sensitive internal error'));
    const client = monitoringClient(mockFetch);
    const result = await client.load();
    expect(result).toBeNull();
  });
});

it('checks liveness and the public snapshot on the new API origin', async () => {
  const api = 'https://it-notifier-api.degsterin.com';
  vi.resetModules();
  vi.stubEnv('VITE_API_BASE_URL',api);
  try {
    const mod = await import('../../services/monitoring-client');
    expect(mod.snapshotPath).toBe(api+'/api/v1/monitoring/snapshot');
    for (const base of [api,mod.workerOrigin]) {
      expect(mod.livenessEndpoint(base)).toBe(base+'/health/live');
      expect(mod.livenessEndpoint(base+'/')).toBe(base+'/health/live');
    }
    for (const value of [api+'.invalid',api+'/private',api+':8080','http://it-notifier-api.degsterin.com','']) {
      expect(mod.livenessEndpoint(value)).toBeNull();
    }
  } finally { vi.unstubAllEnvs(); vi.resetModules(); }
});

it('uses same-origin reads exclusively on the dedicated lab preview',async()=>{
  vi.resetModules();
  try {
    vi.stubGlobal('location',{origin:'http://127.0.0.1:4175'});
    const preview=await import('../../services/monitoring-client');
    expect(preview.snapshotPath).toBe('/api/v1/monitoring/snapshot');
    expect(preview.livenessEndpoint('')).toBe('/health/live');
  } finally { vi.unstubAllGlobals(); vi.resetModules(); }
});
