import assert from 'node:assert/strict';
import test from 'node:test';
import { sources, hosts } from '@it-notifier/contracts';
import { collect, rules, serviceReadings, dockerRules, gpuRules } from './collect.mjs';
import { decide, emptyState, eventIcon, utilisation } from './evaluate.mjs';
import { alertStore } from './store.mjs';
import { privateAlertAccess } from './private-access.mjs';
import { graphicsWindow, windowsGraphics } from './graphics.mjs';
import { historyReader, readingsAt } from './service-history.mjs';

const policy={enableGpu:true,enableCritical:true};
const inventory=rules({gateway:'192.0.2.1',adapters:{integrated:'adapter1',dedicated:'adapter2'},containers:['db']});
const checks=serviceReadings(null);
const values = n=>Array(11).fill(n);
function run() {
  let state=emptyState(),at=0;
  return ({status='UP',usage=0,probes={},availability='AVAILABLE',live=true,maintenanceUntil}={})=>{
    at+=30000;
    const result=decide(state,{at,checkedAt:live?new Date(at).toISOString():undefined,probes,
      sources:sources.map(id=>({id,availability})),services:checks.map(s=>({...s,status,observedAt:new Date(at).toISOString()})),
      resources:{available:true,rows:inventory.map(({metric,environment,resourceIdentity})=>({
        metric,environment,resourceIdentity,values:values(usage===92 && metric.startsWith('disk') ? 85 : usage),
      }))}},{...policy,maintenanceUntil});
    state=result.state;
    return result.events;
  };
}
test('14 individual service failures and recoveries across source loss, 4 independent environment probes',()=>{
  const poll=run();
  const probes=status=>Object.fromEntries(Object.keys(hosts).map(env=>[env,status]));
  const down={status:'DOWN',probes:probes('DOWN')},up={probes:probes('UP')};
  for (const arg of [up,up,up,down,down]) assert.deepEqual(poll(arg),[]);
  const failed=poll(down);
  assert.equal(failed.length,18);
  assert.ok(failed.every(e=>e.type==='incident.critical' && eventIcon(e)));
  assert.deepEqual(poll(down),[]);
  assert.deepEqual(poll({live:false}).map(e=>e.type),['source.unavailable']);
  assert.deepEqual(poll(up).map(e=>e.type),['source.recovered']);
  assert.deepEqual(poll(up),[]);
  const recovered=poll(up);
  assert.equal(recovered.length,18);
  assert.ok(recovered.every(e=>e.type==='incident.resolved'));
});
test('maintenance and missing evidence cannot manufacture an incident',()=>{
  const poll=run();
  for(let i=0;i<3;i++) poll();
  for(let i=0;i<4;i++) assert.deepEqual(poll({status:'DOWN',maintenanceUntil:Object.fromEntries(Object.keys(hosts).map(h=>[h,1e6]))}),[]);
  for(let i=0;i<3;i++) assert.deepEqual(poll(),[]);
  const lost=poll({availability:'UNAVAILABLE'});
  assert.equal(lost.length,3);
  assert.ok(lost.every(e=>e.type==='source.unavailable'));
  assert.deepEqual(poll({availability:'UNAVAILABLE'}),[]);
  assert.equal(poll().filter(e=>e.type==='source.recovered').length,3);
});
test('all host, adapter and container rules retain distinct identities, thresholds and recovery',()=>{
  assert.equal(inventory.length,25);
  const poll=run();
  assert.deepEqual(poll(),[]);
  const warning=poll({usage:92});
  assert.equal(warning.length,17);
  assert.ok(warning.every(e=>e.type==='incident.warning' && eventIcon(e)));
  const escalation=poll({usage:99});
  assert.equal(escalation.length,17);
  assert.ok(escalation.every(e=>e.type==='incident.escalated'));
  const traffic=poll({usage:101});
  assert.equal(traffic.length,8);
  assert.ok(traffic.every(e=>e.type==='incident.warning' && eventIcon(e)));
  assert.deepEqual(poll({usage:NaN}),[]);
  const back=poll();
  assert.equal(back.length,25);
  assert.ok(back.every(e=>e.type==='incident.resolved'));
  assert.deepEqual(poll(),[]);
});
test('limits remain opt-in and incomplete or impossible evidence cannot clear a failure',()=>{
  assert.equal(utilisation('cpu',values(98)),'WARNING');
  assert.equal(utilisation('gpu',values(99)),'UNKNOWN');
  assert.equal(utilisation('gpu',values(101),null,policy),'UNKNOWN');
  assert.equal(utilisation('disk',values(79),'WARNING'),'PENDING');
  assert.equal(utilisation('cpu',[...values(90).slice(0,7),80,80,80,80],'WARNING'),'PENDING');
  assert.equal(utilisation('memory',values(20).slice(1),'WARNING'),'UNKNOWN');
  assert.equal(utilisation('traffic-out',[100]),'CLEAR');
  assert.throws(()=>gpuRules({},{integrated:'same',dedicated:'same'}));
  assert.throws(()=>dockerRules(['db','db']));
  assert.throws(()=>alertStore({},null));
});

