// Called only after the N02 harness has verified the disposable cluster and roles.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { privateNotifications } from '../../apps/api/dist/private-notifications.js';
import { pushEvents } from '@it-notifier/contracts';
import { privateDispatcher, presentationCode, presentFeed, resourceScope } from '@it-notifier/application';
import { isolatedResourceContext } from '../../packages/infrastructure/dist/incident-authority.js';
import { resourceCollector } from '../../packages/infrastructure/dist/resource-collector.js';
import { selectors } from '../../packages/infrastructure/dist/prometheus.js';
import { resourceCycle } from '../../apps/worker/dist/resources.js';

function receiver() {
  const handlers = {};
  const displayed = [];
  const opened = [];
  const scope = 'https://fixture.invalid/';
  const self = {
    registration:{ scope, showNotification:async (title,options) => displayed.push({title,...options}) },
    clients:{ matchAll:async () => [], openWindow:async url => opened.push(url) },
    addEventListener:(name,fn) => { handlers[name] = fn; },
  };
  runInNewContext(readFileSync(new URL('../../../web/ITNotifier.Web/public/push-events.js',import.meta.url),'utf8'),{ self, URL });
  function emit(type, event) {
    let work;
    handlers[type]({...event, waitUntil:p => {work=p;}});
    return work;
  }
  return {displayed,opened,scope,emit};
}

// All HTTP calls end here. Time series are synthetic and no browser or provider is contacted.
function response(url, phase) {
  const {pathname,searchParams} = new URL(url);
  if (pathname === '/api/health' && phase === 'offline') {
    throw Object.assign(Error('Synthetic refusal'),{cause:{code:'ECONNREFUSED'}});
  }
  if (pathname === '/api/health') return Response.json({database:'ok'});
  if (pathname === '/-/ready') return new Response('Prometheus Server is Ready.');
  if (pathname === '/api/v1/query') return Response.json({status:'success',data:{resultType:'vector',result:[]}});
  assert.equal(pathname,'/api/v1/query_range');
  const query = searchParams.get('query');
  const end = Number(searchParams.get('end'));
  const count = (end-Number(searchParams.get('start')))/30+1;
  const metric = Object.values(selectors(undefined)).find(labels => query.includes('job="'+labels.job+'"'));
  assert.ok(metric);
  const memory = query.includes('node_memory_MemAvailable_bytes');
  const pressure = phase === 'load' && /node_cpu_seconds_total|node_filesystem_avail_bytes|node_network_/.test(query);
  const value = pressure ? (query.includes('node_network_') ? 150 : 94) : memory ? (phase === 'hot' ? 92 : 60) : 1;
  const result = memory && phase === 'missing' ? [] : [{metric,
    values:Array.from({length:count},(_,i)=>[end-30*(count-i-1),String(value)])}];
  return Response.json({status:'success',data:{resultType:'matrix',result}});
}

