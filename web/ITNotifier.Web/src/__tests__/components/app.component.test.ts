import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../../App';

// jsdom exposes an unavailable localStorage getter that shadows the real one.
declare const jsdom: { window: Pick<Window, 'localStorage'> };

vi.stubGlobal('fetch', vi.fn());
const mockFetch = vi.mocked(fetch);

function monitoringResponse(availability: 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN', checkedAt: string | null) {
  return Response.json({
    schemaVersion: 2,
    generatedAt: '2026-12-04T17:00:00Z',
    checkedAt,
    sources: [{ id: 'prometheus', availability, lastSuccessAt: null, errorCode: null }],
    environments: [],
  });
}

describe('App component', () => {
  beforeEach(() => {
    mockFetch.mockClear();
    vi.stubGlobal('fetch', mockFetch);
    jsdom.window.localStorage.clear();
    vi.stubGlobal('localStorage', jsdom.window.localStorage);
    // Default: successful snapshot with all 4 environments and 13 services
    mockFetch.mockResolvedValue(new Response(JSON.stringify({
      schemaVersion: 2,
      generatedAt: '2026-12-04T17:00:00Z',
      checkedAt: '2026-12-04T17:00:00Z',
      sources: [],
      environments: [
        { id: 'ubuntu-hyperv', monitorHost: 'Ubuntu Server - Hyper-V', status: 'UP', targetCount: 3, directCount: 3, healthyTargetCount: 3,
          services: [
            { id: 'node-exporter', name: 'Linux Exporter', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'system_service', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
            { id: 'mysql', name: 'MySQL', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'database', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
            { id: 'mysql-exporter', name: 'MySQL Exporter', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'system_service', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
          ] },
        { id: 'ubuntu-wsl2', monitorHost: 'Ubuntu 24.04 - WSL2', status: 'UP', targetCount: 5, directCount: 5, healthyTargetCount: 5,
          services: [
            { id: 'grafana-api', name: 'Grafana API', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'api', sourceId: 'prometheus-health', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
            { id: 'node-exporter', name: 'Linux Exporter', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'system_service', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
            { id: 'postgresql', name: 'PostgreSQL', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'database', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
            { id: 'postgresql-exporter', name: 'PostgreSQL Exporter', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'system_service', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
            { id: 'prometheus-api', name: 'Prometheus API', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'api', sourceId: 'prometheus-health', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
          ] },
        { id: 'windows-notebook', monitorHost: 'Windows 11 - Notebook', status: 'UP', targetCount: 2, directCount: 2, healthyTargetCount: 2,
          services: [
            { id: 'mssql-server', name: 'Microsoft SQL Server', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'database', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
            { id: 'windows-exporter', name: 'Windows Exporter', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'system_service', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
          ] },
        { id: 'docker-desktop', monitorHost: 'Docker Desktop', status: 'UP', targetCount: 3, directCount: 3, healthyTargetCount: 3,
          services: [
            { id: 'docker-engine', name: 'Docker Engine Metrics', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'system_service', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
            { id: 'mongodb-exporter', name: 'MongoDB Exporter', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'system_service', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
            { id: 'mongodb', name: 'MongoDB', status: 'UP', isAvailable: true, targetCount: 1, healthyTargetCount: 1, coverage: 'DIRECT', targetType: 'database', sourceId: 'prometheus', observedAt: '2026-12-04T17:00:00Z', checkedAt: '2026-12-04T17:00:00Z', errorCode: null, freshness: 'CURRENT' },
          ] },
      ],
    })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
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

  it('shows READ-ONLY MONITORING message', () => {
    render(createElement(App));
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent('READ-ONLY MONITORING');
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
    expect(status).toHaveTextContent('Loading monitoring data...');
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
    const checkedAt = '2026-12-04T21:32:25Z';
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
    mockFetch.mockResolvedValueOnce(monitoringResponse('AVAILABLE', null));
    render(createElement(App));
    const status = screen.getByRole('status', { name: 'Prometheus monitoring' });
    await waitFor(() => expect(status).toHaveTextContent(/^Prometheus Available$/));
    expect(status.querySelector('time')).toBeNull();
  });

  it('updates the Prometheus status and check time on the next snapshot poll', async () => {
    vi.useFakeTimers();
    try {
      const first = '2026-12-04T21:32:25Z';
      const next = '2026-12-04T21:32:40Z';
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

  it('keeps API liveness visible when leaving the overview hides the Prometheus status', async () => {
    render(createElement(App));
    await screen.findByText(/Prometheus Unknown/);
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
    // All environments report UP status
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
    expect(screen.getByText(/13\/13 direct checks/)).toBeInTheDocument();
  });
});
