// Loaded by the existing Workbox service worker. Never render arbitrary payload text.
(() => {
  const events = new Set([
    'incident.warning', 'incident.critical', 'incident.escalated', 'incident.resolved',
    'source.unavailable', 'source.recovered', 'test',
  ]);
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

  async function displayNotification(test, id) {
    const icon = new URL('pwa-192x192.png', scope).href;
    await self.registration.showNotification(test ? 'IT-Notifier test notification' : 'IT-Notifier', {
      icon, badge: icon,
      ...(!test && { body: 'A monitoring update is available. Open IT-Notifier for details.' }),
      tag: 'it-notifier-' + id, data: { id },
    });
  }
  self.addEventListener('push', event => {
    let message;
    try { message = event.data?.json(); } catch { /* A malformed push must still be visible. */ }
    const valid = message?.version === 1 && Object.keys(message).length === 4 &&
      typeof message.id === 'string' && uuid.test(message.id) &&
      typeof message.type === 'string' && events.has(message.type) &&
      message.severity === (severity[message.type] ?? null);
    const id = valid ? message.id : '';
    // Start display immediately. A slow icon fetch or a rejected OS notification
    // must not prevent the visible client from receiving the real Push event.
    const display = displayNotification(valid && message.type === 'test', id);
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
    const fragment = event.notification.data?.statusChange === true ? '#history' :
      event.notification.data?.resource === true ? '#alerts' : typeof id === 'string' && uuid.test(id) ? '#notification/' + id : '#notifications';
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
