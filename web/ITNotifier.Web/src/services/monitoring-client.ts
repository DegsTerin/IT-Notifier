import { projectSnapshot } from '../../../../ops/cloudflare/worker/snapshot.js';
import type { MonitoringSnapshot } from '../types/monitoring.ts';

export const workerOrigin = 'https://it-notifier-api.degsterin.workers.dev';
export const verificationUri = 'https://github.com/login/device';
const snapshotPath = '/api/v1/monitoring/snapshot';
const auth = '/api/v1/auth/';
const messages = {
  SOURCE_TIMEOUT: 'Source timed out',
  SOURCE_UNAVAILABLE: 'Source unavailable',
  DEPENDENCY_FAILED: 'Exporter unavailable or unconfirmed',
  SIGNAL_UNVERIFIED: 'No verified database signal',
  COLLECTOR_FAILED: 'SQL Server collector failed',
  METRIC_MISSING: 'Metric missing',
  QUERY_FAILED: 'Metric query failed',
  HEALTH_FAILED: 'Health check failed',
  CONNECTION_FAILED: 'Exporter could not connect',
  SOURCE_INVALID: 'Invalid source response',
  TARGET_MISSING: 'Target missing',
  TARGET_AMBIGUOUS: 'Multiple matching targets',
  SCRAPE_FAILED: 'Exporter scrape failed',
  SIGNAL_STALE: 'Data out of date',
  SIGNAL_INVALID: 'Invalid observation',
  WORKER_STALE: 'Worker update overdue',
};
function invalid(): never { throw new Error('Invalid response'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
export function parseSnapshot(value: unknown): MonitoringSnapshot {
  const snapshot = projectSnapshot(value);
  for (const env of snapshot.environments) {
    for (const row of env.services) {
      row.detail = row.errorCode ? messages[row.errorCode as keyof typeof messages] : null;
    }
  }
  return snapshot;
}

export function ageSnapshot(input: MonitoringSnapshot, elapsed: number): MonitoringSnapshot {
  const now = Date.parse(input.generatedAt) + Math.max(0, elapsed);
  const alive = input.checkedAt && now - Date.parse(input.checkedAt) < 45_000;
  const sources = alive ? input.sources : input.sources.map(s => ({
    ...s, availability: 'UNKNOWN' as const, errorCode: 'WORKER_STALE',
  }));
  const environments = input.environments.map(env => {
    const services = env.services.map(row => {
      const lifetime = row.targetType === 'api' ? 45_000 : 75_000;
      if (alive && (!row.observedAt || now - Date.parse(row.observedAt) < lifetime)) return row;
      const errorCode = alive ? 'SIGNAL_STALE' : 'WORKER_STALE';
      return { ...row, status: 'UNKNOWN' as const, isAvailable: false, errorCode,
        freshness: row.observedAt ? 'STALE' as const : 'MISSING' as const, detail: messages[errorCode] };
    });
    return { ...env, services, healthyTargetCount: services.filter(s => s.status === 'UP').length };
  });
  return { ...input, sources, environments };
}

export type View = {
  phase: 'signed-out' | 'starting' | 'authorising' | 'active';
  message: string;
  code?: string;
  snapshot?: MonitoringSnapshot;
};

function opaque(key: unknown): string {
  return typeof key === 'string' && /^[\w-]{43}$/.test(key) ? key : invalid();
}
function interval(seconds: unknown): number {
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 900) invalid();
  return seconds * 1000;
}

export function monitoringClient(
  render: (state: View) => void, visible: () => boolean, request = fetch, now = Date.now,
) {
  let state: View = { phase: 'signed-out', message: '' };
  let key = '';
  let expires = 0;
  let nextPoll = 0;
  let current: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let ageNow: (() => void) | undefined;
  let ageing: ReturnType<typeof setInterval> | undefined;

  function show(value: View) { state = value; render(value); }
  function cancel() {
    clearTimeout(timer);
    current?.abort();
    current = undefined;
  }
  function clear(message = '') {
    cancel();
    clearTimeout(deadline);
    clearInterval(ageing);
    ageNow = undefined;
    expires = 0;
    key = '';
    show({ phase: 'signed-out', message });
  }
  const expire = () => clear('Session expired. Sign in again.');
  function setDeadline(value: unknown, max: number) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= now()) invalid();
    expires = Math.min(value, now() + max);
    clearTimeout(deadline);
    deadline = setTimeout(expire, expires - now());
  }
  function options(token: string, signal: AbortSignal, method: string): RequestInit {
    return { method, signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer', headers: token ? { Authorization: 'Bearer ' + token } : {} };
  }

  async function load(path: string) {
    cancel();
    if (expires && now() >= expires) return expire();
    const active = new AbortController();
    current = active;
    const started = now();
    const timeLimit = setTimeout(() => active.abort(), 5000);
    const snapshot = path === snapshotPath;
    try {
      const res = await request(workerOrigin + path, options(key, active.signal, snapshot ? 'GET' : 'POST'));
      if (active !== current) return;
      if (res.status === 401 || res.status === 403) return clear('Access denied or expired. Sign in again.');
      if (!res.ok || res.headers.get('content-type')?.split(';')[0] !== 'application/json') invalid();
      const data = record(await res.json());
      if (active !== current) return;
      active.signal.throwIfAborted();
      if (expires && now() >= expires) return expire();
      if (snapshot && res.status === 200) {
        const value = parseSnapshot(data);
        const received = started;
        const update = () => {
          if (now() >= expires) return expire();
          const aged = ageSnapshot(value, now() - received);
          if (aged !== value && aged.environments.some((env, i) => env.services.some((row, j) => {
            const previous = state.snapshot?.environments[i].services[j];
            return previous?.freshness !== row.freshness || previous?.errorCode !== row.errorCode;
          }))) {
            show({ ...state, snapshot: aged });
            if (aged.sources.every(s => s.availability === 'UNKNOWN')) clearInterval(ageing);
          }
        };
        clearInterval(ageing);
        show({ phase: 'active', message: '', snapshot: ageSnapshot(value, now() - received) });
        ageNow = update;
        ageing = setInterval(update, 1000);
      } else if (path === auth + 'device/start' && res.status === 200) {
        if (typeof data.userCode !== 'string' || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(data.userCode)
            || data.verificationUri !== verificationUri) invalid();
        key = opaque(data.transaction);
        nextPoll = now() + interval(data.interval);
        setDeadline(data.expiresAt, 900_000);
        show({ phase: 'authorising', message: '', code: data.userCode });
        scheduleDevice();
      } else if (path === auth + 'device/poll' && res.status === 202) {
        nextPoll = now() + interval(data.interval);
        scheduleDevice();
      } else if (path === auth + 'device/poll' && res.status === 200) {
        key = opaque(data.session);
        setDeadline(data.expiresAt, 1_800_000);
        show({ phase: 'active', message: 'Checking monitoring data...' });
        if (visible()) void load(snapshotPath);
      } else invalid();
    } catch {
      if (current !== active) return;
      if (!snapshot) return clear('Sign-in unavailable. Try again later.');
      show({ ...state, message: 'Snapshot unavailable. Showing last received data, if any.' });
    } finally {
      clearTimeout(timeLimit);
      if (current === active) {
        current = undefined;
        if (snapshot && visible() && state.phase === 'active') timer = setTimeout(refresh, Math.max(0, 15_000 - (now() - started)));
      }
    }
  }

  function scheduleDevice() {
    if (visible()) timer = setTimeout(() => void load(auth + 'device/poll'), Math.max(0, nextPoll - now()));
  }
  function refresh() {
    if (expires && now() >= expires) return expire();
    if (state.phase === 'authorising') {
      // Do not interrupt a token exchange when Safari opens GitHub in a second tab.
      clearTimeout(timer);
      if (!current) scheduleDevice();
    } else if (state.phase === 'active') {
      cancel();
      ageNow?.();
      if (visible()) void load(snapshotPath);
    }
  }
  return {
    start() { if (state.phase === 'signed-out') { show({ phase: 'starting', message: 'Requesting a code...' }); void load(auth + 'device/start'); } },
    refresh,
    logout() {
      const session = state.phase === 'active' ? key : '';
      clear();
      if (session) void request(workerOrigin + auth + 'logout',
        options(session, AbortSignal.timeout(5000), 'POST')).catch(() => {});
    },
    dispose() { clear(); },
  };
}
