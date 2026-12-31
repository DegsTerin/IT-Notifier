import { expect,it,vi,afterEach } from 'vitest';
import { readJournal, recordSnapshot } from '../../services/status-journal';
import {newEvents,parseFeed,statusFeed,type Feed} from '../../services/use-incidents';
import type { MonitoringSnapshot,MonitoringStatus } from '../../types/monitoring';

function snapshot(at:number,status:MonitoringStatus):MonitoringSnapshot {
  return {schemaVersion:2,checkedAt:new Date(at).toISOString(),generatedAt:new Date(at).toISOString(),sources:[],
    environments:[{id:'test',monitorHost:'Host',status:'UNKNOWN',targetCount:1,healthyTargetCount:0,directCount:1,
      services:[{id:'service',name:'Service',coverage:'DIRECT',status,isAvailable:true,freshness:status==='UNKNOWN'?'STALE':'CURRENT'}]}]};
}
it('keeps status history separate from incident notifications and ignores old or unknown updates',()=>{
  const down=statusFeed(null,snapshot(1,'DOWN'));
  const repeat=statusFeed(down,snapshot(2,'DOWN'));
  expect(repeat?.history).toHaveLength(1);
  expect(statusFeed(repeat,snapshot(1,'UP'))).toBe(repeat);
  const missing=statusFeed(repeat,snapshot(3,'UNKNOWN'));
  expect(missing?.active).toHaveLength(1);
  const up=statusFeed(missing,snapshot(4,'UP'))!;
  expect(up.active).toEqual([]);
  expect(up.history.map(e=>e.status)).toEqual(['UP','DOWN']);
  expect(newEvents(1,up,4)).toEqual([]);
});
it('expires evidence within a cycle without recording a transition or accepting a delayed response',()=>{
  const original = snapshot(1000,'DOWN');
  const down = statusFeed(null,original)!;
  const update = {...snapshot(1000,'UNKNOWN'),generatedAt:new Date(2000).toISOString()};
  const stale = statusFeed(down,update)!;
  expect(stale.checks[0].status).toBe('UNKNOWN');
  expect(stale.active[0]).toMatchObject({at:1000,status:'DOWN',detail:'Last confirmed · awaiting fresh evidence'});
  expect(stale.history).toEqual(down.history);
  expect(statusFeed(stale,original)).toBe(stale);
  expect(statusFeed(stale,update)).toBe(stale);
  expect(statusFeed(stale,snapshot(3000,'UP'))?.history.map(e=>e.status)).toEqual(['UP','DOWN']);
});
const feed: Feed = {at:2,checks:[],active:[],log:[],history:[{name:'Memory',host:'Host',status:'OPENED',
  at:2,detail:'87%',event:'incident.warning',sequence:2,ordinal:1}]};
it('only alerts for fresh new outbox events after the initial load',()=>{
  expect(newEvents(0,feed,2)).toEqual([]);
  expect(newEvents(1,parseFeed(feed),2)).toHaveLength(1);
  expect(newEvents(2,feed,2)).toEqual([]);
  expect(newEvents(1,feed,80000)).toEqual([]);
  expect(newEvents(1,{...feed,history:[{...feed.history[0],event:null}]},2)).toEqual([]);
});
it('rejects unrecognised event categories and invalid timestamps',()=>{
  expect(()=>parseFeed({...feed,history:[{...feed.history[0],event:'test' as never}]})).toThrow();
  expect(()=>parseFeed({...feed,at:Infinity})).toThrow();
});

it('retains all service and source checks without raising indirect or inconclusive alerts',()=>{
  const input = snapshot(10,'UP');
  input.sources.push({id:'prometheus',availability:'AVAILABLE',lastSuccessAt:null,errorCode:null});
  const env = input.environments[0];
  env.services.push({...env.services[0],id:'db',name:'Database',coverage:'INDIRECT',status:'UNKNOWN',freshness:'MISSING'});
  const first = statusFeed(null,input)!;
  expect(first.checks).toHaveLength(3);
  expect(first.log[0].unknown).toBe(1);
  expect(first.log[0].records?.[1]).toContain('Indirect only');
  const outage = snapshot(20,'UNKNOWN');
  outage.sources.push({...input.sources[0],availability:'UNAVAILABLE',errorCode:'SOURCE_TIMEOUT'});
  const lost = statusFeed(first,outage)!;
  expect(lost.active.map(r=>r.status)).toEqual(['UNAVAILABLE']);
  const back = statusFeed(lost,{...snapshot(30,'DOWN'),sources:input.sources})!;
  expect(back.history.map(r=>r.status)).toEqual(['AVAILABLE','DOWN','UNAVAILABLE']);
  expect(back.active.map(r=>r.status)).toEqual(['DOWN']);
  expect(back.log).toHaveLength(3);
  expect(newEvents(10,back,30)).toEqual([]);
});

