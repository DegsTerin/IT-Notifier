import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import PushPreferences from './notifications/PushPreferences';
import TauriDesktopSettings from './notifications/TauriDesktopSettings';
import useDesktopNotifications from './notifications/useDesktopNotifications';
import { isTauri } from '@tauri-apps/api/core';
import {
  getIncidentHistory,
  getMonitoringSnapshot,
  isMonitoringApiConfigured,
  monitoringApiConfigurationError,
  type ApiConnectionState,
  type IncidentEvent,
  type MonitorAlert,
  type MonitoringDashboardSnapshot,
  type MonitoredEnvironmentStatus,
  type MonitoringSourceStatus,
  type SourceHealthEvent,
} from './api/client';

type Page = 'overview' | 'alerts' | 'history' | 'sources' | 'settings';
type Theme = 'system' | 'light' | 'dark';

const navigation: { id: Page; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'alerts', label: 'Active alerts', icon: 'alerts' },
  { id: 'history', label: 'Incident history', icon: 'history' },
  { id: 'sources', label: 'Monitoring APIs', icon: 'sources' },
  { id: 'settings', label: 'Preferences', icon: 'settings' },
];

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const };
  const paths: Record<string, ReactNode> = {
    overview: <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="4" /><rect x="14" y="10" width="7" height="11" /><rect x="3" y="13" width="7" height="8" /></>,
    alerts: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    history: <><path d="M4 5h16M4 12h16M4 19h10" /><path d="M2 5h.01M2 12h.01M2 19h.01" /></>,
    sources: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" /><path d="m4 7.5 8 4.5 8-4.5M12 12v9" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1m0-14.2L17 7M7 17l-2.1 2.1" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2" /></>,
    server: <><rect x="3" y="3" width="18" height="7" rx="1.5" /><rect x="3" y="14" width="18" height="7" rx="1.5" /><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6" /></>,
    monitor: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8m-4-4v4" /></>,
    alert: <><path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4m0 4h.01" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    database: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  };
  return <svg {...common}>{paths[name] ?? paths.overview}</svg>;
}

function Status({ label = 'UNKNOWN', tone = 'unknown' }: { label?: string; tone?: string }) {
  return <span className={`status-badge ${tone}`}><span className="status-dot" />{label}</span>;
}

function Metric({ label, value, caption, tone }: { label: string; value: string; caption: string; tone: string }) {
  return <article className="metric-card"><div className={`metric-accent ${tone}`} /><div className="metric-content"><span className="metric-label">{label}</span><strong className={`metric-value ${tone === 'critical' ? 'critical-value' : ''}`}>{value}</strong><span className="metric-caption">{caption}</span></div></article>;
}

function SourceBrand({ source }: { source: 'prometheus' | 'grafana' }) {
  return <span className={`source-brand ${source}`} aria-hidden="true">{source === 'prometheus' ? 'P' : '◉'}</span>;
}

function EmptyState({ icon, title, description }: { icon: string; title: string; description: string }) {
  return <div className="empty-state"><span className="empty-state-icon"><Icon name={icon} size={23} /></span><strong>{title}</strong><p>{description}</p></div>;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return 'Not available';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Not available'
    : date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

function latestSourceAttempt(snapshot: MonitoringDashboardSnapshot | null): string | null {
  if (!snapshot || snapshot.sources.length === 0) return null;
  return snapshot.sources
    .map(source => source.lastAttemptAt)
    .filter(value => !Number.isNaN(new Date(value).getTime()))
    .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0] ?? null;
}

function severityTone(severity: string): string {
  switch (severity.toLowerCase()) {
    case 'critical': return 'critical';
    case 'warning': return 'warning';
    default: return 'information';
  }
}

function healthTone(health: string): string {
  switch (health.toUpperCase()) {
    case 'HEALTHY': return 'healthy';
    case 'DEGRADED': return 'warning';
    case 'CRITICAL':
    case 'UNAVAILABLE': return 'critical';
    default: return 'unknown';
  }
}

