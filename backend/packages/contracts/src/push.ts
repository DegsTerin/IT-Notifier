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
export interface PushMessage {
  version: 1;
  id: string;
  type: PushType;
  severity: 'WARNING' | 'CRITICAL' | null;
}
export interface DeliveryDetail {
  type: PushType;
  state: 'queued' | 'sending' | 'accepted' | 'cancelled' | 'failed';
  description: string;
}
