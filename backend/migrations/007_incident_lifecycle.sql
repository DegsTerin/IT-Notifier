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

-- Independent generations. The bootstrap authority is external to this migration.
CREATE TABLE :"namespace".incident_authorization_epochs (
  scope_id text NOT NULL CHECK (scope_id ~ '^[a-z0-9][a-z0-9._-]{0,62}$'),
  capability text NOT NULL CHECK (capability IN ('incident-write','incident-abandon','incident-inventory-admin','incident-authorization-admin')),
  generation bigint NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991),
  actor text NOT NULL CHECK (actor ~ '^[a-z_][a-z0-9_]{0,62}$'),
  approval_id uuid NOT NULL,
  manifest_sha256 text NOT NULL CHECK (manifest_sha256 ~ '^[a-f0-9]{64}$'),
  approved boolean NOT NULL DEFAULT false,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (scope_id, capability)
);

CREATE TABLE :"namespace".incident_inventories (
  inventory_version text PRIMARY KEY CHECK (inventory_version ~ '^[0-9a-f]{64}$'),
  canonical text NOT NULL,
  inventory jsonb NOT NULL CHECK (jsonb_typeof(inventory) = 'object'),
  CHECK (canonical::jsonb = inventory AND encode(sha256(convert_to(canonical,'UTF8')),'hex') = inventory_version)
);

CREATE TABLE :"namespace".incident_scopes (
  scope_id text PRIMARY KEY,
  inventory_version text NOT NULL REFERENCES :"namespace".incident_inventories,
  last_sequence bigint NOT NULL DEFAULT 0 CHECK (last_sequence BETWEEN 0 AND 9007199254740991),
  last_evaluated_at bigint NOT NULL DEFAULT 0,
  evaluation_cursor bigint NOT NULL DEFAULT 0 CHECK (evaluation_cursor BETWEEN 0 AND last_sequence),
  state_version bigint NOT NULL DEFAULT 0 CHECK (state_version BETWEEN 0 AND evaluation_cursor),
  current_state jsonb NOT NULL DEFAULT '{"lastEvaluatedAt":null,"sources":[],"active":[]}',
  UNIQUE (scope_id, inventory_version)
);

CREATE TABLE :"namespace".incident_evaluations (
  scope_id text NOT NULL,
  evaluation_id uuid NOT NULL,
  evaluation_sequence bigint NOT NULL CHECK (evaluation_sequence > 0),
  inventory_version text NOT NULL,
  evaluated_at bigint NOT NULL CHECK (evaluated_at > 0),
  attempt_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  lease_generation bigint NOT NULL CHECK (lease_generation BETWEEN 1 AND 9007199254740991),
  authorization_generation bigint NOT NULL CHECK (authorization_generation > 0),
  lease_until bigint NOT NULL,
  reserved_at bigint NOT NULL CHECK (reserved_at > 0),
  deadline_at bigint NOT NULL CHECK (deadline_at > reserved_at),
  status text NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting','incomplete','ready','committed','rejected','abandoned')),
  state_version bigint,
  content_fingerprint text CHECK (content_fingerprint ~ '^[0-9a-f]{64}$'),
  canonical_content text,
  resulting_state jsonb,
  PRIMARY KEY (scope_id, evaluation_id),
  UNIQUE (scope_id, evaluation_sequence),
  UNIQUE (scope_id, evaluated_at),
  UNIQUE (scope_id, state_version),
  FOREIGN KEY (scope_id, inventory_version) REFERENCES :"namespace".incident_scopes(scope_id, inventory_version),
  CHECK ((status = 'committed') = (resulting_state IS NOT NULL)),
  CHECK ((status = 'committed') = (state_version IS NOT NULL)),
  CHECK ((status IN ('ready','committed')) = (content_fingerprint IS NOT NULL)),
  CHECK ((canonical_content IS NULL) = (content_fingerprint IS NULL)),
  CHECK (encode(sha256(convert_to(canonical_content,'UTF8')),'hex') = content_fingerprint)
);

CREATE TABLE :"namespace".incident_attempts (
  scope_id text NOT NULL,
  evaluation_sequence bigint NOT NULL,
  attempt_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  lease_generation bigint NOT NULL,
  authorization_generation bigint NOT NULL,
  lease_until bigint NOT NULL,
  PRIMARY KEY (scope_id, attempt_id),
  UNIQUE (scope_id, evaluation_sequence, lease_generation),
  UNIQUE (scope_id, evaluation_sequence, lease_generation, authorization_generation, attempt_id),
  FOREIGN KEY (scope_id, evaluation_sequence) REFERENCES :"namespace".incident_evaluations(scope_id, evaluation_sequence)
);
ALTER TABLE :"namespace".incident_evaluations ADD CONSTRAINT incident_current_attempt
  FOREIGN KEY (scope_id, evaluation_sequence, lease_generation, authorization_generation, attempt_id)
  REFERENCES :"namespace".incident_attempts(scope_id, evaluation_sequence, lease_generation, authorization_generation, attempt_id)
  DEFERRABLE INITIALLY DEFERRED;

