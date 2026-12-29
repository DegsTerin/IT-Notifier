import { catalogue, hosts, sources, pushEvents, type Snapshot, type Environment, type Source, type Definition } from '@it-notifier/contracts';
import type { EvaluationChange, IncidentState } from '@it-notifier/domain';
import type { DurableResult } from './incident-canonical.js';
import { checkName, limits, resourceInventory } from './resource-checks.js';

type Readings = Record<string,number> | null;
interface CycleLog { at:number; sequence:number; results:DurableResult[]; readings:Readings }
interface Feed {
  state:IncidentState;
  cursor:number;
  lastSuccess?: Partial<Record<Source, number>>;
  log:CycleLog[];
  history:Array<{sequence:number; ordinal:number; change:EvaluationChange; event:string|null; readings:Readings}>;
}

function description(key:string, readings:Readings) {
  const def = resourceInventory.catalogue.find(d => d.key === key);
  if (!def) throw new Error('Invalid check.');
  const value = readings?.[key];
  if (!('metric' in def)) return value === 0 ? 'Scrape failed' : value === 1 ? 'Scrape successful' : '';
  const traffic = def.metric.startsWith('traffic-');
  const threshold = traffic ? readings?.trafficLimit :
    def.metric === 'cpu' ? limits.cpu : def.metric === 'memory' ? limits.memory : limits.disk;
  const unit = traffic ? ' Mbps' : '%';
  return value === undefined || !Number.isFinite(value) ? 'No current reading' :
    value.toFixed(2)+unit+' · Limit '+threshold+unit+(traffic ? ' · 5 min average' : ' · 5 min sustained');
}

function sourceName(id:string) {
  if (!sources.some(s => s === id)) throw new Error('Invalid source.');
  return {name:id,host:'Monitoring source',detail:''};
}

// In the private preview the same committed cycle also supplies the service cards.
// The evaluation time is a check time. There is no raw scrape time in this projection.
function serviceStatus(cycle: CycleLog, service: Definition) {
  if (service.coverage !== 'DIRECT') return 'UNKNOWN';
  const feed = cycle.results.find(r => r.sourceId === service.source);
  if (feed?.outcome !== 'COMPLETE') return 'UNKNOWN';
  const check = feed.checks.find(c => c.key === service.key);
  if (check?.status === 'CLEAR') return 'UP';
  if (check?.status === 'CRITICAL' || (service.method === 'prometheus_target' &&
    check?.status === 'PENDING' && cycle.readings?.[service.key] === 0)) return 'DOWN';
  return 'UNKNOWN';
}

function monitoring(latest: CycleLog, {state, log, lastSuccess}: Feed): Snapshot {
  const checkedAt = new Date(latest.at).toISOString();
  const feeds = new Map(latest.results.map(r => [r.sourceId,r]));
  const known = new Map<string,'UP'|'DOWN'>();
  // The committed baseline survives outages longer than the display window.
  for (const source of state.sources) {
    for (const {identity,sourceSeverity} of source.conditions) {
      const {key} = checkName(identity.environmentId,identity.targetId);
      if (sourceSeverity === null) known.set(key,'UP');
      else if (sourceSeverity === 'CRITICAL') known.set(key,'DOWN');
    }
  }
  for (const cycle of [...log].reverse()) {
    for (const service of catalogue) {
      const status = serviceStatus(cycle,service);
      if (status !== 'UNKNOWN') known.set(service.key,status);
    }
  }
  return {schemaVersion:2,checkedAt,generatedAt:new Date().toISOString(),
    sources:sources.map(id => {
      const outcome = feeds.get(id)?.outcome;
      const success = lastSuccess?.[id] ?? log.find(c => c.results.some(
        r => r.sourceId === id && r.outcome === 'COMPLETE'))?.at;
      if (success !== undefined && (!Number.isSafeInteger(success) || success <= 0 || success > latest.at)) {
        throw new Error('Invalid last successful check.');
      }
      return {id,availability:outcome === 'COMPLETE' ? 'AVAILABLE' :
        outcome === 'CONNECTION_FAILED' || outcome === 'TIMEOUT' ? 'UNAVAILABLE' : 'UNKNOWN',
        lastSuccessAt:success === undefined ? null : new Date(success).toISOString(),
        errorCode:outcome === 'TIMEOUT' ? 'SOURCE_TIMEOUT' : outcome === 'CONNECTION_FAILED' ? 'SOURCE_UNAVAILABLE' : null};
    }),
    environments:(Object.keys(hosts) as Environment[]).map(id => {
      const services:Snapshot['environments'][number]['services'] = catalogue.filter(d => d.environment === id).map(d => {
        const status = serviceStatus(latest,d);
        return {id:d.id,name:d.name,sourceId:d.source,targetType:d.type,coverage:d.coverage,status,
          lastKnownStatus:known.get(d.key) ?? null,observedAt:null,checkedAt,isAvailable:status !== 'UNKNOWN',
          freshness:status === 'UNKNOWN' ? 'MISSING' : 'CURRENT',
          errorCode:status === 'DOWN' ? d.method === 'http_health' ? 'HEALTH_FAILED' : 'SCRAPE_FAILED' : null};
      });
      return {id,monitorHost:hosts[id],status:'UNKNOWN',services,targetCount:services.length,
        healthyTargetCount:services.filter(s=>s.status==='UP').length,directCount:services.filter(s=>s.coverage==='DIRECT').length};
    })};
}