test('public watchdog reports a loss once and a recovery without declaring service failures',()=>{
  const poll=run();
  assert.deepEqual(poll(),[]);
  assert.deepEqual(poll({live:false}).map(e=>[e.sourceId,e.type]),[['monitoring-api','source.unavailable']]);
  assert.deepEqual(poll({live:false}),[]);
  assert.deepEqual(poll().map(e=>[e.sourceId,e.type]),[['monitoring-api','source.recovered']]);
});

const models = {dedicated:'AAAA:0001',integrated:'BBBB:0002'};
const sample = (observedAt,amount=10)=>({observedAt,adapters:Object.values(models).map(model=>({
  model,usage:amount,dedicatedUsed:amount,dedicatedTotal:100,sharedUsed:999,
}))});

test('local graphics requires unique models and an explicit local script, with no competing GPU source',async()=>{
  for (const mapping of [{},{other:models.dedicated},{dedicated:'0'},{...models,integrated:models.dedicated}]) {
    assert.throws(()=>graphicsWindow(mapping));
  }
  for (const path of ['read-gpu.ps1','\\\\share\\read-gpu.ps1','C:\\..\\read-gpu.ps1','C:\\other.ps1']) {
    assert.throws(()=>windowsGraphics(models,path));
  }
  const localGraphics=windowsGraphics(models,'C:\\IT Notifier\\read-gpu.ps1');
  await assert.rejects(collect({gateway:'192.0.2.1',adapters:models,localGraphics}),/one GPU source/);
});

test('device order, missing capacity, ambiguous model and broken intervals cannot invent GPU readings',()=>{
  const append=graphicsWindow(models);
  const first=sample(30000);
  first.adapters.reverse();
  first.adapters[0].usage=0;
  first.adapters[0].dedicatedTotal=0;
  assert.deepEqual(append(first,30000).rows.map(r=>r.values),[[10],[10],[0],[]]);
  const ambiguous=sample(60000);
  ambiguous.adapters.push(ambiguous.adapters[0]);
  assert.deepEqual(append(ambiguous,60000).rows.map(r=>r.values),[[],[],[0,10],[10]]);
  for(const [time,now] of [[60000,90000],[120001,120000],[120000,150000]]) {
    assert.equal(append(sample(time),now).available,false);
  }
  append(sample(180000),180000);
  assert.ok(append(sample(240000),240000).rows.every(r=>r.values.length===1));
  assert.equal(append(sample(240500),240500).available,false);
  assert.equal(append(null,270000).available,false);
  assert.equal(append(sample(300000,101),300000).available,false);
});

test('native GPU alerts stay independent of Prometheus and require a complete window after source loss',()=>{
  const append=graphicsWindow(models);
  let at=0,state=emptyState();
  function tick(amount,available=true) {
    at+=30000;
    const graphics=append(amount===null?null:sample(at,amount),at);
    const result=decide(state,{at,services:[],resources:{available,rows:[]},graphics},policy);
    state=result.state;
    return result.events;
  }
  for(let i=0;i<11;i++) assert.deepEqual(tick(5),[]);
  for(let i=0;i<10;i++) assert.deepEqual(tick(99),[]);
  const events=tick(99,false);
  assert.deepEqual(events.filter(e=>e.type==='incident.critical').map(eventIcon).sort(),
    ['windows-gpu','windows-gpu-integrated','windows-gpu-integrated-memory','windows-gpu-memory']);
  assert.equal(events.find(e=>e.type==='source.unavailable').sourceId,'resource-collector');
  assert.deepEqual(tick(null,false).map(e=>[e.type,eventIcon(e)]),[['source.unavailable','windows']]);
  assert.deepEqual(tick(null,false),[]);
  assert.deepEqual(tick(2,false).map(e=>e.type),['source.recovered']);
  for(let i=0;i<9;i++) assert.deepEqual(tick(2,false),[]);
  assert.equal(state.incidents.active.length,4);
  assert.equal(tick(2,false).filter(e=>e.type==='incident.resolved').length,4);
  assert.deepEqual(tick(2,false),[]);
});

test('three distinct service observations must span a minute even when the snapshot refreshes',()=>{
  const sql=checks.find(r=>r.id==='mssql-server');
  let state=emptyState(),at=0;
  function tick(status,observed) {
    at+=30000;
    const result=decide(state,{at,checkedAt:new Date(at).toISOString(),
      sources:[{id:'prometheus',availability:'AVAILABLE'}],resources:{available:false,rows:[]},
      services:[{...sql,status,observedAt:observed===null?null:new Date(observed).toISOString()}]});
    state=result.state;
    return result.events.map(e=>[e.type,eventIcon(e)]);
  }
  for (const time of [30000,60000,90000]) assert.deepEqual(tick('UP',time),[]);
  for (const time of [120000,120000,150000]) assert.deepEqual(tick('DOWN',time),[]);
  assert.deepEqual(tick('DOWN',180000),[['incident.critical','sqlserver']]);
  for (const time of [null,240000,240000,270000]) assert.deepEqual(tick('UP',time),[]);
  assert.deepEqual(tick('UP',300000),[['incident.resolved','sqlserver']]);
});

