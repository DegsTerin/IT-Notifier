// Production databases, subscriptions and push providers are never used here.
// --live reads the bridge and Prometheus, leaving thresholds and services alone.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { hosts, pushEvents, sources } from '@it-notifier/contracts';
import { privateDispatcher } from '@it-notifier/application';
import { collect, rules, serviceReadings } from './collect.mjs';
import { alertStore, cancelPending, deliveryFor } from './store.mjs';
import { privateAlertAccess } from './private-access.mjs';
import { privateNotifications } from '../apps/api/dist/private-notifications.js';
import { eventIcon, utilisation } from './evaluate.mjs';
import { testLinks } from './acceptance-links.mjs';
import { serviceHistory } from './service-history.mjs';
import { graphicsWindow } from './graphics.mjs';

async function disposable(run) {
  const dir = await mkdtemp('/tmp/it-alerts-');
  const bin = execFileSync('pg_config',['--bindir'],{encoding:'utf8'}).trim();
  const command = (name,args)=>execFileSync(bin+'/'+name,args,{stdio:'pipe'});
  const db = dir+'/pg';
  let started = false;
  try {
    command('initdb',['-D',db,'--auth-local=trust','--auth-host=reject','--username=fixture','--no-sync']);
    command('pg_ctl',['-D',db,'-l',dir+'/log','-o',"-c listen_addresses='' -k "+dir,'-w','start']);
    started = true;
    const pool = new Pool({host:dir,user:'fixture',database:'postgres',port:5432,ssl:false});
    try {
      assert.equal((await pool.query('show data_directory')).rows[0].data_directory,db);
      await pool.query(await readFile(new URL('installation.sql',import.meta.url),'utf8'));
      await run(pool);
    } finally { await pool.end(); }
  } finally {
    if (started) command('pg_ctl',['-D',db,'-m','fast','-w','stop']);
    await rm(dir,{recursive:true,force:true});
  }
}

function fixture() {
  const grants = Array.from({length:3},(_,i)=>({deviceId:randomUUID(),scope:'monitoring-v3',owner:'fixture',
    generation:1,active:true,events:i===2?['incident.critical']:pushEvents}));
  const authority = {
    recipients:async()=>grants,
    lookup:async(_tx,_scope,{deviceId})=>({grant:grants.find(g=>g.deviceId===deviceId),subscription:{}}),
    expire:async(_tx,_scope,{deviceId})=>{grants.find(g=>g.deviceId===deviceId).active=false;},
  };
  return {authority,grants};
}
async function testDelivery(pool) {
  const {authority,grants}=fixture();
  const {commit,queue}=alertStore(pool,authority);
  let at=Math.floor(Date.now()/30000)*30000-6*30000;
  const cycle = status=>{
    at+=30000;
    return {at,checkedAt:new Date(at).toISOString(),resources:{available:true,rows:[]},
      sources:sources.map(id=>({id,availability:'AVAILABLE'})),services:serviceReadings(null).map(r=>({...r,status,observedAt:new Date(at).toISOString()}))};
  };
  for (const status of ['UP','UP','UP','DOWN','DOWN']) assert.deepEqual(await commit(cycle(status)),[]);
  const failure = cycle('DOWN');
  const result = await Promise.all([commit(failure),commit(failure)]);
  assert.equal(result.flat().length,14);
  const count=async state=>Number((await pool.query('SELECT count(*) FROM notifier_alerts.delivery WHERE state=$1',[state])).rows[0].count);
  assert.equal(await count('queued'),42);
  const received = [];
  const errors = [];
  let retry=true;
  const dispatcher=privateDispatcher(queue,async (_delivery,message)=>{
    assert.ok(message.icon);
    if (retry) { retry=false; return {status:429,retryAfter:20}; }
    received.push(message.id);
    return {status:201,retryAfter:0};
  },()=>errors.push('error'));
  for (let i=0;i<12;i++) await dispatcher.tick();
  assert.equal(await count('accepted'),41);
  assert.equal(await count('queued'),1);
  await pool.query("UPDATE notifier_alerts.delivery SET available_at=now() WHERE state='queued'");
  await dispatcher.tick();
  assert.equal(await count('accepted'),42);
  const {rows:[{id}]}=await pool.query('SELECT id FROM notifier_alerts.delivery WHERE device_id=$1 LIMIT 1',[grants[0].deviceId]);
  assert.equal(await deliveryFor(pool,grants[1],id,'received'),null);
  for (const stage of ['received','requested','clicked']) assert.ok(await deliveryFor(pool,grants[0],id,stage));
  assert.ok((await deliveryFor(pool,grants[0],id)).clicked_at);
  const access=privateAlertAccess({grant:grants[0],expiresAt:Date.now()+60000,
    registry:{detail:async()=>null},incidentForDelivery:async()=>null},
    callback=>callback(pool,grants[0]));
  const origin='https://fixture.home.arpa';
  const app=privateNotifications(origin,{scope:'monitoring-v3',resolve:async cookie=>cookie==='test' ? access : null});
  try {
    const details=await app.inject({method:'POST',url:'/api/v1/private/notifications/details',
      headers:{origin,host:'fixture.home.arpa',cookie:'test','sec-fetch-site':'same-origin'},
      payload:{id,deviceId:grants[0].deviceId}});
    assert.equal(details.statusCode,200);
    assert.equal(details.json().incident.status,'CRITICAL');
    assert.equal(details.json().stage,'clicked');
  } finally { await app.close(); }
  await testLinks(pool,grants,at,14,14,process.argv.includes('--browser'));
  const restarted=alertStore(pool,authority);
  for(let i=0;i<3;i++) await restarted.commit(cycle('UP'));
  assert.equal(await count('queued'),28);
  await cancelPending(pool,grants[0]);
  grants[0].active=false;
  await dispatcher.tick();
  grants[1].generation++;
  for(let i=0;i<4;i++) await dispatcher.tick();
  assert.equal(await count('cancelled'),24);
  assert.equal(await count('accepted'),46);
  assert.equal(new Set(received).size,46);
  assert.deepEqual(errors,[]);
  await dispatcher.stop();
  for(let i=0;i<3;i++) await restarted.commit(cycle('DOWN'));
  const [delayed]=await restarted.queue.claim();
  await restarted.queue.finish(delayed,{outcome:'retry',delay:60});
  for(let i=0;i<3;i++) await restarted.commit(cycle('UP'));
  const previous=await pool.query('SELECT state FROM notifier_alerts.delivery WHERE id=$1',[delayed.id]);
  assert.equal(previous.rows[0].state,'cancelled');
  console.log('PASS isolated PostgreSQL, 14 services × 3 fixture devices, retry, restart, category filtering, receipt ownership and revocation. Provider intercepted.');
}

