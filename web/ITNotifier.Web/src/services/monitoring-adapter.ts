import { lokiService, MONITORED_ENVIRONMENTS } from '../config/monitored-environments';
import { isLokiPreview } from './monitoring-client';
import type {
  EnvironmentCardModel,
  MonitoringSnapshot,
  MonitoringStatus,
} from '../types/monitoring';

export function buildEnvironmentCards(snapshot: MonitoringSnapshot | null): EnvironmentCardModel[] {
  return MONITORED_ENVIRONMENTS.map(definition => {
    const env = snapshot?.environments.find(item => item.id === definition.id);
    const monitorLoki = definition.logging === 'loki' && isLokiPreview();
    const catalogue = monitorLoki ? [...definition.services, lokiService] : definition.services;
    const services = catalogue.map(service => {
      const live = env?.services.find(row => row.id === service.id);
      return { ...service, status: 'UNKNOWN' as const, isAvailable: false, ...live, name:service.name };
    }).sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
    const count = (state: MonitoringStatus) => services.filter(s => s.status === state).length;
    const statusDetail = env
      ? `${env.directCount}/${env.targetCount} direct \u00b7 ${count('UP')} up \u00b7 ${count('DOWN')} down \u00b7 ${count('DEGRADED')} degraded \u00b7 ${count('UNKNOWN')} unknown`
      : 'No monitoring data';
    return { ...definition, logging: monitorLoki ? undefined : definition.logging, status: 'UNKNOWN', statusDetail, services };
  });
}

export function statusTone(status: MonitoringStatus): string {
  switch (status) {
    case 'UP':
      return 'healthy';
    case 'DEGRADED':
      return 'warning';
    case 'DOWN':
      return 'critical';
    default:
      return 'unknown';
  }
}
