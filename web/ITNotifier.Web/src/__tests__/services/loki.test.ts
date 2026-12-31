import { alertSubject } from '../../services/notification-icons';
import { afterEach, expect, it, vi } from 'vitest';
import example from '../../../docs/monitoring-snapshot.example.json';
import { foregroundBatch } from '../../ForegroundAlerts';
import { recordSnapshot } from '../../services/status-journal';
import type { Feed } from '../../services/use-incidents';

const origin = 'http://127.0.0.1:4176';
const start = Date.parse(example.checkedAt);
const stamp = (offset: number) => new Date(start + offset).toISOString();

async function preview(url = origin, field = 'loki') {
  vi.stubGlobal('location', {origin: url});
  vi.resetModules();
  const { monitoringClient, snapshotPath } = await import('../../services/monitoring-client');
  if (url === origin) expect(snapshotPath).toBe('/api/v1/monitoring/snapshot');
  return async (offset: number, status: string, observedAt = stamp(offset), checkedAt = stamp(offset)) => {
    const body = JSON.parse(JSON.stringify(example).replaceAll(example.checkedAt, stamp(offset)));
    body[field] = {status, observedAt, checkedAt, detail: 'private text'};
    return (await monitoringClient(async () => Response.json(body)).load())!;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each(['https://it-notifier.degsterin.com', 'http://127.0.0.1:4175', 'http://localhost:4176'])(
  'ignores local Loki data outside the exact preview on %s', async url => {
    const read = await preview(url);
    vi.spyOn(Date, 'now').mockReturnValue(start);
    const wsl = (await read(0, 'DOWN')).environments.find(e => e.id === 'ubuntu-wsl2')!;
    expect(wsl.directCount).toBe(5);
    expect(wsl.services.find(s => s.id === 'loki')).toMatchObject({status: 'UNKNOWN', isAvailable: false});
  },
);

it.each([[origin, 'loki'], ['https://it-notifier.degsterin.com', 'lokiReadiness']])(
  'tracks a separate WSL 2 check and raises one alert and recovery on %s', async (url, field) => {
    const now = vi.spyOn(Date, 'now');
    const read = await preview(url, field);
    let feed: Feed | null = null;
    let offset = 0;
    const poll = async (status: string) => {
      now.mockReturnValue(start + offset);
      const snapshot = await read(offset, status);
      const wsl = snapshot.environments.find(env => env.id === 'ubuntu-wsl2')!;
      expect(wsl.targetCount).toBe(6);
      expect(wsl.directCount).toBe(6);
      expect(wsl.healthyTargetCount).toBe(status === 'UP' ? 6 : 5);
      expect(wsl.services.find(service => service.id === 'grafana-api')?.status).toBe('UP');
      expect(JSON.stringify(snapshot)).not.toContain('private text');
      const next = recordSnapshot(feed, snapshot, !feed);
      expect(next.stored).toBe(false);
      feed = next.feed;
      offset += 15000;
      return foregroundBatch(next.changes);
    };
    expect(await poll('UP')).toBeUndefined();
    const failure = await poll('DOWN');
    expect(alertSubject(failure!.lead)).toEqual({brand: 'loki', label: 'Grafana Loki'});
    expect(failure).toMatchObject({count: 1, tone: 'incident.critical',
      lead: {key: 'ubuntu-wsl2/loki', name: 'Grafana Loki', status: 'DOWN'}});
    expect(await poll('DOWN')).toBeUndefined();
    expect(await poll('UNKNOWN')).toBeUndefined();
    expect(await poll('UP')).toMatchObject({count: 1, tone: 'incident.resolved',
      lead: {key: 'ubuntu-wsl2/loki', status: 'UP'}});
});

it('does not accept the public Loki extension from an unrelated API', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(start);
  vi.stubEnv('VITE_API_BASE_URL', 'https://it-notifier-api.degsterin.com.example.org');
  const read = await preview('https://it-notifier.degsterin.com', 'lokiReadiness');
  const rows = (await read(0, 'DOWN')).environments.flatMap(env => env.services);
  expect(rows.find(row => row.id === 'loki')?.status).toBe('UNKNOWN');
});

it('rejects expired, future, mismatched and invalid Loki evidence without losing other checks', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(start + 45000);
  const read = await preview();
  for (const snapshot of [
    await read(0, 'UP'), await read(45000, 'DOWN', stamp(45001)),
    await read(45000, 'UP', stamp(45000), stamp(0)), await read(45000, 'UP', 'invalid'),
    await read(45000, 'DOWN', stamp(44999)), await read(45000, 'HEALTHY'),
  ]) {
    const rows = snapshot.environments.flatMap(env => env.services);
    expect(rows).toHaveLength(14);
    expect(rows.find(row => row.id === 'loki')).toMatchObject({status: 'UNKNOWN', isAvailable: false, observedAt: null});
  }
});
