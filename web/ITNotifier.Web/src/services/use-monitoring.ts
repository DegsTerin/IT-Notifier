import { useEffect, useState } from 'react';
import { monitoringClient } from './monitoring-client';
import type { MonitoringSnapshot } from '../types/monitoring';

export function useMonitoring(enabled = true) {
  const [snapshot, setSnapshot] = useState<MonitoringSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const client = monitoringClient();
    let timer: number | undefined;
    let request: AbortController | undefined;

    function cancel() {
      window.clearTimeout(timer);
      request?.abort();
      request = undefined;
    }

    async function poll() {
      cancel();
      if (document.hidden) {
        setSnapshot(null);
        setError(null);
        return;
      }

      const current = new AbortController();
      request = current;
      const timeout = window.setTimeout(() => current.abort(), 5000);
      const value = await client.load(current.signal);
      window.clearTimeout(timeout);
      // Manual refresh, visibility changes and unmount supersede this result.
      if (request !== current) return;
      setSnapshot(value);
      setError(value ? null : 'Snapshot unavailable.');
      timer = window.setTimeout(poll, 15_000);
    }

    void poll();
    document.addEventListener('visibilitychange', poll);
    return () => {
      document.removeEventListener('visibilitychange', poll);
      cancel();
    };
  }, [revision, enabled]);

  return { snapshot, load: () => setRevision(value => value + 1), error };
}
