import { useNotificationTheme } from './services/use-notification-theme';
import { alertSubject, notificationBrands, notificationIcons, notificationImage, type NotificationBrand } from './services/notification-icons';
import { foregroundBatch, ForegroundAlerts, type ForegroundBatch } from './ForegroundAlerts';
import { categories, notificationCopy, priority, type Category } from './services/notification-copy';
import { StartupPrompt } from './StartupPrompt';
import { displayLabel } from './config/monitored-environments';
import { readPreference, savePreference } from './services/preferences';
import { privateFeed, newEvents, type Entry, type Feed } from './services/use-incidents';
import { useCallback, useEffect, useRef, useState } from 'react';
import { alertAudio, patterns } from './services/alert-audio';
import {
  authorisedInstallation, accessLost, requestStatusNotice, localIdKey, registrationPendingKey, needsInstallation, notifications, notificationTarget, registerDevice, RequestFailed, supported, uuid,
  appRegistration, applicationKey, hasExpired, localSupported, matchesKey, showLocalTest,
  type Detail, type Device, type DeviceSummary,
} from './services/notification-client';

function installationId() {
  const id = readPreference(localIdKey);
  return id && uuid.test(id) ? id : null;
}

function registrationPending() {
  return readPreference(registrationPendingKey) === 'yes';
}

function audioVolume() {
  const saved = Number(readPreference('it-notifier-volume') ?? 70);
  return Number.isFinite(saved) && saved >= 0 && saved <= 100 ? saved : 70;
}
function clockTime(at: number) {
  return new Date(at).toLocaleTimeString('en-GB', { hour12: false });
}
function failure(error: unknown) {
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return 'Permission was not granted. Check the notification settings for this app.';
  }
  if (error instanceof RequestFailed) {
    if (error.status === 429) return 'Too many requests. Wait a minute before trying again.';
    if (error.status === 409) return 'This subscription is already registered. Try again on the original device.';
    if (error.status === 404) return 'This notification or device is no longer available.';
  }
  return 'Could not complete the request. Check your connection and notification settings, then try again.';
}

