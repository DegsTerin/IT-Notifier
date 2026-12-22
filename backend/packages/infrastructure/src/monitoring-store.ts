import type { MonitoringStore } from '@it-notifier/application';
import { catalogue, failures, hosts, type Stored, type RecordState } from '@it-notifier/contracts';
import { targetStatuses } from '@it-notifier/domain';

type Row = Record<string, unknown>;
type Execute = (sql: string, values: unknown[]) => Promise<Row[]>;

export function validNamespace(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z_][a-z0-9_]{0,62}$/.test(value)
    && !value.startsWith('pg_') && value !== 'information_schema';
}

const inventory = catalogue.map(d => ({
  environment_id: d.environment, service_id: d.id, host: hosts[d.environment], source_id: d.source,
  source_type: d.source === 'prometheus' ? 'prometheus' : 'http_health',
  target_type: d.type, method: d.method, check_key: d.key,
}));

function complete(rows: Row[]) {
  const keys = new Set(rows.map(r => r.check_key));
  return rows.length === catalogue.length && catalogue.every(d => keys.has(d.key));
}

function iso(value: unknown) {
  if (value === null) return null;
  if (!(value instanceof Date)) throw new Error('Invalid timestamp.');
  return value.toISOString();
}

export function repository(schema: string, execute: Execute) {
  if (!validNamespace(schema)) throw new Error('Missing approved namespace.');
  const ns = '"' + schema + '".';
  const selected = `FROM jsonb_to_recordset($1::jsonb) AS i(environment_id text, service_id text,
      host text, source_id text, source_type text, target_type text, method text, check_key text,
      availability text, status text, observed_at timestamptz, error_code text)
    JOIN ${ns}monitoring_sources src ON src.id=i.source_id AND src.source_type=i.source_type
    JOIN ${ns}services svc ON svc.source_id=src.id AND svc.environment_id=i.environment_id
      AND svc.id=i.service_id AND svc.target_type=i.target_type AND svc.check_method=i.method AND svc.check_key=i.check_key
    JOIN ${ns}environments env ON env.id=svc.environment_id AND env.monitor_host=i.host
    WHERE src.enabled AND env.enabled AND svc.enabled`;
  const args = [JSON.stringify(inventory)];
  const monitoring: MonitoringStore = {
    async inventory() {
      return complete(await execute('SELECT i.check_key ' + selected, args));
    },
    async persist(cycle) {
      const checked = cycle[inventory[0]!.check_key]?.checkedAt;
      const decisions = new Map<string, string>();
      if (!checked || Object.keys(cycle).length !== inventory.length) throw new Error('Incomplete cycle.');
      const batch = inventory.map(item => {
        const o = cycle[item.check_key];
        if (!o || o.checkedAt !== checked || (o.status === 'UNKNOWN') !== (o.observedAt === null) ||
            (o.availability !== 'AVAILABLE' && o.status !== 'UNKNOWN')) throw new Error('Invalid cycle.');
        const decision = o.availability + (o.availability === 'UNAVAILABLE' ? o.errorCode : '');
        const previous = decisions.get(item.source_id);
        if (previous && previous !== decision) throw new Error('Conflicting source state.');
        decisions.set(item.source_id, decision);
        return { ...item, status: o.status, observed_at: o.observedAt, availability: o.availability, error_code: o.errorCode };
      });
      // Gate both writes on the complete locked set. A stale or disabled row blocks the entire batch.
      const rows = await execute(`WITH eligible AS MATERIALIZED (
        SELECT i.* ${selected}
        AND (src.last_attempt_at IS NULL OR src.last_attempt_at < $2::timestamptz)
        AND (svc.last_checked_at IS NULL OR svc.last_checked_at < $2::timestamptz)
        AND (i.observed_at IS NULL OR svc.last_observed_at IS NULL OR svc.last_observed_at < i.observed_at
          OR (svc.last_observed_at = i.observed_at AND svc.last_known_status = i.status))
        ORDER BY src.id, svc.environment_id, svc.id FOR UPDATE OF svc, src
      ), decisions AS (
        SELECT DISTINCT source_id, availability,
          CASE WHEN availability='UNAVAILABLE' THEN error_code ELSE NULL END AS failure
        FROM eligible WHERE (SELECT count(*) FROM eligible) = $3
      ), updated AS (
        UPDATE ${ns}monitoring_sources s SET last_attempt_at=$2, updated_at=$2,
          availability=d.availability, last_success_at=CASE WHEN d.availability='AVAILABLE' THEN $2 ELSE s.last_success_at END,
          error_code=d.failure
        FROM decisions d WHERE s.id=d.source_id RETURNING s.id
      )
      UPDATE ${ns}services t SET last_checked_at=$2, status=e.status,
        last_observed_at=COALESCE(e.observed_at,t.last_observed_at),
        last_known_status=CASE WHEN e.status='UNKNOWN' THEN t.last_known_status ELSE e.status END,
        error_code=e.error_code
      FROM eligible e JOIN updated u ON u.id=e.source_id
      WHERE t.environment_id=e.environment_id AND t.id=e.service_id RETURNING t.check_key`,
      [JSON.stringify(batch), checked, inventory.length]);
      if (!complete(rows)) throw new Error('Monitoring update refused.');
    },
  };

  async function snapshot(): Promise<Stored> {
    const rows = await execute(`SELECT i.check_key, src.availability, src.last_success_at,
      svc.status, svc.last_checked_at, svc.last_observed_at, svc.last_known_status, svc.error_code
      ${selected}`, args);
    if (!complete(rows)) throw new Error('Invalid monitoring inventory.');
    const stored: Stored = {};
    for (const r of rows) {
      if (!targetStatuses.some(s => s === r.status) ||
          !['AVAILABLE', 'UNAVAILABLE', 'UNKNOWN'].some(s => s === r.availability) ||
          !(r.last_known_status === null || targetStatuses.some(s => s !== 'UNKNOWN' && s === r.last_known_status)) ||
          !(r.error_code === null || failures.some(code => code === r.error_code))) {
        throw new Error('Invalid monitoring record.');
      }
      stored[String(r.check_key)] = {
        availability: r.availability as RecordState['availability'], status: r.status as RecordState['status'],
        lastKnownStatus: r.last_known_status as RecordState['lastKnownStatus'],
        errorCode: r.error_code as RecordState['errorCode'], checkedAt: iso(r.last_checked_at),
        observedAt: iso(r.last_observed_at), lastSuccessAt: iso(r.last_success_at),
      };
    }
    return stored;
  }
  return { monitoring, snapshot };
}
