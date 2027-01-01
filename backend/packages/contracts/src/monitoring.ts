export type Status = 'UP' | 'DOWN' | 'DEGRADED' | 'UNKNOWN';
export type Availability = 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN';
export const failures = [
  'SOURCE_TIMEOUT', 'SOURCE_UNAVAILABLE', 'SOURCE_INVALID', 'TARGET_MISSING',
  'TARGET_AMBIGUOUS', 'SCRAPE_FAILED', 'SIGNAL_STALE', 'SIGNAL_INVALID', 'WORKER_STALE',
  'DEPENDENCY_FAILED', 'SIGNAL_UNVERIFIED', 'COLLECTOR_FAILED', 'METRIC_MISSING',
  'QUERY_FAILED', 'HEALTH_FAILED', 'CONNECTION_FAILED',
] as const;
export type Failure = typeof failures[number];
export const hosts = {
  'ubuntu-wsl2': 'Ubuntu 24.04 - WSL2',
  'ubuntu-hyperv': 'Ubuntu Server - Hyper-V',
  'windows-notebook': 'Windows 11 - Notebook',
  'docker-desktop': 'Docker Desktop',
} as const;
export const sources = ['prometheus', 'prometheus-health', 'grafana-health'] as const;
export type Source = typeof sources[number];
export type Environment = keyof typeof hosts;
export type Definition = {
  environment: Environment;
  id: string;
  name: string;
  type: 'system_service' | 'database' | 'api';
  source: Source;
  method: 'prometheus_target' | 'prometheus_metric' | 'http_health';
  key: string;
  coverage: 'DIRECT' | 'INDIRECT';
};

function service(environment: Environment, id: string, name: string, key: string,
  type: Definition['type'] = 'system_service', source: Source = 'prometheus'): Definition {
  return Object.freeze({
    environment, id, name, key, type, source,
    method: type === 'api' ? 'http_health' : type === 'database' ? 'prometheus_metric' : 'prometheus_target',
    coverage: type === 'database' && id !== 'postgresql' ? 'INDIRECT' : 'DIRECT',
  });
}

export const catalogue = Object.freeze([
  service('ubuntu-wsl2', 'node-exporter', 'Linux Exporter', 'wsl-linux-exporter'),
  service('ubuntu-wsl2', 'postgresql-exporter', 'PostgreSQL Exporter', 'pg-exporter'),
  service('ubuntu-wsl2', 'postgresql', 'PostgreSQL', 'pg-connectivity', 'database'),
  service('ubuntu-wsl2', 'prometheus-api', 'Prometheus API', 'prometheus-ready', 'api', 'prometheus-health'),
  service('ubuntu-wsl2', 'grafana-api', 'Grafana API', 'grafana-health', 'api', 'grafana-health'),
  service('ubuntu-hyperv', 'node-exporter', 'Linux Exporter', 'hyperv-linux-exporter'),
  service('ubuntu-hyperv', 'mysql-exporter', 'MySQL Exporter', 'mysql-exporter'),
  service('ubuntu-hyperv', 'mysql', 'MySQL', 'mysql-connectivity', 'database'),
  service('windows-notebook', 'windows-exporter', 'Windows Exporter', 'windows-exporter'),
  service('windows-notebook', 'mssql-server', 'Microsoft SQL Server', 'mssql-connectivity', 'database'),
  service('docker-desktop', 'docker-engine', 'Docker Engine Metrics', 'docker-metrics'),
  service('docker-desktop', 'mongodb-exporter', 'MongoDB Exporter', 'mongodb-exporter'),
  service('docker-desktop', 'mongodb', 'MongoDB', 'mongodb-connectivity', 'database'),
]);

// V2 can gain connectivity checks without changing the pinned incident inventories.
export const databaseSignals = Object.freeze({
  'pg-connectivity': Object.freeze({ owner: 'pg-exporter', metric: 'pg_up' }),
  'mysql-connectivity': Object.freeze({ owner: 'mysql-exporter', metric: 'mysql_up' }),
  'mongodb-connectivity': Object.freeze({ owner: 'mongodb-exporter', metric: 'mongodb_up' }),
  'mssql-connectivity': Object.freeze({ owner: 'windows-exporter', metric: 'it_notifier_mssql_up' }),
});
export const snapshotCatalogue = Object.freeze(catalogue.map(d =>
  Object.hasOwn(databaseSignals, d.key) ? Object.freeze({ ...d, coverage: 'DIRECT' as const }) : d));

export interface Observation {
  availability: Availability;
  status: Status;
  checkedAt: string;
  observedAt: string | null;
  errorCode: Failure | null;
}
export type Cycle = Record<string, Observation>;
export interface RecordState extends Omit<Observation, 'checkedAt'> {
  checkedAt: string | null;
  lastSuccessAt: string | null;
  lastKnownStatus: Exclude<Status, 'UNKNOWN'> | null;
}
export type Stored = Record<string, RecordState>;
export interface Snapshot {
  schemaVersion: 2;
  generatedAt: string;
  checkedAt: string | null;
  sources: Array<{ id: Source; availability: Availability; lastSuccessAt: string | null; errorCode: Failure | null }>;
  environments: Array<{
    id: Environment; monitorHost: string; status: 'UNKNOWN';
    targetCount: number; healthyTargetCount: number; directCount: number;
    services: Array<{
      id: string; name: string; targetType: Definition['type']; sourceId: Source; coverage: Definition['coverage'];
      status: Status; lastKnownStatus: RecordState['lastKnownStatus']; isAvailable: boolean;
      observedAt: string | null; checkedAt: string | null;
      freshness: 'CURRENT' | 'STALE' | 'MISSING'; errorCode: Failure | null;
    }>;
  }>;
}
