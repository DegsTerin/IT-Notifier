# IT-Notifier complete infrastructure diagram

**Reference date:** 9 December 2026  
**Scope:** Physical and virtual environments, database placement, monitoring services, management paths and the approved application target.  
**Security:** Private addresses, hostnames, credentials, firewall scopes and key paths are intentionally omitted.

## 1. Complete infrastructure

This diagram is the consolidated view of the current laboratory topology and the approved IT-Notifier target. Solid lines represent existing or verified relationships. Dashed lines and labels identify integrations that are planned or still require validation.

```mermaid
flowchart TB
  subgraph CLIENTS["Client devices and public delivery"]
    USERS["Desktop and mobile browsers"]
    PWA["React + TypeScript PWA"]
    PAGES["GitHub Pages<br/>Published static frontend"]
    REPO["GitHub repository<br/>Source and CI/CD"]
    USERS -->|"HTTPS"| PAGES
    REPO -->|"Pages deployment workflow"| PAGES
    PAGES -->|"Serves the application"| PWA
  end

  subgraph WINHOST["Physical host: Dell G3 3500 / Windows 11 Enterprise"]
    WIN["Windows 11"]
    WINEXP["Windows Exporter<br/>Windows OS metrics"]
    SQL["Microsoft SQL Server<br/>Monitoring-only database"]

    subgraph HYPERV["Hyper-V virtual machine"]
      UBUNTUVM["Ubuntu Server 24.04"]
      NODEVM["Node Exporter<br/>Hyper-V Ubuntu OS metrics"]
      MYSQL["MySQL 8.4.13<br/>Monitoring-only database"]
      MYEXP["MySQL Exporter<br/>MySQL database metrics"]
      OLD_PG[("Legacy PostgreSQL source<br/>Stopped and retained")]
      UBUNTUVM --- NODEVM
      UBUNTUVM --- MYSQL
      MYSQL --- MYEXP
      UBUNTUVM --- OLD_PG
    end

    subgraph DOCKER["Docker Desktop"]
      MONGO["MongoDB 8<br/>Monitoring-only database"]
      MONGOEXP["MongoDB Exporter<br/>MongoDB database metrics; pending validation"]
      MONGOEXP -.->|"Metrics integration pending"| MONGO
    end

    WIN --- WINEXP
    WIN --- SQL
  end

  subgraph WSL["WSL 2: Ubuntu 24.04"]
    ANSIBLE["Ansible control node"]
    PROM["Prometheus<br/>Scraping and alert rules"]
    GRAF["Grafana<br/>Dashboards and alert API"]
    LOKI["Loki<br/>Existing alert-state history"]
    NODEWSL["Node Exporter<br/>WSL 2 Ubuntu OS metrics"]
    PG[("PostgreSQL 18.7<br/>Only application database")]
    PGEXP["PostgreSQL Exporter<br/>PostgreSQL database metrics"]
    OLD_MYSQL[("Legacy MySQL source<br/>Stopped and retained")]
    SSHTUNNEL["Temporary SSH tunnel process<br/>Hyper-V MySQL loopback"]

    GRAF -->|"Queries metrics"| PROM
    GRAF -->|"Existing alert-state history integration"| LOKI
    PG --- PGEXP
    PROM --> NODEWSL
  end

  subgraph FUTURE["Approved application target: not deployed"]
    EDGE["Cloudflare edge and Quick Tunnel<br/>Setup pending"]
    API["Fastify API<br/>Node.js + TypeScript"]
    WORKER["Monitoring Worker<br/>Node.js + TypeScript"]
    EDGE -.-> API
  end

  PWA -.->|"Future HTTPS REST / WebSocket"| EDGE
  API -.->|"Application persistence"| PG
  WORKER -.->|"Application persistence"| PG
  WORKER -.->|"Read-only monitoring APIs"| PROM
  WORKER -.->|"Read-only alert API"| GRAF

  PROM -->|"Scrape"| NODEWSL
  PROM -->|"Scrape"| PGEXP
  PROM -->|"Scrape"| NODEVM
  PROM -->|"Scrape"| MYEXP
  PROM -->|"Scrape Windows OS and enabled MSSQL metrics"| WINEXP
  PROM -.->|"Scrape after exporter setup"| MONGOEXP
  SQL -.->|"MSSQL collector; validation pending"| WINEXP

  ANSIBLE -->|"SSH"| UBUNTUVM
  ANSIBLE -->|"SSH / PowerShell"| WIN
  SSHTUNNEL -->|"SSH tunnel; local-only forwarding"| MYSQL
```

