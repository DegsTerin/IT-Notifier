import { catalogue, type Source } from '@it-notifier/contracts';
import { classifySeries, resourceChecks, type CheckResult, type SourceResult } from '@it-notifier/application';
import { selectors } from './prometheus.js';
import type { Binding } from './incident-authority.js';

type Labels = ReturnType<typeof selectors>[string];
const prometheus = 'http://127.0.0.1:9090';
const group = 'job,instance,monitor_host';
const labelSet = (labels: Labels) => Object.entries(labels).map(([k,v]) => k+'='+JSON.stringify(v)).join(',');

// A distinct sample at the right edge matters. An instant-vector timestamp
// alone does not prove that the exporter is still being scraped.
export function expression(labels: Labels, kind: string, sameScrape = false) {
  const windows = labels.job === 'windows';
  const sel = labelSet(labels);
  const up = 'up{'+sel+'}';
  const fresh = (s: string) => '(time() - timestamp('+s+') < 45)'+
    (sameScrape && s !== up ? ' and (timestamp('+s+') == on ('+group+') group_left timestamp('+up+'))' : '');
  if (kind === 'up') return up+' and '+fresh(up);
  if (kind === 'pg_up') {
    // The exporter can answer while PostgreSQL is unreachable. Require a
    // connectivity sample from that exact successful scrape, never an old one.
    const pg = 'pg_up{'+sel+'}';
    return pg+' and on ('+group+') ('+up+' == 1 and '+fresh(up)+')'+
      ' and (timestamp('+pg+') == on ('+group+') group_left timestamp('+up+'))';
  }
  let value: string;
  if (kind === 'cpu' || kind.startsWith('traffic-')) {
    const incoming = kind === 'traffic-in';
    const counter = kind === 'cpu'
      ? (windows ? 'windows_cpu_time_seconds_total' : 'node_cpu_seconds_total')+'{'+sel+',mode="idle"'+(windows?',core!="_Total"':'')+'}'
      : windows ? 'windows_net_bytes_'+(incoming?'received':'sent')+'_total{'+sel+'}'
        : 'node_network_'+(incoming?'receive':'transmit')+'_bytes_total{'+sel+',device!="lo"}';
    const rate = '(rate('+counter+'[5m]) and '+fresh(counter)+' and (count_over_time('+counter+'[5m]) >= 9)'+
      ' and (time() - timestamp('+counter+' offset 4m30s) < 315))';
    value = kind === 'cpu' ? 'clamp(100 * (1 - avg by ('+group+') '+rate+'),0,100)'
      : 'max by ('+group+') '+rate+' * 8 / 1000000';
  } else {
    const memory = kind === 'memory';
    const filter = '{'+sel+(memory?'':windows?',volume="C:"':',mountpoint="'+(kind==='disk-data'?'/data':'/')+
      '",fstype!~"tmpfs|squashfs|overlay|ramfs"')+'}';
    const [free,total] = memory
      ? windows ? ['windows_memory_available_bytes','windows_memory_physical_total_bytes']
        : ['node_memory_MemAvailable_bytes','node_memory_MemTotal_bytes']
      : windows ? ['windows_logical_disk_free_bytes','windows_logical_disk_size_bytes']
        : ['node_filesystem_avail_bytes','node_filesystem_size_bytes'];
    const a = free+filter, b = total+filter;
    value = '(100 * (1 - '+a+' / '+b+') and '+fresh(a)+' and '+fresh(b)+')';
  }
  return '('+value+') and on ('+group+') ('+up+' == 1 and '+fresh(up)+')';
}

function matrix(payload: unknown) {
  const res = payload as {status: string; warnings?: unknown[]; data?: {resultType: string; result: {
    metric: Record<string,string>; values: unknown[] }[]}};
  return res?.status === 'success' && !res.warnings?.length && res.data?.resultType === 'matrix' &&
    Array.isArray(res.data.result) ? res.data.result : undefined;
}

export function samples(payload: unknown, labels: Labels, end: number): number[] {
  const rows = matrix(payload);
  if (rows?.length !== 1) return [];
  const row = rows[0];
  if (!row || !Object.entries(labels).every(([k,v]) => row.metric?.[k] === v) ||
      !Array.isArray(row.values) || row.values.length > 11) return [];
  const values: number[] = [];
  for (const [i,pair] of row.values.entries()) {
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] !== end - 30*(row.values.length-i-1) ||
        typeof pair[1] !== 'string' || !pair[1].trim() || !Number.isFinite(Number(pair[1]))) return [];
    values.push(Number(pair[1]));
  }
  return values;
}

