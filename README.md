# IT-Notifier

**IT-Notifier is a PWA-first infrastructure alert and notification application.** The Progressive Web App is the only planned user interface. It is hosted on GitHub Pages and consumes a TypeScript/Node.js backend running on an always-on local Linux server.

The backend owns monitoring, alert processing and persistent incident history. The PWA presents that information on Windows, iOS, Android and desktop browsers. The monitoring platform remains the existing Prometheus, Grafana and Loki environment.

> **Project status:** the PWA shell is published. Its monitoring catalogue and API contract exist, but the live backend, database integration, authentication, real-time channel and push delivery are not implemented yet. The new architecture is approved as the project direction, not as a claim that the target system is already operational.

**Canonical repository:** https://github.com/DegsTerin/IT-Notifier  
**Published PWA:** https://degsterin.github.io/IT-Notifier/

## Dashboard preview

![IT-Notifier dashboard](docs/assets/IT-Notifier.png)


---

## 1. Product direction

The project is moving from a Windows-only WPF notifier to a single PWA-based application.

- The PWA is the primary and only planned client.
- The backend runs independently on a local Linux server.
- Monitoring continues when every browser and installed PWA is closed.
- All devices use the same API and central PostgreSQL database.
- The existing Prometheus/Grafana monitoring environment remains in place.
- The WPF application is archived for historical reference. It is no longer an active client or a target for new development.
- Tauri and a separate native desktop application are not part of the approved target architecture.

The main purpose of the migration is to learn and build a complete TypeScript full-stack application. It is not a project to expand the monitoring platform.

## 2. Functional scope

The new backend and PWA must reproduce the monitoring and notification behaviour already present in the maintained WPF MVP. They must not silently add new monitoring products or integrations.

The current baseline includes:

- Prometheus and Grafana as independent monitoring sources.
- Overall status and separate monitoring-source health.
- Environment and service availability grouped by the existing monitored environments.
- Active alerts, severity, source context and incident history.
- Initial source baselines, cross-source deduplication, severity escalation and recovery.
- Preservation of last-known alert state when a source becomes unavailable.
- A 90-day default incident-history retention policy.
- User-configurable notification and appearance preferences where supported by the PWA.
- Links to the existing Grafana dashboards.

The exact behaviour and evidence are recorded in [the feature inventory](docs/FEATURES.md). Do not expand the monitoring scope without a separately approved decision.

## 3. Target architecture

```mermaid
flowchart TB
  subgraph Clients[User devices]
    WIN[Windows browser / installed PWA]
    IOS[iPhone Home Screen PWA]
    AND[Android installed PWA]
  end

  PAGES[GitHub Pages - React + TypeScript PWA]
  CF[Cloudflare edge - HTTPS]
  TUNNEL[Cloudflare Tunnel - outbound connector]
  subgraph Linux[Always-on local Linux server]
    API[Node.js + TypeScript API]
    WORKER[Node.js monitoring Worker]
    DB[(PostgreSQL)]
    API --> DB
    WORKER --> DB
  end

  subgraph Monitoring[Existing monitoring platform]
    PROM[Prometheus]
    GRAF[Grafana]
    LOKI[Loki - Grafana state history]
  end

  WIN --> PAGES
  IOS --> PAGES
  AND --> PAGES
  PAGES -->|HTTPS REST / WebSocket| CF
  CF --> TUNNEL
  TUNNEL --> API
  WORKER -->|Existing read-only APIs| PROM
  WORKER -->|Existing read-only APIs| GRAF
  GRAF --> LOKI
```

### Responsibilities

| Component | Responsibility |
|---|---|
| GitHub Pages | Build and host the public PWA files. It does not host the backend or secrets. |
| PWA | Dashboard, service catalogue, active alerts, incident history, settings and supported notifications. |
| Cloudflare Tunnel | Securely route the public API hostname to the local Linux API without opening inbound router ports. |
| Node.js API | Authenticated REST endpoints, validation, configuration, history queries and real-time connections. |
| Node.js Worker | Poll Prometheus and Grafana, process alert lifecycles and create persistent events. It runs when no client is connected. |
| PostgreSQL | Authoritative store for incidents, transitions, source health, preferences and notification delivery records. |
| Prometheus / Grafana | Existing monitoring sources. They remain the source of metrics and alert information. |
| Loki | Existing Grafana alert-state history. It is not replaced by the IT-Notifier database. |

See [Architecture](docs/ARCHITECTURE.md) and [Backend design](docs/BACKEND.md) for the full boundaries, data flow and reliability rules.

## 4. Technology baseline

| Area | Approved direction |
|---|---|
| Frontend | React, TypeScript, HTML and CSS |
| Frontend build | Vite and vite-plugin-pwa |
| Frontend hosting | GitHub Pages |
| Backend runtime | Node.js 26 Active LTS, revalidated when implementation starts |
| Backend language | TypeScript |
| HTTP API | Fastify |
| Background processing | Separate Node.js Worker process |
| Database | PostgreSQL |
| Database access | PostgreSQL driver and versioned SQL migrations |
| Real-time updates | WebSocket |
| Validation | Zod or an equivalent runtime schema validator |
| Automated tests | Vitest and integration tests against PostgreSQL |
| Infrastructure as Code | Terraform for supported infrastructure resources |
| Guest configuration | Ansible for Linux and Windows configuration |
| Local deployment | Docker Compose on Linux |
| Public API route | Cloudflare Tunnel |
| Optional scripting | Python only when a demonstrated task benefits from it |

