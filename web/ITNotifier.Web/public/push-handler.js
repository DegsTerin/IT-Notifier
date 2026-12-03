/* Web Push event handlers for the generated Workbox service worker. */
self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'IT-Notifier', body: 'A new monitoring event was recorded.' };
  }

  const title = typeof payload.title === 'string' ? payload.title : 'IT-Notifier';
  const body = typeof payload.body === 'string' ? payload.body : 'A monitoring event was recorded.';
  const url = typeof payload.url === 'string' ? payload.url : self.registration.scope;
  const eventKey = typeof payload.eventKey === 'string' ? payload.eventKey : undefined;
  const options = {
    body,
    icon: new URL('favicon.svg', self.registration.scope).toString(),
    badge: new URL('favicon.svg', self.registration.scope).toString(),
    tag: eventKey ? `it-notifier-${eventKey}` : 'it-notifier-event',
    renotify: false,
    data: { url },
    timestamp: typeof payload.occurredAt === 'string'
      ? Date.parse(payload.occurredAt)
      : Date.now(),
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const requestedUrl = event.notification.data && event.notification.data.url;
  let target;

  try {
    target = new URL(
      typeof requestedUrl === 'string' ? requestedUrl : self.registration.scope,
      self.registration.scope,
    );
  } catch {
    target = new URL(self.registration.scope);
  }

  if (target.origin !== self.location.origin)
    target = new URL(self.registration.scope);

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    for (const client of windows) {
      if (client.url.startsWith(self.registration.scope)) {
        await client.navigate(target.href);
        return client.focus();
      }
    }
    return self.clients.openWindow(target.href);
  })());
});
