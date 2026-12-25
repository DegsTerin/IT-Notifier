import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import App from '../../App';

// jsdom exposes an unavailable localStorage getter that shadows the real one.
declare const jsdom: { window: Pick<Window, 'localStorage'> };

vi.stubGlobal('fetch', vi.fn());
const mockFetch = vi.mocked(fetch);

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
    render(createElement(App));
    // The four environments are present in the monitor-access section
    const monitorAccess = screen.getByText(/Service monitoring/);
    expect(monitorAccess).toBeInTheDocument();
    // Each environment has a status indicator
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
    render(createElement(App));
    // The loading text appears in the status div within monitor-access
    const statusText = screen.getByText(/Loading monitoring data/);
    expect(statusText).toBeInTheDocument();
    // Check that error text doesn't leak
    expect(screen.queryByText('sensitive internal error')).not.toBeInTheDocument();
    expect(screen.queryByText('DATABASE_URL')).not.toBeInTheDocument();
    expect(screen.queryByText('token')).not.toBeInTheDocument();
  });

  it('shows Prometheus availability in the monitor-access status region', async () => {
    render(createElement(App));
    await screen.findByRole('heading', { level: 1, name: 'Infrastructure overview' });
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    // The loading text is replaced by Prometheus monitoring status after data loads
    expect(screen.queryByText(/Loading monitoring data/)).not.toBeInTheDocument();
    const prometheusElements = screen.getAllByText(/Prometheus/);
    expect(prometheusElements.length).toBeGreaterThan(0);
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
