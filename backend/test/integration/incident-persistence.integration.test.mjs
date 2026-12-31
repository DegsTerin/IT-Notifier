// Opt-in acceptance only. The approved disposable fixture must already exist.
import assert from 'node:assert/strict';
import { ECDH, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { catalogue, sources } from '@it-notifier/contracts';
import {
  incidentPersistence, isolatedIncidentContext, IncidentCommitUnknown, IncidentResolutionPending, AuthorityInvalidated,
} from '@it-notifier/infrastructure';
import { connectionOptions, assertCleanEnvironment } from '../../packages/infrastructure/dist/connection-policy.js';

const env = process.env;
const optIn = env.RUN_N02_ISOLATED_INTEGRATION === 'yes' && env.RUNTIME_PROFILE === 'isolated-test';
const withPush = env.RUN_N02_PUSH_INTEGRATION === 'yes';
const pushMethods = {
  push_api:['summary','device','register','change','test','detail'],
  push_worker:['claim','open','finish'],
};
const pushRoles = withPush ? Object.keys(pushMethods) : [];
const namespace = 'n02_test';
const caps = { writer:'incident-write', admin:'incident-abandon', inventory:'incident-inventory-admin',
  epoch:'incident-authorization-admin' };
const methods = { writer:['reserve','recover','observe','inspect','prepare','apply','reconcile'],
  admin:['abandon','receipt','reconcile'],inventory:['materialise','reconcile'],epoch:['set_epoch','reconcile'] };
for (const allowed of Object.values(methods)) allowed.push('intend','unresolved');
const request = () => ({ evaluationId:randomUUID(),attemptId:randomUUID(),ownerId:randomUUID(),leaseMs:60000,deadlineMs:30000 });
const recovery = a => ({ evaluationId:a.evaluationId,attemptId:randomUUID(),ownerId:randomUUID(),
  previousGeneration:a.leaseGeneration,leaseMs:60000 });
const administrative = (a,stateVersion) => ({ evaluationId:a.evaluationId,operationId:randomUUID(),
  reasonCode:'OWNER_LOST',approvalReference:'TEST-7',stateVersion });
const result = (sourceId,status = 'CLEAR') => ({
  sourceId,outcome:'COMPLETE',checks:catalogue.filter(d => d.source === sourceId)
    .map(d => ({ key:d.key,status:d.key === 'wsl-linux-exporter' ? status : 'CLEAR' })),
});
function scenario(...statuses) {
  return statuses.flatMap(status => sources.map(id => {
    if (id==='prometheus' && ['TIMEOUT','INVALID'].includes(status)) return {result:{sourceId:id,outcome:status}};
    if (status==='MULTI' && id==='prometheus-health') return {result:{sourceId:id,outcome:'CONNECTION_FAILED'}};
    const data = result(id,status==='MULTI'?'WARNING':status);
    if (status==='MULTI' && id==='prometheus') data.checks.find(c=>c.key==='pg-exporter').status='CRITICAL';
    return {result:data};
  }));
}
const limits = { connectMs:2000,statementMs:8000,queryMs:10000,transactionMs:15000,shutdownMs:2500 };

function preflight() {
  assertCleanEnvironment(env);
  const uid = process.geteuid();
  assert.ok(uid > 0 && uid === Number(env.N02_TEST_UID) && uid === process.getuid());
  const directory = env.N02_TEST_DATA_DIRECTORY;
  assert.match(directory,/^\/[a-zA-Z0-9_./-]+\/n02-test-[a-z0-9-]+$/);
  assert.equal(realpathSync(directory),directory);
  assert.equal(statSync(directory).uid,uid);
  const [pid,path,,port] = readFileSync(directory+'/postmaster.pid','utf8').split('\n');
  assert.match(pid,/^[1-9][0-9]*$/);
  assert.equal(pid,env.N02_TEST_POSTMASTER_PID);
  assert.equal(path,directory);
  assert.equal(realpathSync('/proc/'+pid+'/cwd'),directory);
  assert.equal(statSync('/proc/'+pid).uid,uid);
  assert.match(env.N02_TEST_POSTGRES_EXE,/^\/.+\/postgres$/);
  assert.equal(realpathSync('/proc/'+pid+'/exe'),env.N02_TEST_POSTGRES_EXE);
  assert.match(env.N02_TEST_SYSTEM_ID,/^[1-9][0-9]{0,19}$/);
  const configs = {};
  for (const kind of ['owner',...Object.keys(caps),...pushRoles]) {
    const c = connectionOptions(env['N02_TEST_'+kind.toUpperCase()+'_URL'],env);
    assert.equal(c.host,'127.0.0.1');
    assert.equal(c.port,Number(port));
    assert.notEqual(c.port,5432);
    assert.equal(c.ssl,false);
    assert.equal(c.user,'n02_test_'+kind);
    assert.match(c.database,/^it_notifier_test_n02_[a-z0-9_]+$/);
    assert.equal(c.database,env.N02_TEST_DATABASE);
    configs[kind] = { ...c,connectionTimeoutMillis:2000,statement_timeout:8000,max:4 };
  }
  return configs;
}

async function verify(owner,pools,configs) {
  const info = (await owner.query(`SELECT system_identifier::text AS id,
    current_setting('data_directory') AS directory FROM pg_catalog.pg_control_system()`)).rows[0];
  assert.equal(info.id,env.N02_TEST_SYSTEM_ID);
  assert.equal(info.directory,env.N02_TEST_DATA_DIRECTORY);
  for (const [kind,pool] of Object.entries(pools)) {
    const { user,port,database } = configs[kind];
    const r = await pool.query(`SELECT current_database() AS db,session_user AS actor,current_user AS principal,
      host(inet_server_addr()) AS host,inet_server_port() AS port,current_setting('cluster_name') AS cluster,
      rolsuper,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=session_user`);
    assert.deepEqual(r.rows,[{ db:database,actor:user,principal:user,host:'127.0.0.1',port,
      cluster:info.id,rolsuper:false,rolcreaterole:false,rolbypassrls:false }]);
  }
}

async function privileges(owner,pools) {
  const tables = (await owner.query(`SELECT relname FROM pg_class WHERE relnamespace='n02_test'::regnamespace
    AND relkind='r' AND (relname LIKE 'incident_%' OR relname='notification_outbox')`)).rows;
  const functions = (await owner.query(`SELECT oid,proname,pronargs,prosecdef,pg_get_userbyid(proowner) AS owner,
    proconfig FROM pg_proc WHERE pronamespace='n02_test'::regnamespace AND proname LIKE 'incident_%'`)).rows;
  assert.equal(tables.length,11);
  assert.equal(functions.length,24);
  for (const kind of [...Object.keys(caps),...pushRoles,'api','worker']) {
    const pool = pools[kind];
    const role = pool ? 'n02_test_'+kind : 'it_notifier_'+kind;
    for (const { relname } of tables) {
      assert.match(relname,/^[a-z_]+$/);
      const table = namespace+'.'+relname;
      const rights = await owner.query(`SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege($1,$2,'SELECT,INSERT,UPDATE,REFERENCES') AS allowed`,[role,table]);
      assert.equal(rights.rows[0].allowed,false);
      if (pool) for (const stmt of ['SELECT * FROM '+table+' LIMIT 0','DELETE FROM '+table+' WHERE false',
        'UPDATE '+table+' SET '+(relname==='incident_inventories'?'inventory_version':'scope_id')+'=NULL WHERE false',
        'INSERT INTO '+table+' SELECT * FROM '+table+' WHERE false']) {
        await assert.rejects(pool.query(stmt),{code:'42501'});
      }
    }
    for (const f of functions) {
      assert.match(f.proname,/^incident_[a-z_]+$/);
      assert.equal(f.owner,'n02_test_owner');
      assert.ok(f.proconfig.includes('search_path=pg_catalog, n02_test, pg_temp'));
      const allowed = methods[kind]?.includes(f.proname.slice(9)) ?? false;
      const rights = await owner.query("SELECT has_function_privilege($1,$2::oid,'EXECUTE') AS allowed",[role,f.oid]);
      assert.equal(rights.rows[0].allowed,allowed);
      if (allowed) assert.equal(f.prosecdef,true);
      if (pool && !allowed) await assert.rejects(pool.query('SELECT n02_test.'+f.proname+
        '('+Array(f.pronargs).fill('NULL').join(',')+')'),{code:'42501'});
    }
  }
}

async function pushPrivileges(owner,pools) {
  const functions = (await owner.query(`SELECT oid,proname,pronargs,prosecdef,
    pg_get_userbyid(proowner) AS owner,proconfig FROM pg_proc
    WHERE pronamespace='n02_test'::regnamespace AND proname LIKE 'push_%'`)).rows;
  assert.deepEqual(functions.map(f=>f.proname).sort(),
    ['require',...Object.values(pushMethods).flat()].map(m=>'push_'+m).sort());
  for (const kind of [...Object.keys(caps),...pushRoles,'api','worker']) {
    const pool = pools[kind];
    const role = pool ? 'n02_test_'+kind : 'it_notifier_'+kind;
    for (const table of ['push_subscriptions','push_deliveries','push_delivery_attempts']) {
      const rights = await owner.query(`SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege($1,$2,'SELECT,INSERT,UPDATE,REFERENCES') AS allowed`,[role,namespace+'.'+table]);
      assert.equal(rights.rows[0].allowed,false);
      if (pool) await assert.rejects(pool.query('DELETE FROM n02_test.'+table+' WHERE false'),{code:'42501'});
    }
    for (const f of functions) {
      assert.equal(f.owner,'n02_test_owner');
      assert.ok(f.proconfig.includes('search_path=pg_catalog, n02_test, pg_temp'));
      const allowed = pushMethods[kind]?.includes(f.proname.slice(5)) ?? false;
      const rights = await owner.query("SELECT has_function_privilege($1,$2::oid,'EXECUTE') AS allowed",[role,f.oid]);
      assert.equal(rights.rows[0].allowed,allowed);
      if (allowed) assert.equal(f.prosecdef,true);
      if (pool && !allowed) await assert.rejects(pool.query('SELECT n02_test.'+f.proname+
        '('+Array(f.pronargs).fill('NULL').join(',')+')'),{code:'42501'});
    }
  }
}

// Exercise the actual registry and queue without constructing a sender or a VAPID key pair.
async function pushFixture(t,scope,pool) {
  const { deliveryQueue,openPushApi } = await import('../../packages/infrastructure/dist/push.js');
  const { pushVault } = await import('../../packages/infrastructure/dist/push-transport.js');
  const point = ECDH.convertKey(Buffer.from('036b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296','hex'),
    'prime256v1').toString('base64url');
  const subscription = { endpoint:'https://web.push.apple.com/fixture-'+randomUUID(),
    keys:{auth:Buffer.alloc(16).toString('base64url'),p256dh:point} };
  const key = Buffer.alloc(32,1).toString('base64url');
  const index = Buffer.alloc(32,2).toString('base64url');
  const { registry,close } = await openPushApi({
    RUNTIME_PROFILE:env.RUNTIME_PROFILE,N02_TEST_SYSTEM_ID:env.N02_TEST_SYSTEM_ID,
    PUSH_API_ENABLED:'yes',PUSH_DATABASE_URL:env.N02_TEST_PUSH_API_URL,PUSH_SCOPE_ID:scope,
    PUSH_ENCRYPTION_KEY:key,PUSH_INDEX_KEY:index,PUSH_KEY_VERSION:'fixture',PUSH_VAPID_PUBLIC_KEY:point,
  });
  t.after(close);
  const queries = {
    claim:'SELECT n02_test.push_claim($1,$2) AS result',
    open:'SELECT n02_test.push_open($1,$2,$3,$4) AS result',
    finish:'SELECT n02_test.push_finish($1,$2,$3,$4,$5,$6,$7) AS result',
  };
  const queue = deliveryQueue(async (method,args=[]) =>
    (await pool.query(queries[method],[scope,'local',...args])).rows[0].result,
    pushVault(key,index,'fixture'),scope,'local');
  const id = randomUUID();
  const register = () => registry.register('local',id,'Windows · Edge',subscription);
  assert.equal(await register(),id);
  return { id,subscription,registry,queue,register };
}

// Intercept actual protocol boundaries without faking locks or query results.
function intercept(pool,hook) {
  return { async connect() {
    const c = await pool.connect();
    return { on:c.on.bind(c),off:c.off.bind(c),release:c.release.bind(c),
      query:(sql,args) => hook(c,sql,args,() => c.query(sql,args)) };
  } };
}
async function waitForBlock(owner,blocker,waiter) {
  const end = performance.now()+4000;
  while (performance.now()<end) {
    const r = await owner.query('SELECT $1=ANY(pg_blocking_pids($2)) AS waiting',[blocker,waiter]);
    if (r.rows[0].waiting) return;
    await delay(10);
  }
  assert.fail('No matching server-side lock wait');
}

test('N02 isolated acceptance', { skip:!optIn,timeout:180000 },async t => {
  const configs = preflight();
  const { Pool } = await import('pg');
  const pools = Object.fromEntries(Object.entries(configs).map(([k,c]) => [k,new Pool(c)]));
  const { owner } = pools;
  t.after(async () => { await Promise.all(Object.values(pools).map(p => p.end())); });
  await verify(owner,pools,configs);
  await privileges(owner,pools);
  if (withPush) await pushPrivileges(owner,pools);

  async function fixture(script=[], resources) {
    const scopeId = resources?.scopeId ?? 'test-'+randomUUID();
    const ctx = resources?.context ?? isolatedIncidentContext('isolated-test',limits,script);
    const approvals = Object.fromEntries(Object.entries(caps).map(([kind,capability]) => [kind,{
      namespace,scopeId,capability,actor:configs[kind].user,generation:1,revision:'c'.repeat(40),
      validFrom:Date.now()-1000,validUntil:Date.now()+300000,approvalId:randomUUID(),manifestSha256:'d'.repeat(64),
      database:configs[kind].database,port:configs[kind].port,clusterId:env.N02_TEST_SYSTEM_ID,
    }]));
    const open = (kind,pool=pools[kind],generation=1,composition=ctx) => {
      const a = { ...approvals[kind],generation };
      return incidentPersistence(composition.bind(pool,a,() => a));
    };
    const change = (kind,expected,approved) => ({ ...approvals[kind],target:caps[kind],operationId:randomUUID(),expected,approved });
    const root = approvals.epoch;
    await owner.query(`INSERT INTO n02_test.incident_authorization_epochs
      (scope_id,capability,generation,actor,approved,approval_id,manifest_sha256) VALUES ($1,$2,1,$3,true,$4,$5)`,
      [scopeId,root.capability,root.actor,root.approvalId,root.manifestSha256]);
    const epoch = open('epoch');
    for (const kind of ['writer','admin','inventory']) await epoch.changeEpoch(change(kind,0,true));
    const inventory = open('inventory');
    assert.equal(await inventory.materialise(),await inventory.materialise());
    return { scopeId,approvals,open,change,epoch,store:open('writer'),admin:open('admin') };
  }
  const independent = () => isolatedIncidentContext('isolated-test',limits);
  // Only the synthetic owner may prepare this test's current attempt.
  async function expire(scopeId,a) {
    const c = await owner.connect();
    const ids = [scopeId,a.evaluationId,a.attemptId,a.leaseGeneration];
    try {
      await c.query('BEGIN');
      const updated = await c.query(`UPDATE n02_test.incident_evaluations
        SET lease_until=floor(extract(epoch FROM clock_timestamp())*1000)::bigint-1
        WHERE scope_id=$1 AND evaluation_id=$2 AND attempt_id=$3 AND lease_generation=$4
          AND status='collecting' RETURNING lease_until`,ids);
      assert.equal(updated.rowCount,1);
      assert.equal((await c.query(`UPDATE n02_test.incident_attempts SET lease_until=$3
        WHERE scope_id=$1 AND attempt_id=$2`,[scopeId,a.attemptId,updated.rows[0].lease_until])).rowCount,1);
      await c.query('COMMIT');
      const check = await c.query(`SELECT e.deadline_at FROM n02_test.incident_evaluations e
        JOIN n02_test.incident_attempts a USING(scope_id,evaluation_sequence,attempt_id,lease_generation,lease_until)
        WHERE e.scope_id=$1 AND e.evaluation_id=$2 AND e.attempt_id=$3 AND e.lease_generation=$4
        AND e.lease_until<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint`,ids);
      assert.equal(check.rowCount,1);
      assert.equal(Number(check.rows[0].deadline_at),a.deadlineAt);
    } finally { c.release(true); }
  }
  async function collect(store,a) {
    for (const id of sources) {
      const r = await store.collect(a,id);
      await store.record(r);
      await store.record(r);
    }
    return (await store.prepare(a)).contentFingerprint;
  }

  if (withPush && env.RUN_RESOURCE_PUSH_INTEGRATION === 'yes') {
    const { verifyResourceDelivery } = await import('./resource-delivery.mjs');
    await t.test('012 isolated resource cycle through PostgreSQL, dispatcher and Service Worker', async t =>
      verifyResourceDelivery({t,limits,fixture,pushFixture,pools}));
  }

  if (withPush) await t.test('010 enrolment, test idempotency, retry, expiry and removal',async t => {
    const { scopeId } = await fixture();
    const { id,registry,queue,subscription,register } = await pushFixture(t,scopeId,pools.push_worker);
    assert.equal(await register(),id);
    assert.equal(await registry.register('local',randomUUID(),'Windows · Edge',subscription),id);
    assert.deepEqual(await registry.summary('local',id),[
      { label:'Windows · Edge',state:'active',marker:id.slice(0,6),current:true },
    ]);
    assert.equal(await registry.change('local',id,'disabled'),true);
    await assert.rejects(registry.test('local',id,randomUUID()),{status:404});
    assert.equal(await registry.change('local',id,'active'),true);
    const testId = randomUUID();
    const schedule = () => registry.test('local',id,testId);
    const [first,second] = await Promise.all([schedule(),schedule()]);
    assert.equal(first,second);
    const [claim] = await queue.claim();
    assert.equal(claim.id,first);
    assert.deepEqual(await queue.claim(),[]);
    assert.equal((await queue.open(claim)).type,'test');
    assert.equal(await queue.finish(claim,{outcome:'retry',status:503,delay:60}),true);
    assert.deepEqual(await queue.claim(),[]);
    assert.equal((await owner.query(`UPDATE n02_test.push_deliveries SET due_at=clock_timestamp()
      WHERE scope_id=$1 AND delivery_id=$2 AND state='queued'`,[scopeId,first])).rowCount,1);
    const [retry] = await queue.claim();
    assert.equal(retry.id,first);
    assert.equal(retry.attempt,2);
    assert.notEqual(retry.token,claim.token);
    assert.equal(await queue.finish(claim,{outcome:'accepted',status:201}),false);
    assert.equal(await queue.finish(retry,{outcome:'expired',status:410}),true);
    assert.equal((await registry.device('local',id)).state,'expired');
    assert.equal(await register(),id);
    assert.equal(await registry.test('local',id,testId),first);
    const next = await registry.test('local',id,randomUUID());
    const [lost] = await queue.claim();
    assert.equal(lost.id,next);
    assert.equal((await owner.query(`UPDATE n02_test.push_deliveries SET lease_until=clock_timestamp()
      WHERE scope_id=$1 AND delivery_id=$2 AND claim_id=$3`,[scopeId,next,lost.token])).rowCount,1);
    const [recovered] = await queue.claim();
    assert.equal(recovered.id,next);
    assert.equal(await queue.open(lost),null);
    assert.equal(await registry.change('local',id,'removed'),true);
    assert.equal(await queue.open(recovered),null);
    assert.equal(await queue.finish(recovered,{outcome:'accepted',status:201}),true);
    assert.deepEqual(await registry.summary('local',id),[]);
    assert.equal((await owner.query(`SELECT * FROM n02_test.push_subscriptions WHERE scope_id=$1 AND
      state='removed' AND sealed IS NULL AND endpoint_hash IS NULL AND material_hash IS NULL`,[scopeId])).rowCount,1);
    const outcomes = await owner.query(`SELECT outcome FROM n02_test.push_delivery_attempts
      JOIN n02_test.push_deliveries USING(delivery_id) WHERE scope_id=$1 ORDER BY started_at`,[scopeId]);
    assert.deepEqual(outcomes.rows.map(r=>r.outcome),['retry','expired','uncertain','cancelled']);
    assert.equal((await owner.query('SELECT FROM n02_test.notification_outbox WHERE scope_id=$1',[scopeId])).rowCount,0);
  });

  if (withPush) await t.test('010 new Outbox deliveries are eligible on the first poll',async t => {
    const { store,scopeId } = await fixture(scenario('CLEAR','WARNING'));
    const { id,registry,queue } = await pushFixture(t,scopeId,pools.push_worker);
    for (const version of [0,1]) {
      const { attempt } = await store.reserve(request());
      await store.finalise(attempt,version,await collect(store,attempt));
    }
    const claims = await queue.claim();
    assert.equal(claims.length,1);
    assert.equal((await queue.open(claims[0])).type,'incident.warning');
    assert.equal(await queue.finish(claims[0],{outcome:'accepted',status:201}),true);
    assert.equal(await registry.change('local',id,'removed'),true);
  });

  if (withPush) await t.test('010 concurrent claims consume each real N01 transition once',async t => {
    const states = ['CLEAR','WARNING','CRITICAL','WARNING','CLEAR','CRITICAL','TIMEOUT','CRITICAL'];
    const { store,scopeId } = await fixture(scenario(...states));
    const { id,registry,queue,subscription } = await pushFixture(t,scopeId,pools.push_worker);
    for (const version of states.keys()) {
      const { attempt } = await store.reserve(request());
      await store.finalise(attempt,version,await collect(store,attempt));
    }
    const rows = () => owner.query('SELECT * FROM n02_test.notification_outbox WHERE scope_id=$1 ORDER BY evaluation_sequence,event_ordinal',[scopeId]);
    const before = (await rows()).rows;
    assert.equal(before.length,6);
    const claims = (await Promise.all([queue.claim(),queue.claim()])).flat();
    assert.equal(claims.length,6);
    assert.equal(new Set(claims.map(c=>c.id)).size,6);
    const types = [];
    for (const claim of claims) {
      const message = await queue.open(claim);
      assert.deepEqual(message.subscription,subscription);
      types.push(message.type);
      assert.equal(await queue.finish(claim,{outcome:'accepted',status:201}),true);
      assert.equal(await queue.finish(claim,{outcome:'accepted',status:201}),false);
      assert.equal((await registry.detail('local',id,claim.id)).state,'accepted');
      assert.equal(await registry.detail('local',randomUUID(),claim.id),null);
    }
    assert.deepEqual(types.sort(),before.map(r=>r.event_type).sort());
    assert.deepEqual(await queue.claim(),[]);
    assert.deepEqual((await rows()).rows,before);
    assert.equal(await registry.change('local',id,'removed'),true);
  });

  await t.test('ordering, abandonment, silent changes and all six event types',async () => {
    const { store,admin,scopeId } = await fixture(scenario('WARNING','CLEAR','CRITICAL','WARNING','CLEAR','CRITICAL','TIMEOUT','CRITICAL'));
    const first = request();
    const [a,b] = await Promise.all([store.reserve(first),store.reserve(first)]);
    assert.deepEqual(a,b);
    await assert.rejects(store.reserve({ ...first,deadlineMs:1 }),/Conflicting/);
    const second = (await store.reserve(request())).attempt;
    const third = (await store.reserve(request())).attempt;
    const next = await collect(store,third);
    await assert.rejects(store.finalise(third,0,next));
    const fp = await collect(store,a.attempt);
    await assert.rejects(admin.abandon(administrative(a.attempt,0)));
    const commits = await Promise.all([store.finalise(a.attempt,0,fp),store.finalise(a.attempt,0,fp)]);
    assert.deepEqual(commits[0],commits[1]);
    await assert.rejects(admin.abandon(administrative(a.attempt,1)));
    assert.equal((await store.prepare(second)).status,'incomplete');
    const operation = administrative(second,1);
    const before = await store.inspect(second.evaluationId);
    const audit = await admin.abandon(operation);
    assert.deepEqual(await admin.receipt(operation.operationId),audit);
    assert.deepEqual(await admin.abandon(operation),audit);
    await assert.rejects(admin.abandon({ ...operation,reasonCode:'OTHER' }),/Conflicting/);
    await assert.rejects(admin.abandon(administrative(second,1)));
    const after = await store.inspect(second.evaluationId);
    assert.equal(after.cursor,1);
    assert.equal(after.stateVersion,1);
    assert.deepEqual(after.state,before.state);
    assert.equal(after.evaluation.status,'abandoned');
    const counters = await owner.query('SELECT last_sequence::int AS n FROM n02_test.incident_scopes WHERE scope_id=$1',[scopeId]);
    assert.equal(counters.rows[0].n,3);
    await store.finalise(third,1,next);
    assert.equal((await store.inspect(third.evaluationId)).cursor,3);
    let version=2;
    while (version<8) {
      const { attempt } = await store.reserve(request());
      const frozen = await collect(store,attempt);
      await store.finalise(attempt,version++,frozen);
    }
    const rows = await owner.query(`SELECT o.event_type FROM n02_test.notification_outbox o
      JOIN n02_test.incident_history h USING(scope_id,evaluation_sequence,event_id)
      WHERE scope_id=$1 ORDER BY evaluation_sequence,event_ordinal`,[scopeId]);
    assert.deepEqual(rows.rows.map(r=>r.event_type),['incident.warning','incident.escalated','incident.resolved',
      'incident.critical','source.unavailable','source.recovered']);
    const silent = await owner.query(`SELECT change_kind FROM n02_test.incident_history
      WHERE scope_id=$1 AND event_id IS NULL`,[scopeId]);
    assert.deepEqual(silent.rows,[{change_kind:'downgraded'}]);
    const c = await owner.connect();
    try {
      await c.query('BEGIN');
      await c.query('DELETE FROM n02_test.notification_outbox WHERE scope_id=$1 AND evaluation_sequence=3',[scopeId]);
      await assert.rejects(c.query('COMMIT'),{code:'23503'});
      assert.equal((await c.query('SELECT * FROM n02_test.notification_outbox WHERE scope_id=$1',[scopeId])).rowCount,6);
    } finally { c.release(true); }
  });

  await t.test('SQL independently rejects inconsistent evidence, state, history and events',async () => {
    const { open } = await fixture(scenario('CLEAR','WARNING'));
    let mutation;
    let immediate=false;
    const db = intercept(pools.writer,async (c,sql,args,next) => {
      if (!sql.includes('incident_apply(')) return next();
      if (immediate) await c.query('SET CONSTRAINTS ALL IMMEDIATE');
      if (!mutation) return next();
      const altered = args.slice();
      const data = altered.slice(-3).map(x=>JSON.parse(x));
      mutation(...data);
      altered.splice(-3,3,...data.map(x=>JSON.stringify(x)));
      return c.query(sql,altered);
    });
    const writer = open('writer',db);
    const base = (await writer.reserve(request())).attempt;
    await writer.finalise(base,0,await collect(writer,base));
    const a = (await writer.reserve(request())).attempt;
    const fp = await collect(writer,a);
    for (mutation of [
      state => { state.active=[]; },
      state => { state.sources=[]; },
      (_,h) => { h[0].previousVersion=23; },
      (_,h) => { h[0].version=99; },
      (_,h) => { h.splice(0); },
      (_,h,events) => { events[0].type='incident.critical'; },
      (_,h,events) => { events.splice(0); },
    ]) {
      await assert.rejects(writer.finalise(a,1,fp),/Decision inconsistent/);
      const s = await writer.inspect(a.evaluationId);
      assert.equal(s.evaluation.status,'ready');
      assert.equal(s.stateVersion,1);
    }
    mutation = null;
    immediate=true;
    await assert.rejects(writer.finalise(a,1,fp),{code:'23503'});
    const before = await writer.inspect(a.evaluationId);
    assert.equal(before.stateVersion,1);
    assert.equal(before.cursor,1);
    assert.equal(before.evaluation.status,'ready');
    assert.equal(before.state.active.length,0);
    immediate=false;
    await writer.finalise(a,1,fp);
  });

  await t.test('reuses the exact pinned inventory and rejects stored document or byte drift',async ()=>{
    const { open,scopeId } = await fixture();
    const inventory = open('inventory');
    const version = await inventory.materialise();
    const c = await owner.connect();
    try {
      const row = await c.query(`SELECT i.inventory_version FROM n02_test.incident_scopes s
        JOIN n02_test.incident_inventories i USING(inventory_version)
        WHERE s.scope_id=$1 AND i.canonical::jsonb=i.inventory
          AND encode(sha256(convert_to(i.canonical,'UTF8')),'hex')=i.inventory_version`,[scopeId]);
      assert.deepEqual(row.rows,[{inventory_version:version}]);
      for (const patch of ["canonical=canonical||' '","inventory='{}'::jsonb"]) {
        await c.query('BEGIN');
        try {
          await assert.rejects(c.query('UPDATE n02_test.incident_inventories SET '+patch+
            ' WHERE inventory_version=$1',[version]),{code:'23514'});
        } finally { await c.query('ROLLBACK'); }
      }
      assert.equal(await inventory.materialise(),version);
    } finally { c.release(true); }
  });

  await t.test('round trips exact N01 projections including simultaneous changes and silence',async ()=>{
    const cases = ['CRITICAL','INVALID','CLEAR','MULTI','WARNING','CLEAR'];
    const { open,scopeId } = await fixture(scenario(...cases));
    let projection;
    const store = open('writer',intercept(pools.writer,async (_,sql,args,next)=>{
      if (sql.includes('incident_apply(')) projection = args.slice(-3).map(x=>JSON.parse(x));
      return next();
    }));
    for (const [version,status] of cases.entries()) {
      const {attempt} = await store.reserve(request());
      projection=undefined;
      await store.finalise(attempt,version,await collect(store,attempt));
      const [state,history,events] = projection;
      const keys = [scopeId,attempt.evaluationSequence];
      assert.deepEqual((await store.inspect(attempt.evaluationId)).state,state);
      const h = await owner.query(`SELECT change FROM n02_test.incident_history
        WHERE scope_id=$1 AND evaluation_sequence=$2 ORDER BY change_ordinal`,keys);
      const o = await owner.query(`SELECT payload FROM n02_test.notification_outbox
        WHERE scope_id=$1 AND evaluation_sequence=$2 ORDER BY event_ordinal`,keys);
      assert.deepEqual(h.rows.map(r=>r.change),history);
      assert.deepEqual(o.rows.map(r=>r.payload),events);
      if (status==='MULTI') assert.equal(events.length,3);
      if (status==='CRITICAL' || status==='INVALID') assert.equal(events.length,0);
    }
  });

  await t.test('independent reconciliation fences an outstanding business call before abandonment',async ()=>{
    const { store,scopeId,open } = await fixture();
    const {attempt} = await store.reserve(request());
    await expire(scopeId,attempt);
    const candidate = recovery(attempt);
    const held = Promise.withResolvers(), release = Promise.withResolvers();
    const writer = open('writer',intercept(pools.writer,async (_,sql,args,next)=>{
      if (sql.includes('incident_recover(')) {
        held.resolve();
        await release.promise;
      }
      return next();
    }));
    const remote = open('admin',pools.admin,1,independent());
    const fresh = open('writer',pools.writer,1,independent());
    const action = writer.recover(candidate).then(value=>({value}),error=>({error}));
    try {
      await Promise.race([held.promise,action.then(r=>{throw r.error ?? new Error('Expected barrier');})]);
      await assert.rejects(remote.abandon(administrative(attempt,0)),/Reconciliation/);
      assert.equal(await fresh.reconcile(candidate.attemptId),'absent');
      await remote.abandon(administrative(attempt,0));
    } finally { release.resolve(); }
    assert.ok((await action).error);
    assert.equal(await fresh.reconcile(candidate.attemptId),'absent');
    assert.equal((await store.inspect(attempt.evaluationId)).evaluation.status,'abandoned');
  });

  await t.test('two competing recoveries and late evidence after takeover',async () => {
    const { store,open,scopeId } = await fixture([{result:result('prometheus')},...scenario('CLEAR')]);
    const a = (await store.reserve(request())).attempt;
    const late = await store.collect(a,'prometheus');
    await expire(scopeId,a);
    let recovering = false;
    const held = Promise.withResolvers();
    const release = Promise.withResolvers();
    const started = Promise.withResolvers();
    const first = open('writer',intercept(pools.writer,async (c,sql,args,next) => {
      if (sql.includes('incident_recover(')) recovering = true;
      if (recovering && sql==='COMMIT') {
        held.resolve(c.processID);
        await release.promise;
      }
      return next();
    }));
    const second = open('writer',intercept(pools.writer,async (c,sql,args,next) => {
      if (sql.includes('incident_intend(')) started.resolve(c.processID);
      return next();
    }));
    const candidate = recovery(a);
    const winning = first.recover(candidate);
    let losing;
    try {
      const blocker = await Promise.race([held.promise,winning.then(()=>assert.fail('Missing barrier'))]);
      losing = second.recover(recovery(a)).then(value=>({value}),error=>({error}));
      const waiter = await Promise.race([started.promise,losing.then(()=>assert.fail('Missing contender'))]);
      await waitForBlock(owner,blocker,waiter);
    } finally {
      release.resolve();
      await winning;
    }
    const winner = await winning;
    assert.equal((await losing).error?.code,'P0002');
    await assert.rejects(store.record(late),/P0002|no rows|Stale|lease/i);
    const replay = await store.recover(candidate);
    assert.deepEqual(replay,winner);
    await assert.rejects(store.recover({ ...candidate,leaseMs:2 }),/Conflicting/);
    const next = replay.attempt;
    for (const key of ['deadlineAt','evaluatedAt','evaluationId','evaluationSequence','inventoryVersion']) {
      assert.equal(next[key],a[key]);
    }
    assert.equal(next.leaseGeneration,2);
    await assert.rejects(store.record(late),/Stale/);
    await assert.rejects(store.collect(next,'prometheus',result('prometheus')));
    await store.finalise(next,0,await collect(store,next));
    assert.equal((await store.inspect(a.evaluationId)).state.sources.length,sources.length);
    assert.equal(await store.reconcile(a.attemptId),'superseded');
  });

  await t.test('deadline alone records missing evidence without a source outage',async () => {
    const { store,scopeId } = await fixture([...scenario('CLEAR'),{result:result('prometheus')}]);
    const first = (await store.reserve(request())).attempt;
    await store.finalise(first,0,await collect(store,first));
    const a = (await store.reserve({...request(),deadlineMs:250})).attempt;
    const late = await store.collect(a,'prometheus');
    const end = performance.now()+4000;
    while (true) {
      const r = await owner.query(`SELECT deadline_at<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS expired
        FROM n02_test.incident_evaluations WHERE scope_id=$1 AND evaluation_id=$2`,[scopeId,a.evaluationId]);
      if (r.rows[0].expired) break;
      assert.ok(performance.now()<end);
      await delay(10);
    }
    await assert.rejects(store.record(late),/Late response/);
    await store.finalise(a,1,(await store.prepare(a)).contentFingerprint);
    const s = await store.inspect(a.evaluationId);
    assert.ok(s.results.length===sources.length && s.results.every(r=>r.outcome==='MISSING'));
    assert.ok(s.state.sources.every(r=>r.unavailableSince===null));
    assert.equal((await owner.query('SELECT 1 FROM n02_test.notification_outbox WHERE scope_id=$1',[scopeId])).rowCount,0);
  });

  await t.test('lost confirmation after durable recovery and finalisation',async () => {
    const { store,open,admin,scopeId } = await fixture(scenario('WARNING'));
    const a = (await store.reserve(request())).attempt;
    await expire(scopeId,a);
    const takeover = recovery(a);
    let lose = true, business = false;
    const writer = open('writer',intercept(pools.writer,async (_,sql,args,next) => {
      const ack = await next();
      if (sql.includes('incident_recover(') || sql.includes('incident_apply(')) business = true;
      if (sql==='COMMIT' && business) {
        business=false;
        if (lose) throw new Error('Acknowledgement lost after persistence');
      }
      return ack;
    }));
    await assert.rejects(writer.recover(takeover),IncidentCommitUnknown);
    await assert.rejects(admin.abandon(administrative(a,0)),/Reconciliation/);
    const remote = open('admin',pools.admin,1,independent());
    await assert.rejects(remote.abandon(administrative(a,0)),/Reconciliation/);
    const restarted = open('writer',pools.writer,1,independent());
    assert.deepEqual(await restarted.unresolved(a.evaluationId),[takeover.attemptId]);
    assert.equal(await restarted.reconcile(takeover.attemptId),'confirmed');
    assert.deepEqual(await restarted.unresolved(a.evaluationId),[]);
    assert.equal(await store.reconcile(takeover.attemptId),'confirmed');
    lose = false;
    const next = (await writer.recover(takeover)).attempt;
    assert.equal(next.leaseGeneration,2);
    const fp = await collect(writer,next);
    lose = true;
    let operationId;
    await assert.rejects(writer.finalise(next,0,fp),error => {
      operationId=error.operationId;
      return error instanceof IncidentCommitUnknown;
    });
    assert.equal(await store.reconcile(operationId),'confirmed');
    assert.equal((await store.inspect(a.evaluationId)).stateVersion,1);
    assert.equal((await writer.finalise(next,0,fp)).status,'committed');
  });

  for (const method of ['reserve','observe','recover','prepare','apply','abandon']) {
    for (const revokerFirst of [false,true]) await t.test(method+' / revocation first '+revokerFirst,async () => {
      const { scopeId,open,change } = await fixture(scenario('WARNING'));
      const kind = method==='abandon' ? 'admin' : 'writer';
      const release = Promise.withResolvers();
      const held = Promise.withResolvers();
      const started = Promise.withResolvers();
      let armed = false;
      function barrier(pool,name,first) {
        let business=false;
        return intercept(pool,async (c,sql,args,next)=>{
          if (armed && !first && sql.includes('incident_intend(')) started.resolve(c.processID);
          if (armed && first && sql.includes('incident_'+name+'(')) business=true;
          if (business && sql==='COMMIT') {
            business=false;
            held.resolve(c.processID);
            await release.promise;
          }
          return next();
        });
      }
      const participant = open(kind,barrier(pools[kind],method,!revokerFirst));
      const revoker = open('epoch',barrier(pools.epoch,'set_epoch',revokerFirst),1,independent());
      const writer = kind==='writer' ? participant : open('writer');
      const a = (await writer.reserve(request())).attempt;
      if (method==='recover') await expire(scopeId,a);
      const fp = method==='apply' ? await collect(writer,a) : null;
      const perform = {
        reserve:()=>writer.reserve(request()),
        recover:()=>writer.recover(recovery(a)),
        observe:async ()=>writer.record(await writer.collect(a,'prometheus')),
        prepare:()=>writer.prepare(a),
        apply:()=>writer.finalise(a,0,fp),
        abandon:()=>participant.abandon(administrative(a,0)),
      };
      const revoke = ()=>revoker.changeEpoch(change(kind,1,false));
      const run = fn=>fn().then(value=>({value}),error=>({error}));
      const premature = promise=>promise.then(r=>{throw r.error ?? new Error('Expected blocking');});
      armed=true;
      const first = run(revokerFirst?revoke:perform[method]);
      let second;
      try {
        const holder = await Promise.race([held.promise,premature(first)]);
        second = run(revokerFirst?perform[method]:revoke);
        const waiter = await Promise.race([started.promise,premature(second)]);
        await waitForBlock(owner,holder,waiter);
      } finally {
        release.resolve();
        await Promise.all([first,second]);
      }
      armed=false;
      const [revocation,action] = await Promise.all(revokerFirst?[first,second]:[second,first]);
      assert.equal(revocation.value,2);
      if (revokerFirst) assert.ok(action.error instanceof AuthorityInvalidated);
      else if (action.error) {
        // The business transaction can commit ahead of revocation while the
        // separate technical settlement loses its authority.
        assert.ok(action.error instanceof IncidentResolutionPending && action.error.committed);
      } else assert.ok(action.value);
      assert.equal(await revoker.changeEpoch(change(kind,2,true)),3);
      if (kind==='writer') await assert.rejects(participant.inspect(a.evaluationId),AuthorityInvalidated);
      else await assert.rejects(participant.receipt(randomUUID()),AuthorityInvalidated);
      const replacement = open(kind,pools[kind],3);
      if (action.error instanceof IncidentResolutionPending) {
        const outcome = await replacement.reconcile(action.error.operationId);
        assert.equal(outcome,['recover','reserve'].includes(method)?'superseded':'confirmed');
      }
      if (kind==='writer') {
        const old = (await replacement.inspect(a.evaluationId)).evaluation;
        if (old.status!=='committed') {
          const current = await replacement.recover(recovery(old));
          assert.equal(current.attempt.authorizationGeneration,3);
        }
      }
    });
  }
});
