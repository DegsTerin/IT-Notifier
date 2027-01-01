import { isIPv4 } from 'node:net';
import { catalogue, databaseSignals, hosts, type Cycle, type Failure, type Observation } from '@it-notifier/contracts';
import { signalLifetime } from '@it-notifier/domain';

const base = 'http://127.0.0.1:9090';
type Labels = { job: string; instance: string; monitor_host: string };
const loopback = '127.0.0.1';
export function selectors(gateway: string | undefined): Record<string, Labels> {
  const entries: Record<string, Labels> = {
    'wsl-linux-exporter': { job: 'wsl', instance: loopback + ':9100', monitor_host: hosts['ubuntu-wsl2'] },
    'pg-exporter': { job: 'postgres_destination', instance: loopback + ':9187',
      monitor_host: 'PostgreSQL 18 - Ubuntu 24.04 - WSL2' },
    'docker-metrics': { job: 'docker', instance: loopback + ':9323', monitor_host: hosts['docker-desktop'] },
    'mongodb-exporter': { job: 'mongodb', instance: loopback + ':9216', monitor_host: 'MongoDB - Docker Desktop' },
  };
  // The private gateway is only a label. Never use it as an HTTP destination.
  if (gateway && isIPv4(gateway)) {
    entries['hyperv-linux-exporter'] = { job: 'node', instance: gateway + ':9100', monitor_host: hosts['ubuntu-hyperv'] };
    entries['mysql-exporter'] = { job: 'mysql_destination', instance: gateway + ':19104',
      monitor_host: 'MySQL - Ubuntu Server - Hyper-V' };
    entries['windows-exporter'] = { job: 'windows', instance: gateway + ':9182', monitor_host: hosts['windows-notebook'] };
  }
  return entries;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function matches(labels: unknown, expected: Record<string, string>) {
  return object(labels) && Object.entries(expected).every(([k, v]) => labels[k] === v);
}
function observation(status: Observation['status'], errorCode: Failure | null, time?: number, now = Date.now()): Observation {
  return { status, availability: errorCode?.startsWith('SOURCE_') ? 'UNAVAILABLE' : 'AVAILABLE',
    checkedAt: new Date(now).toISOString(), observedAt: time === undefined ? null : new Date(time).toISOString(), errorCode };
}
const unknown = (code: Failure, now = Date.now()) => observation('UNKNOWN', code, undefined, now);
function targets(payload: unknown) {
  if (!object(payload) || payload.status !== 'success' || !object(payload.data)
      || !Array.isArray(payload.data.activeTargets)) return null;
  const active = payload.data.activeTargets.filter(item => object(item) && object(item.labels));
  return !active.length && payload.data.activeTargets.length ? null : active;
}

export function interpret(payload: unknown, now: number, expected = selectors(undefined)['wsl-linux-exporter']!): Observation {
  return interpretTarget(targets(payload), now, expected);
}

function interpretTarget(active: ReturnType<typeof targets>, now: number, expected: Labels): Observation {
  if (!active) return unknown('SOURCE_INVALID', now);
  const found = active.filter(item => matches(item.labels, expected));
  if (found.length !== 1) return unknown(found.length ? 'TARGET_AMBIGUOUS' : 'TARGET_MISSING', now);
  const { health, lastScrape, lastError } = found[0];
  if (typeof lastScrape !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(lastScrape) ||
      typeof lastError !== 'string') return unknown('SIGNAL_INVALID', now);
  const time = Date.parse(lastScrape);
  if (!Number.isFinite(time) || time > now || time <= 0) return unknown('SIGNAL_INVALID', now);
  if (now - time >= signalLifetime) return unknown('SIGNAL_STALE', now);
  if ((health !== 'up' && health !== 'down') || (health === 'up' && lastError)) return unknown('SIGNAL_INVALID', now);
  return health === 'up' ? observation('UP', null, time, now) : observation('DOWN', 'SCRAPE_FAILED', time, now);
}

const sqlTimestamp = 'it_notifier_mssql_check_timestamp_seconds';

// Range vectors retain the raw sample timestamp, unlike the evaluation time of an instant vector.
export function metric(payload: unknown, labels: Labels, name: string, extra: Record<string, string>,
  scrape: string, now: number): Observation {
  if (!object(payload) || payload.status !== 'success' || !object(payload.data)
      || payload.data.resultType !== 'matrix' || !Array.isArray(payload.data.result)) return unknown('QUERY_FAILED');
  const series = payload.data.result;
  const timestamp = name === sqlTimestamp;
  if (series.length !== 1) return unknown(series.length ? 'TARGET_AMBIGUOUS' : 'METRIC_MISSING');
  const row = series[0];
  if (!object(row) || !matches(row.metric, { ...labels, ...extra, __name__: name }) ||
      !Array.isArray(row.values) || !row.values.length) return unknown('SIGNAL_INVALID');
  let time = 0;
  let value: string | undefined;
  for (const pair of row.values) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'number'
        || !Number.isFinite(pair[0]) || Math.round(pair[0] * 1000) <= time || typeof pair[1] !== 'string'
        || !(timestamp ? /^[1-9][0-9]{0,10}$/.test(pair[1]) : ['0','1'].includes(pair[1]))) {
      return unknown('SIGNAL_INVALID');
    }
    time = Math.round(pair[0] * 1000);
    value = pair[1];
  }
  const expectedTime = Date.parse(scrape);
  if (!Number.isFinite(expectedTime) || time > now || time > expectedTime) return unknown('SIGNAL_INVALID');
  if (now - time >= signalLifetime || time < expectedTime) return unknown('SIGNAL_STALE');
  if (timestamp) {
    // A stopped task leaves a readable file. Retain the query time across repeated scrapes.
    const completed = Number(value) * 1000;
    if (completed > time) return unknown('SIGNAL_INVALID');
    return now - completed >= signalLifetime ? unknown('SIGNAL_STALE') : observation('UP', null, completed, now);
  }
  return value === '1' ? observation('UP', null, time, now) : observation('DOWN', 'CONNECTION_FAILED', time, now);
}