Node.js 26 is the Active LTS line on the reference date of this document. Production work must use a supported LTS release, not an Alpha or Current release. Check the [official Node.js release schedule](https://nodejs.org/en/about/previous-releases) before pinning the runtime.

The frontend and backend use TypeScript. Python is not a required backend dependency and will not be added without a concrete need.

## 5. Hosting and network model

### Frontend

The PWA remains hosted at:

`https://degsterin.github.io/IT-Notifier/`

GitHub Actions builds the static PWA and publishes its `dist/` directory to GitHub Pages.

### Backend

The backend runs on an always-on Linux server in the local environment. The API and Worker are separate processes. PostgreSQL is reachable only by the backend services on the private Docker network or loopback interface.

### Public API access

**Initial route: Quick Tunnel.** It does not require a Cloudflare account or a domain. It generates a temporary URL such as `https://random-words.trycloudflare.com` and forwards requests to the local API at `http://127.0.0.1:3000`.

The Linux host initiates the connection to Cloudflare. No inbound router port forwarding is required. The Quick Tunnel exists only while its `cloudflared` process runs. Its hostname changes when a new tunnel is started. The GitHub Pages API URL must therefore be updated and the PWA rebuilt after a hostname change.

A named Tunnel can provide a stable hostname later. Cloudflare Tunnel is available on the Free plan, but a named tunnel requires a domain configured in Cloudflare. Cloudflare currently advertises first-year discounts on selected domain extensions, but none of the cited prices is free and renewal is charged at the regular rate. The project does not own a domain and will not purchase one. See [Cloudflare Tunnel setup](docs/CLOUDFLARE-TUNNEL.md) for both paths and the current price examples.

## 6. Security requirements

- Never expose PostgreSQL, Prometheus, Grafana or Loki directly to the public Internet.
- Publish only the intended IT-Notifier API hostname.
- Keep the API protected by application-level authentication and authorisation before public use.
- Use HTTPS from clients to the public API hostname.
- Restrict CORS to the exact GitHub Pages origin: `https://degsterin.github.io`.
- Do not store credentials, API tokens, private keys or tunnel tokens in the PWA bundle, Git history, logs or tracked configuration.
- Treat `VITE_*` variables as public build-time configuration. They must never contain secrets.
- Keep the API and PostgreSQL bound to loopback/private container networking.
- Use read-only Prometheus and Grafana credentials where supported.
- Apply input validation, rate limiting, safe error responses and security headers.
- Keep database backups and test restoration before production cutover.

Cloudflare Tunnel provides connectivity, not application identity or authorisation. The backend must enforce its own access rules. Cloudflare Access may be evaluated as an additional layer, but it does not replace API authentication.

See [Security and deployment](docs/ARCHITECTURE.md#security-boundaries).

## 7. Repository layout

### Current active structure

```text
.
├── .devcontainer/                 # Development container
├── .github/workflows/
│   ├── deploy-pwa.yml             # Build and publish the PWA
│   └── pwa-mobile-visual-audit.yml
├── archive/
│   ├── IT-Notifier-Legacy/        # Earlier webhook prototype
│   └── wpf/                       # Archived WPF application and evidence
├── docs/
│   ├── ARCHITECTURE.md
│   ├── BACKEND.md
│   ├── CLOUDFLARE-TUNNEL.md
│   ├── DECISIONS.md
│   ├── FEATURES.md
│   ├── NOTIFICATIONS.md
│   └── ROADMAP.md
├── infra/terraform/               # Terraform infrastructure configurations
├── inventory/                     # Public Ansible inventory examples
├── playbooks/                     # Existing Ansible playbooks
├── roles/                         # Existing Ansible roles
└── web/ITNotifier.Web/            # Active React + TypeScript PWA
```

### Planned backend structure

The backend directories will be created when implementation starts. Do not create empty placeholder projects or claim that they are already implemented.

```text
backend/
├── package.json                   # npm workspace root
├── tsconfig.base.json
├── apps/
│   ├── api/                       # Fastify HTTP and WebSocket API
│   └── worker/                    # Independent monitoring process
├── packages/
│   ├── contracts/                 # Shared API/event types and schemas
│   ├── domain/                    # Alert and incident rules
│   ├── application/               # Use cases and orchestration
│   └── infrastructure/            # PostgreSQL and source adapters
└── tests/
    ├── integration/
    └── fixtures/

deploy/
├── compose.yml                    # API, Worker and PostgreSQL
└── env/
    └── .env.example
```

The Ansible project remains at the repository root. Do not move its inventory, roles or playbooks as part of the backend migration.

## 8. WPF archive policy

The former WPF implementation, shared C# core, tests, build workflow and Windows validation records are preserved under `archive/wpf/`.

- The archived code is retained for historical reference and behaviour comparison.
- It is not built or deployed by the active workflows.
- New features must not be implemented in WPF.
- Do not use the WPF source as the target architecture.
- Reuse documented functional behaviour and test cases where useful.
- Do not delete the archive unless a separate decision explicitly authorises it.

Older draft PRs and branches that propose ASP.NET Core/.NET, SignalR, Tauri or a WSL2 .NET deployment are superseded by the approved Node.js/PWA direction. Do not merge them as-is. Review reusable domain behaviour and requirements before reimplementing them in TypeScript.

## 9. Current implementation status

| Area | Status |
|---|---|
| Existing monitoring lab | Ansible, Prometheus, Grafana and Loki are already present in the repository and operational according to the existing validation records. |
| PWA | Published on GitHub Pages. Responsive UI and PWA shell are present. |
| PWA monitoring data contract | Documented; live API consumption is not complete. |
| Node.js backend | Approved architecture; not yet implemented. |
| PostgreSQL integration | Planned; not implemented for IT-Notifier. |
| Quick Tunnel | Selected for initial development; not configured yet. It needs no account or domain. |
| API authentication | Not implemented. Must exist before public exposure. |
| WebSocket updates | Planned. |
| Push notifications | Planned; requires platform-specific testing. |
| WPF | Archived. Not part of the active product. |

A successful PWA build validates the frontend build only. It does not validate backend connectivity, monitoring data, authentication or push delivery.

## 10. Development

### Run the PWA locally

Prerequisites: Node.js and npm. The repository currently uses Node.js 22 in the Pages workflow. The backend runtime will be pinned separately to a supported Node.js LTS release.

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

The equivalent commands work in a Linux shell with forward-slash paths.

### Backend development

Backend commands will be documented when the Node.js workspace, API, Worker and PostgreSQL migrations are added. Follow [Backend design](docs/BACKEND.md) for the intended structure. Do not follow the superseded .NET backend PRs.

### Configure the public API URL

The PWA accepts the public API base URL through `VITE_API_BASE_URL` at build time. For the initial Quick Tunnel, set this repository Actions variable to the current `trycloudflare.com` URL. After the tunnel hostname changes, update the variable and run the GitHub Pages deployment workflow again.

Example Quick Tunnel value:

`https://random-words.trycloudflare.com`

A future named Tunnel can use a stable value such as `https://api.example.com`. The URL is public configuration, not a secret. Do not place credentials or tokens in any `VITE_*` variable. The current PWA does not yet consume the backend API.

## 11. Monitoring scope and compatibility rules

- Keep the current Prometheus and Grafana integration scope.
- Preserve the existing polling and alert lifecycle behaviour before changing thresholds or source selection.
- Do not add new database, network, SNMP, black-box, host or application integrations as part of the client/backend migration.
- Do not change Ansible, exporter, Prometheus, Grafana or Loki deployments unless a separate task requires it.
- Keep the current service and environment names stable unless a reviewed contract migration is required.
- Distinguish source unavailability from a monitored service being down.
- Treat missing or stale data as `UNKNOWN`, not `DOWN`.
- Persist incident transitions before attempting notification delivery.

## 12. Documentation

| Document | Purpose |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | System boundaries, network flow, security and deployment model |
| [Backend design](docs/BACKEND.md) | Node.js/TypeScript structure, API, Worker, database and processing rules |
| [Cloudflare Tunnel setup](docs/CLOUDFLARE-TUNNEL.md) | Quick Tunnel setup, Linux installation and optional future named-tunnel/domain instructions |
| [Architecture decisions](docs/DECISIONS.md) | Approved decisions and superseded proposals |
| [Feature inventory](docs/FEATURES.md) | Existing functional baseline and PWA migration requirements |
| [Notifications](docs/NOTIFICATIONS.md) | Notification event types, platform limits and reliability |
| [Roadmap](docs/ROADMAP.md) | Ordered implementation phases |
| [Terraform](docs/TERRAFORM.md) | Infrastructure as Code scope, Hyper-V discovery pilot, state security and adoption workflow |

Human-readable repository documentation uses English (UK). The user-facing PWA remains Brazilian Portuguese unless the product requirements explicitly change.

## 13. References

- [GitHub Pages](https://docs.github.com/en/pages)
- [React](https://react.dev/)
- [Vite](https://vite.dev/)
- [Vite PWA plugin](https://vite-pwa-org.netlify.app/)
- [Node.js release schedule](https://nodejs.org/en/about/previous-releases)
- [Fastify](https://fastify.dev/)
- [PostgreSQL documentation](https://www.postgresql.org/docs/)
- [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/)
- [Prometheus](https://prometheus.io/docs/)
- [Grafana](https://grafana.com/docs/)
- [Ansible](https://docs.ansible.com/)
- [Terraform](https://developer.hashicorp.com/terraform/docs)

No open-source licence has been selected. Do not assume redistribution rights until a licence is added.
