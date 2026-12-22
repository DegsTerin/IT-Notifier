\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
-- Compare the incoming cycle time against the previous source attempt under lock.
GRANT SELECT (last_attempt_at) ON :"namespace".monitoring_sources TO it_notifier_worker;
COMMIT;
