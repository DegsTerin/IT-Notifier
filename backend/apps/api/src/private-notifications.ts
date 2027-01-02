import Fastify from 'fastify';
import type { DeliveryDetail, DeviceSummary } from '@it-notifier/contracts';
import {
  PushFailure, validGrant, validEvents, type DeviceGrant, type DeviceRegistry, type NotificationEvent,
  type presentFeed,
} from '@it-notifier/application';
import { notificationActions } from './notification-routes.js';

type Feed = ReturnType<typeof presentFeed>;
type PrivateFeed = Omit<Feed,'history'> & {
  history: Array<Feed['history'][number] & {noticeId?: string}>;
};

// A server-issued capability, never constructed from request JSON. Implementations
// must recheck the bound principal, scope and generation in every transaction.
export interface PrivateAccess {
  readonly grant: DeviceGrant;
  readonly expiresAt: number;
  readonly registry: DeviceRegistry;
  incidents(): Promise<PrivateFeed>;
  incidentForNotice(noticeId: string): Promise<Feed['history'][number] | null>;
  incidentForDelivery(deliveryId: string): Promise<Feed['history'][number] | null>;
  deliveryStage?(id:string): Promise<'received'|'requested'|'clicked'|null>;
  receipt?(id:string,stage:'received'|'requested'|'clicked'): Promise<boolean>;
  lastDelivery(): Promise<Pick<DeliveryDetail,'state'|'type'> | null>;
  // Only an owner with management rights receives short-lived revocation handles.
  management?: {
    devices(): Promise<Array<DeviceSummary & { handle?: string }>>;
    revokeOther(handle: string): Promise<boolean>;
  };
  setEvents(events: readonly NotificationEvent[]): Promise<void>;
  // Revoke the device grant, invalidate its session and cancel pending attempts atomically.
  revoke(): Promise<void>;
}
export interface PrivateAuthority {
  readonly scope: string;
  resolve(cookie: string): Promise<PrivateAccess | null>;
}

const base = '/api/v1/private/notifications/';
const routes = ['config','device','device-summary','register','preferences','test','details',
  'incidents','incident','categories','remove','logout','revoke','receipt'] as const;

// Intentionally not mounted on either public host or the two development listeners.
export function privateNotifications(origin: string, authority: PrivateAuthority) {
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.home\.arpa$/.test(origin) ||
      !authority?.resolve) throw Error('Private notification authority required.');
  const host = new URL(origin).host;
  const app = Fastify({ logger:false, exposeHeadRoutes:false, bodyLimit:4096 });
  app.addHook('onRequest', async (req,reply) => {
    reply.header('Cache-Control','private, no-store');
    if (req.headers.host !== host || req.headers.origin !== origin || req.headers['sec-fetch-site'] !== 'same-origin' ||
        req.headers['content-type']?.split(';')[0] !== 'application/json' || req.headers.authorization ||
        req.headers['transfer-encoding']) return reply.code(403).send({error:'forbidden'});
  });
  app.setErrorHandler((err,_req,reply) => {
    const code = err instanceof PushFailure ? err.status :
      (err instanceof Error && 'statusCode' in err && [400,413].includes(Number(err.statusCode))) ? 400 : 503;
    return reply.code(code).send({error:'notification-request-failed'});
  });
  for (const action of routes) {
    app.post(base+action,async (req,reply) => {
      if (req.raw.url !== base+action) throw new PushFailure(400);
      const access = req.headers.cookie && await authority.resolve(req.headers.cookie);
      if (!access || !Number.isSafeInteger(access.expiresAt) || access.expiresAt <= Date.now() ||
          !validGrant(access.grant,authority.scope)) return reply.code(401).send({error:'unauthorised'});
      const {deviceId,owner,events} = access.grant;
      const body = req.body as Record<string,unknown>;
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PushFailure(400);
      if (action === 'receipt') {
        const {id,stage} = body;
        if (Object.keys(body).length !== 2 || typeof id !== 'string' ||
            !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
            (stage !== 'received' && stage !== 'requested' && stage !== 'clicked')) throw new PushFailure(400);
        if (!await access.receipt?.(id,stage)) throw new PushFailure(404);
        return {ok:true};
      }
      if (action === 'incident') {
        if (Object.keys(body).length !== 1 || typeof body.noticeId !== 'string' ||
            !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(body.noticeId)) throw new PushFailure(400);
        const row = await access.incidentForNotice(body.noticeId);
        if (!row?.event) throw new PushFailure(404);
        const {name,host,status,at,detail,event} = row;
        return {type:event,state:'local',description:'Incident details',incident:{name,host,status,at,detail}};
      }
      if (action === 'revoke') {
        if (!access.management) throw new PushFailure(403);
        if (Object.keys(body).length !== 1 || typeof body.handle !== 'string' ||
            !/^[a-zA-Z0-9_-]{32,128}$/.test(body.handle)) throw new PushFailure(400);
        if (!await access.management.revokeOther(body.handle)) throw new PushFailure(404);
        return {ok:true};
      }
      if (action === 'categories') {
        if (Object.keys(body).length !== 1 || !validEvents(body.events)) throw new PushFailure(400);
        await access.setEvents(body.events);
        return {ok:true};
      }
      if (action === 'incidents' || action === 'logout') {
        if (Object.keys(body).length) throw new PushFailure(400);
        if (action === 'incidents') return access.incidents();
        await access.revoke();
        return {ok:true};
      }
      if (action !== 'config' && (action === 'details' ? body.deviceId : body.id) !== deviceId) {
        throw new PushFailure(403);
      }
      if (action === 'remove') {
        if (Object.keys(body).length !== 1) throw new PushFailure(400);
        await access.revoke();
        return {ok:true};
      }
      const actions = notificationActions(access.registry,owner);
      if (action === 'device-summary' && access.management) {
        if (Object.keys(body).length !== 1) throw new PushFailure(400);
        const rows = await access.management.devices();
        return {devices:rows.map(({label,state,marker,current,handle})=>({
          label,state,marker,current,...(!current && handle ? {handle} : {}),
        }))};
      }
      if (action === 'config') {
        const config = await actions.config(body);
        const last = await access.lastDelivery();
        return {...config,deviceId,events,last:last ? {type:last.type,state:last.state} : null};
      }
      if (action === 'details') {
        const result = await actions.details(body);
        const {type,state,description} = result;
        if (type === 'test') return {type,state,description};
        const incident = await access.incidentForDelivery(body.id as string);
        if (!incident || incident.event !== type) throw new PushFailure(404);
        const {name,host,status,at,detail} = incident;
        const stage = await access.deliveryStage?.(body.id as string);
        const confirmed = stage === 'received' || stage === 'requested' || stage === 'clicked';
        return {type,state,description,...(confirmed && {stage}),incident:{name,host,status,at,detail}};
      }
      const result = await actions[action](body);
      if ('id' in result && action === 'register' && result.id !== deviceId) throw new PushFailure(409);
      return result;
    });
  }
  return app;
}