// Exercise every resource and environment through the durable queue. A third
// fixture accepts critical openings only. No push endpoint is configured.
async function testResources(pool) {
  const {authority,grants}=fixture();
  const {commit,queue}=alertStore(pool,authority);
  const inventory=rules({gateway:'192.0.2.1',containers:['fixture-db']});
  const models={dedicated:'AAAA:0001',integrated:'BBBB:0002'};
  const append=graphicsWindow(models);
  const messages=[];
  const errors=[];
  const dispatcher=privateDispatcher(queue,async (_delivery,message)=>{
    messages.push(message);
    return {status:201,retryAfter:0};
  },()=>errors.push('dispatch'));
  let at=0;
  async function phase(level,expected) {
    const events=[];
    for (let i=0;i<11;i++) {
      at+=30000;
      const amount=level==='warning'?92:level==='critical'?99:5;
      const adapters=Object.values(models).map(model=>({model,usage:amount,dedicatedUsed:amount,dedicatedTotal:100}));
      const graphics=append({observedAt:at,adapters},at);
      const probes=Object.fromEntries(Object.keys(hosts).map(id=>[id,level==='normal'?'UP':'DOWN']));
      const rows=inventory.map(({environment,metric,resourceIdentity})=>{
        const value=metric.startsWith('traffic-') && level!=='normal' ? 101 :
          metric.startsWith('disk') && level==='warning' ? 85 : amount;
        return {environment,metric,resourceIdentity,values:Array(11).fill(value)};
      });
      events.push(...await commit({at,services:[],probes,graphics,resources:{available:true,rows}},
        {enableGpu:true,enableCritical:true}));
    }
    const counts={};
    for (const e of events) counts[e.type]=(counts[e.type] ?? 0)+1;
    assert.deepEqual(counts,expected);
    const count=events.reduce((sum,event)=>sum+(event.type==='incident.critical'?3:2),0);
    const before=messages.length;
    for(let i=0;i<Math.ceil(count/4);i++) await dispatcher.tick();
    assert.equal(messages.length-before,count);
  }
  await phase('normal',{});
  await phase('warning',{'incident.warning':25,'incident.critical':4});
  await phase('critical',{'incident.escalated':17});
  await phase('normal',{'incident.resolved':29});
  await dispatcher.stop();
  assert.deepEqual(errors,[]);
  assert.equal(new Set(messages.map(m=>m.id)).size,154);
  for (const message of messages) {
    assert.ok(message.version===2 && message.icon);
    assert.deepEqual(Object.keys(message).sort(),['icon','id','severity','type','version']);
  }
  assert.equal(new Set(messages.filter(m=>m.type==='incident.resolved').map(m=>m.icon)).size,29);
  await testLinks(pool,grants,at,75,4);
  console.log('PASS isolated PostgreSQL, 25 resource checks and 4 environments, 154 intercepted messages including escalation and recovery.');
}

