\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
INSERT INTO :"namespace".monitoring_sources (id,name,source_type,enabled) VALUES
  ('prometheus-health','Prometheus readiness','http_health',true),
  ('grafana-health','Grafana health','http_health',true);
INSERT INTO :"namespace".environments (id,name,monitor_host,enabled) VALUES
  ('ubuntu-hyperv','Hyper-V','Ubuntu Server - Hyper-V',true),
  ('windows-notebook','Windows','Windows 11 - Notebook',true),
  ('docker-desktop','Docker','Docker Desktop',true);
-- The WSL 2 Linux Exporter and Prometheus source are already in 002.
INSERT INTO :"namespace".services
  (environment_id,id,source_id,name,target_type,check_method,check_key,enabled) VALUES
  ('ubuntu-wsl2','postgresql-exporter','prometheus','PostgreSQL Exporter','system_service','prometheus_target','pg-exporter',true),
  ('ubuntu-wsl2','postgresql','prometheus','PostgreSQL','database','prometheus_metric','pg-connectivity',true),
  ('ubuntu-wsl2','prometheus-api','prometheus-health','Prometheus API','api','http_health','prometheus-ready',true),
  ('ubuntu-wsl2','grafana-api','grafana-health','Grafana API','api','http_health','grafana-health',true),
  ('ubuntu-hyperv','node-exporter','prometheus','Linux Exporter','system_service','prometheus_target','hyperv-linux-exporter',true),
  ('ubuntu-hyperv','mysql-exporter','prometheus','MySQL Exporter','system_service','prometheus_target','mysql-exporter',true),
  ('ubuntu-hyperv','mysql','prometheus','MySQL','database','prometheus_metric','mysql-connectivity',true),
  ('windows-notebook','windows-exporter','prometheus','Windows Exporter','system_service','prometheus_target','windows-exporter',true),
  ('windows-notebook','mssql-server','prometheus','Microsoft SQL Server','database','prometheus_metric','mssql-connectivity',true),
  ('docker-desktop','docker-engine','prometheus','Docker Engine Metrics','system_service','prometheus_target','docker-metrics',true),
  ('docker-desktop','mongodb-exporter','prometheus','MongoDB Exporter','system_service','prometheus_target','mongodb-exporter',true),
  ('docker-desktop','mongodb','prometheus','MongoDB','database','prometheus_metric','mongodb-connectivity',true);
COMMIT;
