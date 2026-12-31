import { projectSnapshot, readJson } from '../../../../ops/cloudflare/worker/snapshot.js';
import { lokiService } from '../config/monitored-environments';
import type { MonitoringSnapshot } from '../types/monitoring';

export const workerOrigin = 'https://it-notifier-api.degsterin.workers.dev';
export const customWorkerOrigin = 'https://it-notifier-api.degsterin.com';

export const isStatusPreview = () => location.origin === 'http://127.0.0.1:4175';
export const isLokiPreview = () => location.origin === 'http://127.0.0.1:4176';
const localReads = () => isStatusPreview() || isLokiPreview();

export function livenessEndpoint(base: string) {
  if (localReads()) return '/health/live';
  const origin = [workerOrigin, customWorkerOrigin].find(url => base === url || base === url + '/');
  return origin ? origin + '/health/live' : null;
}

function snapshotEndpoint(base: string) {
  try {
    const url = new URL(base || workerOrigin);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return new URL('/api/v1/monitoring/snapshot', url).href;
  } catch {
    return null;
  }
}

export const snapshotPath = localReads() ? '/api/v1/monitoring/snapshot' : snapshotEndpoint(import.meta.env.VITE_API_BASE_URL?.trim() ?? '');

// Extend the view only after validating the unchanged, closed V2 projection.
function addLoki(snapshot: MonitoringSnapshot, evidence: unknown) {
  const wsl = snapshot.environments.find(env => env.id === 'ubuntu-wsl2')!;
  const row = evidence as Record<string, unknown> | null;
  const at = Date.parse(snapshot.checkedAt ?? '');
  const observed = typeof row?.observedAt === 'string' ? Date.parse(row.observedAt) : NaN;
  const now = Date.now();
  const current = row?.checkedAt === snapshot.checkedAt && observed >= at && observed <= now &&
    row?.observedAt === new Date(observed).toISOString() &&
    now - at < 45000 && Date.parse(snapshot.generatedAt) - at < 45000;
  const status = current && (row?.status === 'UP' || row?.status === 'DOWN') ? row.status : 'UNKNOWN';
  const known = status !== 'UNKNOWN';
  wsl.services.push({
    id: lokiService.id, name: lokiService.name, targetType: 'api', sourceId: 'loki-ready',
    coverage: 'DIRECT', status, isAvailable: known, checkedAt: snapshot.checkedAt,
    observedAt: known ? new Date(observed).toISOString() : null,
    lastKnownStatus: known ? status : null, freshness: known ? 'CURRENT' : 'MISSING',
    errorCode: status === 'UP' ? null : status === 'DOWN' ? 'HEALTH_FAILED' : 'SIGNAL_UNVERIFIED',
  });
  wsl.targetCount++;
  wsl.directCount++;
  if (status === 'UP') wsl.healthyTargetCount++;
}

export function monitoringClient(request: typeof fetch = fetch) {
  async function load(signal?: AbortSignal): Promise<MonitoringSnapshot | null> {
    if (!snapshotPath) return null;
    try {
      const response = await request(snapshotPath, {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal,
      });
      if (response.status !== 200) return null;
      const body = await readJson(response, 16_384);
      const snapshot = projectSnapshot(body);
      if (isLokiPreview() && snapshotPath.startsWith('/')) addLoki(snapshot, (body as { loki?: unknown }).loki);
      return snapshot;
    } catch {
      return null;
    }
  }
  return { load };
}
