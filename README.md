# IT-Notifier

**Priority P0 is delivering alerts and recoveries to every authorised desktop and mobile installation.** Each confirmed service, environment, resource and monitoring failure needs an independent record. The [alert delivery matrix](docs/ALERT-DELIVERY.md) distinguishes working observations, browser tests and physical acceptance.

**IT-Notifier is a PWA-first status-monitoring and notification project.** It monitors operating systems, the services, systems, applications and APIs hosted on those environments, and database engines. It uses the existing Prometheus, Grafana and Loki lab as supporting infrastructure, with an installable React PWA and a TypeScript/Node.js backend in development.

The project also serves as a practical infrastructure automation and full-stack engineering lab. It documents Linux and Windows administration, Hyper-V and WSL 2 networking, Ansible automation, database operations, monitoring, GitHub workflows and the proposed Terraform layer.

> [!IMPORTANT]
> **PostgreSQL 18 on WSL 2 is the only application database.** The backend API and Worker use it for all IT-Notifier application data. MySQL on Hyper-V, MongoDB in Docker and Microsoft SQL Server on Windows 11 are independent monitoring targets only. The backend consumes Prometheus/Grafana monitoring APIs and does not connect directly to those three databases.
>
> **The PWA checks the real API at `GET /health/live`.** An Online indicator confirms that Fastify answered through Cloudflare Tunnel. The 14 dashboard services show `UNKNOWN` until monitoring snapshots are available. The V2 snapshot is public and read-only. The dashboard does not require GitHub sign-in.

## MVP-02 operational status

