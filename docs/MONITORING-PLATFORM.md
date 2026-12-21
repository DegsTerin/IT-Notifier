# IT-Notifier monitoring platform

**Reference date:** 6 December 2026  
**Scope:** Existing Prometheus, Grafana, Loki and exporter stack, plus the intended IT-Notifier integration boundary.

## 1. Purpose

The monitoring platform is supporting infrastructure. It collects technical signals and exposes source state needed to determine the health of operating systems, services and system components, hosted applications and APIs, and database engines. IT-Notifier presents only the status of those registered targets, their status changes and related notifications. It does not replace Prometheus, Grafana or Loki.

The current lab uses:
- Prometheus for metric scraping, time-series storage and alert-rule evaluation.
- Grafana for dashboards, alerting and its alert API.
- Loki for the existing Grafana alert-state history.
- Exporters to expose host and database metrics.
- Service-state checks for registered Windows services and Linux systemd units.
- Targeted health checks for registered applications and APIs hosted on managed environments.

The future IT-Notifier Worker will consume the existing source APIs. It will use the required technical signals to evaluate target status. The PWA must not connect directly to monitoring systems.

## 2. Monitoring components

| Component | Responsibility | Current state |
|---|---|---|
| Prometheus | Scrape configured targets and evaluate alert rules. | Existing lab |
| PromQL | Query and inspect metric time series. | Used with Prometheus |
| Grafana | Dashboards, alerting and API access. | Existing lab |
| Loki | Store/query logs and retain existing Grafana alert-state history. | Existing lab |
| Node Exporter | Expose Linux host metrics. | Existing lab |
| Windows Exporter | Expose Windows host metrics. | Existing lab |
| PostgreSQL Exporter | Expose PostgreSQL metrics. | Existing lab |
| MySQL Exporter | Expose MySQL metrics. | Existing lab |

## 3. Environment and exporter mapping

IT-Notifier supports six monitored-target categories:

1. **Operating system:** health of the Windows or Linux operating-system instance.
2. **Operating-system service:** availability of a Windows service, Linux systemd unit or equivalent managed service.
3. **System:** availability of a registered system component hosted on a managed environment.
4. **Application:** availability of a registered application hosted on a managed environment.
5. **API:** availability and health of an API hosted on a managed environment, checked through an agreed health endpoint or equivalent method.
6. **Database engine:** availability and health of a database engine or instance.

The inventory must cover all relevant services, systems, applications and APIs expected to run in each managed environment. A service that is intentionally stopped or disabled must have an explicit expected-state rule rather than being treated as a failure by assumption.

These are independent targets. A host exporter does not replace a service check, an API health check does not replace its parent OS check, and a database exporter does not replace operating-system monitoring. Prometheus scrapes relevant exporters. Other target categories use their configured check method. Technical measurements are collection inputs only; IT-Notifier does not display raw time series, detailed performance statistics or metric dashboards.

| Environment | Operating-system target | Services, systems, applications and APIs | Database target | Current status |
|---|---|---|---|---|
| WSL 2 Ubuntu | Ubuntu OS; Node Exporter provides supporting metrics | All relevant systemd services, including Prometheus, Grafana, Loki and exporters; registered APIs and hosted applications | PostgreSQL 18.7; PostgreSQL Exporter provides supporting metrics | OS and PostgreSQL collection paths active and validated. Service/API inventory and health checks require implementation. |
| Hyper-V Ubuntu Server | Ubuntu Server OS; Node Exporter provides supporting metrics | All relevant systemd services, including SSH and exporters; registered APIs and hosted applications | MySQL 8.4.13; MySQL Exporter provides supporting metrics | Node Exporter and MySQL Exporter are configured. Current collection is unavailable while the Hyper-V guest is powered off. Service/API inventory and health checks require implementation. |
| Windows 11 host | Windows 11 OS; Windows Exporter provides supporting metrics | All relevant Windows services, applications and hosted APIs; Docker Desktop service when configured | Microsoft SQL Server 2025; Windows Exporter MSSQL collector | Windows OS monitoring configured; MSSQL collector and service/API health checks require validation or implementation. |
| Docker Desktop | No separate internal Linux OS target by default | Registered containerised services, systems, applications and APIs; Docker Desktop/Engine service when configured | MongoDB 8; MongoDB Exporter | MongoDB Exporter and its Prometheus/Grafana integration were validated end to end when Docker Desktop was running. Current availability depends on Docker Desktop running. Container/service/API health checks require implementation. |

