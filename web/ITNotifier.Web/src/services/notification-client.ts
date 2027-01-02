import { notificationCopy, type Category } from './notification-copy';
import { notificationBrands, notificationIcons, type Subject, type IconTheme, type NotificationBrand } from './notification-icons';
import { patterns } from './alert-audio';

export interface Device { id: string; label: string; state: 'active' | 'disabled' | 'expired' }
export interface DeviceSummary extends Omit<Device, 'id'> { marker: string; current: boolean; handle?:string }
export interface Detail { stage?:'received'|'requested'|'clicked'; type: string; description: string; state: string;
  incident?: {name:string;host:string;status:string;at:number;detail:string} }
export const localIdKey = 'it-notifier-installation';
export const registrationPendingKey = 'it-notifier-registration-pending';
export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export class RequestFailed extends Error {
  constructor(readonly status: number) { super('Notification request failed'); }
}
export function notificationTarget(origin: string) {
  if (import.meta.env.VITE_PRIVATE_NOTIFICATIONS_ORIGIN && !authorisedInstallation) return null;
  if (origin === 'http://127.0.0.1:4173') return 'http://127.0.0.1:41838';
  if (/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.home\.arpa$/.test(origin)) return origin;
  return null;
}

// A private build has one same-origin, server-authorised API. Never fall
// back to anonymous development endpoints if the private service rejects us.
export const authorisedInstallation = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.home\.arpa$/.test(location.origin)
  && import.meta.env.VITE_PRIVATE_NOTIFICATIONS_ORIGIN === location.origin;
export const accessLost = 'it-notifier-access-lost';

async function request<T>(action: string, body: object): Promise<T> {
  const target = notificationTarget(location.origin);
  if (!target) throw new Error('A private notification service is required.');
  const path = authorisedInstallation ? '/api/v1/private/notifications/' : '/api/v1/notifications/';
  const response = await fetch(target + path + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: authorisedInstallation ? 'same-origin' : 'omit',
    redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(8000), body: JSON.stringify(body),
  });
  if (authorisedInstallation && ([401,403].includes(response.status) ||
      (response.ok && ['logout','remove'].includes(action)))) window.dispatchEvent(new Event(accessLost));
  if (!response.ok) throw new RequestFailed(response.status);
  return await response.json();
}

export const notifications = {
  config: () => request<{ publicKey: string; resourceAlerts?: boolean; deviceId?:string; events?:Category[]; last?:Pick<Detail,'state'|'type'> | null }>('config', {}),
  categories: (events:Category[]) => request('categories',{events}),
  revoke: (handle:string) => request('revoke',{handle}),
  logout: () => request('logout',{}),
  device: (id: string) => request<{ device: Device | null }>('device', { id }),
  summary: (id: string | null) => request<{ devices: DeviceSummary[] }>('device-summary', { id }),
  incident: (noticeId:string) => request<Detail>('incident',{noticeId}),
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

export async function requestStatusNotice(at: number, signal: AbortSignal, tone: Category, subject: Subject | undefined, theme: IconTheme, index = 0) {
  const current = () => {
    const age = Date.now() - at;
    return !signal.aborted && document.visibilityState === 'visible' && age >= 0 && age < 45_000;
  };
  for (let attempt = 0; attempt < 2 && current(); attempt++) {
    if (Notification.permission !== 'granted') return 'Failed';
    try {
      const reg = await appRegistration();
      if (!current()) return 'Cancelled';
      if (Notification.permission !== 'granted') return 'Failed';
      if (reg && typeof reg.showNotification === 'function') {
        const {title,body} = notificationCopy(tone,subject);
        await reg.showNotification(title, {
          body,
          tag: 'it-status-' + at + (index ? '-' + index : ''), ...notificationIcons(reg.scope,subject?.brand,theme), data: {statusChange:true},
        });
        return 'Accepted';
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'InvalidStateError')) return 'Failed';
    }
    if (attempt || !current() || Notification.permission !== 'granted') return 'Failed';
    await new Promise<void>(resolve => {
      const done = () => {
        window.clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = window.setTimeout(done, 1000);
      signal.addEventListener('abort', done, {once:true});
    });
  }
  return 'Cancelled';
}

export async function showLocalTest(registration: ServiceWorkerRegistration, brand: NotificationBrand, theme: IconTheme, pattern?: Category) {
  await allowNotifications();
  const label = pattern && Object.hasOwn(patterns, pattern) ? patterns[pattern].label : null;
  const name = notificationBrands[brand];
  await registration.showNotification(name + (label ? ' · Test · ' + label : ' · Local test'), {
    body: pattern && label ? notificationCopy(pattern, {brand,label:name}).body : 'This notification was created on this device.',
    ...notificationIcons(registration.scope,brand,theme),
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

export async function registerDevice(publicKey: string, manager: PushManager, existing: PushSubscription | null, expired = false, boundId?: string | null) {
  if (!notificationTarget(location.origin) || (authorisedInstallation && (!boundId || !uuid.test(boundId)))) throw new Error('Private service required.');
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
  const id = authorisedInstallation ? boundId! : stored && uuid.test(stored) ? stored : crypto.randomUUID();
  localStorage.setItem(localIdKey, id);
  const { endpoint, keys } = subscription.toJSON();
  const result = await request<{ id: string }>('register', {
    id, label: deviceLabel(), subscription: { endpoint, keys },
  });
  if (!uuid.test(result.id) || (authorisedInstallation && result.id !== boundId)) throw new Error('Invalid registration.');
  localStorage.setItem(localIdKey, result.id);
  localStorage.removeItem(registrationPendingKey);
  return result.id;
}
