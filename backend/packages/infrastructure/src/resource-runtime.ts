import { readFileSync, realpathSync, statSync } from 'node:fs';
import { presentFeed, resourceScope, trafficLimit } from '@it-notifier/application';
import { connectionOptions, assertCleanEnvironment } from './connection-policy.js';
import { guardedQueries } from './postgres.js';
import { isolatedResourceContext, type IncidentAuthority } from './incident-authority.js';
import { incidentPersistence } from './incident-store.js';
import { resourceCollector } from './resource-collector.js';
import type { RuntimeEnvironment } from './runtime-config.js';

const bounds = { connectMs:2000,statementMs:5000,queryMs:6000,transactionMs:8000,shutdownMs:3000 };
function resourceTarget(env: RuntimeEnvironment, role:'push_api'|'writer') {
  if (env.RUNTIME_PROFILE !== 'isolated-test' || env.RESOURCE_ALERTS !== 'yes') throw new Error('Resource alerts disabled.');
  const options = connectionOptions(env['N02_TEST_'+role.toUpperCase()+'_URL'] ?? '',env);
  const directory = env.N02_TEST_DATA_DIRECTORY ?? '';
  const cluster = env.N02_TEST_SYSTEM_ID ?? '';
  const uid = process.getuid?.();
  if (!uid || uid !== process.geteuid?.() || uid !== Number(env.N02_TEST_UID) ||
      !/^\/[a-zA-Z0-9_./-]+\/n02-test-[a-z0-9-]+$/.test(directory) || realpathSync(directory) !== directory ||
      statSync(directory).uid !== uid || !/^[1-9]\d{0,19}$/.test(cluster) || options.user !== 'n02_test_'+role ||
      options.host !== '127.0.0.1' || options.port === 5432 || options.database !== env.N02_TEST_DATABASE ||
      !/^it_notifier_test_n02_[a-z0-9_]+$/.test(options.database)) throw new Error('Invalid resource target.');
  const [pid,path,,port] = readFileSync(directory+'/postmaster.pid','utf8').split('\n');
  if (!pid || !/^[1-9]\d*$/.test(pid) || pid !== env.N02_TEST_POSTMASTER_PID || path !== directory ||
      options.port !== Number(port) || realpathSync('/proc/'+pid+'/cwd') !== directory ||
      statSync('/proc/'+pid).uid !== uid || realpathSync('/proc/'+pid+'/exe') !== env.N02_TEST_POSTGRES_EXE) {
    throw new Error('Invalid resource cluster.');
  }
  return {options,cluster};
}

async function connect(env: RuntimeEnvironment, role:'push_api'|'writer') {
  const {options,cluster} = resourceTarget(env,role);
  const { Pool } = await import('pg');
  const pool = new Pool({...options,max:3,connectionTimeoutMillis:bounds.connectMs,
    statement_timeout:bounds.statementMs,query_timeout:bounds.queryMs,idle_in_transaction_session_timeout:bounds.transactionMs});
  pool.on('error',() => console.error('resources.pool_error'));
  return {pool,options,cluster};
}

export async function openResourceReader(env:RuntimeEnvironment) {
  const {pool,cluster,options} = await connect(env,'push_api');
  const withClient = guardedQueries(pool);
  return {
    async read() {
      assertCleanEnvironment(env);
      return withClient(async query => {
        const result = await query(`SELECT CASE WHEN current_database()=$1 AND current_user=$2
          AND session_user=current_user AND current_setting('cluster_name')=$3
          AND inet_server_port()=$4 AND host(inet_server_addr())='127.0.0.1'
          THEN n02_test.resource_feed() END AS feed`,[options.database,options.user,cluster,options.port]);
        return presentFeed(result.rows[0]?.feed);
      });
    },
    close:() => pool.end(),
  };
}

export async function openResourceWriter(env:RuntimeEnvironment) {
  const mbps = trafficLimit(env.RESOURCE_TRAFFIC_MBPS);
  const {pool,options,cluster} = await connect(env,'writer');
  const context = isolatedResourceContext(bounds,resourceCollector(env.MONITOR_WINDOWS_GATEWAY,mbps));
  const current = ():IncidentAuthority => {
    assertCleanEnvironment(env);
    return {namespace:'n02_test',scopeId:resourceScope,capability:'incident-write',actor:options.user,
      generation:Number(env.RESOURCE_GENERATION),approvalId:env.RESOURCE_APPROVAL_ID ?? '',
      manifestSha256:env.RESOURCE_MANIFEST ?? '',revision:env.RESOURCE_REVISION ?? '',
      validFrom:Number(env.RESOURCE_FROM),validUntil:Number(env.RESOURCE_UNTIL),
      port:options.port,database:options.database,clusterId:cluster};
  };
  try {
    const writer = incidentPersistence(context.bind(pool,current(),current));
    if (!('reserve' in writer)) throw new Error('Writer required.');
    return {writer,async close() { await writer.shutdown(); await pool.end(); }};
  } catch (error) { await pool.end(); throw error; }
}
