# IT-Notifier

**IT-Notifier is a PWA-first infrastructure monitoring and alert-notification project.** It combines an existing Prometheus, Grafana and Loki monitoring lab with an installable React PWA and a planned TypeScript/Node.js backend.

The project also serves as a practical infrastructure automation and full-stack engineering lab. It documents Linux and Windows administration, Hyper-V and WSL 2 networking, Ansible automation, database operations, monitoring, GitHub workflows and the proposed Terraform layer.

> [!IMPORTANT]
> **The published PWA is not yet the complete monitoring product.** The React PWA shell and monitoring catalogue are published. The live Node.js API, independent Worker, PostgreSQL application persistence, authentication, WebSocket updates and Web Push delivery are target components and are not yet implemented. Existing Prometheus, Grafana, Loki and Ansible infrastructure is separate and already present in the lab.

**Repository:** https://github.com/DegsTerin/IT-Notifier  
**Published PWA:** https://degsterin.github.io/IT-Notifier/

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

1. **Monitoring platform:** collect infrastructure metrics, evaluate alert rules, visualise operational state and retain monitoring history.
2. **IT-Notifier application:** provide one responsive PWA for Windows, iOS, Android and desktop browsers. The PWA will consume a central API and present service status, active incidents and history.
3. **Infrastructure engineering lab:** automate Linux and Windows configuration, manage Hyper-V infrastructure, validate network connectivity and plan safe database migrations.

The PWA is the intended product interface. The monitoring platform remains responsible for metric collection and alert evaluation. The future backend will coordinate source polling, incident lifecycle, persistence and notification delivery.

## 2. Product scope

### Included

- Infrastructure monitoring for the existing Windows and Linux lab.
- Prometheus metrics and alert-state collection.
- Grafana dashboards and alert integration.
- Loki for the existing Grafana alert-state history.
- Linux and Windows exporters already represented by the monitoring configuration.
- Responsive, installable PWA for desktop and mobile.
- Active alert presentation and incident-history experience in the target product.
- Sound and browser/device notification capabilities, subject to implementation and platform support.
- An independent backend Worker so monitoring does not depend on an open browser.
- Ansible-based configuration and operational automation.
- A documented database migration between WSL 2 and Hyper-V Linux environments.

### Out of scope for the approved target

- Replacing Prometheus, Grafana or Loki.
- Expanding the monitoring catalogue without a separate review.
- A new WPF client or a new Tauri desktop shell.
- Making the PWA responsible for continuous monitoring.
- Publishing database, monitoring, exporter, Docker or SSH endpoints directly to the public Internet.
- Purchasing a domain or requiring a paid Cloudflare plan for the initial Quick Tunnel workflow.

The former WPF implementation is retained under `archive/wpf/` as historical reference only.

## 3. Architecture

### 3.1. Target architecture