async function live(pool) {
  const {commit}=alertStore(pool,fixture().authority);
  const config={gateway:process.env.MONITOR_WINDOWS_GATEWAY};
  // The first poll can land immediately before a boundary. Allow extra
  // cycles for repeated scrapes and sub-second clock jitter, up to 8 polls.
  let known=0;
  for (let i=0;i<8;i++) {
    if (i) await wait(30000-Date.now()%30000+1500);
    const cycle=await collect(config);
    const events=await commit(cycle);
    const statuses=cycle.services.map(s=>[s.environment,s.id,s.status]);
    const checks=cycle.resources.rows.map(r=>[r.environment,r.metric,r.values.length,utilisation(r.metric,r.values)]);
    const {state}=(await pool.query('SELECT state FROM notifier_alerts.checkpoint')).rows[0];
    known=state.incidents.sources.flatMap(s=>s.conditions).length;
    console.log(JSON.stringify({checkedAt:cycle.checkedAt,statuses,checks,known,eventCount:events.length}));
    if (!cycle.checkedAt || statuses.length!==14 || checks.length!==16 ||
        statuses.some(r=>r[2]==='UNKNOWN') || checks.some(r=>r[2]!==11 || r[3]==='UNKNOWN')) process.exitCode=1;
    if (i>=3 && known===30) break;
  }
  console.log('Confirmed conditions',known,'of 30. Live observations only. No physical delivery attempted.');
  assert.equal(known,30);
}

