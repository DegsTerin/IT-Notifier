import type { MonitoredEnvironmentDefinition } from '../types/monitoring';

/**
 * The expected local lab topology and the service rows shown by the WPF
 * Infrastructure footprint cards.
 *
 * Additional Prometheus services returned by the backend are retained by the
 * adapter, so this catalogue does not limit future custom monitoring jobs.
 */
export const MONITORED_ENVIRONMENTS: readonly MonitoredEnvironmentDefinition[] = [
  {
    id: 'ubuntu-hyperv',
    monitorHost: 'Ubuntu Server - Hyper-V',
    platform: 'Hyper-V',
    role: 'Virtual machine host',
    platformIcon: 'hyperv',
    system: 'Ubuntu Server 24.04.5',
    systemDetail: 'Linux node · Linux Exporter',
    tag: 'HYPER-V / LINUX VM',
    tagTone: 'hyperv-tag',
    services: [
      { id: 'node-exporter', name: 'Linux Exporter', kind: 'exporter', brandIcon: 'prometheus' },
      { id: 'mysql', name: 'MySQL', kind: 'database', brandIcon: 'mysql' },
      { id: 'mysql-exporter', name: 'MySQL Exporter', kind: 'exporter', brandIcon: 'prometheus' },
    ],
  },
  {
    id: 'ubuntu-wsl2',
    monitorHost: 'Ubuntu 24.04 - WSL2',
    platform: 'WSL 2',
    role: 'Monitoring control plane',
    platformIcon: 'wsl',
    system: 'Ubuntu 24.04.5',
    systemDetail: 'Prometheus · Grafana · Loki · Linux Exporter',
    tag: 'METRICS / ALERTING',
    tagTone: 'wsl-tag',
    services: [
      { id: 'grafana-api', name: 'Grafana API', kind: 'api', brandIcon: 'grafana' },
      // Keep the WSL2 exporter visible even before the backend reports its live state.
      { id: 'node-exporter', name: 'Linux Exporter', kind: 'exporter', brandIcon: 'prometheus' },
      { id: 'postgresql', name: 'PostgreSQL', kind: 'database', brandIcon: 'postgresql' },
      { id: 'postgresql-exporter', name: 'PostgreSQL Exporter', kind: 'exporter', brandIcon: 'prometheus' },
      { id: 'prometheus-api', name: 'Prometheus API', kind: 'api', brandIcon: 'prometheus' },
    ],
  },
  {
    id: 'windows-notebook',
    monitorHost: 'Windows 11 - Notebook',
    platform: 'Windows 11 Enterprise',
    role: 'Physical host',
    platformIcon: 'windows',
    system: 'Windows Exporter 0.32.1',
    systemDetail: 'Host metrics · TCP 9182',
    tag: 'WINDOWS HOST',
    tagTone: 'windows-tag',
    services: [
      { id: 'mssql-server', name: 'Microsoft SQL Server', kind: 'database', brandIcon: 'sqlserver' },
      { id: 'windows-exporter', name: 'Windows Exporter', kind: 'exporter', brandIcon: 'prometheus' },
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
      { id: 'docker-engine', name: 'Docker Engine Metrics', kind: 'exporter', brandIcon: 'prometheus' },
      { id: 'mongodb-exporter', name: 'MongoDB Exporter', kind: 'exporter', brandIcon: 'prometheus' },
      { id: 'mongodb', name: 'MongoDB', kind: 'database', brandIcon: 'mongodb' },
    ],
  },
];
