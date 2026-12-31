import { displayLabel, lokiService, MONITORED_ENVIRONMENTS } from './config/monitored-environments';
import type { ConfiguredService } from './types/monitoring';
import type { Check } from './services/use-incidents';
import type { ReactNode } from 'react';

// Only catalogue entries may select an asset. Journal text never becomes a URL.
const icons = new Map<string, ConfiguredService['brandIcon']>([
  ['source/prometheus', 'prometheus'],
  ['source/prometheus-health', 'prometheus'],
  ['source/grafana-health', 'grafana'],
]);
const byName = new Map<string, ConfiguredService['brandIcon']>();
for (const environment of MONITORED_ENVIRONMENTS) {
  const services = environment.logging ? [...environment.services, lokiService] : environment.services;
  for (const service of services) {
    icons.set(environment.id + '/' + service.id, service.brandIcon);
    byName.set(service.name, service.brandIcon);
  }
}

export function CheckIcon({ row, fallback }: { row: Check; fallback?: ReactNode }) {
  const icon = row.key ? icons.get(row.key) : byName.get(displayLabel(row.name));
  return icon ? <img className="service-brand" src={`${import.meta.env.BASE_URL}brands/${icon}.svg`} alt="" /> : fallback;
}
