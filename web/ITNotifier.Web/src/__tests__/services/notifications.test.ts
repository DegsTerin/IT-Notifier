import { alertSubject } from '../../services/notification-icons';
import { MONITORED_ENVIRONMENTS } from '../../config/monitored-environments';
import { foregroundBatch } from '../../ForegroundAlerts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { appRegistration, registerDevice, localIdKey, notifications, notificationTarget } from '../../services/notification-client';
import { NotificationSettings } from '../../NotificationSettings';
import { alertAudio } from '../../services/alert-audio';
import { notificationCopy, type Category } from '../../services/notification-copy';
import worker from '../../../public/push-events.js?raw';

declare const jsdom: { window: Pick<Window, 'localStorage'> };
const id = 'a0608d64-d5bb-4aea-868a-2beddf49a273';
const key = 'B'.repeat(87);
const sub = {
  toJSON: () => ({ endpoint: 'https://web.push.apple.com/fixture', keys: { auth: 'fixture', p256dh: 'fixture' } }),
  unsubscribe: vi.fn(async () => true)
} as unknown as PushSubscription;
const manager = { getSubscription: vi.fn(async () => null), subscribe: vi.fn(async () => sub) };
const permission = { permission: 'default', requestPermission: vi.fn(async () => 'granted') };
const scope = 'http://127.0.0.1:4173/';
const registration = { scope, active: { scriptURL: scope + 'sw.js' }, pushManager: manager, showNotification: vi.fn(async (_title: string, _options: NotificationOptions) => {}) };
const sw = {
  controller: {},
  getRegistration: vi.fn(async () => registration), ready: Promise.resolve(),
  addEventListener: vi.fn(), removeEventListener: vi.fn()
};
beforeEach(() => {
  vi.clearAllMocks();
  sw.getRegistration.mockResolvedValue(registration);
  manager.getSubscription.mockResolvedValue(null);
  permission.permission = 'default';
  jsdom.window.localStorage.clear();
  vi.stubGlobal('localStorage', jsdom.window.localStorage);
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:4173', hash: '' });
  vi.stubGlobal('Notification', permission);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', class { });
  vi.stubGlobal('navigator', { userAgent: 'Windows Chrome/1 Edg/1', serviceWorker: sw });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ id })));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('requests permission only when enabling and registers directly without credentials', async () => {
  expect(permission.requestPermission).not.toHaveBeenCalled();
  expect(await registerDevice(key, manager as unknown as PushManager, null)).toBe(id);
  expect(permission.requestPermission).toHaveBeenCalledOnce();
  expect(manager.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
  expect(localStorage.getItem(localIdKey)).toBe(id);
  const [url, options] = vi.mocked(fetch).mock.calls[0];
  expect(String(url)).toMatch(/notifications\/register$/);
  expect(options?.headers).toEqual({ 'Content-Type': 'application/json' });
  expect(options?.credentials).toBe('omit');
  expect(JSON.parse(String(options?.body))).toMatchObject({ label: 'Windows · Edge', subscription: sub.toJSON() });
  expect(JSON.stringify(localStorage)).not.toContain('token');
});
it('does not subscribe or contact the API when permission is denied', async () => {
  permission.requestPermission.mockResolvedValueOnce('denied');
  await expect(registerDevice(key, manager as unknown as PushManager, null)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  expect(manager.subscribe).not.toHaveBeenCalled();
});
it('reuses a browser subscription and keeps a stable installation identity', async () => {
  permission.permission = 'granted';
  localStorage.setItem(localIdKey, id);
  await registerDevice(key, manager as unknown as PushManager, sub);
  expect(manager.subscribe).not.toHaveBeenCalled();
  expect(permission.requestPermission).not.toHaveBeenCalled();
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).id).toBe(id);
});
it('supports test, disable and removal directly without any login', async () => {
  permission.permission = 'granted';
  localStorage.setItem(localIdKey, id);
  const current = { id, label: 'Windows · Edge' as const, state: 'active' as const };
  vi.mocked(manager.getSubscription).mockResolvedValue(sub as never);
  vi.spyOn(notifications, 'config').mockResolvedValue({ publicKey: key });
  vi.spyOn(notifications, 'device').mockResolvedValue({ device: current });
  vi.spyOn(notifications, 'test').mockResolvedValue({ id });
  vi.spyOn(notifications, 'details').mockResolvedValue({ state: 'accepted', description: 'Test notification', type: 'test' });
  vi.spyOn(notifications, 'remove').mockResolvedValue({});
  vi.spyOn(notifications, 'enable').mockResolvedValue({});
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  expect(screen.queryByText(/sign in|sign out|GitHub/i)).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByText('Send test notification')).toBeEnabled());
  fireEvent.click(screen.getByText('Send test notification'));
  expect(await screen.findByText('Test notification')).toBeInTheDocument();
  expect(notifications.test).toHaveBeenCalledWith(id, expect.any(String));
  fireEvent.click(screen.getByText('Disable Web Push'));
  await waitFor(() => expect(screen.getByText('Remove this device')).toBeEnabled());
  expect(notifications.enable).toHaveBeenCalledWith(id, false);
  fireEvent.click(screen.getByText('Remove this device'));
  await waitFor(() => expect(sub.unsubscribe).toHaveBeenCalledOnce());
  expect(notifications.remove).toHaveBeenCalledWith(id);
  expect(notifications.details).toHaveBeenCalledWith(id, id);
  expect(fetch).not.toHaveBeenCalled();
});
it('explains the Home Screen requirement on iPhone', () => {
  vi.stubGlobal('navigator', { userAgent: 'iPhone', serviceWorker: sw });
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument();
  expect(permission.requestPermission).not.toHaveBeenCalled();
});

