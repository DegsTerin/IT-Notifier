import { isTauri } from '@tauri-apps/api/core';
import { getAccessToken, isOidcConfigured } from '../auth/oidc';

export type ApiConnectionState = 'not-configured' | 'connecting' | 'connected' | 'unavailable';

export interface MonitoringMetrics {
  activeAlertCount: number;
  criticalAlertCount: number;
  warningAlertCount: number;
  informationAlertCount: number;
  eventsToday: number;
}

export interface MonitoringSourceStatus {
  name: string;
  isAvailable: boolean;
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export interface MonitoredServiceStatus {
  name: string;
  targetCount: number;
  healthyTargetCount: number;
  isAvailable: boolean;
  status: 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN' | string;
}

export interface MonitoredEnvironmentStatus {
  name: string;
  targetCount: number;
  healthyTargetCount: number;
  services: MonitoredServiceStatus[];
  isOnline: boolean;
  isHealthy: boolean;
  isDegraded: boolean;
  unhealthyTargetCount: number;
}

export interface MonitoringInventorySnapshot {
  isAvailable: boolean;
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  lastError: string | null;
  environments: MonitoredEnvironmentStatus[];
  onlineCount: number;
  totalCount: number;
  unhealthyTargetCount: number;
}

export interface MonitorAlert {
  fingerprint: string;
  title: string;
  severity: 'Critical' | 'Warning' | 'Information' | string;
  state: string;
  host: string;
  summary: string;
  startsAt: string;
  source: string;
  isSuppressed: boolean;
}

export interface IncidentEvent {
  eventKey: string;
  fingerprint: string;
  source: string;
  title: string;
  severity: 'Critical' | 'Warning' | 'Information' | string;
  transition: string;
  host: string;
  summary: string;
  startsAt: string;
  occurredAt: string;
}

export interface IncidentHistoryPage {
  items: IncidentEvent[];
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface SourceHealthEvent {
  eventKey: string;
  source: string;
  transition: 'Unavailable' | 'Recovered' | string;
  severity: 'Warning' | 'Information' | string;
  message: string;
  occurredAt: string;
}


export interface MonitoringDashboardSnapshot {
  generatedAt: string;
  overallHealth: 'HEALTHY' | 'DEGRADED' | 'CRITICAL' | 'UNAVAILABLE' | 'UNKNOWN' | string;
  metrics: MonitoringMetrics;
  sources: MonitoringSourceStatus[];
  inventory: MonitoringInventorySnapshot;
  activeAlerts: MonitorAlert[];
  recentEvents: IncidentEvent[];
  recentSourceEvents: SourceHealthEvent[];
}

let desktopApiBaseUrl = '';
if (isTauri()) {
  try {
    desktopApiBaseUrl = (window.localStorage.getItem('itnotifier.apiBaseUrl') ?? '').trim();
  } catch {
    desktopApiBaseUrl = '';
  }
}
const rawBaseUrl = desktopApiBaseUrl || (import.meta.env.VITE_API_BASE_URL ?? '').trim();
let configuredBaseUrl = '';
let configurationError: string | null = null;

if (rawBaseUrl) {
  try {
    const parsed = new URL(rawBaseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol) ||
        parsed.username.length > 0 ||
        parsed.password.length > 0) {
      throw new Error('The API base URL must be an absolute HTTP(S) origin without credentials or a path.');
    }

    const isLoopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname) ||
      parsed.hostname.endsWith('.localhost');

    if (!isLoopback && parsed.protocol !== 'https:') {
      configurationError = 'Remote monitoring APIs must use HTTPS.';
    } else if (!isLoopback && !isOidcConfigured) {
      configurationError = 'Remote monitoring APIs require OpenID Connect configuration.';
    } else {
      configuredBaseUrl = parsed.toString().replace(/\/+$/, '');
    }
  } catch {
    configurationError = 'The API base URL must be an absolute HTTP(S) origin without credentials or a path.';
  }
}

