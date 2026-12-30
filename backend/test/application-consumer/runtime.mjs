import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';

const expectedEntry = new URL('../../packages/application/dist/index.js', import.meta.url);
const resolvedEntry = new URL(import.meta.resolve('@it-notifier/application'));
assert.equal(realpathSync(resolvedEntry), realpathSync(expectedEntry));

const { checkReadiness } = await import('@it-notifier/application');
assert.equal(typeof checkReadiness, 'function');
assert.equal(await checkReadiness(async () => true), 'ready');
assert.equal(await checkReadiness(async () => false), 'not-ready');
assert.equal(await checkReadiness(() => Promise.reject(new Error('internal detail'))), 'probe-error');
assert.equal(await checkReadiness(async () => 'false'), 'probe-error');

const { evaluateIncidents } = await import('@it-notifier/application');
const { initialIncidentState } = await import('@it-notifier/domain');
const feed = { sourceId: 'feed', kind: 'alerts', availability: 'AVAILABLE', evidence: [] };
const batch = (...observations) => ({ expectedSources: [{ sourceId: 'feed', kind: 'alerts' }], observations });
const first = evaluateIncidents(initialIncidentState(), batch(feed), 1);
assert.equal(first.disposition, 'accepted');
assert.deepEqual(first.events, []);
const partial = evaluateIncidents(first.nextState, batch(), 2);
assert.equal(partial.disposition, 'incomplete');
assert.deepEqual(partial.pendingSources, ['feed']);
assert.strictEqual(partial.nextState, first.nextState);
assert.deepEqual(partial.events, []);
assert.deepEqual(partial.changes, []);
const unavailable = batch({ sourceId: 'feed', kind: 'alerts', availability: 'UNAVAILABLE' });
const failure = evaluateIncidents(partial.nextState, unavailable, 2);
assert.deepEqual(failure, evaluateIncidents(first.nextState, unavailable, 2));
assert.equal(failure.disposition, 'accepted');
assert.equal(failure.events[0].type, 'source.unavailable');
const restored = JSON.parse(JSON.stringify(failure.nextState));
for (const at of [1, 2]) {
  const replay = evaluateIncidents(restored, batch(feed), at);
  assert.equal(replay.disposition, at === 2 ? 'same-time' : 'regressive');
  assert.deepEqual(replay.changes, []);
  assert.strictEqual(replay.nextState, restored);
  assert.deepEqual(replay.events, []);
}
assert.equal(evaluateIncidents(restored, batch(feed), 3).events[0].type, 'source.recovered');

const {
  canonicalN03Inventory, n03Inventory, n03Policy, n03Check, n03Scope, n03InventoryVersion, evaluateWindow,
  validateEvaluationPolicy, operatingState, transitionEligibility, evidenceEligibility, sourceCoverage,
} = await import('@it-notifier/application');
assert.equal(n03Inventory.catalogue.length, 23);
assert.deepEqual(JSON.parse(canonicalN03Inventory), n03Inventory);
assert.equal(n03Check('pg-connectivity').id, 'postgresql');
const candidate = validateEvaluationPolicy(JSON.parse(JSON.stringify(n03Policy)));
assert.equal(candidate.ok, true);
assert.equal(candidate.canonical, JSON.stringify(n03Policy));
assert.equal(transitionEligibility(operatingState('mysql-exporter', 1), true), 'SUSPENDED');
const input = { key: 'pg-connectivity', samples: [], evaluatedAt: 1, previous: null, policy: candidate.policy };
assert.deepEqual(evaluateWindow(input), { status: 'UNKNOWN', resumeAt: null, eligibility: 'INITIAL_BASELINE' });
assert.deepEqual(evaluateWindow(JSON.parse(JSON.stringify(input))), evaluateWindow(input));
const request = {
  scopeId: n03Scope, inventoryVersion: n03InventoryVersion, policyVersion: candidate.policy.version,
  requestId: 'request', sourceId: 'grafana-health', evaluationId: 'cycle', evaluationSequence: 1,
  attemptId: 'attempt', ownerId: 'owner', authorizationGeneration: 1, leaseGeneration: 1, evaluatedAt: 1, deadlineAt: 5,
};
const operation = { ...request, key: 'grafana-health', kind: 'health', operationId: 'op',
  requestedAt: 1, receivedAt: 2, outcome: 'NEGATIVE', responseId: 'response' };
assert.equal(evidenceEligibility(request, operation), 'ELIGIBLE');
const coverage = sourceCoverage(request, [operation], 2);
assert.equal(coverage.availability, 'AVAILABLE');
assert.equal(coverage.checks[0].evidence, 'HEALTH_FAILED');
