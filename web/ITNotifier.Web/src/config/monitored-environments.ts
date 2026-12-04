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
    systemDetail: 'Linux node · Node Exporter',
    tag: 'HYPER-V / LINUX VM',
    tagTone: 'hyperv-tag',
    services: [
      { id: 'node-exporter', name: 'Node Exporter', kind: 'exporter' },
      { id: 'postgresql-exporter', name: 'PostgreSQL Exporter', kind: 'exporter' },
      { id: 'postgresql', name: 'PostgreSQL', kind: 'database' },
    ],
  },
  {
    id: 'ubuntu-wsl2',
    monitorHost: 'Ubuntu 24.04 - WSL2',
    platform: 'WSL 2',
    role: 'Monitoring control plane',
    platformIcon: 'wsl',
    system: 'Ubuntu 24.04.5',
    systemDetail: 'Prometheus · Grafana · Loki',
    tag: 'METRICS / ALERTING',
    tagTone: 'wsl-tag',
    services: [
      { id: 'node-exporter', name: 'Node Exporter', kind: 'exporter' },
      { id: 'mysql-exporter', name: 'MySQL Exporter', kind: 'exporter' },
      { id: 'mysql', name: 'MySQL', kind: 'database' },
      { id: 'prometheus-api', name: 'Prometheus API', kind: 'api' },
      { id: 'grafana-api', name: 'Grafana API', kind: 'api' },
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
      { id: 'windows-exporter', name: 'Windows Exporter', kind: 'exporter' },
      { id: 'mssql-server', name: 'Microsoft SQL Server', kind: 'database' },
    ],
  },
];