it('keeps the public site offline for push and permits only the isolated targets', async () => {
  expect(notificationTarget('https://alerts.home.arpa')).toBe('https://alerts.home.arpa');
  for (const origin of ['https://degsterin.github.io', 'https://it-notifier.degsterin.com', 'https://it-notifier-api.degsterin.com', 'http://alerts.home.arpa', 'https://alerts.home.arpa.example']) {
    vi.stubGlobal('location', { origin, hash: '' });
    await expect(notifications.config()).rejects.toThrow();
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('recovers from an offline service without a sign-in prompt or automatic permission request', async () => {
  vi.mocked(fetch).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json({ publicKey: key }));
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  fireEvent.click(await screen.findByText('Retry connection'));
  await waitFor(() => expect(screen.getByText('Enable Web Push')).toBeEnabled());
  expect(screen.queryByText(/sign in|sign out|GitHub/i)).not.toBeInTheDocument();
  expect(permission.requestPermission).not.toHaveBeenCalled();
  for (const [url, init] of vi.mocked(fetch).mock.calls) {
    expect(url).toBe('http://127.0.0.1:41838/api/v1/notifications/config');
    expect(init?.credentials).toBe('omit');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
  }
});

function serviceWorker(visible = true, caches?: Pick<CacheStorage, 'match'>, privateSite=false) {
  const scope = privateSite ? 'https://alerts.home.arpa/' : 'https://example.invalid/IT-Notifier/';
  const acknowledge = vi.fn(async (_url:string,_request:RequestInit)=>new Response('{}'));
  const callbacks: Record<string, (event: unknown) => void> = {};
  const showNotification = vi.fn(async (_title: string, _options: NotificationOptions) => { });
  const openWindow = vi.fn();
  const client = { url: scope, focus: vi.fn(), focused: true, visibilityState: visible ? 'visible' : 'hidden', postMessage: vi.fn() };
  const other = { ...client, focused: false, postMessage: vi.fn() };
  const matchAll = vi.fn(async () => [other, client]);
  new Function('self', worker)({
    fetch:acknowledge, registration: { scope, showNotification }, clients: { matchAll, openWindow }, caches,
    addEventListener: (name: string, handler: (event: unknown) => void) => { callbacks[name] = handler; }
  });
  function fire(name: string, event: object) {
    let work: Promise<void> | undefined;
    callbacks[name]({ ...event, waitUntil: (p: Promise<void>) => { work = p; } });
    return work!;
  }
  return { fire, showNotification, client, other, openWindow, matchAll, acknowledge };
}

it('displays immediately, strips private fields and sounds only one foreground window per ID', async () => {
  const { fire, showNotification, client, other } = serviceWorker();
  const event = { data: { json: () => ({ version: 1, type: 'incident.critical', id, severity: 'CRITICAL' }) } };
  const first = fire('push', event);
  expect(showNotification).toHaveBeenCalledOnce();
  await first;
  await fire('push', event);
  expect(showNotification).toHaveBeenCalledOnce();
  expect(showNotification.mock.calls[0]).toEqual(['IT-Notifier — Critical alert', expect.objectContaining({ tag: 'it-notifier-' + id })]);
  expect(JSON.stringify(showNotification.mock.calls)).not.toContain('secret');
  expect(client.postMessage).toHaveBeenCalledOnce();
  expect(other.postMessage).not.toHaveBeenCalled();
  await fire('push', { data: { json: () => ({ ...event.data.json(), host: 'secret' }) } });
  expect(showNotification.mock.calls.at(-1)?.[0]).toBe('IT-Notifier');
  expect(JSON.stringify(showNotification.mock.calls)).not.toContain('secret');
});
it('notifies the focused PWA while the platform is still displaying the notification', async () => {
  const { fire, showNotification, client, other } = serviceWorker();
  let finish!: () => void;
  showNotification.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const work = fire('push', { data: { json: () => ({ version: 1, type: 'test', id, severity: null }) } });
  await waitFor(() => expect(client.postMessage).toHaveBeenCalledWith({ kind: 'it-notifier-push', type: 'test', id }));
  expect(other.postMessage).not.toHaveBeenCalled();
  finish();
  await work;
  expect(client.postMessage).toHaveBeenCalledOnce();
});

it.each(['throw','reject'])('preserves the audio signal when display fails via %s', async mode => {
  const { fire, showNotification, client } = serviceWorker();
  showNotification.mockImplementationOnce(() => {
    if (mode === 'throw') throw new Error('private');
    return Promise.reject(new Error('private'));
  });
  await expect(fire('push', { data: { json: () => ({ version: 1, type: 'test', id, severity: null }) } }))
    .rejects.toThrow('Notification display failed.');
  expect(client.postMessage.mock.calls).toEqual([
    [{ kind: 'it-notifier-push', id, type: 'test' }], [{ kind: 'it-notifier-display-failed', id }]
  ]);
});

it('always presents a visible notification in background including malformed input', async () => {
  const { fire, showNotification, client } = serviceWorker(false);
  await fire('push', { data: { json: () => ({ version: 1, type: 'test', id, severity: null }) } });
  await fire('push', {});
  expect(showNotification).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(showNotification.mock.calls)).not.toContain('silent');
  expect(client.postMessage).not.toHaveBeenCalled();
});
it('focuses an existing window or opens only the scoped application on click', async () => {
  const { fire, other, openWindow, matchAll } = serviceWorker();
  const notification = { data: { id, url: 'https://evil.invalid' }, close: vi.fn() };
  await fire('notificationclick', { notification });
  expect(other.focus).toHaveBeenCalled();
  expect(other.postMessage).toHaveBeenCalledWith({ kind: 'it-notifier-open', fragment: '#notification/' + id });
  matchAll.mockResolvedValueOnce([]);
  await fire('notificationclick', { notification });
  expect(openWindow).toHaveBeenCalledWith('https://example.invalid/IT-Notifier/#notification/' + id);
});

it('handles audio activation being blocked', async () => {
  vi.stubGlobal('AudioContext', class { state = 'suspended'; async resume() { throw new Error('blocked'); } });
  const audio = alertAudio();
  await expect(audio.unlock()).rejects.toThrow('blocked');
  expect(audio.ready()).toBe(false);
});
it('plays a critical pattern at the selected gain and suppresses overlap and hidden windows', async () => {
  const start = vi.fn();
  const gain = { value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
  vi.stubGlobal('AudioContext', class {
    state = 'running'; currentTime = 0;
    createGain() { return { connect: vi.fn(), disconnect: vi.fn(), gain }; }
    createOscillator() { return { frequency: { value: 0 }, connect: vi.fn(), disconnect: vi.fn(), start, stop: vi.fn() }; }
  });
  const audio = alertAudio();
  expect(() => audio.play('test', 70)).toThrow('blocked');
  await audio.unlock();
  audio.play('incident.critical', 70);
  audio.play('test', 70);
  expect(start).toHaveBeenCalledTimes(3);
  expect(gain.value).toBeCloseTo(0.14);
  audio.mute();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  audio.play('test', 70);
  expect(start).toHaveBeenCalledTimes(3);
});

it('uses the local service worker without a backend, subscription or incident', async () => {
  vi.stubGlobal('location', { origin: 'https://degsterin.github.io', hash: '' });
  const base = 'https://degsterin.github.io/';
  sw.getRegistration.mockResolvedValue({ ...registration, scope: base, active: { scriptURL: base + 'sw.js' } });
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  const local = screen.getByRole('button', { name: 'Test local notification' });
  await waitFor(() => expect(local).toBeEnabled());
  expect(permission.requestPermission).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Test service'),{target:{value:'grafana'}});
  fireEvent.click(local);
  await screen.findByText(/No push was sent/);
  expect(permission.requestPermission).toHaveBeenCalledOnce();
  expect(registration.showNotification).toHaveBeenCalledWith('Grafana · Local test',
    expect.objectContaining({ icon: base + 'notifications/grafana.png', badge: base + 'pwa-192x192.png' }));
  expect(fetch).not.toHaveBeenCalled();
  expect(manager.subscribe).not.toHaveBeenCalled();
  expect(screen.queryByText('Send test notification')).not.toBeInTheDocument();
  expect(screen.queryByText('Enable Web Push')).not.toBeInTheDocument();
  expect(manager.getSubscription).not.toHaveBeenCalled();
});

it.each([
  ['incident.warning', 'Warning', 2],
  ['incident.critical', 'Critical', 3],
  ['incident.escalated', 'Escalation', 3],
  ['incident.resolved', 'Resolved', 2],
  ['source.unavailable', 'Source unavailable', 2],
  ['source.recovered', 'Source recovered', 1],
] as const)('simulates %s locally on Pages without registration or network calls', async (pattern, label, count) => {
  const { oscillators } = audioFixture('suspended');
  const origin = 'https://degsterin.github.io';
  vi.stubGlobal('location', { origin, hash: '' });
  sw.getRegistration.mockResolvedValue({ ...registration, scope: origin + '/', active: { scriptURL: origin + '/sw.js' } });
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  const simulate = screen.getByRole('button', { name: 'Simulate alert' });
  await waitFor(() => expect(simulate).toBeEnabled());
  fireEvent.change(screen.getByRole('combobox', {name:'Sound pattern'}), { target: { value: pattern } });
  expect(oscillators).toHaveLength(0);
  expect(permission.requestPermission).not.toHaveBeenCalled();
  fireEvent.click(simulate);
  await screen.findByText(/simulation requested/);
  expect(permission.requestPermission).toHaveBeenCalledOnce();
  expect(registration.showNotification).toHaveBeenCalledOnce();
  expect(registration.showNotification).toHaveBeenCalledWith('PostgreSQL · Test · ' + label,
    expect.objectContaining({ body: notificationCopy(pattern,{brand:'postgresql',label:'PostgreSQL'}).body, icon: origin+'/notifications/postgresql.png' }));
  expect(oscillators).toHaveLength(count);
  expect(fetch).not.toHaveBeenCalled();
  expect(manager.subscribe).not.toHaveBeenCalled();
  expect(localStorage.getItem(localIdKey)).toBeNull();
  expect(localStorage.getItem('it-notifier-sound')).toBeNull();
});

it('does not play a combined test when the browser denies permission', async () => {
  const { oscillators } = audioFixture();
  permission.requestPermission.mockResolvedValueOnce('denied');
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  const simulate = screen.getByText('Simulate alert');
  await waitFor(() => expect(simulate).toBeEnabled());
  fireEvent.click(simulate);
  await screen.findByText(/Permission was not granted/);
  expect(registration.showNotification).not.toHaveBeenCalled();
  expect(oscillators).toHaveLength(0);
});

it('rejects registrations outside the app scope or with an unexpected script', async () => {
  sw.getRegistration.mockResolvedValueOnce({ ...registration, scope: scope + 'other/' });
  expect(await appRegistration()).toBeUndefined();
  sw.getRegistration.mockResolvedValueOnce({ ...registration, active: { scriptURL: scope + 'other.js' } });
  expect(await appRegistration()).toBeUndefined();
});

it('keeps sound controls independent of notification support', async () => {
  vi.stubGlobal('Notification', undefined);
  vi.stubGlobal('AudioContext', class {});
  await act(async () => { render(createElement(NotificationSettings, { visible: true, open: vi.fn() })); });
  expect(screen.getByText('Test local notification')).toBeDisabled();
  expect(screen.getByText('Enable Web Push')).toBeDisabled();
  expect(screen.getByText('Test sound')).toBeEnabled();
});

it('shows a specific fallback on browsers without Web Audio', async () => {
  vi.stubGlobal('AudioContext', undefined);
  await act(async () => { render(createElement(NotificationSettings, { visible: true, open: vi.fn() })); });
  expect(screen.getByText('Test sound')).toBeDisabled();
  expect(screen.getByText(/does not support Web Audio/)).toBeInTheDocument();
});

it('requests local notification permission explicitly and handles refusal', async () => {
  permission.requestPermission.mockResolvedValueOnce('denied');
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  await waitFor(() => expect(screen.getByText('Test local notification')).toBeEnabled());
  fireEvent.click(screen.getByText('Test local notification'));
  await screen.findByText(/Permission was not granted/);
  expect(registration.showNotification).not.toHaveBeenCalled();
});

it('shows only the private summaries and allows disabling after revocation', async () => {
  permission.permission = 'denied';
  localStorage.setItem(localIdKey, id);
  vi.spyOn(notifications, 'config').mockResolvedValue({ publicKey: key });
  vi.spyOn(notifications, 'device').mockResolvedValue({ device: { id, label: 'Web browser', state: 'active' } });
  vi.spyOn(notifications, 'summary').mockResolvedValue({ devices: [
    { label: 'Web browser', marker: 'a0608d', state: 'active', current: true },
    { label: 'iPhone · Home Screen', marker: '53a053', state: 'disabled', current: false },
  ] });
  vi.spyOn(notifications, 'enable').mockResolvedValue({});
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  fireEvent.click(await screen.findByText('View registered devices'));
  await screen.findByText(/Home Screen · 53a053/);
  expect(screen.getByText(/a0608d .*this device/)).toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain(id);
  expect(screen.getAllByText('Remove this device')).toHaveLength(1);
  expect(screen.getByText('Send test notification')).toBeDisabled();
  fireEvent.click(screen.getByText('Disable Web Push'));
  await waitFor(() => expect(notifications.enable).toHaveBeenCalledWith(id, false));
  expect(permission.requestPermission).not.toHaveBeenCalled();
});

function activeTestDevice() {
  localStorage.setItem(localIdKey, id);
  permission.permission = 'granted';
  manager.getSubscription.mockResolvedValue(sub as never);
  vi.spyOn(notifications, 'config').mockResolvedValue({ publicKey: key });
  vi.spyOn(notifications, 'device').mockResolvedValue({ device: { id, label: 'Windows · Edge', state: 'active' } });
  vi.spyOn(notifications, 'test').mockResolvedValue({ id });
  vi.spyOn(notifications, 'details').mockResolvedValue({ state: 'accepted', description: 'Test notification', type: 'test' });
}

it('repairs a stale active subscription only on explicit renewal, without sending a test', async () => {
  activeTestDevice();
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  const renew = await screen.findByText('Renew subscription');
  expect(sub.unsubscribe).not.toHaveBeenCalled();
  fireEvent.click(renew);
  await screen.findByText('Subscription renewed on this device.');
  expect(sub.unsubscribe).toHaveBeenCalledOnce();
  expect(manager.subscribe).toHaveBeenCalledOnce();
  expect(localStorage.getItem(localIdKey)).toBe(id);
  expect(notifications.test).not.toHaveBeenCalled();
});

it('blocks tests across reloads until a failed renewal registers the replacement subscription', async () => {
  activeTestDevice();
  const replacement = {
    ...sub, toJSON: () => ({ ...sub.toJSON(), endpoint:'https://web.push.apple.com/replacement' }),
  } as PushSubscription;
  manager.subscribe.mockImplementationOnce(async () => {
    manager.getSubscription.mockResolvedValue(replacement as never);
    return replacement;
  });
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null,{status:503}));
  const props = { visible:true, open:vi.fn() };
  const first = render(createElement(NotificationSettings, props));
  const testButton = () => screen.getByText('Send test notification');
  await waitFor(() => expect(testButton()).toBeEnabled());
  fireEvent.click(screen.getByText('Renew subscription'));
  await screen.findByText('Registration pending');
  expect(testButton()).toBeDisabled();
  first.unmount();
  render(createElement(NotificationSettings, props));
  const retry = await screen.findByText('Retry registration');
  expect(testButton()).toBeDisabled();
  fireEvent.click(retry);
  await waitFor(() => expect(testButton()).toBeEnabled());
  expect(sub.unsubscribe).toHaveBeenCalledOnce();
  expect(manager.subscribe).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(vi.mocked(fetch).mock.calls[1][1]?.body).toEqual(vi.mocked(fetch).mock.calls[0][1]?.body);
  expect(JSON.stringify(localStorage)).not.toContain('replacement');
  expect(notifications.test).not.toHaveBeenCalled();
});

