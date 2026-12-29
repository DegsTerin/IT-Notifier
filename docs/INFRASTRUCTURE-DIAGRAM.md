# IT-Notifier complete infrastructure diagram

**Reference date:** 21 December 2026<br>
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
    WINTARGETS["Registered Windows services,<br/>systems, applications and APIs"]
    SQL["Microsoft SQL Server 2025<br/>Monitoring-only database"]

    subgraph HYPERV["Hyper-V virtual machine"]
      UBUNTUVM["Ubuntu Server 24.04"]
      NODEVM["Node Exporter<br/>Hyper-V Ubuntu OS metrics"]
      VMTARGETS["Registered systemd services,<br/>systems, applications and APIs"]
      MYSQL["MySQL 8.4.13<br/>Monitoring-only database"]
      MYEXP["MySQL Exporter<br/>MySQL database metrics"]
      OLD_PG[("Legacy PostgreSQL source<br/>Stopped and retained")]
      UBUNTUVM --- NODEVM
      UBUNTUVM --- VMTARGETS
      UBUNTUVM --- MYSQL
      MYSQL --- MYEXP
      UBUNTUVM --- OLD_PG
    end

    subgraph DOCKER["Docker Desktop"]
      DOCKERTARGETS["Registered containerised services,<br/>systems and APIs"]
      MONGO["MongoDB 8<br/>Monitoring-only database"]
      MONGOEXP["MongoDB Exporter<br/>MongoDB database metrics; historically validated"]
      MONGOEXP -->|"Validated metrics integration; requires Docker Desktop"| MONGO
    end

    WIN --- WINEXP
    WIN --- WINTARGETS
    WIN --- SQL
  end

  subgraph WSL["WSL 2: Ubuntu 24.04"]
    ANSIBLE["Ansible control node"]
    PROM["Prometheus<br/>Scraping and alert rules"]
    GRAF["Grafana<br/>Dashboards and alert API"]
    LOKI["Loki<br/>Existing alert-state history"]
    NODEWSL["Node Exporter<br/>WSL 2 Ubuntu OS metrics"]
    WSLTARGETS["Registered systemd services,<br/>systems, applications and APIs<br/>including monitoring-stack services when configured"]
    PG[("PostgreSQL 18.7<br/>Only application database")]
    PGEXP["PostgreSQL Exporter<br/>PostgreSQL database metrics"]
    OLD_MYSQL[("Legacy MySQL source<br/>Stopped and retained")]
    SSHTUNNEL["Temporary SSH tunnel process<br/>Hyper-V MySQL loopback"]

    GRAF -->|"Queries metrics"| PROM
    GRAF -->|"Existing alert-state history integration"| LOKI
    PG --- PGEXP
    PROM --> NODEWSL
  end

  subgraph LIVE["API availability"]
    EDGE["Cloudflare Worker<br/>it-notifier-api"]
    VPC["Private HTTP VPC Service"]
    TUNNEL["Cloudflare Tunnel<br/>it-notifier"]
    CF["cloudflared in WSL 2"]
    BRIDGE["Private bridge<br/>127.0.0.1:41827"]
    API["Fastify<br/>127.0.0.1:41828"]
    EDGE --> VPC --> TUNNEL --> CF --> BRIDGE --> API
  end
  PWA -->|"HTTPS liveness and snapshot"| EDGE
  WORKER["Node.js monitoring Worker"]
  API -->|"Read snapshot"| PG
  WORKER -->|"Write observations"| PG
  WORKER -->|"Monitoring queries"| PROM
  WORKER -->|"Health check"| GRAF

  PROM -->|"Scrape"| NODEWSL
  PROM -->|"Scrape"| PGEXP
  PROM -->|"Scrape"| NODEVM
  PROM -->|"Scrape"| MYEXP
  PROM -->|"Scrape Windows OS and enabled MSSQL metrics"| WINEXP
  PROM -->|"Scrape; validated when Docker Desktop runs"| MONGOEXP
  WINEXP -.->|"MSSQL collector; validation pending"| SQL

  ANSIBLE -->|"SSH"| UBUNTUVM
  ANSIBLE -->|"SSH / PowerShell"| WIN
  SSHTUNNEL -->|"SSH tunnel; local-only forwarding"| MYSQL
