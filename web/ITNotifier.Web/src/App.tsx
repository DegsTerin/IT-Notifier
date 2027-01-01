import { databaseLabels, monitoringLabels } from './config/monitored-environments';
import { LayoutPreference, useLayout } from './LayoutPreference';
import { Icon } from './Icon';
import { IncidentPanel } from './IncidentPanel';
import { privateFeed, useIncidents } from './services/use-incidents';
import { readPreference, savePreference } from './services/preferences';
import { isStatusPreview } from './services/monitoring-client';
import { NotificationSettings } from './NotificationSettings';
import { useMonitoring } from './services/use-monitoring';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { useApiLiveness } from './services/use-api-liveness';
import { buildEnvironmentCards, statusTone } from './services/monitoring-adapter';
import type { EnvironmentCardModel, EnvironmentCardService } from './types/monitoring';

type Page = 'overview' | 'alerts' | 'history' | 'sources' | 'settings';
type Theme = 'system' | 'light' | 'dark';

const navigation: { id: Page; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'alerts', label: 'Active alerts', icon: 'alerts' },
  { id: 'history', label: 'Incident history', icon: 'history' },
  { id: 'sources', label: 'Monitoring APIs', icon: 'sources' },
  { id: 'settings', label: 'Preferences', icon: 'settings' },
];

const pages: Record<Page, { title: string; subtitle?: string }> = {
  overview: { title: 'Infrastructure overview', subtitle: 'Operational health across your monitored environment.' },
  alerts: { title: 'Active alerts', subtitle: 'Current incidents that require monitoring or action.' },
  history: { title: 'Incident history', subtitle: 'Status changes, incident transitions and recoveries.' },
  sources: { title: 'Monitoring APIs', subtitle: 'Connectivity and status of the Prometheus and Grafana APIs.' },
  settings: { title: 'Preferences', subtitle: 'Notifications, sound, appearance and local incident history.' },
};

function Status({ label = 'UNKNOWN', tone = 'unknown' }: { label?: string; tone?: string }) {
  return <span className={`status-badge ${tone}`}>{label}</span>;
}

function Metric({ label, value, total, tone, icon, caption }: {
  label: string; value: number; total: number; tone: string; icon: string; caption?: string;
}) {
  if (caption) return <article className={`metric-card ${tone}`}>
    <span className="metric-icon"><Icon name={icon} size={21} /></span>
    <h2 className="metric-label">{label}</h2>
    <strong className="metric-value">{!total ? '—' : tone === 'primary' ? `${value}/${total}` : value}</strong>
    <span className="metric-caption">{caption}</span>
  </article>;

  const percent = total ? Math.round(100 * value / total) : null;
  return <article className={`metric-card ${tone}`}>
    <span className="metric-icon"><Icon name={icon} size={23} /></span>
    <div className="metric-content">
      <h2 className="metric-label">{label}</h2>
      <strong className="metric-value">{total ? value : '—'}{total > 0 && <small> / {total}</small>}</strong>
    </div>
    <div className="metric-ring" aria-hidden="true" style={{'--percentage': (percent ?? 0) + '%'} as React.CSSProperties}>
      <svg viewBox="0 0 80 80">
        <circle cx="40" cy="40" r="36" />
        {percent !== null && <circle cx="40" cy="40" r="36" pathLength="100"
          strokeDasharray={`${percent} 100`} transform="rotate(-90 40 40)" />}
      </svg>
      <span>{percent === null ? '—' : percent + '%'}</span>
    </div>
  </article>;
}

function SourceBrand({ source }: { source: 'prometheus' | 'grafana' | 'loki' }) {
  return <img className={`source-brand ${source}`} src={`${import.meta.env.BASE_URL}brands/${source}.svg`} alt="" />;
}

const serviceFilters = {
  'All services': () => true,
  'Down or degraded': (row: EnvironmentCardService) => row.status === 'DOWN' || row.status === 'DEGRADED',
  'Unknown': (row: EnvironmentCardService) => row.status === 'UNKNOWN',
};
type ServiceFilter = keyof typeof serviceFilters;