it('distinguishes provider acceptance, a worker receipt and a display failure', async () => {
  activeTestDevice();
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  const button = screen.getByText('Send test notification');
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await screen.findByText(/Device receipt unconfirmed/);
  expect(screen.getByText(/Requested at/)).toBeInTheDocument();
  expect(screen.queryByText(/Received at/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Test queued/)).not.toBeInTheDocument();
  const receive = (kind: string, source: object) => act(() => {
    sw.addEventListener.mock.calls.filter(([name]) => name === 'message').at(-1)![1]({
      source, data: { kind, id, type: 'test' },
    });
  });
  receive('it-notifier-push', {});
  expect(screen.queryByText(/Test received in this window/)).not.toBeInTheDocument();
  receive('it-notifier-push', registration.active);
  expect(screen.getByText(/Test received in this window/)).toBeInTheDocument();
  expect(screen.getByText(/Received at/)).toBeInTheDocument();
  receive('it-notifier-display-failed', registration.active);
  expect(screen.getByText(/browser could not display/)).toBeInTheDocument();
  expect(notifications.test).toHaveBeenCalledOnce();
});

it.each([true,false])('matches the browser notification by tag and delivery ID (matching %s)', async matches => {
  activeTestDevice();
  const tag = 'it-notifier-' + id;
  const getNotifications = vi.fn(async () => [{ tag, data: { id: matches ? id : 'other' } }]);
  sw.getRegistration.mockResolvedValue({ ...registration, getNotifications } as typeof registration);
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  const button = screen.getByText('Send test notification');
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(getNotifications).toHaveBeenCalledWith({ tag }));
  expect(screen.getByText(matches ? /found on this device/ : /Device receipt unconfirmed/)).toBeInTheDocument();
  expect(notifications.test).toHaveBeenCalledOnce();
});

