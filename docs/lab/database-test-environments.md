# Database test environments for IT-Notifier

**Status:** Proposed lab plan; no database engine has been installed by this document.  
**Reference date:** 29 November 2026  
**Purpose:** Add realistic database workloads to the existing infrastructure-monitoring lab and validate exporter, Prometheus, Grafana and Windows Notifier behaviour.

## 1. Existing lab topology

The technical dossier records three monitored hosts:

| Environment | Current role | Existing monitoring |
|---|---|---|
| Windows 11 Enterprise | Physical laptop / Windows host | Windows Exporter 0.32.1 on TCP 9182 |
| Ubuntu 24.04.5 WSL2 | Monitoring control plane | Prometheus 3.16.0, Grafana OSS 13.3.2, Loki and Node Exporter |
| Ubuntu Server 24.04.5 on Hyper-V | Remote Linux host | Node Exporter |

The Windows host has an Intel Core i5-10300H, 16 GB RAM and SSD storage. WSL2 and the Hyper-V VM share those physical resources, so engines should be introduced one at a time and resource use observed before adding more databases.

The real Ansible inventory, local variables, addresses, credentials and SSH keys remain untracked. Never copy private host details into this plan or publish them in a Git commit.

## 2. Recommended first matrix

Start with one database engine per existing environment. This exercises Linux service management, WSL2 networking and Windows-native service/collector behaviour without creating another VM.

| Host | Database | Initial target | Monitoring integration |
|---|---|---|---|
| Ubuntu Server on Hyper-V | PostgreSQL 18 | Native package/service | `postgres_exporter` |
| Ubuntu 24.04 WSL2 | MySQL Community 8.4 LTS | Native package/service | `mysqld_exporter` |
| Windows 11 Enterprise | SQL Server 2025 Standard Developer | Native Windows service | Existing `windows_exporter` with its MSSQL collector enabled |

This is a development/test lab only. SQL Server Developer is not licensed for production use. Microsoft documents SQL Server 2025 Standard Developer as free for non-production development and testing, and its SQL Server 2025 compatibility table lists Standard Developer as supported on Windows 11 Enterprise. Do not select Enterprise Developer for this Windows 11 Enterprise host.

Official platform and product references:

