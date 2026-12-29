import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';

const expectedEntry = new URL('../../packages/domain/dist/index.js', import.meta.url);
const resolvedEntry = new URL(import.meta.resolve('@it-notifier/domain'));
assert.equal(realpathSync(resolvedEntry), realpathSync(expectedEntry));

const { targetStatuses } = await import('@it-notifier/domain');
assert.ok(Array.isArray(targetStatuses));
assert.equal(targetStatuses.length, 4);
assert.deepEqual(new Set(targetStatuses), new Set(['UP', 'DEGRADED', 'DOWN', 'UNKNOWN']));
assert.ok(Object.isFrozen(targetStatuses));

const original = [...targetStatuses];
assert.throws(() => {
  targetStatuses[0] = 'CHANGED';
}, TypeError);
assert.deepEqual(targetStatuses, original);

const { initialIncidentState, incidentKey, transitionSource, transitionIncidents } = await import('@it-notifier/domain');
const empty = initialIncidentState();
assert.deepEqual(empty, { lastEvaluatedAt: null, sources: [], active: [] });
const feed = { sourceId: 'feed', kind: 'alerts', availability: 'AVAILABLE', evidence: [] };
const first = transitionSource(undefined, feed, 1);
assert.deepEqual(transitionIncidents(empty.active, [first], 1), { active: [], events: [], changes: [] });
const identity = { environmentId: 'env', targetId: 'target', conditionType: 'availability' };
assert.equal(incidentKey(identity), incidentKey({ ...identity }));
const signal = transitionSource(first.baseline, { ...feed, evidence: [{ identity, status: 'WARNING' }] }, 2);
const baseline = transitionSource(undefined, {
  ...feed, sourceId: 'new', evidence: [{ identity, status: 'CRITICAL' }],
}, 2);
const opened = transitionIncidents([], [signal, baseline], 2);
assert.equal(opened.events.length, 1);
const [event] = opened.events;
assert.equal(event.type, 'incident.warning');
assert.equal(event.eventSeverity, 'WARNING');
assert.equal(event.triggerSeverity, 'WARNING');
assert.equal(event.incident.consolidatedSeverity, 'CRITICAL');
assert.equal(opened.changes[0].eventId, event.eventId);
assert.equal(opened.changes[0].consolidatedSeverity, 'CRITICAL');
const cleared = transitionSource(baseline.baseline, { ...feed, sourceId: 'new' }, 3);
const kept = transitionSource(signal.baseline, { ...feed, evidence: [{ identity, status: 'WARNING' }] }, 3);
const reduced = transitionIncidents(opened.active, [cleared, kept], 3);
assert.deepEqual(reduced.events, []);
assert.equal(reduced.changes[0].kind, 'downgraded');
assert.equal(reduced.changes[0].eventId, null);
assert.equal(reduced.changes[0].version, 2);
