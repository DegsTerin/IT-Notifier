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


-- Candidate for the isolated development composition. No grants, roles or credentials.
CREATE TABLE :"namespace".push_subscriptions (
  scope_id text NOT NULL REFERENCES incident_scopes(scope_id),
  device_id uuid NOT NULL,
  owner_id text NOT NULL CHECK (owner_id = 'local'),
  label text NOT NULL CHECK (label IN ('Windows · Edge','Windows · Chrome','iPhone · Home Screen','Web browser')),
  endpoint_hash text CHECK (endpoint_hash ~ '^[0-9a-f]{64}$'),
  material_hash text CHECK (material_hash ~ '^[0-9a-f]{64}$'),
  sealed text CHECK (length(sealed) BETWEEN 40 AND 6000),
  generation bigint NOT NULL DEFAULT 1 CHECK (generation > 0),
  after_sequence bigint NOT NULL CHECK (after_sequence >= 0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','disabled','expired','removed')),
  PRIMARY KEY (scope_id,device_id),
  UNIQUE (endpoint_hash),
  CHECK ((state IN ('active','disabled')) = (sealed IS NOT NULL)),
  CHECK ((sealed IS NULL) = (endpoint_hash IS NULL) AND (sealed IS NULL) = (material_hash IS NULL))
);

CREATE TABLE :"namespace".push_deliveries (
  delivery_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_id text NOT NULL,
  device_id uuid NOT NULL,
  generation bigint NOT NULL,
  event_id text,
  test_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes',
  due_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','accepted','failed','cancelled')),
  claim_id uuid,
  lease_until timestamptz,
  FOREIGN KEY (scope_id,device_id) REFERENCES push_subscriptions,
  FOREIGN KEY (scope_id,event_id) REFERENCES notification_outbox,
  UNIQUE (scope_id,event_id,device_id),
  UNIQUE (scope_id,test_id),
  CHECK ((event_id IS NULL) <> (test_id IS NULL)),
  CHECK ((state='sending') = (claim_id IS NOT NULL) AND (claim_id IS NULL) = (lease_until IS NULL))
);
CREATE INDEX push_due ON push_deliveries(scope_id,due_at) WHERE state IN ('queued','sending');
CREATE INDEX push_recent ON push_deliveries(scope_id,device_id,created_at) WHERE test_id IS NOT NULL;
CREATE INDEX push_outbox_time ON notification_outbox(scope_id,created_at);

CREATE TABLE :"namespace".push_delivery_attempts (
  claim_id uuid PRIMARY KEY,
  delivery_id uuid NOT NULL REFERENCES push_deliveries,
  attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 5),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  outcome text CHECK (outcome IN ('accepted','retry','failed','expired','configuration','uncertain','cancelled')),
  http_status integer CHECK (http_status BETWEEN 100 AND 599),
  UNIQUE(delivery_id,attempt),
  CHECK ((finished_at IS NULL) = (outcome IS NULL))
);

REVOKE ALL ON push_subscriptions,push_deliveries,push_delivery_attempts
  FROM PUBLIC, it_notifier_api, it_notifier_worker;

CREATE FUNCTION :"namespace".push_require(p_role text) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
BEGIN
  IF session_user IS DISTINCT FROM p_role OR session_user=current_user
    OR current_setting('transaction_isolation') <> 'read committed'
    THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
END;
$fn$;

CREATE FUNCTION :"namespace".push_device(p_scope text,p_owner text,p_device uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
BEGIN
  PERFORM push_require('n02_test_push_api');
  RETURN (SELECT jsonb_build_object('id',device_id,'label',label,'state',state)
    FROM push_subscriptions WHERE scope_id=p_scope AND owner_id=p_owner
    AND device_id=p_device AND state<>'removed');
END;
$fn$;

-- Private, read-only summary. Never return an actionable device ID for another installation.
CREATE FUNCTION :"namespace".push_summary(p_scope text,p_owner text,p_device uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
BEGIN
  PERFORM push_require('n02_test_push_api');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'label', label, 'state', state, 'marker', left(device_id::text,6),
    'current', device_id IS NOT DISTINCT FROM p_device)
    ORDER BY (device_id IS NOT DISTINCT FROM p_device) DESC, label, device_id), '[]'::jsonb)
    FROM push_subscriptions
    WHERE scope_id=p_scope AND owner_id=p_owner AND state<>'removed');