it('renews an expired registration and retains its installation ID', async () => {
  localStorage.setItem(localIdKey, id);
  permission.permission = 'granted';
  await registerDevice(key, manager as unknown as PushManager, sub, true);
  expect(sub.unsubscribe).toHaveBeenCalledOnce();
  expect(manager.subscribe).toHaveBeenCalledOnce();
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)).id).toBe(id);
});

it('falls back to the app scope if existing windows cannot be focused', async () => {
  const { fire, client, other, openWindow } = serviceWorker();
  other.focus.mockRejectedValueOnce(new Error());
  client.focus.mockRejectedValueOnce(new Error());
  await fire('notificationclick', { notification: { close: vi.fn() } });
  expect(openWindow).toHaveBeenCalledWith('https://example.invalid/IT-Notifier/#notifications');
});

it('displays a generic notification for inconsistent severity without forwarding audio', async () => {
  const { fire, showNotification, client } = serviceWorker();
  await fire('push', { data: { json: () => ({ version: 1, type: 'incident.warning', severity: 'CRITICAL', id }) } });
  expect(showNotification).toHaveBeenCalledWith('IT-Notifier', expect.objectContaining({ data: { id: '' } }));
  expect(client.postMessage).not.toHaveBeenCalled();
});

function audioFixture(state = 'running') {
  const oscillators: Array<{ frequency: { value: number }; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>; onended: (() => void) | null }> = [];
  const gains: Array<{ value: number; setTargetAtTime: ReturnType<typeof vi.fn> }> = [];
  const close = vi.fn(async () => {});
  const resume = vi.fn();
  class Context {
    state = state;
    currentTime = 0;
    async resume() { this.state = 'running'; resume(); }
    close = close;
    createGain() {
      const gain = { value: 0, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn() };
      gains.push(gain);
      return { gain, disconnect: vi.fn(), connect: vi.fn() };
    }
    createOscillator() {
      const voice = { frequency: { value: 0 }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null };
      oscillators.push(voice);
      return voice;
    }
  }
  vi.stubGlobal('AudioContext', Context);
  return { oscillators, gains, close, resume };
}

it.each([
  ['incident.warning', [660, 660], 0.15, 0.75],
  ['incident.critical', [880, 880, 880], 0.18, 1],
  ['incident.escalated', [523, 659, 880], 0.17, 0.9],
  ['incident.resolved', [659, 523], 0.2, 0.5],
  ['source.unavailable', [294, 247], 0.21, 0.8],
  ['source.recovered', [784], 0.14, 0.6],
] as const)('schedules and releases the %s tones', async (type, tones, duration, strength) => {
  const { oscillators, gains, resume, close } = audioFixture('suspended');
  const audio = alertAudio();
  await audio.unlock();
  expect(resume).toHaveBeenCalledOnce();
  expect(audio.play(type, 70)).toBe(true);
  expect(gains[0].value).toBeCloseTo(0.14 * strength);
  expect(oscillators.map(o => o.frequency.value)).toEqual(tones);
  for (const voice of oscillators) {
    expect(voice.stop.mock.calls[0][0] - voice.start.mock.calls[0][0]).toBeCloseTo(duration);
    voice.onended!();
    expect(voice.disconnect).toHaveBeenCalledOnce();
  }
  expect(audio.play(type, 0)).toBe(false);
  audio.close();
  expect(close).toHaveBeenCalledOnce();
});

it('plays the selected manual pattern independently and silences foreground alerts when hidden or disabled', async () => {
  const { oscillators, gains, close } = audioFixture();
  const { unmount } = render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  const volume = screen.getByRole('slider');
  expect(volume).toHaveValue('70');
  fireEvent.change(screen.getByRole('combobox', {name:'Sound pattern'}), { target: { value: 'source.recovered' } });
  expect(oscillators).toHaveLength(0);
  fireEvent.click(screen.getByText('Test sound'));
  await waitFor(() => expect(oscillators).toHaveLength(1));
  expect(oscillators[0].frequency.value).toBe(784);
  fireEvent.change(volume, { target: { value: '40' } });
  expect(gains[0].setTargetAtTime).toHaveBeenCalledWith(0.048, 0, 0.01);
  expect(localStorage.getItem('it-notifier-volume')).toBe('40');
  const toggle = screen.getByRole('checkbox', {name:'Enable sound'});
  await act(async () => fireEvent.click(toggle));
  expect(localStorage.getItem('it-notifier-sound')).toBe('on');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(oscillators[0].disconnect).toHaveBeenCalledOnce();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const message = () => sw.addEventListener.mock.calls.filter(([name]) => name === 'message').at(-1)![1]({
    source: sw.controller, data: { kind: 'it-notifier-push', id, type: 'incident.critical' },
  });
  act(message);
  expect(oscillators).toHaveLength(4);
  fireEvent.click(toggle);
  expect(oscillators[1].disconnect).toHaveBeenCalledOnce();
  act(message);
  expect(oscillators).toHaveLength(4);
  expect(localStorage.getItem('it-notifier-sound')).toBe('off');
  unmount();
  expect(close).toHaveBeenCalledOnce();
});

it('recreates a closed context and handles a failure while scheduling a tone', async () => {
  const states: Array<{ state: string }> = [];
  vi.stubGlobal('AudioContext', class {
    state = 'running';
    constructor() { states.push(this); }
    createGain() { throw new Error('Device unavailable'); }
    async close() {}
  });
  const audio = alertAudio();
  await audio.unlock();
  expect(() => audio.play('incident.critical', 70)).toThrow('Device unavailable');
  states[0].state = 'closed';
  await audio.unlock();
  expect(states).toHaveLength(2);
  expect(audio.ready()).toBe(true);
  audio.close();
  expect(audio.ready()).toBe(false);
});

