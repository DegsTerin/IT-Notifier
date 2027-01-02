// Fixed read-only endpoints. No private label, series or URL reaches the PWA.
import { resourceChecks } from '@it-notifier/application';
import { hosts, snapshotCatalogue } from '@it-notifier/contracts';
import { selectors } from '@it-notifier/infrastructure/prometheus';
import { expression, samples } from '../packages/infrastructure/dist/resource-collector.js';
import { projectSnapshot, readJson } from '../../ops/cloudflare/worker/snapshot.js';

const origin = 'https://it-notifier.degsterin.com';
const path = '/api/v1/monitoring/snapshot';
const local = 'http://127.0.0.1:41827';
const api = 'https://it-notifier-api.degsterin.com';
const prometheus = 'http://127.0.0.1:9090/api/v1/query_range?';
const validName = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;

async function json(url, signal, limit) {
  const result = await fetch(url, {signal:AbortSignal.any([signal,AbortSignal.timeout(4000)]),
    redirect:'error', credentials:'omit', cache:'no-store', headers:{Origin:origin}});
  if (result.status !== 200) {
    await result.body?.cancel();
    throw Error('Observation failed');
  }
  return readJson(result,limit);
}

export async function snapshot(signal, independent = false) {
  const data = projectSnapshot(await json((independent ? api : local)+path,signal,16384));
  const age = Date.now() - Date.parse(data.checkedAt);
  if (!(age >= 0 && age < 45000)) throw Error('Stale snapshot');
  return data;
}

export function serviceReadings(data) {
  const readings = snapshotCatalogue.map(({environment,id,source}) => {
    const item = data?.environments.find(e => e.id === environment)?.services.find(row => row.id === id);
    const status = item?.coverage === 'DIRECT' && item.freshness === 'CURRENT' ? item.status : 'UNKNOWN';
    return {environment,id,source,status,observedAt:item?.observedAt ?? null};
  });
  readings.push({environment:'ubuntu-wsl2',id:'loki',source:'loki-ready',
    status:data?.lokiReadiness?.status ?? 'UNKNOWN',observedAt:data?.lokiReadiness?.observedAt ?? null});
  return readings;
}

const select = labels => Object.entries(labels).map(([k,v]) => k+'='+JSON.stringify(v)).join(',');
const fresh = series => '('+series+' and (time() - timestamp('+series+') < 45))';
const rate = (series, duration='5m') => '(rate('+series+'['+duration+']) and '+fresh(series)+
  ' and (count_over_time('+series+'['+duration+']) >= '+(duration==='5m'?9:2)+'))';

// Bind adapter roles explicitly to verified device IDs. Never infer a GPU from
// its current position in the list or use a transient LUID as a persistent ID.
export function gpuRules(labels, adapters) {
  const result = [];
  const used = new Set();
  for (const [role, device] of Object.entries(adapters)) {
    if (!['dedicated','integrated'].includes(role) || typeof device !== 'string' || !device ||
        device.length > 240 || /[\x00-\x1f]/.test(device) || used.has(device)) throw Error('Invalid GPU mapping');
    used.add(device);
    const id = role === 'integrated' ? 'gpu-integrated' : 'gpu';
    const filter = select({...labels,device_id:device});
    const group = 'job,instance,monitor_host,device_id,luid';
    const engines = rate('windows_gpu_engine_time_seconds_total{'+filter+'}', '1m');
    const usedBytes = fresh('windows_gpu_adapter_memory_dedicated_bytes{'+filter+'}');
    const capacity = fresh('windows_gpu_dedicated_video_memory_size_bytes{'+filter+'}');
    const matches = {environment:'windows-notebook',labels:{...labels,device_id:device}};
    const healthy = ' and on(job,instance,monitor_host) ('+fresh('up{'+select(labels)+'}')+' == 1)';
    result.push({...matches,metric:id,query:'(100 * max by ('+group+',phys) (sum by ('+group+',phys,eng) ('+engines+')))'+healthy},
      {...matches,metric:id+'-memory',query:'(100 * '+usedBytes+' / on('+group+') group_left() ('+capacity+' > 0))'+healthy});
  }
  return result;
}

