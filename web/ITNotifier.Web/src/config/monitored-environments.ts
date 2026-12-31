import type { MonitoredEnvironmentDefinition } from '../types/monitoring';

// Display aliases only. Keep the source inventory and Prometheus selectors unchanged.
const windowsPlatform = 'Windows Server 2025';
const nodeExporter = 'Prometheus Node Exporter';
export const monitoringLabels = {
  grafana: 'Grafana Server',
  prometheus: 'Prometheus Server',
  loki: 'Grafana Loki',
  nodeExporter: `Ubuntu · ${nodeExporter}`,
};
export const lokiService = {
  id: 'loki', name: monitoringLabels.loki, kind: 'api', brandIcon: 'loki', description: 'Centralised logging · Readiness',
} as const;
export const databaseLabels = {
  mysql: 'MySQL Community Server',
  postgresql: 'PostgreSQL',
  'mssql-server': 'Microsoft SQL Server 2025',
  mongodb: 'MongoDB Community Server',
};

// Older journals and the private feed also contain the original labels.
export function displayLabel(value: string) {
  return value.replaceAll('Windows 11 - Notebook', windowsPlatform)
    .replace(/\bLinux Exporter\b/g, monitoringLabels.nodeExporter)
    .replace(/\bGrafana API\b/g, monitoringLabels.grafana)
    .replace(/\bPrometheus API\b/g, monitoringLabels.prometheus)
    .replace(/\bMicrosoft SQL Server\b(?: 2025 Standard Developer Edition \(\d+(?:\.\d+){3}\)|(?! (?:\d|Standard|Exporter)))/g, databaseLabels['mssql-server'])
    .replace(/\bMySQL\b(?! (?:\d|Community|Exporter))/g, databaseLabels.mysql)
    .replace(/\bPostgreSQL\b(?! (?:\d|Exporter))/g, databaseLabels.postgresql)
    .replace(/\bMongoDB\b(?! (?:\d|Community|Exporter))/g, databaseLabels.mongodb);
}

// Public catalogue. Snapshot V2 matches by environment and service ID only.
export const MONITORED_ENVIRONMENTS: readonly MonitoredEnvironmentDefinition[] = [
  {
    id: 'ubuntu-hyperv',
    monitorHost: 'Ubuntu Server - Hyper-V',
    platform: 'Hyper-V',
    role: 'On-demand virtual machine',
    platformIcon: 'hyperv',
    system: 'Ubuntu Server 24.04.5',
    systemDetail: `${nodeExporter} · Linux system metrics`,
    tag: 'HYPER-V / LINUX VM',
    tagTone: 'hyperv-tag',
    services: [
      { id: 'node-exporter', name: monitoringLabels.nodeExporter, description: 'Ubuntu system metrics', kind: 'exporter', brandIcon: 'ubuntu' },
      { id: 'mysql', name: databaseLabels.mysql, kind: 'database', brandIcon: 'mysql' },
      { id: 'mysql-exporter', name: 'MySQL Exporter', kind: 'exporter', brandIcon: 'mysql' },
    ],
  },
  {
    id: 'ubuntu-wsl2',
    monitorHost: 'Ubuntu 24.04 - WSL2',
    platform: 'WSL 2',
    role: 'Monitoring control plane',
    platformIcon: 'wsl',
    system: 'Ubuntu 24.04.5',
    systemDetail: `${monitoringLabels.grafana} · ${monitoringLabels.prometheus} · ${nodeExporter}`,
    logging: 'loki',
    tag: 'METRICS / ALERTING',
    tagTone: 'wsl-tag',
    services: [
      { id: 'grafana-api', name: monitoringLabels.grafana, description: 'Dashboards and visualisation', kind: 'api', brandIcon: 'grafana' },
      // Keep the WSL2 exporter visible even before the backend reports its live state.
      { id: 'node-exporter', name: monitoringLabels.nodeExporter, description: 'Ubuntu system metrics', kind: 'exporter', brandIcon: 'ubuntu' },
      { id: 'postgresql', name: databaseLabels.postgresql, kind: 'database', brandIcon: 'postgresql' },
      { id: 'postgresql-exporter', name: 'PostgreSQL Exporter', kind: 'exporter', brandIcon: 'postgresql' },
      { id: 'prometheus-api', name: monitoringLabels.prometheus, description: 'Metrics and monitoring', kind: 'api', brandIcon: 'prometheus' },
    ],
  },
  {
    id: 'windows-notebook',
    monitorHost: 'Windows 11 - Notebook',
    platform: windowsPlatform,
    role: 'Physical host',
    platformIcon: 'windows',
    system: 'Windows Exporter 0.32.1',
    systemDetail: 'Host metrics · TCP 9182',
    tag: 'WINDOWS HOST',
    tagTone: 'windows-tag',
    services: [
      { id: 'mssql-server', name: databaseLabels['mssql-server'], kind: 'database', brandIcon: 'sqlserver' },
      { id: 'windows-exporter', name: 'Windows Exporter', kind: 'exporter', brandIcon: 'windows' },
    ],
  },
  {
    id: 'docker-desktop',
    monitorHost: 'Docker Desktop',
    platform: 'Docker',
    role: 'Container platform',
    platformIcon: 'docker',
    system: 'Docker Engine (Linux)',
    systemDetail: 'Container runtime · Docker daemon metrics',
    tag: 'DOCKER ENGINE',
    tagTone: 'docker-tag',
    services: [
      { id: 'docker-engine', name: 'Docker Engine Metrics', kind: 'exporter', brandIcon: 'docker' },
      { id: 'mongodb-exporter', name: 'MongoDB Exporter', kind: 'exporter', brandIcon: 'mongodb' },
      { id: 'mongodb', name: databaseLabels.mongodb, kind: 'database', brandIcon: 'mongodb' },
    ],
  },
];
