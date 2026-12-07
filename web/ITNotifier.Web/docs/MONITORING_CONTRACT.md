# Monitoring snapshot contract

## Status

This document defines the data contract expected by the PWA Infrastructure footprint cards. The environment and service identifiers preserve the existing monitored-environment catalogue and the former WPF behaviour as a compatibility reference.

**The Node.js backend endpoint and live browser polling are not implemented yet.** The PWA currently renders the configured service catalogue with `UNKNOWN` status. The contract and adapter are a starting point for the backend integration.

## Snapshot structure

The PWA expects a `MonitoringSnapshot` object:

- `schemaVersion`: currently `1`.
- `checkedAt`: UTC timestamp in ISO 8601 format.
- `environments`: one item per monitored environment.

Each environment contains:

- `id`: stable environment identifier.
- `monitorHost`: the exact Prometheus `monitor_host` label used by the existing monitoring setup.
- `status`: `UP`, `DEGRADED`, `DOWN` or `UNKNOWN`.
- `targetCount` and `healthyTargetCount`: counts used by the availability model.
- `services`: service states shown in the card.
- Optional `detail` and `checkedAt` fields.

Each service contains:

- `id`: stable identifier. The PWA can also match by the exact service `name`.
- `name`: service label. Keep the existing spelling.
- `status`: `UP`, `DEGRADED`, `DOWN` or `UNKNOWN`.
- `targetCount` and `healthyTargetCount`.
- `isAvailable`: whether service health could be evaluated.
- Optional `detail` and `checkedAt` fields.

## Configured environments and services

| Environment | `monitor_host` | Expected services |
|---|---|---|
| Hyper-V | `Ubuntu Server - Hyper-V` | Node Exporter, PostgreSQL Exporter, PostgreSQL |
| WSL 2 | `Ubuntu 24.04 - WSL2` | Node Exporter, MySQL Exporter, MySQL, Prometheus API, Grafana API |
| Windows | `Windows 11 - Notebook` | Windows Exporter, Microsoft SQL Server |
| Docker Desktop | `Docker Desktop` | Docker Engine Metrics, MongoDB Exporter, MongoDB 8 |

The list is the current PWA catalogue. Docker Desktop and MongoDB 8 are an explicitly approved lab-specific extension. The backend may return additional service rows only when they already exist in a configured monitored environment and are part of the approved monitoring scope.

## Behaviour before backend data arrives

The PWA displays the expected service rows. Each row starts with:

- `status: UNKNOWN`
- `targetCount: 0`
- `healthyTargetCount: 0`
- `isAvailable: false`
- `detail: Waiting for backend configuration.`

This is an unknown state, not an indication that the service is down. When a snapshot arrives, the adapter replaces the placeholder with backend state.

## Integration rules

1. Implement the backend endpoint separately. Do not call Prometheus or Grafana directly from the public PWA.
2. Return only monitoring data required by the client.
3. Never expose Grafana, Prometheus or database credentials.
4. Preserve exact `monitorHost` values.
5. Keep service IDs stable across snapshots.
6. Return `UNKNOWN` when data is missing, stale or cannot be evaluated. Do not convert missing data to `DOWN`.
7. Keep the snapshot within the approved monitoring scope. Docker Desktop and MongoDB are the only approved extension to the original WPF-aligned catalogue.
8. Version breaking payload changes explicitly.
