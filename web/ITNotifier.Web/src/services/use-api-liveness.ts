import { useEffect, useState } from 'react';

const base = import.meta.env.VITE_API_BASE_URL?.trim() ?? '';
const origin = 'https://it-notifier-api.degsterin.workers.dev';
const endpoint = base === origin || base === origin + '/'
  ? new URL('/health/live', base).href
  : null;

type Check = {
  state: 'Unconfigured' | 'Checking' | 'Online' | 'Unavailable';
  checkedAt?: Date;
};

export function useApiLiveness() {
  const [check, setCheck] = useState<Check>({ state: endpoint ? 'Checking' : 'Unconfigured' });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!endpoint) return;
    const url = endpoint;
    let timer: number | undefined;
    let request: AbortController | undefined;

    function cancel() {
      window.clearTimeout(timer);
      request?.abort();
      request = undefined;
    }

    async function poll() {
      cancel();
      if (document.hidden) return;
      const current = new AbortController();
      request = current;
      const timeout = window.setTimeout(() => current.abort(), 5000);
      let online = false;
      try {
        const response = await fetch(url, {
          cache: 'no-store', credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer', signal: current.signal,
        });
        online = response.status === 200 &&
          response.headers.get('content-type')?.split(';')[0] === 'application/json' &&
          (await response.json())?.status === 'live';
      } catch {
        // Network errors, timeouts and invalid responses cannot establish liveness.
      } finally {
        window.clearTimeout(timeout);
      }
      if (request !== current) return;
      setCheck({ state: online ? 'Online' : 'Unavailable', checkedAt: new Date() });
      timer = window.setTimeout(poll, 15000);
    }

    function restart() {
      setCheck({ state: 'Checking' });
      void poll();
    }

    restart();
    document.addEventListener('visibilitychange', restart);
    return () => {
      document.removeEventListener('visibilitychange', restart);
      cancel();
    };
  }, [revision]);

  return { ...check, refresh: () => setRevision(value => value + 1) };
}