// Replay actual observations without inventing samples across scrape gaps.
// The provider below is an in-process recorder. No external send is possible.
async function replay(pool) {
  const {authority}=fixture();
  const {commit,queue}=alertStore(pool,authority);
  const sent=[];
  const dispatcher=privateDispatcher(queue,async (_delivery,message)=>{
    sent.push(message.type);
    return {status:201,retryAfter:0};
  },()=>{throw Error('Replay failed');});
  const end=Math.floor(Date.now()/30000)*30;
  const start=end-21600;
  const history=[];
  for (const {query,environment,metric,labels} of rules({gateway:process.env.MONITOR_WINDOWS_GATEWAY})) {
    const params=new URLSearchParams({query,start:String(start),end:String(end),step:'30'});
    const response=await fetch('http://127.0.0.1:9090/api/v1/query_range?'+params,{
      signal:AbortSignal.timeout(5000),credentials:'omit',redirect:'error'});
    const data=await response.json();
    if (data.status!=='success' || data.warnings?.length || data.data?.resultType!=='matrix') throw Error('Invalid history');
    const rows=data.data.result;
    const valid=rows.length===1 && Object.entries(labels).every(([k,v])=>rows[0].metric[k]===v);
    const samples=new Map(valid ? rows[0].values.map(([t,v])=>[t,Number(v)]) : []);
    history.push({environment,metric,samples});
  }
  const observed=[];
  for(let t=start+300;t<=end;t+=30) {
    const rows=history.map(({environment,metric,samples})=>({
      environment,metric,values:Array.from({length:11},(_,i)=>samples.get(t-300+i*30)),
    }));
    const changes=await commit({at:t*1000,services:[],resources:{available:true,rows}});
    for(const change of changes) {
      const id=change.incident.identity;
      observed.push([new Date(change.evaluatedAt).toISOString(),id.environmentId,id.targetId,change.type]);
    }
    if(changes.length) await dispatcher.tick();
  }
  while (Number((await pool.query("SELECT count(*) FROM notifier_alerts.delivery WHERE state='queued'")).rows[0].count)) {
    const before=sent.length;
    await dispatcher.tick();
    assert.ok(sent.length>before);
  }
  await dispatcher.stop();
  assert.equal(sent.length,observed.length*2);
  console.log(JSON.stringify({mode:'Historical replay, intercepted provider',series:history.length,
    windows:(end-start-300)/30+1,events:observed,recorded:sent.length}));
}
// A separate replay uses only targets and database connectivity metrics.
// HTTP readiness checks have no equivalent historical Prometheus series.
async function replayServices(pool) {
  const end=Math.floor(Date.now()/30000)*30000;
  const read=await serviceHistory(process.env.MONITOR_WINDOWS_GATEWAY,end);
  const {authority,grants}=fixture();
  const {commit,queue}=alertStore(pool,authority);
  const expected=[],recorded=[],events=[],errors=[];
  const dispatcher=privateDispatcher(queue,async (_delivery,message)=>{
    recorded.push(message);
    return {status:201,retryAfter:0};
  },()=>errors.push('dispatch'));
  const known=new Set();
  let windows=0;
  for(let at=end-86400000+30000;at<=end;at+=30000) {
    const services=read(at);
    const measured=services.filter(s=>s.status!=='UNKNOWN');
    if (!measured.length) continue;
    windows++;
    for (const s of measured) known.add(s.environment+'/'+s.id);
    const changes=await commit({at,checkedAt:new Date(at).toISOString(),services,
      sources:[{id:'prometheus',availability:'AVAILABLE'}],resources:{available:false,rows:[]}});
    for (const e of changes) {
      const {environmentId,targetId}=e.incident.identity;
      const icon=eventIcon(e);
      assert.ok(icon);
      assert.ok(['incident.critical','incident.resolved'].includes(e.type));
      events.push([new Date(at).toISOString(),environmentId,targetId,e.type,icon]);
      for (const grant of grants) if (grant.events.includes(e.type)) expected.push(e.type+'/'+icon);
    }
    while (recorded.length<expected.length) {
      const before=recorded.length;
      await dispatcher.tick();
      assert.ok(recorded.length>before,'Delivery queue did not advance');
    }
  }
  await dispatcher.stop();
  assert.deepEqual(errors,[]);
  assert.equal(new Set(recorded.map(m=>m.id)).size,recorded.length);
  assert.deepEqual(recorded.map(m=>m.type+'/'+m.icon).sort(),expected.sort());
  for (const message of recorded) {
    assert.equal(message.version,2);
    assert.equal(message.severity,message.type==='incident.critical'?'CRITICAL':null);
    const results=await Promise.all(grants.map(grant=>deliveryFor(pool,grant,message.id)));
    assert.equal(results.filter(Boolean).length,1);
    const row=results.find(Boolean);
    assert.equal(row.state,'accepted');
    assert.equal(row.payload.type,message.type);
    assert.equal(eventIcon(row.payload),message.icon);
  }
  console.log(JSON.stringify({mode:'24h service replay, intercepted provider',windows,checks:known.size,
    events,recorded:recorded.length}));
  assert.equal(known.size,11,'Incomplete service history');
}

// Replay timestamped local Windows samples only. No host or process labels
// are logged or written to the isolated checkpoint.
async function replayGraphics(pool) {
  const append=graphicsWindow({dedicated:process.env.GPU_DEDICATED,integrated:process.env.GPU_INTEGRATED});
  const {commit}=alertStore(pool,fixture().authority);
  const policy={enableGpu:true,enableCritical:true};
  let samples=0,complete=0,events=0,latest;
  for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
    if (!line.trim()) continue;
    let sample;
    try { sample=JSON.parse(line); } catch { throw Error('Invalid graphics record'); }
    const time=sample?.observedAt;
    assert.ok(Number.isSafeInteger(time) && time>0 && time<=Date.now());
    const graphics=append(sample,time);
    const at=Math.floor(time/30000)*30000;
    events+=(await commit({at,services:[],graphics,resources:{available:false,rows:[]}},policy)).length;
    latest=graphics.rows.map(r=>[r.metric,r.values.length,utilisation(r.metric,r.values,null,policy)]);
    if (latest.every(r=>r[2]!=='UNKNOWN')) complete++;
    samples++;
  }
  console.log(JSON.stringify({mode:'Graphics replay without dispatch',samples,complete,events,latest}));
  assert.ok(complete>0 && latest.every(r=>r[2]!=='UNKNOWN'),'Incomplete graphics window');
}

if (process.argv.includes('--graphics')) await disposable(replayGraphics);
else if (process.argv.includes('--services')) await disposable(replayServices);
else if (process.argv.includes('--live')) await disposable(live);
else if (process.argv.includes('--replay')) await disposable(replay);
else {
  await disposable(testDelivery);
  await disposable(testResources);
}
