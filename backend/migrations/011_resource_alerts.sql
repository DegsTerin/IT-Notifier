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

-- Retain the original N02 pin. A second immutable inventory adds checks on
-- existing exporters only. No existing scope can change its inventory.
CREATE OR REPLACE FUNCTION :"namespace".incident_inventory(p_version text) RETURNS jsonb LANGUAGE plpgsql
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE i incident_inventories;
BEGIN
  SELECT * INTO STRICT i FROM incident_inventories WHERE inventory_version=p_version;
  IF p_version NOT IN ('00e945014450b7b15f45b518515aaa381883c69863f7eb18561acb6605ba9b4c',
      '4a7d11298daf6c5ca9f777a6eeb38cb17bcbddc570f7c10b1f740f277ddf40aa')
    OR encode(sha256(convert_to(i.canonical,'UTF8')),'hex') <> p_version OR i.inventory <> i.canonical::jsonb THEN
    RAISE EXCEPTION 'Inventory mismatch';
  END IF;
  RETURN i.inventory;
END;
$fn$;
REVOKE ALL ON FUNCTION :"namespace".incident_inventory(text) FROM PUBLIC, it_notifier_api, it_notifier_worker;

-- Numeric diagnostics are supplementary. Only canonical checks drive N01.
CREATE TABLE :"namespace".resource_readings (
  scope_id text NOT NULL CHECK (scope_id='resource-alerts-v1'),
  evaluation_sequence bigint NOT NULL,
  source_id text NOT NULL DEFAULT 'prometheus' CHECK (source_id='prometheus'),
  response_id uuid NOT NULL,
  readings jsonb NOT NULL CHECK (jsonb_typeof(readings)='object'),
  PRIMARY KEY (scope_id,evaluation_sequence),
  FOREIGN KEY (scope_id,evaluation_sequence,source_id) REFERENCES incident_observations,
  FOREIGN KEY (scope_id,response_id) REFERENCES incident_observations(scope_id,response_id)
);
REVOKE ALL ON :"namespace".resource_readings FROM PUBLIC, it_notifier_api, it_notifier_worker;

CREATE FUNCTION :"namespace".resource_observe(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_op uuid,p_id uuid,p_attempt uuid,p_owner uuid,p_lease bigint,p_request_id uuid,p_canonical text,
  p_fingerprint text,p_readings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE answer jsonb; seq bigint;
BEGIN
  IF p_scope <> 'resource-alerts-v1' OR p_canonical::jsonb->>'sourceId' IS DISTINCT FROM 'prometheus'
    OR p_canonical::jsonb->>'outcome' IS DISTINCT FROM 'COMPLETE'
    OR jsonb_typeof(p_readings) IS DISTINCT FROM 'object' OR octet_length(p_readings::text)>4096
    OR EXISTS (SELECT FROM jsonb_each(p_readings) r WHERE jsonb_typeof(r.value)<>'number'
      OR (r.value::text)::numeric NOT BETWEEN 0 AND 1000000000
      OR (r.key<>'trafficLimit' AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_canonical::jsonb->'checks') c
        WHERE c->>'key'=r.key AND c->>'status' IN ('CLEAR','WARNING','PENDING','CRITICAL')))) THEN
    RAISE EXCEPTION 'Invalid resource readings';
  END IF;
  -- The existing observation function takes the epoch and scope locks,
  -- verifies the intent and fences the original collection attempt.
  answer := incident_observe(p_scope,p_gen,p_approval,p_manifest,p_op,p_id,p_attempt,p_owner,
    p_lease,p_request_id,p_canonical,p_fingerprint);
  IF answer->>'inventoryVersion' IS DISTINCT FROM '4a7d11298daf6c5ca9f777a6eeb38cb17bcbddc570f7c10b1f740f277ddf40aa'
    THEN RAISE EXCEPTION 'Wrong resource inventory'; END IF;
  seq := (answer->>'evaluationSequence')::bigint;
  INSERT INTO resource_readings(scope_id,evaluation_sequence,response_id,readings)
    VALUES(p_scope,seq,p_op,p_readings) ON CONFLICT DO NOTHING;
  IF NOT EXISTS (SELECT FROM resource_readings WHERE scope_id=p_scope AND evaluation_sequence=seq
      AND response_id=p_op AND readings=p_readings) THEN RAISE EXCEPTION 'Conflicting readings'; END IF;
  RETURN answer;
END;
$fn$;
REVOKE ALL ON FUNCTION :"namespace".resource_observe(text,bigint,uuid,text,uuid,uuid,uuid,uuid,bigint,uuid,text,text,jsonb)
  FROM PUBLIC, it_notifier_api, it_notifier_worker;

-- One snapshot, no arbitrary scope argument and no raw provider or device data.
CREATE FUNCTION :"namespace".resource_feed() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
  SELECT jsonb_build_object('state',s.current_state,'cursor',s.evaluation_cursor,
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