### Diagram interpretation

- **PostgreSQL 18.7 on WSL 2** is the only database that stores IT-Notifier application data.
- **MySQL 8.4.13 on Hyper-V, MongoDB in Docker Desktop and SQL Server on Windows 11** are monitoring-only targets.
- The backend API and Worker must not connect directly to MySQL, MongoDB or SQL Server. The Worker reads Prometheus and Grafana APIs.
- PostgreSQL Exporter belongs with PostgreSQL on WSL 2. MySQL Exporter belongs with MySQL on Hyper-V.
- Node Exporter provides operating-system metrics for Ubuntu on WSL 2 and Ubuntu Server on Hyper-V. Windows Exporter provides Windows operating-system metrics.
- Database metrics are collected separately from operating-system metrics. PostgreSQL Exporter and MySQL Exporter are mapped to their destination databases. MongoDB Exporter and the Windows Exporter MSSQL collector still require validation. Dashed paths must not be interpreted as operational Prometheus targets.
- The SSH forwarding path is a private management/database-access path. The temporary tunnel process is active; its persistent systemd service is enabled but inactive and has not yet taken over. It is not the application database path and does not make MySQL an application dependency.
- The API, Worker and Cloudflare Quick Tunnel are approved target components. They are not deployed.

## 2. Environment inventory

| Environment | Database placement | Supporting services | Role and state |
|---|---|---|---|
| Windows 11 Enterprise | Microsoft SQL Server | Windows Exporter, Hyper-V, Docker Desktop | Physical host and monitoring target. MSSQL collector status requires validation. |
| WSL 2 Ubuntu 24.04 | PostgreSQL 18.7 | Prometheus, Grafana, Loki, Node Exporter, PostgreSQL Exporter, Ansible | Active monitoring platform and sole application database. |
| Hyper-V Ubuntu Server 24.04 | MySQL 8.4.13 | Node Exporter, MySQL Exporter, OpenSSH | Active Linux guest and monitoring-only database target. |
| Docker Desktop | MongoDB 8 | MongoDB Exporter integration pending | MongoDB container is part of the lab. Monitoring integration is not yet validated. |
| GitHub Pages | No database | Published React PWA | Static frontend hosting. The live backend integration is pending. |
| Future Linux application runtime | Uses PostgreSQL on WSL 2 | Fastify API and independent Worker | Approved target. Runtime placement and deployment are pending. |

## 3. Status monitoring scope

IT-Notifier monitors only the health status of two target types: operating systems and database engines. Prometheus collects technical signals for both. A host exporter does not replace a database exporter, and a database exporter does not replace operating-system monitoring.

The raw metrics are internal inputs to status evaluation. The IT-Notifier product presents `UP`, `DEGRADED`, `DOWN` or `UNKNOWN`, along with status changes and related notifications. It does not provide raw time-series views, detailed performance analysis, log analysis, tracing or a general-purpose observability dashboard.

| Environment | Operating-system metrics | Database metrics |
|---|---|---|
| WSL 2 Ubuntu 24.04 | Node Exporter | PostgreSQL Exporter |
| Hyper-V Ubuntu Server 24.04 | Node Exporter | MySQL Exporter |
| Windows 11 | Windows Exporter | Windows Exporter MSSQL collector, pending validation |
| Docker Desktop | Windows Exporter covers the Windows host operating system. It does not imply metrics for Docker's internal Linux engine or container runtime. | MongoDB Exporter, pending validation |

