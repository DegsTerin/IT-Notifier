# Monitoring snapshot contract

## Status

This document defines the data contract expected by the PWA Infrastructure footprint cards. The environment and service identifiers preserve the existing monitored-environment catalogue and the former WPF behaviour as a compatibility reference.

**The Node.js backend endpoint and live browser polling are not implemented yet.** The PWA currently renders a static service catalogue with `UNKNOWN` status. The approved product scope is limited to the status of operating systems and databases. The current static catalogue still contains exporter/API rows from the legacy implementation; these are collection/source components, not additional product monitoring targets. Align the visible catalogue with the approved targets before live backend integration.

## Product scope

The snapshot represents the health status of operating-system and database targets only. It must not return raw time-series samples, performance statistics, PromQL query results, log records or exporter internals.

The approved target rows are:

| Environment | `monitor_host` | Status targets |
|---|---|---|
| Hyper-V | `Ubuntu Server - Hyper-V` | Ubuntu Server 24.04.5 operating system; MySQL 8.4.13 database |
| WSL 2 | `Ubuntu 24.04 - WSL2` | Ubuntu 24.04.5 operating system; PostgreSQL 18.7 database |
| Windows | `Windows 11 - Notebook` | Windows 11 operating system; Microsoft SQL Server database |
| Docker Desktop | `Docker Desktop` | MongoDB 8 database only. Docker Engine metrics and Docker's internal Linux OS are not separate status targets. |

Node Exporter, Windows Exporter, PostgreSQL Exporter, MySQL Exporter, MongoDB Exporter, Prometheus API and Grafana API are collection or source components. They are not user-facing monitored targets.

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
- `services`: operating-system and database target states shown in the card.
- Optional `detail` and `checkedAt` fields.

Each target entry contains:

- `id`: stable identifier. The PWA can also match by the exact service `name`.
- `name`: operating-system or database target label. Keep the approved spelling.
- `status`: `UP`, `DEGRADED`, `DOWN` or `UNKNOWN`.
- `targetCount` and `healthyTargetCount`.
- `isAvailable`: whether service health could be evaluated.
- Optional `detail` and `checkedAt` fields.

## Legacy static catalogue mapping

| Environment | `monitor_host` | Expected services |
|---|---|---|
| Hyper-V | `Ubuntu Server - Hyper-V` | Legacy static rows: Node Exporter and MySQL Exporter. Approved status targets: Ubuntu Server 24.04.5 and MySQL 8.4.13. |
| WSL 2 | `Ubuntu 24.04 - WSL2` | Legacy static rows: Node Exporter, PostgreSQL Exporter, Prometheus API and Grafana API. Approved status targets: Ubuntu 24.04.5 and PostgreSQL 18.7. |
| Windows | `Windows 11 - Notebook` | Legacy static row: Windows Exporter. Approved status targets: Windows 11 and Microsoft SQL Server. |
| Docker Desktop | `Docker Desktop` | Legacy static rows: Docker Engine Metrics and MongoDB Exporter. Approved status target: MongoDB 8 only. |

The legacy rows document the current static PWA catalogue. They must not be interpreted as the approved product scope. The visible PWA catalogue requires a separate implementation update to show only the approved operating-system and database status targets.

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
7. Keep the snapshot limited to operating-system and database status targets. Do not return exporter, Prometheus API, Grafana API or Docker Engine rows as monitored targets.
8. Version breaking payload changes explicitly.
