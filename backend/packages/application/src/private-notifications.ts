import { pushEvents, pushIcons, type PushIcon, type PushType } from '@it-notifier/contracts';
import { pushDispatcher, type DeliveryQueue, type PushClaim, type PushSender } from './push.js';

// Map a trusted Outbox identity to a public presentation code. The caller
// must read the identity using the same claim as the permission decision.
export function presentationCode(target: string, environment?: string): PushIcon | undefined {
  const platform = environment === 'ubuntu-wsl2' ? 'wsl' : environment === 'windows-notebook' ? 'windows' :
    environment === 'ubuntu-hyperv' ? 'hyperv' : environment === 'docker-desktop' ? 'docker' : undefined;
  const code = target === 'mssql-server' ? 'sqlserver' : target === 'docker-engine' ? 'docker' :
    target === 'grafana-health' ? 'grafana' : target === 'prometheus-health' ? 'prometheus' :
    target.startsWith('resource-') ? platform && platform+'-'+target.slice(9) : target;
  return pushIcons.find(icon => icon === code);
}

export type NotificationEvent = typeof pushEvents[number];
export interface DeviceGrant {
  readonly owner: string;
  readonly scope: string;
  readonly deviceId: string;
  readonly generation: number;
  readonly active: boolean;
  readonly events: readonly NotificationEvent[];
}

export function validEvents(events: unknown): events is NotificationEvent[] {
  return Array.isArray(events) && events.length <= pushEvents.length && new Set(events).size === events.length &&
    events.every(event => pushEvents.includes(event));
}

export function validGrant(grant: DeviceGrant, scope: string) {
  return grant.active === true && grant.scope === scope && /^[a-z0-9][a-z0-9._-]{0,62}$/.test(scope) &&
    typeof grant.owner === 'string' && !!grant.owner.trim() && grant.owner !== 'local' &&
    typeof grant.deviceId === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(grant.deviceId) &&
    Number.isSafeInteger(grant.generation) && grant.generation > 0 && validEvents(grant.events);
}

// The durable store selects only active grants when claiming. Its lookup must
// join the claim token, subscription generation and current device authority.
// Interactive session expiry has no bearing on this decision.
export interface PrivateQueue extends DeliveryQueue {
  readonly scope: string;
  permission(claim: PushClaim): Promise<{
    readonly grant: DeviceGrant;
    readonly owner: string;
    readonly deviceId: string;
    readonly generation: number;
    readonly type: PushType;
    readonly icon?: PushIcon;
  } | null>;
}

export function privateDispatcher(queue: PrivateQueue, send: PushSender, report: () => void) {
  return pushDispatcher({
    claim: () => queue.claim(),
    async open(claim) {
      const delivery = await queue.open(claim);
      if (!delivery) return null;
      const permission = await queue.permission(claim);
      if (!permission || delivery.type !== permission.type) return null;
      const {grant,owner,deviceId,generation,type} = permission;
      if (!validGrant(grant,queue.scope) || grant.owner !== owner || grant.deviceId !== deviceId ||
          grant.generation !== generation || (type !== 'test' && !grant.events.includes(type))) return null;
      return permission.icon ? {...delivery,icon:permission.icon} : delivery;
    },
    finish: (claim,result) => queue.finish(claim,result),
  },send,report);
}
