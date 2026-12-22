// Run after the external H01 verifier, before starting a persistent process.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const purpose = process.argv[2];
const root = process.cwd();
const require = createRequire(root + '/package.json');
const path = root + '/packages/infrastructure/dist/';
let db;
let stage = 'configuration';
try {
  if (!['api', 'worker'].includes(purpose)) throw new Error();
  const { preparePool } = await import(path + 'postgres.js');
  const { loadRuntimeLimits } = await import(path + 'runtime-limits.js');
  const { loadApiConfig, loadWorkerConfig } = await import(path + 'runtime-config.js');
  const env = process.env;
  const config = (purpose === 'api' ? loadApiConfig : loadWorkerConfig)(env);
  stage = 'authorisation';
  const { options, capability, assertAccess } = preparePool(config.databaseUrl, env, loadRuntimeLimits(env), purpose);
  const manifest = readFileSync('/etc/it-notifier/' + purpose + '.manifest.json', 'utf8').trim();
  if (capability?.operation !== (purpose === 'api' ? 'snapshot-read' : 'monitoring-write') ||
      capability.namespace !== 'it_notifier' ||
      capability.manifestSha256 !== createHash('sha256').update(manifest).digest('hex')) throw new Error();
  stage = 'connection';
  const { Client } = require('pg');
  db = new Client(options);
  db.on('error', () => { process.exitCode = 1; });
  await db.connect();
  stage = 'identity';
  const { rows: [proof] } = await db.query(
    "SELECT current_user AS name, system_user AS auth, current_database() AS db, host(inet_server_addr()) AS host, " +
    "inet_server_port() AS port, current_setting('cluster_name') AS cluster, ssl, version, cipher " +
    "FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()");
  if (!proof.ssl || !['TLSv1.2','TLSv1.3'].includes(proof.version) ||
      proof.name !== 'it_notifier_' + purpose || proof.auth !== 'scram-sha-256:' + proof.name ||
      proof.db !== 'it_notifier' || proof.host !== '127.0.0.1' || proof.port !== 5432 ||
      proof.cluster !== '18/main') throw new Error();
  stage = 'inventory';
  const { repository } = await import(path + 'monitoring-store.js');
  const repo = repository(capability.namespace, async (sql, args) => {
    assertAccess();
    return (await db.query(sql, args)).rows;
  });
  if (purpose === 'api') {
    const { present } = await import(root + '/packages/application/dist/monitoring.js');
    const result = present(await repo.snapshot());
    const bytes = Buffer.byteLength(JSON.stringify(result));
    if (result.schemaVersion !== 2 || result.environments.length !== 4 ||
        result.environments.flatMap(e => e.services).length !== 13 || bytes > 16384) throw new Error();
    console.log(JSON.stringify({ schemaVersion: 2, bytes, checkedAt: result.checkedAt }));
  } else if (!await repo.monitoring.inventory()) throw new Error();
  assertAccess();
  console.log(JSON.stringify({ purpose, tls: proof.version, cipher: proof.cipher, scram: true }));
} catch {
  console.error('Runtime preflight failed at ' + stage);
  process.exitCode = 1;
} finally {
  await db?.end().catch(() => { process.exitCode = 1; });
}