async function read(url: string, signal: AbortSignal, text = false) {
  const timeout = AbortSignal.timeout(3000);
  try {
    const response = await fetch(url,{redirect:'error', credentials:'omit',signal:AbortSignal.any([signal,timeout])});
    if (response.status !== 200) {
      await response.body?.cancel();
      return { error:'INVALID', status:response.status } as const;
    }
    return { data: text ? await response.text() : await response.json() };
  } catch (e) {
    signal.throwIfAborted();
    const code = (e as {cause?:{code?:string}}).cause?.code;
    return { error: timeout.aborted ? 'TIMEOUT' : code === 'ECONNREFUSED' ? 'CONNECTION_FAILED' : 'INVALID' } as const;
  }
}

async function health(sourceId: Source, signal: AbortSignal): Promise<SourceResult> {
  const grafana = sourceId === 'grafana-health';
  const reply = await read(grafana ? 'http://127.0.0.1:3000/api/health' : prometheus+'/-/ready',signal,!grafana);
  const result = (status: 'CRITICAL' | 'CLEAR'): SourceResult => ({
    sourceId, outcome:'COMPLETE', checks:[{key:grafana ? 'grafana-health' : 'prometheus-ready',status}],
  });
  // An explicit negative health response proves that the check completed.
  if (reply.status === 503) return result('CRITICAL');
  if ('error' in reply) return {sourceId,outcome:reply.error};
  if (grafana) {
    const database = (reply.data as {database?: unknown})?.database;
    if (database === 'failing') return result('CRITICAL');
    if (database === 'ok') return result('CLEAR');
  } else if (typeof reply.data === 'string' && /^Prometheus Server is Ready\.?\s*$/.test(reply.data)) {
    return result('CLEAR');
  }
  return {sourceId,outcome:'INVALID'};
}

export function resourceCollector(gateway: string | undefined, mbps: number): Binding['execute'] {
  const targets = selectors(gateway);
  return async (request, stop) => {
    const {sourceId} = request;
    const cancel = new AbortController();
    const abort = () => cancel.abort();
    stop.addEventListener('abort',abort,{once:true});
    try {
      if (stop.aborted || Date.now() >= request.deadlineAt) throw new Error('Collection expired.');
      const signal = AbortSignal.any([cancel.signal,AbortSignal.timeout(Math.max(1,request.deadlineAt-Date.now()))]);
      if (sourceId !== 'prometheus') return await health(sourceId,signal);
      const end = Math.floor(request.evaluatedAt / 1000);
      const probe = await read(prometheus+'/api/v1/query?query=up',signal);
      if ('error' in probe) return {sourceId,outcome:probe.error};
      const vector = probe.data as {status?:string; data?: {resultType?:string;result?:unknown}};
      if (vector?.status !== 'success' || vector.data?.resultType !== 'vector' ||
          !Array.isArray(vector.data.result)) return {sourceId,outcome:'INVALID'};
      const checks: CheckResult[] = [];
      const readings: Record<string,number> = { trafficLimit:mbps };
      let receivedMatrix = false;
      const failures = new Set<'TIMEOUT' | 'CONNECTION_FAILED' | 'INVALID'>();
      const jobs = [...catalogue.filter(d => d.source === sourceId).map(d => ({
        key:d.key, exporter:d.key === 'pg-connectivity' ? 'pg-exporter' : d.key,
        metric:d.key === 'pg-connectivity' ? 'pg_up' : 'up',
      })), ...resourceChecks];
      async function run() {
        while (jobs.length) {
          const {key,exporter,metric} = jobs.shift()!;
          const labels = targets[exporter];
          if (!labels) { checks.push({key,status:'UNKNOWN'}); continue; }
          const start = end - (metric === 'up' || metric === 'pg_up' ? 60 : metric.startsWith('traffic-') ? 0 : 300);
          const query = new URLSearchParams({query:expression(labels,metric), start:String(start),end:String(end),step:'30'});
          const result = await read(prometheus+'/api/v1/query_range?'+query,signal);
          if ('error' in result) failures.add(result.error);
          else if (matrix(result.data)) receivedMatrix = true;
          else failures.add('INVALID');
          const values = 'error' in result ? [] : samples(result.data,labels,end);
          const status = classifySeries(values,metric === 'pg_up' ? 'up' : metric,mbps);
          if (status !== 'UNKNOWN') readings[key] = values.at(-1)!;
          checks.push({key,status});
        }
      }
      await Promise.all(Array.from({length:4},run));
      signal.throwIfAborted();
      // A successful probe alone cannot establish recovery when every range
      // request fails. Valid empty matrices still count as a response.
      if (!receivedMatrix) {
        const outcome = failures.size === 1 ? failures.values().next().value : undefined;
        return {sourceId,outcome:outcome ?? 'INVALID'};
      }
      return {sourceId,outcome:'COMPLETE',checks,readings};
    } finally {
      stop.removeEventListener('abort',abort);
    }
  };
}
