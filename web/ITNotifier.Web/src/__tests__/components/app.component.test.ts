import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../../App';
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

  it('renders page heading', async () => {
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    expect(screen.getByRole('heading', { level: 1, name: 'Infrastructure overview' })).toBeInTheDocument();
  });

  it('shows footer copyright', async () => {
    render(createElement(App));
    await screen.findByText('Copyright (c) 2026 DegsTerin. All rights reserved.');
  });

  it('shows read-only monitoring and the scope of public status history in the footer', () => {
    render(createElement(App));
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent('READ-ONLY MONITORING');
    expect(footer).toHaveTextContent('Status changes in this window only.');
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
      'Windows 11 Enterprise',
      'Docker'
    ];
    for (const name of envNames) {
      expect(screen.getAllByText(name, { exact: false }).length).toBeGreaterThan(0);
    }
  });

  it('keeps all thirteen service badges unknown until the first response', async () => {
    let resolve!: (response: Response) => void;
    mockFetch.mockReturnValueOnce(new Promise<Response>(done => { resolve = done; }));
    const { container } = render(createElement(App));
    const badges = () => [...container.querySelectorAll('.service-status-row .status-badge')]
      .map(badge => badge.lastChild?.textContent?.trim());
    expect(badges()).toEqual(Array(13).fill('UNKNOWN'));
    await act(async () => resolve(Response.json(example)));
    expect(badges().filter(status => status === 'UP')).toHaveLength(10);
    expect(badges().filter(status => status === 'UNKNOWN')).toHaveLength(3);
  });

  it('displays all thirteen services', async () => {
    render(createElement(App));
    // 'Linux Exporter' appears in two environments
    expect(screen.getAllByText('Linux Exporter')).toHaveLength(2);
    const serviceNames = [
      'MySQL', 'MySQL Exporter',
      'Grafana API', 'PostgreSQL', 'PostgreSQL Exporter', 'Prometheus API',
      'Microsoft SQL Server', 'Windows Exporter',
      'Docker Engine Metrics', 'MongoDB Exporter', 'MongoDB',
    ];
    for (const name of serviceNames) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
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
    expect(status).toHaveTextContent(`\u00b7 Checked ${new Date(checkedAt).toLocaleTimeString()}`);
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
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    // Each environment card displays its unique tag
    const tags = ['HYPER-V / LINUX VM', 'METRICS / ALERTING', 'WINDOWS HOST', 'DOCKER ENGINE'];
    for (const tag of tags) {
      expect(screen.getByText(tag)).toBeInTheDocument();
    }
    // Only directly verified services can be UP
    const upBadges = screen.getAllByText(/UP/);
    expect(upBadges.length).toBeGreaterThanOrEqual(4);
  });

  it('shows Monitoring APIs in the footer', async () => {
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(screen.getByText('Prometheus')).toBeInTheDocument();
    expect(screen.getByText('Grafana')).toBeInTheDocument();
  });

  it('shows direct coverage metric in the metrics grid', async () => {
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(screen.getByText(/10\/13 direct checks/)).toBeInTheDocument();
  });
});
