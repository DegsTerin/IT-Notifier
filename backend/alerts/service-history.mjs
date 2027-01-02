// Read-only input to the isolated acceptance run. A range selector returns
// actual scrape times. Instant query_range steps would repeat old samples.
import { databaseSignals, snapshotCatalogue } from '@it-notifier/contracts';
import { signalLifetime } from '@it-notifier/domain';
import { metric, selectors } from '@it-notifier/infrastructure/prometheus';
import { readJson } from '../../ops/cloudflare/worker/snapshot.js';

const endpoint='http://127.0.0.1:9090/api/v1/query?';
const unknown={status:'UNKNOWN',observedAt:null};
const services=snapshotCatalogue.filter(s=>s.source==='prometheus');
const collector='windows_exporter_collector_success';
const completed='it_notifier_mssql_check_timestamp_seconds';

// Single forward cursor per metric. Never substitute the evaluation time for
// an absent point or combine a previous database result with a new scrape.
export function historyReader(payload,labels,name,extra={}) {
  const rows=payload?.data?.result;
  if (payload?.status!=='success' || payload.warnings?.length ||
      payload.data?.resultType!=='matrix' || !Array.isArray(rows)) throw Error('Invalid history');
  if (rows.length!==1) return ()=>unknown;
  const {metric:series,values}=rows[0];
  if (!Array.isArray(values)) throw Error('Invalid series');
  let previous=0;
  for (const pair of values) {
    if (!Array.isArray(pair) || pair.length!==2 || !Number.isFinite(pair[0]) ||
        Math.round(pair[0]*1000)<=previous) throw Error('Invalid sample time');
    previous=Math.round(pair[0]*1000);
  }
  let cursor=-1;
  return (at,scrape)=>{
    while (cursor+1<values.length && Math.round(values[cursor+1][0]*1000)<=at) cursor++;
    if (cursor<0) return unknown;
    const time=Math.round(values[cursor][0]*1000);
    if (time>at || at-time>=signalLifetime) return unknown;
    const point={status:'success',data:{resultType:'matrix',result:[{metric:series,values:[values[cursor]]}]}};
    const {status,observedAt}=metric(point,labels,name,extra,scrape ?? new Date(time).toISOString(),at);
    return {status,observedAt};
  };
}

async function load(labels,name,end,extra={}) {
  const selector=Object.entries({...labels,...extra}).map(([k,v])=>k+'='+JSON.stringify(v)).join(',');
  const params=new URLSearchParams({query:name+'{'+selector+'}[24h]',time:String(end/1000)});
  const response=await fetch(endpoint+params,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000)});
  if (response.status!==200) {
    await response.body?.cancel();
    throw Error('History unavailable');
  }
  return historyReader(await readJson(response,524288),labels,name,extra);
}

export function readingsAt(readers,at) {
  const targets=new Map();
  for (const [key,read] of readers.targets) targets.set(key,read(at));
  return services.map(({key,id,environment,source})=>{
    const info={id,environment,source};
    const signal=databaseSignals[key];
    if (!signal) return {...info,...(targets.get(key) ?? unknown)};
    const exporter=targets.get(signal.owner);
    if (exporter?.status!=='UP') return {...info,...unknown};
    const time=exporter.observedAt;
    const check=readers.databases.get(key)(at,time);
    if (key!=='mssql-connectivity') return {...info,...check};
    const timestamp=readers.completed(at,time);
    if (readers.collector(at,time).status!=='UP' || timestamp.status!=='UP' ||
        check.status==='UNKNOWN') return {...info,...unknown};
    return {...info,status:check.status,observedAt:timestamp.observedAt};
  });
}

export async function serviceHistory(gateway,end) {
  const labels=selectors(gateway);
  if (!labels['windows-exporter']) throw Error('Missing gateway label');
  const targets=new Map(),databases=new Map();
  for (const [key,target] of Object.entries(labels)) targets.set(key,await load(target,'up',end));
  for (const [key,signal] of Object.entries(databaseSignals)) {
    databases.set(key,await load(labels[signal.owner],signal.metric,end));
  }
  const readers={targets,databases,
    collector:await load(labels['windows-exporter'],collector,end,{collector:'textfile'}),
    completed:await load(labels['windows-exporter'],completed,end)};
  return at=>readingsAt(readers,at);
}
