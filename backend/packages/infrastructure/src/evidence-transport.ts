import { randomUUID } from 'node:crypto';
import {
  n03Check, n03Policy, validEvidenceRequest,
  type CollectionEvidence, type EvidenceProvenance, type Measurement,
} from '@it-notifier/application';
import { selectors } from './prometheus.js';
import { expression } from './resource-collector.js';

type Labels = ReturnType<typeof selectors>[string];
type Operation = { kind: 'probe' } | { kind: 'range' | 'health'; key: string };
type Observation = { outcome: 'VALID' | 'NEGATIVE' | 'INVALID' | 'EMPTY' | 'INCONCLUSIVE'; samples?: Measurement[] };
const invalid = { outcome: 'INVALID' } as const;
const base = 'http://127.0.0.1:9090';
const maxBytes = 256 * 1024;
const step = n03Policy.intervalMs;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function body(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader || Number(response.headers.get('content-length')) > maxBytes) throw Error();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      size += chunk.value.byteLength;
      if (size > maxBytes) throw Error();
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

// The timestamps on a query_range matrix are evaluation times. Return the
// original scrape times in a second series in the same Prometheus response.
export function evidenceQuery(labels: Labels, metric: string) {
  const up = 'up{job='+JSON.stringify(labels.job)+',instance='+JSON.stringify(labels.instance)+
    ',monitor_host='+JSON.stringify(labels.monitor_host)+'}';
  return '('+expression(labels, metric, true)+') or '+
    'label_replace(timestamp('+up+'), "it_sample", "observed", "", "")';
}

function points(values: unknown, end: number) {
  if (!Array.isArray(values) || !values.length || values.length > 12) return;
  const map = new Map<number, number>();
  let previous = -1;
  for (const pair of values) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'number' ||
        typeof pair[1] !== 'string' || !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(pair[1])) return;
    const at = Math.round(pair[0] * 1000);
    const value = Number(pair[1]);
    if (!Number.isSafeInteger(at) || at <= previous || at > end || at < end - 11*step ||
        (end-at)%step !== 0 || !Number.isFinite(value)) return;
    previous = at;
    map.set(at, value);
  }
  return map;
}

function matrix(rows: unknown[], labels: Labels, metric: string, end: number): Observation {
  if (!rows.length) return { outcome: 'EMPTY' };
  let timestamps, readings;
  for (const row of rows) {
    if (!record(row) || !record(row.metric)) return invalid;
    const series = row.metric;
    if (!Object.entries(labels).every(([k,v]) => series[k] === v)) return invalid;
    const data = points(row.values, end);
    if (!data) return invalid;
    if (series.it_sample === 'observed') {
      if (timestamps) return { outcome: 'INCONCLUSIVE' };
      timestamps = data;
    } else if (!Object.hasOwn(series,'it_sample')) {
      if (readings) return { outcome: 'INCONCLUSIVE' };
      readings = data;
    } else return invalid;
  }
  if (!timestamps || !readings?.has(end)) return { outcome: 'INCONCLUSIVE' };
  const samples: Measurement[] = [];
  for (const [checkedAt, value] of readings) {
    const observedAt = Math.round((timestamps.get(checkedAt) ?? NaN) * 1000);
    if (!Number.isSafeInteger(observedAt) || observedAt <= 0 || observedAt > checkedAt ||
        value < 0 || value > 100 || (['up','pg_up'].includes(metric) && value !== 0 && value !== 1)) return invalid;
    const point = { checkedAt, observedAt, value, validUntil: observedAt + n03Policy.freshnessMs };
    if (metric === 'cpu') samples.push({ ...point, kind: 'derived', calculationFrom: checkedAt-300_000, calculationUntil: checkedAt });
    else if (metric === 'pg_up') samples.push({ ...point, kind: 'observed', exporter: { up: true, observedAt } });
    else samples.push({ ...point, kind: 'observed' });
  }
  return { outcome: samples.at(-1)!.validUntil > end ? 'VALID' : 'INCONCLUSIVE', samples };
}

