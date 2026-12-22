import { catalogue, type RecordState } from '@it-notifier/contracts';
import { expect, it, vi } from 'vitest';
import { present, pollOnce } from '@it-notifier/application';
import { interpret, prometheus } from '../src/prometheus.js';
import { repository, validNamespace } from '../src/monitoring-store.js';
import { managePool } from '../src/postgres.js';

const labels = { job: 'wsl', instance: '127.0.0.1:9100', monitor_host: 'Ubuntu 24.04 - WSL2' };
const now = Date.UTC(2026, 8, 1);
const lastScrape = new Date(now - 5000).toISOString();
const target = { labels, lastScrape, health: 'up', lastError: '' };
const result = (...activeTargets: unknown[]) => ({ status: 'success', data: { activeTargets } });
const ok = interpret(result(target), now);
const batch = Object.fromEntries(catalogue.map(d => [d.key, ok]));
const stored = (row: RecordState) => Object.fromEntries(catalogue.map(d => [d.key, row]));
const ids = catalogue.map(d => ({ check_key: d.key }));
const stop = new AbortController().signal;

it('uses the fixed read-only endpoint and final labels', async () => {
  const raw = { ...target, lastScrape: new Date().toISOString(), discoveredLabels: {} };
  const request = vi.fn(async () => Response.json(result(raw)));
  expect((await prometheus(request)(stop))['wsl-linux-exporter']).toMatchObject({ status: 'UP', observedAt: raw.lastScrape });
  expect(request).toHaveBeenNthCalledWith(1,
    'http://127.0.0.1:9090/api/v1/targets?state=active',
    expect.objectContaining({ method: 'GET', redirect: 'error', credentials: 'omit' }));
});

it.each(['job', 'monitor_host', 'instance'])('does not fall back to discovered %s', key => {
  const wrong = { ...target, labels: { ...labels, [key]: 'other' }, discoveredLabels: labels };
  expect(interpret(result(wrong), now).errorCode).toBe('TARGET_MISSING');
});

it.each([
  [result(), 'TARGET_MISSING'], [result(target, target), 'TARGET_AMBIGUOUS'],
  [result({ ...target, health: 'unknown' }), 'SIGNAL_INVALID'],
  [result({ ...target, lastScrape: 'bad' }), 'SIGNAL_INVALID'],
  [result({ ...target, lastError: 'internal' }), 'SIGNAL_INVALID'],
  [{ status: 'error' }, 'SOURCE_INVALID'], [result({}), 'SOURCE_INVALID'],
] as const)('reports unassessable results without DOWN (%#)', (body, errorCode) => {
  expect(interpret(body, now)).toMatchObject({ status: 'UNKNOWN', errorCode });
});

it('keeps failed scrapes distinct from a failed source and recovers', async () => {
  const down = interpret(result({ ...target, health: 'down', lastError: 'private' }), now);
  expect(down).toMatchObject({ status: 'DOWN', availability: 'AVAILABLE', errorCode: 'SCRAPE_FAILED' });
  expect(JSON.stringify(down)).not.toContain('private');
  for (const [fake, code] of [
    [async () => { throw new DOMException('private', 'TimeoutError'); }, 'SOURCE_TIMEOUT'],
    [async () => Response.json({}, { status: 500 }), 'SOURCE_UNAVAILABLE'],
    [async () => new Response('bad', { headers: { 'content-type': 'application/json' } }), 'SOURCE_INVALID'],
  ] as const) {
    const outage = (await prometheus(fake)(stop))['wsl-linux-exporter']!;
    expect(outage).toMatchObject({ availability: 'UNAVAILABLE', status: 'UNKNOWN', errorCode: code });
    const row = { ...outage, observedAt: lastScrape, lastKnownStatus: 'DOWN' as const, lastSuccessAt: down.checkedAt };
    expect(present(stored(row), Date.parse(outage.checkedAt)).environments[0]!.services[0]!)
      .toMatchObject({ status: 'UNKNOWN', lastKnownStatus: 'DOWN' });
  }
  expect(ok.status).toBe('UP');
});

