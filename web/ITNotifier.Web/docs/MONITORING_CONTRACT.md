# Monitoring snapshot contract

## Status

This document defines the data contract expected by the PWA Infrastructure footprint cards. The environment and service identifiers preserve the existing monitored-environment catalogue and the former WPF behaviour as a compatibility reference.

**Monitoring snapshot polling is pending.** The separate [liveness check](../../../docs/CLOUDFLARE-TUNNEL.md) cannot supply target status. The PWA currently renders a static target catalogue with `UNKNOWN` status. The approved product scope includes operating systems, services and system components running on those environments, hosted applications and APIs, and database engines. The current catalogue must be reviewed and each row classified by its actual role. An exporter or source API may be a monitored service/API in its own right, but it must not be confused with the operating system or database whose signals it provides.

## Product scope

The snapshot represents the health status of registered operating-system, service, system, application, API and database targets. It must not return raw time-series samples, performance statistics, PromQL query results, log records or exporter internals.

The approved target categories are:

| Target type | Meaning |
|---|---|
| `operating_system` | Windows or Linux operating-system instance. |
| `system_service` | Windows service, Linux systemd unit or equivalent managed service. |
| `system` | System component hosted on a managed environment. |
| `application` | Application hosted on a managed environment. |
| `api` | API hosted on a managed environment and checked through a health endpoint or equivalent method. |
| `database` | Database engine or instance. |

The inventory must cover all relevant services, systems, applications and APIs expected to run in each managed environment. Each must have a stable target identifier, declared target type and appropriate health check. This decision does not imply automatic discovery of every process.

The initial environment inventory is:

| Environment | `monitor_host` | Target inventory |
|---|---|---|
| Hyper-V | `Ubuntu Server - Hyper-V` | Ubuntu Server 24.04.5 OS; registered systemd services, systems, applications and APIs; MySQL 8.4.13 database |
| WSL 2 | `Ubuntu 24.04 - WSL2` | Ubuntu 24.04.5 OS; registered systemd services, Prometheus/Grafana/Loki services and APIs, other applications/APIs; PostgreSQL 18.7 database |
| Windows | `Windows 11 - Notebook` | Windows 11 OS; registered Windows services, applications and APIs; Microsoft SQL Server 2025 database |
| Docker Desktop | `Docker Desktop` | MongoDB 8 database; registered containerised applications/APIs and Docker Desktop/Engine service when configured. Docker's internal Linux OS is not an automatic target. |

Node Exporter, Windows Exporter, PostgreSQL Exporter, MySQL Exporter and MongoDB Exporter can be registered as service targets because they run as services. Prometheus API and Grafana API can be registered as API targets. Their status must be checked independently from the monitoring data they provide. They are not automatically considered targets merely because another target uses them.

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
- `services`: registered operating-system, service, system, application, API and database target states shown in the card.
- Optional `detail` and `checkedAt` fields.

Each target entry contains:

- `id`: stable identifier. The PWA can also match by the exact target `name`.
- `name`: operating-system, service, system, application, API or database target label. Keep the approved spelling.
- `targetType`: one of `operating_system`, `system_service`, `system`, `application`, `api` or `database`.
- `status`: `UP`, `DEGRADED`, `DOWN` or `UNKNOWN`.
- `targetCount` and `healthyTargetCount`.
- `isAvailable`: whether the target health could be evaluated.
- Optional `detail` and `checkedAt` fields.

## Existing static catalogue mapping

| Environment | `monitor_host` | Catalogue interpretation |
|---|---|---|
| Hyper-V | `Ubuntu Server - Hyper-V` | Ubuntu Server OS (`operating_system`); Node Exporter and MySQL Exporter may be `system_service` targets; MySQL 8.4.13 is a `database` target. Add registered systemd services, applications and APIs. |
| WSL 2 | `Ubuntu 24.04 - WSL2` | Ubuntu OS (`operating_system`); Node Exporter, PostgreSQL Exporter, Prometheus and Grafana services may be `system_service` targets; Prometheus/Grafana APIs may be `api` targets; PostgreSQL 18.7 is a `database` target. Add other registered services and applications/APIs. |
| Windows | `Windows 11 - Notebook` | Windows 11 OS (`operating_system`); Windows Exporter and other Windows services may be `system_service` targets; hosted applications/APIs are separate targets; Microsoft SQL Server 2025 is a `database` target. |
| Docker Desktop | `Docker Desktop` | MongoDB 8 is a `database` target; MongoDB Exporter and Docker Desktop/Engine may be service targets; containerised applications/APIs may be registered individually. Docker's internal Linux OS is not an automatic target. |

The current TypeScript model does not yet define `targetType` in `MonitoringServiceState`. The field above belongs to the intended future contract. It is not an implemented property of the current PWA model or schemaVersion 1 snapshot. Mapping the static catalogue to these target types requires a separate implementation change and an explicit payload-versioning decision.

When implementing the mapping, do not remove a row solely because it is an exporter or API. First determine whether it represents a running service or API that should have its own health status. Keep exporter/API availability separate from the health of the resource it supports.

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
7. Return registered operating-system, system-service, application, API and database targets. Exporters and monitoring APIs may appear as service/API targets when registered; keep their status independent from the systems they monitor. Docker's internal Linux OS must not be added automatically.
8. Version breaking payload changes explicitly.
