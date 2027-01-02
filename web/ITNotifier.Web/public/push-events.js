// Loaded by the existing Workbox service worker. Never render arbitrary payload text.
(() => {
  const notices = {
    'incident.warning': ['Warning','A monitored resource requires attention.'],
    'incident.critical': ['Critical alert','A monitored resource requires urgent attention.'],
    'incident.escalated': ['Critical alert','An incident has escalated.'],
    'incident.resolved': ['Recovery','A previously reported incident has been resolved.'],
    'source.unavailable': ['Monitoring warning','A monitoring source is unavailable.'],
    'source.recovered': ['Recovery','A monitoring source is available again.'],
  };
  const severity = {
    'incident.warning': 'WARNING', 'incident.critical': 'CRITICAL', 'incident.escalated': 'CRITICAL',
  };
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  const scope = self.registration.scope;
  const windows = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .filter(client => client.url.startsWith(scope));
  // Only the protected, same-origin installation can acknowledge deliveries.
  // A browser display request is not proof that the OS presented a banner.
  async function receipt(id, stage) {
    const {origin} = new URL(scope);
    if (typeof id !== 'string' || !uuid.test(id) || !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.home\.arpa$/.test(origin)) return;
    try {
      await self.fetch(origin+'/api/v1/private/notifications/receipt', {
        method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({id,stage}),
        signal:AbortSignal.timeout(3000),
      });
    } catch { /* Session expiry and offline clients must not block delivery. */ }
  }
  const displayed = new Map();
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

  // Map wire codes to assets and fixed labels. No payload text becomes a URL or copy.
  const subjects = new Map([
    ['mysql',['mysql','MySQL Community Server']], ['postgresql',['postgresql','PostgreSQL']],
    ['sqlserver',['sqlserver','Microsoft SQL Server 2025']], ['mongodb',['mongodb','MongoDB Community Server']],
    ['loki',['loki','Grafana Loki']],
    ['docker-host',['docker','Docker Desktop']],
    ['docker',['docker','Docker Engine Metrics']], ['grafana',['grafana','Grafana']], ['prometheus',['prometheus','Prometheus']],
    ['ubuntu',['ubuntu','Ubuntu']], ['windows',['windows','Windows']], ['wsl',['wsl','WSL 2']], ['hyperv',['hyperv','Hyper-V']],
    ['mysql-exporter',['mysql','MySQL Exporter']], ['postgresql-exporter',['postgresql','PostgreSQL Exporter']],
    ['mongodb-exporter',['mongodb','MongoDB Exporter']], ['windows-exporter',['windows','Windows Exporter']],
    ['node-exporter',['ubuntu','Ubuntu · Prometheus Node Exporter']], ['grafana-api',['grafana','Grafana Server']],
    ['prometheus-api',['prometheus','Prometheus Server']],
  ]);
  for (const platform of ['windows','wsl','hyperv','docker']) {
    for (const [code,label] of [['cpu','CPU usage'],['memory','Memory usage'],['disk','Disk usage'],
      ['traffic-in','Inbound traffic'],['traffic-out','Outbound traffic']]) {
      subjects.set(platform+'-'+code,[platform,label,true]);
    }
  }
  subjects.set('windows-gpu',['windows','Dedicated GPU usage',true]);
  subjects.set('windows-gpu-memory',['windows','Dedicated GPU memory',true]);
  subjects.set('windows-gpu-integrated',['windows','Integrated GPU usage',true]);
  subjects.set('windows-gpu-integrated-memory',['windows','Integrated GPU memory',true]);
  subjects.set('hyperv-disk-data',['hyperv','Data disk usage',true]);
  const badge = new URL('pwa-192x192.png', scope).href;
  async function darkIcons() {
    // Never let missing or slow local storage block a notification.
    if (!self.caches) return false;
    let timer;
    try {
      const saved = self.caches.match(new URL('notifications/theme', scope).href,
        { cacheName: 'it-notifier-appearance' }).then(response => response?.text());
      const timeout = new Promise(resolve => { timer = setTimeout(resolve, 150); });
      return await Promise.race([saved, timeout]) === 'dark';
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  async function displayNotification(type, id, subject) {
    const test = type === 'test';
    let [label,body] = notices[type] ?? ['', 'A monitoring update is available. Open IT-Notifier for details.'];
    let icon = badge;
    let title = test ? 'IT-Notifier test notification' : label ? 'IT-Notifier — '+label : 'IT-Notifier';
    if (subject) {
      const [brand,name,resource] = subject;
      icon = new URL('notifications/'+(await darkIcons() ? 'dark/' : '')+brand+'.png',scope).href;
      [label,body] = {
        'incident.warning': ['Warning',resource ? 'Usage is above the warning threshold.' : 'Service is degraded.'],
        'incident.critical': ['Critical',resource ? 'Usage is above the critical threshold.' : 'Service is unavailable.'],
        'incident.escalated': ['Critical','The incident has escalated to critical.'],
        'incident.resolved': ['Recovery',resource ? 'Usage is back within limits.' : 'Service is available again.'],
        'source.unavailable': ['Warning','Monitoring source is unavailable.'],
        'source.recovered': ['Recovery','Monitoring source is available again.'],
      }[type];
      title = name+' — '+label;
    }
    await self.registration.showNotification(title, {
      icon, badge,
      ...(!test && { body }),
      tag: 'it-notifier-' + id, data: { id },
    });
  }
  self.addEventListener('push', event => {
    let message;
    try { message = event.data?.json(); } catch { /* A malformed push must still be visible. */ }
    const legacy = message?.version === 1 && Object.keys(message).length === 4;
    const subject = message?.version === 2 && message.type !== 'test' && Object.keys(message).length === 5
      ? subjects.get(message.icon) : undefined;
    const valid = (legacy || subject) &&
      typeof message.id === 'string' && uuid.test(message.id) &&
      typeof message.type === 'string' && (message.type === 'test' || Object.hasOwn(notices,message.type)) &&
      message.severity === (severity[message.type] ?? null);
    const id = valid ? message.id : '';
    const fingerprint = id && [id,message.type,message.icon].join('/');
    if (fingerprint && displayed.has(fingerprint)) {
      event.waitUntil(displayed.get(fingerprint));
      return;
    }
    // Start display immediately. A slow icon fetch or a rejected OS notification
    // must not prevent the visible client from receiving the real Push event.
    const display = displayNotification(valid ? message.type : '', id, valid ? subject : undefined);
    const foreground = signalWindow(id, message?.type);
    const task = (async () => {
      const received = receipt(id,'received');
      const [shown, notified] = await Promise.allSettled([display, foreground]);
      if (shown.status === 'rejected') {
        if (notified.status === 'fulfilled') {
          notified.value?.postMessage({ kind: 'it-notifier-display-failed', id });
        }
        await received;
        throw new Error('Notification display failed.');
      }
      await Promise.all([received,receipt(id,'requested')]);
    })();
    if (fingerprint) {
      displayed.set(fingerprint,task);
      if (displayed.size > 256) displayed.delete(displayed.keys().next().value);
      task.catch(()=>displayed.delete(fingerprint));
    }
    event.waitUntil(task);
  });
  self.addEventListener('notificationclick', event => {
    event.notification.close();
    const id = event.notification.data?.id;
    const noticeId = event.notification.data?.noticeId;
    const fragment = typeof noticeId === 'string' && uuid.test(noticeId) ? '#incident/'+noticeId :
      event.notification.data?.statusChange === true ? '#history' :
      typeof id === 'string' && uuid.test(id) ? '#notification/' + id :
      event.notification.data?.resource === true ? '#alerts' : '#notifications';
    event.waitUntil(Promise.all([receipt(id,'clicked'),(async () => {
      for (const client of await windows().catch(() => [])) {
        try {
          await client.focus();
          client.postMessage({ kind: 'it-notifier-open', fragment });
          return;
        } catch { /* The window may have closed since matchAll. */ }
      }
      await self.clients.openWindow(new URL(fragment, scope).href);
    })()]));
  });
})();
