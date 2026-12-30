import { patterns } from './alert-audio';

export interface Device { id: string; label: string; state: 'active' | 'disabled' | 'expired' }
export interface DeviceSummary extends Omit<Device, 'id'> { marker: string; current: boolean }
export interface Detail { type: string; description: string; state: string }
export const localIdKey = 'it-notifier-installation';
export const registrationPendingKey = 'it-notifier-registration-pending';
export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export class RequestFailed extends Error {
  constructor(readonly status: number) { super('Notification request failed'); }
}
export function notificationTarget(origin: string) {
  if (origin === 'http://127.0.0.1:4173') return 'http://127.0.0.1:41838';
  if (/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.home\.arpa$/.test(origin)) return origin;
  return null;
}

async function request<T>(action: string, body: object): Promise<T> {
  const target = notificationTarget(location.origin);
  if (!target) throw new Error('A private notification service is required.');
  const response = await fetch(target + '/api/v1/notifications/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
    redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(8000), body: JSON.stringify(body),
  });
  if (!response.ok) throw new RequestFailed(response.status);
  return await response.json();
}

export const notifications = {
  config: () => request<{ publicKey: string; resourceAlerts?: boolean }>('config', {}),
  device: (id: string) => request<{ device: Device | null }>('device', { id }),
  summary: (id: string | null) => request<{ devices: DeviceSummary[] }>('device-summary', { id }),
  details: (deviceId: string, id: string) => request<Detail>('details', { deviceId, id }),
  enable: (id: string, enabled: boolean) => request('preferences', { id, enabled }),
  remove: (id: string) => request('remove', { id }),
  test: (id: string, testId: string) => request<{ id: string }>('test', { id, testId }),
};

export function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone · Home Screen';
  if (/Windows/.test(ua) && /Edg\//.test(ua)) return 'Windows · Edge';
  if (/Windows/.test(ua) && /Chrome\//.test(ua)) return 'Windows · Chrome';
  return 'Web browser';
}

export function localSupported() {
  return !!(window.isSecureContext && navigator.serviceWorker && typeof Notification !== 'undefined' &&
    typeof Notification.requestPermission === 'function');
}
export function supported() {
  return localSupported() && typeof PushManager !== 'undefined';
}

export async function appRegistration() {
  const scope = new URL(import.meta.env.BASE_URL, location.href ?? location.origin).href;
  const registration = await navigator.serviceWorker.getRegistration(scope);
  if (registration?.scope !== scope || registration.active?.scriptURL !== new URL('sw.js', scope).href) return;
  return registration;
}
export function runningAsApp() {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    ['standalone', 'minimal-ui', 'window-controls-overlay'].some(mode =>
      window.matchMedia?.('(display-mode: ' + mode + ')').matches);
}

export function appleMobile() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

export function needsInstallation() {
  return appleMobile() && !runningAsApp();
}

async function allowNotifications() {
  if (Notification.permission === 'denied' ||
    (Notification.permission === 'default' && await Notification.requestPermission() !== 'granted')) {
    throw new DOMException('Notification permission required.', 'NotAllowedError');
  }
}

export function pulseIcons(scope: string) {
  const icon = new URL('pwa-192x192.png', scope).href;
  return { icon, badge: icon };
}

export async function showLocalTest(registration: ServiceWorkerRegistration, pattern?: keyof typeof patterns) {
  await allowNotifications();
  const label = pattern && Object.hasOwn(patterns, pattern) ? patterns[pattern].label : null;
  await registration.showNotification(label ? 'IT-Notifier · Test · ' + label : 'IT-Notifier · Local test', {
    body: label ? 'Local alert simulation on this device.' : 'This notification was created on this device.',
    ...pulseIcons(registration.scope),
    tag: label ? 'it-notifier-simulation-' + crypto.randomUUID() : 'it-notifier-local-test',
  });
}

export function hasExpired(subscription: PushSubscription) {
  return subscription.expirationTime != null && subscription.expirationTime <= Date.now();
}

export function matchesKey(subscription: PushSubscription, key: Uint8Array) {
  const previous = subscription.options?.applicationServerKey;
  return !previous || (previous.byteLength === key.length && new Uint8Array(previous).every((b, i) => b === key[i]));
}

export function applicationKey(publicKey: string) {
  const bytes = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/'));
  const key = Uint8Array.from(bytes, ch => ch.charCodeAt(0));
  if (key.length !== 65 || key[0] !== 4) throw new Error('Invalid push configuration.');
  return key;
}

export async function registerDevice(publicKey: string, manager: PushManager, existing: PushSubscription | null, expired = false) {
  if (!notificationTarget(location.origin)) throw new Error('Private service required.');
  const key = applicationKey(publicKey);
  if (Notification.permission !== 'granted') await allowNotifications();
  let subscription = existing;
  if (subscription && (expired || hasExpired(subscription) || !matchesKey(subscription, key))) {
    if (!await subscription.unsubscribe()) throw new Error('Could not renew this subscription.');
    subscription = null;
  }
  // A replacement can share the old VAPID key while the server still holds
  // the unsubscribed endpoint. Persist only the need for confirmation.
  localStorage.setItem(registrationPendingKey, 'yes');
  subscription ??= await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const stored = localStorage.getItem(localIdKey);
  const id = stored && uuid.test(stored) ? stored : crypto.randomUUID();
  localStorage.setItem(localIdKey, id);
  const { endpoint, keys } = subscription.toJSON();
  const result = await request<{ id: string }>('register', {
    id, label: deviceLabel(), subscription: { endpoint, keys },
  });
  if (!uuid.test(result.id)) throw new Error('Invalid registration.');
  localStorage.setItem(localIdKey, result.id);
  localStorage.removeItem(registrationPendingKey);
  return result.id;
}
