import type { MonitoringSnapshot } from '../types/monitoring.ts';

export const workerOrigin = 'https://it-notifier-api.degsterin.workers.dev';

const base = import.meta.env.VITE_API_BASE_URL?.trim() ?? '';
export const snapshotPath = base
  ? new URL('/api/v1/monitoring/snapshot', base).href
  : new URL('/api/v1/monitoring/snapshot', workerOrigin).href;

export function monitoringClient(request?: typeof fetch) {
  const http = request ?? fetch;
  async function load(): Promise<MonitoringSnapshot | null> {
    try {
      const res = await http(snapshotPath, {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
      return data as MonitoringSnapshot;
    } catch {
      return null;
    }
  }
  return { load };
}
