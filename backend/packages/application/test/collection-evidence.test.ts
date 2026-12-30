import { expect, it } from 'vitest';
import { evidenceEligibility } from '../src/index.js';
import { now, operation, request } from './n03-fixtures.js';

const op = operation('wsl-linux-exporter');
it('A56 rejects wrong source, context and check identities', () => {
  expect(evidenceEligibility(request, op)).toBe('ELIGIBLE');
  for (const change of [{ sourceId: 'grafana-health' as const }, { leaseGeneration: 2 }, { authorizationGeneration: 4 },
    { attemptId: 'another' }, { evaluationId: 'other' }, { evaluationSequence: 2 }, { inventoryVersion: 'other' },
    { policyVersion: 'synthetic-other' as const }, { ownerId: 'other' }, { requestId: 'other' }]) {
    expect(evidenceEligibility(request, { ...op, ...change })).toBe('WRONG_CONTEXT');
  }
  for (const key of ['unlisted','grafana-health','mssql-connectivity']) {
    expect(evidenceEligibility(request, operation(key))).toBe('WRONG_CONTEXT');
  }
});
it('A57 rejects operations ending at or after the deadline', () => {
  for (const deadlineAt of [now + 99, now + 100]) {
    expect(evidenceEligibility({ ...request, deadlineAt }, { ...op, deadlineAt })).toBe('LATE');
  }
});
it('distinguishes a proven timeout from cancellation or expiry of the whole budget', () => {
  expect(evidenceEligibility(request, operation('probe', 'CANCELLED'))).toBe('INTERRUPTED');
  expect(evidenceEligibility(request, operation('probe', 'TIMEOUT'))).toBe('ELIGIBLE');
  const short = { ...request, deadlineAt: now + 3000 };
  expect(evidenceEligibility(short, operation('probe', 'TIMEOUT', short))).toBe('LATE');
});
it('rejects incoherent timing and outcomes', () => {
  for (const requestedAt of [now - 1, now + 101, NaN, Infinity, now + 0.1]) {
    expect(evidenceEligibility(request, { ...op, requestedAt })).toBe('INVALID_TIME');
  }
  expect(evidenceEligibility(request, operation('probe', 'EMPTY'))).toBe('WRONG_CONTEXT');
  expect(evidenceEligibility(request, operation('wsl-linux-exporter', 'NEGATIVE'))).toBe('WRONG_CONTEXT');
});
it('rejects a timeout with a fabricated response or a reused response identity', () => {
  const conflict = { ...operation('probe', 'TIMEOUT'), responseId: 'fiction' };
  const reused = { ...op, responseId: op.operationId };
  for (const forged of [conflict, reused]) {
    expect(evidenceEligibility(request, forged as typeof op)).toBe('WRONG_CONTEXT');
  }
});
