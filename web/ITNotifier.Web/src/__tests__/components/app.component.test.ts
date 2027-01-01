import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../App';
import { displayLabel } from '../../config/monitored-environments';
import example from '../../../docs/monitoring-snapshot.example.json';
import type { MonitoringSnapshot } from '../../types/monitoring';

// jsdom exposes an unavailable localStorage getter that shadows the real one.
declare const jsdom: { window: Pick<Window, 'localStorage'> };

vi.stubGlobal('fetch', vi.fn());
const mockFetch = vi.mocked(fetch);

function monitoringResponse(availability: 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN', checkedAt: string | null) {
  const snapshot = structuredClone(example) as MonitoringSnapshot;
  snapshot.checkedAt = checkedAt;
  snapshot.generatedAt = availability === 'UNKNOWN'
    ? new Date(Date.parse(checkedAt ?? example.generatedAt) + 45_000).toISOString()
    : checkedAt!;
  for (const source of snapshot.sources) {
    if (source.id === 'prometheus' || availability === 'UNKNOWN') source.availability = availability;
    source.lastSuccessAt = source.availability === 'AVAILABLE' ? checkedAt : null;
    source.errorCode = source.availability === 'UNKNOWN' ? 'WORKER_STALE'
      : source.availability === 'UNAVAILABLE' ? 'SOURCE_UNAVAILABLE' : null;
  }
  for (const env of snapshot.environments) {
    for (const service of env.services) {
      service.checkedAt = checkedAt;
      const source = snapshot.sources.find(item => item.id === service.sourceId)!;
      if (source.errorCode) {
        service.status = 'UNKNOWN';
        service.lastKnownStatus = null;
        service.isAvailable = false;
        service.errorCode = source.errorCode;
        service.freshness = 'MISSING';
      }
      service.observedAt = service.isAvailable ? checkedAt : null;
    }
    env.healthyTargetCount = env.services.filter(service => service.status === 'UP').length;
  }
  return Response.json(snapshot);
}

