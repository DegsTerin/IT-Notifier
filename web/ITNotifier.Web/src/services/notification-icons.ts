import { MONITORED_ENVIRONMENTS, displayLabel } from '../config/monitored-environments';
import type { Entry } from './use-incidents';

export const notificationBrands = {
  loki: 'Grafana Loki', mysql: 'MySQL', postgresql: 'PostgreSQL', sqlserver: 'Microsoft SQL Server', mongodb: 'MongoDB',
  docker: 'Docker', grafana: 'Grafana', prometheus: 'Prometheus', ubuntu: 'Ubuntu',
  windows: 'Windows', wsl: 'WSL 2', hyperv: 'Hyper-V',
};
export type NotificationBrand = keyof typeof notificationBrands;
export type IconTheme = 'light' | 'dark';
export interface Subject { brand:NotificationBrand; label:string; resource?:boolean }

const resources = new Map([
  ['Dedicated GPU usage','Dedicated GPU usage'], ['Dedicated GPU memory','Dedicated GPU memory'],
  ['Integrated GPU usage','Integrated GPU usage'], ['Integrated GPU memory','Integrated GPU memory'],
  ['Disk usage','Disk usage'], ['CPU usage','CPU usage'], ['Memory usage','Memory usage'], ['Inbound traffic','Inbound traffic'],
  ['Outbound traffic','Outbound traffic'], ['Disk /','Disk usage'], ['Disk /data','Data disk usage'], ['Disk C:','Disk usage'],
]);

// Use the row only for lookup. Names, measurements and hosts from a feed never become banner text.
export function alertSubject(row: Entry): Subject | undefined {
  const source = row.key?.startsWith('source/') ? row.key.slice(7) : row.host === 'Monitoring source' ? row.name : '';
  if (source) {
    if (source === 'grafana-health') return {brand:'grafana',label:'Grafana'};
    if (source === 'prometheus' || source === 'prometheus-health') return {brand:'prometheus',label:'Prometheus'};
    return;
  }
  const env = MONITORED_ENVIRONMENTS.find(e => row.key ? row.key.startsWith(e.id+'/') : e.monitorHost === row.host);
  if (!env) return;
  const service = env.services.find(s => row.key ? row.key === env.id+'/'+s.id : s.name === displayLabel(row.name));
  if (service?.brandIcon) return {brand:service.brandIcon,label:service.name};
  const metric = !row.key && resources.get(row.name);
  if (metric) return {brand:env.platformIcon,label:metric,resource:true};
}

export function notificationImage(brand: NotificationBrand, theme: IconTheme) {
  return 'notifications/' + (theme === 'dark' ? 'dark/' : '') + brand + '.png';
}

export function notificationIcons(scope: string, brand?: NotificationBrand, theme: IconTheme = 'light') {
  const badge = new URL('pwa-192x192.png', scope).href;
  const icon = brand && Object.hasOwn(notificationBrands, brand)
    ? new URL(notificationImage(brand, theme), scope).href : badge;
  return { icon, badge };
}
