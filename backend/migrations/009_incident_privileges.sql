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

-- Internal helpers run only under the restricted function owner.
CREATE FUNCTION :"namespace".incident_now() RETURNS bigint LANGUAGE sql VOLATILE
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
  SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint
$fn$;

CREATE FUNCTION :"namespace".incident_lock(p_scope text,p_cap text,p_gen bigint,p_approval uuid,p_manifest text)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'READ COMMITTED required';
  END IF;
  IF session_user IN (current_user,'it_notifier_api','it_notifier_worker') THEN
    RAISE EXCEPTION 'Dedicated principal required' USING ERRCODE='42501';
  END IF;
  IF p_cap IN ('incident-inventory-admin','incident-authorization-admin') THEN
    PERFORM FROM incident_authorization_epochs
    WHERE scope_id=p_scope AND capability=p_cap AND generation=p_gen AND approved
      AND actor=session_user AND approval_id=p_approval AND manifest_sha256=p_manifest FOR UPDATE;
  ELSE
    PERFORM FROM incident_authorization_epochs
    WHERE scope_id=p_scope AND capability=p_cap AND generation=p_gen AND approved
      AND actor=session_user AND approval_id=p_approval AND manifest_sha256=p_manifest FOR SHARE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid authority' USING ERRCODE='42501'; END IF;
  IF p_cap IN ('incident-write','incident-abandon') THEN
    PERFORM FROM incident_scopes WHERE scope_id=p_scope FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inventory required'; END IF;
  END IF;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_inventory(p_version text) RETURNS jsonb LANGUAGE plpgsql
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE i incident_inventories;
BEGIN
  SELECT * INTO STRICT i FROM incident_inventories WHERE inventory_version=p_version;
  IF p_version <> '00e945014450b7b15f45b518515aaa381883c69863f7eb18561acb6605ba9b4c'
    OR encode(sha256(convert_to(i.canonical,'UTF8')),'hex') <> p_version OR i.inventory <> i.canonical::jsonb THEN
    RAISE EXCEPTION 'Inventory mismatch';
  END IF;
  RETURN i.inventory;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_view(e incident_evaluations) RETURNS jsonb LANGUAGE sql
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
  SELECT jsonb_build_object('evaluationId',e.evaluation_id,'evaluationSequence',e.evaluation_sequence,
    'inventoryVersion',e.inventory_version,'evaluatedAt',e.evaluated_at,'deadlineAt',e.deadline_at,
    'leaseUntil',e.lease_until,'leaseGeneration',e.lease_generation,'authorizationGeneration',e.authorization_generation,
    'status',e.status,'stateVersion',e.state_version,'contentFingerprint',e.content_fingerprint)
$fn$;

CREATE FUNCTION :"namespace".incident_fence(p_scope text,p_id uuid,p_gen bigint,p_attempt uuid,p_owner uuid,p_lease bigint)
RETURNS incident_evaluations LANGUAGE plpgsql SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE e incident_evaluations;
BEGIN
  SELECT * INTO STRICT e FROM incident_evaluations WHERE scope_id=p_scope AND evaluation_id=p_id
    AND attempt_id=p_attempt AND owner_id=p_owner AND lease_generation=p_lease
    AND authorization_generation=p_gen FOR UPDATE;
  IF e.lease_until <= incident_now() OR e.status NOT IN ('collecting','incomplete','ready') THEN
    RAISE EXCEPTION 'Stale attempt';
  END IF;
  PERFORM incident_inventory(e.inventory_version);
  RETURN e;
END;
$fn$;

-- Compare the exact UTF-8 representation. Only pinned ASCII keys and enumerated
-- values enter the formatter. No JSONB text serialisation enters the digest.
CREATE FUNCTION :"namespace".incident_terminal(p_inv jsonb,p_text text) RETURNS jsonb LANGUAGE plpgsql
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  r jsonb := p_text::jsonb;
  src text := r->>'sourceId';
  cause text := r->>'outcome';
  expected text;
  items text;
BEGIN
  IF src IS NULL OR src NOT IN ('prometheus','prometheus-health','grafana-health') THEN
    RAISE EXCEPTION 'Unknown source';
  END IF;
  IF cause='COMPLETE' THEN
    SELECT string_agg(format('{"key":"%s","status":"%s"}',d->>'key',c->>'status'),',' ORDER BY pos)
      INTO items FROM jsonb_array_elements(p_inv->'catalogue') WITH ORDINALITY AS defs(d,pos)
      CROSS JOIN jsonb_array_elements(r->'checks') AS checks(c)
      WHERE d->>'source'=src AND d->>'key'=c->>'key'
        AND c->>'status' IN ('CLEAR','WARNING','CRITICAL','UNKNOWN','STALE','INDIRECT','PENDING','SUPPRESSED')
        AND (d->>'coverage'='DIRECT' OR c->>'status'='INDIRECT');
    IF (SELECT count(DISTINCT c->>'key') FROM jsonb_array_elements(r->'checks') c)
        <> (SELECT count(*) FROM jsonb_array_elements(p_inv->'catalogue') d WHERE d->>'source'=src)
      OR jsonb_array_length(r->'checks') <> (SELECT count(DISTINCT c->>'key') FROM jsonb_array_elements(r->'checks') c)
      THEN RAISE EXCEPTION 'Incomplete or duplicate checks'; END IF;
    expected := format('{"sourceId":"%s","outcome":"COMPLETE","checks":[%s]}',src,items);
  ELSIF cause IN ('TIMEOUT','CONNECTION_FAILED','INVALID') THEN
    expected := format('{"sourceId":"%s","outcome":"%s"}',src,cause);
  END IF;
  IF expected IS NULL OR expected IS DISTINCT FROM p_text THEN RAISE EXCEPTION 'Non-canonical observation'; END IF;
  RETURN r;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_content(e incident_evaluations) RETURNS text LANGUAGE sql
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
  SELECT '['||string_agg(o.canonical,',' ORDER BY pos)||']'
    FROM jsonb_array_elements(incident_inventory(e.inventory_version)->'sources') WITH ORDINALITY AS feeds(f,pos)
    JOIN incident_observations o ON o.scope_id=e.scope_id AND o.evaluation_sequence=e.evaluation_sequence
      AND o.source_id=f->>'sourceId' HAVING count(*)=3
