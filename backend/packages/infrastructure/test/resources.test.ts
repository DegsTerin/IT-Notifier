import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canonicalContent, classifySeries, normaliseForInventory, presentFeed, resourceInventory, trafficLimit,
} from '@it-notifier/application';
import { initialIncidentState } from '@it-notifier/domain';
import { sources, type Source } from '@it-notifier/contracts';
import { decide } from '../../application/src/incident-decision.js';
import { samples, expression, resourceCollector } from '../src/resource-collector.js';
import { openResourceReader, openResourceWriter } from '../src/resource-runtime.js';

describe('private resource collection', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const collect = resourceCollector(undefined,100);
  function poll(sourceId:Source) {
    const evaluatedAt = Date.now();
    return collect({sourceId,evaluatedAt,deadlineAt:evaluatedAt+25000,evaluationSequence:1,
      leaseGeneration:1,authorizationGeneration:1,inventoryVersion:'test',evaluationId:'cycle',
      requestId:'request',attemptId:'attempt',ownerId:'owner'},new AbortController().signal);
  }

  it.each([
    ['prometheus-health','prometheus-ready',503],
    ['grafana-health','grafana-health',503],
    ['grafana-health','grafana-health',200],
  ] as const)('records a negative %s check (%s, HTTP %i) without declaring a source outage',async (sourceId,key,status) => {
    const healthy = () => sourceId === 'grafana-health' ? Response.json({database:'ok'}) :
      new Response('Prometheus Server is Ready.');
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(healthy())
      .mockResolvedValueOnce(status === 503 ? new Response('',{status}) : Response.json({database:'failing'}))
      .mockResolvedValueOnce(Response.json({database:'other'}))
      .mockResolvedValueOnce(healthy()));
    const batch = async () => {
      const result = await poll(sourceId);
      return sources.map(id => id === sourceId ? result : {sourceId:id,outcome:'MISSING'} as const);
    };
    const first = decide(initialIncidentState(),await batch(),1,resourceInventory);
    const results = await batch();
    expect(results).toContainEqual({sourceId,outcome:'COMPLETE',checks:[{key,status:'CRITICAL'}]});
    const down = decide(first.nextState,results,2,resourceInventory);
    expect(down.events.map(e=>e.type)).toEqual(['incident.critical']);
    const feed = presentFeed({state:down.nextState,cursor:2,history:[],
      log:[{at:2,sequence:2,results,readings:null}]});
    expect(feed.monitoring.sources.find(s => s.id === sourceId)).toMatchObject({availability:'AVAILABLE'});
    expect(feed.monitoring.environments[0]?.services.find(s=>s.sourceId === sourceId))
      .toMatchObject({status:'DOWN',errorCode:'HEALTH_FAILED',lastKnownStatus:'DOWN'});
    const invalid = await batch();
    expect(invalid).toContainEqual({sourceId,outcome:'INVALID'});
    const held = decide(down.nextState,invalid,3,resourceInventory);
    expect(held.nextState.active).toEqual(down.nextState.active);
    expect(decide(held.nextState,await batch(),4,resourceInventory).events.map(e=>e.type)).toEqual(['incident.resolved']);
  });

  it('requires range responses for recovery but accepts a valid empty matrix',async () => {
    let mode = 'refused';
    vi.stubGlobal('fetch',async (url:string) => {
      if (url.includes('/query?')) return Response.json({status:'success',data:{resultType:'vector',result:[]}});
      if (mode === 'refused') throw new Error('Connection refused',{cause:{code:'ECONNREFUSED'}});
      if (mode === 'invalid') return new Response('',{status:503});
      return Response.json({status:'success',data:{resultType:'matrix',result:[]}});
    });
    await expect(poll('prometheus')).resolves.toEqual({sourceId:'prometheus',outcome:'CONNECTION_FAILED'});
    mode = 'invalid';
    await expect(poll('prometheus')).resolves.toEqual({sourceId:'prometheus',outcome:'INVALID'});
    mode = 'empty';
    await expect(poll('prometheus')).resolves.toMatchObject({outcome:'COMPLETE'});
  });

  it('requires independent PostgreSQL evidence and preserves an incident across lost scrapes',async () => {
    let samples: number[] = [];
    vi.stubGlobal('fetch',async (url:string) => {
      if (url.includes('/query?')) return Response.json({status:'success',data:{resultType:'vector',result:[]}});
      const params = new URL(url).searchParams;
      const query = params.get('query')!;
      const end = Number(params.get('end'));
      const result = [];
      if (query.startsWith('pg_up{')) {
        const metric = {job:'postgres_destination',instance:'127.0.0.1:9187',monitor_host:'PostgreSQL 18 - Ubuntu 24.04 - WSL2'};
        expect(query).toContain('timestamp(pg_up{');
        expect(query).toContain('group_left timestamp(up{');
        expect(query).toContain(' == 1 and ');
        if (samples.length) result.push({metric,values:samples.map((n,i)=>[end-(samples.length-i-1)*30,String(n)])});
      }
      return Response.json({status:'success',data:{resultType:'matrix',result}});
    });
    async function run(state:ReturnType<typeof initialIncidentState>, at:number, values:number[]) {
      samples = values;
      const response = await poll('prometheus');
      const results = sources.map(id=>id === 'prometheus' ? normaliseForInventory(response,resourceInventory)
        : {sourceId:id,outcome:'MISSING'} as const);
      const decision = decide(state,results,at,resourceInventory);
      const feed = presentFeed({state:decision.nextState,cursor:at,history:[],
        log:[{at,sequence:at,results,readings:response.readings}]});
      return {...decision,feed};
    }
    const initial = await run(initialIncidentState(),1,[1]);
    expect(initial.events).toEqual([]);
    const pending = await run(initial.nextState,2,[1,0,0]);
    expect(pending.events).toEqual([]);
    const down = await run(pending.nextState,3,[0,0,0]);
    expect(down.events.map(e=>e.type)).toEqual(['incident.critical']);
    expect(down.feed.monitoring.environments.flatMap(e=>e.services).find(s=>s.id==='postgresql'))
      .toMatchObject({status:'DOWN',errorCode:'CONNECTION_FAILED'});
    expect(down.feed.active[0]?.detail).toBe('Connection failed');
    expect(down.feed.log[0]?.records).toHaveLength(resourceInventory.catalogue.length);
    const missing = await run(down.nextState,4,[]);
    expect(missing.nextState.active).toEqual(down.nextState.active);
    expect((await run(missing.nextState,5,[1])).events.map(e=>e.type)).toEqual(['incident.resolved']);
  });

  it('preserves last known service states and independent successes beyond the collection log',() => {
    const good = sources.map(sourceId=>normaliseForInventory({sourceId,outcome:'COMPLETE',
      checks:resourceInventory.catalogue.filter(d=>d.source===sourceId).map(d=>({
        key:d.key,status:d.key==='windows-exporter'?'CRITICAL':'CLEAR',
      }))},resourceInventory));
    const baseline = decide(initialIncidentState(),good,1,resourceInventory);
    const results = sources.map((sourceId,i)=>i===0 ? {sourceId,outcome:'TIMEOUT'} as const : good[i]!);
    const state = decide(baseline.nextState,results,22,resourceInventory).nextState;
    const outage = {at:22,sequence:22,results,readings:null};
    const prior = {at:1,sequence:1,results:good,readings:null};
    for (const input of [{log:[outage,prior]},{log:[outage],lastSuccess:{prometheus:1}}]) {
      const {monitoring,checks,log} = presentFeed({cursor:22,state,history:[],...input});
      expect(checks).toHaveLength(resourceInventory.catalogue.length);
      expect(checks.find(c=>c.name==='Windows Exporter')).toMatchObject({status:'UNKNOWN',detail:'Source · TIMEOUT'});
      expect(log[0]?.unknown).toBe(resourceInventory.catalogue.length-2);
      expect(monitoring.sources[0]).toMatchObject({availability:'UNAVAILABLE',lastSuccessAt:new Date(1).toISOString()});
      expect(monitoring.sources[1]?.lastSuccessAt).toBe(new Date(22).toISOString());
      const services = monitoring.environments.flatMap(env=>env.services);
      expect(services.find(s=>s.id==='windows-exporter')).toMatchObject({status:'UNKNOWN',lastKnownStatus:'DOWN'});
      expect(services.find(s=>s.id==='node-exporter')).toMatchObject({status:'UNKNOWN',lastKnownStatus:'UP'});
      expect(services.find(s=>s.id==='mysql')?.lastKnownStatus).toBeNull();
    }
  });
});

