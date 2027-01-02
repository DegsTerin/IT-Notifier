import { PushFailure, validGrant } from '@it-notifier/application';
import { hosts, snapshotCatalogue } from '@it-notifier/contracts';
import { deliveryFor, receiptAccess } from './store.mjs';

const metrics = {
  cpu:'CPU usage',memory:'Memory usage',disk:'Disk usage','disk-data':'Data disk usage',
  'traffic-in':'Inbound traffic','traffic-out':'Outbound traffic',
  gpu:'Dedicated GPU usage','gpu-memory':'Dedicated GPU memory',
  'gpu-integrated':'Integrated GPU usage','gpu-integrated-memory':'Integrated GPU memory',
};

function present(event) {
  const id = event.incident?.identity;
  const service = id && snapshotCatalogue.find(item=>item.environment===id.environmentId && item.id===id.targetId);
  const name = !id ? event.sourceId : service?.name ?? (id.targetId==='loki' ? 'Grafana Loki' :
    id.targetId==='environment' ? 'Environment availability' : metrics[id.targetId.slice('resource-'.length)]);
  if (!name || (id && !Object.hasOwn(hosts,id.environmentId))) throw Error('Unrecognised incident identity');
  const status = event.type==='incident.resolved' ? 'RESOLVED' : event.type==='source.unavailable' ? 'UNAVAILABLE' :
    event.type==='source.recovered' ? 'RECOVERED' : event.eventSeverity;
  return {name,host:id ? hosts[id.environmentId] : 'Monitoring source',status,
    at:event.evaluatedAt,event:event.type,detail:id?.resourceIdentity ? 'Container · '+id.resourceIdentity : name};
}

const displayState = state=>['expired','configuration','uncertain'].includes(state) ? 'failed' : state;

// Keep the existing authorised snapshot, active incidents and collection log.
// Only add deliveries bound to this installation, up to its last confirmed cycle.
async function deviceHistory(tx,grant,at,limit) {
  const {rows}=await tx.query(`SELECT id,state,payload FROM notifier_alerts.delivery
    JOIN notifier_alerts.outbox USING(scope,event_id)
    WHERE scope=$1 AND owner_id=$2 AND device_id=$3 AND generation=$4
      AND state<>'cancelled' AND event_at<=$5
    ORDER BY event_at DESC,id DESC LIMIT $6`,
    [grant.scope,grant.owner,grant.deviceId,grant.generation,at,limit]);
  return rows;
}

function withNotices(feed,rows) {
  const history=[...feed.history];
  const ids=new Set(history.map(entry=>entry.noticeId));
  for (const {id,payload} of rows) {
    if (ids.has(id)) continue;
    const entry=present(payload);
    const index=history.findIndex(old=>!old.noticeId && old.at===entry.at && old.event===entry.event &&
      old.host===entry.host && old.name===entry.name && old.detail===entry.detail);
    if (index>=0) history[index]={...history[index],noticeId:id};
    else history.push({...entry,noticeId:id,sequence:entry.at,ordinal:history.length+1});
  }
  history.sort((a,b)=>b.at-a.at);
  return {...feed,history:history.slice(0,100)};
}

// The installation supplies both an authenticated access object and a
// transaction that rechecks its cookie, device, owner and generation.
export function privateAlertAccess(access, authorise) {
  const {scope,owner,deviceId,generation}=access.grant;
  async function checked(run) {
    const result=await authorise(async (tx,grant)=>{
      if (!grant || !validGrant(grant,scope) || grant.owner!==owner || grant.deviceId!==deviceId ||
          grant.generation!==generation || !Number.isSafeInteger(access.expiresAt) ||
          access.expiresAt<=Date.now()) throw new PushFailure(403);
      return {value:await run(tx,grant)};
    });
    if (!result) throw new PushFailure(403);
    return result.value;
  }
  const lookup=id=>checked((tx,grant)=>deliveryFor(tx,grant,id));
  async function incident(id,fallback) {
    const row=await lookup(id);
    if (!row) return fallback(id);
    if (row.state==='cancelled') return null;
    return {...present(row.payload),sequence:row.payload.evaluatedAt,ordinal:1};
  }
  return {
    ...access,...receiptAccess(checked),
    registry:{
      ...access.registry,
      async detail(requestOwner,device,id) {
        if (requestOwner!==owner || device!==deviceId) return null;
        const row=await lookup(id);
        if (!row) return access.registry.detail(requestOwner,device,id);
        if (row.state==='cancelled') return null;
        return {type:row.payload.type,state:displayState(row.state),description:'Incident details'};
      },
    },
    async incidents() {
      const feed=await access.incidents();
      const rows=await checked((tx,grant)=>deviceHistory(tx,grant,feed.at,100));
      return withNotices(feed,rows);
    },
    async lastDelivery() {
      const [row]=await checked((tx,grant)=>deviceHistory(tx,grant,Date.now(),1));
      return row ? {type:row.payload.type,state:displayState(row.state)} : access.lastDelivery();
    },
    incidentForNotice:id=>incident(id,key=>access.incidentForNotice(key)),
    incidentForDelivery:id=>incident(id,key=>access.incidentForDelivery(key)),
  };
}
