import { useEffect, useLayoutEffect, useState } from 'react';
import { Icon } from './Icon';
import { appleMobile, needsInstallation, runningAsApp } from './services/notification-client';

interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
type RelatedApp = { platform: string; url?: string; id?: string };

async function installedHere() {
  const browser = navigator as Navigator & { getInstalledRelatedApps?(): Promise<RelatedApp[]> };
  if (!browser.getInstalledRelatedApps) return false;
  const base = new URL(import.meta.env.BASE_URL, location.href);
  const manifest = new URL('manifest.webmanifest', base);
  const apps = await browser.getInstalledRelatedApps();
  return apps.some(app => app.platform === 'webapp' &&
    (app.id === base.href || app.url === manifest.href));
}

function installHelp() {
  if (/Android/.test(navigator.userAgent)) {
    return 'Open the browser menu and choose Install app or Add to Home screen. If neither appears, try Chrome.';
  }
  if (/Macintosh/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent)) {
    return 'In Safari, choose File → Add to Dock. If unavailable, try Chrome or Edge.';
  }
  return 'Look for Install in the address bar or browser menu. If unavailable, try Chrome or Edge. Already installed? Open IT-Notifier from your apps.';
}

interface Props {
  permission: string;
  alertsOn: boolean;
  ready: boolean;
  busy: boolean;
  error: string;
  onEnable: () => void;
  onPushSetup?: () => void;
}

export function StartupPrompt({permission, alertsOn, ready, busy, error, onEnable, onPushSetup}: Props) {
  const [installed, setInstalled] = useState(runningAsApp);
  const [offer, setOffer] = useState<InstallEvent>();
  const [installing, setInstalling] = useState(false);
  const [help, setHelp] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const apple = needsInstallation();
  const [workerDelayed, setWorkerDelayed] = useState(false);
  const waiting = !apple && !ready && (permission === 'default' || permission === 'granted');

  useEffect(() => {
    if (!waiting) { setWorkerDelayed(false); return; }
    const timer = window.setTimeout(() => setWorkerDelayed(true), 8000);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  useLayoutEffect(() => {
    const available = (event: Event) => {
      if (typeof (event as InstallEvent).prompt !== 'function') return;
      event.preventDefault();
      setOffer(event as InstallEvent);
      setInstalled(false);
    };
    const complete = () => { setInstalled(true); setOffer(undefined); };
    window.addEventListener('beforeinstallprompt', available);
    window.addEventListener('appinstalled', complete);
    return () => {
      window.removeEventListener('beforeinstallprompt', available);
      window.removeEventListener('appinstalled', complete);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const detect = () => {
      if (runningAsApp()) setInstalled(true);
      else if (!apple) void installedHere().then(found => {
        if (found && !cancelled) setInstalled(true);
      }).catch(() => { /* The browser may not disclose installed apps. */ });
    };
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setDismissed(false);
      setHelp(false);
      detect();
    };
    detect();
    window.addEventListener('pageshow', restore);
    return () => { cancelled = true; window.removeEventListener('pageshow', restore); };
  }, [apple]);

  async function install() {
    if (!offer) { setHelp(!help); return; }
    setOffer(undefined);
    setInstalling(true);
    try {
      const result = await offer.prompt();
      if (result.outcome === 'accepted') setInstalled(true);
      else setHelp(true);
    } catch {
      setHelp(true);
    } finally {
      setInstalling(false);
    }
  }

  const delayed = waiting && workerDelayed;
  const needsAlerts = !alertsOn || permission !== 'granted' || delayed;
  const showInstall = !installed || apple;
  const blocked = permission === 'denied';
  const unsupported = permission === 'unsupported';
  const push = !needsAlerts && onPushSetup;
  if (dismissed || (!showInstall && !needsAlerts && !push)) return null;

  const title = showInstall ? needsAlerts ? 'Set up IT-Notifier' : 'Install IT-Notifier'
    : push ? 'Set up Web Push' : 'Enable notifications';
  const guidance = apple
    ? 'Choose Share → Add to Home Screen. Turn on Open as Web App if shown. Open IT-Notifier from its icon to enable notifications. If needed, use Safari.'
    : blocked ? 'Notifications are blocked. Allow them in the site or app settings, then return here.'
    : unsupported && appleMobile() ? 'Notifications require iOS or iPadOS 16.4 or later and a secure connection.'
    : unsupported ? 'Notifications need a supported browser and a secure connection. Try opening the HTTPS site in Chrome or Edge.'
    : delayed ? 'Notifications are not ready. Check your connection, allow site data and reload this page.'
    : needsAlerts ? 'Get alerts when monitoring changes while this window is visible.'
    : push ? 'Review this device’s private Web Push registration in Preferences.'
    : 'Open the dashboard directly from your apps.';

  return <aside className="startup-prompt" aria-label="Device setup">
    <img src={import.meta.env.BASE_URL + 'it-notifier-mark.svg'} width="40" height="40" alt="" />
    <div className="startup-copy">
      <h2>{title}</h2>
      <p aria-live="polite">{guidance}</p>
      {error && needsAlerts && <p role="status">{error}</p>}
    </div>
    {!apple && <div className="startup-actions">
      {showInstall && <button className="secondary-button" disabled={installing}
        aria-expanded={offer ? undefined : help} onClick={install}>
        <Icon name="download" />{installing ? 'Installing…' : offer ? 'Install app' : 'How to install'}
      </button>}
      {delayed && <button className="secondary-button" onClick={() => location.reload()}>Reload page</button>}
      {needsAlerts && !blocked && !unsupported && !delayed && <button className="secondary-button setup-primary"
        disabled={busy || !ready} onClick={onEnable}>
        <Icon name="alerts" />{ready ? 'Enable notifications' : 'Preparing notifications…'}
      </button>}
      {push && <button className="secondary-button setup-primary" onClick={push}>Set up Web Push</button>}
    </div>}
    <button className="startup-close" aria-label="Remind me next time" title="Remind me next time"
      onClick={() => setDismissed(true)}><Icon name="close" /></button>
    {help && showInstall && !apple && <p className="startup-help">{installHelp()}</p>}
  </aside>;
}
