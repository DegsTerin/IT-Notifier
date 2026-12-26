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
