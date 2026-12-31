import { isStatusPreview } from './monitoring-client';
import type { MonitoringSnapshot } from '../types/monitoring';
import type { Check, Entry, Feed } from './use-incidents';

// Only the dedicated loopback preview may persist public V2 observations.
const journalKey = 'it-notifier-status-v1';
const sources = {
  prometheus: 'Prometheus inventory',
  'prometheus-health': 'Prometheus health check',
  'grafana-health': 'Grafana health check',
};
const stamp = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= Date.now() + 10000;
const short = (s: unknown) => typeof s === 'string' && s.length < 200;
function validRow(row: Check) {
  return short(row.key) && [row.name, row.host, row.detail, row.status].every(short)
    && !('sequence' in row) && !('event' in row) && !('ordinal' in row)
    && (row.confirmed === undefined || ['UP','DOWN','DEGRADED','AVAILABLE','UNAVAILABLE'].includes(row.confirmed))
    && ['UP','DEGRADED','DOWN','UNKNOWN','AVAILABLE','UNAVAILABLE'].includes(row.status);
}

export function readJournal(): Feed | null {
  if (!isStatusPreview()) return null;
  try {
    const raw = localStorage.getItem(journalKey);
    if (!raw || raw.length > 200000) return null;
    const data: Feed = JSON.parse(raw);
    if (!stamp(data.at) || !data.generatedAt || !stamp(data.generatedAt) || data.generatedAt < data.at ||
        !Array.isArray(data.checks) || data.checks.length > 17 ||
        !data.checks.every(row => validRow(row) && !('at' in row)) ||
        !Array.isArray(data.active) || data.active.length > 14 ||
        !Array.isArray(data.history) || data.history.length > 100 ||
        ![...data.active,...data.history].every(row => validRow(row) && stamp(row.at) && row.at <= data.at) ||
        !Array.isArray(data.log) || data.log.length > 20 || !data.log.every(row =>
          stamp(row.at) && row.at <= data.at && row.sequence === row.at && short(row.summary) &&
          Number.isSafeInteger(row.unknown) && Array.isArray(row.records) &&
          row.records.length <= 17 && row.records.every(short))) return null;
    return {at:data.at, generatedAt:data.generatedAt, checks:data.checks, active:data.active,
      history:data.history, log:data.log};
  } catch { return null; }
}

export function statusFeed(previous: Feed | null, snapshot: MonitoringSnapshot): Feed | null {
  const at = Date.parse(snapshot.checkedAt ?? '');
  const generatedAt = Date.parse(snapshot.generatedAt);
  if (!Number.isFinite(at) || !Number.isFinite(generatedAt) || (previous && at < previous.at)) return previous;
  const sameCycle = previous?.at === at;
  if (sameCycle && generatedAt <= (previous.generatedAt ?? at)) return previous;
  const active = [...previous?.active ?? []];
  const history = [...previous?.history ?? []];
  const checks: Check[] = [];

  function observe(row: Check, conclusive: boolean) {
    const matches = (other: Check) => other.key === row.key;
    const index = active.findIndex(matches);
    const before = previous?.checks.find(matches)?.confirmed;
    const {status} = row;
    checks.push({...row, confirmed: conclusive && !sameCycle ? status : before});
    if (!conclusive) {
      if (index >= 0) active[index] = {...active[index], detail:'Last confirmed · awaiting fresh evidence'};
      return;
    }
    // Re-rendering the same cycle can expire evidence, never create a change.
    if (sameCycle) return;
    if (index >= 0 && active[index].status === status) {
      active[index] = {...row, at:active[index].at};
      return;
    }
    if (index >= 0) active.splice(index,1);
    const problem = status !== 'UP' && status !== 'AVAILABLE';
    if (problem) active.push({...row, at});
    if (problem || index >= 0) history.unshift({...row, at, baseline: !before, previousStatus: before});
  }

  for (const env of snapshot.environments) {
    for (const service of env.services) {
      const direct = service.coverage === 'DIRECT';
      const reason = service.errorCode?.replaceAll('_',' ').toLowerCase();
      const detail = [direct ? 'Direct' : service.coverage === 'INDIRECT' ? 'Indirect only' : 'No current signal', reason,
        service.status === 'UNKNOWN' && service.lastKnownStatus ? 'Last known '+service.lastKnownStatus : '']
        .filter(Boolean).join(' · ');
      observe({key:env.id+'/'+service.id, name:service.name, host:env.monitorHost, status:service.status, detail},
        direct && service.freshness === 'CURRENT' && service.status !== 'UNKNOWN');
    }
  }
  for (const source of snapshot.sources) {
    observe({key:'source/'+source.id, name:sources[source.id], host:'Monitoring source', status:source.availability,
      detail:source.errorCode?.replaceAll('_',' ').toLowerCase() ?? ''}, source.availability !== 'UNKNOWN');
  }
  const count = (status: string) => checks.filter(c => c.status === status).length;
  const log = [...previous?.log ?? []];
  if (!sameCycle) log.unshift({
    at, sequence:at, unknown:count('UNKNOWN'),
    summary:count('UP')+' up · '+count('DOWN')+' down · '+count('DEGRADED')+' degraded · '+count('UNAVAILABLE')+' sources unavailable',
    records:checks.map(c => [c.host,c.name,c.status,c.detail].filter(Boolean).join(' · ')),
  });
  return {at, generatedAt, checks, active, history:history.slice(0,100), log:log.slice(0,20)};
}

// The preview coordinates updates across tabs. Public pages only use their own state.
// The first response in each window is silent even with a saved journal.
export function recordSnapshot(current: Feed | null, snapshot: MonitoringSnapshot, first: boolean) {
  const saved = readJournal();
  const previous = saved && (!current || saved.at > current.at ||
    (saved.at === current.at && saved.generatedAt! >= current.generatedAt!)) ? saved : current;
  const feed = statusFeed(previous, snapshot);
  let stored = !!saved && saved === previous;
  let changes: Entry[] = [];
  if (feed && feed !== previous) {
    if (isStatusPreview()) {
      try {
        localStorage.setItem(journalKey, JSON.stringify(feed));
        stored = true;
      } catch { stored = false; }
    }
    if (!first && previous && feed.at > previous.at && feed.at - previous.at < 45000 &&
        Date.parse(snapshot.generatedAt) - feed.at < 45000) {
      changes = feed.history.filter(row => !row.baseline && row.at === feed.at);
    }
  }
  return {feed, stored, changes};
}
