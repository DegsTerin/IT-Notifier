import { useEffect, useState, type ReactNode } from 'react';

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
    arrow: <><path d="M7 17 17 7M7 7h10v10" /></>,
    database: <><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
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

const pages: Record<Page, { title: string; subtitle: string }> = {
  overview: { title: 'Infrastructure overview', subtitle: 'Operational health across your monitored environment.' },
  alerts: { title: 'Active alerts', subtitle: 'Current incidents reported by Prometheus and Grafana.' },
  history: { title: 'Incident history', subtitle: 'Recorded firing, escalation and recovery events.' },
  sources: { title: 'Monitoring APIs', subtitle: 'Connectivity and status of the Prometheus and Grafana APIs.' },
  settings: { title: 'Preferences', subtitle: 'Application appearance and incident-history preferences.' },
};

export default function App() {
  const [page, setPage] = useState<Page>('overview');
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('it-notifier-theme') as Theme) || 'system');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('it-notifier-theme', theme);
  }, [theme]);

  const refresh = () => setNotice('Backend not connected. No monitoring refresh was performed.');
  const mark = import.meta.env.BASE_URL + 'it-notifier-mark.svg';

  return <div className="application-shell">
    <header className="application-toolbar">
      <a className="toolbar-brand" href="#overview" onClick={() => setPage('overview')}>
        <img src={mark} alt="" />
        <span><strong>IT-Notifier</strong><small>INFRASTRUCTURE OPERATIONS</small></span>
      </a>
      <section className="overall-health" aria-label="Overall infrastructure health">
        <div className="telemetry-art" aria-hidden="true"><svg viewBox="0 0 280 60"><path d="M0 46h48l30-16h44l32-20h110M32 58h50l30-16h62l32-18h74" /><circle cx="44" cy="42" r="3.5" /><circle cx="120" cy="25" r="3.5" /><circle cx="259" cy="6" r="3.5" /></svg></div>
        <div className="health-copy"><span>OVERALL INFRASTRUCTURE HEALTH</span><strong>Monitoring is starting</strong><small>Waiting for the first successful monitoring poll.</small></div>
        <Status />
      </section>
      <div className="toolbar-controls">
        <label className="appearance-control"><span>APPEARANCE</span><select value={theme} onChange={event => setTheme(event.target.value as Theme)}><option value="system">Follow Windows</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
        <button className="primary-button" onClick={refresh}><Icon name="refresh" size={17} /><span>Refresh</span></button>
      </div>
    </header>

    <div className="application-body">
      <aside className="sidebar">
        <div className="workspace-label"><span>WORKSPACE</span><strong>Local monitoring lab</strong></div>
        <nav className="navigation" aria-label="Main navigation">
          {navigation.map(item => <button key={item.id} className={`navigation-button ${page === item.id ? 'active' : ''}`} onClick={() => setPage(item.id)} aria-current={page === item.id ? 'page' : undefined}>
            <Icon name={item.icon} size={17} /><span>{item.label}</span>{item.id === 'alerts' && <span className="navigation-count">—</span>}
          </button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-divider" />
          <span className="sidebar-heading">MONITORING APIS</span>
          <div className="sidebar-source"><SourceBrand source="prometheus" /><span>Prometheus</span><small>Connecting</small></div>
          <div className="sidebar-source"><SourceBrand source="grafana" /><span>Grafana</span><small>Connecting</small></div>
          <span className="sidebar-heading database-heading">LOCAL INCIDENT STORE</span>
          <p className="database-status">Waiting for backend connection.</p>
        </div>
      </aside>

      <main className="main-content">
        <header className="page-heading">
          <div><h1>{pages[page].title}</h1><p>{pages[page].subtitle}</p></div>
          <span className="last-refresh">Last checked: waiting for first poll</span>
        </header>

        {page === 'overview' && <div className="overview-page">
          <section className="metrics-grid" aria-label="Infrastructure metrics">
            <Metric label="ENVIRONMENTS ONLINE" value="—" caption="Waiting for Prometheus targets" tone="healthy" />
            <Metric label="ACTIVE ALERTS" value="—" caption="Waiting for monitoring data" tone="primary" />
            <Metric label="CRITICAL" value="—" caption="Waiting for monitoring data" tone="critical" />
            <Metric label="EVENTS TODAY" value="—" caption="Waiting for local history data" tone="information" />
          </section>

          <section className="footprint-section">
            <div className="section-heading"><div><h2>Infrastructure footprint</h2><p>The three hosts that make up the current monitoring lab</p></div><span>LAB TOPOLOGY</span></div>
            <div className="environment-grid">
              <article className="environment-card"><div className="environment-main"><div className="environment-title"><span className="platform-mark hyperv"><Icon name="monitor" size={21} /></span><span><strong>Hyper-V</strong><small>Virtual machine host</small></span></div><div className="environment-separator" /><div className="platform-detail"><span className="platform-symbol ubuntu">U</span><span><strong>Ubuntu Server 24.04.5</strong><small>Linux node · Node Exporter</small></span></div><span className="platform-tag hyperv-tag">HYPER-V / LINUX VM</span><Status /><small className="environment-detail">Waiting for Prometheus target data</small></div><div className="service-list"><strong>SERVICES</strong><p>Waiting for service target data</p></div></article>
              <article className="environment-card"><div className="environment-main"><div className="environment-title"><span className="platform-mark wsl"><Icon name="server" size={21} /></span><span><strong>WSL 2</strong><small>Monitoring control plane</small></span></div><div className="environment-separator" /><div className="platform-detail"><span className="platform-symbol ubuntu">U</span><span><strong>Ubuntu 24.04.5</strong><small>Prometheus · Grafana · Loki</small></span></div><span className="platform-tag wsl-tag">METRICS / ALERTING</span><Status /><small className="environment-detail">Waiting for Prometheus target data</small></div><div className="service-list"><strong>SERVICES</strong><p>Waiting for service target data</p></div></article>
              <article className="environment-card"><div className="environment-main"><div className="environment-title"><span className="platform-mark windows"><Icon name="monitor" size={21} /></span><span><strong>Windows 11 Enterprise</strong><small>Physical host</small></span></div><div className="environment-separator" /><div className="platform-detail"><span className="platform-symbol windows-symbol"><Icon name="monitor" size={19} /></span><span><strong>Windows Exporter 0.32.1</strong><small>Host metrics · TCP 9182</small></span></div><span className="platform-tag windows-tag">WINDOWS HOST</span><Status /><small className="environment-detail">Waiting for Prometheus target data</small></div><div className="service-list"><strong>SERVICES</strong><p>Waiting for service target data</p></div></article>
            </div>
            <p className="footprint-note">Platform cards describe the configured lab topology. Node availability is evaluated through Prometheus and exporter metrics, not by direct host polling in this client.</p>
          </section>

          <section className="activity-grid">
            <article className="activity-card"><header><div><h2>Active alerts</h2><p>Currently firing alerts from Prometheus and Grafana</p></div><button className="secondary-button" onClick={() => setPage('alerts')}>View alerts <span>→</span></button></header><EmptyState icon="alerts" title="Waiting for monitoring data" description="The alert state cannot be confirmed until the monitoring backend connects." /></article>
            <article className="activity-card"><header><div><h2>Recent incident activity</h2><p>Latest firing, escalation and recovery events</p></div><button className="secondary-button" onClick={() => setPage('history')}>View history <span>→</span></button></header><EmptyState icon="clock" title="Waiting for incident data" description="Incident activity will appear here when the backend provides the local event history." /></article>
          </section>
        </div>}

        {page === 'alerts' && <section className="detail-panel"><header><div><h2>Current incidents</h2><p>Alerts currently reported by Prometheus and Grafana.</p></div><Status /></header><EmptyState icon="alerts" title="Monitoring data unavailable" description="The backend is not connected. The current alert state cannot be confirmed." /></section>}
        {page === 'history' && <section className="detail-panel"><header><div><h2>Incident timeline</h2><p>Firing, escalation and recovery events stored by the backend.</p></div></header><EmptyState icon="clock" title="Waiting for incident data" description="Incident history will appear here when the backend and event store are connected." /></section>}
        {page === 'sources' && <section className="source-grid">
          <article className="detail-panel source-panel"><header><div className="source-title"><SourceBrand source="prometheus" /><span><h2>Prometheus</h2><p>Metrics and alert evaluation</p></span></div><Status /></header><span className="field-label">CONFIGURED API ENDPOINT</span><code>http://127.0.0.1:9090/</code><p>The hosted browser PWA cannot access localhost on the user's computer. The backend must connect to Prometheus from the monitoring network.</p></article>
          <article className="detail-panel source-panel"><header><div className="source-title"><SourceBrand source="grafana" /><span><h2>Grafana Alertmanager</h2><p>Alert routing and incident state</p></span></div><Status /></header><span className="field-label">CONFIGURED API ENDPOINT</span><code>http://127.0.0.1:3000/</code><p>Grafana credentials must remain on the backend. They must never be exposed to browser code.</p></article>
          <article className="detail-panel polling-panel"><span className="field-label">POLLING CONFIGURATION</span><h2>Monitoring refresh</h2><p>Target polling interval: 15 seconds. The Worker will poll each source independently when its adapters and persistence are implemented.</p></article>
        </section>}
        {page === 'settings' && <section className="settings-grid">
          <article className="detail-panel"><span className="field-label">APPEARANCE</span><h2>Application theme</h2><p>Choose how the application looks. Follow Windows tracks the operating system colour preference when supported.</p><label className="settings-label">Current theme<select value={theme} onChange={event => setTheme(event.target.value as Theme)}><option value="system">Follow Windows</option><option value="light">Light</option><option value="dark">Dark</option></select></label></article>
          <article className="detail-panel"><span className="field-label">LOCAL INCIDENT HISTORY</span><h2>History storage</h2><p>Incident history will be stored by the backend service. Credentials remain on the server and are never exposed to the browser.</p><div className="setting-row"><span>Database location</span><strong>Not configured</strong></div><div className="setting-row"><span>History retention</span><strong>90 days · planned default</strong></div></article>
        </section>}
      </main>
    </div>
    <footer className="application-footer"><span>IT-NOTIFIER <i>·</i> INFRASTRUCTURE OPERATIONS</span><span>READ-ONLY MONITORING <i>·</i> BACKEND NOT CONNECTED</span></footer>
    {notice && <div className="toast" role="status"><Icon name="alert" size={17} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification">×</button></div>}
  </div>;
}
