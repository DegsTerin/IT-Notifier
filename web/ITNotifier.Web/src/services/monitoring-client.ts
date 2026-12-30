import { projectSnapshot, readJson } from '../../../../ops/cloudflare/worker/snapshot.js';
import type { MonitoringSnapshot } from '../types/monitoring';

export const workerOrigin = 'https://it-notifier-api.degsterin.workers.dev';
export const customWorkerOrigin = 'https://it-notifier-api.degsterin.com';

export const isStatusPreview = () => location.origin === 'http://127.0.0.1:4175';

export function livenessEndpoint(base: string) {
  if (isStatusPreview()) return '/health/live';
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

export const snapshotPath = isStatusPreview() ? '/api/v1/monitoring/snapshot' : snapshotEndpoint(import.meta.env.VITE_API_BASE_URL?.trim() ?? '');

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
      return projectSnapshot(await readJson(response, 16_384));
    } catch {
      return null;
    }
  }
  return { load };
}
