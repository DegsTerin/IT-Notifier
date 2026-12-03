import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  getPushNotificationPreferences,
  isMonitoringApiConfigured,
  savePushNotificationPreferences,
  type PushNotificationPreferences,
} from '../api/client';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';

const defaultNotificationPreferences: PushNotificationPreferences = {
  criticalEnabled: true,
  warningEnabled: true,
  informationEnabled: true,
  incidentRecoveryEnabled: true,
  sourceHealthEnabled: true,
};

type WindowsSystemSound = 'Asterisk' | 'Beep' | 'Exclamation' | 'Hand' | 'Question';

interface DesktopSoundPreferences {
  soundsEnabled: boolean;
  criticalSound: WindowsSystemSound;
  warningSound: WindowsSystemSound;
  recoverySound: WindowsSystemSound;
  recoverySoundEnabled: boolean;
}

const defaultSoundPreferences: DesktopSoundPreferences = {
  soundsEnabled: true,
  criticalSound: 'Hand',
  warningSound: 'Exclamation',
  recoverySound: 'Asterisk',
  recoverySoundEnabled: false,
};

const soundOptions: WindowsSystemSound[] = [
  'Asterisk', 'Beep', 'Exclamation', 'Hand', 'Question',
];

function readSoundPreferences(): DesktopSoundPreferences {
  try {
    const value = window.localStorage.getItem('itnotifier.desktopSoundPreferences');
    if (!value)
      return defaultSoundPreferences;
    const parsed = JSON.parse(value) as Partial<DesktopSoundPreferences>;
    if (typeof parsed.soundsEnabled !== 'boolean' ||
        typeof parsed.recoverySoundEnabled !== 'boolean' ||
        !soundOptions.includes(parsed.criticalSound as WindowsSystemSound) ||
        !soundOptions.includes(parsed.warningSound as WindowsSystemSound) ||
        !soundOptions.includes(parsed.recoverySound as WindowsSystemSound))
      return defaultSoundPreferences;
    return parsed as DesktopSoundPreferences;
  } catch {
    return defaultSoundPreferences;
  }
}

function readCachedNotificationPreferences(): PushNotificationPreferences {
  try {
    const value = window.localStorage.getItem('itnotifier.notificationPreferences');
    if (!value)
      return defaultNotificationPreferences;
    const parsed = JSON.parse(value) as Partial<PushNotificationPreferences>;
    if (typeof parsed.criticalEnabled !== 'boolean' ||
        typeof parsed.warningEnabled !== 'boolean' ||
        typeof parsed.informationEnabled !== 'boolean' ||
        typeof parsed.incidentRecoveryEnabled !== 'boolean' ||
        typeof parsed.sourceHealthEnabled !== 'boolean')
      return defaultNotificationPreferences;
    return parsed as PushNotificationPreferences;
  } catch {
    return defaultNotificationPreferences;
  }
}