describe('App component', () => {
  it('shows direct database results independently of their healthy exporters', async () => {
    const snapshot: MonitoringSnapshot = await monitoringResponse('AVAILABLE', new Date().toISOString()).json();
    for (const env of snapshot.environments) {
      const db = env.services.find(row => row.coverage === 'INDIRECT');
      if (!db) continue;
      const status = db.id === 'mysql' ? 'DOWN' : 'UP';
      Object.assign(db, { coverage: 'DIRECT', status, lastKnownStatus: status, observedAt: snapshot.checkedAt,
        isAvailable: true, freshness: 'CURRENT', errorCode: status === 'DOWN' ? 'CONNECTION_FAILED' : null });
      env.directCount++;
      if (status === 'UP') env.healthyTargetCount++;
    }
    mockFetch.mockResolvedValueOnce(Response.json(snapshot));
    const { container } = render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    for (const id of ['mysql', 'mysql-exporter', 'postgresql', 'mongodb', 'mssql-server']) {
      const row = container.querySelector('[data-service-id="' + id + '"]');
      expect(row).toHaveAttribute('data-coverage', 'DIRECT');
      expect(row).toHaveTextContent(id === 'mysql' ? 'DOWN' : 'UP');
    }
  });

  beforeEach(() => {
    mockFetch.mockReset();
    vi.stubGlobal('fetch', mockFetch);
    jsdom.window.localStorage.clear();
    vi.stubGlobal('localStorage', jsdom.window.localStorage);
    mockFetch.mockImplementation(async () => Response.json(example));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('can render and change theme when browser storage is blocked', async () => {
    const blocked = () => { throw new DOMException('Storage blocked', 'SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    expect(document.documentElement.dataset.theme).toBe('system');
    fireEvent.click(screen.getByRole('button', { name: /Change theme/ }));
    expect(document.documentElement.dataset.theme).not.toBe('system');
  });

  it('ignores persisted preview records on a public page and retains non-sensitive preferences', async () => {
    const origin = 'https://it-notifier.degsterin.com';
    vi.stubGlobal('location',{origin,href:origin+'/',hash:''});
    localStorage.setItem('it-notifier-layout','focus');
    const at = Date.now()-1000;
    const check = {name:'Seeded',host:'Test',status:'DOWN',key:'test/check',detail:'Direct'};
    const entry = {...check,at};
    const seed = JSON.stringify({at,generatedAt:at,checks:[check],active:[entry],history:[entry],log:[]});
    localStorage.setItem('it-notifier-status-v1',seed);
    localStorage.setItem('it-notifier-status-notices-v1',JSON.stringify([at+'/test/check']));
    const first = render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    expect(first.container).not.toHaveTextContent('Seeded');
    fireEvent.click(screen.getByRole('button',{name:'Logs'}));
    expect(await screen.findByText('Collection log')).toBeVisible();
    expect(localStorage.getItem('it-notifier-status-v1')).toBe(seed);
    expect(localStorage.getItem('it-notifier-status-notices-v1')).toBe(JSON.stringify([at+'/test/check']));
    first.unmount();
    mockFetch.mockRejectedValue(new Error('Offline'));
    const second = render(createElement(App));
    await screen.findByText('Snapshot unavailable.');
    expect(second.container.querySelector('[data-layout="focus"]')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'Logs'}));
    expect(screen.queryByText('Collection log')).toBeNull();
    expect(second.container).not.toHaveTextContent('Seeded');
  });

  it('defaults to Modern and saves explicit choices independently of theme and alerts', async () => {
    localStorage.setItem('it-notifier-theme', 'dark');
    localStorage.setItem('it-notifier-sound', 'on');
    let view = render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    expect(view.container.querySelector('[data-layout="modern"]')).toBeVisible();
    expect(view.container.querySelectorAll('.metric-ring')).toHaveLength(4);
    for (const choice of ['Classic','Focus','Modern']) {
      fireEvent.click(screen.getByRole('button', { name:'Preferences' }));
      const calls = mockFetch.mock.calls.length;
      fireEvent.click(screen.getByRole('radio', { name:choice }));
      expect(screen.getByRole('radio', { name:choice })).toBeChecked();
      expect(mockFetch.mock.calls).toHaveLength(calls);
      expect(localStorage.getItem('it-notifier-layout')).toBe(choice.toLowerCase());
      expect(localStorage.getItem('it-notifier-theme')).toBe('dark');
      expect(localStorage.getItem('it-notifier-sound')).toBe('on');
      view.unmount();
      view = render(createElement(App));
      await screen.findByText(/Prometheus Available/);
      expect(view.container.querySelector('.application-shell')).toHaveAttribute('data-layout',choice.toLowerCase());
      expect(view.container.querySelector('.toolbar-inner > .navigation')).toBeInTheDocument();
      expect(view.container.querySelectorAll('.environment-details[open]')).toHaveLength(choice==='Classic'?4:0);
    }
  });

  describe.each(['modern', 'classic', 'focus'])('%s active evidence', layout => {
    const hyperv = example.environments.find(env => env.id === 'ubuntu-hyperv')!.monitorHost;
    const wsl = example.environments.find(env => env.id === 'ubuntu-wsl2')!.monitorHost;
    const rows = (list: 'Alerts' | 'Incidents') =>
      Array.from(screen.getByRole('list', {name:list}).children);
    const exporter = (host: string) => rows('Alerts').find(item =>
      item.textContent?.includes(host) && item.textContent.includes('Prometheus Node Exporter'))!;
    const statuses = (list: 'Alerts' | 'Incidents') =>
      rows(list).map(item => item.querySelector('.status-badge')!.textContent);

    beforeEach(() => {
      localStorage.setItem('it-notifier-layout', layout);
      vi.useFakeTimers();
    });
    afterEach(() => { vi.useRealTimers(); });

    async function poll(state: 'UP' | 'DOWN' | 'DEGRADED' | 'UNKNOWN' | 'STALE' | 'OUTAGE' | 'EXPIRED',
      otherDown = false) {
      const first = !mockFetch.mock.calls.length;
      const time = Date.now() + (first ? 0 : 15000);
      const stamp = new Date(time).toISOString();
      const source = state === 'OUTAGE' ? 'UNAVAILABLE' : state === 'EXPIRED' ? 'UNKNOWN' : 'AVAILABLE';
      const data: MonitoringSnapshot = await monitoringResponse(source, stamp).json();
      if (source === 'AVAILABLE') {
        for (const env of data.environments) {
          const service = env.services.find(row => row.id === 'node-exporter');
          if (!service || (env.monitorHost !== hyperv && !otherDown)) continue;
          const status = env.monitorHost === hyperv ? state : 'DOWN';
          if (status === 'UNKNOWN' || status === 'STALE') {
            Object.assign(service, { status:'UNKNOWN', isAvailable:false,
              freshness:status === 'STALE' ? 'STALE' : 'MISSING',
              errorCode:status === 'STALE' ? 'SIGNAL_STALE' : 'TARGET_MISSING',
              observedAt:status === 'STALE' ? new Date(time-80000).toISOString() : null,
              lastKnownStatus:status === 'STALE' ? 'DOWN' : null });
          } else {
            Object.assign(service, {status,lastKnownStatus:status,errorCode:status === 'DOWN' ? 'SCRAPE_FAILED' : null});
          }
          env.healthyTargetCount = env.services.filter(row => row.status === 'UP').length;
        }
      }
      mockFetch.mockResolvedValueOnce(Response.json(data));
      await act(async () => {
        if (first) render(createElement(App));
        else await vi.advanceTimersByTimeAsync(15000);
      });
      expect(screen.getByRole('status',{name:'Prometheus monitoring'})).toHaveTextContent(
        source === 'AVAILABLE' ? 'Prometheus Available' : source === 'UNAVAILABLE' ? 'Prometheus Unavailable' : 'Prometheus Unknown');
      return stamp;
    }

    it.each(['UNKNOWN','STALE'] as const)('isolates %s evidence from the other Node Exporter in a fresh snapshot', async loss => {
      await poll('UP');
      const opened = await poll('DOWN',true);
      expect(statuses('Alerts')).toEqual(['DOWN','DOWN']);
      await poll(loss,true);
      expect(screen.queryByText(/Updates unavailable/)).toBeNull();
      const affected = exporter(hyperv);
      expect(affected.querySelector('img.service-brand')).toHaveAttribute('src', '/brands/ubuntu.svg');
      expect(rows('Incidents')[0].querySelector('img.service-brand')).toHaveAttribute('src', '/brands/ubuntu.svg');
      expect(affected.querySelector('.status-badge')).toHaveTextContent(/^Last DOWN$/);
      expect(affected.querySelector('.status-badge')).toHaveClass('unknown');
      expect(affected.querySelector('time')).toHaveAttribute('datetime',opened);
      expect(affected).toHaveTextContent('Awaiting fresh evidence');
      expect(exporter(wsl).querySelector('.status-badge')).toHaveTextContent(/^DOWN$/);
      expect(exporter(wsl).querySelector('.status-badge')).toHaveClass('critical');
      expect(statuses('Incidents')).toEqual(['DOWN','DOWN']);
      await poll('DOWN',true);
      expect(statuses('Alerts')).toEqual(['DOWN','DOWN']);
      expect(exporter(hyperv).querySelector('time')).toHaveAttribute('datetime',opened);
      expect(statuses('Incidents')).toEqual(['DOWN','DOWN']);
    });

    it.each(['DOWN','DEGRADED'] as const)('retains the first %s observation until confirmed recovery', async state => {
      const opened = await poll(state);
      await poll('UNKNOWN');
      expect(statuses('Alerts')).toEqual(['Last '+state]);
      expect(exporter(hyperv).querySelector('time')).toHaveAttribute('datetime',opened);
      expect(statuses('Incidents')).toEqual([state]);
      await poll('UP');
      expect(screen.queryByRole('list',{name:'Alerts'})).toBeNull();
      expect(statuses('Incidents')).toEqual(['UP',state]);
      expect(rows('Incidents')[1].querySelector('time')).toHaveAttribute('datetime',opened);
    });

    it('marks a retained alert as last known when the whole snapshot is unavailable', async () => {
      const opened = await poll('DOWN');
      mockFetch.mockRejectedValueOnce(new Error('Offline'));
      await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
      expect(screen.getByText('Snapshot unavailable.')).toBeVisible();
      expect(statuses('Alerts')).toEqual(['Last DOWN']);
      expect(exporter(hyperv).querySelector('time')).toHaveAttribute('datetime',opened);
      expect(statuses('Incidents')).toEqual(['DOWN']);
      expect(rows('Incidents')[0].querySelector('.status-badge')).toHaveClass('critical');
    });

    it('distinguishes a current source outage from a globally expired snapshot', async () => {
      await poll('DOWN');
      const outage = await poll('OUTAGE');
      expect(statuses('Alerts').sort()).toEqual(['Last DOWN','UNAVAILABLE']);
      expect(screen.queryByText(/Updates unavailable/)).toBeNull();
      await poll('EXPIRED');
      expect(screen.getAllByText(/Updates unavailable/)).toHaveLength(2);
      expect(statuses('Alerts').sort()).toEqual(['Last DOWN','Last UNAVAILABLE']);
      expect(statuses('Incidents')).toEqual(['UNAVAILABLE','DOWN']);
      const source = rows('Alerts').find(item => item.textContent?.includes('Prometheus inventory'))!;
      expect(source.querySelector('img.service-brand')).toHaveAttribute('src', '/brands/prometheus.svg');
      expect(source.querySelector('time')).toHaveAttribute('datetime',outage);
      fireEvent.click(screen.getByRole('button',{name:/View alerts/}));
      expect(screen.getByText('Last UNAVAILABLE')).toHaveClass('unknown');
      expect(screen.getByText('Last DOWN')).toHaveClass('unknown');
    });
  });

  it('prioritises Focus alerts, filters services and separates lost evidence from outages', async () => {
    localStorage.setItem('it-notifier-layout', 'focus');
    const now = Date.now();
    const snapshot: MonitoringSnapshot = await monitoringResponse('AVAILABLE', new Date(now-15000).toISOString()).json();
    const host = snapshot.environments[0];
    const [linux, mysql] = host.services;
    linux.status = linux.lastKnownStatus = 'DEGRADED';
    mysql.status = mysql.lastKnownStatus = 'DOWN';
    mysql.errorCode = 'SCRAPE_FAILED';
    host.healthyTargetCount = 0;
    mockFetch.mockResolvedValueOnce(Response.json(snapshot));
    const {container} = render(createElement(App));
    const list = await screen.findByRole('list', {name:'Alerts'});
    const summaries = list.querySelectorAll('summary');
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toHaveTextContent('MySQL Exporter');
    expect(summaries[0]).toHaveTextContent('First seen');
    expect(summaries[1]).toHaveTextContent('Prometheus Node Exporter');
    fireEvent.click(summaries[0]);
    const details = list.querySelector('details[open]')!;
    expect(details).toHaveTextContent('scrape failed');
    expect(details).toHaveTextContent('DOWN · First observation');
    expect(details).not.toHaveTextContent('DEGRADED');

    const rows = () => container.querySelectorAll('.service-status-row');
    fireEvent.click(screen.getByRole('button',{name:'Down or degraded 2'}));
    expect(rows()).toHaveLength(2);
    expect(container.querySelectorAll('.environment-card')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button',{name:'Unknown 4'}));
    expect(rows()).toHaveLength(4);
    expect(container.querySelectorAll('.service-status-row[data-coverage="INDIRECT"]')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button',{name:'All services 14'}));
    expect(rows()).toHaveLength(14);
    fireEvent.click(screen.getByRole('button',{name:'Unconfirmed'}));
    const unknown = screen.getByRole('list',{name:'Unconfirmed'});
    expect(unknown.children).toHaveLength(4);
    expect(unknown).toHaveTextContent('Microsoft SQL Server 2025');
    fireEvent.click(screen.getByRole('button',{name:'Alerts'}));
    mockFetch.mockImplementation(async () => monitoringResponse('UNAVAILABLE', new Date(now).toISOString()));
    fireEvent.click(screen.getByRole('button',{name:'Check API availability'}));
    await screen.findByText(/Prometheus Unavailable/);
    const updated = screen.getByRole('list',{name:'Alerts'});
    await waitFor(() => expect(updated.querySelector('summary')).toHaveTextContent('Prometheus inventory'));
    expect(updated).toHaveTextContent('Last DOWN');
    expect(updated).toHaveTextContent('Awaiting fresh evidence');
    expect(updated).toHaveTextContent('source unavailable');
    expect(updated).not.toHaveTextContent('scrape failed');
  });

  it('falls back to Modern if a saved layout is unrecognised', async () => {
    localStorage.setItem('it-notifier-layout', 'invalid');
    const {container} = render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    expect(container.querySelector('[data-layout="modern"]')).toBeVisible();
  });

  it('keeps the selected layout in memory if storage is unavailable', async () => {
    const blocked = () => { throw new DOMException('Storage blocked', 'SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preferences' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Focus' }));
    expect(screen.getByText(/This layout applies to this visit only/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    expect(document.querySelectorAll('.environment-details')).toHaveLength(4);
  });

  it.each(['modern','classic','focus'])('keeps every dashboard record accessible in %s', async layout => {
    vi.stubGlobal('location',{origin:'http://127.0.0.1:4175',href:'http://127.0.0.1:4175/',hash:''});
    const at = Date.now()-10000;
    localStorage.setItem('it-notifier-layout', layout);
    const checks = Array.from({length:8}, (_,i) => ({
      name:'Service '+i, key:'test/check-'+i, host:'Test', status:'DOWN', detail:'Direct',
    }));
    const history = checks.map((row,i)=>({...row,at:at-i*1000}));
    const log = history.map(({at})=>({at,sequence:at,unknown:0,summary:'8 down',records:['Example check']}));
    localStorage.setItem('it-notifier-status-v1',JSON.stringify({at,generatedAt:at,checks,history,active:history,log}));
    localStorage.setItem('it-notifier-status-notices-v1',JSON.stringify(
      history.slice(0,6).map(row=>row.at+'/'+row.key)));
    mockFetch.mockRejectedValue(new Error('Offline'));
    render(createElement(App));
    await screen.findByText('Snapshot unavailable.');
    for (const name of ['Alerts','Incidents','Notifications','Logs','Latest checks']) {
      fireEvent.click(screen.getByRole('button',{name}));
      const list = screen.getByRole('list',{name});
      expect(list).toHaveAttribute('tabindex','0');
      expect(list.children).toHaveLength(name === 'Notifications' ? 6 : 8);
      if (name==='Logs') {
        fireEvent.click(list.querySelector('summary')!);
        expect(list.querySelector('details')).toHaveAttribute('open');
        expect(list).toHaveTextContent('Example check');
      }
    }
  });

  it('renders page heading', async () => {
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    expect(screen.getByRole('heading', { level: 1, name: 'Infrastructure overview' })).toBeInTheDocument();
  });

  it('shows footer copyright', async () => {
    render(createElement(App));
    await screen.findByText('Copyright (c) 2026 DegsTerin. All rights reserved.');
  });

  it('shows read-only monitoring and the scope of public status history in the footer', async () => {
    await act(async () => { render(createElement(App)); });
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent('READ-ONLY MONITORING');
    expect(footer).toHaveTextContent('Status history until this page reloads.');
  });

  it('does not display a login prompt or GitHub sign-in UI', async () => {
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    expect(screen.queryByText('Sign in with GitHub')).not.toBeInTheDocument();
    expect(screen.queryByText('Open GitHub')).not.toBeInTheDocument();
    expect(screen.queryByText('Sign out')).not.toBeInTheDocument();
    expect(screen.queryByText('Cancel')).not.toBeInTheDocument();
    expect(screen.queryByText('Private monitoring')).not.toBeInTheDocument();
    expect(screen.queryByText('Sign in to check all 13 services.')).not.toBeInTheDocument();
  });

  it('opens notification and sound controls directly from Preferences without login', async () => {
    vi.stubGlobal('AudioContext', class {});
    await act(async () => { render(createElement(App)); });
    const menu = screen.queryByRole('button', { name: 'Open navigation menu' });
    if (menu) fireEvent.click(menu);
    fireEvent.click(screen.getByRole('button', { name: 'Preferences' }));
    expect(screen.getByRole('button', { name: 'Simulate alert' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Test local notification' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Test sound' })).toBeEnabled();
    expect(screen.queryByText(/sign in|sign out|GitHub|log in/i)).not.toBeInTheDocument();
    expect(mockFetch.mock.calls.some(([url]) => String(url).includes('/auth/'))).toBe(false);
  });

  it('fetches the monitoring snapshot without authentication headers', async () => {
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    // The snapshot loads automatically without authentication
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    const callUrl = mockFetch.mock.calls[0]![0];
    expect(String(callUrl)).toContain('/api/v1/monitoring/snapshot');
    // No Authorization header sent for public snapshot
    const options = mockFetch.mock.calls[0]![1] ?? {};
    const optionsText = JSON.stringify(options);
    expect(optionsText).not.toContain('authorization');
    expect(optionsText).toContain('"credentials":"omit"');
  });

  it('displays all four environments', async () => {
    await act(async () => { render(createElement(App)); });
    const envNames = [
      'Hyper-V',
      'WSL 2',
      'Windows Server 2025',
      'Docker'
    ];
    for (const name of envNames) {
      expect(screen.getAllByText(name, { exact: false }).length).toBeGreaterThan(0);
    }
  });

  it('keeps all fourteen service badges unknown until the first response', async () => {
    let resolve!: (response: Response) => void;
    mockFetch.mockReturnValueOnce(new Promise<Response>(done => { resolve = done; }));
    const { container } = render(createElement(App));
    const badges = () => [...container.querySelectorAll('.service-status-row .status-badge')]
      .map(badge => badge.lastChild?.textContent?.trim());
    expect(badges()).toEqual(Array(14).fill('UNKNOWN'));
    await act(async () => resolve(Response.json(example)));
    expect(badges().filter(status => status === 'UP')).toHaveLength(10);
    expect(badges().filter(status => status === 'UNKNOWN')).toHaveLength(4);
  });

  it('displays all fourteen services', async () => {
    const { container } = render(createElement(App));
    await act(async()=>{});
    const services = within(container.querySelector<HTMLElement>('.environment-grid')!);
    expect(services.getAllByText('Ubuntu · Prometheus Node Exporter')).toHaveLength(2);
    const serviceNames = [
      'MySQL Community Server', 'MySQL Exporter',
      'Grafana Loki', 'Grafana Server', 'PostgreSQL', 'PostgreSQL Exporter', 'Prometheus Server',
      'Microsoft SQL Server 2025', 'Windows Exporter',
      'Docker Engine Metrics', 'MongoDB Exporter', 'MongoDB Community Server',
    ];
    for (const name of serviceNames) {
      expect(services.getByText(name)).toBeInTheDocument();
    }
  });

  it('uses product names in previous history and logs without changing the V2 labels', () => {
    const record = 'WSL 2 · Linux Exporter · Grafana API · Prometheus API';
    const formatted = 'WSL 2 · Ubuntu · Prometheus Node Exporter · Grafana Server · Prometheus Server';
    expect(displayLabel(record)).toBe(formatted);
    expect(displayLabel(formatted)).toBe(formatted);
    expect(displayLabel('Grafana health check · Prometheus inventory')).toBe('Grafana health check · Prometheus inventory');
  });

  it('distinguishes Prometheus inventory and health checks from Grafana health', async () => {
    const { container } = render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    fireEvent.click(screen.getByRole('button', { name:'Monitoring APIs' }));
    const panels = Array.from(container.querySelectorAll('.source-title'));
    expect(panels.map(panel => panel.querySelector('h2')?.textContent)).toEqual(['Prometheus Server','Prometheus Server','Grafana Server']);
    expect(panels.map(panel => panel.querySelector('p')?.textContent)).toEqual(['Target inventory','Health check response','Health check response']);
  });

  it.each([
    ['MySQL', 'MySQL Community Server'],
    ['PostgreSQL', 'PostgreSQL'],
    ['MongoDB', 'MongoDB Community Server'],
    ['Microsoft SQL Server', 'Microsoft SQL Server 2025'],
  ])('shows the current %s label once in saved log records and preserves exporter names', (name, label) => {
    const record = 'Host · ' + name + ' · UNKNOWN';
    const formatted = 'Host · ' + label + ' · UNKNOWN';
    expect(displayLabel(record)).toBe(formatted);
    expect(displayLabel(formatted)).toBe(formatted);
    expect(displayLabel(name + ' Exporter')).toBe(name + ' Exporter');
  });

  it('shortens the previous SQL Server label in saved records', () => {
    const record = 'Host · Microsoft SQL Server 2025 Standard Developer Edition (17.0.0.0) · UNKNOWN';
    expect(displayLabel(record)).toBe('Host · Microsoft SQL Server 2025 · UNKNOWN');
    expect(displayLabel('Microsoft SQL Server 2022')).toBe('Microsoft SQL Server 2022');
  });

  it('uses the Windows display names with the original V2 snapshot and saved records', async () => {
    const {container} = render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    const card = container.querySelector('[data-environment-id="windows-notebook"]')!;
    expect(card).toHaveTextContent('Windows Server 2025');
    expect(card.querySelector('[data-service-id="mssql-server"]')).toHaveTextContent('Microsoft SQL Server 2025');
    fireEvent.click(screen.getByRole('button',{name:/View alerts/}));
    await screen.findByText('Microsoft SQL Server 2025');
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'Server 2025'}});
    expect(screen.getByText('Windows Exporter')).toBeInTheDocument();
    expect(screen.getByText('Windows Exporter').querySelector('img')).toHaveAttribute('src', '/brands/windows.svg');
    expect(screen.getByText('Microsoft SQL Server 2025')).toBeInTheDocument();
    expect(screen.queryByText('Windows 11 - Notebook')).not.toBeInTheDocument();
    expect(screen.queryByText('Microsoft SQL Server 2025 2025')).not.toBeInTheDocument();
  });

  it('handles API failure without exposing private information', async () => {
    mockFetch.mockRejectedValueOnce(new Error('sensitive internal error'));
    await act(async () => { render(createElement(App)); });
    const status = screen.getByRole('status', { name: 'Prometheus monitoring' });
    expect(status).toHaveTextContent(/^Snapshot unavailable[.]$/);
    // Check that error text doesn't leak
    expect(screen.queryByText('sensitive internal error')).not.toBeInTheDocument();
    expect(screen.queryByText('DATABASE_URL')).not.toBeInTheDocument();
    expect(screen.queryByText('token')).not.toBeInTheDocument();
  });

  it.each([
    ['AVAILABLE', 'Available'],
    ['UNAVAILABLE', 'Unavailable'],
    ['UNKNOWN', 'Unknown'],
  ] as const)('shows Prometheus %s and the snapshot check time in the overview header', async (state, label) => {
    const checkedAt = '2026-12-04T21:32:25.000Z';
    mockFetch.mockResolvedValueOnce(monitoringResponse(state, checkedAt));
    render(createElement(App));

    const header = screen.getByRole('heading', { name: 'Infrastructure overview' }).closest('header');
    const status = screen.getByRole('status', { name: 'Prometheus monitoring' });
    expect(header).toContainElement(status);
    expect(status).toHaveAttribute('aria-live', 'polite');
    await waitFor(() => expect(status).toHaveTextContent(`Prometheus ${label}`));
    expect(status).toHaveTextContent(`Checked ${new Date(checkedAt).toLocaleTimeString()}`);
    expect(status.querySelector('time')).toHaveAttribute('datetime', checkedAt);
    expect(screen.queryByText(/Loading monitoring data/)).not.toBeInTheDocument();
    expect(screen.queryByText('Service monitoring')).not.toBeInTheDocument();
  });

  it('omits the separator and check time when the snapshot has no timestamp', async () => {
    mockFetch.mockResolvedValueOnce(monitoringResponse('UNKNOWN', null));
    render(createElement(App));
    const status = screen.getByRole('status', { name: 'Prometheus monitoring' });
    await waitFor(() => expect(status).toHaveTextContent(/^Prometheus Unknown$/));
    expect(status.querySelector('time')).toBeNull();
  });

  it('updates the Prometheus status and check time on the next snapshot poll', async () => {
    vi.useFakeTimers();
    try {
      const first = '2026-12-04T21:32:25.000Z';
      const next = '2026-12-04T21:32:40.000Z';
      mockFetch.mockResolvedValueOnce(monitoringResponse('AVAILABLE', first))
        .mockResolvedValueOnce(monitoringResponse('UNAVAILABLE', next));
      await act(async () => { render(createElement(App)); });
      const status = screen.getByRole('status', { name: 'Prometheus monitoring' });
      expect(status).toHaveTextContent('Prometheus Available');
      expect(status.querySelector('time')).toHaveAttribute('datetime', first);

      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(status).toHaveTextContent('Prometheus Unavailable');
      expect(status.querySelector('time')).toHaveAttribute('datetime', next);
      expect(status).toHaveTextContent(new Date(next).toLocaleTimeString());
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a late response after hiding and resuming the dashboard', async () => {
    let resolve!: (response: Response) => void;
    mockFetch.mockReturnValueOnce(new Promise<Response>(done => { resolve = done; }));
    const view = render(createElement(App));
    const firstSignal = mockFetch.mock.calls[0]![1]!.signal!;
    const visibility = vi.spyOn(document, 'hidden', 'get');
    try {
      visibility.mockReturnValue(true);
      fireEvent(document, new Event('visibilitychange'));
      expect(firstSignal.aborted).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      visibility.mockReturnValue(false);
      fireEvent(document, new Event('visibilitychange'));
      await screen.findByText(/Prometheus Available/);
      await act(async () => resolve(new Response(null, { status: 503 })));
      expect(screen.getByText(/Prometheus Available/)).toBeVisible();
      view.unmount();
      expect(mockFetch.mock.calls[1]![1]!.signal!.aborted).toBe(true);
    } finally {
      visibility.mockRestore();
    }
  });

  it('times out a stalled snapshot request and retries', async () => {
    vi.useFakeTimers();
    try {
      mockFetch.mockImplementationOnce((_, init) => new Promise((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new Error('timeout')));
      }));
      render(createElement(App));
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(screen.getByText('Snapshot unavailable.')).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(screen.getByText(/Prometheus Available/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps API liveness visible when leaving the overview hides the Prometheus status', async () => {
    render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    const api = screen.getByText(/^API /);
    expect(api).toHaveAttribute('role', 'status');
    fireEvent.click(screen.getByRole('button', { name: /View alerts/ }));
    expect(screen.getByRole('heading', { level: 1, name: 'Active alerts' })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Prometheus monitoring' })).not.toBeInTheDocument();
    expect(api).toBeVisible();
  });

  it('renders four environment cards with status badges', async () => {
    localStorage.setItem('it-notifier-layout', 'modern');
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    const cards = document.querySelectorAll('.environment-card');
    expect(cards).toHaveLength(4);
    for (const card of cards) {
      const summary = card.querySelector('summary')!;
      const details = card.querySelector('details')!;
      expect(details.open).toBe(false);
      fireEvent.click(summary);
      expect(details.open).toBe(true);
      expect(details).toHaveTextContent('Host health unknown');
      fireEvent.click(summary);
      expect(details.open).toBe(false);
      expect(card.querySelector('.service-status-list')).toBeVisible();
    }
    // Only directly verified services can be UP
    const upBadges = screen.getAllByText(/UP/);
    expect(upBadges.length).toBeGreaterThanOrEqual(4);
  });

  it.each(['classic','modern','focus'])('keeps all service rows compact in %s after a live snapshot arrives', async layout => {
    localStorage.setItem('it-notifier-layout', layout);
    const { container } = render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    const rows = container.querySelectorAll('.environment-card .service-status-row');
    expect(rows).toHaveLength(14);
    const targets: Record<string, string> = {
      loki: 'loki', 'grafana-api': 'grafana', 'prometheus-api': 'prometheus', 'node-exporter': 'ubuntu',
      'docker-engine': 'docker', 'windows-exporter': 'windows', 'mssql-server': 'sqlserver',
      mysql: 'mysql', 'mysql-exporter': 'mysql', mongodb: 'mongodb', 'mongodb-exporter': 'mongodb',
      postgresql: 'postgresql', 'postgresql-exporter': 'postgresql',
    };
    expect(container.querySelector('[data-environment-id="docker-desktop"] .platform-symbol img'))
      .toHaveAttribute('src', '/brands/docker.svg');
    expect(container.querySelectorAll('[data-service-id="node-exporter"]')).toHaveLength(2);
    expect(container.querySelector('[data-service-id="grafana-api"] .service-name')).toHaveTextContent(/^Grafana Server$/);
    expect(container.querySelector('[data-service-id="prometheus-api"] .service-name')).toHaveTextContent(/^Prometheus Server$/);
    const loki = container.querySelector('[data-environment-id="ubuntu-wsl2"] [data-service-id="loki"]');
    expect(loki).toHaveTextContent('Grafana Loki');
    expect(loki?.querySelector('.status-badge')).toHaveTextContent('UNKNOWN');
    expect(loki?.querySelector('img[src$="brands/loki.svg"]')).toHaveAttribute('alt', '');
    expect(container.querySelectorAll('.environment-grid img[src$="brands/loki.svg"]')).toHaveLength(1);
    for (const row of rows) {
      const target = targets[row.getAttribute('data-service-id')!];
      expect(row.querySelector('.service-brand')).toHaveAttribute('src', '/brands/' + target + '.svg');
      expect(row.children).toHaveLength(2);
      expect(row.firstElementChild).toHaveClass('service-name');
      expect(row.lastElementChild).toHaveClass('status-badge');
      expect(row).not.toHaveTextContent(/Indirect only|Direct ·|No current signal|Checked|Observed|Valid until/);
    }
  });

  it('shows Monitoring APIs in the footer', async () => {
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    const footer = within(screen.getByRole('contentinfo'));
    expect(footer.getByText('Prometheus Server')).toBeInTheDocument();
    expect(footer.getByText('Grafana Server')).toBeInTheDocument();
    expect(footer.getByText('Grafana Loki')).toBeInTheDocument();
  });

  it('calculates coverage and status rings against the same service total', async () => {
    localStorage.setItem('it-notifier-layout', 'modern');
    const { container } = render(createElement(App));
    await screen.findByText(/Prometheus Available/);
    const metrics = [...container.querySelectorAll('.metric-card')];
    expect(metrics.map(card => card.querySelector('.metric-value')?.textContent))
      .toEqual(['10 / 14', '10 / 14', '0 / 14', '4 / 14']);
    expect(metrics.map(card => card.querySelector('.metric-ring')?.textContent))
      .toEqual(['71%', '71%', '0%', '29%']);
  });

  it('does not report zero outages or an availability percentage without a snapshot', async () => {
    localStorage.setItem('it-notifier-layout', 'modern');
    mockFetch.mockRejectedValueOnce(new Error());
    const { container } = render(createElement(App));
    await screen.findByText('Snapshot unavailable.');
    expect(container.querySelector('.metrics-grid')).not.toHaveTextContent(/%|0 \//);
    expect(container.querySelector('.service-summary')).toHaveTextContent('— / 3 up');
  });
});