test('history rejects mixed, stale, future, invalid, ambiguous and mismatched evidence',()=>{
  const labels={job:'db',instance:'fixture',monitor_host:'fixture'};
  const row={metric:{...labels,__name__:'mongodb_up'},values:[[30,'1'],[60,'0']]};
  const payload=(...result)=>({status:'success',data:{resultType:'matrix',result}});
  const reader=(...rows)=>historyReader(payload(...rows),labels,'mongodb_up');
  const read=reader(row);
  assert.equal(read(29000).status,'UNKNOWN');
  assert.equal(read(30000).status,'UP');
  assert.equal(read(60000,new Date(30000).toISOString()).status,'UNKNOWN');
  assert.equal(read(60000).status,'DOWN');
  assert.equal(read(135000).status,'UNKNOWN');
  assert.equal(reader(row,row)(60000).status,'UNKNOWN');
  assert.equal(reader({...row,metric:{...row.metric,job:'other'}})(60000).status,'UNKNOWN');
  assert.equal(reader({...row,values:[[60,'NaN']]})(60000).status,'UNKNOWN');
  assert.throws(()=>reader({...row,values:[[30,'1'],[30,'1']]}));
  assert.throws(()=>historyReader({...payload(row),warnings:['partial']},labels,'mongodb_up'));
});

test('a failed exporter cannot prove a database outage and SQL needs a fresh successful collector',()=>{
  const up={status:'UP',observedAt:new Date(60000).toISOString()};
  const down={...up,status:'DOWN'};
  const readers={
    targets:new Map([['mongodb-exporter',()=>down],['windows-exporter',()=>up]]),
    databases:new Map([['mssql-connectivity',()=>down]]),
    collector:()=>down,completed:()=>({...up,observedAt:new Date(50000).toISOString()}),
  };
  const lookup=id=>readingsAt(readers,60000).find(r=>r.id===id);
  assert.equal(lookup('mongodb').status,'UNKNOWN');
  assert.equal(lookup('mssql-server').status,'UNKNOWN');
  readers.collector=()=>up;
  assert.equal(lookup('mssql-server').status,'DOWN');
  assert.equal(lookup('mssql-server').observedAt,new Date(50000).toISOString());
  readers.completed=()=>({status:'UNKNOWN',observedAt:null});
  assert.equal(lookup('mssql-server').status,'UNKNOWN');
});

test('private history retains baseline entries, links matching events once and bounds the result',async()=>{
  const grant={owner:'fixture',scope:'monitoring-v3',active:true,generation:1,events:['incident.critical'],
    deviceId:'00000000-0000-4000-8000-000000000000'};
  const id='00000000-0000-4000-8000-000000000001';
  const entry={at:30000,host:hosts['ubuntu-wsl2'],name:'Grafana Loki',detail:'Grafana Loki',
    event:'incident.critical',status:'OPENED',sequence:9,ordinal:1};
  const history=[entry,...Array.from({length:99},(_,i)=>({...entry,at:29999-i,event:null,baseline:true}))];
  const feed={at:60000,active:[entry],log:[],checks:[],history};
  const payload={type:entry.event,eventSeverity:'CRITICAL',evaluatedAt:entry.at,
    incident:{identity:{environmentId:'ubuntu-wsl2',targetId:'loki'}}};
  const rows=[{id,payload},{id:'00000000-0000-4000-8000-000000000002',payload:{...payload,evaluatedAt:60000}}];
  const tx={query:async()=>({rows})};
  const access=privateAlertAccess({grant,expiresAt:Date.now()+60000,incidents:async()=>feed},
    callback=>callback(tx,grant));
  const next=await access.incidents();
  assert.equal(next.history.length,100);
  assert.equal(next.history[0].at,60000);
  assert.deepEqual(next.history[1],{...entry,noticeId:id});
  assert.equal(next.history.filter(r=>r.baseline).length,98);
  assert.deepEqual(next.active,feed.active);
  assert.equal(feed.history[0].noticeId,undefined);
  assert.deepEqual(await access.incidents(),next);
});

test('losing the transaction grant cannot fall through to an older incident lookup',async()=>{
  const grant={owner:'fixture',scope:'monitoring-v3',active:true,generation:1,events:['incident.critical'],
    deviceId:'00000000-0000-4000-8000-000000000000'};
  const fail=()=>assert.fail('unexpected fallback');
  const access=privateAlertAccess({grant,expiresAt:Date.now()+60000,registry:{detail:fail},
    lastDelivery:fail,incidentForNotice:fail,incidentForDelivery:fail},async()=>null);
  await assert.rejects(access.incidentForNotice('test'),{status:403});
  await assert.rejects(access.incidentForDelivery('test'),{status:403});
  await assert.rejects(access.registry.detail(grant.owner,grant.deviceId,'test'),{status:403});
  await assert.rejects(access.lastDelivery(),{status:403});
});
