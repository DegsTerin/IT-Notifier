// This is a test-only authority for a disposable PostgreSQL cluster. The
// private Fastify instance is exercised with inject(), never a network listener.
import assert from 'node:assert/strict';
import { privateAlertAccess } from './private-access.mjs';
import { privateNotifications } from '../apps/api/dist/private-notifications.js';

const origin='https://fixture.home.arpa';
const base='/api/v1/private/notifications/';
export async function testLinks(pool,grants,at,count,restrictedCount,browser=false) {
  const grant=grants[0];
  let current=grant;
  let expiresAt=Date.now()+120000;
  let through=at;
  const accessFor=device=>privateAlertAccess({
    grant:device,expiresAt,
    incidents:async()=>({at:through,active:[],checks:[],log:[],history:[]}),
    incidentForNotice:async()=>null,incidentForDelivery:async()=>null,lastDelivery:async()=>null,
    registry:{publicKey:Buffer.concat([Buffer.from([4]),Buffer.alloc(64)]).toString('base64url'),
      resourceAlerts:true,device:async()=>({id:device.deviceId,label:'Web browser',state:'active'}),detail:async()=>null},
  },callback=>callback(pool,device===grant ? current : device));
  const app=privateNotifications(origin,{scope:grant.scope,resolve:async cookie=>{
    const device=grants.find((_,i)=>cookie==='fixture='+i);
    return device ? accessFor(device) : null;
  }});
  const post=(action,payload={},index=0)=>app.inject({method:'POST',url:base+action,
    headers:{origin,host:'fixture.home.arpa',cookie:'fixture='+index,'sec-fetch-site':'same-origin'},payload});
  const read=async(action,payload,index)=>{
    const res=await post(action,payload,index);
    assert.equal(res.statusCode,200);
    assert.equal(res.headers['cache-control'],'private, no-store');
    return res.json();
  };
  try {
    const {history}=await read('incidents');
    assert.equal(history.length,count);
    assert.equal(new Set(history.map(r=>r.noticeId)).size,count);
    assert.ok(history.every((row,i)=>row.at<=at && (!i || history[i-1].at>=row.at)));
    const restricted=(await read('incidents',{},2)).history;
    assert.equal(restricted.length,restrictedCount);
    assert.ok(restricted.every(row=>row.event==='incident.critical'));
    assert.deepEqual((await read('config')).last,{type:history[0].event,state:'accepted'});
    const ids=new Set(history.map(row=>row.noticeId));
    assert.ok((await read('incidents',{},1)).history.every(row=>!ids.has(row.noticeId)));
    for(const {noticeId:id,event,name,host,status,at,detail} of history) {
      const local=await read('incident',{noticeId:id});
      const remote=await read('details',{id,deviceId:grant.deviceId});
      assert.equal(local.type,event);
      assert.equal(local.state,'local');
      assert.equal(remote.type,event);
      assert.deepEqual(local.incident,{name,host,status,at,detail});
      assert.deepEqual(remote.incident,local.incident);
    }
    const {noticeId:id}=history[0];
    through=history[0].at-1;
    assert.ok(!(await read('incidents')).history.some(r=>r.noticeId===id));
    through=at;
    assert.equal((await post('incident',{noticeId:id},1)).statusCode,404);
    assert.equal((await post('details',{id,deviceId:grants[1].deviceId},1)).statusCode,404);
    assert.equal((await post('receipt',{id,stage:'clicked'},1)).statusCode,404);
    for(const stage of ['received','requested','clicked','received']) await read('receipt',{id,stage});
    assert.equal((await read('details',{id,deviceId:grant.deviceId})).stage,'clicked');
    for (const override of [{owner:'other'},{deviceId:grants[1].deviceId},{active:false},
      {scope:'watchdog-v1'},{generation:grant.generation+1}]) {
      current={...grant,...override};
      for(const [route,body] of [['incidents',{}],['incident',{noticeId:id}],
        ['details',{id,deviceId:grant.deviceId}],['receipt',{id,stage:'received'}]]) {
        assert.equal((await post(route,body)).statusCode,403);
      }
    }
    current=grant;
    expiresAt=Date.now()-1;
    assert.equal((await post('incident',{noticeId:id})).statusCode,401);
    expiresAt=Date.now()+120000;
    if (browser) {
      const {verifyBrowser}=await import('./acceptance-browser.mjs');
      await verifyBrowser({app,origin,history});
    }
    console.log('PASS',count,'paired local and remote incident links, receipt stages and access boundaries.');
  } finally { await app.close(); }
}
