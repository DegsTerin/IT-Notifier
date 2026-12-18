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