function AlertRow({ alert }: { alert: MonitorAlert }) {
  return <div className="alert-row">
    <span className={`severity-pill ${severityTone(alert.severity)}`}>{alert.severity}</span>
    <div className="alert-row-content">
      <strong>{alert.title}</strong>
      <small>{alert.host} <span>·</span> {alert.source}</small>
      <p>{alert.summary}</p>
    </div>
    <Status label={alert.isSuppressed ? 'SUPPRESSED' : alert.state.toUpperCase()} tone={alert.isSuppressed ? 'information' : severityTone(alert.severity)} />
  </div>;
}

function EventRow({ event }: { event: IncidentEvent }) {
  return <div className="event-row">
    <span className={`event-marker ${severityTone(event.severity)}`} />
    <div className="event-row-content">
      <strong>{event.title}</strong>
      <small>{event.transition} <span>·</span> {event.host} <span>·</span> {event.source}</small>
    </div>
    <time>{formatDate(event.occurredAt)}</time>
  </div>;
}

function SourcePanel({ source, brand }: { source?: MonitoringSourceStatus; brand: 'prometheus' | 'grafana' }) {
  const label = source ? (source.isAvailable ? 'ONLINE' : 'UNAVAILABLE') : 'WAITING';
  const tone = source?.isAvailable ? 'healthy' : source ? 'critical' : 'unknown';
  const title = brand === 'prometheus' ? 'Prometheus' : 'Grafana Alertmanager';
  const description = brand === 'prometheus' ? 'Metrics and alert evaluation' : 'Alert routing and incident state';

  return <article className="detail-panel source-panel">
    <header>
      <div className="source-title"><SourceBrand source={brand} /><span><h2>{title}</h2><p>{description}</p></span></div>
      <Status label={label} tone={tone} />
    </header>
    <span className="field-label">BACKEND CONNECTIVITY</span>
    <div className="source-detail-row"><span>Last attempt</span><strong>{formatDate(source?.lastAttemptAt)}</strong></div>
    <div className="source-detail-row"><span>Last successful poll</span><strong>{formatDate(source?.lastSuccessAt)}</strong></div>
    {source?.lastError && <p className="source-error">{source.lastError}</p>}
    {!source && <p>Source status will appear after the backend completes its first monitoring cycle.</p>}
  </article>;
}

function SourceHealthEventRow({ event }: { event: SourceHealthEvent }) {
  const recovered = event.transition === 'Recovered';

  return <div className="source-health-event">
    <span className={`source-health-dot ${recovered ? 'recovered' : 'unavailable'}`} />
    <div className="source-health-copy">
      <strong>{event.source} {recovered ? 'recovered' : 'became unavailable'}</strong>
      <small>{event.message}</small>
    </div>
    <time>{formatDate(event.occurredAt)}</time>
  </div>;
}

function SqlServerSourcePanel({ source }: { source?: MonitoringSourceStatus }) {
  const label = source ? (source.isAvailable ? 'ONLINE' : 'UNAVAILABLE') : 'WAITING';
  const tone = source?.isAvailable ? 'healthy' : source ? 'critical' : 'unknown';

  return <article className="detail-panel source-panel">
    <header>
      <div className="source-title">
        <span className="platform-mark windows"><Icon name="database" size={20} /></span>
        <span><h2>Microsoft SQL Server</h2><p>Windows Database Engine service</p></span>
      </div>
      <Status label={label} tone={tone} />
    </header>
    <span className="field-label">SERVICE HEALTH</span>
    <div className="source-detail-row"><span>Last attempt</span><strong>{formatDate(source?.lastAttemptAt)}</strong></div>
    <div className="source-detail-row"><span>Last successful poll</span><strong>{formatDate(source?.lastSuccessAt)}</strong></div>
    {source?.lastError && <p className="source-error">{source.lastError}</p>}
    {!source && <p>SQL Server status will appear after the backend completes its first monitoring cycle.</p>}
  </article>;
}