$fn$;

-- Relational proof for the pinned checks catalogue only. Each identity belongs
-- to exactly one source. N01 remains responsible for the general policy.
CREATE FUNCTION :"namespace".incident_validate(e incident_evaluations, prior jsonb,
  proposed jsonb, history jsonb, notifications jsonb) RETURNS void LANGUAGE plpgsql
SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  inv jsonb := incident_inventory(e.inventory_version);
  obs jsonb; src text; old_feed jsonb; feed jsonb; conditions jsonb;
  d jsonb; ident jsonb; signal text; known jsonb; item jsonb; old_entry jsonb;
  sev text; previous_sev text; kind text; event_type text; eid text; ev jsonb;
  t bigint := e.evaluated_at;
  since_at bigint; opened bigint; ver bigint; k text;
  feeds jsonb := '[]'; active jsonb := '[]'; changes jsonb := '[]'; events jsonb := '[]';
BEGIN
  IF e.canonical_content IS DISTINCT FROM incident_content(e) OR e.canonical_content IS NULL
    OR (prior->>'lastEvaluatedAt')::bigint >= t THEN RAISE EXCEPTION 'Invalid frozen batch'; END IF;
  FOR obs IN SELECT value FROM jsonb_array_elements(e.canonical_content::jsonb)
      ORDER BY (value->>'sourceId') COLLATE "C" LOOP
    src := obs->>'sourceId';
    SELECT value INTO old_feed FROM jsonb_array_elements(prior->'sources') WHERE value->>'sourceId'=src;
    feed := old_feed;
    event_type := NULL;
    since_at := (old_feed->>'unavailableSince')::bigint;
    IF obs->>'outcome' IN ('TIMEOUT','CONNECTION_FAILED') AND old_feed IS NOT NULL AND since_at IS NULL THEN
      since_at := t;
      feed := old_feed || jsonb_build_object('unavailableSince',t);
      event_type := 'source.unavailable';
    ELSIF obs->>'outcome'='COMPLETE' THEN
      conditions := '[]';
      FOR d IN SELECT value FROM jsonb_array_elements(inv->'catalogue') WHERE value->>'source'=src
          ORDER BY (value->>'environment') COLLATE "C",(value->>'id') COLLATE "C" LOOP
        ident := jsonb_build_object('environmentId',d->>'environment','targetId',d->>'id','conditionType','availability');
        SELECT value->>'status' INTO STRICT signal FROM jsonb_array_elements(obs->'checks') WHERE value->>'key'=d->>'key';
        SELECT value INTO known FROM jsonb_array_elements(old_feed->'conditions') WHERE value->'identity'=ident;
        IF signal IN ('CLEAR','WARNING','CRITICAL') THEN
          known := jsonb_build_object('identity',ident,'sourceSeverity',nullif(signal,'CLEAR'));
        END IF;
        IF known IS NOT NULL THEN conditions := conditions || jsonb_build_array(known); END IF;
      END LOOP;
      feed := jsonb_build_object('sourceId',src,'kind','checks','conditions',conditions,'unavailableSince',NULL);
      IF since_at IS NOT NULL THEN event_type := 'source.recovered'; END IF;
    END IF;
    IF feed IS NOT NULL THEN feeds := feeds || jsonb_build_array(feed); END IF;
    IF event_type IS NOT NULL THEN
      ev := jsonb_build_object('type',event_type,'sourceId',src,'evaluatedAt',t,'unavailableSince',since_at,
        'eventId',format('["%s","%s",%s]',event_type,src,since_at));
      events := events || jsonb_build_array(ev);
      changes := changes || jsonb_build_array(ev || '{"kind":"source"}'::jsonb);
    END IF;
  END LOOP;

  FOR d IN SELECT value FROM jsonb_array_elements(inv->'catalogue')
      ORDER BY (value->>'environment') COLLATE "C",(value->>'id') COLLATE "C" LOOP
    ident := jsonb_build_object('environmentId',d->>'environment','targetId',d->>'id','conditionType','availability');
    SELECT c->>'sourceSeverity' INTO sev FROM jsonb_array_elements(feeds) f,
      jsonb_array_elements(f->'conditions') c WHERE c->'identity'=ident;
    SELECT value INTO old_entry FROM jsonb_array_elements(prior->'active') WHERE value->'identity'=ident;
    previous_sev := old_entry->>'consolidatedSeverity';
    IF sev IS NOT DISTINCT FROM previous_sev THEN
      IF old_entry IS NOT NULL THEN active := active || jsonb_build_array(old_entry); END IF;
      CONTINUE;
    END IF;
    opened := coalesce((old_entry->>'openedAt')::bigint,t);
    ver := coalesce((old_entry->>'version')::bigint,0)+1;
    item := jsonb_build_object('identity',ident,'consolidatedSeverity',coalesce(sev,previous_sev),
      'openedAt',opened,'version',ver);
    IF sev IS NOT NULL THEN active := active || jsonb_build_array(item); END IF;
    kind := CASE WHEN sev IS NULL THEN 'resolved'
      WHEN old_entry IS NOT NULL THEN CASE WHEN sev='CRITICAL' THEN 'escalated' ELSE 'downgraded' END
      WHEN EXISTS (SELECT FROM jsonb_array_elements(prior->'sources') f,
        jsonb_array_elements(f->'conditions') c WHERE c->'identity'=ident) THEN 'opened' ELSE 'baseline' END;
    eid := NULL;
    IF kind IN ('resolved','opened','escalated') THEN
      k := format('["%s","%s","availability"]',d->>'environment',d->>'id');
      eid := format('["incident",%s,%s,%s]',to_json(k),opened,ver);
      event_type := CASE WHEN kind='opened' THEN CASE WHEN sev='WARNING' THEN 'incident.warning' ELSE 'incident.critical' END
        ELSE 'incident.'||kind END;
      ev := jsonb_build_object('eventId',eid,'type',event_type,'incident',item,'evaluatedAt',t);
      IF sev IS NOT NULL THEN ev := ev || jsonb_build_object('triggerSeverity',sev,'eventSeverity',sev); END IF;
      events := events || jsonb_build_array(ev);
    END IF;
    changes := changes || jsonb_build_array(jsonb_build_object('kind',kind,'identity',ident,'openedAt',opened,
      'evaluatedAt',t,'previousVersion',old_entry->'version','version',ver,'previousConsolidatedSeverity',previous_sev,
      'consolidatedSeverity',sev,'eventId',eid));
  END LOOP;
  IF proposed IS DISTINCT FROM jsonb_build_object('lastEvaluatedAt',t,'sources',feeds,'active',active)
    OR history IS DISTINCT FROM changes OR notifications IS DISTINCT FROM events THEN
    RAISE EXCEPTION 'Decision inconsistent with evidence, history or Outbox';
  END IF;