Host and database exporters may expose CPU, memory, disk, network, connection and engine-specific signals. These are used only where required to determine target health. They are not individual telemetry features displayed by IT-Notifier.

The Docker Desktop row distinguishes the Windows host from the MongoDB database inside Docker. Monitoring the Windows host does not automatically provide operating-system or container-runtime metrics from Docker's internal Linux environment. Those would require a separately selected and validated collector and are not represented as implemented here.

Prometheus scrapes the host and database exporters as separate targets. Grafana remains an external operator tool for the infrastructure. The future Worker reads the Prometheus and Grafana APIs, determines target status and persists status changes; it does not connect directly to monitoring-only databases.

## 4. Database ownership

| Database | Location | Stores IT-Notifier application data? | Monitoring role |
|---|---|---:|---|
| PostgreSQL 18.7 | WSL 2 Ubuntu | **Yes. Sole application database.** | PostgreSQL Exporter |
| MySQL 8.4.13 | Hyper-V Ubuntu Server | No | MySQL Exporter |
| MongoDB 8 | Docker Desktop | No | MongoDB exporter integration pending |
| Microsoft SQL Server | Windows 11 | No | Windows Exporter MSSQL collector requires validation |

The PWA must access application data only through the backend API. The API and Worker use PostgreSQL for application persistence. Prometheus remains responsible for metrics collection, and Grafana remains responsible for dashboards and its alert API.

## 5. Current, retained and pending components

### Active destination topology

- WSL 2 PostgreSQL 18.7 is active and is the only approved application database.
- WSL 2 Prometheus, Grafana, Loki, Node Exporter and PostgreSQL Exporter are part of the monitoring platform.
- Hyper-V MySQL 8.4.13, Node Exporter and MySQL Exporter are active.
- Windows 11 hosts Windows Exporter and Microsoft SQL Server.
- The current MySQL SSH tunnel uses a temporary process. Its enabled systemd unit remains inactive until the persistent handover is completed.
- MongoDB runs in the Docker Desktop lab.

### Retained migration sources

The previous WSL 2 MySQL service and the previous Hyper-V PostgreSQL cluster are stopped. Their packages and data directories remain available for rollback. They are shown as retained legacy sources, not as active database services.

The exporters left on the former source environments are intentionally excluded from the active topology: the target diagram shows PostgreSQL Exporter with the WSL 2 PostgreSQL destination and MySQL Exporter with the Hyper-V MySQL destination. This documentation change does not uninstall, disable or remove any exporter package or service.

### Pending or unimplemented integrations

| Component | State |
|---|---|
| MongoDB Exporter and Prometheus target | Configuration and validation pending |
| Windows Exporter MSSQL collector | Enablement and metric validation pending |
| Node.js API and independent Worker | Approved target; not implemented |
| PostgreSQL application schema and backend integration | Pending |
| Cloudflare Quick Tunnel for the API | Selected; setup pending |
| PWA live API integration | Pending |

## 6. Security and diagram boundaries

- The diagram intentionally omits private IP addresses, actual hostnames, SSH usernames, keys, credentials, port-proxy mappings and firewall details.
- Database listeners, exporters, Prometheus, Grafana, Loki and SSH must remain on private or loopback-scoped paths.
- Do not expose database or monitoring ports through the public Cloudflare route.
- Keep exporter credentials separate from application credentials and apply least privilege.
- Do not infer that a dashed integration is deployed or healthy.
- Do not infer that a retained legacy package or data directory has been removed.

## 7. Related documentation

- [Infrastructure and network topology](INFRASTRUCTURE.md)
- [Database topology and responsibilities](DATABASE-TOPOLOGY.md)
- [Monitoring platform](MONITORING-PLATFORM.md)
- [Architecture](ARCHITECTURE.md)
- [Technology stack](TECHNOLOGY-STACK.md)
- [Database migration runbook](lab/database-migration-runbook.md)
- [MongoDB Docker lab pull request](https://github.com/DegsTerin/IT-Notifier/pull/73)
