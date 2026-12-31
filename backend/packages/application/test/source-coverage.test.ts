import { expect, it } from 'vitest';
import { n03Inventory, sourceCoverage, type CollectionEvidence } from '../src/index.js';
import { now, request, operation } from './n03-fixtures.js';

const probe = operation('probe');
const direct = n03Inventory.catalogue.filter(d => d.source === 'prometheus' && d.coverage === 'DIRECT');
const ranges = (outcome: CollectionEvidence['outcome']) => direct.map(check => operation(check.key, outcome));
const coverage = (ops: CollectionEvidence[], at = now + 4000) => sourceCoverage(request, [probe, ...ops], at);

it('A44 covers every direct check without promoting indirect checks', () => {
  const result = coverage(ranges('VALID'));
  expect(result).toMatchObject({ coverage: 'COMPLETE', outcome: 'COMPLETE', availability: 'AVAILABLE' });
  expect(result.checks).toHaveLength(21);
  expect(result.checks.filter(c => c.evidence === 'INDIRECT')).toHaveLength(3);
  expect(coverage(ranges('VALID').reverse())).toEqual(result);
});
it('A45 partial failures do not invalidate unrelated evidence', () => {
  const ops = ranges('VALID');
  ops[0] = operation(direct[0]!.key, 'TIMEOUT');
  const result = coverage(ops);
  expect(result).toMatchObject({ coverage: 'PARTIAL', availability: 'AVAILABLE', outcome: 'COMPLETE' });
  expect(result.checks[0]!.evidence).toBe('UNKNOWN');
  expect(result.checks[1]!.evidence).toBe('USABLE');
  expect(coverage(ops.slice(1)).availability).toBe('INCOMPLETE');
  expect(coverage(ops.slice(1), request.deadlineAt)).toEqual(result);
});
it('A46 an empty valid matrix proves reachability only', () => {
  const result = coverage(ranges('EMPTY'));
  expect(result).toMatchObject({ availability: 'AVAILABLE', coverage: 'INSUFFICIENT', outcome: 'COMPLETE' });
  expect(result.checks.some(c => c.evidence === 'USABLE')).toBe(false);
});
it('A47 a probe alone cannot confirm recovery', () => {
  expect(coverage([]).outcome).toBe('INCOMPLETE');
  expect(coverage([], request.deadlineAt).outcome).toBe('MISSING');
  expect(coverage(ranges('INVALID'))).toMatchObject({ outcome: 'INVALID', availability: 'UNKNOWN' });
});
it.each([['A48', 'CONNECTION_FAILED'], ['A49', 'TIMEOUT']] as const)('%s uniform proven %s', (_, failure) => {
  expect(coverage(ranges(failure))).toMatchObject({ outcome: failure, availability: 'UNAVAILABLE' });
  expect(sourceCoverage(request, [operation('probe', failure)], now + 4000).availability).toBe('UNAVAILABLE');
});
it('A50 mixed transport failures cannot prove a uniform terminal cause', () => {
  const ops = ranges('CONNECTION_FAILED');
  ops[0] = operation(direct[0]!.key, 'TIMEOUT');
  expect(coverage(ops)).toMatchObject({ outcome: 'INVALID', availability: 'UNKNOWN' });
});
it('A51 cancellation does not imply an outage', () => {
  expect(coverage(ranges('CANCELLED')).availability).toBe('INCOMPLETE');
  expect(coverage(ranges('CANCELLED'), request.deadlineAt)).toMatchObject({ availability: 'UNKNOWN', outcome: 'MISSING' });
});
it.each(['grafana-health', 'prometheus-health'] as const)('A53 explicit negative response from %s proves API failure', sourceId => {
  const ctx = { ...request, sourceId };
  const key = sourceId === 'grafana-health' ? sourceId : 'prometheus-ready';
  const health = (outcome: CollectionEvidence['outcome']) => sourceCoverage(ctx, [operation(key, outcome, ctx)], now + 4000);
  expect(health('NEGATIVE')).toMatchObject({ availability: 'AVAILABLE', checks: [{ key, evidence: 'HEALTH_FAILED' }] });
  expect(health('VALID').checks[0]!.evidence).toBe('USABLE');
  expect(health('TIMEOUT').availability).toBe('UNAVAILABLE');
  expect(health('INVALID').availability).toBe('UNKNOWN');
});
it('rejects duplicated identities, inconsistent probes and future results', () => {
  const ops = ranges('VALID');
  expect(() => coverage([...ops, ops[0]!])).toThrow();
  expect(() => coverage([{ ...ops[0]!, operationId: probe.operationId }])).toThrow();
  expect(() => sourceCoverage(request, ops, now + 4000)).toThrow();
  expect(() => coverage(ops, now)).toThrow();
});
it('rejects invalid context even when no operation was started', () => {
  expect(() => sourceCoverage({ ...request, deadlineAt: now }, [], now)).toThrow();
  expect(() => sourceCoverage({ ...request, inventoryVersion: 'other' }, [], now)).toThrow();
  expect(sourceCoverage(request, [], now).outcome).toBe('INCOMPLETE');
  expect(sourceCoverage(request, [], request.deadlineAt).outcome).toBe('MISSING');
});