it('requests a fresh subscription when its browser expiry has passed', async () => {
  permission.permission = 'granted';
  await registerDevice(key, manager as unknown as PushManager, { ...sub, expirationTime: Date.now() - 1 });
  expect(sub.unsubscribe).toHaveBeenCalledOnce();
  expect(manager.subscribe).toHaveBeenCalledOnce();
});

it('reuses the manual delivery ID after a lost response and guards concurrent clicks', async () => {
  permission.permission = 'granted';
  manager.getSubscription.mockResolvedValue(sub as never);
  localStorage.setItem(localIdKey, id);
  vi.spyOn(notifications, 'config').mockResolvedValue({ publicKey: key });
  vi.spyOn(notifications, 'device').mockResolvedValue({ device: { id, label: 'Web browser', state: 'active' } });
  const test = vi.spyOn(notifications, 'test').mockRejectedValueOnce(new Error('network')).mockResolvedValue({ id });
  vi.spyOn(notifications, 'details').mockResolvedValue({ state: 'accepted', description: 'Test notification', type: 'test' });
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  const button = screen.getByText('Send test notification');
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText(/Could not complete/);
  expect(test).toHaveBeenCalledOnce();
  fireEvent.click(button);
  await screen.findByText('Test notification');
  expect(test.mock.calls[1]).toEqual(test.mock.calls[0]);
});

it.each([
  ['incident.warning', 'WARNING'],
  ['incident.critical', 'CRITICAL'],
  ['incident.escalated', 'CRITICAL'],
  ['incident.resolved', null],
  ['source.unavailable', null],
  ['source.recovered', null],
  ['test', null],
])('shows only the generic message and scoped Pulse icon for %s', async (type, severity) => {
  const { fire, showNotification } = serviceWorker(false);
  await fire('push', { data: { json: () => ({ id, version: 1, type, severity }) } });
  const copy = type === 'test' ? null : notificationCopy(type as Category);
  expect(showNotification.mock.calls[0]).toEqual([copy?.title ?? 'IT-Notifier test notification', {
    ...(copy && {body:copy.body}),
    badge: 'https://example.invalid/IT-Notifier/pwa-192x192.png',
    icon: 'https://example.invalid/IT-Notifier/pwa-192x192.png', tag: 'it-notifier-' + id, data: { id },
  }]);
});

it.each(['https://it-notifier.degsterin.com/', 'https://degsterin.github.io/IT-Notifier/'])(
  'matches the portable production scope under %s without enabling device administration', async base => {
    const origin = new URL(base).origin;
    vi.stubEnv('BASE_URL','./');
    vi.stubGlobal('location',{origin,href:base+'#notifications'});
    sw.getRegistration.mockResolvedValue({...registration,scope:base,active:{scriptURL:base+'sw.js'}});
    try {
      expect((await appRegistration())?.scope).toEqual(base);
      expect(sw.getRegistration).toHaveBeenCalledWith(base);
      expect(notificationTarget(origin)).toBeNull();
    } finally { vi.unstubAllEnvs(); }
  });

it('batches public changes into a single generic notification and opens history', async () => {
  const origin = 'https://it-notifier.degsterin.com';
  vi.stubGlobal('location',{origin,hash:''});
  sw.getRegistration.mockResolvedValue({...registration, scope:origin+'/', active:{scriptURL:origin+'/sw.js'}});
  permission.permission = 'granted';
  const props = {visible:true, open:vi.fn()};
  const view = render(createElement(NotificationSettings,props));
  const toggle = screen.getByRole('checkbox',{name:'Status notifications while open'});
  await act(async () => fireEvent.click(toggle));
  expect(localStorage.getItem('it-status-notices')).toBe('on');
  const at = Date.now();
  const row = {at,host:'private',name:'private',status:'DOWN',detail:'private'};
  const update = (time:number) => view.rerender(createElement(NotificationSettings,{...props,visible:false,
    changes:[{...row,at:time,status:'UP'}, {...row,at:time}]}));
  update(at-60000);
  expect(registration.showNotification).not.toHaveBeenCalled();
  update(at);
  await waitFor(() => expect(registration.showNotification).toHaveBeenCalledOnce());
  expect(registration.showNotification).toHaveBeenCalledWith('IT-Notifier — Critical alert',
    expect.objectContaining({tag:'it-status-'+at, data:{statusChange:true}}));
  expect(JSON.stringify(registration.showNotification.mock.calls)).not.toContain('private');
  update(at);
  expect(registration.showNotification).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
  const {fire,other} = serviceWorker();
  await fire('notificationclick',{notification:{close:vi.fn(),data:{statusChange:true}}});
  expect(other.postMessage).toHaveBeenCalledWith({kind:'it-notifier-open',fragment:'#history'});
});

it.each([true,false])('discloses resource incident coverage of a private registration (%s)',async resourceAlerts=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({publicKey:key,resourceAlerts})));
  render(createElement(NotificationSettings,{visible:true,open:vi.fn()}));
  await screen.findByText(resourceAlerts ? /registration covers resource incidents/ : /registration does not cover resource incidents/);
});

it('honours another tab disabling notices even when Preferences is closed',async()=>{
  const origin='https://it-notifier.degsterin.com';
  vi.stubGlobal('location',{origin,hash:''});
  sw.getRegistration.mockResolvedValue({...registration,scope:origin+'/',active:{scriptURL:origin+'/sw.js'}});
  permission.permission='granted';
  const key='it-status-notices';
  localStorage.setItem(key,'on');
  const props={visible:false,open:vi.fn()};
  const view=render(createElement(NotificationSettings,props));
  localStorage.setItem(key,'off');
  act(()=>{window.dispatchEvent(new StorageEvent('storage',{key,newValue:'off'}));});
  view.rerender(createElement(NotificationSettings,{...props,changes:[
    {at:Date.now(),name:'Service',host:'Host',status:'DOWN',detail:''},
  ]}));
  await act(async()=>{});
  expect(registration.showNotification).not.toHaveBeenCalled();
});

it.each(['unknown','../mysql','https://example.invalid/private','constructor', ['mysql'], null])(
  'rejects a branded push payload with icon %j', async icon => {
    const {fire, showNotification, client} = serviceWorker();
    await fire('push', {data:{json:()=>({id, version:2, type:'incident.warning', severity:'WARNING', icon})}});
    expect(showNotification).toHaveBeenCalledWith('IT-Notifier', expect.objectContaining({
      icon: 'https://example.invalid/IT-Notifier/pwa-192x192.png', data:{id:''},
    }));
    expect(client.postMessage).not.toHaveBeenCalled();
  });

it('identifies the most urgent service without exposing private host or row text', async () => {
  const origin = 'https://it-notifier.degsterin.com';
  vi.stubGlobal('location',{origin,hash:''});
  sw.getRegistration.mockResolvedValue({...registration,scope:origin+'/',active:{scriptURL:origin+'/sw.js'}});
  permission.permission = 'granted';
  localStorage.setItem('it-status-notices','on');
  const at = Date.now();
  const changes = ['windows-notebook/windows-exporter','ubuntu-wsl2/postgresql','ubuntu-wsl2/postgresql-exporter']
    .map((key,i)=>({key,at,host:'private',name:'private',status:i?'UP':'DOWN',detail:'private'}));
  const onNotified = vi.fn();
  render(createElement(NotificationSettings,{visible:false,open:vi.fn(),changes,onNotified}));
  await waitFor(()=>expect(onNotified).toHaveBeenCalledTimes(3));
  for (const change of changes) expect(onNotified).toHaveBeenCalledWith(change);
  expect(registration.showNotification.mock.calls.map(([title])=>title)).toEqual([
    'Windows Exporter — Critical','PostgreSQL — Recovery','PostgreSQL Exporter — Recovery']);
  expect(new Set(registration.showNotification.mock.calls.map(([,opts])=>opts.tag)).size).toBe(3);
  expect(registration.showNotification.mock.calls.slice(0,1)).toEqual([['Windows Exporter — Critical',{
    body:'Service is unavailable.',
    tag:'it-status-'+at,icon:origin+'/notifications/windows.png',badge:origin+'/pwa-192x192.png',data:{statusChange:true},
  }]]);
  expect(JSON.stringify(registration.showNotification.mock.calls)).not.toContain('private');
});