it('ages the actual scrape independently of worker attempts and keeps the host unknown', () => {
  expect(interpret(result(target), now + 14000).observedAt).toBe(lastScrape);
  expect(interpret(result(target), now + 70000).errorCode).toBe('SIGNAL_STALE');
  const row = { ...ok, lastKnownStatus: 'UP' as const, lastSuccessAt: ok.checkedAt };
  const snap = present(stored(row), now + 44999);
  expect(snap.environments[0]!.status).toBe('UNKNOWN');
  expect(snap.environments[0]!.services[0]!.status).toBe('UP');
  expect(present(stored(row), now + 45000).sources[0]!.errorCode).toBe('WORKER_STALE');
  expect(present(stored({ ...row, checkedAt: new Date(now + 50000).toISOString() }), now + 70000)
    .environments[0]!.services[0]!.status).toBe('UNKNOWN');
});

it('writes one atomic statement with bound values and checks the affected row', async () => {
  const query = vi.fn(async (_sql: string, _args: unknown[]) => ids);
  const store = repository('synthetic', query).monitoring;
  const collect = vi.fn(async () => batch);
  await pollOnce(store, collect, stop);
  expect(query).toHaveBeenCalledTimes(2);
  const [sql, values] = query.mock.calls[1]!;
  expect(sql.match(/UPDATE "synthetic"/g)).toHaveLength(2);
  expect(sql).toContain('FOR UPDATE OF svc');
  expect(values.slice(1)).toEqual([ok.checkedAt, 13]);
  expect(JSON.parse(String(values[0]))[0]).toMatchObject({ observed_at: lastScrape, status: 'UP' });
  expect(sql).toContain('SELECT count(*) FROM eligible');
  expect(sql).toContain('svc.last_observed_at < i.observed_at');
  query.mockResolvedValueOnce([]);
  await expect(store.persist(batch)).rejects.toThrow('refused');
  query.mockResolvedValueOnce([]);
  await pollOnce(store, collect, stop);
  expect(collect).toHaveBeenCalledTimes(1);
});

it('exposes no general query, rejects invalid namespaces and filters private fields', async () => {
  for (const name of ['', undefined, 'x.y', 'pg_catalog', 'x"', 'information_schema']) expect(validNamespace(name)).toBe(false);
  const row = { availability: 'AVAILABLE', status: 'UP', last_known_status: 'UP', last_observed_at: new Date(lastScrape),
    last_checked_at: new Date(now), last_success_at: new Date(now), error_code: null, debug: 'private' };
  const read = repository('synthetic', async () => ids.map(key => ({...key, ...row}))).snapshot;
  expect(JSON.stringify(present(await read(), now))).not.toContain('private');
  await expect(repository('synthetic', async () => ids.map(key => ({ ...key, ...row, error_code: 'secret' }))).snapshot()).rejects.toThrow();
});

it.each(['snapshot-read', 'monitoring-write'] as const)('separates pool capabilities and checks revocation for %s', async operation => {
  const client = { query: vi.fn(), release: vi.fn(), on: vi.fn(), off: vi.fn() };
  const pool = { connect: vi.fn(async () => client), end: vi.fn(async () => {}), on: vi.fn() };
  const limits = { poolMax: 1, connectMs: 200, statementMs: 100, queryMs: 200, idleMs: 500, shutdownMs: 500 };
  const revoked = vi.fn(() => { throw new Error('denied'); });
  const db = managePool(pool, {}, limits, vi.fn(), undefined, undefined, undefined, revoked,
    { operation, namespace: 'synthetic', manifestSha256: 'a'.repeat(64) });
  expect(db).not.toHaveProperty('query');
  if (operation === 'snapshot-read') {
    expect(db.monitoring).toBeUndefined();
    await expect(db.snapshot!()).rejects.toThrow('denied');
  } else {
    expect(db.snapshot).toBeUndefined();
    await expect(db.monitoring!.persist(batch)).rejects.toThrow('denied');
  }
  expect(pool.connect).not.toHaveBeenCalled();
  await db.close();
});