function Environments({ cards, classic, focus }: {
  cards: EnvironmentCardModel[]; classic: boolean; focus: boolean;
}) {
  const [filter, setFilter] = useState<ServiceFilter>('All services');
  const services = cards.flatMap(card => card.services);
  const showFilters = focus && services.some(row => row.coverage);
  const selected = showFilters ? filter : 'All services';
  const degraded = services.filter(row => row.status === 'DEGRADED').length;
  const visible = cards.map(environment => ({
    environment, rows: environment.services.filter(serviceFilters[selected]),
  })).filter(card => card.rows.length);
  return <section className="footprint-section">
    <div className="section-heading">
      <h2>Environments <span>{visible.length}</span></h2>
      {showFilters ? <div className="service-filters" role="group" aria-label="Filter services">
        {(Object.keys(serviceFilters) as ServiceFilter[]).map(option =>
          <button key={option} aria-pressed={selected === option} onClick={() => setFilter(option)}>
            {option} <strong>{services.filter(serviceFilters[option]).length}</strong>
          </button>)}
      </div> : <div>{degraded > 0 && <strong className="degraded-count">{degraded} degraded · </strong>}
        {services.length} services</div>}
    </div>
    <div className="environment-grid">
      {visible.map(({ environment, rows }) => (
        <EnvironmentCard key={environment.id} environment={environment} rows={rows} classic={classic} />
      ))}
    </div>
    {!visible.length && <p className="incident-empty" role="status">
      {selected === 'Unknown' ? 'No services with unknown status.' : 'No services reported down or degraded.'}
    </p>}
  </section>;
}

function EnvironmentCard({ environment, rows, classic }: {
  environment: EnvironmentCardModel; rows: EnvironmentCardModel['services']; classic: boolean;
}) {
  const systemIcon = environment.platformIcon === 'windows' || environment.platformIcon === 'docker'
    ? environment.platformIcon : 'ubuntu';
  const up = environment.services.filter(service => service.status === 'UP').length;
  const hasData = environment.services.some(service => service.coverage);

  const heading = <>
    <img className="platform-mark" src={`${import.meta.env.BASE_URL}brands/${environment.platformIcon}.svg`} alt="" />
    <span><strong>{environment.platform}</strong><small>{environment.role}</small></span>
  </>;
  const system = <div className="platform-detail">
    <span className={`platform-symbol ${systemIcon}-symbol`}>
      <img src={`${import.meta.env.BASE_URL}brands/${systemIcon}.svg`} alt="" width="32" height="32" />
    </span>
    <span><strong>{environment.system}</strong><small>{environment.systemDetail}</small></span>
    <small className="environment-detail">{environment.tag} · Host health {environment.status.toLowerCase()}</small>
    <small className="environment-detail">{environment.statusDetail}</small>
  </div>;

  return <article className="environment-card" data-environment-id={environment.id}>
    <details className="environment-details" open={classic}>
      <summary className="environment-title">{heading}<Icon name="chevron" /></summary>
      {system}
    </details>
    <div className="service-list">
      <div className="service-summary"><strong>{rows.length === environment.services.length ? 'Services' : 'All services'}</strong>
        <span>{hasData ? up : '—'} / {environment.services.length} up</span>
      </div>
      <div className="service-status-list">
        {rows.map(service => (
          <div className="service-status-row" key={service.id} data-service-id={service.id}
            data-coverage={service.coverage} data-freshness={service.freshness}>
            <span className="service-name" title={service.detail ?? service.description}>
              {service.brandIcon && <img className="service-brand" src={`${import.meta.env.BASE_URL}brands/${service.brandIcon}.svg`} alt="" aria-hidden="true" />}
              <span>{service.name}</span>
            </span>
            <Status label={service.status} tone={statusTone(service.status)} />
          </div>
        ))}
      </div>
    </div>
  </article>;
}

