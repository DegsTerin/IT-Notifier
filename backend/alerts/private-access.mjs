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

// Adds only bound delivery lookups. Pairing, interactive session management and
// device grants remain the responsibility of the installation's authority.
export function privateAlertAccess(access, authorise) {
  const lookup = id=>authorise((tx,grant)=>deliveryFor(tx,grant,id));
  return {
    ...access,...receiptAccess(authorise),
    registry:{
      ...access.registry,
      async detail(owner,device,id) {
        if(owner!==access.grant.owner || device!==access.grant.deviceId) return null;
        const row=await lookup(id);
        if(!row) return access.registry.detail(owner,device,id);
        const state=['expired','configuration','uncertain'].includes(row.state) ? 'failed' : row.state;
        return {type:row.payload.type,state,description:'Incident details'};
      },
    },
    async incidentForDelivery(id) {
      const row=await lookup(id);
      if (!row) return access.incidentForDelivery(id);
      return {...present(row.payload),sequence:row.payload.evaluatedAt,ordinal:1};
    },
  };
}