END;
$fn$;

-- Called after incident_lock. Serialise registration, business execution
-- and reconciliation on the same target, including the no-receipt case.
CREATE FUNCTION :"namespace".incident_target(p_scope text,p_cap text,p_request jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  method text := p_request->>0;
  eid uuid;
BEGIN
  IF jsonb_typeof(p_request) IS DISTINCT FROM 'array' OR method IS NULL OR p_request->>1 IS NULL
    OR NOT (CASE p_cap
      WHEN 'incident-write' THEN method IN ('reserve','recover','observe','prepare','apply')
      WHEN 'incident-abandon' THEN method='abandon'
      WHEN 'incident-inventory-admin' THEN method='materialise'
      WHEN 'incident-authorization-admin' THEN method='set_epoch'
        AND p_request->>1 IN ('incident-write','incident-abandon','incident-inventory-admin')
      ELSE false END)
    THEN RAISE EXCEPTION 'Invalid operation target'; END IF;
  IF p_cap IN ('incident-write','incident-abandon') THEN
    eid := (p_request->>1)::uuid;
    PERFORM FROM incident_evaluations WHERE scope_id=p_scope AND evaluation_id=eid FOR UPDATE;
  ELSIF method='set_epoch' THEN
    PERFORM FROM incident_authorization_epochs WHERE scope_id=p_scope AND capability=p_request->>1 FOR UPDATE;
  ELSE
    PERFORM FROM incident_inventories WHERE inventory_version=p_request->>2;
    PERFORM FROM incident_scopes WHERE scope_id=p_scope FOR UPDATE;
  END IF;
  RETURN eid;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_intend(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_cap text,p_op uuid,p_context uuid,p_request jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE i incident_intents; eid uuid;
BEGIN
  PERFORM incident_lock(p_scope,p_cap,p_gen,p_approval,p_manifest);
  eid := incident_target(p_scope,p_cap,p_request);
  SELECT * INTO i FROM incident_intents WHERE scope_id=p_scope AND capability=p_cap AND operation_id=p_op FOR UPDATE;
  IF FOUND THEN
    IF i.actor<>session_user OR i.request<>p_request OR (i.generation<>p_gen AND p_cap<>'incident-abandon')
      THEN RAISE EXCEPTION 'Conflicting operation'; END IF;
    IF i.resolution='confirmed' THEN
      -- An old administrative receipt cannot describe the current epoch.
      IF p_cap='incident-authorization-admin' AND NOT EXISTS (
        SELECT FROM incident_authorization_epochs WHERE scope_id=p_scope AND capability=p_request->>1
          AND generation=(p_request->>2)::bigint+1 AND approved=(p_request->>4)::boolean)
        THEN RAISE EXCEPTION 'Superseded epoch' USING ERRCODE='N0201'; END IF;
      RETURN 'replay';
    END IF;
    RAISE EXCEPTION 'Reconciliation required or operation closed';
  END IF;
  IF EXISTS (SELECT FROM incident_intents WHERE scope_id=p_scope AND resolution='pending' AND
      ((evaluation_id=eid AND (p_cap='incident-abandon' OR capability='incident-abandon'))
        OR (p_cap='incident-authorization-admin' AND capability=p_cap AND request->>1=p_request->>1)))
    THEN RAISE EXCEPTION 'Reconciliation required'; END IF;
  INSERT INTO incident_intents(scope_id,capability,operation_id,context_id,actor,generation,evaluation_id,request)
    VALUES(p_scope,p_cap,p_op,p_context,session_user,p_gen,eid,p_request);
  RETURN 'registered';
END;
$fn$;

CREATE FUNCTION :"namespace".incident_require_intent(p_scope text,p_cap text,p_gen bigint,p_op uuid,p_request jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE i incident_intents; eid uuid;
BEGIN
  eid := incident_target(p_scope,p_cap,p_request);
  IF p_cap='incident-abandon' THEN
    PERFORM FROM incident_intents WHERE scope_id=p_scope AND evaluation_id=eid AND resolution='pending'
      AND (capability<>p_cap OR operation_id<>p_op) ORDER BY capability,operation_id FOR UPDATE;
    IF FOUND THEN RAISE EXCEPTION 'Reconciliation required'; END IF;
  END IF;
  SELECT * INTO STRICT i FROM incident_intents WHERE scope_id=p_scope AND capability=p_cap AND operation_id=p_op FOR UPDATE;
  IF i.actor<>session_user OR i.request IS DISTINCT FROM p_request OR i.evaluation_id IS DISTINCT FROM eid
    OR i.resolution NOT IN ('pending','confirmed')
    OR (i.generation<>p_gen AND NOT (p_cap='incident-abandon' AND i.resolution='confirmed'))
    THEN RAISE EXCEPTION 'Invalid or closed intent'; END IF;
  IF i.resolution='confirmed' AND NOT (CASE WHEN p_cap='incident-abandon' THEN
      EXISTS (SELECT FROM incident_abandonments WHERE scope_id=p_scope AND operation_id=p_op)
    ELSE EXISTS (SELECT FROM incident_operations WHERE scope_id=p_scope AND capability=p_cap AND operation_id=p_op)
    END) THEN RAISE EXCEPTION 'Missing receipt'; END IF;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_unresolved(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_cap text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
BEGIN
  PERFORM incident_lock(p_scope,p_cap,p_gen,p_approval,p_manifest);
  RETURN coalesce((SELECT jsonb_agg(operation_id ORDER BY operation_id) FROM incident_intents
    WHERE scope_id=p_scope AND capability=p_cap AND resolution='pending'
      AND (p_id IS NULL OR evaluation_id=p_id)),'[]'::jsonb);
END;
$fn$;

CREATE FUNCTION :"namespace".incident_materialise(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_op uuid,p_canonical text,p_version text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  e incident_evaluations;
  prior incident_operations;
  req jsonb := jsonb_build_array('materialise',p_canonical,p_version);
  answer jsonb;
BEGIN
  PERFORM incident_lock(p_scope,'incident-inventory-admin',p_gen,p_approval,p_manifest);
  PERFORM incident_require_intent(p_scope,'incident-inventory-admin',p_gen,p_op,req);
  SELECT * INTO prior FROM incident_operations WHERE scope_id=p_scope AND capability='incident-inventory-admin' AND operation_id=p_op;
  IF FOUND THEN
    IF prior.actor<>session_user OR prior.request<>req OR prior.generation<>p_gen THEN
      RAISE EXCEPTION 'Conflicting operation';
    END IF;
    RETURN prior.result;
  END IF;
  BEGIN
    INSERT INTO incident_inventories(inventory_version,canonical,inventory)
      VALUES (p_version,p_canonical,p_canonical::jsonb) ON CONFLICT DO NOTHING;
    IF incident_inventory(p_version) IS DISTINCT FROM p_canonical::jsonb OR NOT EXISTS (
        SELECT FROM incident_inventories WHERE inventory_version=p_version AND canonical=p_canonical) THEN
      RAISE EXCEPTION 'Inventory conflict';
    END IF;
    INSERT INTO incident_scopes(scope_id,inventory_version) VALUES(p_scope,p_version) ON CONFLICT DO NOTHING;
    PERFORM FROM incident_scopes WHERE scope_id=p_scope AND inventory_version=p_version FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Scope conflict'; END IF;
    answer := to_jsonb(p_version);
  END;
  INSERT INTO incident_operations VALUES(p_scope,'incident-inventory-admin',p_op,session_user,p_gen,req,answer);
  RETURN answer;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_set_epoch(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_op uuid,p_target text,p_expected bigint,p_actor text,p_approved boolean,p_new_approval uuid,p_new_manifest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  e incident_evaluations;
  prior incident_operations;
  req jsonb := jsonb_build_array('set_epoch',p_target,p_expected,p_actor,p_approved,p_new_approval,p_new_manifest);
  answer jsonb;
BEGIN
  PERFORM incident_lock(p_scope,'incident-authorization-admin',p_gen,p_approval,p_manifest);
  PERFORM incident_require_intent(p_scope,'incident-authorization-admin',p_gen,p_op,req);
  SELECT * INTO prior FROM incident_operations WHERE scope_id=p_scope AND capability='incident-authorization-admin' AND operation_id=p_op;
  IF FOUND THEN
    IF prior.actor<>session_user OR prior.request<>req OR prior.generation<>p_gen THEN
      RAISE EXCEPTION 'Conflicting operation';
    END IF;
    RETURN prior.result;
  END IF;
  BEGIN
    IF p_target IS NULL OR p_target NOT IN ('incident-write','incident-abandon','incident-inventory-admin')
      OR p_actor IN (session_user,current_user,'it_notifier_worker','it_notifier_api')
      OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname=p_actor AND NOT rolsuper AND NOT rolcreaterole
        AND NOT rolbypassrls AND NOT pg_has_role(oid,current_user,'MEMBER')
        AND NOT pg_has_role('it_notifier_api',oid,'MEMBER') AND NOT pg_has_role('it_notifier_worker',oid,'MEMBER'))
      THEN RAISE EXCEPTION 'Dedicated principal required'; END IF;
    IF p_expected=0 AND p_approved THEN
      INSERT INTO incident_authorization_epochs(scope_id,capability,generation,actor,approved,approval_id,manifest_sha256)
        VALUES (p_scope,p_target,1,p_actor,true,p_new_approval,p_new_manifest);
    ELSE
      PERFORM FROM incident_authorization_epochs WHERE scope_id=p_scope AND capability=p_target
        AND generation=p_expected AND approved <> p_approved
        AND (p_approved OR (actor=p_actor AND approval_id=p_new_approval AND manifest_sha256=p_new_manifest))
        FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Stale epoch' USING ERRCODE='N0201'; END IF;
      UPDATE incident_authorization_epochs SET generation=generation+1,actor=p_actor,approved=p_approved,
        approval_id=p_new_approval,manifest_sha256=p_new_manifest,changed_at=clock_timestamp()
        WHERE scope_id=p_scope AND capability=p_target;
    END IF;
    answer := to_jsonb(p_expected+1);
  END;
  INSERT INTO incident_operations VALUES(p_scope,'incident-authorization-admin',p_op,session_user,p_gen,req,answer);
  RETURN answer;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_reserve(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_op uuid,p_id uuid,p_owner uuid,p_lease_ms integer,p_deadline_ms integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  e incident_evaluations;
  prior incident_operations;
  req jsonb := jsonb_build_array('reserve',p_id,p_owner,p_lease_ms,p_deadline_ms);
  answer jsonb;
BEGIN
  PERFORM incident_lock(p_scope,'incident-write',p_gen,p_approval,p_manifest);
  PERFORM incident_require_intent(p_scope,'incident-write',p_gen,p_op,req);
  SELECT * INTO prior FROM incident_operations WHERE scope_id=p_scope AND capability='incident-write' AND operation_id=p_op;
  IF FOUND THEN
    IF prior.actor<>session_user OR prior.request<>req OR prior.generation<>p_gen THEN
      RAISE EXCEPTION 'Conflicting operation';
    END IF;
    RETURN prior.result || jsonb_build_object('superseded',NOT EXISTS (
      SELECT FROM incident_evaluations WHERE scope_id=p_scope AND evaluation_id=p_id AND attempt_id=p_op
        AND status IN ('collecting','incomplete','ready') AND lease_until>incident_now()));
  END IF;
  DECLARE s incident_scopes; t bigint := incident_now();
  BEGIN
    IF p_lease_ms IS NULL OR p_lease_ms <= 0 OR p_deadline_ms <= 0 THEN RAISE EXCEPTION 'Invalid duration'; END IF;
    UPDATE incident_scopes SET last_sequence=last_sequence+1,last_evaluated_at=greatest(t,last_evaluated_at+1)
      WHERE scope_id=p_scope RETURNING * INTO STRICT s;
    PERFORM incident_inventory(s.inventory_version);
    INSERT INTO incident_evaluations(scope_id,evaluation_id,evaluation_sequence,inventory_version,evaluated_at,
      attempt_id,owner_id,lease_generation,authorization_generation,lease_until,reserved_at,deadline_at)
      VALUES(p_scope,p_id,s.last_sequence,s.inventory_version,s.last_evaluated_at,p_op,p_owner,1,p_gen,
        t+p_lease_ms,t,t+p_deadline_ms) RETURNING * INTO STRICT e;
    INSERT INTO incident_attempts VALUES(p_scope,e.evaluation_sequence,p_op,p_owner,e.lease_generation,p_gen,e.lease_until);
    answer := incident_view(e) || '{"superseded":false}'::jsonb;
  END;
  INSERT INTO incident_operations VALUES(p_scope,'incident-write',p_op,session_user,p_gen,req,answer);
  RETURN answer;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_recover(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_op uuid,p_id uuid,p_owner uuid,p_lease_ms integer,p_previous bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  e incident_evaluations;
  prior incident_operations;
  req jsonb := jsonb_build_array('recover',p_id,p_owner,p_lease_ms,p_previous);
  answer jsonb;
BEGIN
  PERFORM incident_lock(p_scope,'incident-write',p_gen,p_approval,p_manifest);
  PERFORM incident_require_intent(p_scope,'incident-write',p_gen,p_op,req);
  SELECT * INTO prior FROM incident_operations WHERE scope_id=p_scope AND capability='incident-write' AND operation_id=p_op;
  IF FOUND THEN
    IF prior.actor<>session_user OR prior.request<>req OR prior.generation<>p_gen THEN
      RAISE EXCEPTION 'Conflicting operation';
    END IF;
    RETURN prior.result || jsonb_build_object('superseded',NOT EXISTS (
      SELECT FROM incident_evaluations WHERE scope_id=p_scope AND evaluation_id=p_id AND attempt_id=p_op
        AND status IN ('collecting','incomplete','ready') AND lease_until>incident_now()));
  END IF;
  DECLARE t bigint := incident_now();
  BEGIN
    IF p_lease_ms IS NULL OR p_lease_ms <= 0 THEN RAISE EXCEPTION 'Invalid duration'; END IF;
    UPDATE incident_evaluations SET owner_id=p_owner,attempt_id=p_op,lease_generation=lease_generation+1,
      lease_until=t+p_lease_ms,authorization_generation=p_gen,
      status=CASE WHEN status='incomplete' AND t<deadline_at THEN 'collecting' ELSE status END
      WHERE scope_id=p_scope AND evaluation_id=p_id AND lease_generation=p_previous
        AND status IN ('collecting','incomplete','ready') AND (lease_until<=t OR authorization_generation<p_gen)
      RETURNING * INTO STRICT e;
    PERFORM incident_inventory(e.inventory_version);
    INSERT INTO incident_attempts VALUES(p_scope,e.evaluation_sequence,p_op,p_owner,e.lease_generation,p_gen,e.lease_until);
    answer := incident_view(e) || '{"superseded":false}'::jsonb;
  END;
  INSERT INTO incident_operations VALUES(p_scope,'incident-write',p_op,session_user,p_gen,req,answer);
  RETURN answer;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_observe(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_op uuid,p_id uuid,p_attempt uuid,p_owner uuid,p_lease bigint,p_request_id uuid,p_canonical text,p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  e incident_evaluations;
  prior incident_operations;
  req jsonb := jsonb_build_array('observe',p_id,p_attempt,p_owner,p_lease,p_request_id,p_canonical,p_fingerprint);
  answer jsonb;
BEGIN
  PERFORM incident_lock(p_scope,'incident-write',p_gen,p_approval,p_manifest);
  PERFORM incident_require_intent(p_scope,'incident-write',p_gen,p_op,req);
  SELECT * INTO prior FROM incident_operations WHERE scope_id=p_scope AND capability='incident-write' AND operation_id=p_op;
  IF FOUND THEN
    IF prior.actor<>session_user OR prior.request<>req OR prior.generation<>p_gen THEN
      RAISE EXCEPTION 'Conflicting operation';
    END IF;
    PERFORM incident_fence(p_scope,p_id,p_gen,p_attempt,p_owner,p_lease);
    RETURN prior.result;
  END IF;
  DECLARE r jsonb;
  BEGIN
    e := incident_fence(p_scope,p_id,p_gen,p_attempt,p_owner,p_lease);
    r := incident_terminal(incident_inventory(e.inventory_version),p_canonical);
    IF e.status='ready' OR incident_now() >= least(e.deadline_at,e.lease_until) THEN RAISE EXCEPTION 'Late response'; END IF;
    INSERT INTO incident_observations(scope_id,evaluation_sequence,source_id,outcome,request_id,response_id,
      attempt_id,canonical,result,fingerprint,lease_generation,authorization_generation)
      VALUES(p_scope,e.evaluation_sequence,r->>'sourceId',r->>'outcome',p_request_id,p_op,p_attempt,p_canonical,r,p_fingerprint,p_lease,p_gen);
    answer := incident_view(e);
  END;
  INSERT INTO incident_operations VALUES(p_scope,'incident-write',p_op,session_user,p_gen,req,answer);
  RETURN answer;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_prepare(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_op uuid,p_id uuid,p_attempt uuid,p_owner uuid,p_lease bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  e incident_evaluations;
  prior incident_operations;
  req jsonb := jsonb_build_array('prepare',p_id,p_attempt,p_owner,p_lease);
  answer jsonb;
BEGIN
  PERFORM incident_lock(p_scope,'incident-write',p_gen,p_approval,p_manifest);
  PERFORM incident_require_intent(p_scope,'incident-write',p_gen,p_op,req);
  SELECT * INTO prior FROM incident_operations WHERE scope_id=p_scope AND capability='incident-write' AND operation_id=p_op;
  IF FOUND THEN
    IF prior.actor<>session_user OR prior.request<>req OR prior.generation<>p_gen THEN
      RAISE EXCEPTION 'Conflicting operation';
    END IF;
    RETURN prior.result;
  END IF;
  DECLARE frozen text;
  BEGIN
    e := incident_fence(p_scope,p_id,p_gen,p_attempt,p_owner,p_lease);
    IF e.status <> 'ready' THEN
      IF incident_now() >= e.deadline_at THEN
        INSERT INTO incident_observations(scope_id,evaluation_sequence,source_id,outcome,attempt_id,
          canonical,result,fingerprint,lease_generation,authorization_generation)
          SELECT p_scope,e.evaluation_sequence,f->>'sourceId','MISSING',p_attempt,body,body::jsonb,
              encode(sha256(convert_to(body,'UTF8')),'hex'),p_lease,p_gen
            FROM jsonb_array_elements(incident_inventory(e.inventory_version)->'sources') f
            CROSS JOIN LATERAL (SELECT format('{"sourceId":"%s","outcome":"MISSING"}',f->>'sourceId') AS body) x
            ON CONFLICT DO NOTHING;
      END IF;
      frozen := incident_content(e);
      UPDATE incident_evaluations SET status=CASE WHEN frozen IS NULL THEN 'incomplete' ELSE 'ready' END,
        canonical_content=frozen,content_fingerprint=encode(sha256(convert_to(frozen,'UTF8')),'hex')
        WHERE scope_id=p_scope AND evaluation_id=p_id RETURNING * INTO STRICT e;
    END IF;
    answer := incident_view(e);
  END;
  INSERT INTO incident_operations VALUES(p_scope,'incident-write',p_op,session_user,p_gen,req,answer);
  RETURN answer;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_apply(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_op uuid,p_id uuid,p_attempt uuid,p_owner uuid,p_lease bigint,p_version bigint,p_fingerprint text,p_state jsonb,p_history jsonb,p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  e incident_evaluations;
  prior incident_operations;
  req jsonb := jsonb_build_array('apply',p_id,p_attempt,p_owner,p_lease,p_version,p_fingerprint,p_state,p_history,p_events);
  answer jsonb;
BEGIN
  PERFORM incident_lock(p_scope,'incident-write',p_gen,p_approval,p_manifest);
  PERFORM incident_require_intent(p_scope,'incident-write',p_gen,p_op,req - 9 - 8 - 7);
  SELECT * INTO prior FROM incident_operations WHERE scope_id=p_scope AND capability='incident-write' AND operation_id=p_op;
  IF FOUND THEN
    IF prior.actor<>session_user OR prior.request<>req OR prior.generation<>p_gen THEN
      RAISE EXCEPTION 'Conflicting operation';
    END IF;
    RETURN prior.result;
  END IF;
  DECLARE s incident_scopes;
  BEGIN
    e := incident_fence(p_scope,p_id,p_gen,p_attempt,p_owner,p_lease);
    SELECT * INTO STRICT s FROM incident_scopes WHERE scope_id=p_scope AND state_version=p_version;
    IF e.status <> 'ready' OR e.content_fingerprint IS DISTINCT FROM p_fingerprint
      OR e.evaluation_sequence-s.evaluation_cursor-1 <> (SELECT count(*) FROM incident_evaluations
        WHERE scope_id=p_scope AND evaluation_sequence>s.evaluation_cursor AND evaluation_sequence<e.evaluation_sequence
          AND status IN ('abandoned','rejected')) THEN RAISE EXCEPTION 'Stale or out of order'; END IF;
    PERFORM incident_validate(e,s.current_state,p_state,p_history,p_events);
    INSERT INTO incident_history(scope_id,evaluation_sequence,change_ordinal,change_kind,change,event_id)
      SELECT p_scope,e.evaluation_sequence,n,v->>'kind',v,v->>'eventId'
        FROM jsonb_array_elements(p_history) WITH ORDINALITY AS h(v,n);
    INSERT INTO notification_outbox(scope_id,evaluation_sequence,event_ordinal,event_type,payload,event_id)
      SELECT p_scope,e.evaluation_sequence,n,v->>'type',v,v->>'eventId'
        FROM jsonb_array_elements(p_events) WITH ORDINALITY AS o(v,n);
    UPDATE incident_scopes SET state_version=p_version+1,current_state=p_state,evaluation_cursor=e.evaluation_sequence
      WHERE scope_id=p_scope AND state_version=p_version;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stale version'; END IF;
    UPDATE incident_evaluations SET status='committed',state_version=p_version+1,resulting_state=p_state
      WHERE scope_id=p_scope AND evaluation_id=p_id AND lease_until>incident_now() RETURNING * INTO STRICT e;
    answer := incident_view(e);
  END;
  INSERT INTO incident_operations VALUES(p_scope,'incident-write',p_op,session_user,p_gen,req,answer);
  RETURN answer;
END;
$fn$;

CREATE FUNCTION :"namespace".incident_audit_view(a incident_abandonments)
RETURNS jsonb LANGUAGE sql SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
  SELECT jsonb_build_object('evaluationId',a.evaluation_id,'operationId',a.operation_id,'actor',a.actor,
    'authorizationGeneration',a.authorization_generation,'stateVersion',a.state_version,'reasonCode',a.reason_code,
    'approvalReference',a.approval_reference,'abandonedAt',floor(extract(epoch FROM a.abandoned_at)*1000)::bigint)
$fn$;

CREATE FUNCTION :"namespace".incident_abandon(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_op uuid,p_id uuid,p_reason text,p_reference text,p_version bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE a incident_abandonments;
BEGIN
  PERFORM incident_lock(p_scope,'incident-abandon',p_gen,p_approval,p_manifest);
  PERFORM incident_require_intent(p_scope,'incident-abandon',p_gen,p_op,jsonb_build_array('abandon',p_id,p_reason,p_reference,p_version));
  SELECT * INTO a FROM incident_abandonments WHERE scope_id=p_scope AND operation_id=p_op;
  IF FOUND THEN
    IF a.actor<>session_user OR (a.evaluation_id,a.reason_code,a.approval_reference,a.state_version)
        IS DISTINCT FROM (p_id,p_reason,p_reference,p_version) THEN RAISE EXCEPTION 'Conflicting operation'; END IF;
    RETURN incident_audit_view(a);
  END IF;
  PERFORM FROM incident_scopes WHERE scope_id=p_scope AND state_version=p_version;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stale version'; END IF;
  UPDATE incident_evaluations SET status='abandoned' WHERE scope_id=p_scope AND evaluation_id=p_id
    AND status IN ('collecting','incomplete');
  IF NOT FOUND THEN RAISE EXCEPTION 'Evaluation cannot be abandoned'; END IF;
  INSERT INTO incident_abandonments(scope_id,operation_id,evaluation_id,actor,authorization_generation,
    state_version,reason_code,approval_reference)
    VALUES(p_scope,p_op,p_id,session_user,p_gen,p_version,p_reason,p_reference) RETURNING * INTO STRICT a;
  RETURN incident_audit_view(a);
END;
$fn$;

CREATE FUNCTION :"namespace".incident_inspect(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE e incident_evaluations; s incident_scopes;
BEGIN
  PERFORM incident_lock(p_scope,'incident-write',p_gen,p_approval,p_manifest);
  SELECT * INTO STRICT s FROM incident_scopes WHERE scope_id=p_scope;
  PERFORM incident_inventory(s.inventory_version);
  SELECT * INTO e FROM incident_evaluations WHERE scope_id=p_scope AND
    (evaluation_id=p_id OR (p_id IS NULL AND evaluation_sequence>s.evaluation_cursor
      AND status IN ('collecting','incomplete','ready'))) ORDER BY evaluation_sequence LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('evaluation',incident_view(e),'cursor',s.evaluation_cursor,'stateVersion',s.state_version,
    'now',incident_now(),'state',s.current_state,'skipped',coalesce((
      SELECT jsonb_agg(jsonb_build_object('sequence',evaluation_sequence,'status',status) ORDER BY evaluation_sequence)
      FROM incident_evaluations WHERE scope_id=p_scope AND evaluation_sequence>s.evaluation_cursor
        AND evaluation_sequence<e.evaluation_sequence AND status IN ('abandoned','rejected')),'[]'),
    'results',coalesce((SELECT jsonb_agg(result ORDER BY source_id) FROM incident_observations
      WHERE scope_id=p_scope AND evaluation_sequence=e.evaluation_sequence),'[]'));
END;
$fn$;

CREATE FUNCTION :"namespace".incident_receipt(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,p_op uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
BEGIN
  PERFORM incident_lock(p_scope,'incident-abandon',p_gen,p_approval,p_manifest);
  RETURN (SELECT incident_audit_view(a) FROM incident_abandonments a WHERE scope_id=p_scope
    AND operation_id=p_op AND actor=session_user);
END;
$fn$;

CREATE FUNCTION :"namespace".incident_reconcile(p_scope text,p_gen bigint,p_approval uuid,p_manifest text,
  p_cap text,p_op uuid,p_context uuid,p_mode text,p_witness jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$
DECLARE
  i incident_intents; op incident_operations; a incident_abandonments; ep incident_authorization_epochs;
  req jsonb; eid uuid; receipt_found boolean; outcome text; reply jsonb;
BEGIN
  PERFORM incident_lock(p_scope,p_cap,p_gen,p_approval,p_manifest);
  IF p_context IS NULL OR p_mode IS NULL OR p_mode NOT IN ('ack','reject','cancel','reconcile') THEN
    RAISE EXCEPTION 'Invalid settlement';
  END IF;
  SELECT request INTO req FROM incident_intents WHERE scope_id=p_scope AND capability=p_cap AND operation_id=p_op;
  IF NOT FOUND THEN
    -- Absence alone cannot settle an unknown registration. Only a known
    -- request can be fenced with a tombstone under the same serialising lock.
    IF p_mode<>'reconcile' OR p_witness IS NULL THEN RETURN '{"outcome":"unknown"}'; END IF;
    req := p_witness->2;
    eid := incident_target(p_scope,p_cap,req);
    IF EXISTS (SELECT FROM incident_operations WHERE scope_id=p_scope AND capability=p_cap AND operation_id=p_op)
      OR (p_cap='incident-abandon' AND EXISTS (SELECT FROM incident_abandonments WHERE scope_id=p_scope AND operation_id=p_op))
      THEN RETURN '{"outcome":"conflict"}'; END IF;
    INSERT INTO incident_intents(scope_id,capability,operation_id,context_id,actor,generation,evaluation_id,request,resolution,settled_at)
      VALUES(p_scope,p_cap,p_op,p_context,p_witness->>0,(p_witness->>1)::bigint,eid,req,'absent',clock_timestamp());
  ELSE
    eid := incident_target(p_scope,p_cap,req);
  END IF;
  SELECT * INTO STRICT i FROM incident_intents WHERE scope_id=p_scope AND capability=p_cap AND operation_id=p_op FOR UPDATE;
  IF p_witness IS NOT NULL AND p_witness IS DISTINCT FROM jsonb_build_array(i.actor,i.generation,i.request)
    THEN RETURN '{"outcome":"conflict"}'; END IF;
  IF p_mode='reconcile' THEN
    IF i.context_id=p_context AND i.resolution='pending' THEN RAISE EXCEPTION 'Independent reconciliation required'; END IF;
  ELSIF i.context_id<>p_context OR i.actor<>session_user OR i.generation<>p_gen OR p_witness IS NULL THEN
    RAISE EXCEPTION 'Invalid settlement authority' USING ERRCODE='42501';
  END IF;

  IF p_cap='incident-abandon' THEN
    SELECT * INTO a FROM incident_abandonments WHERE scope_id=p_scope AND operation_id=p_op;
    receipt_found := FOUND;
    IF receipt_found AND (a.actor<>i.actor OR a.authorization_generation<>i.generation
      OR jsonb_build_array('abandon',a.evaluation_id,a.reason_code,a.approval_reference,a.state_version)
        IS DISTINCT FROM req) THEN RETURN '{"outcome":"conflict"}'; END IF;
  ELSE
    SELECT * INTO op FROM incident_operations WHERE scope_id=p_scope AND capability=p_cap AND operation_id=p_op;
    receipt_found := FOUND;
    IF receipt_found AND (op.actor<>i.actor OR op.generation<>i.generation OR
      (CASE WHEN req->>0='apply' THEN op.request - 9 - 8 - 7 ELSE op.request END) IS DISTINCT FROM req)
      THEN RETURN '{"outcome":"conflict"}'; END IF;
  END IF;
  IF (p_mode='ack' AND NOT receipt_found) OR (p_mode IN ('reject','cancel') AND receipt_found)
    OR (i.resolution<>'pending' AND (i.resolution='confirmed')<>receipt_found)
    THEN RETURN '{"outcome":"conflict"}'; END IF;
  outcome := i.resolution;
  IF outcome='pending' THEN
    outcome := CASE WHEN receipt_found THEN 'confirmed' WHEN p_mode='reject' THEN 'rejected' ELSE 'absent' END;
    UPDATE incident_intents SET resolution=outcome,settled_at=clock_timestamp()
      WHERE scope_id=p_scope AND capability=p_cap AND operation_id=p_op;
  END IF;
  IF p_mode='reconcile' AND outcome='confirmed' AND req->>0 IN ('reserve','recover') AND NOT EXISTS (
      SELECT FROM incident_evaluations WHERE scope_id=p_scope AND evaluation_id=eid AND attempt_id=p_op
        AND authorization_generation=p_gen AND status IN ('collecting','incomplete','ready') AND lease_until>incident_now())
    THEN outcome := 'superseded'; END IF;
  reply := jsonb_build_object('outcome',outcome);
  IF p_cap='incident-authorization-admin' THEN
    SELECT * INTO ep FROM incident_authorization_epochs WHERE scope_id=p_scope AND capability=req->>1;
    IF FOUND THEN
      reply := reply || jsonb_build_object('epoch',jsonb_build_object('target',ep.capability,'generation',ep.generation,
        'approved',ep.approved,'actor',ep.actor,'approvalId',ep.approval_id,'manifestSha256',ep.manifest_sha256));
    ELSE
      reply := reply || jsonb_build_object('uninitialised',req->>1);
    END IF;
  END IF;
  RETURN reply;
END;
$fn$;

-- Default execution is removed in the creating transaction.
REVOKE ALL ON FUNCTION :"namespace".incident_now() FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_lock(text,text,bigint,uuid,text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_inventory(text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_view(incident_evaluations) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_fence(text,uuid,bigint,uuid,uuid,bigint) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_terminal(jsonb,text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_content(incident_evaluations) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_validate(incident_evaluations,jsonb,jsonb,jsonb,jsonb) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_target(text,text,jsonb) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_intend(text,bigint,uuid,text,text,uuid,uuid,jsonb) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_require_intent(text,text,bigint,uuid,jsonb) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_unresolved(text,bigint,uuid,text,text,uuid) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_materialise(text,bigint,uuid,text,uuid,text,text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_set_epoch(text,bigint,uuid,text,uuid,text,bigint,text,boolean,uuid,text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_reserve(text,bigint,uuid,text,uuid,uuid,uuid,integer,integer) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_recover(text,bigint,uuid,text,uuid,uuid,uuid,integer,bigint) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_observe(text,bigint,uuid,text,uuid,uuid,uuid,uuid,bigint,uuid,text,text) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_prepare(text,bigint,uuid,text,uuid,uuid,uuid,uuid,bigint) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_apply(text,bigint,uuid,text,uuid,uuid,uuid,uuid,bigint,bigint,text,jsonb,jsonb,jsonb) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_audit_view(incident_abandonments) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_abandon(text,bigint,uuid,text,uuid,uuid,text,text,bigint) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_inspect(text,bigint,uuid,text,uuid) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_receipt(text,bigint,uuid,text,uuid) FROM PUBLIC, it_notifier_api, it_notifier_worker;
REVOKE ALL ON FUNCTION :"namespace".incident_reconcile(text,bigint,uuid,text,text,uuid,uuid,text,jsonb) FROM PUBLIC, it_notifier_api, it_notifier_worker;
COMMIT;
