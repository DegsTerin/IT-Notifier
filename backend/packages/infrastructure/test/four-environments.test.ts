import { expect, it, vi } from 'vitest';
import { catalogue, type Cycle } from '@it-notifier/contracts';
import { pollOnce, present } from '@it-notifier/application';
import { prometheus, metric } from '../src/prometheus.js';
import { repository } from '../src/monitoring-store.js';

const gateway = '192.0.2.1';
const loopback = '127.0.0.1';
const now = Date.UTC(2026, 10, 1);
const scrape = new Date(now - 1000).toISOString();
const pg = { job: 'postgres_destination', instance: loopback + ':9187', monitor_host: 'PostgreSQL 18 - Ubuntu 24.04 - WSL2' };
const windows = { job: 'windows', instance: gateway + ':9182', monitor_host: 'Windows 11 - Notebook' };
const labels = [
  pg, windows,
  { job: 'node', instance: gateway + ':9100', monitor_host: 'Ubuntu Server - Hyper-V' },
  { job: 'wsl', instance: loopback + ':9100', monitor_host: 'Ubuntu 24.04 - WSL2' },
  { job: 'mysql_destination', instance: gateway + ':19104', monitor_host: 'MySQL - Ubuntu Server - Hyper-V' },
  { job: 'docker', instance: loopback + ':9323', monitor_host: 'Docker Desktop' },
  { job: 'mongodb', instance: loopback + ':9216', monitor_host: 'MongoDB - Docker Desktop' },
  { job: 'prometheus', instance: loopback + ':9090' },
];
const matrix = (...result: unknown[]) => ({ status: 'success', data: { resultType: 'matrix', result } });
const series = (seconds: number, value: string) => ({ metric: { ...pg, __name__: 'pg_up' }, values: [[seconds, value]] });
const controller = new AbortController();
const stop = controller.signal;
async function collect(options: { down?: string; missing?: string; pg?: string; grafana?: unknown;
  fail?: string; ready?: number; gateway?: string; collector?: string } = {}) {
  const request = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const q = url.searchParams.get('query') ?? '';
    if (options.fail && decodeURIComponent(url.href).includes(options.fail)) throw new DOMException('secret', 'TimeoutError');
    if (url.pathname === '/-/ready') return new Response('ready', { status: options.ready ?? 200 });
    if (url.pathname === '/api/health') return Response.json(options.grafana ?? { database: 'ok' });
    if (url.pathname === '/api/v1/targets') return Response.json({ status: 'success', data: {
      activeTargets: labels.filter(l => l.job !== options.missing).map(l => ({
        labels: l, lastScrape: scrape, health: l.job === options.down ? 'down' : 'up', lastError: '',
      })),
    } });
    if (q.startsWith('pg_up{')) return Response.json(matrix(series(now / 1000 - 1, options.pg ?? '1')));
    const state = q.startsWith('windows_service_state{');
    const metric = state ? { ...windows, __name__: 'windows_service_state', service: 'MSSQLSERVER', state: 'running' }
      : { ...windows, __name__: 'windows_exporter_collector_success', collector: 'mssql' };
    return Response.json(matrix({ metric, values: [[now / 1000 - 1, state ? '1' : options.collector ?? '0']] }));
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  try {
    const cycle = await prometheus(request, options.gateway ?? gateway)(stop);
    const rows = Object.fromEntries(Object.entries(cycle).map(([key, o]) => [key, {
      ...o, lastKnownStatus: o.status === 'UNKNOWN' ? null : o.status,
      lastSuccessAt: o.availability === 'AVAILABLE' ? o.checkedAt : null,
    }]));
    return { cycle, request, rows, snapshot: present(rows, now) };
  } finally { vi.useRealTimers(); }
}

it('collects eight targets once and publishes four scoped environments with ten direct checks', async () => {
  const { cycle, request, snapshot } = await collect({ down: 'node' });
  expect(request.mock.calls.filter(([url]) => String(url).includes('targets?'))).toHaveLength(1);
  expect(request.mock.calls.every(([url]) => new URL(String(url)).hostname === loopback)).toBe(true);
  expect(snapshot.environments.map(e => e.targetCount)).toEqual([5,3,2,3]);
  expect(snapshot.environments.every(e => e.status === 'UNKNOWN')).toBe(true);
  expect(snapshot.environments.reduce((n,e) => n + e.directCount, 0)).toBe(10);
  expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThanOrEqual(16384);
  expect(cycle['wsl-linux-exporter']?.status).toBe('UP');
  expect(cycle['hyperv-linux-exporter']?.status).toBe('DOWN');
  expect(cycle['mssql-connectivity']?.errorCode).toBe('COLLECTOR_FAILED');
  expect(cycle['pg-connectivity']).toMatchObject({ status: 'UP', observedAt: scrape });
  expect(cycle['mysql-connectivity']?.status).toBe('UNKNOWN');
  expect(cycle['mongodb-connectivity']?.status).toBe('UNKNOWN');
});