The Docker Desktop environment does not make its internal Linux operating system an automatic target. MongoDB remains a database target. Docker Desktop/Engine, containerised services and APIs may be registered as individual service/application/API targets when an appropriate health check is configured; that does not create a separate target for Docker's internal Linux OS.

Prometheus scrapes configured exporters. The future Worker reads Prometheus and Grafana APIs and consumes configured service/API health-check results. It must not connect directly to MySQL, MongoDB or SQL Server for application persistence or routine status collection.

The PostgreSQL application database is also monitored. Use a separate read-only exporter account. Do not reuse the API/Worker database credentials.

A catalogue entry is not proof that a collector is enabled or that a Prometheus target is currently healthy. MongoDB Exporter has historical end-to-end validation evidence; its target is unavailable while Docker Desktop is stopped. The Windows Exporter MSSQL collector and its Prometheus target still require validation.

See [Database topology and responsibilities](DATABASE-TOPOLOGY.md) for the database ownership and connection matrix, and [Complete infrastructure diagram](INFRASTRUCTURE-DIAGRAM.md) for both monitoring layers in the full lab topology.

## 4. Data collection path

1. Exporters expose host or database metrics on their configured interfaces.
2. Prometheus scrapes the configured exporters and evaluates the existing alert rules.
3. Configured service checks inspect Windows services or Linux systemd units; configured application/API checks use their agreed health endpoint or equivalent method.
4. Grafana presents infrastructure dashboards and provides its alert API.
5. Loki retains the existing Grafana alert-state history.
6. The future Worker reads Prometheus and Grafana alert APIs independently and consumes the other configured health-check results.
7. The Worker stores target states, normalised incidents and transitions in the application database.
8. The PWA retrieves the backend snapshot and incident history.

The backend does not open database connections to monitoring-only MySQL, MongoDB or SQL Server targets. It reads the monitoring APIs. PostgreSQL is the only application database.

Prometheus and Grafana remain the technical status sources. Their time-series and log storage continue to serve the existing infrastructure tooling. IT-Notifier stores only the application state and history required to report registered operating-system, service, system, application, API and database status; it is not a raw telemetry viewer.

## 5. Existing source API contract

The approved source baseline in the architecture is:

| Source | Endpoint | Intended use |
|---|---|---|
| Prometheus | `GET /api/v1/alerts` | Read active Prometheus alert instances |
| Grafana | `GET /api/alertmanager/grafana/api/v2/alerts` | Read active Grafana/Alertmanager-compatible alert instances |

The backend adapters must:
- authenticate using server-side credentials;
- use read-only access where possible;
- apply timeouts;
- distinguish a valid empty response from source failure;
- validate and normalise source payloads;
- preserve source identity and labels required for deduplication;
- never return source credentials to the PWA.

These adapters are planned. The [API availability check](CLOUDFLARE-TUNNEL.md) exercises Fastify without contacting monitoring sources.

## 6. Source health and target status

Keep monitoring-source health separate from the status of operating-system, service, system, application, API and database targets.

| Condition | Interpretation |
|---|---|
| Valid source response with no active alerts | Source is healthy; no active alerts were returned |
| Valid response containing firing alerts | Source is healthy; process returned alerts |
| HTTP error, timeout or connection failure | Source is unavailable |
| Missing or stale metric data | Status cannot be evaluated; use `UNKNOWN` |
| Confirmed failed operating-system, service, system, application, API or database target | May be `DOWN`, according to the agreed health rules |

