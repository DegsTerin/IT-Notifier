export type MonitoringStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export type MonitoringServiceKind = 'exporter' | 'database' | 'api' | 'custom';

/**
 * Backend-facing service state.
 *
 * Names match the WPF service labels. IDs are stable keys for the PWA and may
 * be omitted by an adapter that only has the WPF Name value.
 */
export interface MonitoringServiceState {
  id?: string;
  name: string;
  status: MonitoringStatus;
  targetCount: number;
  healthyTargetCount: number;
  isAvailable: boolean;
  detail?: string | null;
  checkedAt?: string | null;
}

/**
 * One environment from the Prometheus monitor_host grouping used by WPF.
 * monitorHost must preserve the exact label value so that the PWA can map
 * backend state to the local environment catalogue.
 */
export interface MonitoringEnvironmentState {
  id?: string;
  monitorHost: string;
  status: MonitoringStatus;
  targetCount: number;
  healthyTargetCount: number;
  services: MonitoringServiceState[];
  detail?: string | null;
  checkedAt?: string | null;
}

export interface MonitoringSnapshot {
  schemaVersion: 1;
  checkedAt: string;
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