function EnvironmentCard({ environment, stale }: { environment: MonitoredEnvironmentStatus; stale: boolean }) {
  const name = environment.name;
  const lowerName = name.toLowerCase();
  const platform = lowerName.includes('hyper-v')
    ? { title: 'Hyper-V', subtitle: name, tag: 'HYPER-V / LINUX VM', icon: 'monitor', className: 'hyperv' }
    : lowerName.includes('wsl')
      ? { title: 'WSL 2', subtitle: name, tag: 'METRICS / ALERTING', icon: 'server', className: 'wsl' }
      : lowerName.includes('windows')
        ? { title: 'Windows', subtitle: name, tag: 'WINDOWS HOST', icon: 'monitor', className: 'windows' }
        : { title: name, subtitle: 'Prometheus monitored environment', tag: 'MONITORED ENVIRONMENT', icon: 'monitor', className: 'hyperv' };

  const status = stale
    ? 'STALE DATA'
    : environment.isHealthy
      ? 'HEALTHY'
      : environment.isDegraded
        ? 'DEGRADED'
        : environment.isOnline
          ? 'ONLINE'
          : 'DOWN';
  const tone = stale
    ? 'warning'
    : environment.isHealthy
      ? 'healthy'
      : environment.isDegraded
        ? 'warning'
        : environment.isOnline
          ? 'healthy'
          : 'critical';

  return <article className="environment-card">
    <div className="environment-main">
      <div className="environment-title">
        <span className={`platform-mark ${platform.className}`}><Icon name={platform.icon} size={21} /></span>
        <span><strong>{platform.title}</strong><small>{platform.subtitle}</small></span>
      </div>
      <div className="environment-separator" />
      <div className="platform-detail">
        <span className="platform-symbol"><Icon name="server" size={15} /></span>
        <span><strong>{environment.healthyTargetCount} / {environment.targetCount} targets healthy</strong><small>{environment.unhealthyTargetCount} unhealthy targets</small></span>
      </div>
      <span className={`platform-tag ${platform.className}-tag`}>{platform.tag}</span>
      <Status label={status} tone={tone} />
      <small className="environment-detail">{stale ? 'Showing the last successful inventory snapshot' : 'Live Prometheus target inventory'}</small>
    </div>
    <div className="service-list">
      <strong>SERVICES</strong>
      {environment.services.length === 0
        ? <p>No labelled service targets found</p>
        : environment.services.map(service => {
          const serviceTone = service.status === 'UP'
            ? 'healthy'
            : service.status === 'DEGRADED'
              ? 'warning'
              : service.status === 'DOWN'
                ? 'critical'
                : 'unknown';
          return <div className="environment-service" key={service.name}>
            <span>{service.name}</span>
            <Status label={service.status} tone={serviceTone} />
          </div>;
        })}
    </div>
  </article>;
}

const pages: Record<Page, { title: string; subtitle: string }> = {
  overview: { title: 'Infrastructure overview', subtitle: 'Operational health across your monitored environment.' },
  alerts: { title: 'Active alerts', subtitle: 'Current incidents reported by Prometheus and Grafana.' },
  history: { title: 'Incident history', subtitle: 'Recorded firing, escalation and recovery events.' },
  sources: { title: 'Monitoring APIs', subtitle: 'Source connectivity, SQL Server health and availability transitions.' },
  settings: { title: 'Preferences', subtitle: 'Application appearance and incident-history preferences.' },
};

function initialTheme(): Theme {
  const saved = localStorage.getItem('it-notifier-theme');
  return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
}