it('shows the priority source and keeps private details out of the banner', async () => {
  permission.permission = 'granted';
  // The feed origin is selected at module load, after the private location is set.
  vi.resetModules();
  const { NotificationSettings } = await import('../../NotificationSettings');
  localStorage.setItem('it-resource-notices','on');
  const at = Date.now();
  const props = {visible:false,open:vi.fn()};
  const feed = {at:at-1000,active:[],checks:[],history:[],log:[]};
  const view = render(createElement(NotificationSettings,{...props,feed}));
  const common = {sequence:2,at,status:'OPENED',detail:'private'};
  view.rerender(createElement(NotificationSettings,{...props,feed:{...feed,at,history:[
    {...common,ordinal:1,name:'Microsoft SQL Server',host:'Windows 11 - Notebook',event:'incident.warning'},
    {...common,ordinal:2,name:'grafana-health',host:'Monitoring source',event:'source.unavailable'},
  ]}}));
  await waitFor(()=>expect(registration.showNotification).toHaveBeenCalledTimes(2));
  expect(registration.showNotification.mock.calls[1][0]).toBe('Microsoft SQL Server 2025 — Warning');
  expect(registration.showNotification.mock.calls.slice(0,1)).toEqual([['Grafana — Warning',{
    body:'Monitoring source is unavailable.',
    icon:scope+'notifications/grafana.png',badge:scope+'pwa-192x192.png',tag:'it-resource-'+at,data:{resource:true},
  }]]);
});

it('skips the appearance cache for legacy messages without an icon',async()=>{
  const match=vi.fn();
  const {fire}=serviceWorker(false,{match});
  await fire('push',{data:{json:()=>({id,version:1,type:'incident.critical',severity:'CRITICAL'})}});
  expect(match).not.toHaveBeenCalled();
});

function openDashboard(standalone = false, ua = 'Windows Chrome') {
  const base = 'https://it-notifier.degsterin.com/';
  vi.stubGlobal('location', {origin:base.slice(0,-1), href:base, hash:''});
  vi.stubGlobal('navigator', {userAgent:ua, serviceWorker:sw, standalone});
  sw.getRegistration.mockResolvedValue({...registration, scope:base, active:{scriptURL:base+'sw.js'}});
  return render(createElement(NotificationSettings, {startup:true, visible:false, open:vi.fn()}));
}

