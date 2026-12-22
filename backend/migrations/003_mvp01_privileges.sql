\set ON_ERROR_STOP on
-- Precondition: audit role membership, ownership, inherited/default and PUBLIC grants first.
BEGIN;
SET LOCAL search_path = pg_catalog;
GRANT USAGE ON SCHEMA :"namespace" TO it_notifier_api, it_notifier_worker;
GRANT SELECT (id,monitor_host,enabled) ON :"namespace".environments TO it_notifier_api, it_notifier_worker;
GRANT SELECT (id,enabled,source_type,last_success_at) ON :"namespace".monitoring_sources
  TO it_notifier_api, it_notifier_worker;
GRANT SELECT (availability) ON :"namespace".monitoring_sources TO it_notifier_api;
GRANT SELECT (environment_id,id,source_id,enabled,target_type,check_method,check_key,
  last_observed_at,last_checked_at,last_known_status) ON :"namespace".services
  TO it_notifier_api, it_notifier_worker;
GRANT SELECT (status,error_code) ON :"namespace".services TO it_notifier_api;
GRANT UPDATE (availability,last_attempt_at,last_success_at,error_code,updated_at)
  ON :"namespace".monitoring_sources TO it_notifier_worker;
GRANT UPDATE (status,last_known_status,last_checked_at,last_observed_at,error_code)
  ON :"namespace".services TO it_notifier_worker;
COMMIT;
