export const pushEvents = [
  'incident.warning', 'incident.critical', 'incident.escalated', 'incident.resolved',
  'source.unavailable', 'source.recovered',
] as const;
export type PushType = typeof pushEvents[number] | 'test';
export const deviceLabels = ['Windows · Edge', 'Windows · Chrome', 'iPhone · Home Screen', 'Web browser'] as const;
export type DeviceLabel = typeof deviceLabels[number];
export interface PushDevice {
  id: string;
  label: DeviceLabel;
  state: 'active' | 'disabled' | 'expired';
}
export interface DeviceSummary extends Omit<PushDevice, 'id'> {
  marker: string;
  current: boolean;
}
export interface BrowserSubscription {
  endpoint: string;
  keys: { auth: string; p256dh: string };
}
// A closed presentation code, never a URL, host, raw measurement or display string.
export const pushIcons = [
  'mysql', 'postgresql', 'sqlserver', 'mongodb', 'docker', 'grafana', 'loki', 'prometheus', 'ubuntu', 'windows', 'wsl', 'hyperv',
  'mysql-exporter','postgresql-exporter','mongodb-exporter','windows-exporter','node-exporter','grafana-api','prometheus-api',
  'windows-gpu','windows-gpu-memory','windows-gpu-integrated','windows-gpu-integrated-memory',
  'docker-host','docker-cpu','docker-memory','docker-disk','docker-traffic-in','docker-traffic-out',
  'windows-cpu','windows-memory','windows-disk','windows-traffic-in','windows-traffic-out',
  'wsl-cpu','wsl-memory','wsl-disk','wsl-traffic-in','wsl-traffic-out',
  'hyperv-cpu','hyperv-memory','hyperv-disk','hyperv-disk-data','hyperv-traffic-in','hyperv-traffic-out',
] as const;
export type PushIcon = typeof pushIcons[number];
export type PushMessage = ({ version: 1 } | { version: 2; icon: PushIcon }) & {
  id: string;
  type: PushType;
  severity: 'WARNING' | 'CRITICAL' | null;
};
export interface DeliveryDetail {
  type: PushType;
  state: 'queued' | 'sending' | 'accepted' | 'cancelled' | 'failed';
  description: string;
}
