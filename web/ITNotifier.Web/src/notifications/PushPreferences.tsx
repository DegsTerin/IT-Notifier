import { useCallback, useEffect, useState } from 'react';
import {
  deletePushSubscription,
  getPushConfiguration,
  getPushSubscriptionCount,
  getPushNotificationPreferences,
  savePushNotificationPreferences,
  savePushSubscription,
  type PushConfiguration,
  type PushNotificationPreferences,
} from '../api/client';

const defaultNotificationPreferences: PushNotificationPreferences = {
  criticalEnabled: true,
  warningEnabled: true,
  informationEnabled: true,
  incidentRecoveryEnabled: true,
  sourceHealthEnabled: true,
};

function decodeApplicationServerKey(value: string): Uint8Array {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = window.atob(padded);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

export default function PushPreferences() {
  const [configuration, setConfiguration] = useState<PushConfiguration | null>(null);
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [count, setCount] = useState<number | null>(null);
  const [preferences, setPreferences] = useState<PushNotificationPreferences>(defaultNotificationPreferences);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    const browserSupported = 'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window;
    setSupported(browserSupported);

    if (!browserSupported) {
      setPermission('unsupported');
      setBusy(false);
      return;
    }

    setPermission(Notification.permission);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      setSubscribed(Boolean(subscription));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The local push subscription could not be read.');
    }

    try {
      const config = await getPushConfiguration();
      setConfiguration(config);
      if (config.enabled) {
        const [result, savedPreferences] = await Promise.all([
          getPushSubscriptionCount(),
          getPushNotificationPreferences(),
        ]);
        setCount(result.count);
        setPreferences(savedPreferences);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Push notification status could not be loaded.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const enable = async () => {
    setBusy(true);
    setError('');
    let createdSubscription: PushSubscription | null = null;
    try {
      if (!configuration?.enabled || !configuration.publicKey)
        throw new Error('Web Push is not configured on the backend.');

      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== 'granted')
        throw new Error(result === 'denied'
          ? 'Notification permission was denied. Change it in the browser or operating system settings.'
          : 'Notification permission was not granted.');

      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(configuration.publicKey) as BufferSource,
        });
        createdSubscription = subscription;
      }

      await savePushSubscription(subscription);
      setSubscribed(true);
      const resultCount = await getPushSubscriptionCount();
      setCount(resultCount.count);
    } catch (cause) {
      if (createdSubscription)
        await createdSubscription.unsubscribe().catch(() => false);
      setError(cause instanceof Error ? cause.message : 'Push notifications could not be enabled.');
    } finally {
      setBusy(false);
    }
  };

  const updatePreference = async (
    key: keyof PushNotificationPreferences,
    checked: boolean,
  ) => {
    const previous = preferences;
    const next = { ...previous, [key]: checked };
    setPreferences(next);
    setSavingPreferences(true);
    setError('');
    try {
      await savePushNotificationPreferences(next);
    } catch (cause) {
      setPreferences(previous);
      setError(cause instanceof Error ? cause.message : 'Notification preferences could not be saved.');
    } finally {
      setSavingPreferences(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setError('');
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await subscription.unsubscribe();
        setSubscribed(false);
        if (configuration?.enabled) {
          await deletePushSubscription(subscription.endpoint);
          const result = await getPushSubscriptionCount();
          setCount(result.count);
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Push notifications could not be disabled.');
    } finally {
      setBusy(false);
    }
  };

  return <article className="detail-panel push-preferences">
    <span className="field-label">MOBILE AND BROWSER ALERTS</span>
    <h2>Push notifications</h2>
    <p>Receive incident and monitoring-source alerts when the PWA is not open. Delivery depends on browser and operating-system support.</p>
    <div className="setting-row">
      <span>Browser support</span>
      <strong>{supported ? 'Available' : 'Not supported'}</strong>
    </div>
    <div className="setting-row">
      <span>Permission</span>
      <strong>{permission === 'unsupported' ? 'Unsupported' : permission}</strong>
    </div>
    <div className="setting-row">
      <span>Registered devices for this account</span>
      <strong>{count === null ? '—' : count}</strong>
    </div>
    {error && <p className="push-preferences-error" role="alert">{error}</p>}
    {!configuration?.enabled && !busy && <p className="push-preferences-hint">The backend has not been configured with VAPID keys and subscription encryption.</p>}
    {configuration?.enabled && <div className="push-preference-list">
      <p>Account-wide filters apply to all registered devices.</p>
      <label className="push-preference-row"><span>Critical incidents</span><input type="checkbox" checked={preferences.criticalEnabled} disabled={busy || savingPreferences} onChange={event => void updatePreference('criticalEnabled', event.target.checked)} /></label>
      <label className="push-preference-row"><span>Warning incidents</span><input type="checkbox" checked={preferences.warningEnabled} disabled={busy || savingPreferences} onChange={event => void updatePreference('warningEnabled', event.target.checked)} /></label>
      <label className="push-preference-row"><span>Informational events</span><input type="checkbox" checked={preferences.informationEnabled} disabled={busy || savingPreferences} onChange={event => void updatePreference('informationEnabled', event.target.checked)} /></label>
      <label className="push-preference-row"><span>Incident recoveries</span><input type="checkbox" checked={preferences.incidentRecoveryEnabled} disabled={busy || savingPreferences} onChange={event => void updatePreference('incidentRecoveryEnabled', event.target.checked)} /></label>
      <label className="push-preference-row"><span>Monitoring source outages and recoveries</span><input type="checkbox" checked={preferences.sourceHealthEnabled} disabled={busy || savingPreferences} onChange={event => void updatePreference('sourceHealthEnabled', event.target.checked)} /></label>
    </div>}
    <div className="push-preferences-actions">
      {subscribed
        ? <button type="button" className="settings-action secondary" onClick={() => void disable()} disabled={busy}>Disable on this device</button>
        : <button type="button" className="settings-action" onClick={() => void enable()} disabled={busy || !supported || !configuration?.enabled}>Enable on this device</button>}
      <button type="button" className="settings-action secondary" onClick={() => { setBusy(true); void refresh(); }} disabled={busy}>Refresh status</button>
    </div>
  </article>;
}