type Reply = { status: number; data: unknown } | { error: Failure };
async function get(url: string, request: typeof fetch, cycle: AbortSignal, text = false): Promise<Reply> {
  const timeout = AbortSignal.timeout(3000);
  const signal = AbortSignal.any([cycle, timeout]);
  try {
    signal.throwIfAborted();
    const res = await request(url, { method: 'GET', redirect: 'error', credentials: 'omit', signal });
    if (res.status !== 200) {
      await res.body?.cancel();
      return { status: res.status, data: null };
    }
    if (!text && res.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      await res.body?.cancel();
      return { error: 'SOURCE_INVALID' };
    }
    const data: unknown = text ? await res.text() : await res.json();
    signal.throwIfAborted();
    return { status: res.status, data };
  } catch (err) {
    return { error: timeout.aborted || cycle.aborted || (err instanceof Error && err.name === 'TimeoutError')
      ? 'SOURCE_TIMEOUT' : err instanceof SyntaxError ? 'SOURCE_INVALID' : 'SOURCE_UNAVAILABLE' };
  }
}

async function health(grafana: boolean, request: typeof fetch, cycle: AbortSignal) {
  const res = await get(grafana ? 'http://127.0.0.1:3000/api/health' : base + '/-/ready', request, cycle, !grafana);
  if ('error' in res) return unknown(res.error);
  if (res.status === 503) return observation('DOWN', 'HEALTH_FAILED', Date.now());
  if (res.status !== 200) return unknown('SOURCE_UNAVAILABLE');
  if (grafana && (!object(res.data) || typeof res.data.database !== 'string')) return unknown('SOURCE_INVALID');
  if (grafana && object(res.data) && res.data.database !== 'ok') {
    return res.data.database === 'failing' ? observation('DOWN', 'HEALTH_FAILED', Date.now()) : unknown('SOURCE_INVALID');
  }
  return observation('UP', null, Date.now());
}

export function prometheus(request = fetch, gateway?: string) {
  const labels = selectors(gateway);
  return async (stop: AbortSignal): Promise<Cycle> => {
    const cycle = AbortSignal.any([stop, AbortSignal.timeout(12_000)]);
    const result: Cycle = {};
    const reply = await get(base + '/api/v1/targets?state=active', request, cycle);
    const active = 'error' in reply ? null : targets(reply.data);
    const sourceError = 'error' in reply ? reply.error : reply.status !== 200 ? 'SOURCE_UNAVAILABLE'
      : !active ? 'SOURCE_INVALID' : null;
    for (const d of catalogue.filter(d => d.method === 'prometheus_target')) {
      const expected = labels[d.key];
      result[d.key] = sourceError ? unknown(sourceError) : !expected
        ? unknown('TARGET_MISSING') : interpretTarget(active, Date.now(), expected);
    }
    result['prometheus-ready'] = await health(false, request, cycle);
    result['grafana-health'] = await health(true, request, cycle);

    async function read(key: string, name: string, extra: Record<string, string> = {}) {
      const expected = labels[key]!;
      const selector = Object.entries({ ...expected, ...extra }).map(([k, v]) => k + '=' + JSON.stringify(v)).join(',');
      const q = name + '{' + selector + '}[75s]';
      // Pin the range to the target we inspected, even if another scrape finishes mid-cycle.
      const scrape = result[key]!.observedAt!;
      const params = new URLSearchParams({ query: q, time: scrape });
      const response = await get(base + '/api/v1/query?' + params, request, cycle);
      return 'error' in response || response.status !== 200 ? unknown('QUERY_FAILED')
        : metric(response.data, expected, name, extra, scrape, Date.now());
    }
    for (const [key, { owner, metric: name }] of Object.entries(databaseSignals)) {
      const exporter = result[owner]!;
      if (exporter.status !== 'UP') {
        result[key] = unknown(exporter.availability === 'UNAVAILABLE' ? exporter.errorCode! : 'DEPENDENCY_FAILED');
        continue;
      }
      if (key !== 'mssql-connectivity') {
        result[key] = await read(owner, name);
        continue;
      }
      // SQL connectivity is independent of the MSSQL performance counters.
      const collector = await read(owner, 'windows_exporter_collector_success', { collector: 'textfile' });
      if (collector.status !== 'UP') {
        result[key] = collector.status === 'DOWN' ? unknown('COLLECTOR_FAILED') : collector;
        continue;
      }
      const completed = await read(owner, sqlTimestamp);
      if (completed.status !== 'UP') {
        result[key] = completed;
        continue;
      }
      const check = await read(owner, name);
      result[key] = check.status === 'UNKNOWN' ? check : { ...check, observedAt: completed.observedAt };
    }
    stop.throwIfAborted();
    const checkedAt = new Date().toISOString();
    for (const entry of Object.values(result)) entry.checkedAt = checkedAt;
    return result;
  };
}