function plan(r: EvidenceProvenance, op: Operation, targets: ReturnType<typeof selectors>) {
  if (op.kind === 'probe') {
    if (r.sourceId !== 'prometheus') throw Error('Wrong probe source.');
    return { url: base+'/api/v1/query?query=up', parse: (rows: unknown[]): Observation =>
      rows.every(row => record(row) && record(row.metric) && Array.isArray(row.value) &&
        row.value.length === 2 && Number.isFinite(row.value[0]) && ['0','1'].includes(row.value[1]))
        ? { outcome: 'VALID' } : invalid };
  }
  const def = n03Check(op.key);
  if (def.source !== r.sourceId || def.coverage !== 'DIRECT' ||
      op.kind !== (def.method === 'http_health' ? 'health' : 'range')) throw Error('Invalid source operation.');
  if (op.kind === 'health') return {
    url: r.sourceId === 'grafana-health' ? 'http://127.0.0.1:3000/api/health' : base+'/-/ready',
  };
  const [key,metric] = 'metric' in def ? [def.exporter,def.metric] :
    def.key === 'pg-connectivity' ? ['pg-exporter','pg_up'] : [def.key,'up'];
  const labels = targets[key];
  if (!labels) throw Error('Missing private selector.');
  const end = r.evaluatedAt;
  const query = new URLSearchParams({ query: evidenceQuery(labels, metric), start: String((end-11*step)/1000),
    end: String(end/1000), step: String(step/1000) });
  return { url: base+'/api/v1/query_range?'+query, parse: (rows: unknown[]) => matrix(rows,labels,metric,end) };
}

async function interpret(response: Response, operation: Operation, target: ReturnType<typeof plan>): Promise<Observation> {
  if (response.redirected) return invalid;
  if (response.status !== 200) return operation.kind === 'health' && response.status === 503
    ? { outcome: 'NEGATIVE' } : invalid;
  const text = await body(response);
  if (target.url === base+'/-/ready') return /^Prometheus Server is Ready\.?\s*$/.test(text) ? { outcome: 'VALID' } : invalid;
  if (response.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') return invalid;
  const data: unknown = JSON.parse(text);
  if (!record(data)) return invalid;
  if (operation.kind === 'health') return data.database === 'ok' ? { outcome: 'VALID' }
    : data.database === 'failing' ? { outcome: 'NEGATIVE' } : invalid;
  if (!target.parse || data.status !== 'success' || (data.warnings !== undefined &&
      (!Array.isArray(data.warnings) || data.warnings.length)) || !record(data.data) ||
      data.data.resultType !== (operation.kind === 'probe' ? 'vector' : 'matrix') || !Array.isArray(data.data.result)) return invalid;
  return target.parse(data.data.result);
}

// Internal N03-B adapter. Callers can select only a catalogue operation.
// No URL, PromQL, response, authority, timestamp override or HTTP client is accepted.
export function evidenceTransport(gateway?: string) {
  const targets = selectors(gateway);
  return async (input: EvidenceProvenance, operation: Operation, stop: AbortSignal) => {
    // A wider caller object must never supply response fields or private metadata.
    const {scopeId,evaluationId,evaluationSequence,attemptId,ownerId,authorizationGeneration,leaseGeneration,
      inventoryVersion,policyVersion,evaluatedAt,deadlineAt,requestId,sourceId} = input;
    const request = Object.freeze({scopeId,evaluationId,evaluationSequence,attemptId,ownerId,authorizationGeneration,
      leaseGeneration,inventoryVersion,policyVersion,evaluatedAt,deadlineAt,requestId,sourceId});
    if (!validEvidenceRequest(request) || request.policyVersion !== n03Policy.version) throw Error('Invalid collection request.');
    const op: Operation = operation.kind === 'probe' ? { kind: 'probe' } : { kind: operation.kind, key: operation.key };
    const target = plan(request, op, targets);
    const requestedAt = Date.now();
    if (requestedAt < request.evaluatedAt || requestedAt >= request.deadlineAt || stop.aborted) throw Error('Collection unavailable.');
    const common = { ...request, ...op, operationId: randomUUID(), requestedAt };
    const timeout = AbortSignal.timeout(Math.min(3000,request.deadlineAt-requestedAt));
    const signal = AbortSignal.any([stop, timeout]);
    let response: Response | undefined;
    let observed: Observation = invalid;
    let refused = false;
    try {
      response = await fetch(target.url, { method: 'GET', credentials: 'omit', redirect: 'error', signal });
      observed = await interpret(response,op,target);
    } catch (error) {
      refused = !response && (error as { cause?: { code?: string } })?.cause?.code === 'ECONNREFUSED';
    } finally {
      void response?.body?.cancel().catch(() => {});
    }
    const end = Date.now();
    const failure = stop.aborted || end >= request.deadlineAt ? 'CANCELLED' :
      timeout.aborted ? 'TIMEOUT' : refused ? 'CONNECTION_FAILED' : undefined;
    if (!response && !failure) throw Error('No verified source response.');
    const evidence: CollectionEvidence = failure ? { ...common, outcome: failure, endedAt: end } :
      { ...common, outcome: observed.outcome, receivedAt: end, responseId: randomUUID() };
    const samples = failure ? [] : observed.samples ?? [];
    for (const point of samples) {
      if (point.exporter) Object.freeze(point.exporter);
      Object.freeze(point);
    }
    return Object.freeze({ evidence: Object.freeze(evidence), samples: Object.freeze(samples) });
  };
}