END;
$fn$;

CREATE FUNCTION :"namespace".push_register(p_scope text,p_owner text,p_device uuid,p_label text,p_hash text,p_material text,p_sealed text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE cursor_at bigint; s push_subscriptions;
BEGIN
  PERFORM push_require('n02_test_push_api');
  -- Serialise enrolment with consolidation. Do not replay earlier events.
  SELECT evaluation_cursor INTO STRICT cursor_at FROM incident_scopes WHERE scope_id=p_scope FOR UPDATE;
  SELECT * INTO s FROM push_subscriptions WHERE scope_id=p_scope AND device_id=p_device FOR UPDATE;
  IF NOT FOUND THEN
    SELECT * INTO s FROM push_subscriptions WHERE endpoint_hash=p_hash FOR UPDATE;
  END IF;
  IF s.device_id IS NOT NULL AND (s.scope_id<>p_scope OR s.owner_id<>p_owner)
    THEN RAISE EXCEPTION 'Subscription conflict' USING ERRCODE='23505'; END IF;
  IF (s.device_id IS NULL OR s.state='removed') AND (SELECT count(*) FROM push_subscriptions
    WHERE scope_id=p_scope AND owner_id=p_owner AND state<>'removed') >= 20 THEN
    RAISE EXCEPTION 'Device limit' USING ERRCODE='P0101';
  END IF;
  IF s.device_id IS NULL THEN
    INSERT INTO push_subscriptions(scope_id,owner_id,device_id,label,endpoint_hash,material_hash,sealed,after_sequence)
      VALUES(p_scope,p_owner,p_device,p_label,p_hash,p_material,p_sealed,cursor_at);
    RETURN p_device;
  END IF;
  IF s.state='active' AND s.material_hash=p_material THEN RETURN s.device_id; END IF;
  UPDATE push_subscriptions SET state='active',generation=generation+1,label=p_label,endpoint_hash=p_hash,
    material_hash=p_material,sealed=p_sealed,after_sequence=cursor_at WHERE scope_id=p_scope AND device_id=s.device_id;
  RETURN s.device_id;
END;
$fn$;

CREATE FUNCTION :"namespace".push_change(p_scope text,p_owner text,p_device uuid,p_state text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE cursor_at bigint;
BEGIN
  PERFORM push_require('n02_test_push_api');
  SELECT evaluation_cursor INTO STRICT cursor_at FROM incident_scopes WHERE scope_id=p_scope FOR UPDATE;
  IF p_state NOT IN ('active','disabled','removed') THEN RETURN false; END IF;
  UPDATE push_subscriptions SET state=p_state,generation=generation+1,after_sequence=cursor_at,
    sealed=CASE WHEN p_state<>'removed' THEN sealed END,
    endpoint_hash=CASE WHEN p_state<>'removed' THEN endpoint_hash END,
    material_hash=CASE WHEN p_state<>'removed' THEN material_hash END
    WHERE scope_id=p_scope AND owner_id=p_owner AND device_id=p_device AND state<>p_state
      AND (p_state='removed' OR sealed IS NOT NULL);
  RETURN EXISTS (SELECT FROM push_subscriptions WHERE scope_id=p_scope AND device_id=p_device
    AND owner_id=p_owner AND state=p_state);
END;
$fn$;

CREATE FUNCTION :"namespace".push_test(p_scope text,p_owner text,p_device uuid,p_test uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE s push_subscriptions; existing uuid;
BEGIN
  PERFORM push_require('n02_test_push_api');
  PERFORM FROM incident_scopes WHERE scope_id=p_scope FOR UPDATE;
  SELECT * INTO STRICT s FROM push_subscriptions WHERE scope_id=p_scope AND device_id=p_device
    AND owner_id=p_owner AND state='active' FOR UPDATE;
  SELECT delivery_id INTO existing FROM push_deliveries WHERE scope_id=p_scope AND test_id=p_test AND device_id=p_device;
  IF FOUND THEN RETURN existing; END IF;
  IF (SELECT count(*) FROM push_deliveries d JOIN push_subscriptions u USING(scope_id,device_id)
      WHERE scope_id=p_scope AND u.owner_id=p_owner AND test_id IS NOT NULL
        AND created_at>clock_timestamp()-interval '1 minute') >= 3 THEN
    RAISE EXCEPTION 'Test limit' USING ERRCODE='P0101';
  END IF;
  INSERT INTO push_deliveries(scope_id,device_id,generation,test_id)
    VALUES(p_scope,p_device,s.generation,p_test) RETURNING delivery_id INTO existing;
  RETURN existing;
END;
$fn$;

-- Bind each private detail lookup to the matching installation.
CREATE FUNCTION :"namespace".push_detail(p_scope text,p_owner text,p_device uuid,p_delivery uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
BEGIN
  PERFORM push_require('n02_test_push_api');
  RETURN (SELECT jsonb_build_object('type',coalesce(o.event_type,'test'),'state',d.state,
    'source',o.payload->>'sourceId','identity',o.payload#>'{incident,identity}')
    FROM push_deliveries d JOIN push_subscriptions s USING(scope_id,device_id)
    LEFT JOIN notification_outbox o ON o.scope_id=d.scope_id AND o.event_id=d.event_id
    WHERE d.scope_id=p_scope AND d.delivery_id=p_delivery AND d.device_id=p_device
      AND s.owner_id=p_owner AND s.state<>'removed');
END;
$fn$;

CREATE FUNCTION :"namespace".push_claim(p_scope text,p_owner text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE d push_deliveries; result jsonb := '[]'; t timestamptz := clock_timestamp();
BEGIN
  PERFORM push_require('n02_test_push_worker');
  INSERT INTO push_deliveries(scope_id,device_id,generation,event_id,expires_at)
    SELECT s.scope_id,s.device_id,s.generation,o.event_id,o.created_at+interval '15 minutes'
      FROM push_subscriptions s JOIN notification_outbox o USING(scope_id)
      WHERE s.scope_id=p_scope AND s.owner_id=p_owner AND s.state='active'
        AND o.evaluation_sequence>s.after_sequence AND o.created_at>t-interval '15 minutes'
        AND o.event_type IN ('incident.warning','incident.critical','incident.escalated','incident.resolved',
          'source.unavailable','source.recovered')
        AND NOT EXISTS (SELECT FROM push_deliveries x WHERE x.scope_id=p_scope AND x.device_id=s.device_id
          AND x.event_id=o.event_id)
      ORDER BY o.evaluation_sequence,o.event_ordinal,s.device_id LIMIT 100
    ON CONFLICT (scope_id,event_id,device_id) DO NOTHING;

  -- New rows obtain due_at during insertion. Include them in this poll and
  -- start leases after any wait for a concurrent insert to finish.
  t := clock_timestamp();
  FOR d IN SELECT q.* FROM push_deliveries q JOIN push_subscriptions s USING(scope_id,device_id)
    WHERE q.scope_id=p_scope AND s.owner_id=p_owner AND
      ((q.state='queued' AND (q.due_at<=t OR q.expires_at<=t OR s.generation<>q.generation))
        OR (q.state='sending' AND q.lease_until<=t))
    ORDER BY q.due_at,q.delivery_id LIMIT 20 FOR UPDATE OF q SKIP LOCKED
  LOOP
    IF d.claim_id IS NOT NULL THEN
      UPDATE push_delivery_attempts SET outcome='uncertain',finished_at=t WHERE claim_id=d.claim_id;
    END IF;
    IF d.expires_at<=t OR d.attempts>=5 OR NOT EXISTS (SELECT FROM push_subscriptions WHERE
        scope_id=p_scope AND device_id=d.device_id AND state='active' AND generation=d.generation) THEN
      UPDATE push_deliveries SET state=CASE WHEN d.attempts>=5 THEN 'failed' ELSE 'cancelled' END,
        claim_id=NULL,lease_until=NULL WHERE delivery_id=d.delivery_id;
      CONTINUE;
    END IF;
    UPDATE push_deliveries SET state='sending',claim_id=gen_random_uuid(),lease_until=t+interval '90 seconds',
      attempts=attempts+1 WHERE delivery_id=d.delivery_id RETURNING * INTO d;
    INSERT INTO push_delivery_attempts(claim_id,delivery_id,attempt) VALUES(d.claim_id,d.delivery_id,d.attempts);
    result := result || jsonb_build_array(jsonb_build_object('id',d.delivery_id,'token',d.claim_id,'attempt',d.attempts));
  END LOOP;
  RETURN result;
END;
$fn$;

CREATE FUNCTION :"namespace".push_open(p_scope text,p_owner text,p_delivery uuid,p_claim uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
BEGIN
  PERFORM push_require('n02_test_push_worker');
  RETURN (SELECT jsonb_build_object('hash',s.endpoint_hash,'sealed',s.sealed,
    'type',coalesce(o.event_type,'test'),'ttl',floor(extract(epoch FROM d.expires_at-clock_timestamp())))
    FROM push_deliveries d JOIN push_subscriptions s USING(scope_id,device_id,generation)
    LEFT JOIN notification_outbox o ON o.scope_id=d.scope_id AND o.event_id=d.event_id
    WHERE d.scope_id=p_scope AND s.owner_id=p_owner AND s.state='active' AND d.delivery_id=p_delivery
      AND d.state='sending' AND d.claim_id=p_claim AND d.lease_until>clock_timestamp()+interval '11 seconds'
      AND d.expires_at>clock_timestamp()+interval '1 second');
END;
$fn$;

CREATE FUNCTION :"namespace".push_finish(p_scope text,p_owner text,p_delivery uuid,p_claim uuid,p_result text,p_status integer,p_delay integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE d push_deliveries; s push_subscriptions; t timestamptz := clock_timestamp(); next_state text;
BEGIN
  PERFORM push_require('n02_test_push_worker');
  SELECT u.* INTO s FROM push_subscriptions u JOIN push_deliveries q USING(scope_id,device_id)
    WHERE q.scope_id=p_scope AND u.owner_id=p_owner AND q.delivery_id=p_delivery FOR UPDATE OF u;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO d FROM push_deliveries WHERE delivery_id=p_delivery AND claim_id=p_claim
    AND state='sending' AND lease_until>clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR d.lease_until<=clock_timestamp() THEN RETURN false; END IF;
  IF s.generation<>d.generation OR s.state<>'active' THEN p_result:='cancelled'; END IF;
  IF p_result='expired' THEN
    UPDATE push_subscriptions SET state='expired',generation=generation+1,sealed=NULL,endpoint_hash=NULL,material_hash=NULL
      WHERE scope_id=p_scope AND device_id=d.device_id AND generation=d.generation;
  END IF;
  UPDATE push_delivery_attempts SET outcome=p_result,http_status=p_status,finished_at=t WHERE claim_id=p_claim;
  next_state := CASE WHEN p_result='accepted' THEN 'accepted' WHEN p_result='cancelled' THEN 'cancelled'
    WHEN p_result IN ('retry','uncertain') AND d.attempts<5 AND p_delay>0 AND t+p_delay*interval '1 second'<d.expires_at
      THEN 'queued' ELSE 'failed' END;
  UPDATE push_deliveries SET state=next_state,claim_id=NULL,lease_until=NULL,
    due_at=t+coalesce(p_delay,0)*interval '1 second' WHERE delivery_id=p_delivery;
  RETURN true;
END;
$fn$;

REVOKE ALL ON FUNCTION push_require(text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION push_summary(text,text,uuid) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION push_device(text,text,uuid) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION push_register(text,text,uuid,text,text,text,text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION push_change(text,text,uuid,text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION push_test(text,text,uuid,uuid) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION push_detail(text,text,uuid,uuid) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION push_claim(text,text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION push_open(text,text,uuid,uuid) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION push_finish(text,text,uuid,uuid,text,integer,integer) FROM PUBLIC, it_notifier_api, it_notifier_worker;
COMMIT;