```mermaid
flowchart TB
  subgraph Clients[User devices]
    DESKTOP[Windows and desktop browsers]
    IOS[iPhone Home Screen PWA]
    ANDROID[Android browser or installed PWA]
  end

  PAGES[GitHub Pages<br/>React + TypeScript + Vite]
  EDGE[Cloudflare edge<br/>HTTPS]
  TUNNEL[Cloudflare Quick Tunnel<br/>cloudflared]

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
  PAGES -->|HTTPS REST and WebSocket| EDGE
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
| React PWA | User interface, service catalogue and monitoring contract. | Shell published; live backend integration pending |
| Prometheus | Scrape metrics and evaluate existing alert rules. | Existing lab |
| Grafana | Dashboards, alerting and monitoring API. | Existing lab |
| Loki | Existing Grafana alert-state history. | Existing lab |
| Ansible | Configure Linux and Windows hosts, services, exporters and monitoring. | Existing automation |
| Fastify API | Authenticated REST API and real-time client connections. | Approved; not implemented |
| Node.js Worker | Poll sources and process incident transitions independently of clients. | Approved; not implemented |
| PostgreSQL application store | Persist incidents, transitions, preferences and notification work. | Planned for application; database migration is separate |
| Cloudflare Quick Tunnel | Publish only the protected local API during initial development. | Selected; setup pending |
| Terraform Hyper-V provider | Discover and later manage approved Hyper-V resources. | Read-only pilot live-validated on 6 December 2026; PR #71 remains open |

### 3.3. Monitoring and application flow

1. Prometheus collects metrics from configured exporters.
2. Prometheus evaluates its existing rules. Grafana provides dashboards and its alert API.
3. Loki retains the existing Grafana alert-state history.
4. The future Worker polls Prometheus and Grafana independently.
5. The Worker normalises source alerts, tracks source health, deduplicates incidents and detects transitions.
6. The Worker persists incident state and notification work in PostgreSQL.
7. The API serves authenticated snapshots and history to the PWA.
8. The PWA renders the same central state on supported devices.
9. The notification dispatcher attempts supported notification channels. The database remains the authoritative incident history.

The Worker must continue operating when all PWA clients are closed.

## 4. Technology inventory

The detailed inventory, version notes and implementation states are maintained in [Technology stack](docs/TECHNOLOGY-STACK.md).

| Area | Technologies and methods | Current classification |
|---|---|---|
| Frontend | HTML5, CSS3, JavaScript, TypeScript, React 19, Vite 6, vite-plugin-pwa | PWA shell implemented |
| PWA | Web App Manifest, Service Worker, Workbox precaching, responsive layout | Shell implemented; notification delivery pending |
| Backend | Node.js, TypeScript, Fastify, REST API, Worker, WebSocket | Approved target; not implemented |
| Data | PostgreSQL 18, MySQL 8.4, Microsoft SQL Server | Lab engines; migration and application integration have separate states |
| Monitoring | Prometheus, PromQL, Grafana, Loki | Existing lab |
| Exporters | Node Exporter, Windows Exporter, PostgreSQL Exporter, MySQL Exporter | Existing/configured in lab |
| Automation | Ansible, Inventory, Playbooks, Roles, Jinja2 templates, handlers | Existing automation |
| Infrastructure as Code | Terraform with platform-specific providers | Cross-platform target; read-only Hyper-V pilot first |
| Virtualisation | Hyper-V, WSL 2, Ubuntu Server and Ubuntu | Existing lab |
| Networking | SSH, OpenSSH, virtual switches, NAT, firewall rules, port forwarding and routing | Lab configuration; details kept out of public inventory |
| Connectivity | Cloudflare Quick Tunnel / Cloudflare Tunnel | Quick Tunnel selected; not yet configured |
| Source control | Git, GitHub, branches, commits, Pull Requests and reviews | In use |
| CI/CD | GitHub Actions, GitHub Pages deployment and mobile visual audit | Workflows present |
| Validation | TypeScript type-check, Vite build, Playwright browser audit, Ansible syntax and read-only audits | Used where configured |

A tool appearing in this table does not automatically mean that every planned feature using it is implemented. See the status column and the detailed technology inventory.

## 5. Monitoring platform

### 5.1. Core services

- **Prometheus:** metric collection, time-series storage and alert-rule evaluation.
- **PromQL:** query language for Prometheus metrics.
- **Grafana:** dashboards, alerting and API access to current alert state.
- **Loki:** log and alert-state history in the existing Grafana integration.
- **Node Exporter:** Linux host metrics.
- **Windows Exporter:** Windows host metrics, including the SQL Server collector where configured.
- **PostgreSQL Exporter:** PostgreSQL metrics.
- **MySQL Exporter:** MySQL metrics.

### 5.2. Current monitoring catalogue

The PWA catalogue currently describes these environments and services:

| Environment | Monitored services |
|---|---|
| Hyper-V Ubuntu Server | Node Exporter, PostgreSQL Exporter, PostgreSQL |
| WSL 2 Ubuntu | Node Exporter, MySQL Exporter, MySQL, Prometheus API, Grafana API |
| Windows notebook | Windows Exporter, Microsoft SQL Server |

This is the current catalogue, not permission to add new integrations. The exact identifiers and status contract are documented in [Monitoring snapshot contract](web/ITNotifier.Web/docs/MONITORING_CONTRACT.md).

### 5.3. Status semantics

The application contract uses:

- `UP`: the service is healthy.
- `DEGRADED`: the service is available but has a degraded condition.
- `DOWN`: a monitored service is confirmed unavailable.
- `UNKNOWN`: data is missing, stale or cannot be evaluated.

A failed monitoring-source connection must not be interpreted as proof that every monitored service is down. Preserve last-known incidents until a valid recovery is observed.

## 6. Laboratory environments

The current lab uses the following logical environments:

| Environment | Role |
|---|---|
| Dell G3 3500 notebook with Windows 11 Enterprise | Physical Windows host, PowerShell, OpenSSH and Windows monitoring |
| Ubuntu 24.04 on WSL 2 | Ansible control node and existing Prometheus, Grafana, Loki and database services |
| Ubuntu Server 24.04 on Hyper-V | Remote Linux VM and database/exporter environment |
| Docker Desktop Linux container | Planned disposable Ubuntu test target with SSH access, provisioned by Terraform and configured by Ansible; not the Docker Desktop internal VM |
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

The initial external route is Cloudflare Quick Tunnel:

- no domain is required;
- no inbound router port forwarding is required;
- the hostname is temporary;
- the tunnel exists while the `cloudflared` process runs;
- only the protected IT-Notifier API may be routed through it.

A named Tunnel and stable custom hostname are future options only if a domain becomes available. Tunnel connectivity does not replace API authentication.

See [Cloudflare Tunnel setup](docs/CLOUDFLARE-TUNNEL.md).

## 8. Databases and migration

### 8.1. Database responsibilities

| Engine | Current project role |
|---|---|
| PostgreSQL 18 | Existing database on Hyper-V; target location is WSL 2. Also the approved future persistence engine for the IT-Notifier backend. |
| MySQL 8.4 | Existing database on WSL 2; target location is Hyper-V. |
| Microsoft SQL Server | Windows monitoring target only. It is not part of the PostgreSQL/MySQL migration. |

The database-engine migration does not convert PostgreSQL data into MySQL or vice versa. Each engine is moved as the same database product.

### 8.2. Approved migration direction

| Engine | Current source | Planned destination |
|---|---|---|
| PostgreSQL | Hyper-V Ubuntu Server | WSL 2 Ubuntu |
| MySQL | WSL 2 Ubuntu | Hyper-V Ubuntu Server |

The current stage is baseline audit and migration preparation. Backups, restore, cutover and source retirement require separate reviewed steps. Keep source instances unchanged until the destination is validated and cutover is explicitly approved.

See [Database migration runbook](docs/lab/database-migration-runbook.md) and [Database test environments](docs/lab/database-test-environments.md). The migration runbook records the operator-confirmed current layout and takes precedence over older proposed test layouts.

## 9. PWA and client development

The active frontend is in `web/ITNotifier.Web/`.

- React 19 and TypeScript.
- HTML and CSS.
- Vite 6 and the React plugin.
- vite-plugin-pwa for manifest and Service Worker generation.
- Workbox precaching for application assets.
- Responsive layout for desktop and mobile browsers.
- GitHub Pages base path: `/IT-Notifier/`.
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
| Cloudflare Tunnel | External HTTPS route to the API only |

The backend is not implemented yet. Docker Compose is a recommended deployment model, not a currently deployed stack. WebSocket and Web Push are planned and require end-to-end validation.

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

Terraform is the project's cross-platform Infrastructure as Code control plane. It is intended to manage supported infrastructure resources across the Windows/Hyper-V host, Linux virtualisation layer, supported cloud services and selected GitHub resources. Each platform must use a suitable provider. A provider is adopted only after its compatibility, permissions, state behaviour and operational risks have been validated.

The initial implementation is a read-only Hyper-V discovery pilot in infra/terraform/hyperv-lab/. It uses the pinned windsorcli/hyperv provider and reads host metadata and the existing Ubuntu VM state. It does not create, update, import or destroy resources.

**Target coverage and boundaries:**

| Environment / platform | Terraform responsibility | Boundary |
|---|---|---|
| Windows 11 Enterprise / Hyper-V | Hyper-V host resources, virtual machines, virtual disks and virtual switches through a validated provider. | Windows guest configuration, OpenSSH, firewall and services remain Ansible/PowerShell tasks. |
| WSL 2 Ubuntu | Manage only external Windows/virtualisation resources if a suitable provider exposes them. | Direct WSL distribution lifecycle and Linux service configuration are not currently adopted by Terraform. Use supported Windows/WSL commands and Ansible. |
| Ubuntu Server on Hyper-V | Manage the VM and its virtual hardware through Hyper-V. | Configure Ubuntu, packages, users, PostgreSQL, MySQL, exporters and monitoring with Ansible and native tools. |
| Cloudflare | Future management of supported account resources, named tunnels, DNS and access policies through the Cloudflare provider. | The current temporary Quick Tunnel is process-based and is not a Terraform-managed named tunnel. No domain purchase is assumed. |
| GitHub | Optional management of repository settings, environments, variables and supported Actions resources through the GitHub provider. | Application source changes and workflow execution remain Git/GitHub Actions responsibilities. |
| Docker / application containers | Evaluate only if infrastructure-level container resources need Terraform ownership. | Docker Compose remains the approved application deployment interface. Do not manage the same containers with both tools. |
| PostgreSQL / MySQL | Consider provider-managed logical resources only when a repeatable lifecycle need is demonstrated. | Database migration, backup, restore, schema evolution and data validation remain database-native workflows, Ansible and versioned migrations. SQL Server remains monitoring-only. |

The target is broad infrastructure coverage, not forcing Terraform to configure every operating system or service. Terraform owns only resources that a provider can manage reliably. Ansible owns configuration inside managed hosts. Native tools own specialised operations such as database migration.

**Current status as of 6 December 2026:**
- Terraform CLI 1.17.3 is installed in WSL 2.
- `terraform fmt -check -recursive infra/terraform`, provider initialisation with `-backend=false` and `terraform validate` passed.
- The pinned `windsorcli/hyperv` 0.6.0 provider completed a live read-only plan over SSH to the Windows 11 Hyper-V host.
- The plan discovered Hyper-V host metadata, 8 logical processors, approximately 16.96 GB of memory, and the running `lab-ubuntu-srv01` VM with IP addresses reported by Hyper-V integration services. Actual host and network details remain in the private inventory.
- The pilot contains data sources only. No managed resources, import, apply or destroy have been run.
- PR #71 is open and not merged. Additional providers, including Docker, remain candidates until separately configured and validated.

See [Terraform infrastructure management](docs/TERRAFORM.md) for the provider strategy, environment matrix, staged adoption and safety rules.

## 12. CI/CD and quality checks

Current GitHub Actions workflows:

| Workflow | Purpose |
|---|---|
| `.github/workflows/deploy-pwa.yml` | Install frontend dependencies, run the PWA build and publish GitHub Pages from `main` |
| `.github/workflows/pwa-mobile-visual-audit.yml` | Run a post-deployment mobile browser visual audit using Playwright and upload screenshots/report artifacts |

Current frontend commands:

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
5. Expose only the intended API through Cloudflare Tunnel.
6. Require application authentication and authorisation before public API exposure.
7. Treat every `VITE_*` value as public.
8. Keep read-only discovery separate from state-changing automation.
9. Validate configuration before reloading or restarting a service.
10. Do not change firewall rules, routing, credentials or services unless the task requires it and the change is approved.
11. Keep source databases until destination validation and rollback readiness are proven.
12. Record actual state. A file, plan or successful build is not proof of a deployed feature.

The project follows an Ansible-first readiness gate. See [Ansible-first workflow](docs/ansible-first.md), [Infrastructure](docs/INFRASTRUCTURE.md) and [Operations](docs/OPERATIONS.md).

## 14. Local PWA development

Prerequisites: Node.js and npm. The GitHub Pages workflow currently uses Node.js 22. Revalidate the backend Node.js LTS version when backend implementation starts.

From the repository root:

```powershell
Set-Location .\web\ITNotifier.Web
npm install
npm run dev
```

Validate and build:

```powershell
npm run typecheck
npm run build
npm run preview
```

The same npm commands work from a Linux shell.

The production site is hosted at:

`https://degsterin.github.io/IT-Notifier/`