describe('resource thresholds', () => {
  it.each(['cpu','memory','disk','disk-data'])('requires five minutes above the %s threshold',kind => {
    const limit = kind.startsWith('disk') ? 80 : 85;
    const high = Array<number>(11).fill(limit+1);
    expect(classifySeries(high,kind,100)).toBe('WARNING');
    expect(classifySeries(high.slice(1),kind,100)).toBe('PENDING');
    expect(classifySeries([limit,...high.slice(1)],kind,100)).toBe('PENDING');
    expect(classifySeries([...high,limit],kind,100)).toBe('CLEAR');
    expect(classifySeries([NaN],kind,100)).toBe('UNKNOWN');
  });
  it.each(['traffic-in','traffic-out'])('uses strict decimal Mbps for %s',kind => {
    expect(trafficLimit()).toBe(100);
    expect(classifySeries([100],kind,100)).toBe('CLEAR');
    expect(classifySeries([100.1],kind,100)).toBe('WARNING');
    expect(classifySeries([150],kind,trafficLimit('200'))).toBe('CLEAR');
    expect(()=>trafficLimit('0')).toThrow();
    const q = expression({job:'wsl',instance:'test',monitor_host:'x'},kind);
    expect(q).toContain('max by (job,instance,monitor_host)');
    expect(q).toContain('[5m]');
    expect(q).toContain('* 8 / 1000000');
    expect(q).toContain('device!="lo"');
  });
  it('requires sustained exporter failure and does not treat a gap as a failure',()=>{
    expect(classifySeries([0],'up',100)).toBe('PENDING');
    expect(classifySeries([1,0,0],'up',100)).toBe('PENDING');
    expect(classifySeries([0,0,0],'up',100)).toBe('CRITICAL');
    expect(classifySeries([],'up',100)).toBe('UNKNOWN');
    expect(classifySeries([0,0,1],'up',100)).toBe('CLEAR');
  });
  const labels = {job:'windows',instance:'test',monitor_host:'test'};
  const matrix = (values:unknown[]) => ({status:'success',data:{resultType:'matrix',result:[{metric:labels,values}]}});
  it('rejects stale, discontinuous, ambiguous and non-finite samples',()=>{
    const m=matrix([[30,'1'],[60,'0'],[90,'1']]);
    expect(samples(m,labels,90)).toEqual([1,0,1]);
    expect(samples(m,labels,120)).toEqual([]);
    expect(samples(matrix([[30,'0'],[90,'0']]),labels,90)).toEqual([]);
    expect(samples(matrix([[90,'NaN']]),labels,90)).toEqual([]);
    expect(samples(m,{...labels,job:'node'},90)).toEqual([]);
    m.data.result.push(m.data.result[0]!);
    expect(samples(m,labels,90)).toEqual([]);
  });
  it('pins the additional catalogue and restricts the SQL read model',()=>{
    const sql=readFileSync(new URL('../../../migrations/011_resource_alerts.sql',import.meta.url),'utf8');
    expect(sql).toContain(createHash('sha256').update(JSON.stringify(resourceInventory)).digest('hex'));
    expect(sql).toContain('REVOKE ALL ON FUNCTION :"namespace".resource_feed() FROM PUBLIC, it_notifier_api, it_notifier_worker');
    expect(sql).toContain("e.status='committed'");
    expect(sql).toContain("FROM incident_scopes s WHERE scope_id='resource-alerts-v1'");
    expect(sql).toContain('answer := incident_observe(');
  });
  it('retains the private feed boundary while finding committed successes outside the log',()=>{
    const sql=readFileSync(new URL('../../../migrations/012_resource_last_success.sql',import.meta.url),'utf8');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION :"namespace".resource_feed()');
    expect(sql).toContain("o.scope_id='resource-alerts-v1' AND o.source_id=src.id AND o.outcome='COMPLETE'");
    expect(sql).toContain("e.status='committed' AND o.evaluation_sequence<=s.evaluation_cursor");
    expect(sql).toContain('ORDER BY o.evaluation_sequence DESC LIMIT 1');
    expect(sql).toContain("FROM incident_scopes s WHERE scope_id='resource-alerts-v1'");
    expect(sql).toContain('REVOKE ALL ON FUNCTION :"namespace".resource_feed() FROM PUBLIC, it_notifier_api, it_notifier_worker');
    expect(sql).not.toMatch(/\bGRANT\b/i);
  });
  it('denies operational targets before opening a connection',async()=>{
    await expect(openResourceReader({})).rejects.toThrow();
    await expect(openResourceWriter({RESOURCE_ALERTS:'yes',RUNTIME_PROFILE:'persistent-local'})).rejects.toThrow();
  });
  it('preserves N01 baseline, opening, deduplication, loss and recovery',()=>{
    const key = 'windows-exporter-memory';
    function run(state: ReturnType<typeof initialIncidentState>, at:number, status:'WARNING'|'UNKNOWN'|'CLEAR') {
      const results = sources.map(sourceId=>normaliseForInventory({sourceId,outcome:'COMPLETE',
        checks:resourceInventory.catalogue.filter(d=>d.source===sourceId)
          .map(d=>({key:d.key,status:d.key===key?status:'CLEAR'}))},resourceInventory));
      const decision = decide(state, JSON.parse(canonicalContent(results,resourceInventory)), at,resourceInventory);
      return {...decision,results};
    }
    const first = run(initialIncidentState(),1,'CLEAR');
    const open = run(first.nextState,2,'WARNING');
    expect(open.events.map(e=>e.type)).toEqual(['incident.warning']);
    const repeated = run(open.nextState,3,'WARNING');
    expect(repeated.changes).toEqual([]);
    const unknown = run(repeated.nextState,4,'UNKNOWN');
    expect(unknown.nextState.active).toEqual(open.nextState.active);
    expect(run(unknown.nextState,5,'CLEAR').events.map(e=>e.type)).toEqual(['incident.resolved']);
    const readings = {[key]:87.5};
    const feed = presentFeed({cursor:2,state:open.nextState,
      log:[{at:2,sequence:2,results:open.results,readings}],
      history:[{sequence:2,ordinal:1,change:open.changes[0],event:'incident.warning',readings}]});
    expect(feed.active[0]?.detail).toContain('87.50%');
    expect(feed.history[0]?.status).toBe('OPENED');
    expect(JSON.stringify(feed)).not.toContain('eventId');
  });
});
