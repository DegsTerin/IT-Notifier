# Monitoring snapshot contract

## Status

This document defines the data contract expected by the PWA Infrastructure footprint cards. It aligns the service names and environment identifiers with the current WPF implementation.

**The backend endpoint and browser polling are not implemented yet.** The PWA currently renders the configured service catalogue with `UNKNOWN` status. The contract and adapter are ready for a future backend integration.

## Snapshot structure

The PWA expects a `MonitoringSnapshot` object:

- `schemaVersion`: currently `1`.
- `checkedAt`: UTC timestamp in ISO 8601 format.
- `environments`: one item per monitored `monitor_host`.

Each environment contains:

- `monitorHost`: the exact Prometheus `monitor_host` label used by WPF.
- `status`: `UP`, `DEGRADED`, `DOWN` or `UNKNOWN`.
- `targetCount` and `healthyTargetCount`: counts used by the WPF availability model.
- `services`: the service states shown in the card.
- Optional `detail` and `checkedAt` fields.

Each service contains:

- `id`: stable identifier. The PWA can also match by the exact service `name`.
- `name`: service label. Keep the WPF spelling.
- `status`: `UP`, `DEGRADED`, `DOWN` or `UNKNOWN`.
- `targetCount` and `healthyTargetCount`.
- `isAvailable`: whether the service health could be evaluated.
- Optional `detail` and `checkedAt` fields.

## Configured environments and services

| Environment | `monitor_host` | Expected services |
|---|---|---|
| Hyper-V | `Ubuntu Server - Hyper-V` | Node Exporter, PostgreSQL Exporter, PostgreSQL |
| WSL 2 | `Ubuntu 24.04 - WSL2` | Node Exporter, MySQL Exporter, MySQL, Prometheus API, Grafana API |
| Windows | `Windows 11 - Notebook` | Windows Exporter, Microsoft SQL Server |

The Prometheus target parser can return additional services for custom scrape jobs. The PWA adapter preserves and displays those extra services after the configured entries.

## Behaviour before backend data arrives

The PWA always displays the expected WPF service rows. Each row starts with:

- `status: UNKNOWN`
- `targetCount: 0`
- `healthyTargetCount: 0`
- `isAvailable: false`
- `detail: Waiting for backend configuration.`

This is an unknown state, not an indication that the service is down. When a snapshot arrives, the adapter replaces the placeholder with the backend state. It also appends services that are not part of the default catalogue.

## Example

See [monitoring-snapshot.example.json](./monitoring-snapshot.example.json) for a complete payload with all configured services.

## Integration notes

1. Implement the backend endpoint separately. Do not call Prometheus or Grafana directly from the public PWA.
2. Return only the monitoring data required by the client. Do not expose Grafana credentials, database credentials, local secrets or unrestricted internal URLs.
3. Preserve the exact `monitorHost` values in this document.
4. Keep service IDs stable across snapshots.
5. Return `UNKNOWN` when data is missing, stale or cannot be evaluated. Do not convert missing data to `DOWN`.
6. Include custom service entries in the environment's `services` array. The PWA does not require a source-code change for additional rows.
