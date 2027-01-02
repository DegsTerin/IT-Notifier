import assert from 'node:assert/strict';
import test from 'node:test';
import { sources, hosts } from '@it-notifier/contracts';
import { rules, serviceReadings, dockerRules, gpuRules } from './collect.mjs';
import { decide, emptyState, eventIcon, utilisation } from './evaluate.mjs';
import { alertStore } from './store.mjs';

const policy={enableGpu:true,enableCritical:true};
const inventory=rules({gateway:'192.0.2.1',adapters:{integrated:'adapter1',dedicated:'adapter2'},containers:['db']});
const checks=serviceReadings(null);
const values = n=>Array(11).fill(n);
function run() {
  let state=emptyState(),at=0;
  return ({status='UP',usage=0,probes={},availability='AVAILABLE',live=true,maintenanceUntil}={})=>{
    at+=30000;
    const result=decide(state,{at,checkedAt:live?new Date(at).toISOString():undefined,probes,
      sources:sources.map(id=>({id,availability})),services:checks.map(s=>({...s,status})),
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