export default function App() {
  const [page, setPage] = useState<Page>('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const layoutPreference = useLayout();
  const classic = layoutPreference.layout === 'classic';
  const focus = layoutPreference.layout === 'focus';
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

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) return;

    const syncColour = () => {
      meta.content = getComputedStyle(root).getPropertyValue('--canvas').trim();
    };
    syncColour();
    if (theme !== 'system') return;
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    media?.addEventListener('change', syncColour);
    return () => media?.removeEventListener('change', syncColour);
  }, [theme]);

  useEffect(() => {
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
          e.data?.kind === 'it-notifier-open' && (e.data.fragment === '#alerts' || e.data.fragment === '#history')) {
        setPage(e.data.fragment === '#history' ? 'history' : 'alerts');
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
  const alertCount = incidents.stale ? undefined : incidents.feed?.active.length;
  const degraded = count('DEGRADED');
  const total = source ? services.length : 0;
  const localStatus = incidents.failed ? 'Unavailable' : incidents.stale ? 'Stale' : live ? 'Online' : 'Checking';
  const cycleTheme = () => setTheme(current => current === 'system' ? 'light' : current === 'light' ? 'dark' : 'system');
  const themeLabel = theme === 'system' ? 'Follow Windows' : theme === 'light' ? 'Light' : 'Dark';
  const themeIcon = theme === 'system' ? 'monitor' : theme === 'light' ? 'sun' : 'moon';
  const apiState = privateFeed ? localStatus : api.state;

  const navigationBar = <nav className="navigation" id="primary-navigation" aria-label="Main navigation" data-open={menuOpen}>
    {navigation.map(item => <button key={item.id} className="navigation-button"
      onClick={() => navigateToPage(item.id)} aria-current={page === item.id ? 'page' : undefined}>
      <Icon name={item.icon} size={19} /><span>{item.label}</span>
      {item.id === 'alerts' && !!alertCount && <span className="navigation-count">{alertCount}</span>}
    </button>)}
  </nav>;
  const liveness = <span className="api-liveness" data-state={apiState} role="status"
    title={!privateFeed && api.checkedAt ? 'Checked ' + api.checkedAt.toLocaleTimeString() : undefined}>
    {privateFeed ? 'Incident API '+apiState : 'API '+apiState}
  </span>;

  const activity = <section className="activity-grid">
    <IncidentPanel incidents={incidents} triage={focus} open={() => navigateToPage('alerts')}/>
    <IncidentPanel incidents={incidents} history open={() => navigateToPage('history')}/>
  </section>;

  return <div className="application-shell" data-layout={layoutPreference.layout}>
    <header className="application-toolbar">
      <div className="toolbar-inner">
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
          <img src={import.meta.env.BASE_URL + 'it-notifier-mark.svg'} alt="" />
          <span><strong>IT-Notifier</strong></span>
        </a>
        {navigationBar}
        <div className="toolbar-controls">
          {liveness}
          <button className="toolbar-icon-button" type="button" onClick={cycleTheme} aria-label={`Appearance: ${themeLabel}. Change theme`} title={`Appearance: ${themeLabel}`}>
            <Icon name={themeIcon} size={19} />
          </button>
          <button
            className="toolbar-icon-button refresh-button"
            type="button"
            onClick={() => { api.refresh(); incidents.refresh(); monitoring.load(); }}
            aria-label="Check API availability"
            title="Check API availability"
          >
            <Icon name="refresh" size={19} />
          </button>
        </div>
      </div>
    </header>

    <main className="main-content">
      <header className="page-heading">
        <div>
          <h1>{pages[page].title}</h1>
          {page !== 'overview' && <p>{pages[page].subtitle}</p>}
        </div>
        {page === 'overview' && (
          <div className="prometheus-status" role="status" aria-label="Prometheus monitoring" aria-live="polite">
            {monitoringSnapshot ? (
              <span className="prometheus-availability" title="Prometheus target inventory">
                <SourceBrand source="prometheus" />
                <span className={`source-indicator ${availability === 'AVAILABLE' ? 'healthy' : availability === 'UNAVAILABLE' ? 'critical' : 'unknown'}`} aria-hidden="true" />
                Prometheus {availability.charAt(0) + availability.slice(1).toLowerCase()}
              </span>
            ) : privateFeed && (incidents.failed || incidents.stale) ? 'Incident data unavailable.' : monitoring.error ?? 'Loading monitoring data...'}
            {monitoringSnapshot?.checkedAt && (
              <span className="prometheus-checked">
                <Icon name="clock" size={17} /> Checked <time dateTime={monitoringSnapshot.checkedAt}>{new Date(monitoringSnapshot.checkedAt).toLocaleTimeString()}</time>
              </span>
            )}
          </div>
        )}
      </header>

      <section className={page === 'settings' ? 'settings-page' : undefined}>
        {page === 'settings' && <LayoutPreference {...layoutPreference} />}
        <NotificationSettings startup theme={theme} onNotified={incidents.recordNotice} changes={incidents.changes}
          connected={!!monitoring.snapshot && !!incidents.feed && !incidents.stale}
          navigate={navigateToPage} feed={privateFeed ? incidents.feed : null}
          visible={page==='settings'} open={openNotifications}/>
        {page==='settings' && <>
        <article className="detail-panel settings-panel">
          <h2>Appearance</h2>
          <p>Choose how the application looks. Follow Windows automatically tracks the Windows app colour preference when supported.</p>
          <div className="preference-row"><span>Current theme</span><strong>{theme === 'system' ? 'Follow Windows' : theme === 'dark' ? 'Dark' : 'Light'}</strong></div>
        </article>
        <article className="detail-panel settings-panel">
          <h2>Local incident history</h2>
          <p>{privateFeed ? 'The private incident service shows the latest 100 changes and 20 collection cycles.' :
            isStatusPreview() ? 'The local preview can save up to 100 status changes and 20 collection cycles in this browser.' :
            'This page keeps up to 100 status changes and 20 collection cycles in memory. Reloading or closing it clears the history. Changes between checks can be missed.'}</p>
        </article>
        </>}
      </section>

      {page === 'overview' && <div className="overview-page">
        <section className="metrics-grid" aria-label="Infrastructure metrics">
          <Metric label="Direct coverage" value={direct} total={total} tone="primary" icon="server" caption={classic ? 'Across four environments' : undefined} />
          <Metric label="Services up" value={count('UP')} total={total} tone="healthy" icon="pulse" caption={classic ? 'Confirmed available' : undefined} />
          <Metric label="Services down" value={count('DOWN')} total={total} tone="critical" icon="down" caption={classic ? 'Confirmed unavailable' : undefined} />
          <Metric label="Unknown" value={count('UNKNOWN')} total={total} tone="unknown" icon="question" caption={classic ? (total ? degraded + ' degraded' : 'Waiting for monitoring data') : undefined} />
        </section>

        {focus && activity}
        <Environments cards={environmentCards} classic={classic} focus={focus} />

        {!focus && activity}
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
              <span><h2>{monitoringLabels[brand]}</h2>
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

    </main>

    <footer className="application-footer">
      <div className="footer-information">
        <section className="footer-section footer-apis" aria-label="Monitoring APIs">
          <div className="footer-api-list">
            {(['prometheus','grafana','loki'] as const).map(brand => {
              const check = services.find(row => row.id === (brand === 'loki' ? 'loki' : brand + '-api'));
              return <div className="footer-source" key={brand}>
                <SourceBrand source={brand} />
                <span>{monitoringLabels[brand]}</span><Status label={check?.status ?? 'Not connected'} tone={statusTone(check?.status ?? 'UNKNOWN')} />
              </div>;
            })}
          </div>
        </section>
        <section className="footer-section footer-store" aria-label="Local incident store">
          <Icon name="history" />
          <p>{privateFeed ? live ? databaseLabels.postgresql+' · cycle #'+live.log[0]?.sequence : 'Incident updates '+localStatus.toLowerCase() : isStatusPreview() && incidents.stored ? 'Status history saved in the local preview.' : 'Status history until this page reloads.'}</p>
        </section>
      </div>
      <div className="footer-bottom">
        <div className="footer-product-meta">
          <span>READ-ONLY MONITORING</span>
        </div>
        <span className="footer-copyright">Copyright (c) 2026 DegsTerin. All rights reserved.</span>
      </div>
    </footer>
  </div>;
}
