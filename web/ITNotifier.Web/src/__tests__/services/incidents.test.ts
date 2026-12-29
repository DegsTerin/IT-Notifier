import { expect,it } from 'vitest';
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
