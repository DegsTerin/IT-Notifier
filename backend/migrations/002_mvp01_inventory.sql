\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
INSERT INTO :"namespace".monitoring_sources (id,name,source_type,enabled)
VALUES ('prometheus','Prometheus','prometheus',true);
INSERT INTO :"namespace".environments (id,name,monitor_host,enabled)
VALUES ('ubuntu-wsl2','Ubuntu 24.04 WSL2','Ubuntu 24.04 - WSL2',true);
INSERT INTO :"namespace".services
  (environment_id,id,source_id,name,target_type,check_method,check_key,enabled)
VALUES ('ubuntu-wsl2','node-exporter','prometheus','Linux Exporter','system_service',
        'prometheus_target','wsl-linux-exporter',true);
COMMIT;
