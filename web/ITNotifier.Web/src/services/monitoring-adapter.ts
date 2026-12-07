import { MONITORED_ENVIRONMENTS } from '../config/monitored-environments';
import type {
  EnvironmentCardModel,
  MonitoringEnvironmentState,
  MonitoringServiceState,
  MonitoringSnapshot,
  MonitoringStatus,
} from '../types/monitoring';

function normaliseKey(value: string): string {
  return value.trim().toLocaleLowerCase('en-GB').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function findEnvironmentState(
  snapshot: MonitoringSnapshot | null,
  environmentId: string,
  monitorHost: string,
): MonitoringEnvironmentState | undefined {
  return snapshot?.environments.find((environment) =>
    environment.id === environmentId ||
    environment.monitorHost.localeCompare(monitorHost, undefined, { sensitivity: 'accent' }) === 0,
  );
}

function findServiceState(
  environment: MonitoringEnvironmentState | undefined,
  serviceId: string,
  serviceName: string,
): MonitoringServiceState | undefined {
  return environment?.services.find((service) =>
    service.id === serviceId ||
    service.name.localeCompare(serviceName, undefined, { sensitivity: 'accent' }) === 0,
  );
}

function makeUnknownService(id: string, name: string): MonitoringServiceState {
  return {
    id,
    name,
    status: 'UNKNOWN',
    targetCount: 0,
    healthyTargetCount: 0,
    isAvailable: false,
    detail: 'Waiting for backend configuration.',
  };
}

/**
 * Merge the WPF-aligned local service catalogue with the latest backend
 * snapshot. Expected services remain visible as UNKNOWN until they are
 * reported. Extra services from Prometheus configuration are appended.
 */
export function buildEnvironmentCards(
  snapshot: MonitoringSnapshot | null,
): EnvironmentCardModel[] {
  return MONITORED_ENVIRONMENTS.map((definition) => {
    const liveEnvironment = findEnvironmentState(
      snapshot,
      definition.id,
      definition.monitorHost,
    );

    const configuredServices = definition.services.map((service) =>
      {
        ...(findServiceState(liveEnvironment, service.id, service.name) ??
          makeUnknownService(service.id, service.name)),
        brandIcon: service.brandIcon,
      },
    );

    const configuredIds = new Set(configuredServices.map((service) =>
      service.id ?? normaliseKey(service.name),
    ));
    const configuredNames = new Set(configuredServices.map((service) =>
      normaliseKey(service.name),
    ));

    const additionalServices = (liveEnvironment?.services ?? [])
      .filter((service) =>
        !configuredIds.has(service.id ?? normaliseKey(service.name)) &&
        !configuredNames.has(normaliseKey(service.name)),
      );

    const status: MonitoringStatus = liveEnvironment?.status ?? 'UNKNOWN';
    const statusDetail = liveEnvironment?.detail ??
      (liveEnvironment
        ? `${definition.monitorHost} · ${liveEnvironment.healthyTargetCount}/${liveEnvironment.targetCount} targets responding`
        : 'Waiting for backend configuration.');

    return {
      ...definition,
      status,
      statusDetail,
      services: [...configuredServices, ...additionalServices].sort((left, right) =>
        left.name.localeCompare(right.name, 'en-GB', { sensitivity: 'base', numeric: true }),
      ),
    };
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
