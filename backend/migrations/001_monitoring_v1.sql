\set ON_ERROR_STOP on
-- Supply an independently approved existing identifier via psql variable namespace.
-- Missing substitution or an existing object is an error. No search_path fallback.
BEGIN;
SET LOCAL search_path = pg_catalog;
CREATE TABLE :"namespace".monitoring_sources (
  id text PRIMARY KEY CHECK (id <> ''),
  name text NOT NULL CHECK (name <> ''),
  source_type text NOT NULL CHECK (source_type = 'prometheus'),
  enabled boolean NOT NULL DEFAULT false,
  availability text NOT NULL DEFAULT 'UNKNOWN' CHECK (availability IN ('AVAILABLE','UNAVAILABLE','UNKNOWN')),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  error_code text CHECK (error_code IN ('SOURCE_TIMEOUT','SOURCE_UNAVAILABLE','SOURCE_INVALID')),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (last_success_at IS NULL OR (last_attempt_at IS NOT NULL AND last_success_at <= last_attempt_at)),
  CHECK (last_attempt_at IS NULL OR last_attempt_at <= updated_at),
  CHECK (availability = 'UNKNOWN' OR last_attempt_at IS NOT NULL),
  CHECK (availability <> 'AVAILABLE' OR last_success_at IS NOT NULL),
  CHECK ((availability = 'UNAVAILABLE') = (error_code IS NOT NULL))
);
CREATE TABLE :"namespace".environments (
  id text PRIMARY KEY CHECK (id <> ''),
  name text NOT NULL CHECK (name <> ''),
  monitor_host text NOT NULL UNIQUE CHECK (monitor_host <> ''),
  enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE :"namespace".services (
  environment_id text NOT NULL REFERENCES :"namespace".environments(id) ON DELETE RESTRICT,
  id text NOT NULL CHECK (id <> ''),
  source_id text NOT NULL REFERENCES :"namespace".monitoring_sources(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (name <> ''),
  target_type text NOT NULL CHECK (target_type IN
    ('operating_system','system_service','system','application','api','database')),
  check_method text NOT NULL CHECK (check_method = 'prometheus_target'),
  check_key text NOT NULL CHECK (check_key <> ''),
  enabled boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'UNKNOWN' CHECK (status IN ('UP','DOWN','DEGRADED','UNKNOWN')),
  last_known_status text CHECK (last_known_status IN ('UP','DOWN','DEGRADED')),
  last_checked_at timestamptz,
  last_observed_at timestamptz,
  error_code text CHECK (error_code IN ('SOURCE_TIMEOUT','SOURCE_UNAVAILABLE','SOURCE_INVALID',
    'TARGET_MISSING','TARGET_AMBIGUOUS','SCRAPE_FAILED','SIGNAL_STALE','SIGNAL_INVALID')),
  PRIMARY KEY (environment_id,id),
  CONSTRAINT services_source_check UNIQUE (source_id,check_key),
  CHECK (last_observed_at IS NULL OR (last_checked_at IS NOT NULL AND last_observed_at <= last_checked_at)),
  CHECK ((last_known_status IS NULL) = (last_observed_at IS NULL)),
  CHECK (status = 'UNKNOWN' OR (last_known_status IS NOT NULL AND status = last_known_status))
);
-- The unique index starts with source_id and also supports source lookups.
CREATE INDEX services_enabled_by_source ON :"namespace".services(source_id, environment_id) WHERE enabled;
REVOKE ALL ON :"namespace".monitoring_sources, :"namespace".environments, :"namespace".services
  FROM PUBLIC, it_notifier_api, it_notifier_worker;
COMMIT;
