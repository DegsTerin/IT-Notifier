import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { privateDispatcher, type DeviceGrant, type DeviceRegistry, type PrivateQueue } from '@it-notifier/application';
import { pushEvents } from '@it-notifier/contracts';
import { privateNotifications, type PrivateAccess } from '../src/private-notifications.js';

const origin = 'https://alerts.home.arpa';
const scope = 'isolated-fixture';
const id = randomUUID();
const deliveryId = randomUUID();
const grant: DeviceGrant = {scope,deviceId:id,owner:'owner',generation:2,active:true,events:pushEvents};
const headers = { origin,host:'alerts.home.arpa',cookie:'fixture','sec-fetch-site':'same-origin' };
const close: Array<()=>Promise<unknown>> = [];
afterEach(async () => { for (const stop of close.splice(0)) await stop(); });

function fixture() {
  const detail = vi.fn<DeviceRegistry['detail']>(async () =>
    ({type:'incident.warning',state:'accepted',description:'Memory usage',secret:'hidden'}));
  const access: { -readonly [K in keyof PrivateAccess]: PrivateAccess[K] } = {
    grant:{...grant},expiresAt:Date.now()+300000,registry:{
      publicKey:'fixture',resourceAlerts:true,detail,register:vi.fn(async()=>id),
      change:vi.fn(async()=>true),test:vi.fn(async()=>deliveryId),
      summary:vi.fn(async()=>[]),device:vi.fn(async()=>null),
    },
    lastDelivery:async()=>({type:'incident.warning',state:'accepted'}),
    incidents:vi.fn(async()=>{throw Error('database details');}),
    incidentForNotice:vi.fn(async()=>null),
    incidentForDelivery:vi.fn(async key=>key===deliveryId ? {sequence:1,ordinal:1,event:'incident.warning',
      name:'Memory',host:'Host',status:'OPENED',detail:'92%',at:1000,secret:'hidden'} : null),
    revoke:vi.fn(async()=>{ access.grant={...grant,active:false}; }),
    setEvents:vi.fn(async events=>{ access.grant={...grant,events}; }),
  };
  const app = privateNotifications(origin,{scope,resolve:async cookie=>cookie==='fixture'?access:null});
  close.push(async()=>app.close());
  const post = (action:string,payload:object={},extra:Record<string,string>={}) =>
    app.inject({method:'POST',url:'/api/v1/private/notifications/'+action,headers:{...headers,...extra},payload});
  return {post,access,detail};
}

it('does not construct a public or unauthorised composition',()=>{
  expect(()=>privateNotifications('https://it-notifier.degsterin.com',{scope,resolve:async()=>null})).toThrow();
});
it('requires server verification for every private action and rejects foreign origins',async()=>{
  const {post,detail} = fixture();
  for (const action of ['config','details','register','test','remove','incidents','device-summary','categories','logout']) {
    const res = await post(action,{id},{cookie:id});
    expect(res.statusCode).toBe(401);
    expect(res.headers['cache-control']).toContain('no-store');
  }
  expect((await post('config',{},{origin:'https://it-notifier.degsterin.com'})).statusCode).toBe(403);
  expect((await post('config',{},{'sec-fetch-site':'cross-site'})).statusCode).toBe(403);
  expect((await post('details',{deviceId:randomUUID(),id:deliveryId})).statusCode).toBe(403);
  expect(detail).not.toHaveBeenCalled();
});
it('projects only the matching incident and keeps internal errors private',async()=>{
  const {post,detail} = fixture();
  const response = await post('details',{deviceId:id,id:deliveryId});
  expect(response.statusCode).toBe(200);
  expect(response.json().incident.detail).toBe('92%');
  expect(response.body).not.toContain('hidden');
  expect(detail).toHaveBeenCalledWith('owner',id,deliveryId);
  expect((await post('details',{deviceId:id,id:randomUUID()})).statusCode).toBe(404);
  const failed = await post('incidents');
  expect(failed.statusCode).toBe(503);
  expect(failed.body).not.toContain('database');
});
it('saves a closed set of device preferences, including an empty selection',async()=>{
  const {post} = fixture();
  for (const events of [null,['test'],['source.recovered','source.recovered'],['arbitrary']]) {
    expect((await post('categories',{events})).statusCode).toBe(400);
  }
  for (const events of [['incident.warning'],[]]) {
    expect((await post('categories',{events})).statusCode).toBe(200);
    expect((await post('config')).json().events).toEqual(events);
  }
});
it.each(['logout','remove'])('preserves a registration on session expiry and revokes on %s',async action=>{
  const {post,access} = fixture();
  access.expiresAt=Date.now()-1;
  expect((await post('config')).statusCode).toBe(401);
  expect(access.revoke).not.toHaveBeenCalled();
  access.expiresAt=Date.now()+10000;
  expect((await post(action,action==='remove'?{id}:{})).statusCode).toBe(200);
  expect((await post('config')).statusCode).toBe(401);
});
it.each(['valid','owner','scope','generation','device','disabled','revoked','missing','type'])(
  'revalidates delivery authority after opening the subscription (%s)',async mode=>{
    const claim = {id:deliveryId,token:randomUUID(),attempt:1};
    const permission = {owner:'owner',deviceId:id,generation:2,type:'incident.warning' as const,
      grant:{...grant,active:mode!=='revoked',scope:mode==='scope'?'foreign':scope,
        owner:mode==='owner'?'other':'owner',deviceId:mode==='device'?randomUUID():id,
        generation:mode==='generation'?3:2,events:mode==='disabled'?[]:pushEvents}};
    const finish = vi.fn(async()=>true);
    const queue: PrivateQueue = {
      scope,claim:async()=>[claim],permission:async()=>mode==='missing'?null:permission,finish,
      open:async()=>({type:mode==='type'?'incident.critical':'incident.warning',ttl:90,
        subscription:{endpoint:'https://fixture.invalid/',keys:{auth:'',p256dh:''}}}),
    };
    const send = vi.fn(async()=>({status:201,retryAfter:0}));
    const report = vi.fn();
    await privateDispatcher(queue,send,report).tick();
    expect(report).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(mode==='valid'?1:0);
    expect(finish).toHaveBeenCalledWith(claim,expect.objectContaining({outcome:mode==='valid'?'accepted':'cancelled'}));
  });