export default function App() {
  const [page, setPage] = useState<Page>('overview');
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [apiState, setApiState] = useState<ApiConnectionState>(
    isMonitoringApiConfigured ? 'connecting' : 'not-configured',
  );
  const [snapshot, setSnapshot] = useState<MonitoringDashboardSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState('');
  const [historyItems, setHistoryItems] = useState<IncidentEvent[]>([]);
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const requestInFlight = useRef(false);

  useDesktopNotifications(snapshot?.recentEvents, snapshot?.recentSourceEvents);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('it-notifier-theme', theme);
  }, [theme]);

  const refresh = useCallback(async (silent = false, signal?: AbortSignal) => {
    if (!isMonitoringApiConfigured) {
      setApiState('not-configured');
      if (!silent) setNotice(monitoringApiConfigurationError ?? 'Set VITE_API_BASE_URL to connect this PWA to the IT-Notifier API.');
      return;
    }
    if (requestInFlight.current) return;

    requestInFlight.current = true;
    setRefreshing(true);
    try {
      const result = await getMonitoringSnapshot(signal);
      setSnapshot(result);
      setApiState('connected');
      setNotice('');
    } catch {
      if (signal?.aborted) return;
      setApiState('unavailable');
      if (!silent) setNotice('The monitoring API could not be reached. The last successful data, if available, is retained.');
    } finally {
      requestInFlight.current = false;
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isMonitoringApiConfigured) return;
    const controller = new AbortController();
    void refresh(true, controller.signal);
    const interval = window.setInterval(() => void refresh(true, controller.signal), 15000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [refresh]);

  const loadIncidentHistory = useCallback(async (reset = false) => {
    if (!isMonitoringApiConfigured || historyLoading)
      return;

    setHistoryLoading(true);
    setHistoryError('');
    const offset = reset ? 0 : historyOffset;

    try {
      const result = await getIncidentHistory(50, offset);
      setHistoryItems(current => reset ? result.items : [...current, ...result.items]);
      setHistoryOffset(offset + result.items.length);
      setHistoryHasMore(result.hasMore);
      setHistoryLoaded(true);
    } catch (cause) {
      setHistoryError(cause instanceof Error ? cause.message : 'Incident history could not be loaded.');
      setHistoryLoaded(true);
    } finally {
      setHistoryLoading(false);
    }
  }, [historyLoading, historyOffset]);

  useEffect(() => {
    if (page === 'history' && snapshot && !historyLoaded && !historyLoading)
      void loadIncidentHistory(true);
  }, [page, snapshot, historyLoaded, historyLoading, loadIncidentHistory]);

  const mark = import.meta.env.BASE_URL + 'it-notifier-mark.svg';
  const availableSources = snapshot?.sources.filter(source => source.isAvailable).length ?? 0;
  const health = snapshot?.overallHealth ?? 'UNKNOWN';
  const headerTitle = apiState === 'connected'
    ? health
    : apiState === 'not-configured'
      ? 'API endpoint not configured'
      : apiState === 'connecting'
        ? 'Connecting to backend'
        : 'Backend unavailable';
  const headerSubtitle = apiState === 'connected' && snapshot
    ? `${availableSources} of ${snapshot.sources.length} monitoring sources available`
    : apiState === 'unavailable' && snapshot
      ? `Showing last successful snapshot from ${formatDate(snapshot.generatedAt)}`
      : apiState === 'not-configured'
        ? (monitoringApiConfigurationError ?? 'Configure the API URL for local development.')
        : 'Waiting for a successful API response.';
  const headerStatus = apiState === 'connected'
    ? health
    : apiState === 'not-configured'
      ? 'NOT CONFIGURED'
      : apiState === 'connecting'
        ? 'CONNECTING'
        : 'OFFLINE';
  const headerTone = apiState === 'connected'
    ? healthTone(health)
    : apiState === 'unavailable'
      ? 'warning'
      : 'unknown';

  const getSource = (name: string) =>
    snapshot?.sources.find(source => source.name.toLowerCase() === name.toLowerCase());

  const sourceSidebarLabel = (source?: MonitoringSourceStatus) =>
    source ? (source.isAvailable ? 'Online' : 'Unavailable') : 'Waiting';

  const metrics = snapshot?.metrics;
  const inventory = snapshot?.inventory;
  const inventoryStale = Boolean(inventory && !inventory.isAvailable && inventory.lastSuccessAt);
  const activeAlerts = snapshot?.activeAlerts ?? [];
  const recentEvents = snapshot?.recentEvents ?? [];

  const alertEmptyState = !snapshot
    ? apiState === 'not-configured'
      ? <EmptyState icon="database" title="API endpoint not configured" description="Set VITE_API_BASE_URL to load live monitoring data." />
      : <EmptyState icon="alerts" title="Waiting for monitoring data" description="The current alert state cannot be confirmed until the backend responds." />
    : activeAlerts.length === 0
      ? <EmptyState icon="alerts" title="No active alerts" description="The latest successful monitoring snapshot contains no active alerts." />
      : null;

  const historyEmptyState = !snapshot
    ? <EmptyState icon="clock" title="Waiting for incident data" description="Incident activity will appear here when the backend responds." />
    : historyItems.length === 0 && historyLoading
      ? <EmptyState icon="clock" title="Loading incident history" description="Retrieving historical events from PostgreSQL." />
      : historyItems.length === 0
        ? <EmptyState icon="clock" title="No incident events" description="No incident transitions have been recorded." />
        : null;

  return <div className="application-shell">
    <header className="application-toolbar">
      <a className="toolbar-brand" href="#overview" onClick={() => setPage('overview')}>
        <img src={mark} alt="" />
        <span><strong>IT-Notifier</strong><small>INFRASTRUCTURE OPERATIONS</small></span>
      </a>
      <section className="overall-health" aria-label="Overall infrastructure health" aria-live="polite" aria-atomic="true">
        <div className="telemetry-art" aria-hidden="true"><svg viewBox="0 0 280 60"><path d="M0 46h48l30-16h44l32-20h110M32 58h50l30-16h62l32-18h74" /><circle cx="44" cy="42" r="3.5" /><circle cx="120" cy="25" r="3.5" /><circle cx="259" cy="6" r="3.5" /></svg></div>
        <div className="health-copy"><span>OVERALL INFRASTRUCTURE HEALTH</span><strong>{headerTitle}</strong><small>{headerSubtitle}</small></div>
        <Status label={headerStatus} tone={headerTone} />
      </section>
      <div className="toolbar-controls">
        <label className="appearance-control"><span>APPEARANCE</span><select value={theme} onChange={event => setTheme(event.target.value as Theme)}><option value="system">Follow Windows</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
        <button className="primary-button" onClick={() => void refresh(false)} disabled={refreshing} aria-busy={refreshing}><Icon name="refresh" size={17} /><span>{refreshing ? 'Refreshing' : 'Refresh'}</span></button>
      </div>
    </header>

    <div className="application-body">
      <aside className="sidebar">
        <div className="workspace-label"><span>WORKSPACE</span><strong>Local monitoring lab</strong></div>
        <nav className="navigation" aria-label="Main navigation">
          {navigation.map(item => <button key={item.id} className={`navigation-button ${page === item.id ? 'active' : ''}`} onClick={() => setPage(item.id)} aria-current={page === item.id ? 'page' : undefined}>
            <Icon name={item.icon} size={17} /><span>{item.label}</span>{item.id === 'alerts' && <span className="navigation-count">{metrics ? metrics.activeAlertCount : '—'}</span>}
          </button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-divider" />
          <span className="sidebar-heading">MONITORING APIS</span>
          <div className="sidebar-source"><SourceBrand source="prometheus" /><span>Prometheus</span><small>{sourceSidebarLabel(getSource('Prometheus'))}</small></div>
          <div className="sidebar-source"><SourceBrand source="grafana" /><span>Grafana</span><small>{sourceSidebarLabel(getSource('Grafana'))}</small></div>
          <span className="sidebar-heading database-heading">LOCAL INCIDENT STORE</span>
          <p className="database-status">{snapshot ? 'PostgreSQL connected.' : 'Waiting for backend connection.'}</p>
        </div>
      </aside>

      <main className="main-content">
        <header className="page-heading">
          <div><h1>{pages[page].title}</h1><p>{pages[page].subtitle}</p></div>
          <span className="last-refresh">Last checked: {latestSourceAttempt(snapshot) ? formatDate(latestSourceAttempt(snapshot)) : 'Waiting for first source poll'}</span>
        </header>

        {page === 'overview' && <div className="overview-page">
          <section className="metrics-grid" aria-label="Infrastructure metrics">
            <Metric label="ENVIRONMENTS ONLINE" value={inventory ? `${inventory.onlineCount} / ${inventory.totalCount}` : '—'} caption={inventory?.isAvailable ? 'Live Prometheus target inventory' : inventoryStale ? `Last successful poll: ${formatDate(inventory?.lastSuccessAt)}` : 'Waiting for target inventory'} tone={inventory?.isAvailable ? 'healthy' : 'unknown'} />
            <Metric label="ACTIVE ALERTS" value={metrics ? String(metrics.activeAlertCount) : '—'} caption={snapshot ? 'Current aggregated alerts' : 'Waiting for monitoring data'} tone="primary" />
            <Metric label="CRITICAL" value={metrics ? String(metrics.criticalAlertCount) : '—'} caption={snapshot ? 'Unsuppressed critical alerts' : 'Waiting for monitoring data'} tone="critical" />
            <Metric label="EVENTS TODAY" value={metrics ? String(metrics.eventsToday) : '—'} caption={snapshot ? 'UTC day · incident transitions' : 'Waiting for incident history'} tone="information" />
          </section>

          <section className="footprint-section">
            <div className="section-heading"><div><h2>Infrastructure footprint</h2><p>The three hosts that make up the current monitoring lab</p></div><span>LAB TOPOLOGY</span></div>
            {inventory && inventory.environments.length > 0
              ? <div className="environment-grid">
                  {inventory.environments.map(environment => <EnvironmentCard key={environment.name} environment={environment} stale={Boolean(inventoryStale)} />)}
                </div>
              : <EmptyState icon="server" title={inventory?.isAvailable ? 'No labelled targets found' : 'Waiting for Prometheus inventory'} description={inventory?.lastError ?? 'Environment and service status will appear after the first successful Prometheus target poll.'} />}
            <p className="footprint-note">{inventoryStale ? `Inventory is unavailable. Showing data from the last successful poll at ${formatDate(inventory?.lastSuccessAt)}.` : inventory?.isAvailable ? 'Environment and service availability are derived from Prometheus active targets and database health metrics.' : 'Environment and service availability will appear after the backend completes its first successful target inventory poll.'}</p>
          </section>

          <section className="activity-grid">
            <article className="activity-card"><header><div><h2>Active alerts</h2><p>Currently firing alerts from Prometheus and Grafana</p></div><button className="secondary-button" onClick={() => setPage('alerts')}>View alerts <span>→</span></button></header>
              {alertEmptyState ?? <div className="activity-list">{activeAlerts.slice(0, 4).map(alert => <AlertRow key={alert.fingerprint} alert={alert} />)}</div>}
            </article>
            <article className="activity-card"><header><div><h2>Recent incident activity</h2><p>Latest firing, escalation and recovery events</p></div><button className="secondary-button" onClick={() => setPage('history')}>View history <span>→</span></button></header>
              {historyEmptyState ?? <div className="activity-list">{recentEvents.slice(0, 4).map(event => <EventRow key={event.eventKey} event={event} />)}</div>}
            </article>
          </section>
        </div>}

        {page === 'alerts' && <section className="detail-panel list-panel"><header><div><h2>Current incidents</h2><p>Alerts currently reported by Prometheus and Grafana.</p></div><Status label={snapshot ? String(activeAlerts.length) + ' ACTIVE' : 'WAITING'} tone={snapshot ? (activeAlerts.length ? 'warning' : 'healthy') : 'unknown'} /></header>
          {alertEmptyState ?? <div className="detail-list">{activeAlerts.map(alert => <AlertRow key={alert.fingerprint} alert={alert} />)}</div>}
        </section>}

        {page === 'history' && <section className="detail-panel list-panel"><header><div><h2>Incident timeline</h2><p>Historical events from PostgreSQL, loaded in pages of 50.</p></div><button className="secondary-button" onClick={() => { setHistoryItems([]); setHistoryOffset(0); setHistoryHasMore(false); setHistoryLoaded(false); setHistoryError(''); void loadIncidentHistory(true); }} disabled={historyLoading}>Refresh history</button></header>
          {historyEmptyState ?? <div className="detail-list">{historyItems.map(event => <EventRow key={event.eventKey} event={event} />)}</div>}
          {historyError && <p className="source-error" role="alert">{historyError}</p>}
          {historyHasMore && <div className="history-pagination"><button className="secondary-button" onClick={() => void loadIncidentHistory(false)} disabled={historyLoading}>{historyLoading ? 'Loading…' : 'Load more events'}</button></div>}
        </section>}

        {page === 'sources' && <section className="source-grid">
          <SourcePanel source={getSource('Prometheus')} brand="prometheus" />
          <SourcePanel source={getSource('Grafana')} brand="grafana" />
          <SqlServerSourcePanel source={getSource('Microsoft SQL Server')} />
          <article className="detail-panel polling-panel source-events-panel">
            <header>
              <div><span className="field-label">SOURCE AVAILABILITY</span><h2>Recent source health transitions</h2><p>Outage and recovery events recorded by the backend.</p></div>
              <Status label={snapshot?.recentSourceEvents.length ? `${snapshot.recentSourceEvents.length} EVENTS` : 'NO EVENTS'} tone={snapshot?.recentSourceEvents.length ? 'warning' : 'unknown'} />
            </header>
            {snapshot?.recentSourceEvents.length
              ? <div className="source-health-list">{snapshot.recentSourceEvents.map(event => <SourceHealthEventRow key={event.eventKey} event={event} />)}</div>
              : <p>No source availability transitions have been recorded.</p>}
          </article>
          <article className="detail-panel polling-panel"><span className="field-label">POLLING CONFIGURATION</span><h2>Monitoring refresh</h2><p>Worker polling interval: 15 seconds by default. The API returns the last attempt, last successful poll and latest error for each source.</p></article>
        </section>}

        {page === 'settings' && <section className="settings-grid">
          <article className="detail-panel"><span className="field-label">APPEARANCE</span><h2>Application theme</h2><p>Choose how the application looks. Follow Windows tracks the operating system colour preference when supported.</p><label className="settings-label">Current theme<select value={theme} onChange={event => setTheme(event.target.value as Theme)}><option value="system">Follow Windows</option><option value="light">Light</option><option value="dark">Dark</option></select></label></article>
          {isTauri() ? <TauriDesktopSettings /> : <PushPreferences />}
          <article className="detail-panel"><span className="field-label">LOCAL INCIDENT HISTORY</span><h2>History storage</h2><p>Incident history is stored by the backend service. Credentials remain on the server and are never exposed to the browser.</p><div className="setting-row"><span>Database connection</span><strong>{snapshot ? 'Connected' : 'Waiting'}</strong></div><div className="setting-row"><span>History retention</span><strong>90 days · planned default</strong></div></article>
        </section>}
      </main>
    </div>
    <footer className="application-footer"><span>IT-NOTIFIER <i>·</i> INFRASTRUCTURE OPERATIONS</span><span>{apiState === 'connected' ? 'LIVE DATA · BACKEND CONNECTED' : apiState === 'not-configured' ? 'API ENDPOINT NOT CONFIGURED' : apiState === 'connecting' ? 'CONNECTING TO BACKEND' : 'BACKEND OFFLINE'}</span></footer>
    {notice && <div className="toast" role="status"><Icon name="alert" size={17} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification">×</button></div>}
  </div>;
}
