import {
  pushEvents, pushIcons, type PushIcon, type BrowserSubscription, type DeviceLabel, type DeliveryDetail,
  type DeviceSummary, type PushDevice, type PushMessage, type PushType
} from '@it-notifier/contracts';

export class PushFailure extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 429) { super('Notification request declined.'); }
}

// The isolated single-user installation has one fixed storage partition.
export const localPushOwner = 'local';

export interface DeviceRegistry {
  publicKey: string;
  readonly resourceAlerts?: boolean;
  summary(owner: string, id: string | null): Promise<DeviceSummary[]>;
  device(owner: string, id: string): Promise<PushDevice | null>;
  register(owner: string, id: string, label: DeviceLabel, subscription: BrowserSubscription): Promise<string>;
  change(owner: string, id: string, state: 'active' | 'disabled' | 'removed'): Promise<boolean>;
  test(owner: string, id: string, testId: string): Promise<string>;
  detail(owner: string, deviceId: string, id: string): Promise<DeliveryDetail | null>;
}

export interface PushClaim { id: string; token: string; attempt: number }
export interface Delivery {
  subscription: BrowserSubscription;
  type: PushType;
  ttl: number;
  icon?: PushIcon;
}
export interface DeliveryResult {
  outcome: 'accepted' | 'failed' | 'expired' | 'retry' | 'uncertain' | 'configuration' | 'cancelled';
  status?: number;
  delay?: number;
}
export interface DeliveryQueue {
  claim(): Promise<PushClaim[]>;
  open(claim: PushClaim): Promise<Delivery | null>;
  finish(claim: PushClaim, result: DeliveryResult): Promise<boolean>;
}
export type PushSender = (delivery: Delivery, message: PushMessage) =>
  Promise<{ status: number; retryAfter: number }>;

export function pushMessage(id: string, type: PushType, icon?: PushIcon): PushMessage {
  if (type !== 'test' && !pushEvents.includes(type)) throw new PushFailure(400);
  const branded = icon && pushIcons.includes(icon) && type !== 'test';
  return {
    ...(branded ? {version: 2 as const, icon} : {version: 1 as const}),
    id, type, severity: type === 'incident.warning' ? 'WARNING' :
      type === 'incident.critical' || type === 'incident.escalated' ? 'CRITICAL' : null
  };
}

export function classifyDelivery(attempt: number, status?: number, retryAfter = 0): DeliveryResult {
  if (status !== undefined) {
    if (status >= 200 && status < 300) return { outcome: 'accepted', status };
    if (status === 404 || status === 410) return { outcome: 'expired', status };
    if (status === 401 || status === 403) return { outcome: 'configuration', status };
    if (status !== 429 && status !== 408 && status < 500) return { outcome: 'failed', status };
  }
  const backoff = [15, 60, 240, 480][attempt - 1];
  const delay = backoff ? Math.max(retryAfter, Math.ceil(backoff * (1 + Math.random() * 0.1))) : 0;
  return status === undefined ? { outcome: 'uncertain', delay } : { outcome: 'retry', status, delay };
}

// Each queue call is a separate short transaction. The network runs between calls.
// A lost completion leaves the claim to expire. Never immediately resend it.
export function pushDispatcher(queue: DeliveryQueue, send: PushSender, report: () => void) {
  let stopped = false;
  let paused = false;
  let running: Promise<void> | undefined;
  async function batch() {
    if (stopped || paused) return;
    const claims = await queue.claim();
    async function consume() {
      while (!stopped && !paused) {
        const claim = claims.shift();
        if (!claim) return;
        try {
          const delivery = await queue.open(claim);
          if (stopped || paused) return;
          let result: DeliveryResult = { outcome: 'cancelled' };
          // A reclaimed manual test may already have reached the provider.
          if (delivery?.type === 'test' && claim.attempt > 1) {
            result = { outcome: 'uncertain' };
          } else if (delivery) {
            const message = pushMessage(claim.id, delivery.type, delivery.icon);
            try {
              const { status, retryAfter } = await send(delivery, message);
              result = classifyDelivery(claim.attempt, status, retryAfter);
            } catch { result = classifyDelivery(claim.attempt); }
            // Manual tests have one network attempt, including on timeout or throttling.
            if (delivery.type === 'test') delete result.delay;
          }
          if (result.outcome === 'configuration') { paused = true; report(); }
          if (!await queue.finish(claim, result)) report();
        } catch { report(); }
      }
    }
    await Promise.all(Array.from({ length: 4 }, consume));
  }
  return {
    tick() {
      if (stopped || paused) return Promise.resolve();
      running ??= batch().catch(report).finally(() => { running = undefined; });
      return running;
    },
    async stop() { stopped = true; await running; },
  };
}
