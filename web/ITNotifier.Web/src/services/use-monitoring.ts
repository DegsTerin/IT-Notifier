import { useCallback, useEffect, useMemo, useState } from 'react';
import { monitoringClient } from './monitoring-client';
import type { MonitoringSnapshot } from '../types/monitoring.ts';

export function useMonitoring() {
  const [snapshot, setSnapshot] = useState<MonitoringSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const client = useMemo(() => monitoringClient(), []);

  const load = useCallback(async () => {
    try {
      const value = await client.load();
      setSnapshot(value);
      setError(null);
    } catch {
      setSnapshot(null);
      setError('Snapshot unavailable.');
    }
  }, [client]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [load]);

  return { snapshot, load, error };
}