// Project known catalogue names, never provider labels, raw events or device identifiers.
export function presentFeed(input:unknown) {
  const {state,cursor,log,history} = input as Feed;
  const latest = log[0];
  if (!latest || latest.sequence !== cursor || latest.at !== state.lastEvaluatedAt || log.length>20 ||
      history.length>100 || !Number.isSafeInteger(latest.at)) throw new Error('Invalid incident feed.');
  const presentChecks = (cycle:CycleLog) => cycle.results.flatMap(r => r.outcome === 'COMPLETE' ? r.checks.map(c => {
    const def = resourceInventory.catalogue.find(d => d.key === c.key && d.source === r.sourceId);
    if (!def) throw new Error('Invalid check.');
    return {name:def.name,host:checkName(def.environment,def.id).host,status:c.status,
      detail:description(c.key,cycle.readings),key:c.key};
  }) : []);
  const checks = presentChecks(latest);
  const active = state.active.map(item => {
    const {host,name,key} = checkName(item.identity.environmentId,item.identity.targetId);
    const check = checks.find(c => c.key === key);
    return {host,name,at:item.openedAt,status:item.consolidatedSeverity,
      detail:check?.status === item.consolidatedSeverity ? check.detail : 'Last confirmed · awaiting fresh evidence'};
  });
  const outages = state.sources.flatMap(s => s.unavailableSince === null ? [] :
    [{...sourceName(s.sourceId),at:s.unavailableSince,status:'UNAVAILABLE'}]);
  const activity = history.map(({sequence,ordinal,change,event,readings}) => {
    if (event !== null && !pushEvents.some(t => t === event)) throw new Error('Invalid notification.');
    const common = {sequence,ordinal,at:change.evaluatedAt,event};
    if (change.kind === 'source') return {...common,...sourceName(change.sourceId),
      status:change.type === 'source.recovered' ? 'RECOVERED' : 'UNAVAILABLE'};
    const {host,name,key} = checkName(change.identity.environmentId,change.identity.targetId);
    return {...common,host,name,status:change.kind.toUpperCase(),detail:[
      [change.previousConsolidatedSeverity,change.consolidatedSeverity].filter(Boolean).join(' → '),
      description(key,readings),'v'+change.version,
    ].filter(Boolean).join(' · ')};
  });
  return {at:latest.at,monitoring:monitoring(latest,input as Feed),active:[...outages,...active],history:activity,
    checks:checks.map(({host,name,detail,status}) => ({host,name,detail,status})),
    log:log.map(cycle => ({at:cycle.at,sequence:cycle.sequence,
      records:presentChecks(cycle).filter(c => c.detail && c.detail !== 'No current reading')
        .map(({host,name,detail}) => host+' · '+name+' · '+detail.split(' · ')[0]),
      summary:cycle.results.map(r =>
      sourceName(r.sourceId).name+' '+r.outcome).join(' · '),
      unknown:cycle.results.reduce((sum,r) => sum+(r.outcome === 'COMPLETE' ?
        r.checks.filter(c => ['UNKNOWN','STALE'].includes(c.status)).length : 0),0)}))};
}