export function NotificationSettings({ visible, open, feed, changes, startup = false, onNotified, navigate, theme = 'system', connected }: {
  connected?: boolean;
  theme?: 'system'|'light'|'dark'; navigate?: (page:'history'|'alerts') => void;
  startup?: boolean; onNotified?: (entry: Entry) => void;
  changes?: Entry[]; visible: boolean; open: () => void; feed?: Feed|null }) {
  const [soundNote, setSoundNote] = useState('');
  const iconTheme = useNotificationTheme(theme);
  const [testBrand,setTestBrand] = useState<NotificationBrand>('postgresql');
  const [batch,setBatch] = useState<ForegroundBatch>();
  const [audioRunning,setAudioRunning] = useState(false);
  const [lastRequest,setLastRequest] = useState<{at:number;result:'Pending'|'Failed'|'Accepted'|'Cancelled'}>();
  const dismiss = useCallback(()=>setBatch(undefined),[]);
  const [pendingStatus,setPendingStatus] = useState<ForegroundBatch[]>();
  const [pattern, setPattern] = useState<keyof typeof patterns>('incident.warning');
  const audioSupported = typeof AudioContext === 'function';
  const [audio] = useState(() => alertAudio(running => {
    setAudioRunning(running);
    if (!running) setSoundNote('Audio paused. Select Test sound to resume.');
  }));
  const playback = useRef(0);
  const [sound, setSound] = useState(() => readPreference('it-notifier-sound') === 'on');
  const [volume, setVolume] = useState(audioVolume);
  const [retry, setRetry] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const [publicKey, setKey] = useState('');
  const [lastDelivery,setLastDelivery] = useState<Pick<Detail,'state'|'type'> | null>(null);
  const incidentPanel = useRef<HTMLElement>(null);
  const [events,setEvents] = useState<Category[]>(authorisedInstallation ? [] : categories);
  const [resourceAlerts, setResourceAlerts] = useState(false);
  const [devices, setDevices] = useState<DeviceSummary[]>();
  const [showDevices, setShowDevices] = useState(false);
  const [mine, setMine] = useState<Device | null>(null);
  const [deviceId, setDeviceId] = useState(() => authorisedInstallation ? null : installationId());
  const [unconfirmed, setUnconfirmed] = useState(registrationPending);
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  const manager = registration?.pushManager;
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [permission, setPermission] = useState(() => localSupported() ? Notification.permission : 'unsupported');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [permissionNote, setPermissionNote] = useState('');
  const [requesting, setRequesting] = useState(false);
  const checkDevice = visible || startup;
  const [localDetail,setLocalDetail] = useState(false);
  const [detailId, setDetailId] = useState('');
  const [detail, setDetail] = useState<Detail>();
  const [receivedTest, setReceivedTest] = useState<{ id: string; at: number }>();
  const [submittedTest, setSubmittedTest] = useState<{ id: string; at: number }>();
  const [displayFailure, setDisplayFailure] = useState('');
  const [browserReceipt, setBrowserReceipt] = useState('');
  const pendingTest = useRef<{ id: string; at: number } | null>(null);
  const target = notificationTarget(location.origin);
  const install = needsInstallation();
  const canPush = supported() && !install;
  const canNotify = localSupported() && !install;
  const browserRead = useRef(0);
  const pending = useRef(false);

  const enabled = mine?.state === 'active';
  const active = enabled && !unconfirmed && subscription && permission === 'granted' && publicKey &&
    matchesKey(subscription, applicationKey(publicKey)) && !hasExpired(subscription);
  const remoteIncidents = !!active && resourceAlerts;
  const lastCycle = useRef(0);
  const preference = privateFeed ? 'it-resource-notices' : 'it-status-notices';
  const [localAlerts,setLocalAlerts] = useState(() => readPreference(preference) === 'on');
  const maintenanceKey = 'it-hyperv-maintenance';
  const [maintenance,setMaintenance] = useState(() => Number(readPreference(maintenanceKey)) || 0);
  useEffect(() => {
    if (!maintenance) return;
    const timer = window.setTimeout(() => setMaintenance(0),Math.max(0,maintenance-Date.now()));
    return () => window.clearTimeout(timer);
  },[maintenance]);
  const lastStatus = useRef(0);
  useEffect(() => {
    // Any visible tab may be the first to record the next cycle.
    const sync = (event:StorageEvent) => {
      if (event.key === maintenanceKey || event.key === null) setMaintenance(Number(readPreference(maintenanceKey)) || 0);
      if (event.key === preference || event.key === null) setLocalAlerts(readPreference(preference) === 'on');
    };
    window.addEventListener('storage',sync);
    return () => window.removeEventListener('storage',sync);
  },[preference]);
  useEffect(() => {
    if (privateFeed || !changes?.length || changes[0].at <= lastStatus.current) return;
    const at = changes[0].at;
    lastStatus.current = at;
    const age = Date.now() - at;
    if (age < 0 || age >= 45000 || document.visibilityState !== 'visible') return;
    const eligible = changes.filter(row => !(maintenance > Date.now() && row.key?.startsWith('ubuntu-hyperv/')));
    const next = foregroundBatch(eligible);
    if (!next) return;
    setBatch(next);
    if (next.tone && sound && volume) {
      try { audio.play(next.tone,volume); }
      catch { setSoundNote('Audio is blocked. Select Resume sound to continue.'); }
    }
    if (next.tone && localAlerts && localSupported() && Notification.permission === 'granted') {
      // One sound per cycle, one distinct banner per confirmed identity.
      const notices = new Map([[next.lead.key,next]]);
      for (const row of eligible) {
        if (!row.key || notices.has(row.key)) continue;
        const notice = foregroundBatch([row]);
        if (notice?.tone) notices.set(row.key,notice);
      }
      setPendingStatus([...notices.values()]);
    }
  },[changes,sound,audio,volume,localAlerts,maintenance]);

  useEffect(() => {
    if (!pendingStatus?.length) return;
    if (!localAlerts) { setPendingStatus(undefined); return; }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const hide = () => { if (document.hidden) cancel(); };
    document.addEventListener('visibilitychange',hide);
    window.addEventListener('pagehide',cancel);
    const {lead} = pendingStatus[0];
    setLastRequest({at:lead.at,result:'Pending'});
    void Promise.all(pendingStatus.map(async ({lead:row,tone},index) => {
      const result = await requestStatusNotice(row.at,controller.signal,tone!,alertSubject(row),iconTheme,index);
      if (!controller.signal.aborted && result === 'Accepted') onNotified?.(row);
      return result;
    })).then(results => {
      if (controller.signal.aborted) return;
      const result = results.includes('Failed') ? 'Failed' : results[0];
      setLastRequest({at:lead.at,result});
      if (result === 'Failed') {

        setNotice('Could not display a status notification. Check this browser’s settings.');
      }
      setPendingStatus(current => current === pendingStatus ? undefined : current);
    });
    return () => {
      cancel();
      document.removeEventListener('visibilitychange',hide);
      window.removeEventListener('pagehide',cancel);
    };
  },[pendingStatus,localAlerts,onNotified,iconTheme]);
  useEffect(() => {
    if (!feed || feed.at <= lastCycle.current) return;
    const changes = newEvents(lastCycle.current,feed,Date.now());
    lastCycle.current = feed.at;
    if (remoteIncidents || document.visibilityState !== 'visible' || !changes.length) return;
    const type = priority.find(event => events.includes(event) && changes.some(row => row.event === event));
    if (!type) return;
    const lead = changes.find(row => row.event === type)!;
    if (sound) {
      try { audio.play(type, volume); }
      catch { setSoundNote('Audio is blocked. Select Test sound to unlock it.'); }
    }
    if (!localAlerts || !localSupported() || Notification.permission !== 'granted') return;
    void appRegistration().then(async reg => {
      if (!reg || document.hidden) return;
      const ordered = [lead,...changes.filter(row => row !== lead && row.event && events.includes(row.event))];
      await Promise.all(ordered.map(async (row,index) => {
        const subject = alertSubject(row);
        const {title,body} = notificationCopy(row.event!,subject);
        await reg.showNotification(title, {
          body, tag: 'it-resource-'+feed.at+(index ? '-'+index : ''), ...notificationIcons(reg.scope,subject?.brand,iconTheme),
          data: authorisedInstallation && row.noticeId ? {noticeId:row.noticeId} : {resource:true},
        });
      }));
    }).catch(() => setNotice('Could not display a local incident notification.'));
  },[feed,sound,audio,volume,localAlerts,remoteIncidents,events,iconTheme]);

  const refreshLocal = useCallback(async () => {
    if (!canNotify) return;
    const read = ++browserRead.current;
    setPermission(Notification.permission);
    if (!authorisedInstallation) setDeviceId(installationId());
    setUnconfirmed(registrationPending());
    const current = await appRegistration().catch(() => undefined);
    if (read !== browserRead.current) return;
    setRegistration(current);
    const local = target ? await current?.pushManager?.getSubscription().catch(() => {
      if (read === browserRead.current) setNotice('Browser subscription unavailable.');
    }) : null;
    if (read === browserRead.current) setSubscription(local ?? null);
  }, [canNotify, target]);

  useEffect(() => {
    if (!checkDevice || !canNotify) return;
    let cancelled = false;
    const refresh = () => {
      if (cancelled || pending.current || document.hidden) return;
      void refreshLocal().catch(() => setNotice('Service worker unavailable.'));
    };
    const resume = () => {
      if (pending.current || document.hidden) return;
      refresh();
      setRetry(value => value + 1);
    };
    const storage = (event: StorageEvent) => {
      if (event.key === registrationPendingKey || event.key === localIdKey) resume();
    };
    refresh();
    const workers = navigator.serviceWorker;
    void workers.ready.then(refresh).catch(() => {
      if (!cancelled) setNotice('Service worker unavailable.');
    });
    workers.addEventListener('controllerchange', refresh);
    window.addEventListener('focus', resume);
    window.addEventListener('pageshow', resume);
    window.addEventListener('storage', storage);
    document.addEventListener('visibilitychange', resume);
    return () => {
      cancelled = true;
      browserRead.current++;
      workers.removeEventListener('controllerchange', refresh);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('storage', storage);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [checkDevice, canNotify, refreshLocal]);

  useEffect(() => {
    const silence = () => {
      playback.current++;
      audio.mute();
    };
    const hide = () => { if (document.hidden) silence(); };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', silence);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', silence);
      playback.current++;
      audio.close();
    };
  }, [audio]);
  useEffect(() => {
    const navigate = () => {
      const hash = location.hash;
      const local = authorisedInstallation && hash.startsWith('#incident/');
      const id = hash.slice(local ? '#incident/'.length : '#notification/'.length);
      if (hash !== '#notifications' && !((local || hash.startsWith('#notification/')) && uuid.test(id))) return;
      setLocalDetail(local);
      setDetail(undefined); setDetailId(uuid.test(id) ? id : ''); open();
      history.replaceState(null, '', location.pathname + location.search);
    };
    function message(e: MessageEvent) {
      if (!e.source || (e.source !== navigator.serviceWorker.controller && e.source !== registration?.active)) return;
      if (e.data?.kind === 'it-notifier-open' && typeof e.data.fragment === 'string' &&
        /^#(?:notifications|(?:notification|incident)\/[0-9a-f-]{36})$/.test(e.data.fragment)) {
        location.hash = e.data.fragment;
        navigate();
      }
      if (typeof e.data?.id !== 'string' || !uuid.test(e.data.id)) return;
      if (e.data.kind === 'it-notifier-display-failed') {
        setDisplayFailure(e.data.id);
        return;
      }
      if (e.data.kind !== 'it-notifier-push') return;
      if (e.data.type === 'test') {
        const receipt = { id: e.data.id as string, at: Date.now() };
        setReceivedTest(previous => previous?.id === receipt.id ? previous : receipt);
      }
      if (sound && document.visibilityState === 'visible') {
        try {
          const started = audio.play(e.data.type, volume);
          if (e.data.type === 'test') setSoundNote(started ? 'Push test sound started.' :
            volume ? 'Another sound is already playing.' : 'Volume is muted.');
        }
        catch { setSoundNote('Audio is blocked. Select Test sound to unlock it.'); }
      }
    }
    navigate();
    window.addEventListener('hashchange', navigate);
    const workers = navigator.serviceWorker;
    workers?.addEventListener('message', message);
    return () => {
      window.removeEventListener('hashchange', navigate);
      workers?.removeEventListener('message', message);
    };
  }, [open, sound, volume, audio, registration]);

  useEffect(() => {
    if (visible && detail?.incident) incidentPanel.current?.focus();
  }, [visible,detailId,!!detail?.incident]);

  const accessRevision = useRef(0);
  useEffect(() => {
    if (!authorisedInstallation) return;
    const clear = () => {
      accessRevision.current++;
      setMine(null); setDeviceId(null); setDevices(undefined); setShowDevices(false);
      setLastDelivery(null); setDetail(undefined); setKey(''); setEvents([]); setUnavailable(true);
      lastCycle.current = 0;
    };
    window.addEventListener(accessLost,clear);
    window.addEventListener('pagehide',clear);
    return () => {
      window.removeEventListener(accessLost,clear);
      window.removeEventListener('pagehide',clear);
    };
  },[]);
  const localDevice = authorisedInstallation ? null : deviceId;
  useEffect(() => {
    if (!checkDevice || !target || install) return;
    const started = accessRevision.current;
    let cancelled = false;
    setUnavailable(false);
    setKey('');
    setMine(null);
    async function configuration() {
      const config = await notifications.config();
      const bound = authorisedInstallation ? config.deviceId : localDevice;
      if (authorisedInstallation && (!bound || !uuid.test(bound) || !Array.isArray(config.events) ||
          config.events.some(event => !categories.includes(event)))) throw Error('Invalid authorisation.');
      const result = bound && uuid.test(bound) ? await notifications.device(bound) : null;
      if (result?.device && result.device.id !== bound) throw Error('Device mismatch.');
      return {config,result};
    }
    configuration().then(({config, result}) => {
        if (cancelled || started !== accessRevision.current) return;
        if (authorisedInstallation) {
          setLastDelivery(config.last ?? null);
          setDeviceId(config.deviceId!);
          setEvents(config.events!);
        }
        applicationKey(config.publicKey);
        setResourceAlerts(config.resourceAlerts === true);
        setKey(config.publicKey);
        setMine(result?.device ?? null);
      }).catch(() => {
        if (!cancelled) setUnavailable(true);
      });
    return () => { cancelled = true; };
  }, [checkDevice, install, target, localDevice, retry]);

  useEffect(() => {
    if (!visible || !target || !showDevices || !publicKey || busy) return;
    let cancelled = false;
    setDevices(undefined);
    notifications.summary(deviceId).then(result => {
      if (!cancelled) setDevices(result.devices);
    }).catch(() => {
      if (!cancelled) {
        setShowDevices(false);
        setNotice('Could not load registered devices. Try again.');
      }
    });
    return () => { cancelled = true; };
  }, [visible, target, showDevices, publicKey, deviceId, retry, busy]);

  useEffect(() => {
    if (!visible || !detailId || !deviceId || !target || install) return;
    if (authorisedInstallation) setDetail(undefined);
    let cancelled = false;
    let timer: number;
    const started = accessRevision.current;
    const load = () => (localDetail ? notifications.incident(detailId) : notifications.details(deviceId, detailId)).then(data => {
      if (cancelled || started !== accessRevision.current) return;
      setDetail(data);
      if (data.state === 'queued' || data.state === 'sending') timer = window.setTimeout(load, 5000);
    }).catch(error => {
      if (!cancelled) setNotice(failure(error));
    });
    void load();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [detailId, visible, deviceId, target, retry, install, localDetail]);

  // A background notification can arrive while this window is hidden or being
  // reloaded. Only a matching local notification can corroborate that delivery.
  useEffect(() => {
    if (!visible || !detailId || detail?.type !== 'test' || detail.state !== 'accepted' ||
      !registration?.getNotifications || receivedTest?.id === detailId || browserReceipt === detailId) return;
    let cancelled = false;
    let timer: number | undefined;
    const tag = 'it-notifier-' + detailId;
    const deadline = Date.now() + 30000;
    const check = async () => {
      const rows = await registration.getNotifications({ tag }).catch(() => []);
      if (cancelled) return;
      if (rows.some(row => row.tag === tag && row.data?.id === detailId)) setBrowserReceipt(detailId);
      else if (Date.now() < deadline) timer = window.setTimeout(check, 2000);
    };
    void check();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [visible, detailId, detail, registration, receivedTest, browserReceipt]);

  async function run(task: () => Promise<string>) {
    if (pending.current) return;
    pending.current = true;
    browserRead.current++;
    setBusy(true); setNotice('');
    try {
      setNotice(await task());
    } catch (error) {
      if (error instanceof RequestFailed && error.status === 404) setRetry(value => value + 1);
      if (error instanceof RequestFailed && error.status >= 400 && error.status < 500) pendingTest.current = null;
      setNotice(failure(error));
    } finally {
      await refreshLocal().catch(() => { });
      pending.current = false;
      setBusy(false);
    }
  }
  function enable(renew = false) {
    if (!manager || !publicKey) return;
    void run(async () => {
      const id = await registerDevice(publicKey, manager, subscription, renew || (!unconfirmed && mine?.state === 'expired'), deviceId);
      setDeviceId(id);
      if (authorisedInstallation || id === deviceId) setRetry(value => value + 1);
      if (renew) {
        setDetailId(''); setDetail(undefined);
        return 'Subscription renewed on this device.';
      }
      return 'Notifications enabled on this device.';
    });
  }
  function remove(id: string, logout = false) {
    void run(async () => {
      if (logout) await notifications.logout();
      else await notifications.remove(id);
      pendingTest.current = null;
      localStorage.removeItem(localIdKey);
      localStorage.removeItem(registrationPendingKey);
      setDeviceId(null); setMine(null);
      setDetailId(''); setDetail(undefined);
      if (subscription && !await subscription.unsubscribe().catch(() => false)) {
        return 'Removed from the server. Check browser permissions.';
      }
      return logout ? 'Signed out. Future deliveries to this device have stopped.' : 'Device removed.';
    });
  }
  async function unlock(test: boolean, waitForNotification?: Promise<void>) {
    const attempt = ++playback.current;
    try {
      await audio.unlock();
      setAudioRunning(audio.ready());
      if (waitForNotification) {
        try { await waitForNotification; }
        catch { return; } // The notification action reports permission and display errors.
      }
      if (attempt !== playback.current) return;
      if (!volume) { setSoundNote('Volume is muted.'); return; }
      if (test) {
        audio.mute();
        if (!audio.play(pattern, volume)) return;
      }
      setSoundNote(test ? 'Sound test started. Check the media volume if you cannot hear it.' : 'Audio unlocked for this window.');
    } catch {
      if (attempt === playback.current) setSoundNote('Audio is blocked. Allow audio in your browser and try again.');
    }
  }

  async function updateLocalAlerts(on: boolean) {
    if (!canNotify || requesting) return;
    setRequesting(true);
    setPermissionNote('');
    try {
      const grant = on && Notification.permission === 'default'
        ? await Notification.requestPermission() : Notification.permission;
      setPermission(grant);
      const allow = on && grant === 'granted';
      setLocalAlerts(allow);
      savePreference(preference, allow ? 'on' : 'off');
      if (on && grant === 'default') setPermissionNote('Permission was not granted. Try again when ready.');
    } catch {
      setPermissionNote('Could not update permission. Check the notification settings for this site.');
    } finally {
      setRequesting(false);
    }
  }

  const canEnable = canPush && manager && publicKey && permission !== 'denied';
  const canTestLocal = canNotify && typeof registration?.showNotification === 'function' && permission !== 'denied';
  const prompt = startup && <StartupPrompt
    permission={permission} alertsOn={localAlerts} ready={canTestLocal} busy={busy || requesting}
    error={visible ? '' : permissionNote} onEnable={() => void updateLocalAlerts(true)}
    onPushSetup={!visible && target && canPush && !active ? open : undefined}
  />;
  const resume = sound && volume > 0 && audioSupported && !audioRunning ? () => void unlock(false) : undefined;
  const foreground = batch && <ForegroundAlerts batch={batch} theme={iconTheme} dismiss={dismiss} navigate={navigate ?? open}
    resume={visible ? undefined : resume} failed={lastRequest?.at === batch.lead.at && lastRequest.result === 'Failed'}/>;
  if (!visible) return <>{prompt}{foreground}
    {!privateFeed && !batch && resume && <div className="foreground-audio">
      Alert sound paused
      <button className="secondary-button" onClick={resume}>Resume sound</button>
    </div>}
  </>;
  return <>{prompt}{foreground}<div className="notification-settings">
  <article className="detail-panel settings-panel push-panel">
    <h2>Notifications</h2>
    <p>{privateFeed ? 'Enable incident notifications for this open window. Web Push uses a separate device registration.' :
      'Get notified when a direct service check or monitoring source changes while the app is visible. The initial check is silent.'}</p>
    {install ? <p className="push-note">On iOS 16.4 or later, open Safari, choose Share → Add to Home Screen, enable Open as Web App if shown, then open IT-Notifier from its icon.</p> :
      !canNotify ? <p>Notifications require a supported browser and a secure connection.</p> :
        !registration ? <p>Waiting for the service worker. Use the installed app or a production build.</p> :
          !canPush && <p>This browser does not support Web Push.</p>}
    <div className="preference-row"><span>Browser permission</span><strong>{permission === 'default' ? 'Not requested' : permission}</strong></div>
    <div className="preference-row"><span>Service worker</span><strong>{registration ? 'Ready' : canNotify ? 'Waiting' : 'Unavailable'}</strong></div>
    <label className="preference-row"><span>{privateFeed ? 'Incident notifications while open' : 'Status notifications while open'}</span>
      <input type="checkbox" checked={localAlerts && permission === 'granted'} disabled={!canNotify || requesting || permission==='denied'}
        onChange={e => void updateLocalAlerts(e.target.checked)}/></label>
    {permissionNote && <p role="status">{permissionNote}</p>}
    {!privateFeed && <>
      <label className="preference-row"><span>Mute local Hyper-V alerts for one hour</span>
        <input type="checkbox" checked={maintenance > Date.now()} onChange={e => {
          const until = e.target.checked ? Date.now()+3600000 : 0;
          setMaintenance(until);
          savePreference(maintenanceKey,String(until));
        }}/></label>
      <div className="preference-row"><span>Monitoring</span><strong>{connected ? 'Connected' : 'Unavailable'}</strong></div>
      <div className="preference-row"><span>Last monitoring change</span>
        <strong>{lastStatus.current ? clockTime(lastStatus.current) : 'None'}</strong></div>
      <div className="preference-row"><span>Last notification request</span>
        <strong>{lastRequest ? lastRequest.result + ' · ' + clockTime(lastRequest.at) : 'None'}</strong></div>
      {lastRequest?.result === 'Failed' && <p role="status">Check site permissions and the service worker before the next change.</p>}
      <p>Accepted means the browser accepted the request. Your system controls whether a banner appears.</p>
    </>}
    {target && <>
    {authorisedInstallation && publicKey && deviceId && <>
      <div className="preference-row"><span>Last delivery</span><strong>
        {lastDelivery?.state === 'accepted' ? 'Accepted by provider' : lastDelivery?.state ?? 'No attempts'}
      </strong></div>
      <h3>Notification categories</h3>
      <p>Choose which changes should notify this device. Incident history keeps all confirmed changes.</p>
      {categories.map(event => <label key={event} className="preference-row">
        <span>{patterns[event].label}</span>
        <input type="checkbox" disabled={busy} checked={events.includes(event)} onChange={e => {
          const next = e.target.checked ? [...events,event] : events.filter(item=>item!==event);
          void run(async () => {
            await notifications.categories(next);
            setEvents(next);
            return 'Notification categories saved.';
          });
        }}/>
      </label>)}
      <button className="secondary-button" disabled={busy} onClick={()=>remove(deviceId,true)}>Sign out and stop deliveries</button>
    </>}
    {publicKey && <p className="push-note">{resourceAlerts
      ? 'Web Push registration covers resource incidents and source changes. Delivery requires a running dispatcher.'
      : 'This registration does not cover resource incidents. A successful test only checks the device delivery path.'}</p>}
    <div className="preference-row"><span>Browser subscription</span><strong>{subscription ? 'Registered' : 'Not registered'}</strong></div>
    <div className="preference-row"><span>Private service</span>
      <strong>{!target || install ? 'Unavailable here' : unavailable ? 'Offline' : publicKey ? 'Connected' : 'Connecting'}</strong>
    </div>
    <div className="preference-row"><span>This device</span>
      <strong>{unconfirmed ? 'Registration pending' : mine?.state ?? (publicKey ? 'Not linked' : 'Unavailable')}</strong>
    </div>
    </>}
    {permission === 'denied' && <p>Allow notifications in the browser or system settings, then return to this page.</p>}
    {unconfirmed && <p>Confirm this browser subscription with the private service before sending a test.</p>}
    {enabled && !active && !unconfirmed && <p>Registered on the server, but this browser is not ready to receive alerts. Check permissions or renew the subscription.</p>}
    {unavailable && <div className="push-note">
      <p>The notification service is unavailable. You can still test sound.</p>
      <button className="secondary-button" onClick={() => setRetry(value => value + 1)}>Retry connection</button>
    </div>}
    <p>System notifications may show the service name, icon and alert on your lock screen.</p>
    <label className="preference-row"><span>Test service</span>
      <span className="test-icon">
        <img src={import.meta.env.BASE_URL + notificationImage(testBrand,iconTheme)} width="32" height="32" alt="" />
        <select disabled={busy} value={testBrand} onChange={e => setTestBrand(e.target.value as NotificationBrand)}>
          {Object.entries(notificationBrands).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </span>
    </label>
    <div className="push-actions">
      {target && <button className="secondary-button primary-push" disabled={busy || requesting || (!enabled && !canEnable)}
        onClick={() => enabled ? void run(async () => {
          await notifications.enable(mine.id, false);
          setMine({ ...mine, state: 'disabled' });
          return 'Notifications disabled on this device.';
        }) : enable()}>{enabled ? 'Disable Web Push' : 'Enable Web Push'}</button>}
      {enabled && canEnable && <button className="secondary-button" disabled={busy}
        onClick={() => enable(!unconfirmed)}>{unconfirmed ? 'Retry registration' : 'Renew subscription'}</button>}
      <button className="secondary-button" disabled={busy || !canTestLocal} onClick={() => void run(async () => {
        await showLocalTest(registration!, testBrand, iconTheme);
        return 'Local test requested. Check this device’s notifications. No push was sent.';
      })}>Test local notification</button>
      {target && <button className="secondary-button" disabled={busy || !active} onClick={() => void run(async () => {
        if (sound && !audio.ready()) await unlock(false);
        if (registrationPending()) throw new Error('Registration pending.');
        const request = pendingTest.current ??= { id: crypto.randomUUID(), at: Date.now() };
        const result = await notifications.test(mine!.id, request.id);
        if (!uuid.test(result.id)) throw new Error('Invalid delivery receipt.');
        setLocalDetail(false);
        setSubmittedTest({ id: result.id, at: request.at });
        pendingTest.current = null; setDetail(undefined); setDetailId(result.id);
        return '';
      })}>Send test notification</button>}
    </div>
    <p>{target ? 'Test local notification checks this browser. Send test notification uses the private Web Push service.' :
      'Remote Web Push is available only on the private installation.'}</p>
    {detailId && (!deviceId || !target || unavailable) && <p>Open this installation on the private network to view delivery details.</p>}
    {detailId && !detail && deviceId && target && !unavailable && !notice && <p role="status">Checking delivery…</p>}
    {detail && <div className="push-note" role="status">
      <strong>{displayLabel(detail.description)}</strong>
      {authorisedInstallation && detail.incident && <section ref={incidentPanel} tabIndex={-1} aria-label="Incident details">
        <h3>{displayLabel(detail.incident.name)}</h3>
        <p>{displayLabel(detail.incident.host)} · {detail.incident.status}</p>
        <p>{detail.incident.detail}</p>
        <time dateTime={new Date(detail.incident.at).toISOString()}>{new Date(detail.incident.at).toLocaleString('en-GB')}</time>
      </section>}
      <p>{Object.hasOwn(patterns,detail.type) ? patterns[detail.type as Category].label : 'Test'} · {displayFailure === detailId ? 'Push received, but the browser could not display the notification.' :
        receivedTest?.id === detailId && detail.type === 'test' ? 'Test received in this window.' :
        browserReceipt === detailId ? 'Test notification found on this device.' :
        detail.state === 'local' ? 'Foreground notification' :
        detail.stage === 'clicked' ? 'Notification selected on this device.' :
        detail.stage === 'requested' ? 'Received. Browser accepted the display request.' :
        detail.stage === 'received' ? 'Received by the service worker.' :
        detail.state === 'accepted' ? 'Accepted by push provider. Device receipt unconfirmed.' : detail.state}</p>
      {detail.type === 'test' && submittedTest?.id === detailId &&
        <p>Requested at {clockTime(submittedTest.at)}{receivedTest?.id === detailId &&
          <> · Received at {clockTime(receivedTest.at)}</>}</p>}
      {detail.type === 'test' && detail.state === 'accepted' && receivedTest?.id !== detailId && browserReceipt !== detailId &&
        <p>Delivery can be delayed. Keep this window open to check for receipt. Use Test local notification to check system settings.</p>}
    </div>}
    {publicKey && <div className="push-actions">
      <button className="secondary-button" aria-expanded={showDevices} disabled={busy}
        onClick={() => setShowDevices(!showDevices)}>{showDevices ? 'Hide registered devices' : 'View registered devices'}</button>
    </div>}
    {showDevices && publicKey && !busy && <section aria-label="Registered devices">
      <h3>Registered devices</h3>
      {!devices ? <p>Loading…</p> : !devices.length ? <p>No devices registered.</p> :
        devices.map((device, index) => <div className="preference-row" key={index}>
          <span>{device.label} · {device.marker}{device.current ? ' (this device)' : ''}</span>
          <strong>{device.state}</strong>
          {authorisedInstallation && !device.current && device.handle && <button type="button"
            className="secondary-button" disabled={busy} onClick={()=>void run(async()=>{
              await notifications.revoke(device.handle!);
              setRetry(n=>n+1);
              return 'Device revoked. Future deliveries have stopped.';
            })}>Revoke device</button>}
        </div>)}
    </section>}
    {mine && <div className="preference-row">
      <span>{mine.label} · {mine.id.slice(0, 6)}</span>
      <button className="secondary-button" disabled={busy} onClick={() => remove(mine.id)}>Remove this device</button>
    </div>}
    <p role="status" aria-live="polite">{busy ? 'Working…' : notice}</p>
  </article>
  <article className="detail-panel settings-panel push-panel">
    <h2>Sound alerts</h2>
    <p>Custom tones play while this app is visible. Your system controls background sounds and Focus settings.</p>
    <label className="preference-row"><span>Enable sound</span><input type="checkbox" disabled={!audioSupported && !sound} checked={sound} onChange={e => {
      const enabled = e.target.checked;
      setSound(enabled); savePreference('it-notifier-sound', enabled ? 'on' : 'off');
      if (enabled) void unlock(false);
      else { playback.current++; audio.mute(); setSoundNote(''); }
    }} /></label>
    <label className="preference-row"><span>Volume · {volume}%</span><input type="range" min="0" max="100" value={volume} onChange={e => {
      const value = Number(e.target.value);
      playback.current++;
      audio.setVolume(value); setVolume(value); setSoundNote('');
      savePreference('it-notifier-volume', e.target.value);
    }} /></label>
    <h3>Simulate an alert</h3>
    <p>Choose a pattern. Simulate alert plays it at the selected volume and shows the selected test service. Manual tests leave your preferences and monitoring unchanged.</p>
    <div className="push-actions">
      <select aria-label="Sound pattern" disabled={busy} value={pattern} onChange={e => setPattern(e.target.value as keyof typeof patterns)}>
        {Object.entries(patterns).map(([type, entry]) => <option key={type} value={type}>{entry.label}</option>)}
      </select>
      <button className="secondary-button primary-push" disabled={busy || !canTestLocal || !audioSupported}
        onClick={() => void run(async () => {
          const display = showLocalTest(registration!, testBrand, iconTheme, pattern);
          // Start both permission-sensitive operations within the click.
          await Promise.all([display, unlock(true, display)]);
          return patterns[pattern].label + ' simulation requested. No push was sent.';
        })}>Simulate alert</button>
      <button className="secondary-button" disabled={busy || !audioSupported} onClick={() => void unlock(true)}>Test sound</button>
    </div>
    <p role="status">{!audioSupported ? 'This browser does not support Web Audio.' :
      soundNote || (sound && !audio.ready() ? 'Select Test sound to unlock audio in this window.' : '')}</p>
  </article>
  </div></>;
}
