import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';

const path = '@it-notifier/infrastructure/runtime';
assert.equal(realpathSync(new URL(import.meta.resolve(path))),
  realpathSync(new URL('../../packages/infrastructure/dist/runtime.js', import.meta.url)));
const { createDatabase, createDatabaseFor, loadRuntimeLimits, runProcess, runtimeReporter } = await import(path);
assert.equal(typeof runProcess, 'function');

const env = {
  DB_POOL_MAX: '2', DB_CONNECT_TIMEOUT_MS: '50', DB_STATEMENT_TIMEOUT_MS: '100',
  DB_QUERY_TIMEOUT_MS: '150', DB_IDLE_TIMEOUT_MS: '200', SHUTDOWN_TIMEOUT_MS: '300',
};
const limits = loadRuntimeLimits(env);
assert.ok(Object.isFrozen(limits));
assert.equal(limits.poolMax, 2);
assert.throws(() => loadRuntimeLimits({ ...env, DB_POOL_MAX: '0' }), /DB_POOL_MAX/);
const lines = [];
const report = runtimeReporter('api', (line) => lines.push(JSON.parse(line)));
report('api.started');
assert.equal(lines[0].event, 'api.started');
assert.equal(lines[0].component, 'api');
const url = 'postgres://tester:synthetic@db.invalid:5555/example?sslmode=verify-full';
await assert.rejects(createDatabase(url, { PGUSER: 'other' }, limits, report), /environment overrides/);
await assert.rejects(createDatabase(url.replace('example', 'it_notifier'), {}, limits, report), /invalid/);
const api = createDatabaseFor('api');
const worker = createDatabaseFor('worker');
assert.throws(() => createDatabaseFor('other'), /purpose/);
const persistent = { ...env, RUNTIME_PROFILE: 'persistent-local' };
const target = 'postgres://it_notifier_api:synthetic@127.0.0.1:5432/it_notifier?sslmode=verify-full';
await assert.rejects(createDatabase(target, persistent, limits, report, 'api'), /invalid/);
await assert.rejects(worker(target, persistent, limits, report), /invalid/);
await assert.rejects(api(target, env, limits, report), /invalid/);
const isolated = { ...env, RUNTIME_PROFILE: 'isolated-test' };
await assert.rejects(api(target, isolated, limits, report), /invalid/);
const disposable = 'postgres://tester:synthetic@127.0.0.1:5555/it_notifier_test_consumer?sslmode=disable';
const db = await createDatabase(disposable, isolated, limits, report);
const apiDb = await api(disposable, isolated, limits, report);
const workerDb = await worker(disposable, isolated, limits, report);
assert.notEqual(apiDb, workerDb);
await Promise.all([apiDb.close(), workerDb.close()]);
await db.close();
assert.equal(await db.probe(), false);
assert.equal(lines.length, 1);
