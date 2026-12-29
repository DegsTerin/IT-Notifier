import { IncidentPanel } from './IncidentPanel';
import { privateFeed, useIncidents } from './services/use-incidents';
import { readPreference, savePreference } from './services/preferences';
import { NotificationSettings } from './NotificationSettings';
import { useMonitoring } from './services/use-monitoring';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useApiLiveness } from './services/use-api-liveness';
import { buildEnvironmentCards, statusTone } from './services/monitoring-adapter';
import type { EnvironmentCardModel } from './types/monitoring';

type Page = 'overview' | 'alerts' | 'history' | 'sources' | 'settings';
type Theme = 'system' | 'light' | 'dark';

const navigation: { id: Page; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'alerts', label: 'Active alerts', icon: 'alerts' },
  { id: 'history', label: 'Incident history', icon: 'history' },
  { id: 'sources', label: 'Monitoring APIs', icon: 'sources' },
  { id: 'settings', label: 'Preferences', icon: 'settings' },
];

const pages: Record<Page, { title: string; subtitle: string }> = {
  overview: { title: 'Infrastructure overview', subtitle: 'Operational health across your monitored environment.' },
  alerts: { title: 'Active alerts', subtitle: 'Current incidents that require monitoring or action.' },
  history: { title: 'Incident history', subtitle: 'Status changes, incident transitions and recoveries.' },
  sources: { title: 'Monitoring APIs', subtitle: 'Connectivity and status of the Prometheus and Grafana APIs.' },
  settings: { title: 'Preferences', subtitle: 'Notifications, sound, appearance and local incident history.' },
};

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
    moon: <><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" /></>,
    menu: <><path d="M3 6h18M3 12h18M3 18h18" /></>,
    close: <><path d="m18 6-12 12M6 6l12 12" /></>,
  };
  return <svg {...common}>{paths[name] ?? paths.overview}</svg>;
}

function Status({ label = 'UNKNOWN', tone = 'unknown' }: { label?: string; tone?: string }) {
  const glyphs: Record<string, string> = { healthy: '✓', warning: '!', critical: '×', information: 'i', unknown: '?' };
  return <span className={`status-badge ${tone}`}><span className="status-glyph">{glyphs[tone] ?? '?'}</span>{label}</span>;
}

function Metric({ label, value, caption, tone }: { label: string; value: string; caption: string; tone: string }) {
  return <article className="metric-card"><div className={`metric-accent ${tone}`} /><div className="metric-content"><span className="metric-label">{label}</span><strong className={`metric-value ${tone === 'critical' ? 'critical-value' : ''}`}>{value}</strong><span className="metric-caption">{caption}</span></div></article>;
}

function SourceBrand({ source }: { source: 'prometheus' | 'grafana' }) {
  return <img className={`source-brand ${source}`} src={`${import.meta.env.BASE_URL}brands/${source}.svg`} alt="" />;
}

