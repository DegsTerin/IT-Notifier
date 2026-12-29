import { expect, it, vi } from 'vitest';
import { pushEvents } from '@it-notifier/contracts';
import { classifyDelivery, pushDispatcher, pushMessage, type DeliveryQueue, type PushSender } from '../src/push.js';

const claim = { id: 'opaque', token: 'claim-1', attempt: 1 };
const delivery = { subscription: { endpoint: 'private', keys: { p256dh: 'hidden', auth: 'secret' } }, type: 'incident.critical', ttl: 60 } as const;
function fixture(send: PushSender = async () => ({ status: 201, retryAfter: 0 })) {
  const queue = { claim: vi.fn(async () => [claim]), open: vi.fn<DeliveryQueue['open']>(async () => delivery), finish: vi.fn(async () => true) };
  const sender = vi.fn(send);
  const report = vi.fn();
  return { queue, sender, report, dispatcher: pushDispatcher(queue, sender, report) };
}

it.each(pushEvents)('projects only the permitted fields of %s', type => {
  expect(pushMessage('opaque', type)).toEqual({
    version: 1, id: 'opaque', type,
    severity: type === 'incident.warning' ? 'WARNING' : type === 'incident.escalated' || type === 'incident.critical' ? 'CRITICAL' : null
  });
});
it('rejects events outside the Outbox and the explicit test path', () => {
  expect(() => pushMessage('opaque', 'incident.fake' as never)).toThrow();
  expect(pushMessage('opaque', 'test').severity).toBeNull();
});
it('coalesces concurrent polls and completes the original claim once', async () => {
  const { dispatcher, queue, sender } = fixture();
  await Promise.all([dispatcher.tick(), dispatcher.tick()]);
  expect(queue.claim).toHaveBeenCalledTimes(1);
  expect(sender).toHaveBeenCalledTimes(1);
  expect(sender).toHaveBeenCalledWith(delivery, pushMessage(claim.id, delivery.type));
  expect(queue.finish).toHaveBeenCalledWith(claim, { outcome: 'accepted', status: 201 });
  await dispatcher.stop();
  await dispatcher.tick();
  expect(queue.claim).toHaveBeenCalledTimes(1);
});
it('cancels an invalidated subscription before contacting the provider', async () => {
  const { dispatcher, queue, sender } = fixture();
  queue.open.mockResolvedValue(null);
  await dispatcher.tick();
  expect(sender).not.toHaveBeenCalled();
  expect(queue.finish).toHaveBeenCalledWith(claim, { outcome: 'cancelled' });
});
it('records ambiguous transport failures without logging provider data or resending immediately', async () => {
  const { dispatcher, queue, sender, report } = fixture(async () => { throw new Error('sensitive'); });
  await dispatcher.tick();
  expect(sender).toHaveBeenCalledTimes(1);
  expect(queue.finish).toHaveBeenCalledWith(claim, { outcome: 'uncertain', delay: expect.any(Number) });
  expect(report).not.toHaveBeenCalled();
});
it.each([undefined,429,503])('never schedules a second manual test after %s', async status => {
  const { dispatcher, queue, sender } = fixture(async () => {
    if (status === undefined) throw new Error('No acknowledgement');
    return { status, retryAfter: 60 };
  });
  queue.open.mockResolvedValue({ ...delivery, type: 'test' });
  await dispatcher.tick();
  expect(queue.finish).toHaveBeenCalledWith(claim,status === undefined ? { outcome:'uncertain' } : { outcome:'retry',status });
  const reclaimed = { ...claim, attempt: 2 };
  queue.claim.mockResolvedValue([reclaimed]);
  await dispatcher.tick();
  expect(sender).toHaveBeenCalledOnce();
  expect(queue.finish).toHaveBeenLastCalledWith(reclaimed,{ outcome:'uncertain' });
});
it('does not repeat a send when completion fails or the claim was replaced', async () => {
  const { dispatcher, queue, sender, report } = fixture();
  queue.finish.mockRejectedValueOnce(new Error('lost confirmation'));
  await dispatcher.tick();
  expect(sender).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledWith();
});
it.each([401, 403])('pauses dispatch on VAPID rejection %i', async status => {
  const { dispatcher, queue, report } = fixture(async () => ({ status, retryAfter: 0 }));
  await dispatcher.tick(); await dispatcher.tick();
  expect(queue.claim).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledWith();
  expect(queue.finish).toHaveBeenCalledWith(claim, { outcome: 'configuration', status });
});
it.each([404, 410])('expires a subscription on %i', status => {
  expect(classifyDelivery(1, status)).toEqual({ outcome: 'expired', status });
});
it('honours retry limits, transient status and provider backoff', () => {
  expect(classifyDelivery(1, 400)).toEqual({ outcome: 'failed', status: 400 });
  expect(classifyDelivery(1, 429, 120)).toEqual({ outcome: 'retry', delay: 120, status: 429 });
  expect(classifyDelivery(2, 503).delay).toBeGreaterThanOrEqual(60);
  expect(classifyDelivery(5, 503).delay).toBe(0);
});

it('handles an expired subscription through the real dispatcher result path', async () => {
  const { dispatcher, queue } = fixture(async () => ({ status: 410, retryAfter: 0 }));
  await dispatcher.tick();
  expect(queue.finish).toHaveBeenCalledWith(claim, { outcome: 'expired', status: 410 });
});

it('limits concurrent sends to four and drains in-flight sends on shutdown', async () => {
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let active = 0;
  const { dispatcher, queue, sender } = fixture(async () => {
    if (++active === 4) started.resolve();
    await gate.promise;
    return { status: 201, retryAfter: 0 };
  });
  queue.claim.mockResolvedValueOnce(Array.from({ length: 12 }, (_, i) => ({ ...claim, id: String(i) })));
  const work = dispatcher.tick();
  await started.promise;
  expect(sender).toHaveBeenCalledTimes(4);
  const shutdown = dispatcher.stop();
  gate.resolve();
  await Promise.all([work, shutdown]);
  expect(sender).toHaveBeenCalledTimes(4);
  expect(queue.finish).toHaveBeenCalledTimes(4);
});
