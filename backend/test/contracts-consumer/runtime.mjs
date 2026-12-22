import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';

const expectedEntry = new URL('../../packages/contracts/dist/index.js', import.meta.url);
const resolvedEntry = new URL(import.meta.resolve('@it-notifier/contracts'));
assert.equal(realpathSync(resolvedEntry), realpathSync(expectedEntry));

const { healthRoutes } = await import('@it-notifier/contracts');
assert.deepEqual(Object.keys(healthRoutes).sort(), ['live', 'ready']);
assert.equal(healthRoutes.live, '/health/live');
assert.equal(healthRoutes.ready, '/health/ready');
assert.ok(Object.isFrozen(healthRoutes));

assert.throws(() => {
  healthRoutes.live = '/health/changed';
}, TypeError);
assert.equal(healthRoutes.live, '/health/live');
assert.equal(healthRoutes.ready, '/health/ready');