-- Registration and settlement are separate transactions. The business
-- receipt remains immutable. A closed intent fences late execution.
CREATE TABLE :"namespace".incident_intents (
  scope_id text NOT NULL,
  capability text NOT NULL,
  operation_id uuid NOT NULL,
  context_id uuid NOT NULL,
  actor text NOT NULL,
  generation bigint NOT NULL CHECK (generation > 0),
  evaluation_id uuid,
  request jsonb NOT NULL CHECK (jsonb_typeof(request)='array' AND jsonb_array_length(request)>1),
  resolution text NOT NULL DEFAULT 'pending' CHECK (resolution IN ('pending','confirmed','absent','rejected')),
  registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  settled_at timestamptz,
  PRIMARY KEY (scope_id, capability, operation_id),
  FOREIGN KEY (scope_id, capability) REFERENCES :"namespace".incident_authorization_epochs,
  CHECK ((resolution='pending') = (settled_at IS NULL)),
  CHECK ((capability IN ('incident-write','incident-abandon')) = (evaluation_id IS NOT NULL))
);
CREATE INDEX incident_pending_evaluation ON :"namespace".incident_intents(scope_id,evaluation_id,capability,operation_id)
  WHERE resolution='pending';

-- An immutable witness for reconciliation after a lost acknowledgement.
CREATE TABLE :"namespace".incident_operations (
  scope_id text NOT NULL,
  capability text NOT NULL,
  operation_id uuid NOT NULL,
  actor text NOT NULL,
  generation bigint NOT NULL,
  request jsonb NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (scope_id, capability, operation_id),
  FOREIGN KEY (scope_id, capability) REFERENCES :"namespace".incident_authorization_epochs
);

CREATE TABLE :"namespace".incident_observations (
  scope_id text NOT NULL,
  evaluation_sequence bigint NOT NULL,
  source_id text NOT NULL CHECK (source_id IN ('prometheus','prometheus-health','grafana-health')),
  outcome text NOT NULL CHECK (outcome IN ('COMPLETE','TIMEOUT','CONNECTION_FAILED','INVALID','MISSING')),
  request_id uuid,
  response_id uuid,
  attempt_id uuid NOT NULL,
  canonical text NOT NULL,
  result jsonb NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  lease_generation bigint NOT NULL,
  authorization_generation bigint NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (scope_id, evaluation_sequence, source_id),
  FOREIGN KEY (scope_id, evaluation_sequence) REFERENCES :"namespace".incident_evaluations(scope_id, evaluation_sequence),
  UNIQUE (scope_id, request_id),
  UNIQUE (scope_id, response_id),
  FOREIGN KEY (scope_id, evaluation_sequence, lease_generation, authorization_generation, attempt_id)
    REFERENCES :"namespace".incident_attempts(scope_id, evaluation_sequence, lease_generation, authorization_generation, attempt_id),
  CHECK ((request_id IS NULL) = (response_id IS NULL)),
  CHECK ((response_id IS NULL) = (outcome = 'MISSING')),
  CHECK (canonical::jsonb = result AND encode(sha256(convert_to(canonical,'UTF8')),'hex') = fingerprint),
  CHECK ((result->>'sourceId') IS NOT DISTINCT FROM source_id AND (result->>'outcome') IS NOT DISTINCT FROM outcome)
);

CREATE TABLE :"namespace".incident_history (
  scope_id text NOT NULL,
  evaluation_sequence bigint NOT NULL,
  change_ordinal integer NOT NULL CHECK (change_ordinal > 0),
  change_kind text NOT NULL CHECK (change_kind IN ('source','baseline','opened','escalated','downgraded','resolved')),
  change jsonb NOT NULL,
  event_id text,
  PRIMARY KEY (scope_id, evaluation_sequence, change_ordinal),
  UNIQUE (scope_id, evaluation_sequence, event_id),
  FOREIGN KEY (scope_id, evaluation_sequence) REFERENCES :"namespace".incident_evaluations(scope_id, evaluation_sequence),
  CHECK ((change->>'kind') IS NOT DISTINCT FROM change_kind AND (change->>'eventId') IS NOT DISTINCT FROM event_id),
  CHECK (change_kind NOT IN ('baseline','downgraded') OR event_id IS NULL),
  CHECK (change_kind NOT IN ('source','opened','resolved') OR event_id IS NOT NULL)
);

CREATE TABLE :"namespace".incident_abandonments (
  scope_id text NOT NULL,
  operation_id uuid NOT NULL,
  evaluation_id uuid NOT NULL,
  actor text NOT NULL,
  authorization_generation bigint NOT NULL,
  state_version bigint NOT NULL,
  reason_code text NOT NULL CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  approval_reference text NOT NULL CHECK (approval_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  abandoned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (scope_id, operation_id),
  UNIQUE (scope_id, evaluation_id),
  FOREIGN KEY (scope_id, evaluation_id) REFERENCES :"namespace".incident_evaluations(scope_id, evaluation_id)
);

REVOKE ALL ON :"namespace".incident_intents, :"namespace".incident_attempts, :"namespace".incident_operations,
  :"namespace".incident_authorization_epochs, :"namespace".incident_inventories,
  :"namespace".incident_scopes, :"namespace".incident_evaluations, :"namespace".incident_observations,
  :"namespace".incident_history, :"namespace".incident_abandonments FROM PUBLIC, it_notifier_api, it_notifier_worker;
COMMIT;
