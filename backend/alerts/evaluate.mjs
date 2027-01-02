import { evaluateIncidents, limits, presentationCode, proposedThresholds } from '@it-notifier/application';
import { hosts, sources } from '@it-notifier/contracts';

export const emptyState = () => ({
  incidents:{lastEvaluatedAt:null,active:[],sources:[]}, streaks:{}, checkedAt:null,
});
const identity = (environmentId,targetId,resourceIdentity) => ({
  environmentId,targetId,conditionType:targetId.startsWith('resource-')?'usage':'availability',
  ...(resourceIdentity && {resourceIdentity}),
});
const valid = (v,max) => Number.isFinite(v) && v >= 0 && v <= max;

// Confirmation requires complete five-minute windows and recovery requires
// two minutes below the return threshold. An incomplete window cannot close an alert.
export function utilisation(metric, values, previous, policy = {}) {
  const traffic = metric.startsWith('traffic-');
  const kind = traffic ? 'traffic' : metric.startsWith('gpu') ? (metric.endsWith('memory') ? 'dedicated':'gpu')
    : metric.startsWith('disk') ? 'disk' : metric;
  const warning = kind === 'traffic' ? policy.traffic ?? limits.traffic :
    limits[kind] ?? (policy.enableGpu && proposedThresholds[kind+'Warning']);
  const critical = policy.enableCritical ? proposedThresholds[kind+'Critical'] : undefined;
  if (!Number.isFinite(warning) || warning <= 0 || !values.length ||
      values.some(v=>!valid(v,traffic ? Infinity : 100))) return 'UNKNOWN';
  if (traffic) return values.at(-1) > warning ? 'WARNING' : 'CLEAR';
  if (values.length !== 11) return 'UNKNOWN';
  const above = n => values.every(v=>v>n);
  const returned = n => values.slice(-5).every(v=>v<=n-5);
  if (critical && above(critical)) return 'CRITICAL';
  if (previous === 'CRITICAL' && (!critical || !returned(critical))) return 'PENDING';
  if (above(warning)) return 'WARNING';
  if (previous && !returned(warning)) return 'PENDING';
  return 'CLEAR';
}

export function decide(previous, cycle, policy = {}) {
  const {at,services,resources} = cycle;
  if (!Number.isSafeInteger(at) || at <= 0) throw Error('Invalid cycle');
  if (at <= previous.incidents.lastEvaluatedAt) return null;
  const streaks = {};
  const observations = [];
  const observe = (sourceId,availability,evidence=[]) => observations.push({kind:'checks',sourceId,availability,evidence});
  const enabled = environment => !(policy.maintenanceUntil?.[environment] > at);
  const fresh = cycle.checkedAt && (!previous.checkedAt || Date.parse(cycle.checkedAt)>Date.parse(previous.checkedAt));
  function confirm(key,status,observed=at) {
    if (!['DOWN','UP','DEGRADED'].includes(status) || !Number.isSafeInteger(observed) || observed<=0) return 'UNKNOWN';
    const old = previous.streaks[key];
    // Multiple snapshots can contain the same scrape. A repeated observation
    // cannot advance a streak or establish a change of status.
    if (old && observed <= old.observed) {
      if (observed === old.observed && status === old.status) streaks[key] = old;
      return 'UNKNOWN';
    }
    const continuous = old?.status === status && previous.incidents.lastEvaluatedAt === at-30000 &&
      observed-old.observed <= 45000;
    const since = continuous ? old.since : observed;
    const count = continuous ? old.count+1 : 1;
    streaks[key] = {status,count:Math.min(count,3),since,observed};
    return count < 3 || observed-since < 60000 ? 'PENDING' : status === 'DOWN' ? 'CRITICAL' : status === 'DEGRADED' ? 'WARNING' : 'CLEAR';
  }
  for (const source of [...sources,'loki-ready']) {
    const evidence = services.filter(row=>row.source===source && enabled(row.environment)).map(row=>({
      identity:identity(row.environment,row.id),
      status:confirm(row.environment+'/'+row.id, fresh ? row.status : 'UNKNOWN', Date.parse(row.observedAt)),
    }));
    const availability = source === 'loki-ready' ? services.find(s=>s.id==='loki')?.status === 'UNKNOWN' ?
      'UNAVAILABLE' : 'AVAILABLE' : cycle.sources?.find(s=>s.id===source)?.availability;
    observe(source, fresh ? availability ?? 'UNKNOWN' : 'UNKNOWN',evidence);
  }
  observe('monitoring-api',cycle.checkedAt ? 'AVAILABLE':'UNAVAILABLE');
  function metrics(rows) {
    return rows.filter(row=>enabled(row.environment)).map(row=>{
      const id = identity(row.environment,'resource-'+row.metric,row.resourceIdentity);
      const active = previous.incidents.active.find(x=>x.identity.environmentId===id.environmentId &&
        x.identity.targetId===id.targetId && x.identity.resourceIdentity===id.resourceIdentity);
      return {identity:id,status:utilisation(row.metric,row.values,active?.consolidatedSeverity,policy)};
    });
  }
  observe('resource-collector',resources.available ? 'AVAILABLE':'UNAVAILABLE',metrics(resources.rows));
  const graphics = cycle.graphics;
  observe('windows-graphics', !graphics || !policy.enableGpu || !enabled('windows-notebook') ? 'UNKNOWN' :
    graphics.available ? 'AVAILABLE':'UNAVAILABLE',metrics(graphics?.rows ?? []));
  const probes = [];
  for (const [environment,value] of Object.entries(cycle.probes ?? {})) {
    if (!Object.hasOwn(hosts,environment)) throw Error('Invalid environment');
    if (enabled(environment)) probes.push({identity:identity(environment,'environment'),
      status:confirm(environment,value)});
  }
  observe('environment-probes','AVAILABLE',probes);
  const result = evaluateIncidents(previous.incidents,{
    expectedSources:observations.map(({sourceId,kind})=>({sourceId,kind})),observations,
  },at);
  if (result.disposition !== 'accepted') throw Error('Incomplete evaluation');
  return {state:{incidents:result.nextState,streaks,checkedAt:fresh ? cycle.checkedAt : previous.checkedAt},
    changes:result.changes,events:result.events};
}

export function eventIcon(event) {
  const id = event.incident?.identity;
  if (!id && event.sourceId==='windows-graphics') return 'windows';
  if (!id) return presentationCode(event.sourceId==='loki-ready' ? 'loki' :
    event.sourceId==='resource-collector' ? 'prometheus' : event.sourceId);
  if (id.targetId==='environment') return {'ubuntu-hyperv':'hyperv','ubuntu-wsl2':'wsl',
    'windows-notebook':'windows','docker-desktop':'docker-host'}[id.environmentId];
  return presentationCode(id.targetId,id.environmentId);
}