afterEach(()=>vi.unstubAllGlobals());
it('persists a bounded journal and emits new changes only once across tabs, gaps and reloads',()=>{
  vi.stubGlobal('location',{origin:'http://127.0.0.1:4175'});
  let saved = 'invalid';
  vi.stubGlobal('localStorage',{getItem:()=>saved,setItem:(_:string,value:string)=>{saved=value;}});
  expect(readJournal()).toBeNull();
  const first = recordSnapshot(null,snapshot(10,'UP'),true);
  expect(first.stored).toBe(true);
  expect(first.changes).toEqual([]);
  const down = recordSnapshot(first.feed,snapshot(20,'DOWN'),false);
  expect(down.changes.map(row=>row.status)).toEqual(['DOWN']);
  expect(recordSnapshot(first.feed,snapshot(20,'DOWN'),false).changes).toEqual([]);
  expect(recordSnapshot(null,snapshot(30,'UP'),true).changes).toEqual([]);
  expect(readJournal()?.history.map(row=>row.status)).toEqual(['UP','DOWN']);
  expect(recordSnapshot(null,snapshot(50000,'DOWN'),false).changes).toEqual([]);
  for(let i=1;i<=120;i++) recordSnapshot(null,snapshot(50000+i,i%2?'UP':'DOWN'),false);
  expect(readJournal()?.log).toHaveLength(20);
  expect(readJournal()?.history).toHaveLength(100);
  expect(readJournal()?.active[0].status).toBe('DOWN');
});
it('keeps the first conclusive check silent and falls back to memory if storage fails',()=>{
  vi.stubGlobal('location',{origin:'http://127.0.0.1:4175'});
  const blocked = () => {throw new Error('Blocked');};
  vi.stubGlobal('localStorage',{getItem:blocked,setItem:blocked});
  const first = recordSnapshot(null,snapshot(10,'UNKNOWN'),true);
  const down = recordSnapshot(first.feed,snapshot(20,'DOWN'),false);
  expect(down.stored).toBe(false);
  expect(down.changes).toEqual([]);
  const missing = recordSnapshot(down.feed,snapshot(30,'UNKNOWN'),false);
  expect(missing.feed?.active).toHaveLength(1);
  expect(missing.changes).toEqual([]);
  expect(recordSnapshot(missing.feed,snapshot(40,'UP'),false).changes[0].status).toBe('UP');
});
it('keeps equally named services on different hosts independent by ID',()=>{
  const input = snapshot(10,'UP');
  const env = input.environments[0];
  input.environments.push({...env,id:'other',monitorHost:'Other',services:[{...env.services[0],status:'DOWN'}]});
  const first=statusFeed(null,input)!;
  expect(first.active.map(r=>r.host)).toEqual(['Other']);
  const second=structuredClone(input);
  second.generatedAt=second.checkedAt=new Date(20).toISOString();
  second.environments[0].services[0].status='DOWN';
  expect(statusFeed(first,second)?.active.map(r=>r.host)).toEqual(['Other','Host']);
});

it.each(['https://it-notifier.degsterin.com','https://degsterin.github.io','http://127.0.0.1:4173',
  'http://localhost:4175','https://127.0.0.1:4175'])('never accesses journal storage on %s',origin=>{
  vi.stubGlobal('location',{origin});
  const getItem=vi.fn(),setItem=vi.fn();
  vi.stubGlobal('localStorage',{getItem,setItem});
  const first=recordSnapshot(null,snapshot(10,'UP'),true);
  const down=recordSnapshot(first.feed,snapshot(20,'DOWN'),false);
  expect(down.changes.map(change=>change.status)).toEqual(['DOWN']);
  expect(down.feed?.log).toHaveLength(2);
  expect(down.stored).toBe(false);
  expect(readJournal()).toBeNull();
  expect(getItem).not.toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();
});

it.each(['DOWN','DEGRADED'] as const)('preserves a first %s across expiry, reconfirmation and recovery', status => {
  const initial = recordSnapshot(null,snapshot(1000,status),true);
  expect(initial.changes).toEqual([]);
  const original = initial.feed!.history[0];
  expect(original).toMatchObject({key:'test/service',status,at:1000,baseline:true});

  const expiry = {...snapshot(1000,'UNKNOWN'),generatedAt:new Date(2000).toISOString()};
  const lost = recordSnapshot(initial.feed,expiry,false);
  const confirmed = recordSnapshot(lost.feed,snapshot(3000,status),false);
  for (const result of [lost,confirmed]) {
    expect(result.changes).toEqual([]);
    expect(result.feed!.active).toMatchObject([{key:'test/service',status,at:1000}]);
    expect(result.feed!.history).toEqual([original]);
  }
  const clear = recordSnapshot(confirmed.feed,snapshot(4000,'UP'),false);
  expect(clear.feed!.active).toEqual([]);
  expect(clear.changes).toMatchObject([{status:'UP',at:4000,baseline:false}]);
  expect(clear.feed!.history).toEqual([clear.changes[0],original]);
});

it('keeps the last confirmed severity across unknown samples for escalations and partial recoveries', () => {
  const initial = recordSnapshot(null, snapshot(1000,'UP'), true);
  const warning = recordSnapshot(initial.feed,snapshot(2000,'DEGRADED'),false);
  const unknown = recordSnapshot(warning.feed,snapshot(3000,'UNKNOWN'),false);
  const critical = recordSnapshot(unknown.feed,snapshot(4000,'DOWN'),false);
  const lower = recordSnapshot(critical.feed,snapshot(5000,'DEGRADED'),false);
  const clear = recordSnapshot(lower.feed,snapshot(6000,'UP'),false);
  expect(unknown.changes).toEqual([]);
  expect(critical.changes).toMatchObject([{previousStatus:'DEGRADED',status:'DOWN'}]);
  expect(lower.changes).toMatchObject([{previousStatus:'DOWN',status:'DEGRADED'}]);
  expect(clear.changes).toMatchObject([{previousStatus:'DEGRADED',status:'UP'}]);
  expect(clear.feed?.active).toEqual([]);
  expect(clear.feed?.history).toHaveLength(4);
});

it('suppresses a change when the server reports an expired cycle', () => {
  const first = recordSnapshot(null,snapshot(1000,'UP'),true);
  const expired = {...snapshot(2000,'DOWN'), generatedAt:new Date(47000).toISOString()};
  expect(recordSnapshot(first.feed,expired,false).changes).toEqual([]);
});