it('fails closed for missing gateway, incorrect labels and unverified database signals', async () => {
  const { cycle } = await collect({ gateway: '', missing: 'mongodb' });
  expect(cycle['windows-exporter']?.status).toBe('UNKNOWN');
  expect(cycle['mongodb-connectivity']?.errorCode).toBe('DEPENDENCY_FAILED');
  expect((await collect({ collector: '1' })).cycle['mssql-connectivity']?.status).toBe('UNKNOWN');
});

it('separates direct negative evidence, exporter failure, query failure and recovery', async () => {
  const failed = await collect({ pg: '0' });
  expect(failed.cycle['pg-exporter']?.status).toBe('UP');
  expect(failed.cycle['pg-connectivity']?.status).toBe('DOWN');
  const outage = await collect({ down: 'postgres_destination' });
  expect(outage.cycle['pg-connectivity']?.status).toBe('UNKNOWN');
  expect(outage.request.mock.calls.some(([url]) => String(url).includes('pg_up'))).toBe(false);
  const query = await collect({ fail: 'pg_up' });
  expect(query.cycle['pg-connectivity']?.errorCode).toBe('QUERY_FAILED');
  expect(query.snapshot.sources[0]?.availability).toBe('AVAILABLE');
  expect((await collect()).cycle['pg-connectivity']?.status).toBe('UP');
});

it('isolates source outages and the two independent HTTP checks', async () => {
  const { cycle } = await collect({ fail: '/targets' });
  expect(cycle['pg-connectivity']?.errorCode).toBe('SOURCE_TIMEOUT');
  expect(cycle['prometheus-ready']?.status).toBe('UP');
  expect(cycle['grafana-health']?.status).toBe('UP');
  const local = await collect({ grafana: {}, ready: 503 });
  expect(local.cycle['prometheus-ready']?.status).toBe('DOWN');
  expect(local.cycle['grafana-health']?.errorCode).toBe('SOURCE_INVALID');
  expect(local.cycle['pg-connectivity']?.status).toBe('UP');
  expect((await collect({ fail: '/api/health' })).cycle['grafana-health']?.errorCode).toBe('SOURCE_TIMEOUT');
});

it.each([
  [matrix(), 'METRIC_MISSING'],
  [matrix(series(now / 1000, '1'), series(now / 1000, '1')), 'TARGET_AMBIGUOUS'],
  [matrix(series(now / 1000, 'NaN')), 'SIGNAL_INVALID'],
  [matrix(series(now / 1000 - 75, '1')), 'SIGNAL_STALE'],
  [matrix(series(now / 1000 - 2, '1')), 'SIGNAL_STALE'],
  [matrix(series(now / 1000 + 1, '1')), 'SIGNAL_INVALID'],
  [matrix({ ...series(now / 1000,'1'), metric: windows }), 'SIGNAL_INVALID'],
] as const)('rejects untrustworthy metric series (%#)', (payload, error) => {
  expect(metric(payload, pg, 'pg_up', {}, scrape, now)).toMatchObject({ status: 'UNKNOWN', errorCode: error });
});

it('expires HTTP evidence independently and preserves previous conclusions', async () => {
  const { rows } = await collect();
  rows['grafana-health']!.observedAt = new Date(now - 44_000).toISOString();
  const env = present(rows, now + 1000).environments[0]!;
  expect(env.services.find(s => s.id === 'grafana-api')).toMatchObject({
    status: 'UNKNOWN', lastKnownStatus: 'UP', freshness: 'STALE',
  });
  expect(env.services[0]?.status).toBe('UP');
});

it('refuses partial inventory, partial writes and conflicting source decisions', async () => {
  const { cycle } = await collect();
  const partial = catalogue.slice(1).map(d => ({ check_key: d.key }));
  const execute = vi.fn(async () => partial);
  const store = repository('synthetic', execute).monitoring;
  const collectAgain = vi.fn(async () => cycle);
  await pollOnce(store, collectAgain, stop);
  expect(collectAgain).not.toHaveBeenCalled();
  await expect(store.persist(cycle)).rejects.toThrow('refused');
  const invalid: Cycle = { ...cycle, 'pg-exporter': { ...cycle['pg-exporter']!, availability: 'UNAVAILABLE',
    status: 'UNKNOWN', observedAt: null, errorCode: 'SOURCE_TIMEOUT' } };
  await expect(store.persist(invalid)).rejects.toThrow('Conflicting');
  expect(execute).toHaveBeenCalledTimes(2);
  execute.mockRejectedValueOnce(new Error('rollback'));
  await expect(store.persist(cycle)).rejects.toThrow('rollback');
  expect(execute).toHaveBeenCalledTimes(3);
});

it('cancels before persistence if shutdown interrupts collection', async () => {
  const c = new AbortController();
  const persist = vi.fn();
  await pollOnce({ inventory: async () => true, persist }, async () => {
    c.abort();
    return {};
  }, c.signal);
  expect(persist).not.toHaveBeenCalled();
});