it('asks only on a click, enables the public alert preference and stops when installed', async () => {
  openDashboard();
  const enable = await screen.findByRole('button',{name:'Enable notifications'});
  expect(permission.requestPermission).not.toHaveBeenCalled();
  fireEvent.click(enable);
  await waitFor(()=>expect(localStorage.getItem('it-status-notices')).toBe('on'));
  expect(permission.requestPermission).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button',{name:'Enable notifications'})).toBeNull();
  expect(screen.getByRole('button',{name:'How to install'})).toBeEnabled();
  act(()=>{window.dispatchEvent(new Event('appinstalled'));});
  expect(screen.queryByLabelText('Device setup')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(manager.subscribe).not.toHaveBeenCalled();
});

it('uses the deferred install prompt once per offer and keeps incomplete setup on dismissal', async () => {
  openDashboard();
  const prompt = vi.fn(async()=>({outcome:'dismissed'}));
  const event = Object.assign(new Event('beforeinstallprompt',{cancelable:true}),{prompt});
  act(()=>{window.dispatchEvent(event);});
  expect(event.defaultPrevented).toBe(true);
  expect(prompt).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Install app'}));
  await screen.findByText(/Look for Install/);
  expect(prompt).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button',{name:'Install app'})).toBeNull();
  expect(permission.requestPermission).not.toHaveBeenCalled();
});

it('dismisses for one opening only, including a back-forward cache restoration', async () => {
  permission.permission = 'granted';
  const view = openDashboard(true);
  await screen.findByRole('button',{name:'Enable notifications'});
  const close = () => fireEvent.click(screen.getByRole('button',{name:'Remind me next time'}));
  close();
  expect(screen.queryByLabelText('Device setup')).toBeNull();
  act(()=>{window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
  expect(screen.getByLabelText('Device setup')).toBeVisible();
  close();
  view.unmount();
  openDashboard(true);
  fireEvent.click(await screen.findByRole('button',{name:'Enable notifications'}));
  expect(permission.requestPermission).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Device setup')).toBeNull();
});

it('offers only notifications for the installed PWA and reacts to unblocking in settings', async () => {
  permission.permission = 'denied';
  openDashboard(true);
  expect(screen.getByText(/Notifications are blocked/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'How to install'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Enable notifications'})).toBeNull();
  permission.permission = 'granted';
  act(()=>{window.dispatchEvent(new Event('focus'));});
  fireEvent.click(await screen.findByRole('button',{name:'Enable notifications'}));
  expect(screen.queryByLabelText('Device setup')).toBeNull();
  expect(permission.requestPermission).not.toHaveBeenCalled();
});

it.each(['iPhone','iPad','Macintosh'])('requires Home Screen launch first on %s', async ua => {
  const view = openDashboard(false, ua);
  if (ua === 'Macintosh') {
    Object.defineProperty(navigator,'maxTouchPoints',{value:5});
    view.rerender(createElement(NotificationSettings,{startup:true,visible:false,open:vi.fn()}));
  }
  expect(screen.getByText(/Share → Add to Home Screen/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Enable notifications'})).toBeNull();
  expect(permission.requestPermission).not.toHaveBeenCalled();
  view.unmount();
  openDashboard(true,ua);
  expect(await screen.findByRole('button',{name:'Enable notifications'})).toBeEnabled();
  expect(screen.queryByText(/Add to Home Screen/)).toBeNull();
});

it('keeps the dashboard usable without notification support', () => {
  vi.stubGlobal('Notification',undefined);
  openDashboard(false,'Linux Firefox');
  expect(screen.getByText(/supported browser and a secure connection/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'How to install'}));
  expect(screen.getByText(/Look for Install/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Enable notifications'})).toBeNull();
});

it('does not automatically subscribe when private push is missing', async () => {
  const open = vi.fn();
  permission.permission = 'granted';
  localStorage.setItem('it-status-notices','on');
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({publicKey:key,resourceAlerts:true})));
  render(createElement(NotificationSettings, {visible:false, startup:true, open}));
  fireEvent.click(await screen.findByRole('button',{name:'Set up Web Push'}));
  expect(open).toHaveBeenCalledOnce();
  expect(manager.subscribe).not.toHaveBeenCalled();
});

it('recognises this installation from a regular tab and ignores other apps', async () => {
  permission.permission = 'granted';
  localStorage.setItem('it-status-notices','on');
  const base = 'https://degsterin.github.io/IT-Notifier/';
  vi.stubEnv('BASE_URL','./');
  try {
    vi.stubGlobal('location',{origin:new URL(base).origin, href:base+'#history', hash:''});
    const lookup = vi.fn(async () => [{platform:'webapp',id:'https://degsterin.github.io/other/'}]);
    vi.stubGlobal('navigator',{userAgent:'Windows',serviceWorker:sw,getInstalledRelatedApps:lookup});
    const props = {startup:true, visible:false, open:vi.fn()};
    const view = render(createElement(NotificationSettings,props));
    await act(async()=>{});
    expect(screen.getByRole('button',{name:'How to install'})).toBeVisible();
    view.unmount();
    lookup.mockResolvedValue([{platform:'webapp',id:base}]);
    render(createElement(NotificationSettings,props));
    await waitFor(()=>expect(screen.queryByLabelText('Device setup')).toBeNull());
  } finally { vi.unstubAllEnvs(); }
});

it('keeps alerts off after a refusal and gives recovery guidance', async () => {
  permission.requestPermission.mockResolvedValueOnce('denied');
  openDashboard(true);
  fireEvent.click(await screen.findByRole('button',{name:'Enable notifications'}));
  expect(await screen.findByText(/Notifications are blocked/)).toBeVisible();
  expect(localStorage.getItem('it-status-notices')).toBe('off');
  expect(permission.requestPermission).toHaveBeenCalledOnce();
});

it('suppresses a VM in explicit maintenance, a baseline and a partial recovery',async()=>{
  localStorage.setItem('it-hyperv-maintenance',String(Date.now()+3600000));
  permission.permission = 'granted';
  localStorage.setItem('it-status-notices','on');
  const row = {at:Date.now(),status:'DOWN',host:'Host',name:'Service',detail:''};
  render(createElement(NotificationSettings,{visible:false,open:vi.fn(),changes:[
    {...row,key:'ubuntu-hyperv/mysql-exporter'}, {...row,baseline:true},
    {...row,status:'DEGRADED',previousStatus:'DOWN'},
  ]}));
  await act(async()=>{});
  expect(registration.showNotification).not.toHaveBeenCalled();
});

it('loads the matching private incident, saves categories and clears private state after logout',async()=>{
  const origin='https://fixture.home.arpa';
  vi.stubGlobal('location',{origin,hash:'#notification/'+id,pathname:'/',search:''});
  vi.stubEnv('VITE_PRIVATE_NOTIFICATIONS_ORIGIN',origin);
  vi.resetModules();
  try {
    const {NotificationSettings: PrivateSettings} = await import('../../NotificationSettings');
    const privateId = '09999999-aaaa-4444-8888-eeeebbbbbbbb';
    const requests: string[] = [];
    const post = vi.fn(async (url:string, options:RequestInit)=>{
      expect(options.credentials).toBe('same-origin');
      expect(options.cache).toBe('no-store');
      expect(url.startsWith(origin+'/api/v1/private/notifications/')).toBe(true);
      const action=url.split('/').pop()!;
      requests.push(action);
      const body=JSON.parse(String(options.body));
      if(action==='config') return Response.json({publicKey:key,deviceId:privateId,events:['incident.warning'],resourceAlerts:true});
      if(action==='device') return Response.json({device:null});
      if(action==='details') {
        expect(body).toEqual({id,deviceId:privateId});
        return Response.json({type:'incident.warning',description:'Warning',state:'accepted',
          incident:{name:'Private reading',host:'Internal host',at:1000,detail:'92%',status:'OPENED'}});
      }
      if(action==='categories') expect(body.events).toEqual([]);
      return Response.json({ok:true});
    });
    vi.stubGlobal('fetch',post);
    render(createElement(PrivateSettings,{visible:true,open:vi.fn()}));
    expect(await screen.findByText('Private reading')).toBeInTheDocument();
    expect(screen.getByText('92%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox',{name:'Warning'}));
    await screen.findByText('Notification categories saved.');
    fireEvent.click(screen.getByText('Sign out and stop deliveries'));
    await waitFor(()=>expect(screen.queryByText('Private reading')).not.toBeInTheDocument());
    expect(requests).toContain('logout');
    expect(localStorage.getItem(localIdKey)).toBeNull();
  } finally { vi.unstubAllEnvs(); vi.resetModules(); }
});

it('routes a local private notice using only its opaque reference and the installed scope',async()=>{
  const {fire,openWindow,matchAll}=serviceWorker(false);
  matchAll.mockResolvedValue([]);
  await fire('notificationclick',{notification:{close:vi.fn(),data:{noticeId:id,url:'https://foreign.invalid/'}}});
  expect(openWindow).toHaveBeenCalledWith('https://example.invalid/IT-Notifier/#incident/'+id);
});

it('uses the same service name, alert and Pulse badge for local and remote notifications across the entire catalogue',async()=>{
  const {fire,showNotification} = serviceWorker(false,{match:vi.fn(async()=>new Response('dark'))});
  const base = 'https://example.invalid/IT-Notifier/';
  for (const env of MONITORED_ENVIRONMENTS) for (const service of env.services) {
    const subject = alertSubject({key:env.id+'/'+service.id,at:1,name:'private',host:'private',status:'DOWN',detail:'private'})!;
    expect(subject.label).toBe(service.name);
    const icon = service.id==='mssql-server' ? 'sqlserver' : service.id==='docker-engine' ? 'docker' : service.id;
    for (const [type,severity] of [['incident.critical','CRITICAL'],['incident.warning','WARNING'],
      ['incident.resolved',null],['incident.escalated','CRITICAL']] as const) {
      const id = crypto.randomUUID();
      await fire('push',{data:{json:()=>({id,version:2,icon,type,severity})}});
      const {title,body} = notificationCopy(type,subject);
      expect(showNotification.mock.calls.at(-1)).toEqual([title,expect.objectContaining({
        body,icon:base+'notifications/dark/'+subject.brand+'.png',badge:base+'pwa-192x192.png',data:{id},
      })]);
    }
  }
});

it.each([
  ['windows-gpu','Dedicated GPU usage','windows'], ['windows-gpu-memory','Dedicated GPU memory','windows'],
  ['windows-gpu-integrated','Integrated GPU usage','windows'], ['windows-gpu-integrated-memory','Integrated GPU memory','windows'],
  ['docker-cpu','CPU usage','docker'], ['docker-disk','Disk usage','docker'], ['docker-memory','Memory usage','docker'],
  ['docker-traffic-in','Inbound traffic','docker'], ['docker-traffic-out','Outbound traffic','docker'],
])('renders a closed resource code %s once on a background retry', async (icon,label,brand)=>{
  const {fire,showNotification}=serviceWorker(false);
  const data={json:()=>({id,version:2,icon,type:'incident.warning',severity:'WARNING'})};
  await Promise.all([fire('push',{data}),fire('push',{data})]);
  expect(showNotification).toHaveBeenCalledOnce();
  expect(showNotification).toHaveBeenCalledWith(label+' — Warning',expect.objectContaining({
    icon:'https://example.invalid/IT-Notifier/notifications/'+brand+'.png',body:'Usage is above the warning threshold.',
  }));
});

it('keeps the catalogue label and service icon on a private resource recovery',async()=>{
  const subject=alertSubject({at:1,name:'Memory usage',host:'Windows 11 - Notebook',status:'RESOLVED',detail:'private'})!;
  expect(subject).toEqual({brand:'windows',label:'Memory usage',resource:true});
  const {fire,showNotification}=serviceWorker(false);
  await fire('push',{data:{json:()=>({id,version:2,icon:'windows-memory',type:'incident.resolved',severity:null})}});
  expect(showNotification.mock.calls[0]).toEqual(['Memory usage — Recovery',expect.objectContaining({
    body:'Usage is back within limits.',icon:expect.stringMatching(/notifications\/windows.png$/),badge:expect.stringMatching(/pwa-192x192.png$/),
  })]);
});

it('keeps a partial recovery quiet and alerts on Hyper-V by default',()=>{
  const row={at:1,name:'private',host:'private',detail:'private',status:'DEGRADED',previousStatus:'DOWN'};
  expect(foregroundBatch([row])?.tone).toBeNull();
  expect(foregroundBatch([{...row,key:'ubuntu-hyperv/mysql',status:'DOWN'}])?.tone).toBe('incident.critical');
  expect(foregroundBatch([{...row,previousStatus:'DEGRADED',status:'DOWN'}])?.tone).toBe('incident.escalated');
});

function foreground() {
  const origin = 'https://it-notifier.degsterin.com';
  vi.stubGlobal('location', {origin, hash:''});
  permission.permission = 'granted';
  localStorage.setItem('it-status-notices','on');
  const worker = {...registration, scope:origin+'/', active:{scriptURL:origin+'/sw.js'}};
  sw.getRegistration.mockResolvedValue(worker);
  const props = {visible:false, open:vi.fn(), navigate:vi.fn(), onNotified:vi.fn(), connected:true};
  const view = render(createElement(NotificationSettings,props));
  const change = (status:string, previousStatus:string, at = Date.now()) =>
    view.rerender(createElement(NotificationSettings,{...props,
      changes:[{status, previousStatus, at, host:'hidden host', name:'hidden service', detail:''}]}));
  return {change, worker, ...props, view};
}

it.each([
  ['UP','DOWN','Service unavailable',[880,880,880]],
  ['UP','DEGRADED','Service degraded',[660,660]],
  ['DEGRADED','DOWN','Service unavailable',[523,659,880]],
  ['DOWN','UP','Service recovered',[659,523]],
  ['DEGRADED','UP','Service recovered',[659,523]],
  ['DOWN','DEGRADED','Service partially recovered',[]],
] as const)('presents %s to %s with the appropriate foreground channels',async (from,to,title,tones)=>{
  const {oscillators} = audioFixture();
  const {view,change,navigate,onNotified} = foreground();
  await act(async()=>view.rerender(createElement(NotificationSettings,{visible:true,open:vi.fn()})));
  await act(async()=>fireEvent.click(screen.getByRole('checkbox',{name:'Enable sound'})));
  await act(async()=>change(to,from));
  expect(screen.getByText(title)).toBeVisible();
  expect(screen.queryByText(/hidden host|hidden service/)).not.toBeInTheDocument();
  expect(oscillators.map(o=>o.frequency.value)).toEqual(tones);
  expect(registration.showNotification).toHaveBeenCalledTimes(tones.length ? 1 : 0);
  expect(onNotified).toHaveBeenCalledTimes(tones.length ? 1 : 0);
  fireEvent.click(screen.getByText(to==='UP'?'View history':'View alerts'));
  expect(navigate).toHaveBeenCalledWith(to==='UP'?'history':'alerts');
  expect(screen.queryByText(title)).not.toBeInTheDocument();
});

it('keeps the ten-second visual cue and resumes sound even when notifications are denied',async()=>{
  vi.useFakeTimers();
  try {
    const {resume} = audioFixture('suspended');
    localStorage.setItem('it-notifier-sound','on');
    const {change} = foreground();
    permission.permission = 'denied';
    await act(async()=>change('DOWN','UP'));
    await act(async()=>fireEvent.click(screen.getByText('Resume sound')));
    expect(resume).toHaveBeenCalledOnce();
    expect(registration.showNotification).not.toHaveBeenCalled();
    expect(permission.requestPermission).not.toHaveBeenCalled();
    act(()=>vi.advanceTimersByTime(9999));
    expect(screen.getByText('Service unavailable')).toBeVisible();
    act(()=>vi.advanceTimersByTime(1));
    expect(screen.queryByText('Service unavailable')).not.toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

it.each(['ready','missing','hidden','disabled','revoked','expired'] as const)(
  'rechecks the worker once subject to visibility, preference, freshness and permission (%s)',async mode=>{
    vi.useFakeTimers();
    try {
      const {change,worker,onNotified} = foreground();
      sw.getRegistration.mockResolvedValue(undefined as never);
      await act(async()=>change('UP','DOWN',Date.now()-(mode==='expired'?44000:0)));
      expect(onNotified).not.toHaveBeenCalled();
      if (mode !== 'missing') sw.getRegistration.mockResolvedValue(worker);
      if (mode === 'hidden') {
        vi.spyOn(document,'hidden','get').mockReturnValue(true);
        fireEvent(document,new Event('visibilitychange'));
      }
      if (mode === 'disabled') {
        localStorage.setItem('it-status-notices','off');
        act(()=>window.dispatchEvent(new StorageEvent('storage',{key:'it-status-notices'})));
      }
      if (mode === 'revoked') permission.permission = 'denied';
      await act(async()=>vi.advanceTimersByTimeAsync(3000));
      expect(registration.showNotification).toHaveBeenCalledTimes(mode==='ready'?1:0);
      expect(onNotified).toHaveBeenCalledTimes(mode==='ready'?1:0);
      if (mode==='missing') expect(screen.getByText(/System notification unavailable/)).toBeVisible();
    } finally { vi.useRealTimers(); }
  });

it('shows a failed request without retrying permission errors or recording acceptance',async()=>{
  const {change,onNotified} = foreground();
  registration.showNotification.mockRejectedValueOnce(new DOMException('Blocked','NotAllowedError'));
  await act(async()=>change('DOWN','UP'));
  expect(screen.getByText('Service unavailable')).toBeVisible();
  expect(screen.getByText(/System notification unavailable/)).toBeVisible();
  expect(onNotified).not.toHaveBeenCalled();
  expect(registration.showNotification).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByLabelText('Dismiss monitoring update'));
  expect(screen.queryByLabelText('Monitoring update')).not.toBeInTheDocument();
});

it('reports receipts only to the protected installation, independently of page visibility',async()=>{
  for (const privateSite of [false,true]) {
    const {fire,acknowledge} = serviceWorker(false,undefined,privateSite);
    await fire('push',{data:{json:()=>({id,version:2,icon:'loki',type:'incident.critical',severity:'CRITICAL'})}});
    await fire('notificationclick',{notification:{data:{id},close:vi.fn()}});
    if (!privateSite) {
      expect(acknowledge).not.toHaveBeenCalled();
      continue;
    }
    expect(acknowledge.mock.calls.map(([url,request])=>{
      expect(url).toBe('https://alerts.home.arpa/api/v1/private/notifications/receipt');
      expect(request).toMatchObject({credentials:'same-origin',redirect:'error',cache:'no-store'});
      return JSON.parse(String(request.body));
    })).toEqual(['received','requested','clicked'].map(stage=>({id,stage})));
  }
});