Set `VITE_API_BASE_URL` as a GitHub Actions repository variable only when the backend API is ready. It must contain a public API URL, never a credential or token.

## 15. Repository structure

```text
.
├── .devcontainer/                 # Development container configuration
├── .github/workflows/             # Pages deployment and visual audit
├── archive/
│   ├── IT-Notifier-Legacy/        # Earlier webhook prototype
│   └── wpf/                       # Archived WPF implementation and evidence
├── docs/                          # Architecture, operations and project documentation
│   ├── lab/                       # Lab and database migration runbooks
│   └── assets/                    # Documentation images
├── inventory/                     # Ansible inventory examples and local private inventory
├── playbooks/                     # Ansible automation and audit playbooks
├── roles/                         # Reusable Ansible roles and templates
└── web/ITNotifier.Web/             # Active React + TypeScript PWA
```

The backend and deployment directories remain planned. Do not create placeholder folders or describe them as implemented until their code exists.

## 16. Documentation index

| Document | Purpose |
|---|---|
| [Technology stack](docs/TECHNOLOGY-STACK.md) | Complete technology/tool inventory with status and version notes |
| [Infrastructure](docs/INFRASTRUCTURE.md) | Physical/virtual lab, network boundaries, SSH paths and management responsibilities |
| [Monitoring platform](docs/MONITORING-PLATFORM.md) | Prometheus, Grafana, Loki, exporters, metrics and alert semantics |
| [Operations](docs/OPERATIONS.md) | Safe change workflow, validation, database migration controls and recovery |
| [Architecture](docs/ARCHITECTURE.md) | System boundaries, data flows, security and target deployment |
| [Backend design](docs/BACKEND.md) | Node.js/TypeScript API, Worker, persistence and processing rules |
| [Cloudflare Tunnel](docs/CLOUDFLARE-TUNNEL.md) | Quick Tunnel setup and future named-tunnel option |
| [Architecture decisions](docs/DECISIONS.md) | Approved decisions and superseded proposals |
| [Feature inventory](docs/FEATURES.md) | Functional baseline and migration requirements |
| [Notifications](docs/NOTIFICATIONS.md) | Notification events, platform limits and reliability |
| [Roadmap](docs/ROADMAP.md) | Ordered implementation phases |
| [Ansible-first workflow](docs/ansible-first.md) | Required infrastructure readiness and automation sequence |
| [Database migration runbook](docs/lab/database-migration-runbook.md) | Current PostgreSQL/MySQL placement and migration procedure |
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
| Monitoring API integration | Pending | Contract exists; live backend consumption is not complete |
| Node.js API | Planned | Fastify and TypeScript |
| Monitoring Worker | Planned | Must run independently of clients |
| PostgreSQL app persistence | Planned | Requires schema, migrations and application integration |
| Quick Tunnel | Selected, pending setup | Temporary hostname; no domain required |
| API authentication | Pending | Required before public exposure |
| WebSocket | Planned | Must be tested end to end |
| Web Push and sound notification workflow | Pending | Platform-specific support and delivery need validation |
| PostgreSQL/MySQL relocation | Audit/preparation | No cutover; preserve source instances |
| Terraform Hyper-V | Read-only pilot validated | PR #71 open; no managed resources or apply |

### Next engineering milestones

1. Complete the documentation review and technical validation of PR #71. Keep the PR open until the changes are reviewed and explicitly approved for merge.
2. Design and document a reproducible lab network for Windows, WSL 2, Hyper-V and Docker Desktop. Define management, services and isolated test traffic before changing network settings.
3. Evaluate and pin a suitable Terraform Docker provider. Provision a disposable Ubuntu Linux container in Docker Desktop, then use Ansible over SSH to configure and validate it. Do not attempt to SSH into Docker Desktop's internal managed VM.
4. Resume the PostgreSQL and MySQL migration. Preserve both source databases until backup, restore, validation and cutover are separately approved.
5. Implement the Node.js API and Worker with PostgreSQL migrations and tests.
6. Configure Quick Tunnel to a protected test API only.
7. Connect the PWA to authenticated API snapshots and real-time updates.
8. Implement and test supported notification delivery, then complete backup/restore, outage, restart and end-to-end acceptance tests.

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
- [Cloudflare Tunnel documentation](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)
- [GitHub Actions documentation](https://docs.github.com/actions)
- [GitHub Pages documentation](https://docs.github.com/pages)

No open-source licence has been selected. Do not assume redistribution rights until a licence is added.
