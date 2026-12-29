import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { appRegistration, registerDevice, localIdKey, notifications, notificationTarget } from '../../services/notification-client';
import { NotificationSettings } from '../../NotificationSettings';
import { alertAudio } from '../../services/alert-audio';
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
const registration = { scope, active: { scriptURL: scope + 'sw.js' }, pushManager: manager, showNotification: vi.fn(async () => {}) };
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
  fireEvent.click(screen.getByText('Disable notifications'));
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
  await waitFor(() => expect(screen.getByText('Enable notifications')).toBeEnabled());
  expect(screen.queryByText(/sign in|sign out|GitHub/i)).not.toBeInTheDocument();
  expect(permission.requestPermission).not.toHaveBeenCalled();
  for (const [url, init] of vi.mocked(fetch).mock.calls) {
    expect(url).toBe('http://127.0.0.1:41838/api/v1/notifications/config');
    expect(init?.credentials).toBe('omit');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
  }
});

function serviceWorker(visible = true) {
  const scope = 'https://example.invalid/IT-Notifier/';
  const callbacks: Record<string, (event: unknown) => void> = {};
  const showNotification = vi.fn(async (_title: string, _options: NotificationOptions) => { });
  const openWindow = vi.fn();
  const client = { url: scope, focus: vi.fn(), focused: true, visibilityState: visible ? 'visible' : 'hidden', postMessage: vi.fn() };
  const other = { ...client, focused: false, postMessage: vi.fn() };
  const matchAll = vi.fn(async () => [other, client]);
  new Function('self', worker)({
    registration: { scope, showNotification }, clients: { matchAll, openWindow },
    addEventListener: (name: string, handler: (event: unknown) => void) => { callbacks[name] = handler; }
  });
  function fire(name: string, event: object) {
    let work: Promise<void> | undefined;
    callbacks[name]({ ...event, waitUntil: (p: Promise<void>) => { work = p; } });
    return work!;
  }
  return { fire, showNotification, client, other, openWindow, matchAll };
}

it('displays immediately, strips private fields and sounds only one foreground window per ID', async () => {
  const { fire, showNotification, client, other } = serviceWorker();
  const event = { data: { json: () => ({ version: 1, type: 'incident.critical', id, severity: 'CRITICAL' }) } };
  const first = fire('push', event);
  expect(showNotification).toHaveBeenCalledOnce();
  await first;
  await fire('push', event);
  expect(showNotification.mock.calls[0]).toEqual(['Critical incident', expect.objectContaining({ tag: 'it-notifier-' + id })]);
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
  fireEvent.click(local);
  await screen.findByText(/No push was sent/);
  expect(permission.requestPermission).toHaveBeenCalledOnce();
  expect(registration.showNotification).toHaveBeenCalledWith('IT-Notifier · Local test',
    expect.objectContaining({ icon: base + 'pwa-192x192.png' }));
  expect(fetch).not.toHaveBeenCalled();
  expect(manager.subscribe).not.toHaveBeenCalled();
  expect(screen.queryByText('Send test notification')).not.toBeInTheDocument();
  expect(screen.queryByText('Enable notifications')).not.toBeInTheDocument();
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
  fireEvent.change(screen.getByRole('combobox'), { target: { value: pattern } });
  expect(oscillators).toHaveLength(0);
  expect(permission.requestPermission).not.toHaveBeenCalled();
  fireEvent.click(simulate);
  await screen.findByText(/simulation requested/);
  expect(permission.requestPermission).toHaveBeenCalledOnce();
  expect(registration.showNotification).toHaveBeenCalledOnce();
  expect(registration.showNotification).toHaveBeenCalledWith('IT-Notifier · Test · ' + label,
    expect.objectContaining({ body: 'Local alert simulation on this device.' }));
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

it('keeps sound controls independent of notification support', () => {
  vi.stubGlobal('Notification', undefined);
  vi.stubGlobal('AudioContext', class {});
  render(createElement(NotificationSettings, { visible: true, open: vi.fn() }));
  expect(screen.getByText('Test local notification')).toBeDisabled();
  expect(screen.getByText('Enable notifications')).toBeDisabled();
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
  fireEvent.click(screen.getByText('Disable notifications'));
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
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'source.recovered' } });
  expect(oscillators).toHaveLength(0);
  fireEvent.click(screen.getByText('Test sound'));
  await waitFor(() => expect(oscillators).toHaveLength(1));
  expect(oscillators[0].frequency.value).toBe(784);
  fireEvent.change(volume, { target: { value: '40' } });
  expect(gains[0].setTargetAtTime).toHaveBeenCalledWith(0.048, 0, 0.01);
  expect(localStorage.getItem('it-notifier-volume')).toBe('40');
  const toggle = screen.getByRole('checkbox');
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
  ['incident.warning', 'WARNING', 'Warning incident'],
  ['incident.critical', 'CRITICAL', 'Critical incident'],
  ['incident.escalated', 'CRITICAL', 'Incident escalated · Critical'],
  ['incident.resolved', null, 'Incident resolved'],
  ['source.unavailable', null, 'Monitoring source unavailable'],
  ['source.recovered', null, 'Monitoring source recovered'],
  ['test', null, 'IT-Notifier test notification'],
])('shows only the approved title and scoped icon for %s', async (type, severity, title) => {
  const { fire, showNotification } = serviceWorker(false);
  await fire('push', { data: { json: () => ({ id, version: 1, type, severity }) } });
  expect(showNotification.mock.calls[0]).toEqual([title, {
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
