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
  if (key === 'pg-connectivity') return value === 0 ? 'Connection failed' :
    value === 1 ? 'Connection successful' : 'No current reading';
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
  if (check?.status === 'CRITICAL' || ((service.method === 'prometheus_target' || service.key === 'pg-connectivity') &&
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
          errorCode:status === 'DOWN' ? d.method === 'http_health' ? 'HEALTH_FAILED' :
            d.key === 'pg-connectivity' ? 'CONNECTION_FAILED' : 'SCRAPE_FAILED' : null};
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
  const presentChecks = (cycle:CycleLog) => {
    const results = new Map(cycle.results.map(result => [result.sourceId, result]));
    for (const result of cycle.results) {
      if (result.outcome === 'COMPLETE' && result.checks.some(c =>
        !resourceInventory.catalogue.some(d => d.key === c.key && d.source === result.sourceId))) {
        throw new Error('Invalid check.');
      }
    }
    return resourceInventory.catalogue.map(def => {
      const source = results.get(def.source);
      const check = source?.outcome === 'COMPLETE' ? source.checks.find(c => c.key === def.key) : undefined;
      const status = def.coverage === 'INDIRECT' ? 'INDIRECT' : check ? check.status : 'UNKNOWN';
      return {name:def.name,host:checkName(def.environment,def.id).host,status,
        detail:status === 'INDIRECT' ? 'No direct connectivity check' : check ? description(def.key,cycle.readings)
          : 'Source · '+(source?.outcome ?? 'MISSING'),key:def.key};
    });
  };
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
    log:log.map(cycle => {
      const rows = presentChecks(cycle);
      return {at:cycle.at,sequence:cycle.sequence,
        records:rows.map(({host,name,status,detail}) => [host,name,status,detail].filter(Boolean).join(' · ')),
        summary:cycle.results.map(r => sourceName(r.sourceId).name+' '+r.outcome).join(' · '),
        unknown:rows.filter(c => ['UNKNOWN','STALE','INDIRECT'].includes(c.status)).length};
    })};
}
