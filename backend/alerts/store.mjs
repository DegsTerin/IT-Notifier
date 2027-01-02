import { validGrant } from '@it-notifier/application';
import { decide, emptyState, eventIcon } from './evaluate.mjs';

async function transaction(pool, run) {
  const client = await pool.connect();
  let failed = false;
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { failed=true; }
    throw error;
  } finally { client.release(failed); }
}

// The approved device authority must bind grants to the same transaction,
// owner, scope and subscription generation. There is no default local owner.
export function alertStore(pool, authority, scope='monitoring-v3') {
  if (!['monitoring-v3','watchdog-v1'].includes(scope) ||
      !['recipients','lookup','expire'].every(key=>typeof authority?.[key]==='function')) {
    throw Error('Private device authority required');
  }
  const db = run => transaction(pool,run);
  async function commit(cycle, policy) {
    return db(async tx=>{
      await tx.query('INSERT INTO notifier_alerts.checkpoint(scope,state) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [scope,emptyState()]);
      const {rows:[{state}]} = await tx.query('SELECT state FROM notifier_alerts.checkpoint WHERE scope=$1 FOR UPDATE',[scope]);
      const decision = decide(state,cycle,policy);
      if (!decision) return [];
      const {changes,events} = decision;
      await tx.query('UPDATE notifier_alerts.checkpoint SET state=$2,committed_at=now() WHERE scope=$1',[scope,decision.state]);
      if (changes.length) await tx.query('INSERT INTO notifier_alerts.history VALUES ($1,$2,$3)',
        [scope,cycle.at,JSON.stringify(changes)]);
      if (!events.length) return [];
      const grants = await authority.recipients(tx,scope);
      for (const event of events) {
        // A delayed retry must not reopen a resolved incident on a device.
        await tx.query(`UPDATE notifier_alerts.delivery d SET state='cancelled',token=NULL
          FROM notifier_alerts.outbox o WHERE d.scope=$1 AND d.scope=o.scope AND d.event_id=o.event_id
          AND d.state='queued' AND d.attempts>0 AND
            (($2::jsonb IS NOT NULL AND o.payload->'incident'->'identity'=$2::jsonb)
              OR ($3::text IS NOT NULL AND o.payload->>'sourceId'=$3))`,
          [scope,event.incident?.identity ?? null,event.sourceId ?? null]);
        await tx.query('INSERT INTO notifier_alerts.outbox VALUES ($1,$2,$3,$4)',
          [scope,event.eventId,event,eventIcon(event)]);
        for (const grant of grants) {
          if (!validGrant(grant,scope) || !grant.events.includes(event.type)) continue;
          await tx.query(`INSERT INTO notifier_alerts.delivery(scope,event_id,owner_id,device_id,generation,event_at)
            VALUES ($1,$2,$3,$4,$5,$6)`,[scope,event.eventId,grant.owner,grant.deviceId,grant.generation,event.evaluatedAt]);
        }
      }
      return events;
    });
  }
  async function claim() {
    return db(async tx=>{
      await tx.query(`UPDATE notifier_alerts.delivery SET state='expired', token=NULL WHERE scope=$1
        AND state IN ('queued','sending') AND available_at<=now() AND expires_at<=now()`,[scope]);
      const result = await tx.query(`WITH picked AS (
        SELECT id FROM notifier_alerts.delivery WHERE scope=$1 AND state IN ('queued','sending')
          AND available_at<=now() AND expires_at>now() ORDER BY available_at,id LIMIT 4 FOR UPDATE SKIP LOCKED
        ) UPDATE notifier_alerts.delivery d SET state='sending', token=gen_random_uuid(), attempts=attempts+1,
          available_at=now()+interval '45 seconds' FROM picked WHERE d.id=picked.id
          RETURNING d.id,d.token,d.attempts AS attempt`,[scope]);
      return result.rows;
    });
  }

  // Resolve the sealed subscription and permission together immediately before sending.
  async function resolve({id,token}) {
    return db(async tx=>{
      const {rows:[row]} = await tx.query(`SELECT owner_id AS owner,device_id AS "deviceId",
        generation::int, payload->>'type' AS type, icon, floor(extract(epoch FROM expires_at-now()))::int AS ttl
        FROM notifier_alerts.delivery JOIN notifier_alerts.outbox USING(scope,event_id)
        WHERE scope=$1 AND id=$2 AND token=$3 AND state='sending' AND available_at>now() FOR UPDATE OF delivery`,
        [scope,id,token]);
      if (!row || row.ttl<1) return null;
      const current = await authority.lookup(tx,scope,row);
      if (!current || !validGrant(current.grant,scope)) return null;
      const {grant,subscription} = current;
      if (grant.owner!==row.owner || grant.deviceId!==row.deviceId || grant.generation!==row.generation ||
          !grant.events.includes(row.type)) return null;
      return {permission:{...row,grant},delivery:{type:row.type,ttl:row.ttl,subscription}};
    });
  }
  const permissions = new WeakMap();
  const queue = {
    scope,claim,
    async open(claim) {
      const current = await resolve(claim);
      if (!current) return null;
      permissions.set(claim,current.permission);
      return current.delivery;
    },
    async permission(claim) {
      const permission = permissions.get(claim);
      permissions.delete(claim);
      return permission ?? null;
    },
    async finish({id,token},result) {
      const retry = ['retry','uncertain'].includes(result.outcome) && result.delay > 0;
      const state = retry ? 'queued' : result.outcome==='retry' ? 'failed' : result.outcome;
      return db(async tx=>{
        const {rows:[row]} = await tx.query(`UPDATE notifier_alerts.delivery SET state=$4, token=NULL,
          accepted_at=CASE WHEN $4='accepted' THEN now() ELSE NULL END,
          available_at=now()+make_interval(secs=>$5) WHERE scope=$1 AND id=$2 AND token=$3 AND state='sending'
          RETURNING owner_id AS owner,device_id AS "deviceId",generation::int`,
          [scope,id,token,state,retry ? result.delay : 0]);
        if (!row) return false;
        if (state==='expired') await authority.expire(tx,scope,row);
        return true;
      });
    },
  };
  return {commit,queue};
}

// Call within the authority's existing session/grant transaction. A UUID alone
// never authorises reads, receipt updates or cancellation.
export async function deliveryFor(tx,grant,id,stage) {
  if (!validGrant(grant,grant.scope)) return null;
  const args = [grant.scope,grant.owner,grant.deviceId,grant.generation,id];
  const bound = 'scope=$1 AND owner_id=$2 AND device_id=$3 AND generation=$4 AND id=$5';
  if (stage) {
    const fields = {received:'received_at',requested:'requested_at',clicked:'clicked_at'};
    if (!Object.hasOwn(fields,stage)) throw Error('Invalid receipt stage');
    const field = fields[stage];
    return (await tx.query(`UPDATE notifier_alerts.delivery SET ${field}=coalesce(${field},now())
      WHERE ${bound} AND attempts>0 AND state<>'cancelled' RETURNING id`,args)).rows[0] ?? null;
  }
  return (await tx.query(`SELECT state,payload,accepted_at,received_at,requested_at,clicked_at
    FROM notifier_alerts.delivery JOIN notifier_alerts.outbox USING(scope,event_id) WHERE ${bound}`,args)).rows[0] ?? null;
}

export async function cancelPending(tx,grant) {
  await tx.query(`UPDATE notifier_alerts.delivery SET state='cancelled',token=NULL
    WHERE scope=$1 AND owner_id=$2 AND device_id=$3 AND generation=$4 AND state IN ('queued','sending')`,
    [grant.scope,grant.owner,grant.deviceId,grant.generation]);
}

// Bind to the short, session-checked transaction supplied by the private API.
// Re-resolve the session and device grant on every callback, including clicks.
export function receiptAccess(authorisedTransaction) {
  return {
    receipt:(id,stage)=>authorisedTransaction(async (tx,grant)=>!!await deliveryFor(tx,grant,id,stage)),
    deliveryStage:id=>authorisedTransaction(async (tx,grant)=>{
      const row = await deliveryFor(tx,grant,id);
      return row?.clicked_at ? 'clicked' : row?.requested_at ? 'requested' : row?.received_at ? 'received' : null;
    }),
  };
}