Do not convert a Prometheus or Grafana API outage into a false recovery or mark every monitored operating system, service, system, application, API or database as down.

The PWA snapshot status values are:
- `UP`
- `DEGRADED`
- `DOWN`
- `UNKNOWN`

The meaning of `UNKNOWN` is important. It indicates that the system lacks sufficient fresh evidence to classify a registered target's health. A source API that is also a target must be checked independently of that same source.

## 7. Status-change lifecycle

The future Worker is expected to implement:

1. Independent source polling.
2. Per-source initial baseline.
3. Alert normalisation.
4. Cross-source deduplication.
5. New incident detection.
6. Severity escalation detection.
7. Recovery detection.
8. Source-health transition detection.
9. Transactional persistence.
10. Notification dispatch through an outbox.

The first successful source snapshot establishes a baseline. Existing alerts must not be replayed as new incidents merely because the Worker has started.

A source outage must preserve last-known active incidents. A recovery must be based on a valid source observation, not on missing data.

The target polling interval begins at 15 seconds, matching the archived WPF MVP default. Confirm this value against the accepted feature baseline before implementation.

## 8. Existing operator dashboards and alert rules

Grafana dashboards and Prometheus alert rules remain part of the separate infrastructure-management platform. They are not detailed telemetry features of the IT-Notifier PWA. IT-Notifier uses only the signals and health checks required to evaluate registered operating-system, service, system, application, API and database targets.

Ansible roles and playbooks in the repository manage monitoring configuration and dashboards. Relevant repository areas include:
- `roles/monitoring_stack/`
- `roles/node_exporter/`
- `roles/postgresql_audit/`
- `roles/postgresql_exporter_upgrade/`
- `playbooks/monitoring.yml`
- `playbooks/local_monitoring.yml`
- `playbooks/wsl_monitoring.yml`
- `playbooks/host_monitoring.yml`
- `playbooks/deploy_monitoring_dashboards.yml`
- PostgreSQL dashboard and alert deployment playbooks.

Review the current playbook and role contents before reusing them. A playbook's presence in Git does not prove it has been run successfully against every environment.

## 9. Monitoring ports and exposure

Standard ports used in the lab:

| Service | Port |
|---|---:|
| Prometheus | 9090 |
| Grafana | 3000 |
| Loki | 3100 |
| Node Exporter | 9100 |
| Windows Exporter | 9182 |
| PostgreSQL Exporter | 9187 |
| MySQL Exporter | 9104 |

Database service ports:
- PostgreSQL: 5432.
- MySQL: 3306.
- MongoDB: commonly 27017 when configured with the default listener; verify the actual container mapping.
- Microsoft SQL Server: commonly 1433 for a default TCP instance; verify the actual instance configuration.

Confirm the actual listener and firewall configuration on each host. These services must remain on private/local interfaces and must not be published through Cloudflare Tunnel or the public Worker.

## 10. Operational validation

After a monitoring change, validate the relevant layers:

1. The operating-system check returns a fresh result.
2. Each registered Windows service or Linux systemd unit check reports its own state.
3. Each registered application/API health check returns the expected response.
4. Exporter services are active when required by a target check.
5. Exporter listeners are bound to the intended interface.
6. Firewall rules allow only the required monitoring source.
7. Prometheus targets and expected metrics are present and current.
8. Grafana data sources and alert rules work.
9. Loki receives the expected logs or alert-state events.
10. Source health remains separate from monitored-target health.
11. IT-Notifier snapshot contract remains compatible.

Use read-only checks first. Do not restart services or change firewall rules unless the change is explicitly approved.

## 11. Related documentation

- [Architecture](ARCHITECTURE.md)
- [Database topology and responsibilities](DATABASE-TOPOLOGY.md)
- [Technology stack](TECHNOLOGY-STACK.md)
- [Monitoring snapshot contract](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md)
- [Feature inventory](FEATURES.md)
- [Notifications](NOTIFICATIONS.md)
- [Ansible-first workflow](ansible-first.md)
- [Infrastructure](INFRASTRUCTURE.md)