export function dockerRules(containers) {
  if (!Array.isArray(containers) || containers.length > 32 || new Set(containers).size !== containers.length) throw Error('Invalid container list');
  return containers.flatMap(name => {
    if (typeof name !== 'string' || !validName.test(name)) throw Error('Invalid container name');
    const labels = {job:'cadvisor',name};
    const metric = (key, filters='') => 'container_'+key+'{'+select(labels)+filters+'}';
    const group = 'job,instance,id,name';
    const quotient = (a,b) => '100 * '+a+' / on('+group+') ('+b+' > 0)';
    const cpu = rate(metric('cpu_usage_seconds_total',',cpu="total"'));
    const limit = fresh(metric('spec_cpu_quota'))+' / '+fresh(metric('spec_cpu_period'));
    const disk = quotient(fresh(metric('fs_usage_bytes')),fresh(metric('fs_limit_bytes'))).replace(group,group+',device');
    const traffic = direction => 'max by ('+group+') ('+rate(metric('network_'+direction+'_bytes_total',',interface!="lo"'))+') * 8 / 1000000';
    return Object.entries({
      cpu:quotient(cpu,'('+limit+')'),
      memory:quotient(fresh(metric('memory_working_set_bytes')),fresh(metric('spec_memory_limit_bytes'))),
      disk:'max by ('+group+') ('+disk+')',
      'traffic-in':traffic('receive'), 'traffic-out':traffic('transmit'),
    }).map(([metric,query]) => ({environment:'docker-desktop',resourceIdentity:name,metric,labels,
      query:'('+query+') and on(job,instance) ('+fresh('up{job="cadvisor"}')+' == 1)'}));
  });
}

export function rules({gateway,adapters={},containers=[]}) {
  const targets = selectors(gateway);
  if (!targets['windows-exporter']) throw Error('Missing trusted gateway label');
  return [...resourceChecks.map(({environment,metric,exporter}) => {
    const labels = targets[exporter];
    return {environment,metric,labels,query:expression(labels,metric,true)};
  }),...gpuRules(targets['windows-exporter'],adapters),...dockerRules(containers)];
}

export async function collectResources(inventory, end, signal) {
  const rows = [];
  let valid = 0;
  const pending = [...inventory];
  async function consume() {
    while (pending.length) {
      const {environment,resourceIdentity,metric,labels,query} = pending.shift();
      const params = new URLSearchParams({query,start:String(end-300),end:String(end),step:'30'});
      let values = [];
      try {
        const data = await json(prometheus+params,signal,262144);
        if (data?.status === 'success' && data.data?.resultType === 'matrix' &&
            Array.isArray(data.data.result) && !data.warnings?.length) {
          values = samples(data,labels,end);
          if (values.length) valid++;
        }
      } catch { signal.throwIfAborted(); }
      rows.push({environment,resourceIdentity,metric,values});
    }
  }
  await Promise.all(Array.from({length:4},consume));
  return {available:valid > 0, rows};
}

// Only an explicitly configured independent probe can establish host failure.
async function hostProbes(environments, end, signal) {
  return Object.fromEntries(await Promise.all(environments.map(async environment => {
    if (!Object.hasOwn(hosts,environment)) throw Error('Unknown probe environment');
    const labels = {job:'it-notifier-hosts',environment};
    const selector = select(labels);
    const query = fresh('probe_success{'+selector+'}')+' and on(job,instance) ('+fresh('up{'+selector+'}')+' == 1)';
    const params = new URLSearchParams({query,start:String(end),end:String(end),step:'30'});
    const data = await json(prometheus+params,signal,16384).catch(()=>null);
    const value = samples(data,labels,end).at(-1);
    return [environment,value===1?'UP':value===0?'DOWN':'UNKNOWN'];
  })));
}

export async function collect(config, clock = Date.now()) {
  const signal = AbortSignal.timeout(20000);
  const end = Math.floor(clock/30000)*30;
  const inventory = rules(config);
  if (config.localGraphics && Object.keys(config.adapters ?? {}).length) throw Error('Choose one GPU source');
  const [data,resources,probes,graphics] = await Promise.all([
    snapshot(signal).catch(()=>null),
    collectResources(inventory,end,signal),
    hostProbes(config.probes ?? [],end,signal),
    config.localGraphics?.(signal,end*1000),
  ]);
  return {at:end*1000, probes, graphics, checkedAt:data?.checkedAt, sources:data?.sources, services:serviceReadings(data), resources};
}
