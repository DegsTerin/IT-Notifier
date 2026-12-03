import { useEffect, useState, type ReactNode } from 'react';

type Page = 'overview' | 'alerts' | 'history' | 'sources' | 'settings';
type Theme = 'system' | 'light' | 'dark';

const navigation: { id: Page; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: 'grid' },
  { id: 'alerts', label: 'Active alerts', icon: 'bell' },
  { id: 'history', label: 'Incident history', icon: 'history' },
  { id: 'sources', label: 'Monitoring APIs', icon: 'nodes' },
  { id: 'settings', label: 'Preferences', icon: 'settings' },
];

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const };
  const paths: Record<string, ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    history: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></>,
    nodes: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /><path d="M10 6.5h4a2 2 0 0 1 2 2v5.5M6.5 10v4a2 2 0 0 0 2 2H14" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.5-.9l-1.7.6-1.4-2.4L7.7 15a8 8 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.5-.9l.3-1.8H14l.3 1.8a8 8 0 0 1 1.5.9l1.7-.6 1.4 2.4-1.4 1.1a8 8 0 0 1-.1 1.8Z" /></>,
    refresh: <><path d="M20 7v5h-5" /><path d="M4 17v-5h5" /><path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2" /></>,
    arrow: <><path d="M7 17 17 7M7 7h10v10" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    server: <><rect x="3" y="3" width="18" height="7" rx="1.5" /><rect x="3" y="14" width="18" height="7" rx="1.5" /><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6" /></>,
    alert: <><path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4m0 4h.01" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
    monitor: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8m-4-4v4" /></>,
  };
  return <svg {...common}>{paths[name] ?? paths.grid}</svg>;
}

function Metric({ label, value, detail, icon, tone = 'neutral' }: { label: string; value: string; detail: string; icon: string; tone?: string }) {
  return <article className="metric-card"><div className="metric-top"><span className="metric-label">{label}</span><span className={'metric-icon ' + tone}><Icon name={icon} size={17} /></span></div><strong className="metric-value">{value}</strong><span className="metric-detail">{detail}</span></article>;
}
function Status({ children = 'UNKNOWN' }: { children?: string }) { return <span className="status-pill unknown"><span className="status-dot" />{children}</span>; }
function SourceLogo({ name }: { name: 'prometheus' | 'grafana' }) { return <span className={'source-logo ' + name} aria-hidden="true">{name === 'prometheus' ? 'P' : '◉'}</span>; }
function EmptyState({ icon, title, description }: { icon: string; title: string; description: string }) { return <div className="empty-state"><span className="empty-icon"><Icon name={icon} size={23} /></span><h3>{title}</h3><p>{description}</p></div>; }