export async function verifyResourceDelivery({t,limits,fixture,pushFixture,pools}) {
  let phase = 'baseline';
  const browser = receiver();
  const messages = [];
  const failures = [];
  const original = globalThis.fetch;
  globalThis.fetch = async url => response(url,phase);
  try {
    const context = isolatedResourceContext(limits,resourceCollector(undefined,100));
    const {store} = await fixture([], {context,scopeId:resourceScope});
    const {queue,registry,id} = await pushFixture(t,resourceScope,pools.push_worker);
    assert.equal(registry.resourceAlerts,true);
    // Only this isolated test uses an owner connection to inspect the exact
    // event foreign key. No service receives the fixture owner's credentials.
    const grant = {owner:'fixture',scope:resourceScope,deviceId:id,generation:1,active:true,events:pushEvents};
    const permission = async claim => {
      const {rows} = await pools.owner.query(`SELECT d.generation,o.event_type,
        coalesce(o.payload->>'sourceId',o.payload#>>'{incident,identity,targetId}') AS target,
        o.payload#>>'{incident,identity,environmentId}' AS environment FROM n02_test.push_deliveries d
        JOIN n02_test.notification_outbox o USING(scope_id,event_id)
        WHERE d.delivery_id=$1 AND d.claim_id=$2 AND d.device_id=$3 AND d.scope_id=$4 AND d.state='sending'`,
        [claim.id,claim.token,id,resourceScope]);
      return rows.length===1 ? {grant,owner:'fixture',deviceId:id,generation:Number(rows[0].generation),type:rows[0].event_type,
        icon:presentationCode(rows[0].target,rows[0].environment)} : null;
    };
    const createDispatcher = () => privateDispatcher({...queue,scope:resourceScope,permission},async (_delivery,message) => {
      messages.push(message);
      return {status:201,retryAfter:0};
    },()=>failures.push('dispatch'));
    let dispatcher = createDispatcher();
    for (phase of ['baseline','hot','hot','missing','clear']) {
      await resourceCycle(store);
      if (phase === 'clear') {
        await dispatcher.stop();
        dispatcher = createDispatcher();
      }
      await dispatcher.tick();
      await dispatcher.tick();
      assert.equal(messages.length,phase === 'baseline'?0:phase === 'clear'?2:1);
    }
    await dispatcher.stop();
    assert.deepEqual(failures,[]);
    assert.equal(browser.displayed.length,0);
    assert.deepEqual(messages.map(m=>m.type),['incident.warning','incident.resolved']);
    const feed = (await pools.push_api.query('SELECT n02_test.resource_feed() AS feed')).rows[0].feed;
    assert.equal(feed.cursor,5);
    assert.deepEqual(feed.history.map(x=>x.event),['incident.resolved','incident.warning']);
    const origin = 'https://fixture.home.arpa';
    const access = {
      grant,expiresAt:Date.now()+60000,
      registry:{detail:async (owner,device,delivery) => {
        assert.equal(owner,grant.owner);
        return registry.detail('local',device,delivery);
      }},
      incidents:async()=>presentFeed(feed),
      incidentForDelivery:async delivery=>{
        const {rows} = await pools.owner.query(`SELECT h.evaluation_sequence,h.change_ordinal
          FROM n02_test.push_deliveries d JOIN n02_test.incident_history h USING(scope_id,event_id)
          WHERE d.scope_id=$1 AND d.device_id=$2 AND d.delivery_id=$3`,[resourceScope,id,delivery]);
        return presentFeed(feed).history.find(event=>event.sequence===Number(rows[0]?.evaluation_sequence)
          && event.ordinal===rows[0]?.change_ordinal);
      },
      revoke:async()=>{
        assert.equal(await registry.change('local',id,'removed'),true);
        grant.active=false;
      },
    };
    const app = privateNotifications(origin,{scope:resourceScope,resolve:async cookie=>cookie==='fixture'?access:null});
    t.after(()=>app.close());
    const post = (action,payload) => app.inject({url:'/api/v1/private/notifications/'+action,method:'POST',
      headers:{origin,host:'fixture.home.arpa',cookie:'fixture','sec-fetch-site':'same-origin'},payload});
    for (const message of messages) {
      const detail = await registry.detail('local',id,message.id);
      assert.equal(detail.state,'accepted');
      assert.match(detail.description,/Memory usage/);
      await browser.emit('push',{data:{json:()=>message}});
      const banner = browser.displayed.at(-1);
      assert.equal(banner.badge,browser.scope+'pwa-192x192.png');
      assert.equal(banner.icon,browser.scope+'notifications/wsl.png');
      assert.equal(banner.title,'Memory usage — '+(message.type==='incident.warning'?'Warning':'Recovery'));
      assert.doesNotMatch(banner.title+' '+banner.body,/wsl|92|localhost|127\.0\.0\.1/i);
      await browser.emit('notificationclick',{notification:{...banner,close(){}}});
      assert.equal(browser.opened.at(-1),browser.scope+'#notification/'+message.id);
      const clicked = new URL(browser.opened.at(-1)).hash.slice('#notification/'.length);
      const result = await post('details',{deviceId:id,id:clicked});
      assert.equal(result.statusCode,200);
      const incident = result.json().incident;
      assert.equal(incident.status,message.type==='incident.warning'?'OPENED':'RESOLVED');
      assert.match(incident.detail,message.type==='incident.warning'?/92.00%/:/60.00%/);
    }
    const next = createDispatcher();
    for (const [state,expected,type] of [
      ['load',4,'incident.warning'], ['load',0,null], ['clear',4,'incident.resolved'],
      ['offline',1,'source.unavailable'], ['offline',0,null], ['clear',1,'source.recovered'],
    ]) {
      phase=state;
      const count=messages.length;
      await resourceCycle(store);
      await next.tick();
      const batch=messages.slice(count);
      assert.equal(batch.length,expected);
      assert.ok(batch.every(m=>m.type===type));
      if (type?.startsWith('source.')) assert.equal(batch[0].icon,'grafana');
      if (state==='load' && expected) {
        assert.deepEqual(batch.map(m=>m.icon).sort(),['wsl-cpu','wsl-disk','wsl-traffic-in','wsl-traffic-out']);
        const details=await Promise.all(batch.map(m=>registry.detail('local',id,m.id)));
        assert.deepEqual(details.map(d=>d.description.split(' · ')[1]).sort(),
          ['CPU usage','Disk /','Inbound traffic','Outbound traffic']);
      }
    }
    await next.stop();
    assert.deepEqual(failures,[]);
    assert.equal((await post('logout',{})).statusCode,200);
    assert.equal((await post('incidents',{})).statusCode,401);
    phase = 'hot';
    await resourceCycle(store);
    const after = createDispatcher();
    await after.tick();
    await after.stop();
    assert.equal(messages.length,12);
    assert.equal((await pools.owner.query('SELECT FROM n02_test.notification_outbox WHERE scope_id=$1',[resourceScope])).rowCount,13);
  } finally {
    globalThis.fetch = original;
  }
}
