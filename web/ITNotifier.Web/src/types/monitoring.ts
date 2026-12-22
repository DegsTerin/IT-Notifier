export type MonitoringStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export type MonitoringServiceKind = 'exporter' | 'database' | 'api' | 'custom';

export interface MonitoringServiceState {
  id: string;
  name: string;
  status: MonitoringStatus;
  isAvailable: boolean;
  targetType?: 'system_service' | 'database' | 'api';
  coverage?: 'DIRECT' | 'INDIRECT';
  sourceId?: string;
  observedAt?: string | null;
  lastKnownStatus?: MonitoringStatus | null;
  freshness?: 'CURRENT' | 'STALE' | 'MISSING';
  detail?: string | null;
  checkedAt?: string | null;
  errorCode?: string | null;
}

export interface MonitoringEnvironmentState {
  id: string;
  monitorHost: string;
  status: MonitoringStatus;
  targetCount: number;
  directCount: number;
  healthyTargetCount: number;
  services: MonitoringServiceState[];
}

export interface MonitoringSnapshot {
  schemaVersion: 2;
  generatedAt: string;
  checkedAt: string | null;
  sources: Array<{
    id: 'prometheus' | 'prometheus-health' | 'grafana-health';
    availability: 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN';
    lastSuccessAt: string | null;
    errorCode: string | null;
  }>;
  environments: MonitoringEnvironmentState[];
}

export interface ConfiguredService {
  id: string;
  name: string;
  kind: MonitoringServiceKind;
  brandIcon?: 'docker' | 'grafana' | 'mongodb' | 'mysql' | 'postgresql' | 'prometheus' | 'sqlserver' | 'ubuntu' | 'windows';
}

export interface MonitoredEnvironmentDefinition {
  id: string;
  monitorHost: string;
  platform: string;
  role: string;
  platformIcon: 'hyperv' | 'wsl' | 'windows' | 'docker';
  system: string;
  systemDetail: string;
  tag: string;
  tagTone: string;
  services: readonly ConfiguredService[];
}

export type EnvironmentCardService = MonitoringServiceState & { brandIcon?: 'docker' | 'grafana' | 'mongodb' | 'mysql' | 'postgresql' | 'prometheus' | 'sqlserver' | 'ubuntu' | 'windows' };

export interface EnvironmentCardModel extends Omit<MonitoredEnvironmentDefinition, 'services'> {
  status: MonitoringStatus;
  statusDetail: string;
  services: EnvironmentCardService[];
}
