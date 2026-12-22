\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
ALTER TABLE :"namespace".monitoring_sources
  DROP CONSTRAINT monitoring_sources_source_type_check,
  ADD CONSTRAINT monitoring_sources_source_type_check CHECK (source_type IN ('prometheus','http_health'));
ALTER TABLE :"namespace".services
  DROP CONSTRAINT services_check_method_check,
  ADD CONSTRAINT services_check_method_check CHECK (check_method IN ('prometheus_target','prometheus_metric','http_health')),
  DROP CONSTRAINT services_error_code_check,
  ADD CONSTRAINT services_error_code_check CHECK (error_code IN ('SOURCE_TIMEOUT','SOURCE_UNAVAILABLE','SOURCE_INVALID',
    'TARGET_MISSING','TARGET_AMBIGUOUS','SCRAPE_FAILED','SIGNAL_STALE','SIGNAL_INVALID',
    'DEPENDENCY_FAILED','SIGNAL_UNVERIFIED','COLLECTOR_FAILED','METRIC_MISSING',
    'QUERY_FAILED','HEALTH_FAILED','CONNECTION_FAILED'));
COMMIT;
