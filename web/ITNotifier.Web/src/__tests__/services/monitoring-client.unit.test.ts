import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monitoringClient, snapshotPath } from '../../services/monitoring-client';

describe('monitoringClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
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
    // @ts-expect-error overriding import.meta.env for test
    import.meta.env.VITE_API_BASE_URL = 'https://custom.example.com';
    const mod = await import('../../services/monitoring-client');
    expect(mod.snapshotPath).toBe('https://custom.example.com/api/v1/monitoring/snapshot');
    vi.resetModules();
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
