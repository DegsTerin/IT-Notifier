// Loaded by the existing Workbox service worker. Never render arbitrary payload text.
(() => {
  const titles = {
    'incident.warning': 'Warning incident',
    'incident.critical': 'Critical incident',
    'incident.escalated': 'Incident escalated · Critical',
    'incident.resolved': 'Incident resolved',
    'source.unavailable': 'Monitoring source unavailable',
    'source.recovered': 'Monitoring source recovered',
    test: 'IT-Notifier test notification',
  };
  const severity = {
    'incident.warning': 'WARNING', 'incident.critical': 'CRITICAL', 'incident.escalated': 'CRITICAL',
  };
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  const scope = self.registration.scope;
  const windows = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .filter(client => client.url.startsWith(scope));
  const sounded = new Set();
  async function signalWindow(id, type) {
    if (!id || sounded.has(id)) return;
    sounded.add(id);
    if (sounded.size > 128) sounded.delete(sounded.values().next().value);
    const visible = (await windows()).filter(c => c.visibilityState === 'visible');
    const target = visible.find(c => c.focused) ?? visible[0];
    target?.postMessage({ kind: 'it-notifier-push', id, type });
    return target;
  }

  async function displayNotification(title, id) {
    await self.registration.showNotification(title, {
      icon: new URL('pwa-192x192.png', scope).href,
      tag: 'it-notifier-' + id, data: { id },
    });
  }
  self.addEventListener('push', event => {
    let message;
    try { message = event.data?.json(); } catch { /* A malformed push must still be visible. */ }
    const valid = message?.version === 1 && typeof message.id === 'string' && uuid.test(message.id) &&
      typeof message.type === 'string' && Object.hasOwn(titles, message.type) &&
      message.severity === (severity[message.type] ?? null) && Object.keys(message).length === 4;
    const id = valid ? message.id : '';
    const title = valid ? titles[message.type] : 'IT-Notifier';
    // Start display immediately. A slow icon fetch or a rejected OS notification
    // must not prevent the visible client from receiving the real Push event.
    const display = displayNotification(title, id);
    const foreground = signalWindow(id, message?.type);
    event.waitUntil((async () => {
      const [shown, notified] = await Promise.allSettled([display, foreground]);
      if (shown.status === 'rejected') {
        if (notified.status === 'fulfilled') {
          notified.value?.postMessage({ kind: 'it-notifier-display-failed', id });
        }
        throw new Error('Notification display failed.');
      }
    })());
  });
  self.addEventListener('notificationclick', event => {
    event.notification.close();
    const id = event.notification.data?.id;
    const fragment = event.notification.data?.resource === true ? '#alerts' : typeof id === 'string' && uuid.test(id) ? '#notification/' + id : '#notifications';
    event.waitUntil((async () => {
      for (const client of await windows().catch(() => [])) {
        try {
          await client.focus();
          client.postMessage({ kind: 'it-notifier-open', fragment });
          return;
        } catch { /* The window may have closed since matchAll. */ }
      }
      await self.clients.openWindow(new URL(fragment, scope).href);
    })());
  });
})();