export const isMonitoringApiConfigured = configuredBaseUrl.length > 0;
export const monitoringApiConfigurationError = configurationError;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateSnapshot(value: unknown): MonitoringDashboardSnapshot {
  if (!isRecord(value) ||
      typeof value.generatedAt !== 'string' ||
      typeof value.overallHealth !== 'string' ||
      !isRecord(value.metrics) ||
      !isRecord(value.inventory) ||
      !Array.isArray(value.sources) ||
      !Array.isArray(value.activeAlerts) ||
      !Array.isArray(value.recentEvents) ||
      !Array.isArray(value.inventory.environments)) {
    throw new Error('The monitoring API returned an invalid dashboard response.');
  }

  const metricKeys = [
    'activeAlertCount',
    'criticalAlertCount',
    'warningAlertCount',
    'informationAlertCount',
    'eventsToday',
  ] as const;

  for (const key of metricKeys) {
    if (!isFiniteNumber(value.metrics[key])) {
      throw new Error('The monitoring API returned invalid metric values.');
    }
  }

  if (typeof value.inventory.isAvailable !== 'boolean' ||
      typeof value.inventory.lastAttemptAt !== 'string' ||
      !isFiniteNumber(value.inventory.onlineCount) ||
      !isFiniteNumber(value.inventory.totalCount) ||
      !isFiniteNumber(value.inventory.unhealthyTargetCount) ||
      (value.inventory.lastSuccessAt !== null && typeof value.inventory.lastSuccessAt !== 'string') ||
      (value.inventory.lastError !== null && typeof value.inventory.lastError !== 'string')) {
    throw new Error('The monitoring API returned invalid inventory metadata.');
  }

  for (const environment of value.inventory.environments) {
    if (!isRecord(environment) ||
        typeof environment.name !== 'string' ||
        !isFiniteNumber(environment.targetCount) ||
        !isFiniteNumber(environment.healthyTargetCount) ||
        !Array.isArray(environment.services)) {
      throw new Error('The monitoring API returned an invalid environment inventory.');
    }

    for (const service of environment.services) {
      if (!isRecord(service) ||
          typeof service.name !== 'string' ||
          typeof service.status !== 'string' ||
          typeof service.isAvailable !== 'boolean' ||
          !isFiniteNumber(service.targetCount) ||
          !isFiniteNumber(service.healthyTargetCount)) {
        throw new Error('The monitoring API returned an invalid service inventory.');
      }
    }
  }

  const recentSourceEvents = Array.isArray(value.recentSourceEvents)
    ? value.recentSourceEvents
    : [];

  for (const sourceEvent of recentSourceEvents) {
    if (!isRecord(sourceEvent) ||
        typeof sourceEvent.eventKey !== 'string' ||
        typeof sourceEvent.source !== 'string' ||
        typeof sourceEvent.transition !== 'string' ||
        typeof sourceEvent.severity !== 'string' ||
        typeof sourceEvent.message !== 'string' ||
        typeof sourceEvent.occurredAt !== 'string') {
      throw new Error('The monitoring API returned an invalid source health event.');
    }
  }

  return { ...value, recentSourceEvents } as unknown as MonitoringDashboardSnapshot;
}