it('requires administrative access for revocation and keeps handles out of ordinary summaries',async()=>{
  const {post,access}=fixture();
  const handle='x'.repeat(42);
  expect((await post('revoke',{handle})).statusCode).toBe(403);
  const revokeOther=vi.fn(async(key:string)=>key===handle);
  access.management={revokeOther,devices:async()=>[
    {current:true,marker:'aabbcc',label:'Web browser',state:'active',handle:'hidden'},
    {current:false,marker:'ddccbb',label:'Web browser',state:'active',handle},
  ]};
  const summary=(await post('device-summary',{id})).json();
  expect(summary.devices[0]).not.toHaveProperty('handle');
  expect(summary.devices[1].handle).toBe(handle);
  expect((await post('revoke',{handle:'invalid'})).statusCode).toBe(400);
  expect((await post('revoke',{handle:'z'.repeat(42)})).statusCode).toBe(404);
  expect((await post('revoke',{handle})).statusCode).toBe(200);
  expect((await post('config')).json().last).toEqual({type:'incident.warning',state:'accepted'});
});
it('opens local notice references only through their bound incident lookup',async()=>{
  const {post,access,detail}=fixture();
  expect((await post('incident',{noticeId:id})).statusCode).toBe(404);
  access.incidentForNotice=async ref=>ref===id ? {name:'CPU',host:'Host',status:'OPENED',at:123,
    sequence:1,ordinal:1,detail:'92%',event:'incident.warning'} : null;
  const opened=await post('incident',{noticeId:id});
  expect(opened.json()).toMatchObject({state:'local',incident:{detail:'92%'}});
  expect(detail).not.toHaveBeenCalled();
  expect((await post('incident',{noticeId:id},{cookie:''})).statusCode).toBe(401);
});

it('only accepts receipt stages for a session-bound delivery',async()=>{
  const {post,access}=fixture();
  const receipt=vi.fn(async(key:string)=>key===deliveryId);
  access.receipt=receipt;
  for (const stage of ['received','requested','clicked']) {
    expect((await post('receipt',{id:deliveryId,stage})).statusCode).toBe(200);
  }
  expect((await post('receipt',{id,stage:'received'})).statusCode).toBe(404);
  expect((await post('receipt',{id,stage:'seen'})).statusCode).toBe(400);
  expect((await post('receipt',{id,stage:'received',owner:'other'})).statusCode).toBe(400);
  expect((await post('receipt',{id:deliveryId,stage:'received'},{cookie:''})).statusCode).toBe(401);
  expect(receipt).toHaveBeenCalledTimes(4);
});