- [PostgreSQL APT repository for Ubuntu](https://www.postgresql.org/download/linux/ubuntu/) lists Ubuntu 24.04 Noble and provides PostgreSQL 18 packages.
- [MySQL Community Server 8.4 LTS](https://dev.mysql.com/downloads/mysql/8.4.html) publishes the LTS release; the [MySQL supported-platform matrix](https://www.mysql.com/support/supportedplatforms/database.html) lists Ubuntu 24.04 for MySQL 8.4 LTS.
- [SQL Server downloads](https://www.microsoft.com/en-us/sql-server/sql-server-downloads) provides SQL Server 2025 Standard Developer for non-production development and testing.
- [SQL Server 2025 hardware and software requirements](https://learn.microsoft.com/en-us/sql/sql-server/install/hardware-and-software-requirements-for-installing-sql-server-2025) documents Windows 11 edition compatibility and minimum/recommended memory.

## 3. Exporters and monitoring path

Infrastructure Notifier currently polls Prometheus `/api/v1/alerts` and Grafana Alertmanager's API. It does not connect to database engines directly. A database will become visible to the application only after its metrics are scraped by Prometheus, an alert rule is evaluated and the alert appears in Prometheus or Grafana Alertmanager.

### PostgreSQL on Hyper-V Ubuntu

- Install PostgreSQL 18 from the official PGDG APT repository for Ubuntu 24.04.
- Create a dedicated read-only monitoring account for `postgres_exporter`; do not use the PostgreSQL superuser.
- Expose the exporter on its standard local monitoring port and allow the Prometheus control-plane host only.
- Add a dedicated Prometheus scrape job with stable labels for environment, host, engine and instance.
- Add an alert for database reachability (for example, the exporter's `pg_up` metric) and a separate alert for exporter scrape failure.

The PostgreSQL exporter documentation describes collection of server statistics through a regular database user: [postgres_exporter documentation](https://github.com/prometheus-community/postgres_exporter).

### MySQL on WSL2

- Install MySQL Community Server 8.4 LTS using the supported Ubuntu 24.04 package path.
- Keep the database listener local to WSL2 unless a specific remote test requires otherwise.
- Create a dedicated exporter account with only the documented monitoring grants. The official exporter recommends limiting its maximum connections to avoid unnecessary load.
- Store the exporter credentials in a root-readable configuration file or protected secret store; never place the password in a tracked Prometheus YAML file.
- Add a `mysql` scrape job and alerts for database availability and exporter failure.

The Prometheus project maintains [mysqld_exporter](https://github.com/prometheus/mysqld_exporter). It documents compatibility with MySQL 5.6+ and MariaDB 10.3+ and the required low-privilege grants.

### SQL Server on Windows 11

- Install SQL Server 2025 Standard Developer for non-production testing, subject to the local machine's available memory and disk space.
- Keep TCP 1433 restricted to local or approved lab sources. Do not expose SQL Server to the public network.
- Reuse the installed Windows Exporter service rather than introducing a second service initially.
- Enable the `mssql` collector explicitly. It is not enabled by default. Start with the documented performance-object groups for databases, buffer manager, general statistics, locks, memory manager, SQL statistics, transactions and wait statistics.
- Confirm metrics are exposed on the existing Windows Exporter endpoint before adding Prometheus alert rules.

References: [Windows Exporter MSSQL collector](https://github.com/prometheus-community/windows_exporter/blob/master/docs/collector.mssql.md) and [Prometheus exporter catalogue](https://prometheus.io/docs/instrumenting/exporters/).

## 4. Prometheus labels

Use stable, provider-neutral labels across all database scrape jobs:

| Label | Example | Purpose |
|---|---|---|
| `environment` | `hyperv-lab`, `wsl2-lab`, `windows-lab` | Logical environment |
| `monitor_host` | `Ubuntu Server - Hyper-V` | Human-readable monitored host |
| `database_engine` | `postgresql`, `mysql`, `mssql` | Engine identity |
| `database_instance` | `postgres-lab-01` | Stable database-instance identity |
| `job` | `postgres`, `mysql`, `windows` | Prometheus scrape job |
| `resource` | `database` | Resource category |
| `severity` | `critical`, `warning` | Alert severity |

Keep host/instance labels consistent with the existing `monitor_host` convention used by the Grafana alert rules. Do not put credentials, DSNs, connection strings or passwords into labels.

## 5. Alert scenarios

Implement and validate in this order:

1. **Database unavailable:** stop the database service and confirm its exporter reports the target as unavailable.
2. **Exporter unavailable:** stop only the exporter and confirm Prometheus reports a scrape failure.
3. **Database service recovery:** restart the database and confirm the alert returns to Normal.
4. **High connections:** create controlled sessions until the configured warning threshold is crossed, then close them and confirm recovery.
5. **Storage pressure:** use a dedicated test volume or controlled test data; do not fill the root filesystem.
6. **Resource pressure:** use a bounded test workload and verify the alert clears after the workload ends.

The alert payload should include `alertname`, `severity`, `monitor_host`, `database_engine`, `database_instance`, `environment` and a concise summary. This gives the existing Infrastructure Notifier a useful alert title, host and context without coupling its polling code to a specific DBMS.

## 6. Safety and resource guardrails

- Do not use production databases or real customer data.
- Create a separate test database and synthetic sample data for each engine.
- Store credentials with Ansible Vault or the relevant operating-system secret store. Do not commit secrets or plain-text local inventories.
- Keep database ports bound to loopback or the internal lab network. Do not add public inbound firewall rules.
- Use separate exporter identities with the minimum read permissions.
- Record service state, disk use, memory use and CPU before/after each installation.
- Start with only one new database installation at a time. Avoid starting all database engines and load tests concurrently on the 16 GB laptop.
- Keep the SQL Server Developer installation strictly non-production.
- Back up any existing lab configuration before changing Ansible roles or Prometheus scrape jobs.

## 7. Rollout sequence

| Phase | Work | Exit condition |
|---|---|---|
| 0 | Capture baseline resource use and verify current exporters | Existing monitoring remains Healthy |
| 1 | PostgreSQL 18 + exporter on Hyper-V Ubuntu | Prometheus scrapes PostgreSQL metrics and an outage/recovery alert passes |
| 2 | MySQL 8.4 LTS + exporter on WSL2 | Prometheus scrapes MySQL metrics and an outage/recovery alert passes |
| 3 | SQL Server 2025 Standard Developer + MSSQL collector on Windows | Windows Exporter exposes MSSQL metrics and the database outage/recovery alert passes |
| 4 | Add Grafana dashboard and alert templates to Ansible | Rules and dashboard can be recreated from the repository |
| 5 | Validate Infrastructure Notifier end to end for each engine | Firing, history, toast/sound and recovery are verified for PostgreSQL, MySQL and SQL Server |
| 6 | Optional engines such as MongoDB or Redis | Add only after resource headroom and exporter support are confirmed |

Do not add a new database engine to the lab until the current phase has a reproducible install/configuration, a verified scrape and a controlled recovery test.