export async function getMonitoringSnapshot(
  signal?: AbortSignal,
): Promise<MonitoringDashboardSnapshot> {
  if (!isMonitoringApiConfigured) {
    throw new Error('The monitoring API URL is not configured.');
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 8000);
  const abortFromCaller = () => controller.abort();

  signal?.addEventListener('abort', abortFromCaller, { once: true });

  try {
    const accessToken = await getAccessToken();
    if (isOidcConfigured && !accessToken) {
      throw new Error('Sign in to access monitoring data.');
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (accessToken)
      headers.Authorization = `Bearer ${accessToken}`;

    const response = await fetch(
      `${configuredBaseUrl}/api/v1/monitoring/snapshot`,
      {
        method: 'GET',
        headers,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      throw new Error(`Monitoring API returned HTTP ${response.status}.`);
    }

    return validateSnapshot(await response.json());
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}

export async function getIncidentHistory(
  limit = 50,
  offset = 0,
  signal?: AbortSignal,
): Promise<IncidentHistoryPage> {
  if (!isMonitoringApiConfigured)
    throw new Error('The monitoring API URL is not configured.');

  const boundedLimit = Number.isFinite(limit)
    ? Math.max(1, Math.min(200, Math.trunc(limit)))
    : 50;
  const boundedOffset = Number.isFinite(offset)
    ? Math.max(0, Math.min(1_000_000, Math.trunc(offset)))
    : 0;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 8000);
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener('abort', abortFromCaller, { once: true });

  try {
    const accessToken = await getAccessToken();
    if (isOidcConfigured && !accessToken)
      throw new Error('Sign in to access incident history.');

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (accessToken)
      headers.Authorization = `Bearer ${accessToken}`;

    const query = new URLSearchParams({
      limit: String(boundedLimit),
      offset: String(boundedOffset),
    });
    const response = await fetch(
      `${configuredBaseUrl}/api/v1/incidents/history?${query.toString()}`,
      {
        method: 'GET',
        headers,
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      },
    );

    if (!response.ok)
      throw new Error(`Incident history API returned HTTP ${response.status}.`);

    const value: unknown = await response.json();
    if (!isRecord(value) ||
        !Array.isArray(value.items) ||
        value.limit !== boundedLimit ||
        value.offset !== boundedOffset ||
        typeof value.hasMore !== 'boolean') {
      throw new Error('The monitoring API returned an invalid incident history page.');
    }

    const items: IncidentEvent[] = value.items.map((item): IncidentEvent => {
      if (!isRecord(item) ||
          typeof item.eventKey !== 'string' ||
          typeof item.fingerprint !== 'string' ||
          typeof item.source !== 'string' ||
          typeof item.title !== 'string' ||
          typeof item.severity !== 'string' ||
          typeof item.transition !== 'string' ||
          typeof item.host !== 'string' ||
          typeof item.summary !== 'string' ||
          typeof item.startsAt !== 'string' ||
          typeof item.occurredAt !== 'string') {
        throw new Error('The monitoring API returned an invalid incident history event.');
      }
      return item as unknown as IncidentEvent;
    });

    return { items, limit: boundedLimit, offset: boundedOffset, hasMore: value.hasMore };
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}

export interface PushConfiguration {
  enabled: boolean;
  publicKey: string | null;
}

async function pushRequest<T>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  if (!isMonitoringApiConfigured)
    throw new Error('Configure the monitoring API before managing push notifications.');

  const accessToken = await getAccessToken();
  if (isOidcConfigured && !accessToken)
    throw new Error('Sign in before managing push notifications.');

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined)
    headers['Content-Type'] = 'application/json';
  if (accessToken)
    headers.Authorization = `Bearer ${accessToken}`;

  const response = await fetch(`${configuredBaseUrl}/api/v1/push/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    credentials: 'omit',
  });

  if (!response.ok) {
    if (response.status === 503)
      throw new Error('Web Push is not configured on the backend.');
    throw new Error(`Push API returned HTTP ${response.status}.`);
  }

  if (response.status === 204)
    return undefined as T;

  return await response.json() as T;
}

export function getPushConfiguration(): Promise<PushConfiguration> {
  return pushRequest<PushConfiguration>('config');
}

export function getPushSubscriptionCount(): Promise<{ count: number }> {
  return pushRequest<{ count: number }>('subscriptions');
}

export function savePushSubscription(subscription: PushSubscription): Promise<void> {
  const value = subscription.toJSON();
  if (!value.endpoint || !value.keys?.p256dh || !value.keys.auth)
    throw new Error('The browser returned an incomplete push subscription.');

  return pushRequest<void>('subscriptions', 'POST', {
    endpoint: value.endpoint,
    keys: { p256dh: value.keys.p256dh, auth: value.keys.auth },
  });
}

export function deletePushSubscription(endpoint: string): Promise<void> {
  return pushRequest<void>('subscriptions', 'DELETE', { endpoint });
}


export interface PushNotificationPreferences {
  criticalEnabled: boolean;
  warningEnabled: boolean;
  informationEnabled: boolean;
  incidentRecoveryEnabled: boolean;
  sourceHealthEnabled: boolean;
}

export function getPushNotificationPreferences(): Promise<PushNotificationPreferences> {
  return pushRequest<PushNotificationPreferences>('preferences');
}

export function savePushNotificationPreferences(
  preferences: PushNotificationPreferences,
): Promise<void> {
  return pushRequest<void>('preferences', 'PUT', preferences);
}
