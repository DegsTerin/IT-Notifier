import { useCallback, useEffect, useMemo, useState } from 'react';
import { monitoringClient } from './monitoring-client';
import type { MonitoringSnapshot } from '../types/monitoring.ts';

export function useMonitoring(enabled = true) {
  const [snapshot, setSnapshot] = useState<MonitoringSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const client = useMemo(() => monitoringClient(), []);

  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      const value = await client.load();
      setSnapshot(value);
      setError(null);
    } catch {
      setSnapshot(null);
      setError('Snapshot unavailable.');
    }
  }, [client,enabled]);

  useEffect(() => {
    if (!enabled) return;
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [load,enabled]);

  return { snapshot, load, error };
}