The independent Node.js Worker evaluates 13 services across Docker Desktop, Hyper-V, Windows and WSL 2. Fastify reads a consistent PostgreSQL snapshot and serves the public V2 projection through the Cloudflare Worker. The PWA shows direct coverage and source availability. Its fourteenth service is Grafana Loki under WSL 2. Loki stays UNKNOWN until the private bridge supplies a fresh [readiness observation](web/ITNotifier.Web/README.md#grafana-loki-readiness). Each service row shows the name and current state. The snapshot retains observation times for freshness checks. Ten checks have a direct method. MySQL, MongoDB and SQL Server remain UNKNOWN pending verified database signals. Host health is assessed separately. See the [coverage matrix](docs/BACKEND.md#local-mvp-02).

**Historical activation record, 22 December 2026.** The Worker persists real observations in the dedicated PostgreSQL schema `it_notifier`. The API, restricted Cloudflare routes and private ingress are running. The then-current local PWA build completed GitHub Device Flow, loaded an authenticated snapshot and signed out. Verify the Pages deployment separately. See [backend](backend/README.md), [security](docs/MVP-01-SECURITY.md), [migration set](backend/migrations/README.md), [REST contract](web/ITNotifier.Web/docs/MONITORING_CONTRACT.md) and [operational gates](docs/OPERATIONS.md).

For local checks, current access rules and outstanding risks, see the [repository audit](docs/AUDIT.md).

**Repository:** https://github.com/DegsTerin/IT-Notifier  
**Published PWA:** https://it-notifier.degsterin.com/

**[VALIDATED]** The PWA uses the [read-only public API](docs/CUSTOM-DOMAINS.md) at `https://it-notifier-api.degsterin.com`.

![IT-Notifier dashboard](docs/assets/IT-Notifier.png)

## Contents

- [Project overview](#1-project-overview)
- [Product scope](#2-product-scope)
- [Architecture](#3-architecture)
- [Technology inventory](#4-technology-inventory)
- [Monitoring platform](#5-monitoring-platform)
- [Laboratory environments](#6-laboratory-environments)
- [Network and remote management](#7-network-and-remote-management)
- [Databases and migration](#8-databases-and-migration)
- [PWA and client development](#9-pwa-and-client-development)
- [Backend target](#10-backend-target)
- [Infrastructure as Code and automation](#11-infrastructure-as-code-and-automation)
- [CI/CD and quality checks](#12-cicd-and-quality-checks)
- [Security and operational rules](#13-security-and-operational-rules)
- [Local PWA development](#14-local-pwa-development)
- [Repository structure](#15-repository-structure)
- [Documentation index](#16-documentation-index)
- [Current status and next milestones](#17-current-status-and-next-milestones)

## 1. Project overview

The project has three connected areas:

1. **Supporting monitoring infrastructure:** collect technical signals and evaluate existing rules through Prometheus, Grafana, Loki and exporters.
2. **IT-Notifier application:** monitor and present the health status of supported operating systems, their registered services, systems, applications and APIs, and database engines. The PWA will consume a central API and show current status, status changes and related notifications.
3. **Infrastructure engineering lab:** automate Linux and Windows configuration, manage Hyper-V infrastructure, validate network connectivity and plan safe database migrations.

The monitoring infrastructure may collect technical signals to determine health. Those raw metrics, time-series data, logs and performance dashboards are not IT-Notifier product features. The application presents the resulting status of each registered operating system, service, system, application, API and database target.

## 2. Product scope

### Included

- Health-status monitoring of the approved Windows and Linux operating-system targets.
- Health-status monitoring of all relevant services and system components expected to run on those operating systems, including Windows services and Linux systemd units.
- Health-status monitoring of all relevant applications, systems and APIs hosted on the monitored environments, including containerised workloads. Each target must have an identity and an appropriate health check.
- Health-status monitoring of PostgreSQL, MySQL, MongoDB and Microsoft SQL Server.
- Independent status classification for each registered target, using the check methods and monitoring signals supported by that target.
- Status-change history and notifications related to monitored operating systems, services, systems, applications, APIs and databases.
- Responsive, installable PWA for desktop and mobile.
- An independent backend Worker so status monitoring does not depend on an open browser.
- Existing Prometheus, Grafana, Loki and exporters as supporting collection and status-source infrastructure.
- Ansible-based configuration and operational automation.
- A documented database migration between WSL 2 and Hyper-V Linux environments.

The product output is the status of each monitored target and its status-change history. A target may be an operating system, a service or system component, a system, an application, an API hosted on a monitored environment, or a database engine. The inventory is expected to cover all relevant services, systems, applications and APIs in each managed environment. Raw metrics, time-series exploration, detailed performance analysis, log analysis, tracing, capacity planning and general-purpose observability dashboards are outside the IT-Notifier application scope.

### Out of scope for the approved target

- Replacing Prometheus, Grafana or Loki.
- Monitoring arbitrary external endpoints, unrelated network devices or third-party APIs that are not hosted by a managed environment.
- Turning IT-Notifier into a general-purpose observability platform or exposing raw telemetry.
- A new WPF client or a new Tauri desktop shell.
- Making the PWA responsible for continuous monitoring.
- Publishing database, monitoring, exporter, Docker or SSH endpoints directly to the public Internet.
- Purchasing a domain or requiring a paid plan for the current liveness check.

The former WPF implementation is retained under `archive/wpf/` as historical reference only.

## 3. Architecture

For the physical and virtual laboratory layout, database placement, exporter locations, monitoring flows and management paths, see the [complete infrastructure diagram](docs/INFRASTRUCTURE-DIAGRAM.md).

### 3.1. Target architecture

```mermaid
flowchart TB
  subgraph Clients[User devices]
    DESKTOP[Windows and desktop browsers]
    IOS[iPhone Home Screen PWA]
    ANDROID[Android browser or installed PWA]
  end

  PAGES[GitHub Pages<br/>React + TypeScript + Vite]
  EDGE[Cloudflare Worker + VPC Service]
  TUNNEL[Cloudflare Tunnel<br/>cloudflared]

  subgraph LINUX[Always-on Linux host]
    API[Fastify API<br/>Node.js + TypeScript]
    WORKER[Monitoring Worker<br/>Node.js + TypeScript]
    DB[(PostgreSQL)]
    API --> DB
    WORKER --> DB
  end

  subgraph MONITORING[Existing monitoring platform]
    PROM[Prometheus]
    GRAF[Grafana]
    LOKI[Loki]
    GRAF --> LOKI
  end

  DESKTOP --> PAGES
  IOS --> PAGES
  ANDROID --> PAGES
  PAGES -->|Browser liveness and status snapshot| EDGE
  EDGE --> TUNNEL
  TUNNEL --> API
  WORKER -->|Read-only API| PROM
  WORKER -->|Read-only API| GRAF
```

This is the approved target, not a statement that every component is deployed.

### 3.2. Component responsibilities

| Component | Responsibility | State |
|---|---|---|
| GitHub Pages | Host the static PWA build. | Implemented |
| React PWA | Display operating-system, service, system, application, API and database status, status changes and related notifications. | Public monitoring and local alert simulation |
| Prometheus | Collect supporting health signals and evaluate existing status rules. | Existing lab |
| Grafana | Existing monitoring source and separate operator dashboard platform. | Existing lab |
| Loki | Existing Grafana alert-state history source. | Existing lab |
| Ansible | Configure Linux and Windows hosts, services, exporters and monitoring. | Existing automation |
| Fastify API | Serve liveness, device sign-in, logout and public V2 snapshots. | Running |
| Node.js Worker | Evaluate operating-system, service, system, application, API and database status, and process status changes independently of clients. | Running for the 13 registered services |
| PostgreSQL application store | Persist incidents, transitions, preferences and notification work. | Current monitoring state is persisted. Incident history is pending. |
| Cloudflare Tunnel | Connect a private HTTP VPC Service to Fastify over outbound QUIC. | Active for the five allow-listed routes |
| Terraform Hyper-V provider | Discover and later manage approved Hyper-V resources. | Proposed in open PR #69; live validation pending |

### 3.3. Monitoring and application flow

1. Prometheus collects technical health signals from configured host, service and database exporters. Registered application and API targets use an appropriate health-check method.
2. Prometheus evaluates its existing rules. Grafana exposes the existing alert API.
3. Loki retains its existing Grafana alert-state history.
4. The Worker polls the approved Prometheus and Grafana sources independently and executes or consumes the configured checks for registered service, application and API targets.
5. The Worker determines the status of each registered operating system, service, system, application, API and database target, and detects status changes.
6. The Worker persists current status, status-change history and related notification work in PostgreSQL.
7. The API serves the public status snapshot. Incident history remains planned and requires separate access controls.
8. The PWA renders the same central state on supported devices.
9. The notification dispatcher attempts supported notification channels. The database remains the authoritative incident history.

The Worker must continue operating when all PWA clients are closed.

## 4. Technology inventory

The detailed inventory, version notes and implementation states are maintained in [Technology stack](docs/TECHNOLOGY-STACK.md).

| Area | Technologies and methods | Current classification |
|---|---|---|
| Frontend | HTML5, CSS3, JavaScript, TypeScript, React 19, Vite 6, vite-plugin-pwa | PWA shell implemented |
| PWA | Web App Manifest, Service Worker, Workbox precaching, responsive layout | Shell implemented; notification delivery pending |
| Backend | Node.js, TypeScript, Fastify | Monitoring API active. WebSocket delivery pending |
| Data | PostgreSQL 18, MySQL 8.4, MongoDB, Microsoft SQL Server | PostgreSQL is the only application database; the other engines are monitoring-only targets |
| Monitoring | Prometheus, PromQL, Grafana, Loki | Existing lab |
| Exporters | Node Exporter, Windows Exporter, PostgreSQL Exporter, MySQL Exporter | Existing/configured in lab |
| Automation | Ansible, Inventory, Playbooks, Roles, Jinja2 templates, handlers | Existing automation |
| Infrastructure as Code | Terraform and `windsorcli/hyperv` provider | Proposed in PR #69; not merged or live-validated |
| Virtualisation | Hyper-V, WSL 2, Ubuntu Server and Ubuntu | Existing lab |
| Networking | SSH, OpenSSH, virtual switches, NAT, firewall rules, port forwarding and routing | Lab configuration; details kept out of public inventory |
| Connectivity | Cloudflare Worker, Workers VPC and Cloudflare Tunnel | Stable public origin for liveness |
| Source control | Git, GitHub, branches, commits, Pull Requests and reviews | In use |
| CI/CD | GitHub Actions, GitHub Pages deployment and mobile visual audit | Workflows present |
| Validation | TypeScript type-check, Vite build, Playwright browser audit, Ansible syntax and read-only audits | Used where configured |

A tool appearing in this table does not automatically mean that every planned feature using it is implemented. See the status column and the detailed technology inventory.

## 5. Monitoring platform

### 5.1. Core services

- **Prometheus:** supporting collection of health signals and evaluation of the existing rules.
- **PromQL:** internal query language used by the monitoring configuration.
- **Grafana:** existing monitoring source and operational dashboard platform.
- **Loki:** existing Grafana alert-state history source.

These tools may retain or display detailed telemetry for infrastructure administration. IT-Notifier consumes the required health signals and presents status for operating systems, their services and hosted applications/APIs, and database engines. It is not a Prometheus, Grafana or Loki replacement.
- **Node Exporter:** Linux operating-system metrics on WSL 2 and Hyper-V.
- **Windows Exporter:** Windows operating-system metrics, plus SQL Server metrics when its MSSQL collector is enabled and validated.
- **PostgreSQL Exporter:** PostgreSQL database metrics.
- **MySQL Exporter:** MySQL database metrics.

The monitoring design has separate target categories: operating systems, operating-system services, applications/systems, APIs and database engines. Prometheus scrapes the relevant exporters. Registered API and application targets may use dedicated health checks. IT-Notifier uses the resulting signals only to determine target status. It does not expose raw metrics or detailed performance analysis.

### 5.2. Current monitoring catalogue

| Environment | Database role | Monitoring scope |
|---|---|---|
| WSL 2 Ubuntu | PostgreSQL 18 is the only IT-Notifier application database. | Ubuntu OS; registered systemd services, monitoring services and hosted APIs/applications; PostgreSQL database. Node Exporter and PostgreSQL Exporter provide supporting signals. |
| Hyper-V Ubuntu Server | MySQL 8.4 is a monitoring-only target. | Ubuntu Server OS; registered systemd services and hosted APIs/applications; MySQL database. Node Exporter and MySQL Exporter provide supporting signals. |
| Windows 11 host | Microsoft SQL Server 2025 is a monitoring-only target. | Windows OS; registered Windows services, applications and hosted APIs; SQL Server 2025 database. Windows Exporter MSSQL collector requires validation. |
| Docker environment | MongoDB 8 is a monitoring-only target. | MongoDB database and individually registered containerised applications/APIs. MongoDB Exporter and its Prometheus/Grafana integration were validated end to end when Docker Desktop was running. The target is expected to be DOWN while Docker Desktop is intentionally stopped. Docker Engine monitoring must be validated separately. |

The future backend Worker consumes Prometheus and Grafana APIs. It does not connect directly to MySQL, MongoDB or SQL Server.

The PostgreSQL database used by the application is also monitored. Its exporter account must remain separate from the API/Worker database account.

MongoDB Exporter and its Prometheus/Grafana integration have historical end-to-end validation evidence. Current MongoDB availability depends on Docker Desktop running. The SQL Server 2025 monitoring path must not be described as operational until the Windows Exporter MSSQL collector and its Prometheus target have been validated.

### 5.3. Status semantics

The application contract uses:

- `UP`: the monitored target is healthy.
- `DEGRADED`: the target is available but has a degraded condition.
- `DOWN`: the target is confirmed unavailable.
- `UNKNOWN`: fresh evidence is missing or the status cannot be evaluated.

A failed monitoring-source connection must not be interpreted as proof that every monitored operating system, service, application, API or database is down. Preserve the last-known target status until a valid observation confirms a change. A service or API failure must not automatically change the parent operating-system status.

## 6. Laboratory environments

The current lab uses the following logical environments:

| Environment | Role |
|---|---|
| Dell G3 3500 notebook with Windows 11 Enterprise | Physical Windows host, PowerShell, OpenSSH and Windows monitoring |
| Ubuntu 24.04 on WSL 2 | Ansible control node and existing Prometheus, Grafana, Loki and database services |
| Ubuntu Server 24.04 on Hyper-V | Remote Linux VM and database/exporter environment |
| iPhone 12 | Mobile PWA installation and visual/functional validation device |

The exact host addresses, private SSH details, keys and credentials belong in local configuration or secret stores. They must not be committed to this public repository.

See [Infrastructure and network topology](docs/INFRASTRUCTURE.md) for roles, management paths, ports and security boundaries.

## 7. Network and remote management

### 7.1. Management direction

WSL 2 is the current Ansible control environment. It initiates SSH connections to managed Linux and Windows hosts.

- Linux targets use OpenSSH and SSH public-key authentication.
- Windows uses Microsoft OpenSSH Server with PowerShell as the Ansible shell.
- SSH host-key checking remains enabled.
- Private keys remain on the control node and outside Git.
- WinRM is an exception. Use it only when SSH is unavailable or a documented requirement justifies it.

The SSH session is initiated by the control node. Return traffic belongs to that session. This does not imply that every host can independently administer every other host.

Terraform's proposed Hyper-V provider also uses an SSH backend. Its Windows OpenSSH requirements and permissions must be validated separately. Ansible SSH success alone does not prove Terraform provider compatibility.

### 7.2. Network components

The lab uses Hyper-V virtual networking, WSL 2 virtual networking, routing/NAT, host firewall rules and port forwarding where required for specific management or monitoring flows.

Do not publish real addresses, private port-proxy mappings or firewall details in tracked examples. Keep the actual inventory local and use the sanitised example files as templates.

### 7.3. Cloudflare

The [published PWA](https://it-notifier.degsterin.com/) calls `GET /health/live` at `https://it-notifier-api.degsterin.com`. The public Worker reaches one loopback listener through a private Workers VPC binding and the named Cloudflare Tunnel `it-notifier`. The Worker and the Node.js monitoring Worker have separate responsibilities.

The address survives connector restarts. Windows, WSL 2, the API and `cloudflared` must remain running for the check to succeed. The route requires neither a purchased domain nor an inbound router port. Workers Free limits apply and Workers VPC pricing may change after beta.

See the [setup, verification and recovery guide](docs/CLOUDFLARE-TUNNEL.md).

## 8. Databases and migration

### 8.1. Database ownership

**PostgreSQL 18 on WSL 2 is the only application database.** The Fastify API and Worker will use it to persist incidents, events, source health, preferences, push subscriptions and notification outbox records.

| Engine | Location | IT-Notifier role | Stores application data? |
|---|---|---|---|
| PostgreSQL 18 | WSL 2 Ubuntu | Application persistence and monitoring | **Yes, exclusively** |
| MySQL 8.4 | Hyper-V Ubuntu Server | Monitoring-only target | No |
| MongoDB 8 | Docker container | Monitoring-only target | No |
| Microsoft SQL Server 2025 | Windows 11 | Monitoring-only target | No |

The backend must not connect directly to MySQL, MongoDB or SQL Server. Prometheus collects metrics through exporters/collectors. The Worker reads Prometheus and Grafana APIs and persists resulting incident state in PostgreSQL.

### 8.2. Completed PostgreSQL/MySQL relocation

The engine-preserving relocation completed on 9 December 2026:

| Engine | Original location | Final location |
|---|---|---|
| PostgreSQL 18.7 | Hyper-V Ubuntu Server | WSL 2 Ubuntu |
| MySQL 8.4.13 | WSL 2 Ubuntu | Hyper-V Ubuntu Server |

Both destination services were restored and structurally validated. The old source services were stopped and configured not to start automatically. Their packages and data directories remain available for rollback; they were not uninstalled or deleted.

The audited application databases contained no application tables, views, routines or triggers to transfer. PostgreSQL also had no application sequences. The migration validated database setup, roles/grants, encoding/locale and connectivity, but did not migrate existing IT-Notifier business records.

The dedicated PostgreSQL schema stores current monitoring state. Incident history and the notification outbox remain planned.

See [Database topology and responsibilities](docs/DATABASE-TOPOLOGY.md) and [Database migration runbook](docs/lab/database-migration-runbook.md).

## 9. PWA and client development

The active frontend is in `web/ITNotifier.Web/`.

- React 19 and TypeScript.
- HTML and CSS.
- Vite 6 and the React plugin.
- vite-plugin-pwa for manifest and Service Worker generation.
- Workbox precaching for application assets.
- Responsive layout for desktop and mobile browsers.
- Relative production assets support the GitHub Pages project path `/IT-Notifier/` and the custom domain root `/`.
- Public API configuration through `VITE_API_BASE_URL`.

The current PWA shell can be installed as a web app. The iPhone 12 Home Screen installation and app icon have been manually checked. This does not prove that backend data, Web Push or background monitoring are operational.

The PWA must not connect directly to Prometheus, Grafana, Loki or PostgreSQL. It must not contain server credentials.

See [PWA README](web/ITNotifier.Web/README.md), [visual direction](docs/design/IT-Notifier-Visual-Direction.md) and [monitoring contract](web/ITNotifier.Web/docs/MONITORING_CONTRACT.md).

## 10. Backend target

The approved backend is TypeScript on Node.js, hosted on an always-on local Linux server.

| Component | Intended responsibility |
|---|---|
| Fastify API | REST endpoints, authentication, validation, preferences and WebSocket connections |
| Monitoring Worker | Independent polling, source health, alert normalisation, deduplication and incident lifecycle |
| PostgreSQL | Incidents, events, source state, preferences, push subscriptions and transactional outbox |
| Docker Compose | Recommended deployment model for API, Worker and PostgreSQL |
| Cloudflare Worker and Tunnel | HTTPS liveness through a private VPC Service |

The liveness listener runs independently of PostgreSQL. Docker Compose, WebSocket and Web Push remain deployment or integration targets.

See [Backend design](docs/BACKEND.md), [Notifications](docs/NOTIFICATIONS.md) and [Architecture](docs/ARCHITECTURE.md).

## 11. Infrastructure as Code and automation

### 11.1. Ansible

Ansible is the active configuration-management and operational automation tool.

- Control node: Ubuntu on WSL 2.
- Inventory: local private inventory, with sanitised tracked examples.
- Remote transport: SSH preferred.
- Linux: OpenSSH.
- Windows: Microsoft OpenSSH Server with PowerShell shell.
- Reusable units: playbooks, roles, tasks, handlers, defaults and Jinja2 templates.
- Workflows: discovery, read-only audit, package/service management, monitoring configuration, validation and rollback.

The repository's `ansible.cfg` enables SSH host-key checking. Read [Ansible-first workflow](docs/ansible-first.md) before changing infrastructure.

### 11.2. Terraform

Terraform is being introduced as a separate Infrastructure as Code layer for Hyper-V.

PR [#69](https://github.com/DegsTerin/IT-Notifier/pull/69) is open and proposes the pinned `windsorcli/hyperv` provider. Its initial configuration uses read-only data sources. It defines no managed resources and does not import existing VMs or disks.

As of 6 December 2026:
- PR #69 has not been merged.
- The local WSL 2 environment reported that the Terraform CLI was not installed.
- Live provider validation against Windows 11 Enterprise remains pending.
- No `terraform apply` or `terraform destroy` has been run as part of the proposal.

The intended boundary is:
- Terraform: Hyper-V infrastructure lifecycle, after safe resource adoption/import.
- Ansible: guest operating-system configuration, packages, services, databases and monitoring.
- Docker Compose: future application process deployment.

Do not run apply or destroy until provider access, state protection, resource adoption and the complete plan have been reviewed and explicitly approved. The proposed Terraform configuration and provider documentation are available in [PR #69](https://github.com/DegsTerin/IT-Notifier/pull/69).

## 12. CI/CD and quality checks

Current GitHub Actions workflows:

| Workflow | Purpose |
|---|---|
| `.github/workflows/deploy-pwa.yml` | Install locked frontend dependencies, run tests, build the PWA and publish GitHub Pages from `main` |
| `.github/workflows/validate-backend.yml` | Build and test the backend, private bridge and Cloudflare Worker without lab access |
| `.github/workflows/pwa-mobile-visual-audit.yml` | Run a post-deployment mobile browser visual audit using Playwright and upload screenshots/report artifacts |

Current frontend commands:

- `npm test` runs the component and service suites.
- `npm run typecheck`: TypeScript validation.
- `npm run build`: type-check and Vite production build.
- `npm run dev`: local Vite development server.
- `npm run preview`: serve the production build locally.

Infrastructure validation includes Ansible inventory/connectivity checks, playbook syntax checks and read-only audit playbooks. The proposed Terraform PR adds formatting and validation CI; it does not apply infrastructure changes.

Git, GitHub branches, commits and Pull Requests are used for version control and reviewed change delivery.

## 13. Security and operational rules

1. Keep secrets, private keys, real inventories and credentials outside Git.
2. Keep SSH host-key verification enabled.
3. Prefer least privilege and read-only monitoring credentials.
4. Do not expose database, monitoring, exporter, Docker or SSH ports publicly.
5. Expose only the five allow-listed REST routes through the Cloudflare Worker.
6. Require authentication and per-operation authorisation for private data and actions. Keep the public V2 projection limited to the reviewed status fields.
7. Treat every `VITE_*` value as public.
8. Keep read-only discovery separate from state-changing automation.
9. Validate configuration before reloading or restarting a service.
10. Do not change firewall rules, routing, credentials or services unless the task requires it and the change is approved.
11. Keep source databases until destination validation and rollback readiness are proven.
12. Record actual state. A file, plan or successful build is not proof of a deployed feature.

The project follows an Ansible-first readiness gate. See [Ansible-first workflow](docs/ansible-first.md), [Infrastructure](docs/INFRASTRUCTURE.md) and [Operations](docs/OPERATIONS.md).

## 14. Local PWA development

Prerequisites: Node.js and npm. The GitHub Pages workflow currently uses Node.js 22. The [backend workspace](backend/README.md) pins Node.js 26.15.1 and npm 11.21.3.

From the repository root:

```powershell
Set-Location .\web\ITNotifier.Web
npm ci
npm run dev
```

Validate and build:

```powershell
npm test
npm run build
npm run preview
```

The same npm commands work from a Linux shell.

The production site is hosted at:

`https://it-notifier.degsterin.com/`

Set `VITE_API_BASE_URL=https://it-notifier-api.degsterin.com` and `PWA_URL=https://it-notifier.degsterin.com/` in Actions. The first value is embedded at build time. The second selects the mobile audit target. Keep credentials out of public builds.

## 15. Repository structure

```text
.
├── .devcontainer/                 # Development container configuration
├── .github/workflows/             # Backend checks, Pages deployment and visual audit
├── archive/
│   ├── IT-Notifier-Legacy/        # Earlier webhook prototype
│   └── wpf/                       # Archived WPF implementation and evidence
├── backend/                       # Fastify API, monitoring Worker, packages and migrations
├── docs/                          # Architecture, operations and project documentation
│   ├── lab/                       # Lab and database migration runbooks
│   └── assets/                    # Documentation images
├── inventory/                     # Ansible inventory examples and local private inventory
├── playbooks/                     # Ansible automation and audit playbooks
├── ops/cloudflare/                # Edge Worker, private bridge and systemd units
├── roles/                         # Reusable Ansible roles and templates
└── web/ITNotifier.Web/             # Active React + TypeScript PWA
```

The [backend workspace](backend/README.md) includes the Phase 2 baseline and local MVP-02 extensions. The published launcher still uses the Phase 2 build.

## 16. Documentation index

| Document | Purpose |
|---|---|
| [Technology stack](docs/TECHNOLOGY-STACK.md) | Complete technology/tool inventory with status and version notes |
| [Infrastructure](docs/INFRASTRUCTURE.md) | Physical/virtual lab, network boundaries, SSH paths and management responsibilities |
| [Host and virtualised environment memory management](docs/RESOURCE-MEMORY-MANAGEMENT.md) | Generic memory sizing and validation guidance for Windows, WSL 2, Docker Desktop and Hyper-V |
| [Complete infrastructure diagram](docs/INFRASTRUCTURE-DIAGRAM.md) | End-to-end view of Windows 11, WSL 2, Hyper-V, Docker, databases, exporters and future application components |
| [Monitoring platform](docs/MONITORING-PLATFORM.md) | Prometheus, Grafana, Loki, exporters, metrics and alert semantics |
| [Operations](docs/OPERATIONS.md) | Safe change workflow, validation, database migration controls and recovery |
| [Architecture](docs/ARCHITECTURE.md) | System boundaries, data flows, security and target deployment |
| [Backend design](docs/BACKEND.md) | Node.js/TypeScript API, Worker, persistence and processing rules |
| [Cloudflare Tunnel](docs/CLOUDFLARE-TUNNEL.md) | Private routing, Worker deployment, checks and recovery |
| [Architecture decisions](docs/DECISIONS.md) | Approved decisions and superseded proposals |
| [Feature inventory](docs/FEATURES.md) | Functional baseline and migration requirements |
| [Notifications](docs/NOTIFICATIONS.md) | Notification events, platform limits and reliability |
| [Roadmap](docs/ROADMAP.md) | Ordered implementation phases |
| [Ansible-first workflow](docs/ansible-first.md) | Required infrastructure readiness and automation sequence |
| [Database topology and responsibilities](docs/DATABASE-TOPOLOGY.md) | Sole application database, monitoring-only engines, data flows and security boundaries |
| [Database migration runbook](docs/lab/database-migration-runbook.md) | Completed PostgreSQL/MySQL relocation, validation evidence and rollback retention |
| [Database test environments](docs/lab/database-test-environments.md) | Earlier test-lab proposal and monitoring context |
| [PWA README](web/ITNotifier.Web/README.md) | Frontend development and deployment |
| [Monitoring contract](web/ITNotifier.Web/docs/MONITORING_CONTRACT.md) | PWA environment/service snapshot contract |
| [Visual direction](docs/design/IT-Notifier-Visual-Direction.md) | UI design guidance |

## 17. Current status and next milestones

| Area | State | Notes |
|---|---|---|
| PWA hosting | Implemented | GitHub Pages deployment workflow exists |
| PWA shell | Implemented | React/TypeScript UI and installable PWA shell |
| Mobile installation | Manually validated | iPhone 12 Home Screen installation and icon checked |
| Monitoring lab | Existing | Prometheus, Grafana, Loki and exporters |
| Ansible automation | Existing | Playbooks, roles and read-only audits |
| Monitoring API integration | Validated locally | Public four-environment snapshot with synthetic data |
| Node.js API | Running | Fastify health, authentication and monitoring |
| Monitoring Worker | Running | Polls independently of clients |
| PostgreSQL app persistence | Running | Three monitoring tables in the dedicated schema |
| Cloudflare Tunnel | Configured | Persistent connector and workers.dev origin |
| API authentication | Validated in the lab | GitHub Device Flow with an account allow-list |
| WebSocket | Planned | Must be tested end to end |
| Web Push and sound notification workflow | Partial | Local simulation implemented. Remote delivery needs a private service and device validation |
| PostgreSQL/MySQL relocation | Restore and structural validation complete | Original services stopped. Packages and data retained |
| Terraform Hyper-V | Proposed | PR #69 open; read-only initial design and live validation pending |

### Next engineering milestones

1. Complete safe Terraform CLI/provider validation and review PR #69 separately.
2. Finish the read-only database baseline and resolve the MySQL administrative audit access without resetting credentials.
3. Prepare and verify database backups before any migration.
4. Verify the installed release against the reviewed API, Worker and schema manifests.
5. Verify continuous host availability and verify the five-route allow-list.
6. Review public status exposure and design authenticated real-time updates.
7. Implement and test supported notification delivery.
8. Complete backup/restore, outage, restart and end-to-end acceptance tests.

A milestone is complete only when implementation, validation evidence, operational documentation and security review agree.

## References

- [Ansible documentation](https://docs.ansible.com/)
- [Terraform documentation](https://developer.hashicorp.com/terraform/docs)
- [Hyper-V documentation](https://learn.microsoft.com/windows-server/virtualization/hyper-v/)
- [WSL documentation](https://learn.microsoft.com/windows/wsl/)
- [Prometheus documentation](https://prometheus.io/docs/)
- [PromQL basics](https://prometheus.io/docs/prometheus/latest/querying/basics/)
- [Grafana documentation](https://grafana.com/docs/)
- [Loki documentation](https://grafana.com/docs/loki/latest/)
- [Node Exporter](https://github.com/prometheus/node_exporter)
- [Windows Exporter](https://github.com/prometheus-community/windows_exporter)
- [PostgreSQL documentation](https://www.postgresql.org/docs/)
- [MySQL documentation](https://dev.mysql.com/doc/)
- [SQL Server documentation](https://learn.microsoft.com/sql/)
- [React documentation](https://react.dev/)
- [Vite documentation](https://vite.dev/)
- [Vite PWA plugin](https://vite-pwa-org.netlify.app/)
- [Node.js release schedule](https://nodejs.org/en/about/previous-releases)
- [Fastify documentation](https://fastify.dev/)
- [Cloudflare Tunnel documentation](https://developers.cloudflare.com/tunnel/)
- [GitHub Actions documentation](https://docs.github.com/actions)
- [GitHub Pages documentation](https://docs.github.com/pages)

No open-source licence has been selected. Do not assume redistribution rights until a licence is added.
