import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';

const expectedEntry = new URL('../../packages/infrastructure/dist/index.js', import.meta.url);
const resolvedEntry = new URL(import.meta.resolve('@it-notifier/infrastructure'));
assert.equal(realpathSync(resolvedEntry), realpathSync(expectedEntry));

const { loadApiConfig, loadWorkerConfig } = await import('@it-notifier/infrastructure');
const databaseUrl = 'postgres://db.invalid/example';
const api = loadApiConfig({ DATABASE_URL: databaseUrl, API_PORT: '4321' });
const worker = loadWorkerConfig({ DATABASE_URL: databaseUrl });
assert.deepEqual(api, { host: '127.0.0.1', port: 4321, databaseUrl });
assert.deepEqual(worker, { databaseUrl });
assert.ok(Object.isFrozen(api));
assert.ok(Object.isFrozen(worker));
assert.throws(() => loadApiConfig({ DATABASE_URL: databaseUrl }), { message: 'API_PORT is required.' });
assert.throws(() => loadWorkerConfig({ TEST_DATABASE_URL: databaseUrl }), {
  message: 'DATABASE_URL is required.',
});
assert.throws(() => loadWorkerConfig({ DATABASE_URL: 'invalid' }), { message: 'DATABASE_URL is invalid.' });
