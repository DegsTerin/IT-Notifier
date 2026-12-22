import { useEffect, useMemo, useState } from 'react';
import { monitoringClient, type View } from './monitoring-client';

export function useMonitoring() {
  const [view, setView] = useState<View>({ phase: 'signed-out', message: '' });
  const client = useMemo(() => monitoringClient(setView, () => !document.hidden), []);
  useEffect(() => {
    document.addEventListener('visibilitychange', client.refresh);
    window.addEventListener('pageshow', client.refresh);
    window.addEventListener('online', client.refresh);
    return () => {
      document.removeEventListener('visibilitychange', client.refresh);
      window.removeEventListener('pageshow', client.refresh);
      window.removeEventListener('online', client.refresh);
      client.dispose();
    };
  }, [client]);
  return { ...view, ...client };
}