export default function TauriDesktopSettings() {
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [preferences, setPreferences] = useState<PushNotificationPreferences>(readCachedNotificationPreferences());
  const [soundPreferences, setSoundPreferences] = useState<DesktopSoundPreferences>(readSoundPreferences());
  const [apiBaseUrl, setApiBaseUrl] = useState(() =>
    window.localStorage.getItem('itnotifier.apiBaseUrl') || import.meta.env.VITE_API_BASE_URL || '');
  const [oidcAuthority, setOidcAuthority] = useState(() =>
    window.localStorage.getItem('itnotifier.oidcAuthority') || import.meta.env.VITE_OIDC_AUTHORITY || '');
  const [oidcClientId, setOidcClientId] = useState(() =>
    window.localStorage.getItem('itnotifier.oidcClientId') || import.meta.env.VITE_OIDC_CLIENT_ID || '');
  const [oidcScope, setOidcScope] = useState(() =>
    window.localStorage.getItem('itnotifier.oidcScope') || import.meta.env.VITE_OIDC_SCOPE || 'openid profile email');

  const refresh = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const [permission, autostart] = await Promise.all([
        isPermissionGranted(),
        isEnabled(),
      ]);
      setNotificationsEnabled(permission);
      setAutostartEnabled(autostart);
      if (isMonitoringApiConfigured) {
        try {
          const saved = await getPushNotificationPreferences();
          setPreferences(saved);
          window.localStorage.setItem('itnotifier.notificationPreferences', JSON.stringify(saved));
        } catch {
          setPreferences(readCachedNotificationPreferences());
        }
      } else {
        setPreferences(readCachedNotificationPreferences());
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Desktop settings could not be loaded.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const updateNotificationPreference = async (
    key: keyof PushNotificationPreferences,
    checked: boolean,
  ) => {
    const previous = preferences;
    const next = { ...previous, [key]: checked };
    setPreferences(next);
    setSavingPreferences(true);
    setError('');

    try {
      window.localStorage.setItem('itnotifier.notificationPreferences', JSON.stringify(next));
      if (isMonitoringApiConfigured)
        await savePushNotificationPreferences(next);
      else
        setError('These preferences are stored on this device only. Configure the backend to sync them across devices.');
    } catch (cause) {
      setPreferences(previous);
      window.localStorage.setItem('itnotifier.notificationPreferences', JSON.stringify(previous));
      setError(cause instanceof Error
        ? cause.message
        : 'Notification preferences could not be saved to the backend.');
    } finally {
      setSavingPreferences(false);
    }
  };

  const saveConnectionSettings = () => {
    setError('');
    try {
      const apiValue = apiBaseUrl.trim();
      if (apiValue) {
        const apiUrl = new URL(apiValue);
        const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(apiUrl.hostname) || apiUrl.hostname.endsWith('.localhost');
        if (!['http:', 'https:'].includes(apiUrl.protocol) ||
            apiUrl.username ||
            apiUrl.password ||
            apiUrl.pathname !== '/' ||
            apiUrl.search ||
            apiUrl.hash) {
          throw new Error('Enter an API origin such as https://monitoring.example.com:5443. Do not add /api/v1.');
        }
        if (!isLoopback && apiUrl.protocol !== 'https:')
          throw new Error('Remote API endpoints must use HTTPS.');
      }

      const authorityValue = oidcAuthority.trim();
      const clientValue = oidcClientId.trim();
      if (Boolean(authorityValue) !== Boolean(clientValue))
        throw new Error('Configure both the OIDC issuer and client ID, or leave both empty.');

      if (authorityValue) {
        const authorityUrl = new URL(authorityValue);
        if (authorityUrl.protocol !== 'https:' || authorityUrl.username || authorityUrl.password)
          throw new Error('The OIDC issuer must be an HTTPS URL without credentials.');
      }

      if (apiValue) {
        const parsedApi = new URL(apiValue);
        const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsedApi.hostname) || parsedApi.hostname.endsWith('.localhost');
        if (!isLoopback && !authorityValue)
          throw new Error('Remote API endpoints require OIDC issuer and client ID settings.');
      }

      const values: Record<string, string> = {
        'itnotifier.apiBaseUrl': apiValue,
        'itnotifier.oidcAuthority': authorityValue,
        'itnotifier.oidcClientId': clientValue,
        'itnotifier.oidcScope': oidcScope.trim(),
      };
      for (const [key, value] of Object.entries(values)) {
        if (value)
          localStorage.setItem(key, value);
        else
          localStorage.removeItem(key);
      }

      window.location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Connection settings could not be saved.');
    }
  };

  const updateSoundPreference = <K extends keyof DesktopSoundPreferences>(
    key: K,
    value: DesktopSoundPreferences[K],
  ) => {
    const next = { ...soundPreferences, [key]: value };
    setSoundPreferences(next);
    try {
      window.localStorage.setItem('itnotifier.desktopSoundPreferences', JSON.stringify(next));
    } catch {
      setError('Sound preferences could not be saved on this device.');
    }
  };

  const testSystemSound = async (sound: WindowsSystemSound) => {
    setError('');
    try {
      await invoke('play_system_sound', { sound });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The Windows system sound could not be played.');
    }
  };

  const enableNotifications = async () => {
    setBusy(true);
    setError('');
    try {
      const permission = await requestPermission();
      setNotificationsEnabled(permission === 'granted');
      if (permission !== 'granted')
        throw new Error('Windows notification permission was not granted.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Native notifications could not be enabled.');
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    setError('');
    try {
      if (!await isPermissionGranted()) {
        const permission = await requestPermission();
        if (permission !== 'granted')
          throw new Error('Windows notification permission was not granted.');
        setNotificationsEnabled(true);
      }

      sendNotification({
        title: 'IT-Notifier',
        body: 'Native Windows notifications are ready.',
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The test notification could not be sent.');
    } finally {
      setBusy(false);
    }
  };

  const updateAutostart = async (enabled: boolean) => {
    setBusy(true);
    setError('');
    try {
      if (enabled)
        await enable();
      else
        await disable();
      setAutostartEnabled(enabled);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The startup setting could not be changed.');
    } finally {
      setBusy(false);
    }
  };

  return <article className="detail-panel push-preferences">
    <span className="field-label">WINDOWS DESKTOP INTEGRATION</span>
    <h2>Native notifications and startup</h2>
    <p>Use Windows notifications and keep IT-Notifier available in the system tray.</p>
    <div className="desktop-connection-settings">
      <span className="field-label">BACKEND CONNECTION</span>
      <label className="desktop-connection-field">API base URL<input type="url" value={apiBaseUrl} onChange={event => setApiBaseUrl(event.target.value)} placeholder="https://localhost:5443" autoComplete="url" /></label>
      <span className="field-label">OPENID CONNECT</span>
      <label className="desktop-connection-field">Issuer URL<input type="url" value={oidcAuthority} onChange={event => setOidcAuthority(event.target.value)} placeholder="https://identity.example.com/" autoComplete="url" /></label>
      <label className="desktop-connection-field">Public client ID<input type="text" value={oidcClientId} onChange={event => setOidcClientId(event.target.value)} placeholder="IT-Notifier desktop client" autoComplete="off" /></label>
      <label className="desktop-connection-field">Scopes<input type="text" value={oidcScope} onChange={event => setOidcScope(event.target.value)} placeholder="openid profile email" autoComplete="off" /></label>
      <p className="push-preferences-hint">The API URL must be an origin without /api/v1. Use HTTPS for remote endpoints. The desktop redirect URI is it-notifier://auth/callback.</p>
      <button type="button" className="settings-action" onClick={saveConnectionSettings} disabled={busy}>Save connection settings</button>
    </div>
    <div className="push-preference-list desktop-native-preferences">
      <p>These account-wide filters apply to native Windows alerts and Web Push notifications.</p>
      <label className="push-preference-row"><span>Critical incidents</span><input type="checkbox" checked={preferences.criticalEnabled} disabled={busy || savingPreferences} onChange={event => void updateNotificationPreference('criticalEnabled', event.target.checked)} /></label>
      <label className="push-preference-row"><span>Warning incidents</span><input type="checkbox" checked={preferences.warningEnabled} disabled={busy || savingPreferences} onChange={event => void updateNotificationPreference('warningEnabled', event.target.checked)} /></label>
      <label className="push-preference-row"><span>Informational events</span><input type="checkbox" checked={preferences.informationEnabled} disabled={busy || savingPreferences} onChange={event => void updateNotificationPreference('informationEnabled', event.target.checked)} /></label>
      <label className="push-preference-row"><span>Incident recoveries</span><input type="checkbox" checked={preferences.incidentRecoveryEnabled} disabled={busy || savingPreferences} onChange={event => void updateNotificationPreference('incidentRecoveryEnabled', event.target.checked)} /></label>
      <label className="push-preference-row"><span>Monitoring source outages and recoveries</span><input type="checkbox" checked={preferences.sourceHealthEnabled} disabled={busy || savingPreferences} onChange={event => void updateNotificationPreference('sourceHealthEnabled', event.target.checked)} /></label>
    </div>
    <div className="desktop-sound-settings">
      <span className="field-label">WINDOWS SYSTEM SOUNDS</span>
      <p>Sound preferences are stored on this Windows device. Windows notification settings and Do Not Disturb can still affect playback.</p>
      <label className="push-preference-row"><span>Enable alert sounds</span><input type="checkbox" checked={soundPreferences.soundsEnabled} onChange={event => updateSoundPreference('soundsEnabled', event.target.checked)} /></label>
      <label className="desktop-connection-field">Critical alert sound
        <span className="desktop-sound-control"><select value={soundPreferences.criticalSound} onChange={event => updateSoundPreference('criticalSound', event.target.value as WindowsSystemSound)}>{soundOptions.map(sound => <option key={sound} value={sound}>{sound}</option>)}</select><button type="button" className="settings-action secondary" onClick={() => void testSystemSound(soundPreferences.criticalSound)}>Test</button></span>
      </label>
      <label className="desktop-connection-field">Warning alert sound
        <span className="desktop-sound-control"><select value={soundPreferences.warningSound} onChange={event => updateSoundPreference('warningSound', event.target.value as WindowsSystemSound)}>{soundOptions.map(sound => <option key={sound} value={sound}>{sound}</option>)}</select><button type="button" className="settings-action secondary" onClick={() => void testSystemSound(soundPreferences.warningSound)}>Test</button></span>
      </label>
      <label className="push-preference-row"><span>Play a sound for recoveries</span><input type="checkbox" checked={soundPreferences.recoverySoundEnabled} onChange={event => updateSoundPreference('recoverySoundEnabled', event.target.checked)} /></label>
      <label className="desktop-connection-field">Recovery sound
        <span className="desktop-sound-control"><select value={soundPreferences.recoverySound} onChange={event => updateSoundPreference('recoverySound', event.target.value as WindowsSystemSound)}>{soundOptions.map(sound => <option key={sound} value={sound}>{sound}</option>)}</select><button type="button" className="settings-action secondary" onClick={() => void testSystemSound(soundPreferences.recoverySound)}>Test</button></span>
      </label>
    </div>
    <div className="setting-row">
      <span>Native notification permission</span>
      <strong>{notificationsEnabled ? 'Granted' : 'Not granted'}</strong>
    </div>
    <div className="setting-row">
      <span>Start with Windows</span>
      <label className="push-preference-row"><span className="visually-hidden">Start IT-Notifier with Windows</span><input type="checkbox" checked={autostartEnabled} disabled={busy} onChange={event => void updateAutostart(event.target.checked)} /></label>
    </div>
    {error && <p className="push-preferences-error" role="alert">{error}</p>}
    <div className="push-preferences-actions">
      {!notificationsEnabled && <button type="button" className="settings-action" onClick={() => void enableNotifications()} disabled={busy}>Enable notifications</button>}
      <button type="button" className="settings-action secondary" onClick={() => void sendTest()} disabled={busy}>Send test notification</button>
      <button type="button" className="settings-action secondary" onClick={() => void refresh()} disabled={busy}>Refresh status</button>
    </div>
    <p className="push-preferences-hint">Notifications are generated while the desktop application is running. Background delivery after the application exits requires a separate Windows service integration.</p>
  </article>;
}
