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

CREATE TABLE :"namespace".notification_outbox (
  scope_id text NOT NULL,
  event_id text NOT NULL CHECK (event_id <> ''),
  evaluation_sequence bigint NOT NULL,
  event_ordinal integer NOT NULL CHECK (event_ordinal > 0),
  event_type text NOT NULL CHECK (event_type IN (
    'incident.warning','incident.critical','incident.escalated','incident.resolved',
    'source.unavailable','source.recovered')),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (scope_id, event_id),
  UNIQUE (scope_id, evaluation_sequence, event_ordinal),
  UNIQUE (scope_id, evaluation_sequence, event_id),
  FOREIGN KEY (scope_id, evaluation_sequence, event_id)
    REFERENCES :"namespace".incident_history(scope_id, evaluation_sequence, event_id),
  CHECK (jsonb_typeof(payload) = 'object' AND jsonb_typeof(payload->'evaluatedAt') = 'number'
    AND payload ? 'evaluatedAt' AND CASE WHEN event_type LIKE 'source.%' THEN
      payload ?& ARRAY['sourceId','unavailableSince'] AND NOT (payload ? 'incident')
    ELSE payload ? 'incident' AND NOT (payload ? 'sourceId') END),
  CHECK ((payload->>'eventId') IS NOT DISTINCT FROM event_id AND (payload->>'type') IS NOT DISTINCT FROM event_type)
);
-- Every non-silent history entry must have its matching event at commit.
ALTER TABLE :"namespace".incident_history ADD CONSTRAINT incident_event_required
  FOREIGN KEY (scope_id, evaluation_sequence, event_id)
  REFERENCES :"namespace".notification_outbox(scope_id, evaluation_sequence, event_id)
  DEFERRABLE INITIALLY DEFERRED;
REVOKE ALL ON :"namespace".notification_outbox FROM PUBLIC, it_notifier_api, it_notifier_worker;
COMMIT;
