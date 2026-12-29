\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
-- A trusted, pre-existing, restricted schema owner must run the migration.
SELECT set_config('it_notifier.migration_schema', :'namespace', true);
DO $guard$
DECLARE
  ns oid;
BEGIN
  SELECT n.oid INTO STRICT ns FROM pg_namespace n JOIN pg_roles r ON r.oid = n.nspowner
    WHERE n.nspname = current_setting('it_notifier.migration_schema')
      AND n.nspname ~ '^[a-z_][a-z0-9_]{0,62}$' AND n.nspname !~ '^pg_'
      AND n.nspname NOT IN ('public','information_schema')
      AND r.rolname = current_user AND NOT r.rolsuper AND NOT r.rolcreaterole AND NOT r.rolbypassrls
      AND r.rolname NOT IN ('it_notifier_api','it_notifier_worker')
      AND NOT pg_has_role('it_notifier_api',r.oid,'MEMBER')
      AND NOT pg_has_role('it_notifier_worker',r.oid,'MEMBER');
  IF EXISTS (SELECT FROM pg_namespace n, aclexplode(n.nspacl) a
             WHERE n.oid = ns AND a.privilege_type = 'CREATE' AND a.grantee <> n.nspowner)
    OR EXISTS (SELECT FROM pg_default_acl d, aclexplode(d.defaclacl) a
               WHERE d.defaclrole = current_user::text::regrole AND d.defaclnamespace IN (0,ns)
                 AND d.defaclobjtype IN ('r','f') AND a.grantee NOT IN (0,d.defaclrole)) THEN
    RAISE EXCEPTION 'Untrusted schema or default privileges';
  END IF;
END;
$guard$;

SET LOCAL search_path = pg_catalog, :"namespace", pg_temp;

-- Look up one committed success per source even after the 20-cycle log
-- has rolled over. Restrict the index to this preview's completed observations.
CREATE INDEX resource_source_success ON :"namespace".incident_observations
  (source_id, evaluation_sequence DESC)
  WHERE scope_id='resource-alerts-v1' AND outcome='COMPLETE';

-- One snapshot, no arbitrary scope argument and no raw provider or device data.
CREATE OR REPLACE FUNCTION :"namespace".resource_feed() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
  SELECT jsonb_build_object('state',s.current_state,'cursor',s.evaluation_cursor,
    'lastSuccess',coalesce((
      SELECT jsonb_object_agg(src.id, last_valid.evaluated_at)
      FROM (VALUES ('prometheus'), ('prometheus-health'), ('grafana-health')) AS src(id)
      CROSS JOIN LATERAL (
        SELECT e.evaluated_at FROM incident_observations o
          JOIN incident_evaluations e USING (scope_id,evaluation_sequence)
        WHERE o.scope_id='resource-alerts-v1' AND o.source_id=src.id AND o.outcome='COMPLETE'
          AND e.status='committed' AND o.evaluation_sequence<=s.evaluation_cursor
        ORDER BY o.evaluation_sequence DESC LIMIT 1
      ) last_valid
    ),'{}'::jsonb),
    'history',coalesce((SELECT jsonb_agg(h.item ORDER BY h.seq DESC,h.ordinal DESC) FROM (
      SELECT jsonb_build_object('change',x.change-'eventId','event',o.event_type,
        'sequence',x.evaluation_sequence,'ordinal',x.change_ordinal,'readings',r.readings) AS item,
        x.evaluation_sequence AS seq,x.change_ordinal AS ordinal
      FROM incident_history x LEFT JOIN notification_outbox o USING(scope_id,evaluation_sequence,event_id)
        LEFT JOIN resource_readings r USING(scope_id,evaluation_sequence)
      WHERE x.scope_id=s.scope_id ORDER BY x.evaluation_sequence DESC,x.change_ordinal DESC LIMIT 100
    ) h),'[]'::jsonb),
    'log',coalesce((SELECT jsonb_agg(l.item ORDER BY l.seq DESC) FROM (
      SELECT e.evaluation_sequence AS seq,jsonb_build_object('at',e.evaluated_at,
        'sequence',e.evaluation_sequence,'results',e.canonical_content::jsonb,'readings',r.readings) AS item
      FROM incident_evaluations e LEFT JOIN resource_readings r USING(scope_id,evaluation_sequence)
      WHERE e.scope_id=s.scope_id AND e.status='committed' ORDER BY e.evaluation_sequence DESC LIMIT 20
    ) l),'[]'::jsonb))
  FROM incident_scopes s WHERE scope_id='resource-alerts-v1' AND state_version>0
    AND inventory_version='4a7d11298daf6c5ca9f777a6eeb38cb17bcbddc570f7c10b1f740f277ddf40aa'
$fn$;
REVOKE ALL ON FUNCTION :"namespace".resource_feed() FROM PUBLIC, it_notifier_api, it_notifier_worker;
COMMIT;
