import { useEffect, useState } from 'react';
import type { MonitoringSnapshot } from '../types/monitoring';
import { patterns } from './alert-audio';

export interface Check { name:string; host:string; status:string; detail:string }
export interface Entry extends Check { at:number; sequence?:number; ordinal?:number; event?:keyof typeof patterns|null }
export interface Feed {
  monitoring?:MonitoringSnapshot;
  generatedAt?:number;
  at:number; active:Entry[]; history:Entry[]; checks:Check[];
  log:{at:number;sequence:number;summary:string;unknown:number;records?:string[]}[];
}
export const privateFeed = location.origin === 'http://127.0.0.1:4173';

function validCheck(c:Check) {
  return c && [c.name,c.host,c.status,c.detail].every(v => typeof v === 'string' && v.length < 200);
}
export function parseFeed(data:Feed) {
  if (!Number.isSafeInteger(data?.at) || data.at <= 0 || data.at > Date.now()+10000 ||
    ![data.active,data.history,data.checks,data.log].every(list => Array.isArray(list) && list.length <= 100) ||
    !data.checks.every(validCheck) || ![...data.active,...data.history].every(row =>
      validCheck(row) && Number.isSafeInteger(row.at) && row.at>0 && row.at<=data.at) ||
    !data.history.every(row => Number.isSafeInteger(row.sequence) && Number.isSafeInteger(row.ordinal)
      && (row.event === null || (typeof row.event === 'string' && Object.hasOwn(patterns,row.event)))) ||
    !data.log.every(row => Number.isSafeInteger(row.sequence) && Number.isSafeInteger(row.at) &&
      typeof row.summary === 'string' && Number.isSafeInteger(row.unknown) &&
      (!row.records || (Array.isArray(row.records) && row.records.every(s=>typeof s==='string'))))) throw new Error('Invalid incident feed.');
  return data;
}

// The public snapshot offers direct status observations only. Never assign
// incident severity, manufacture a recovery from UNKNOWN or send a notification.
export function statusFeed(previous:Feed|null, snapshot:MonitoringSnapshot):Feed|null {
  const at = Date.parse(snapshot.checkedAt ?? '');
  const generatedAt = Date.parse(snapshot.generatedAt);
  if (!Number.isFinite(at) || !Number.isFinite(generatedAt) || (previous && at < previous.at)) return previous;
  // The API recalculates freshness between worker polls. A later rendering
  // of the same cycle can expire evidence but cannot record a transition.
  const sameCycle = previous?.at === at;
  if (sameCycle && generatedAt <= (previous.generatedAt ?? at)) return previous;
  const active:Entry[] = [...previous?.active ?? []];
  const history = [...previous?.history ?? []];
  const checks: Check[] = [];
  for (const env of snapshot.environments) {
    for (const service of env.services) {
      if (service.coverage !== 'DIRECT') continue;
      const {name,status} = service;
      const host = env.monitorHost;
      const row = {name,host,status,detail:service.errorCode?.replaceAll('_',' ') ?? ''};
      checks.push(row);
      const index = active.findIndex(r => r.name === name && r.host === host);
      if (service.freshness !== 'CURRENT' || status === 'UNKNOWN') {
        if (index >= 0) active[index] = {...active[index],detail:'Last confirmed · awaiting fresh evidence'};
        continue;
      }
      if (sameCycle) continue;
      if (index >= 0 && active[index].status === status) {
        active[index] = {...row,at:active[index].at};
        continue;
      }
      if (index >= 0) active.splice(index,1);
      if (status !== 'UP') active.push({...row,at});
      if (index >= 0 || status !== 'UP') history.unshift({...row,at});
    }
  }
  return {at,generatedAt,checks,active,history:history.slice(0,100),log:[]};
}

export function newEvents(previous:number, data:Feed, now:number) {
  return data.history.filter(e => e.event && previous>0 && e.at>previous && e.at<=now && now-e.at<75000);
}

export function useIncidents(snapshot:MonitoringSnapshot|null) {
  const [feed,setFeed] = useState<Feed|null>(null);
  const [revision,setRevision] = useState(0);
  const [failed,setFailed] = useState(false);
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    if (!privateFeed && snapshot) setFeed(prev => statusFeed(prev,snapshot));
  },[snapshot]);
  useEffect(() => {
    let pending = false;
    const stop = new AbortController();
    async function load() {
      setNow(Date.now());
      if (!privateFeed || pending || document.hidden) return;
      pending = true;
      try {
        const response = await fetch('http://127.0.0.1:41839/api/v1/incidents',{
          cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
          signal:AbortSignal.any([stop.signal,AbortSignal.timeout(6000)]),
        });
        if (!response.ok) throw new Error();
        const next = parseFeed(await response.json());
        if (stop.signal.aborted) return;
        setFeed(prev => prev && next.at<=prev.at ? prev : next);
        setFailed(false);
      } catch { if (!stop.signal.aborted) setFailed(true); }
      finally { pending=false; }
    }
    void load();
    const timer = setInterval(load,15000);
    document.addEventListener('visibilitychange',load);
    return () => { stop.abort(); clearInterval(timer); document.removeEventListener('visibilitychange',load); };
  },[revision]);
  return {feed,failed,refresh:()=>setRevision(v=>v+1),stale:!!feed && (failed || now-feed.at>(privateFeed ? 75000 : 45000) || (!privateFeed && !snapshot))};
}
