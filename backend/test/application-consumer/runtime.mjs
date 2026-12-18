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
