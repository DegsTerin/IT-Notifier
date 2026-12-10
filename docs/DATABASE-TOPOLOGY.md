# IT-Notifier database topology and responsibilities

**Status:** Accepted architecture decision.
**Reference date:** 9 December 2026.
**Scope:** Database ownership, monitoring boundaries and the completed PostgreSQL/MySQL environment relocation.

## 1. Core decision

**PostgreSQL 18 on WSL 2 is the only application database for IT-Notifier.**

The Fastify API and independent monitoring Worker will use PostgreSQL to persist application data. This includes incidents, incident events, source health, preferences, push subscriptions and notification outbox records.

The other database engines are independent laboratory targets. IT-Notifier monitors their health and metrics. It does not use them to store application data, and the backend must not connect to them directly for application persistence.

| Database engine | Host environment | IT-Notifier purpose | Application data |
|---|---|---|---|
| PostgreSQL 18 | Ubuntu 24.04 on WSL 2 | Application persistence and database monitoring | **Yes. The only application database.** |
| MySQL 8.4 | Ubuntu Server 24.04 on Hyper-V | External database monitoring target | No |
| MongoDB 8 | Docker container in the Windows 11 lab | External database monitoring target | No |
| Microsoft SQL Server 2025 | Windows 11 | External database monitoring target | No |

The monitoring role does not make the external databases application dependencies.

## 2. Logical architecture

```mermaid
flowchart TB
  PWA[React + TypeScript PWA]
  API[Fastify API]
  WORKER[Node.js Monitoring Worker]
  PG[(PostgreSQL 18<br/>WSL 2<br/>Application data)]
  PROM[Prometheus]
  GRAF[Grafana]
  PGEXP[PostgreSQL Exporter]
  MYEXP[MySQL Exporter]
  MONGOEXP[MongoDB Exporter]
  WINEXP[Windows Exporter]
  LOKI[Loki]

  subgraph Targets[Monitoring-only database targets]
    MYSQL[(MySQL 8.4<br/>Hyper-V)]
    MONGO[(MongoDB 8<br/>Docker)]
    MSSQL[(Microsoft SQL Server 2025<br/>Windows 11)]
  end

  PWA -->|HTTPS REST / WebSocket| API
  API --> PG
  WORKER --> PG
  WORKER -->|Read monitoring APIs| PROM
  WORKER -->|Read alert API| GRAF
  PROM -->|Scrape| PGEXP
  PGEXP -->|Collect metrics| PG
  PROM -->|Scrape| MYEXP
  MYEXP -->|Collect metrics| MYSQL
  PROM -->|Scrape; historically validated| MONGOEXP
  MONGOEXP -->|Collect metrics| MONGO
  PROM -->|Scrape Windows Exporter| WINEXP
  WINEXP -.->|MSSQL collector; validation pending| MSSQL
  GRAF --> LOKI
```

The MongoDB Exporter connects to MongoDB and exposes metrics for Prometheus to scrape. This integration was validated end to end when Docker Desktop was running. Current availability depends on Docker Desktop. The dotted SQL Server path indicates that the Windows Exporter MSSQL collector still requires validation. A database appearing in the lab inventory does not by itself prove current runtime availability.

## 3. Data ownership and connection rules

### PostgreSQL application database

- The API and Worker are the only application processes that access PostgreSQL.
- PostgreSQL is the authoritative store for IT-Notifier application records.
- The PWA never connects directly to PostgreSQL.
- Database credentials remain server-side.
- PostgreSQL monitoring uses a separate least-privilege exporter account.
- Monitoring metrics do not replace application records or incident history.

### Monitoring-only databases

- MySQL, MongoDB and SQL Server are monitored as external targets.
- Prometheus collects metrics through configured exporters or collectors.
- The backend consumes Prometheus and Grafana APIs. It does not open application database connections to MySQL, MongoDB or SQL Server.
- Exporter credentials must be separate from application credentials and have the minimum required privileges.
- Do not expose database listener ports publicly.
- An unavailable exporter or monitoring API must be represented as a monitoring-source failure or `UNKNOWN` state, not as proof that the database has lost its data.

### Responsibility matrix

| Component | PostgreSQL | MySQL | MongoDB | SQL Server |
|---|---|---|---|---|
| API application persistence | Read/write | No connection | No connection | No connection |
| Worker application persistence | Read/write | No connection | No connection | No connection |
| Database metrics collection | PostgreSQL Exporter | MySQL Exporter | MongoDB Exporter; historically validated, subject to Docker Desktop availability | Windows Exporter MSSQL collector; validation pending |
| Prometheus | Scrapes metrics | Scrapes metrics | Scrapes metrics when target is configured | Scrapes Windows Exporter metrics |
| PWA | Backend API only | No direct connection | No direct connection | No direct connection |

## 4. Monitoring data flow

1. A database exporter or host collector exposes metrics.
2. Prometheus scrapes configured targets and stores time-series data.
3. Prometheus evaluates the existing alert rules.
4. Grafana presents dashboards and exposes its alert API. Loki retains its existing log/alert-state role.
5. The future Worker reads Prometheus and Grafana APIs.
6. The Worker normalises source state and persists IT-Notifier incidents and transitions in PostgreSQL.
7. The API serves application state to the PWA.

The Worker must not query each monitored database directly to build the monitoring snapshot. Monitoring integrations belong in Prometheus and its exporters/collectors.

## 5. Database relocation status

The PostgreSQL and MySQL engines were relocated between the two Ubuntu environments. This was an engine-preserving relocation, not a conversion between database products.

| Engine | Original location | Final location | Final service state |
|---|---|---|---|
| PostgreSQL 18.7 | Hyper-V Ubuntu Server | WSL 2 Ubuntu | Destination active; original source stopped and set to manual start |
| MySQL 8.4.13 | WSL 2 Ubuntu | Hyper-V Ubuntu Server | Destination active; original source disabled and stopped |

The restore and structural validation completed on 9 December 2026. The source packages and data directories were retained. They were not uninstalled or deleted.

**Data limitation:** the audited application databases contained no application tables, views, routines or triggers to transfer. PostgreSQL also had no application sequences. The migration validated database setup, roles, grants, encoding/locale and connectivity. It did not migrate existing IT-Notifier business records.

The IT-Notifier backend schema and application cutover have not been implemented. The PostgreSQL destination is the approved location for future application data.

See [Database migration runbook](lab/database-migration-runbook.md) for the operational record.

## 6. Security requirements

- Keep database listener ports private or loopback-only.
- Do not publish PostgreSQL, MySQL, MongoDB, SQL Server, exporter or monitoring ports through the public API tunnel.
- Use separate least-privilege accounts for exporters.
- Store database credentials in protected server-side configuration.
- Never place credentials in `VITE_*` variables or frontend bundles.
- Keep backups outside database data directories and protect them with restrictive permissions.
- Do not uninstall or delete the retained source database installations without a separate approved change.

## 7. Related documentation

- [Project README](../README.md)
- [Complete infrastructure diagram](INFRASTRUCTURE-DIAGRAM.md)
- [Architecture](ARCHITECTURE.md)
- [Backend design](BACKEND.md)
- [Infrastructure](INFRASTRUCTURE.md)
- [Monitoring platform](MONITORING-PLATFORM.md)
- [Technology stack](TECHNOLOGY-STACK.md)
- [Database migration runbook](lab/database-migration-runbook.md)
