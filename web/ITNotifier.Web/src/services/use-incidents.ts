import { authorisedInstallation, accessLost, uuid } from './notification-client';
import { isStatusPreview } from './monitoring-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MonitoringSnapshot } from '../types/monitoring';
import { readJournal, recordSnapshot } from './status-journal';
export { statusFeed } from './status-journal';
import { readPreference, savePreference } from './preferences';
import { patterns } from './alert-audio';

export interface Check { key?:string; name:string; host:string; status:string; detail:string; confirmed?:string }
export interface Entry extends Check { at:number; noticeId?:string; previousStatus?:string; baseline?:boolean; sequence?:number; ordinal?:number; event?:keyof typeof patterns|null }
export interface Feed {
  monitoring?:MonitoringSnapshot;
  generatedAt?:number;
  at:number; active:Entry[]; history:Entry[]; checks:Check[];
  log:{at:number;sequence:number;summary:string;unknown:number;records?:string[]}[];
}
export const privateFeed = authorisedInstallation || location.origin === 'http://127.0.0.1:4173';

function validCheck(c:Check) {
  return c && [c.name,c.host,c.status,c.detail].every(v => typeof v === 'string' && v.length < 200);
}
export function parseFeed(data:Feed) {
  if (!Number.isSafeInteger(data?.at) || data.at <= 0 || data.at > Date.now()+10000 ||
    ![data.active,data.history,data.checks,data.log].every(list => Array.isArray(list) && list.length <= 100) ||
    !data.checks.every(validCheck) || ![...data.active,...data.history].every(row =>
      validCheck(row) && (row.noticeId === undefined || uuid.test(row.noticeId)) && Number.isSafeInteger(row.at) && row.at>0 && row.at<=data.at) ||
    !data.history.every(row => Number.isSafeInteger(row.sequence) && Number.isSafeInteger(row.ordinal)
      && (row.event === null || (typeof row.event === 'string' && Object.hasOwn(patterns,row.event)))) ||
    !data.log.every(row => Number.isSafeInteger(row.sequence) && Number.isSafeInteger(row.at) &&
      typeof row.summary === 'string' && Number.isSafeInteger(row.unknown) &&
      (!row.records || (Array.isArray(row.records) && row.records.every(s=>typeof s==='string'))))) throw new Error('Invalid incident feed.');
  return data;
}

export function newEvents(previous:number, data:Feed, now:number) {
  return data.history.filter(e => e.event && previous>0 && e.at>previous && e.at<=now && now-e.at<75000);
}

// Remember one public history reference per accepted browser banner.
// No private incident data, notification text or device IDs enter storage.
const noticeKey = 'it-notifier-status-notices-v1';
const noticeId = (entry: Entry) => entry.at + '/' + entry.key;

function readNotices(): string[] {
  if (!isStatusPreview()) return [];
  try {
    const ids = JSON.parse(readPreference(noticeKey) ?? '[]');
    if (Array.isArray(ids) && ids.length <= 100 &&
      ids.every(id => typeof id === 'string' && /^\d+\/[a-z0-9-]+\/[a-z0-9-]+$/.test(id))) return ids;
  } catch { /* Ignore invalid local data. */ }
  return [];
}

export function useIncidents(snapshot:MonitoringSnapshot|null) {
  const [feed,setFeed] = useState<Feed|null>(() => privateFeed ? null : readJournal());
  const [notices, setNotices] = useState(readNotices);
  const noticeRefs = useRef(notices);
  const recordNotice = useCallback((entry:Entry) => {
    if (privateFeed || !entry.key) return;
    const ids = [noticeId(entry), ...noticeRefs.current].slice(0,100);
    noticeRefs.current = ids;
    setNotices(ids);
    if (isStatusPreview()) savePreference(noticeKey, JSON.stringify(ids));
  }, []);
  useEffect(() => {
    if (!isStatusPreview()) return;
    function sync(event: StorageEvent) {
      if (event.key !== noticeKey && event.key !== null) return;
      noticeRefs.current = readNotices();
      setNotices(noticeRefs.current);
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const current = useRef(feed);
  const first = useRef(true);
  const [stored,setStored] = useState(!!feed);
  const [changes,setChanges] = useState<Entry[]>([]);
  const [revision,setRevision] = useState(0);
  const [failed,setFailed] = useState(false);
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    if (privateFeed || !snapshot) return;
    let cancelled = false;
    const update = () => {
      if (cancelled) return;
      const next = recordSnapshot(current.current,snapshot,first.current);
      current.current = next.feed;
      first.current = false;
      setStored(next.stored);
      setChanges(next.changes);
      setFeed(next.feed);
    };
    try {
      if (isStatusPreview() && navigator.locks) void navigator.locks.request('it-notifier-status',update).catch(update);
      else update();
    } catch { update(); }
    return () => { cancelled = true; };
  },[snapshot]);
  useEffect(() => {
    let pending = false;
    const stop = new AbortController();
    let generation = 0;
    function clearPrivate() {
      if (!authorisedInstallation) return;
      generation++;
      setFeed(null);
      setFailed(true);
    }
    async function load() {
      setNow(Date.now());
      if (!privateFeed || pending || document.hidden) return;
      pending = true;
      const started = generation;
      try {
        const response = await fetch(authorisedInstallation ? '/api/v1/private/notifications/incidents' :
          'http://127.0.0.1:41839/api/v1/incidents',{
          ...(authorisedInstallation && {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),
          cache:'no-store',credentials:authorisedInstallation?'same-origin':'omit',redirect:'error',referrerPolicy:'no-referrer',
          signal:AbortSignal.any([stop.signal,AbortSignal.timeout(6000)]),
        });
        if (authorisedInstallation && [401,403].includes(response.status)) window.dispatchEvent(new Event(accessLost));
        if (!response.ok) throw new Error();
        const next = parseFeed(await response.json());
        if (stop.signal.aborted || generation !== started) return;
        setFeed(prev => prev && next.at<=prev.at ? prev : next);
        setFailed(false);
      } catch { if (!stop.signal.aborted) setFailed(true); }
      finally { pending=false; }
    }
    window.addEventListener(accessLost,clearPrivate);
    window.addEventListener('pagehide',clearPrivate);
    void load();
    const timer = setInterval(load,15000);
    document.addEventListener('visibilitychange',load);
    return () => { window.removeEventListener(accessLost,clearPrivate); window.removeEventListener('pagehide',clearPrivate); stop.abort(); clearInterval(timer); document.removeEventListener('visibilitychange',load); };
  },[revision]);
  const currentSnapshot = snapshot?.checkedAt && Date.parse(snapshot.checkedAt) === feed?.at &&
    Date.parse(snapshot.generatedAt) - feed.at < 45000;
  const stale = !!feed && (failed || now-feed.at >= (privateFeed ? 75000 : 45000) || (!privateFeed && !currentSnapshot));
  const notifications = feed?.history.filter(entry => privateFeed ? !!entry.event : notices.includes(noticeId(entry))) ?? [];
  return {feed,failed,stored,changes,notifications,recordNotice,refresh:()=>setRevision(v=>v+1),stale};
}