```

### Diagram interpretation

- **PostgreSQL 18.7 on WSL 2** is the only database that stores IT-Notifier application data.
- **MySQL 8.4.13 on Hyper-V, MongoDB in Docker Desktop and SQL Server 2025 on Windows 11** are monitoring-only targets.
- The backend API and Worker must not connect directly to MySQL, MongoDB or SQL Server. The Worker reads Prometheus and Grafana APIs.
- PostgreSQL Exporter belongs with PostgreSQL on WSL 2. MySQL Exporter belongs with MySQL on Hyper-V.
- Node Exporter provides operating-system metrics for Ubuntu on WSL 2 and Ubuntu Server on Hyper-V. Windows Exporter provides Windows operating-system metrics. Registered Windows services, Linux systemd units, hosted applications and APIs are separate monitored targets.
- Database metrics are collected separately from operating-system metrics. PostgreSQL Exporter and MySQL Exporter are mapped to their destination databases. MongoDB Exporter and its Prometheus/Grafana integration were validated end to end when Docker Desktop was running. Its current availability depends on Docker Desktop. The Windows Exporter MSSQL collector still requires validation. Dashed paths identify integrations that remain pending.
- The SSH forwarding path is a private management/database-access path. The temporary tunnel process is active; its persistent systemd service is enabled but inactive and has not yet taken over. It is not the application database path and does not make MySQL an application dependency.
- The solid Cloudflare arrows show request flow. The WSL connector opens outbound QUIC connections. The bridge restricts traffic to the five REST routes. The poller operates independently of browser sessions. See the [runbook](CLOUDFLARE-TUNNEL.md).

## 2. Environment inventory

| Environment | Database placement | Operating-system and component targets | Role and state |
|---|---|---|---|
| Windows 11 Enterprise | Microsoft SQL Server 2025 | Windows OS; registered Windows services, applications and APIs; Docker Desktop service where configured | Physical host. MSSQL collector status requires validation. |
| WSL 2 Ubuntu 24.04 | PostgreSQL 18.7 | Ubuntu OS; registered systemd services, monitoring-stack services/APIs and hosted applications | Active monitoring platform and sole application database. |
| Hyper-V Ubuntu Server 24.04 | MySQL 8.4.13 | Ubuntu Server OS; registered systemd services, SSH/exporter services and hosted applications/APIs | Configured Linux guest and monitoring-only database target; runtime availability depends on the guest being powered on. |
| Docker Desktop | MongoDB 8 | Registered containerised services/APIs; Docker Desktop/Engine service if configured. No automatic internal Linux OS target. | MongoDB Exporter and Prometheus/Grafana integration were validated when Docker Desktop was running. Current availability depends on Docker Desktop. |
| GitHub Pages | No database | Published React PWA | Checks API availability independently of monitoring. |
| Future Linux application runtime | Uses PostgreSQL on WSL 2 | Fastify API and independent Worker | Approved target. Runtime placement and deployment are pending. |

## 3. Status monitoring scope

IT-Notifier monitors the health status of five target categories: operating systems, operating-system services, systems/applications, APIs hosted on managed environments, and database engines. Each registered target has its own status and history. Prometheus and other approved check methods provide the evidence required for evaluation.

The raw metrics and detailed health-check responses are internal inputs to status evaluation. The IT-Notifier product presents `UP`, `DEGRADED`, `DOWN` or `UNKNOWN`, along with status changes and related notifications. It does not provide raw time-series views, detailed performance analysis, log analysis, tracing or a general-purpose observability dashboard.

| Environment | Operating-system target | Service, system and API targets | Database target |
|---|---|---|---|
| WSL 2 Ubuntu 24.04 | Ubuntu OS, using Node Exporter | Registered systemd services, Prometheus/Grafana/Loki services and APIs, and other hosted applications/APIs when configured | PostgreSQL 18.7, using PostgreSQL Exporter |
| Hyper-V Ubuntu Server 24.04 | Ubuntu Server OS, using Node Exporter | Registered systemd services, MySQL/SSH/exporter services and other hosted applications/APIs when configured | MySQL 8.4.13, using MySQL Exporter |
| Windows 11 | Windows OS, using Windows Exporter | Registered Windows services, applications, Docker Desktop service and hosted APIs when configured | Microsoft SQL Server 2025; MSSQL collector pending validation |
| Docker Desktop | No separate internal Linux OS target by default | Registered containerised services and APIs; Docker Desktop/Engine may be registered as a service target when its health check is configured | MongoDB 8; MongoDB Exporter historically validated, availability depends on Docker Desktop |

A service, system, application or API is monitored independently from its parent operating system. A child target failure does not automatically mean that the host OS is down. Exporter status and the health of the system/database it measures are separate states.

The Docker Desktop row distinguishes the Windows host, Docker Desktop/Engine, containerised workloads and MongoDB. Monitoring a containerised application or Docker service does not automatically create an operating-system target for Docker's internal Linux environment.

Prometheus scrapes the host and database exporters as separate collection targets. Configured service-state and application/API checks provide additional target evidence. Grafana remains an external operator tool for the infrastructure and a source API. The future Worker reads the Prometheus and Grafana APIs, determines each registered target's status and persists status changes; it does not connect directly to monitoring-only databases.

## 4. Database ownership

| Database | Location | Stores IT-Notifier application data? | Monitoring role |
|---|---|---:|---|
| PostgreSQL 18.7 | WSL 2 Ubuntu | **Yes. Sole application database.** | PostgreSQL Exporter |
| MySQL 8.4.13 | Hyper-V Ubuntu Server | No | MySQL Exporter |
| MongoDB 8 | Docker Desktop | No | MongoDB Exporter historically validated; runtime availability depends on Docker Desktop |
| Microsoft SQL Server 2025 | Windows 11 | No | Windows Exporter MSSQL collector requires validation |

The PWA must access application data only through the backend API. The API and Worker use PostgreSQL for application persistence. Prometheus remains responsible for metrics collection, and Grafana remains responsible for dashboards and its alert API.

## 5. Current, retained and pending components

### Configured destination topology

- WSL 2 PostgreSQL 18.7 is active and is the only approved application database.
- WSL 2 Prometheus, Grafana, Loki, Node Exporter and PostgreSQL Exporter are part of the monitoring platform.
- Hyper-V MySQL 8.4.13, Node Exporter and MySQL Exporter are configured. Runtime availability depends on the Hyper-V guest being powered on.
- Windows 11 hosts Windows Exporter and Microsoft SQL Server 2025.
- The current MySQL SSH tunnel uses a temporary process. Its enabled systemd unit remains inactive until the persistent handover is completed.
- MongoDB 8 is configured in the Docker Desktop lab. Docker Desktop is currently stopped intentionally, so its monitoring target is expected to be unavailable.

### Retained migration sources

The previous WSL 2 MySQL service and the previous Hyper-V PostgreSQL cluster are stopped. Their packages and data directories remain available for rollback. They are shown as retained legacy sources, not as active database services.

The exporters left on the former source environments are intentionally excluded from the active topology: the target diagram shows PostgreSQL Exporter with the WSL 2 PostgreSQL destination and MySQL Exporter with the Hyper-V MySQL destination. This documentation change does not uninstall, disable or remove any exporter package or service.

### Pending or unimplemented integrations

| Component | State |
|---|---|
| MongoDB Exporter and Prometheus target | Historically validated end to end; runtime depends on Docker Desktop availability |
| Windows Exporter MSSQL collector | Enablement and metric validation pending |
| Node.js API and independent Worker | Fastify and the monitoring Worker use distinct database roles |
| PostgreSQL application schema and backend integration | Monitoring state implemented |
| Cloudflare Tunnel | Private VPC Service behind a public Worker |
| PWA live API integration | Public V2 polling and liveness implemented |

## 6. Security and diagram boundaries

- The diagram intentionally omits private IP addresses, actual hostnames, SSH usernames, keys, credentials, port-proxy mappings and firewall details.
- Database listeners, exporters, Prometheus, Grafana, Loki, health-check endpoints and SSH must remain on private or loopback-scoped paths.
- Do not expose database or monitoring ports through the public Cloudflare route.
- Keep exporter credentials separate from application credentials and apply least privilege. Health checks for services and APIs must use dedicated least-privilege access and avoid exposing secrets or response bodies in the PWA.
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