export default function App() {
  const [page, setPage] = useState<Page>('overview');
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('it-notifier-theme') as Theme) || 'system');
  const [notice, setNotice] = useState('');
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('it-notifier-theme', theme); }, [theme]);
  const showConnectionNotice = () => { setNotice('A API ainda não está conectada. A atualização estará disponível após a integração com o backend.'); window.setTimeout(() => setNotice(''), 4200); };
  const copy: Record<Page, { title: string; subtitle: string }> = {
    overview: { title: 'Infrastructure overview', subtitle: 'Operational health across your monitored environment.' },
    alerts: { title: 'Active alerts', subtitle: 'Current incidents that require monitoring or action.' },
    history: { title: 'Incident history', subtitle: 'A local timeline of firing, escalation and recovery events.' },
    sources: { title: 'Monitoring APIs', subtitle: 'Connectivity and status of the Prometheus and Grafana APIs.' },
    settings: { title: 'Preferences', subtitle: 'Appearance and local incident-history information.' },
  };
  const mark = import.meta.env.BASE_URL + 'it-notifier-mark.svg';
  return <div className="app-shell">
    <header className="mobile-header"><a className="brand" href="#overview" onClick={() => setPage('overview')}><img src={mark} alt="" /><span><b>IT-Notifier</b><small>INFRASTRUCTURE OPERATIONS</small></span></a><button className="icon-button" onClick={showConnectionNotice} aria-label="Refresh"><Icon name="refresh" /></button></header>
    <aside className="sidebar">
      <a className="brand desktop-brand" href="#overview" onClick={() => setPage('overview')}><img src={mark} alt="" /><span><b>IT-Notifier</b><small>INFRASTRUCTURE OPERATIONS</small></span></a>
      <div className="sidebar-section"><span className="sidebar-caption">WORKSPACE</span><div className="workspace"><span className="workspace-icon"><Icon name="server" size={17} /></span><span><b>Local monitoring lab</b><small>Infrastructure environment</small></span></div></div>
      <div className="sidebar-section nav-section"><span className="sidebar-caption">MONITORING</span><nav className="navigation" aria-label="Main navigation">
        {navigation.map(item => <button key={item.id} className={'nav-link ' + (page === item.id ? 'active' : '')} onClick={() => setPage(item.id)} aria-current={page === item.id ? 'page' : undefined}><Icon name={item.icon} size={17} /><span>{item.label}</span>{item.id === 'alerts' && <span className="nav-count">—</span>}</button>)}
      </nav></div>
      <div className="sidebar-section source-summary"><span className="sidebar-caption">MONITORING APIS</span><div className="mini-source"><SourceLogo name="prometheus" /><span><b>Prometheus</b><small>Not connected</small></span><i /></div><div className="mini-source"><SourceLogo name="grafana" /><span><b>Grafana</b><small>Not connected</small></span><i /></div></div>
      <div className="sidebar-bottom"><div className="local-store"><span className="store-icon"><Icon name="server" size={16} /></span><span><small>LOCAL INCIDENT STORE</small><b>Waiting for backend</b></span></div><div className="sidebar-version"><span className="status-dot" /> PWA · Interface preview</div></div>
    </aside>
    <main className="main-area">
      <div className="topbar"><div className="page-heading"><div className="breadcrumbs">IT-NOTIFIER <span>/</span> {copy[page].title.toUpperCase()}</div><h1>{copy[page].title}</h1><p>{copy[page].subtitle}</p></div><div className="top-actions"><div className="theme-control"><label htmlFor="theme-select">APPEARANCE</label><div className="select-wrap"><Icon name="monitor" size={15} /><select id="theme-select" value={theme} onChange={e => setTheme(e.target.value as Theme)}><option value="system">Follow Windows</option><option value="light">Light</option><option value="dark">Dark</option></select></div></div><button className="refresh-button" onClick={showConnectionNotice}><Icon name="refresh" size={16} /><span>Refresh</span></button></div></div>
      <section className="health-banner"><div className="health-copy"><span className="eyebrow">OVERALL INFRASTRUCTURE HEALTH</span><h2>Monitoring is not connected yet</h2><p>The dashboard is ready. Connect the backend to receive the first monitoring snapshot.</p></div><Status>UNKNOWN</Status><div className="health-art" aria-hidden="true"><span /><span /><span /><span /><span /></div></section>
      {page === 'overview' && <>
        <section className="metrics-grid" aria-label="Infrastructure metrics"><Metric label="ENVIRONMENTS ONLINE" value="—" detail="Waiting for Prometheus targets" icon="server" /><Metric label="ACTIVE ALERTS" value="—" detail="Waiting for monitoring data" icon="bell" tone="blue" /><Metric label="CRITICAL" value="—" detail="Waiting for monitoring data" icon="alert" tone="red" /><Metric label="EVENTS TODAY" value="—" detail="Waiting for local history data" icon="history" tone="green" /></section>
        <section className="section-block"><div className="section-heading"><div><span className="eyebrow">LAB TOPOLOGY</span><h2>Infrastructure footprint</h2><p>The three hosts that make up the current monitoring lab</p></div></div>
          <div className="environment-grid">
            <article className="environment-card"><div className="environment-head"><span className="platform-icon hyperv"><Icon name="monitor" size={20} /></span><div><h3>Hyper-V</h3><p>Virtual machine host</p></div><Status /></div><div className="environment-description"><b>Ubuntu Server 24.04.5</b><span>Linux node · Node Exporter</span></div><div className="environment-footer"><span>HYPER-V / LINUX VM</span><b>Waiting for target data</b></div><div className="services"><span>SERVICES</span><p>Waiting for service target data</p></div></article>
            <article className="environment-card"><div className="environment-head"><span className="platform-icon wsl"><Icon name="server" size={20} /></span><div><h3>WSL 2</h3><p>Monitoring control plane</p></div><Status /></div><div className="environment-description"><b>Ubuntu 24.04.5</b><span>Prometheus · Grafana · Loki</span></div><div className="environment-footer"><span>METRICS / ALERTING</span><b>Waiting for target data</b></div><div className="services"><span>SERVICES</span><p>No service targets found</p></div></article>
            <article className="environment-card"><div className="environment-head"><span className="platform-icon windows"><Icon name="monitor" size={20} /></span><div><h3>Windows 11 Enterprise</h3><p>Physical host</p></div><Status /></div><div className="environment-description"><b>Windows Exporter 0.32.1</b><span>Host metrics · TCP 9182</span></div><div className="environment-footer"><span>WINDOWS HOST</span><b>Waiting for target data</b></div><div className="services"><span>SERVICES</span><p>No service targets found</p></div></article>
          </div><p className="section-note">Platform cards describe the configured lab topology. Node availability is evaluated through Prometheus and exporter metrics, not by direct host polling in this client.</p>
        </section>
        <section className="lower-grid"><article className="panel-card"><div className="panel-heading"><div><span className="eyebrow">CURRENT STATUS</span><h2>Active alerts</h2><p>Currently firing alerts from Prometheus and Grafana</p></div><button className="text-link" onClick={() => setPage('alerts')}>View alerts <Icon name="arrow" size={14} /></button></div><EmptyState icon="bell" title="Waiting for monitoring data" description="The alert state cannot be confirmed until the monitoring backend connects." /></article><article className="panel-card"><div className="panel-heading"><div><span className="eyebrow">LOCAL HISTORY</span><h2>Recent incident activity</h2><p>Latest firing, escalation and recovery events</p></div><button className="text-link" onClick={() => setPage('history')}>View history <Icon name="arrow" size={14} /></button></div><EmptyState icon="clock" title="Waiting for incident data" description="Incident activity will appear here when the backend provides the local event history." /></article></section>
      </>}
      {page === 'alerts' && <section className="page-panel"><div className="panel-heading"><div><span className="eyebrow">MONITORING</span><h2>Current incidents</h2><p>Alerts currently reported by Prometheus and Grafana.</p></div><Status /></div><EmptyState icon="bell" title="No active alerts" description="Your monitored infrastructure is clear. Alert data will appear here after the backend connects." /></section>}
      {page === 'history' && <section className="page-panel"><div className="panel-heading"><div><span className="eyebrow">LOCAL INCIDENT STORE</span><h2>Incident timeline</h2><p>Firing, escalation and recovery events stored locally.</p></div></div><EmptyState icon="clock" title="Waiting for incident data" description="Incident history will appear here when the backend and local event store are connected." /></section>}
      {page === 'sources' && <section className="source-page-grid"><article className="source-detail-card"><div className="source-detail-head"><SourceLogo name="prometheus" /><div><h2>Prometheus</h2><p>Metrics and alert evaluation</p></div><Status /></div><div className="endpoint-label">API ENDPOINT</div><code>http://127.0.0.1:9090/</code><p className="source-message">Metrics API status has not been checked. The browser PWA cannot reach the Windows localhost endpoint through the hosted website.</p></article><article className="source-detail-card"><div className="source-detail-head"><SourceLogo name="grafana" /><div><h2>Grafana Alertmanager</h2><p>Alert routing and incident state</p></div><Status /></div><div className="endpoint-label">API ENDPOINT</div><code>http://127.0.0.1:3000/</code><p className="source-message">Alertmanager API status has not been checked. A secure backend connection is required.</p></article><article className="source-detail-card polling-card"><span className="eyebrow">POLLING CONFIGURATION</span><h2>Monitoring refresh</h2><p>The application periodically polls the configured read-only APIs. Polling will be enabled when the backend service is available.</p></article></section>}
      {page === 'settings' && <section className="settings-grid"><article className="settings-card"><span className="eyebrow">APPEARANCE</span><h2>Application theme</h2><p>Choose how the application looks. Follow Windows automatically tracks the operating system colour preference when supported.</p><label htmlFor="theme-select-settings">Current theme</label><select id="theme-select-settings" value={theme} onChange={e => setTheme(e.target.value as Theme)}><option value="system">Follow Windows</option><option value="light">Light</option><option value="dark">Dark</option></select></article><article className="settings-card"><span className="eyebrow">LOCAL INCIDENT HISTORY</span><h2>History storage</h2><p>Incident history will be stored by the backend service. Credentials must remain on the server and must never be exposed to the browser.</p><div className="storage-info"><span>Database location</span><b>Not configured</b></div><div className="storage-info"><span>History retention</span><b>90 days · planned default</b></div></article></section>}
      <footer className="app-footer"><span>IT-NOTIFIER <i>·</i> PROGRESSIVE WEB APP</span><span>READ-ONLY MONITORING <i>·</i> BACKEND NOT CONNECTED</span></footer>
    </main>
    {notice && <div className="toast" role="status"><Icon name="alert" size={17} />{notice}</div>}
  </div>;
}
