import { useEffect, useSyncExternalStore } from 'react';

const darkScheme = '(prefers-color-scheme: dark)';

function subscribe(onChange: () => void) {
  const media = window.matchMedia?.(darkScheme);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

function systemDark() {
  return window.matchMedia?.(darkScheme).matches ?? false;
}

// Service workers cannot read the page's localStorage or evaluate its media queries.
// Share only the resolved colour scheme, scoped to this installation.
async function rememberScheme(scheme: string) {
  const base = new URL(import.meta.env.BASE_URL, location.href);
  const cache = await caches.open('it-notifier-appearance');
  await cache.put(new URL('notifications/theme', base).href, new Response(scheme));
}

export function useNotificationTheme(theme: 'system' | 'dark' | 'light') {
  const dark = useSyncExternalStore(subscribe, systemDark);
  const scheme = theme === 'system' ? (dark ? 'dark' : 'light') : theme;
  useEffect(() => {
    void rememberScheme(scheme).catch(() => { /* Foreground icons still follow the page. */ });
  }, [scheme]);
  return scheme;
}