function EnvironmentCard({ environment }: { environment: EnvironmentCardModel }) {
  const systemIcon = environment.platformIcon === 'windows' ? 'windows' : 'ubuntu';
  const systemIconClass = environment.platformIcon === 'windows' ? 'windows-symbol' : 'ubuntu-symbol';

  return <article className="environment-card" data-environment-id={environment.id}>
    <div className="environment-main">
      <div className="environment-title">
        <span className={`platform-mark ${environment.platformIcon}`}>
          <img src={`${import.meta.env.BASE_URL}brands/${environment.platformIcon}.svg`} alt="" />
        </span>
        <span>
          <strong>{environment.platform}</strong>
          <small>{environment.role}</small>
        </span>
      </div>
      <div className="environment-separator" />
      <div className="platform-detail">
        <span className={`platform-symbol ${systemIconClass}`}>
          <img
            src={`${import.meta.env.BASE_URL}brands/${systemIcon}.svg`}
            alt={systemIcon === 'windows' ? 'Windows' : 'Ubuntu'}
            width="32"
            height="32"
          />
        </span>
        <span>
          <strong>{environment.system}</strong>
          <small>{environment.systemDetail}</small>
        </span>
      </div>
      <span className={`platform-tag ${environment.tagTone}`}>{environment.tag}</span>
      <Status label={environment.status} tone={statusTone(environment.status)} />
      <small className="environment-detail">{environment.statusDetail}</small>
    </div>
    <div className="service-list">
      <strong>SERVICES</strong>
      <div className="service-status-list">
        {environment.services.map(service => (
          <div className="service-status-row" key={service.id} data-service-id={service.id}>
            <span className="service-name" title={service.detail ?? undefined}>
              {service.brandIcon && <img className="service-brand" src={`${import.meta.env.BASE_URL}brands/${service.brandIcon}.svg`} alt="" aria-hidden="true" />}
              <span>{service.name}</span>
            </span>
            <Status label={service.status} tone={statusTone(service.status)} />
            {service.targetType && <small className="target-observation">
              <span>{service.coverage === 'DIRECT' ? 'Direct' : 'Indirect only'} &middot; {service.freshness === 'CURRENT'
                ? 'Current' : service.freshness === 'STALE' ? 'Expired' : 'No current signal'}. </span>
              {service.detail && <span>{service.detail}. </span>}
              {!service.observedAt && service.checkedAt && <>Checked <time dateTime={service.checkedAt}>
                {new Date(service.checkedAt).toLocaleTimeString()}</time></>}
              {service.freshness === 'STALE' && <strong>Stale data. </strong>}
              {service.status === 'UNKNOWN' && service.lastKnownStatus && <span>Last known {service.lastKnownStatus}. </span>}
              {service.observedAt && <>Observed <time dateTime={service.observedAt}>
                {new Date(service.observedAt).toLocaleString()}</time>. </>}
              {service.freshness === 'CURRENT' && service.observedAt && service.checkedAt && (() => {
                const limit = new Date(Math.min(
                  Date.parse(service.observedAt) + (service.targetType === 'api' ? 45_000 : 75_000),
                  Date.parse(service.checkedAt) + 45_000,
                ));
                return <>Valid until <time dateTime={limit.toISOString()}>{limit.toLocaleTimeString()}</time>.</>;
              })()}
            </small>}
          </div>
        ))}
      </div>
    </div>
  </article>;
}

