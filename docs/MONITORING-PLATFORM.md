# IT-Notifier monitoring platform

**Reference date:** 6 December 2026  
**Scope:** Existing Prometheus, Grafana, Loki and exporter stack, plus the intended IT-Notifier integration boundary.

## 1. Purpose

The monitoring platform is supporting infrastructure. It collects technical signals and exposes the source state needed to determine the health of operating systems and databases. IT-Notifier has a narrower product scope: it presents only the status of those operating-system and database targets, their status changes and related notifications. It does not replace Prometheus, Grafana or Loki.

The current lab uses:
- Prometheus for metric scraping, time-series storage and alert-rule evaluation.
- Grafana for dashboards, alerting and its alert API.
- Loki for the existing Grafana alert-state history.
- Exporters to expose host and database metrics.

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

IT-Notifier monitors two distinct layers:

1. **Operating system:** host CPU, memory, disk, network and other metrics exposed by the operating-system exporter.
2. **Database engine:** database-specific availability and performance metrics exposed by its exporter or collector.

Neither layer replaces the other. Prometheus scrapes the host and database exporters independently. These metrics are collection inputs only. IT-Notifier does not display raw time series, detailed performance statistics or metric dashboards.

| Environment | Operating-system monitoring | Database | Database monitoring | Current status |
|---|---|---|---|---|
| WSL 2 Ubuntu | Node Exporter | PostgreSQL 18.7 | PostgreSQL Exporter | Both destination paths active and validated |
| Hyper-V Ubuntu Server | Node Exporter | MySQL 8.4.13 | MySQL Exporter | Both destination paths active and validated |
| Windows 11 host | Windows Exporter | Microsoft SQL Server | Windows Exporter MSSQL collector | Windows OS monitoring configured; MSSQL collector requires validation |
| Docker Desktop | Windows Exporter covers the Windows host OS only | MongoDB | MongoDB Exporter | Exporter and Prometheus target require configuration and validation |

The Docker Desktop row does not claim operating-system or container-runtime metrics from Docker's internal Linux environment. That would require a separate collector and validation. The status scope represented here is Windows host operating-system status and MongoDB database status. It does not include a separate Docker Engine status target.

Prometheus scrapes configured exporters. The future Worker reads Prometheus and Grafana APIs. It must not connect directly to MySQL, MongoDB or SQL Server.

The PostgreSQL application database is also monitored. Use a separate read-only exporter account. Do not reuse the API/Worker database credentials.

A catalogue entry is not proof that a collector is enabled or that a Prometheus target is healthy. The MongoDB exporter and Windows Exporter MSSQL collector remain subject to explicit configuration and target validation.

See [Database topology and responsibilities](DATABASE-TOPOLOGY.md) for the database ownership and connection matrix, and [Complete infrastructure diagram](INFRASTRUCTURE-DIAGRAM.md) for both monitoring layers in the full lab topology.

## 4. Data collection path

1. Exporters expose host or database metrics on their configured interfaces.
2. Prometheus scrapes the configured targets.
3. Prometheus stores samples and evaluates the existing alert rules.
4. Grafana presents dashboards and provides its alert API.
5. Loki retains the existing Grafana alert-state history.
6. The future Worker reads Prometheus and Grafana alert APIs independently.
7. The Worker stores normalised incidents and transitions in the application database.
8. The PWA retrieves the backend snapshot and incident history.

The backend does not open database connections to monitoring-only MySQL, MongoDB or SQL Server targets. It reads the monitoring APIs. PostgreSQL is the only application database.

Prometheus and Grafana remain the technical status sources. Their time-series and log storage continue to serve the existing infrastructure tooling. IT-Notifier stores only the application state and history required to report operating-system and database status; it is not a raw telemetry viewer.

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

These adapters are target work. The live Node.js backend is not implemented yet.

## 6. Source health and target status

Keep monitoring-source health separate from the status of operating-system and database targets.

| Condition | Interpretation |
|---|---|
| Valid source response with no active alerts | Source is healthy; no active alerts were returned |
| Valid response containing firing alerts | Source is healthy; process returned alerts |
| HTTP error, timeout or connection failure | Source is unavailable |
| Missing or stale metric data | Status cannot be evaluated; use `UNKNOWN` |
| Confirmed failed operating-system/database target | May be `DOWN`, according to the agreed health rules |

Do not convert a Prometheus or Grafana API outage into a false recovery or mark every monitored operating system or database as down.

The PWA snapshot status values are:
- `UP`
- `DEGRADED`
- `DOWN`
- `UNKNOWN`

The meaning of `UNKNOWN` is important. It indicates that the system lacks sufficient fresh evidence to classify operating-system or database health.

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

Grafana dashboards and Prometheus alert rules remain part of the separate infrastructure-management platform. They are not a detailed telemetry feature of the IT-Notifier PWA. IT-Notifier uses only the signals required to evaluate the status of the approved operating-system and database targets.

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

Confirm the actual listener and firewall configuration on each host. These services must remain on private/local interfaces and must not be published through the public Quick Tunnel.

## 10. Operational validation

After a monitoring change, validate the relevant layers:

1. Exporter service is active.
2. Exporter listener is bound to the intended interface.
3. Firewall allows only the required monitoring source.
4. Prometheus target is present and healthy.
5. Expected metrics are present.
6. PromQL queries return current data.
7. Grafana data source and dashboard work.
8. Alert rules load and evaluate.
9. Loki receives the expected logs or alert-state events.
10. IT-Notifier snapshot contract remains compatible.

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
