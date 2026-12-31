import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { evaluateWindow, evidenceEligibility, n03Policy, n03Scope, n03InventoryVersion,
  type EvidenceProvenance } from '@it-notifier/application';
import { evidenceTransport } from '../src/evidence-transport.js';
import { selectors } from '../src/prometheus.js';

const now = 2_000_000;
const request: EvidenceProvenance = {
  scopeId: n03Scope, policyVersion: n03Policy.version, inventoryVersion: n03InventoryVersion,
  sourceId: 'prometheus', requestId: 'request', evaluationId: 'evaluation', evaluationSequence: 1,
  evaluatedAt: now, deadlineAt: now + 25_000, leaseGeneration: 1, authorizationGeneration: 1,
  ownerId: 'owner', attemptId: 'attempt',
};
const signal = new AbortController().signal;
const read = evidenceTransport('192.0.2.10');
const range = { kind: 'range', key: 'wsl-linux-exporter-cpu' } as const;
const probe = { kind: 'probe' } as const;
const http = vi.fn<typeof fetch>();
const labels = selectors(undefined)['wsl-linux-exporter']!;
const series = (time: boolean, value?: string) => ({
  metric: { ...labels, ...(time && { it_sample: 'observed' }) },
  values: Array.from({length:11}, (_,i) => [1700+30*i, value ?? (time ? String(1699+30*i) : '91')]),
});
const reply = (rows: unknown[]) => Response.json({ status:'success', data:{ resultType:'matrix',result:rows } });
beforeEach(() => {
  vi.spyOn(Date,'now').mockReturnValue(now);
  vi.stubGlobal('fetch',http.mockReset());
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('binds the real scrape clock and window to the request, never returning labels',async () => {
  http.mockResolvedValue(reply([series(false),series(true)]));
  const wider = { ...request, privateLabel:'internal', endedAt:now-1 };
  const {evidence,samples} = await read(wider,range,signal);
  expect(evidence).not.toHaveProperty('privateLabel');
  expect(evidence).not.toHaveProperty('endedAt');
  expect(evidenceEligibility(request,evidence)).toBe('ELIGIBLE');
  expect(evidence.outcome).toBe('VALID');
  expect(Object.isFrozen(evidence)).toBe(true);
  expect(Object.isFrozen(samples[0])).toBe(true);
  expect(samples.at(-1)).toMatchObject({ observedAt:now-1000, checkedAt:now, calculationFrom:now-300000 });
  expect(evaluateWindow({ key:range.key, policy:n03Policy, evaluatedAt:now, previous:'CLEAR',samples }).status).toBe('WARNING');
  const [url,init] = http.mock.calls[0]!;
  expect(String(url)).toMatch(/^http:\/\/127\.0\.0\.1:9090\/api\/v1\/query_range\?/);
  expect(new URL(String(url)).searchParams.get('query')).toContain('timestamp(up{');
  expect(init).toMatchObject({ method:'GET', credentials:'omit', redirect:'error' });
  expect(JSON.stringify({evidence,samples})).not.toContain('monitor_host');
});
it('keeps gateway labels away from the destination and rejects indirect, synthetic and foreign operations',async () => {
  http.mockResolvedValue(reply([]));
  for (const key of ['mysql-connectivity','grafana-health','unregistered']) {
    await expect(read(request,{kind:'range',key},signal)).rejects.toThrow();
  }
  await expect(read({...request,policyVersion:'synthetic-no'},probe,signal)).rejects.toThrow();
  await expect(read({...request,deadlineAt:now},probe,signal)).rejects.toThrow();
  await expect(read(request,probe,AbortSignal.abort())).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
  const {evidence} = await read(request,{kind:'range',key:'windows-exporter-memory'},signal);
  expect(evidence.outcome).toBe('EMPTY');
  expect(new URL(String(http.mock.calls[0]![0])).hostname).toBe('127.0.0.1');
});
it.each([
  [[], 'EMPTY'], [[series(true)], 'INCONCLUSIVE'],
  [[series(true),series(false),series(false)], 'INCONCLUSIVE'],
  [[series(true),series(false,'NaN')], 'INVALID'],
  [[series(true,'2001'),series(false)], 'INVALID'],
  [[series(true),series(false,'101')], 'INVALID'],
  [[series(true),{...series(false),metric:{...labels,job:'unknown'}}], 'INVALID'],
] as const)('classifies matrix %# without a fabricated measurement',async (rows,outcome) => {
  http.mockResolvedValue(reply([...rows]));
  const result = await read(request,range,signal);
  expect(result.evidence.outcome).toBe(outcome);
  expect(result.samples).toEqual([]);
});
it.each([
  ['grafana-health','grafana-health',503,'','NEGATIVE'],
  ['grafana-health','grafana-health',200,'{"database":"ok"}','VALID'],
  ['grafana-health','grafana-health',200,'{"database":"failing"}','NEGATIVE'],
  ['prometheus-health','prometheus-ready',200,'Prometheus Server is Ready.','VALID'],
  ['prometheus-health','prometheus-ready',200,'login','INVALID'],
] as const)('distinguishes negative health from transport failure %#',async (sourceId,key,status,data,outcome) => {
  http.mockResolvedValue(new Response(data,{status,headers:{'content-type':'application/json'}}));
  expect((await read({...request,sourceId},{kind:'health',key},signal)).evidence.outcome).toBe(outcome);
});
it('cancels late requests and never manufactures replies for transport errors',async () => {
  http.mockRejectedValueOnce({cause:{code:'ECONNREFUSED'}}).mockRejectedValueOnce(Error('private'));
  const refused = await read(request,probe,signal);
  expect(refused.evidence.outcome).toBe('CONNECTION_FAILED');
  expect(refused.evidence).not.toHaveProperty('responseId');
  await expect(read(request,probe,signal)).rejects.toThrow('No verified source response');
  http.mockImplementation(async () => {
    vi.mocked(Date.now).mockReturnValue(request.deadlineAt);
    return reply([series(true),series(false)]);
  });
  const late = await read(request,range,signal);
  expect(evidenceEligibility(request,late.evidence)).toBe('LATE');
  expect(late.samples).toEqual([]);
});
it('distinguishes the HTTP timer from an external cancellation',async () => {
  const timer = new AbortController();
  vi.spyOn(AbortSignal,'timeout').mockReturnValue(timer.signal);
  http.mockImplementation(async () => { timer.abort(); throw Error(); });
  const timed = await read(request,probe,signal);
  expect(timed.evidence.outcome).toBe('TIMEOUT');
  const stop = new AbortController();
  http.mockImplementation(async () => { stop.abort(); return reply([]); });
  expect((await read(request,range,stop.signal)).evidence.outcome).toBe('CANCELLED');
});
it('bounds invalid responses and accepts only a valid probe',async () => {
  http.mockResolvedValueOnce(new Response('x'.repeat(262145)))
    .mockResolvedValueOnce(Response.json({status:'success',data:{resultType:'vector',result:[]}}));
  expect((await read(request,probe,signal)).evidence.outcome).toBe('INVALID');
  expect((await read(request,probe,signal)).evidence.outcome).toBe('VALID');
});