export default function App() {
  const [page, setPage] = useState<Page>('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = readPreference('it-notifier-theme');
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  });
  const api = useApiLiveness();
  const monitoring = useMonitoring(!privateFeed);
  const incidents = useIncidents(monitoring.snapshot);
  const monitoringSnapshot = privateFeed ? (!incidents.stale && incidents.feed?.monitoring || null) : monitoring.snapshot;
  const source = monitoringSnapshot?.sources.find(s => s.id === 'prometheus');
  const services = monitoringSnapshot?.environments.flatMap(env => env.services) ?? [];
  const count = (state: string) => services.filter(row => row.status === state).length;
  const direct = services.filter(row => row.coverage === 'DIRECT').length;
  const availability = source?.availability ?? 'UNKNOWN';
  const environmentCards = [...buildEnvironmentCards(monitoringSnapshot)].sort((left, right) =>
    left.platform.localeCompare(right.platform, 'en-GB', { sensitivity: 'base' }),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    savePreference('it-notifier-theme', theme);
  }, [theme]);

  const navigateToPage = (nextPage: Page) => {
    setPage(nextPage);
    setMenuOpen(false);
  };

  useEffect(() => { document.documentElement.scrollTop = 0; },[page]);

  const openNotifications=useCallback(()=>{ setPage('settings'); setMenuOpen(false); },[]);

  useEffect(() => {
    const show = () => {
      if (location.hash !== '#alerts' && location.hash !== '#history') return;
      setPage(location.hash === '#alerts' ? 'alerts' : 'history');
      setMenuOpen(false);
      history.replaceState(null, '', location.pathname+location.search);
    };
    const message = (e:MessageEvent) => {
      if (e.source && e.source === navigator.serviceWorker.controller &&
          e.data?.kind === 'it-notifier-open' && e.data.fragment === '#alerts') {
        setPage('alerts');
        setMenuOpen(false);
      }
    };
    show();
    window.addEventListener('hashchange',show);
    navigator.serviceWorker?.addEventListener('message',message);
    return () => {
      window.removeEventListener('hashchange',show);
      navigator.serviceWorker?.removeEventListener('message',message);
    };
  },[]);

  const live = privateFeed && !incidents.stale ? incidents.feed : null;
  const critical = live?.active.some(r => r.status === 'CRITICAL');
  const localStatus = incidents.failed ? 'Unavailable' : incidents.stale ? 'Stale' : live ? 'Online' : 'Checking';
  const cycleTheme = () => setTheme(current => current === 'system' ? 'light' : current === 'light' ? 'dark' : 'system');
  const themeLabel = theme === 'system' ? 'Follow Windows' : theme === 'light' ? 'Light' : 'Dark';
  const themeIcon = theme === 'system' ? 'monitor' : theme === 'light' ? 'sun' : 'moon';
  const mark = import.meta.env.BASE_URL + 'it-notifier-mark.svg';

  return <div className="application-shell">
    <header className="application-toolbar">
      <div className="toolbar-brand-group">
        <button
          className="menu-toggle"
          type="button"
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={menuOpen}
          aria-controls="primary-navigation"
          onClick={() => setMenuOpen(open => !open)}
          title={menuOpen ? 'Close menu' : 'Open menu'}
        >
          <Icon name={menuOpen ? 'close' : 'menu'} size={21} />
        </button>
        <a className="toolbar-brand" href="#overview" onClick={() => navigateToPage('overview')}>
          <img src={mark} alt="" />
          <span><strong>IT-Notifier</strong><small>INFRASTRUCTURE OPERATIONS</small></span>
        </a>
      </div>
      <section className="overall-health" aria-label="Overall infrastructure health">
        <div className="telemetry-art" aria-hidden="true"><svg viewBox="0 0 280 60"><path d="M0 46h48l30-16h44l32-20h110M32 58h50l30-16h62l32-18h74" /><circle cx="44" cy="42" r="3.5" /><circle cx="120" cy="25" r="3.5" /><circle cx="259" cy="6" r="3.5" /></svg></div>
        <div className="health-copy"><span>OVERALL INFRASTRUCTURE HEALTH</span><strong>{
          live ? live.active.length+' active alert'+(live.active.length === 1 ? '' : 's') :
          monitoringSnapshot ? 'Monitoring coverage available' : 'Monitoring status is unavailable'
        }</strong><small>{live ? 'Incident service · '+new Date(live.at).toLocaleTimeString() : monitoringSnapshot ? `${direct}/${services.length} direct checks across four environments` : 'Waiting for the first successful monitoring poll.'}</small></div>
        {live?.active.length ? <Status label={critical ? 'CRITICAL' : 'ALERT'} tone={critical ? 'critical' : 'warning'}/> : <Status />}
      </section>
      <div className="toolbar-controls" aria-label="Application controls">
        <button className="toolbar-icon-button" type="button" onClick={cycleTheme} aria-label={`Appearance: ${themeLabel}. Change theme`} title={`Appearance: ${themeLabel}`}>
          <Icon name={themeIcon} size={19} />
        </button>
        <button
          className="toolbar-icon-button refresh-button"
          type="button"
          onClick={() => { api.refresh(); incidents.refresh(); monitoring.load(); }}
          disabled={!privateFeed && api.state === 'Unconfigured'}
          aria-label="Check API availability"
          title="Check API availability"
        >
          <Icon name="refresh" size={19} />
        </button>
      </div>
    </header>

    <div className="application-body">
      {menuOpen && (
        <aside className="sidebar" id="primary-navigation">
          <div className="workspace-label"><span>WORKSPACE</span><strong>Local monitoring lab</strong></div>
          <nav className="navigation" aria-label="Main navigation">
            {navigation.map(item => <button key={item.id} className={`navigation-button ${page === item.id ? 'active' : ''}`} onClick={() => navigateToPage(item.id)} aria-current={page === item.id ? 'page' : undefined}>
              <Icon name={item.icon} size={17} /><span>{item.label}</span>{item.id === 'alerts' && <span className="navigation-count">{incidents.stale ? '—' : incidents.feed?.active.length ?? '—'}</span>}
            </button>)}
          </nav>
        </aside>
      )}

      <main className="main-content">
        <header className="page-heading">
          <div>
            <h1>{pages[page].title}</h1>
            <p>{pages[page].subtitle}</p>
            {page === 'overview' && (
              <div className="prometheus-status" role="status" aria-label="Prometheus monitoring" aria-live="polite">
                {monitoringSnapshot ? (
                  <span className="prometheus-availability">
                    <span className={`source-indicator ${availability === 'AVAILABLE' ? 'healthy' : availability === 'UNAVAILABLE' ? 'critical' : 'unknown'}`} aria-hidden="true" />
                    Prometheus {availability.charAt(0) + availability.slice(1).toLowerCase()}
                  </span>
                ) : privateFeed && (incidents.failed || incidents.stale) ? 'Incident data unavailable.' : monitoring.error ?? 'Loading monitoring data...'}
                {monitoringSnapshot?.checkedAt && (
                  <span className="prometheus-checked">
                    &middot; Checked <time dateTime={monitoringSnapshot.checkedAt}>{new Date(monitoringSnapshot.checkedAt).toLocaleTimeString()}</time>
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="last-refresh">
            <span className="api-liveness" data-state={privateFeed ? localStatus : api.state} role="status">{privateFeed ? 'Incident API '+localStatus : 'API '+api.state}</span>
            {api.checkedAt && <time dateTime={api.checkedAt.toISOString()}>Checked {api.checkedAt.toLocaleTimeString()}</time>}
          </div>
        </header>

        {page === 'overview' && <div className="overview-page">
          <section className="metrics-grid" aria-label="Infrastructure metrics">
            <Metric label="DIRECT COVERAGE" value={source ? `${direct}/${services.length}` : '?'} caption="Across four environments" tone="primary" />
            <Metric label="SERVICES UP" value={source ? String(count('UP')) : '?'} caption="Confirmed available" tone="healthy" />
            <Metric label="SERVICES DOWN" value={source ? String(count('DOWN')) : '?'} caption="Confirmed unavailable" tone="critical" />
            <Metric label="UNKNOWN" value={source ? String(count('UNKNOWN')) : '?'} caption={source ? `${count('DEGRADED')} degraded` : 'Waiting for monitoring data'} tone="information" />
          </section>

          <section className="footprint-section">
            <div className="section-heading"><div><h2>Infrastructure footprint</h2><p>The hosts and platforms that make up the current monitoring lab</p></div><span>LAB TOPOLOGY</span></div>
            <div className="environment-grid">
              {environmentCards.map(environment => (
                <EnvironmentCard key={environment.id} environment={environment} />
              ))}
            </div>
            <p className="footprint-note">Coverage counts configured direct checks. Host health remains unknown until independently verified.</p>
          </section>

          <section className="activity-grid">
            <IncidentPanel incidents={incidents} open={() => navigateToPage('alerts')}/>
            <IncidentPanel incidents={incidents} history open={() => navigateToPage('history')}/>
          </section>
        </div>}

        {page === 'alerts' && <IncidentPanel incidents={incidents}/>}
        {page === 'history' && <IncidentPanel incidents={incidents} history/>}

        {page === 'sources' && <section className="sources-page">
          {(['prometheus', 'prometheus-health', 'grafana-health'] as const).map(id => {
            const item = monitoringSnapshot?.sources.find(s => s.id === id);
            const state = item?.availability ?? 'UNKNOWN';
            const grafana = id === 'grafana-health';
            const brand = grafana ? 'grafana' : 'prometheus';
            return <article className="detail-panel source-panel" key={id}>
              <header><div className="source-title">
                <span className={`source-logo ${brand}-logo`}><SourceBrand source={brand} /></span>
                <span><h2>{grafana ? 'Grafana API' : id === 'prometheus' ? 'Prometheus' : 'Prometheus API'}</h2>
                  <p>{id === 'prometheus' ? 'Target inventory' : 'Health check response'}</p></span>
              </div><Status label={state} tone={state === 'AVAILABLE' ? 'healthy' : state === 'UNAVAILABLE' ? 'critical' : 'unknown'} /></header>
              <div className="source-description-row"><p>{item?.lastSuccessAt
                ? 'Last valid response ' + new Date(item.lastSuccessAt).toLocaleString()
                : 'No successful poll available.'}</p></div>
            </article>;
          })}
          <article className="detail-panel polling-panel">
            <h2>Polling configuration</h2>
            <p>When configured, the browser checks the IT-Notifier API every 15 seconds while this page is visible. API availability is independent of database readiness and monitoring data.</p>
          </article>
        </section>}

        <section className="settings-page" style={page==='settings'?undefined:{display:'none'}}>
          <NotificationSettings feed={privateFeed ? incidents.feed : null} visible={page==='settings'} open={openNotifications}/>
          {page==='settings' && <>
          <article className="detail-panel settings-panel">
            <h2>Appearance</h2>
            <p>Choose how the application looks. Follow Windows automatically tracks the Windows app colour preference when supported.</p>
            <div className="preference-row"><span>Current theme</span><strong>{theme === 'system' ? 'Follow Windows' : theme === 'dark' ? 'Dark' : 'Light'}</strong></div>
          </article>
          <article className="detail-panel settings-panel">
            <h2>Local incident history</h2>
            <p>{privateFeed ? 'The private incident service shows the latest 100 changes and 20 collection cycles.' :
              'Direct status changes are kept in this window until you reload. Resource history requires the private incident service.'}</p>
          </article>
          </>}
        </section>
      </main>
    </div>

    <footer className="application-footer">
      <div className="footer-information">
        <section className="footer-section footer-apis" aria-label="Monitoring APIs">
          <h2 className="footer-section-title">MONITORING APIS</h2>
          <div className="footer-api-list">
            {(['prometheus','grafana'] as const).map(brand => {
              const check = services.find(row => row.id === brand + '-api');
              return <div className="footer-source" key={brand}>
                <SourceBrand source={brand} /><span className={'source-indicator ' + statusTone(check?.status ?? 'UNKNOWN')} aria-hidden="true" />
                <span>{brand === 'prometheus' ? 'Prometheus' : 'Grafana'}</span><small>{check?.status ?? 'Not connected'}</small>
              </div>;
            })}
          </div>
        </section>
        <section className="footer-section footer-store" aria-label="Local incident store">
          <h2 className="footer-section-title">LOCAL INCIDENT STORE</h2>
          <p>{privateFeed ? live ? 'PostgreSQL · cycle #'+live.log[0]?.sequence : 'Incident updates '+localStatus.toLowerCase() : 'Status changes in this window only.'}</p>
        </section>
      </div>
      <div className="footer-bottom">
        <div className="footer-product-meta">
          <span>IT-NOTIFIER <i>·</i> BROWSER CLIENT</span>
          <span>READ-ONLY MONITORING <i>·</i> NO INBOUND LISTENER</span>
        </div>
        <span className="footer-copyright">Copyright (c) 2026 DegsTerin. All rights reserved.</span>
      </div>
    </footer>
  </div>;
}
