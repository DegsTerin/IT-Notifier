import { useCallback, useEffect, useState } from 'react';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';

export default function TauriDesktopSettings() {
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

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
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Desktop settings could not be loaded.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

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
