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

export interface MonitoringDashboardSnapshot {
  generatedAt: string;
  overallHealth: 'HEALTHY' | 'DEGRADED' | 'CRITICAL' | 'UNAVAILABLE' | 'UNKNOWN' | string;
  metrics: MonitoringMetrics;
  sources: MonitoringSourceStatus[];
  activeAlerts: MonitorAlert[];
  recentEvents: IncidentEvent[];
}

const rawBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').trim();
let configuredBaseUrl = '';
let configurationError: string | null = null;

if (rawBaseUrl) {
  try {
    const parsed = new URL(rawBaseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol) ||
        parsed.username.length > 0 ||
        parsed.password.length > 0) {
      throw new Error('Invalid API URL.');
    }
    configuredBaseUrl = parsed.toString().replace(/\/+$/, '');
  } catch {
    configurationError = 'VITE_API_BASE_URL must be an absolute HTTP(S) URL without credentials.';
  }
}

export const isMonitoringApiConfigured = configuredBaseUrl.length > 0;
export const monitoringApiConfigurationError = configurationError;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function validateSnapshot(value: unknown): MonitoringDashboardSnapshot {
  if (!isRecord(value) ||
      typeof value.generatedAt !== 'string' ||
      typeof value.overallHealth !== 'string' ||
      !isRecord(value.metrics) ||
      !Array.isArray(value.sources) ||
      !Array.isArray(value.activeAlerts) ||
      !Array.isArray(value.recentEvents)) {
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
    if (typeof value.metrics[key] !== 'number' || !Number.isFinite(value.metrics[key])) {
      throw new Error('The monitoring API returned invalid metric values.');
    }
  }

  return value as unknown as MonitoringDashboardSnapshot;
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
    const response = await fetch(
      `${configuredBaseUrl}/api/v1/monitoring/snapshot`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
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
