# IT-Notifier architecture

**Status:** approved target architecture; implementation is pending.  
**Reference date:** 4 December 2026.  
**Product model:** PWA-first, one client, one Node.js backend.

## 1. Architecture goals

The project will provide one installable PWA for Windows, iOS, Android and desktop browsers. The PWA will use a TypeScript/Node.js backend running on an always-on local Linux server.

The migration has two goals:

1. Move monitoring, alert processing, persistence and notification orchestration out of the Windows desktop process and into an independent backend.
2. Preserve the monitoring and notification behaviour already delivered by the maintained WPF MVP, without expanding the monitoring scope.

This is also a learning project. TypeScript is the main language across the frontend and backend. Python is optional and is not required by the initial architecture.

## 2. Non-goals

The following are not part of the approved target:

- Replacing Prometheus, Grafana or Loki.
- Adding new monitoring products or expanding the existing monitored resource scope.
- Building a new WPF application.
- Building a Tauri desktop application or a separate native desktop shell.
- Implementing a new agent or exporter platform.
- Making the PWA responsible for continuous monitoring.
- Publishing PostgreSQL, Prometheus, Grafana or Loki to the public Internet.
- Requiring a paid Cloudflare plan for the basic tunnel.

## 3. Existing monitoring platform and infrastructure management

The current lab is retained and managed through separate infrastructure and configuration layers:

- Terraform is the intended cross-platform Infrastructure as Code control plane. It will manage supported infrastructure resources through platform-specific providers. The current Hyper-V configuration is a read-only discovery pilot.
- Ansible configures guest operating systems, packages, services, databases, exporters and monitoring.
- Prometheus collects metrics from the existing Linux and Windows exporters and evaluates the current rules.
- Grafana provides dashboards, alerting and the existing alert API.
- Loki stores Grafana alert-state history.
- The IT-Notifier backend reads the existing Prometheus and Grafana APIs.

Terraform is not restricted to Hyper-V. Hyper-V is the first provider because it represents the current virtualisation layer. Additional providers may cover Cloudflare, GitHub and other supported infrastructure services after separate validation. WSL 2 distribution management, guest operating-system configuration, database migration and application deployment are not automatically Terraform responsibilities.

### 3.1. Infrastructure as Code boundaries

| Environment / platform | Terraform scope | Configuration / operational scope |
|---|---|---|
| Windows 11 Enterprise and Hyper-V | Host-level virtualisation resources exposed by the validated Hyper-V provider. | Windows configuration, OpenSSH, firewall and host services: Ansible/PowerShell. |
| WSL 2 Ubuntu | Only resources exposed through a suitable, validated provider. | WSL distribution lifecycle and Linux configuration: Windows/WSL tools and Ansible. |
| Hyper-V Ubuntu Server | VM and virtual hardware lifecycle through Hyper-V. | Guest OS, packages, PostgreSQL, MySQL, exporters and monitoring: Ansible/native tools. |
| Cloudflare | Supported account resources, named tunnels, DNS and access policies when adopted. | Current Quick Tunnel process lifecycle: cloudflared and systemd/Ansible. |
| GitHub | Optional repository and Actions configuration resources. | Source control, code changes, reviews and workflow execution: Git/GitHub Actions. |
| Docker | Only if a clear infrastructure ownership case is approved. | API, Worker and PostgreSQL application deployment: Docker Compose. |
| Database engines | Optional logical resources if justified and safely supported. | Data migration, backup, restore, schema changes and validation: native database tools, Ansible and migrations. |

Do not configure the same resource through Terraform and another automation tool. Define one owner for each resource lifecycle.

The current source API baseline is:

| Source | API | Behaviour to preserve |
|---|---|---|
| Prometheus | `GET /api/v1/alerts` | Read active Prometheus alert instances. |
| Grafana | `GET /api/alertmanager/grafana/api/v2/alerts` | Read active Grafana/Alertmanager-compatible alert instances. |

The backend polls these sources independently. A successful empty response means the source is healthy and has no active alerts. An HTTP error, timeout or connection failure means the source is unavailable.

Do not add new monitoring integrations as part of this migration.

## 4. Target architecture

```mermaid
flowchart TB
  subgraph Devices[User devices]
    WIN[Windows browser or installed PWA]
    IOS[iOS Home Screen PWA]
    AND[Android installed PWA]
  end

  PAGES[GitHub Pages
React + TypeScript + Vite PWA]
  EDGE[Cloudflare edge
HTTPS]
  TUNNEL[Cloudflare Tunnel
cloudflared connector]

  subgraph Host[Always-on Linux server]
    subgraph Apps[Docker Compose application network]
      API[Fastify API
Node.js + TypeScript]
      WORKER[Monitoring Worker
Node.js + TypeScript]
      PG[(PostgreSQL)]
      API --> PG
      WORKER --> PG
    end
    CF[cloudflared service]
    CF --> API
  end

  subgraph Sources[Existing monitoring services]
    PROM[Prometheus]
    GRAF[Grafana]
    LOKI[Loki]
    GRAF --> LOKI
  end

  WIN --> PAGES
  IOS --> PAGES
  AND --> PAGES
  PAGES -->|HTTPS REST and WebSocket| EDGE
  EDGE --> TUNNEL
  TUNNEL --> CF
  WORKER -->|Read-only API| PROM
  WORKER -->|Read-only API| GRAF
```

### Component responsibilities

| Component | Responsibility |
|---|---|
| GitHub Pages | Host the static PWA build. |
| PWA | Display dashboard, sources, environments, services, active alerts and history. Manage user preferences and request supported notifications. |
| Cloudflare Tunnel | Initially use a temporary Quick Tunnel URL; a named tunnel is a future option if a domain becomes available. |
| Fastify API | Validate requests, authenticate users/devices, expose REST endpoints and manage real-time connections. |
| Monitoring Worker | Poll Prometheus and Grafana independently, establish baselines, normalise alerts, deduplicate events and persist transitions. |
| PostgreSQL | Store authoritative incidents, events, source health, preferences, push subscriptions and outbox records. |
| Prometheus and Grafana | Remain the existing monitoring sources and alert producers. |
| Loki | Retain its existing role as Grafana alert-state history. |

The API and Worker are separate processes. Restarting the PWA or disconnecting every client must not stop monitoring.

## 5. Client hosting and API routing

### 5.1. Frontend

The PWA remains hosted by GitHub Pages:

`https://degsterin.github.io/IT-Notifier/`

GitHub Actions builds the Vite project and publishes the generated `dist/` directory. The frontend does not connect directly to Prometheus, Grafana, Loki or PostgreSQL.

### 5.2. Backend

The backend runs on an always-on Linux server. Docker Compose is the recommended first deployment model for the API, Worker and PostgreSQL.

The API is published on a loopback-only host port, for example:

`127.0.0.1:3000`

PostgreSQL is kept inside the private Compose network and does not publish a public port. The Worker has no public HTTP endpoint.

### 5.3. Cloudflare Tunnel

The initial project route is a Quick Tunnel. It generates a temporary hostname such as:

`https://random-words.trycloudflare.com`

The Quick Tunnel forwards requests to:

`http://127.0.0.1:3000`

Quick Tunnel requires no Cloudflare account and no domain. The Linux host initiates the tunnel connection to Cloudflare. Router port forwarding and a public IP address are not required. The URL exists only while the `cloudflared` process runs and changes when a new Quick Tunnel is created.

Quick Tunnel is for development and testing. It has no uptime guarantee, supports up to 200 in-flight requests, returns HTTP 429 for excess concurrency and does not support Server-Sent Events. Cloudflare supports WebSockets; the project's WebSocket integration must be tested through the Quick Tunnel before it is relied on.

A named Tunnel is the future alternative if a domain becomes available. It provides a stable hostname such as `https://api.example.com`. Cloudflare Tunnel is available on the Free plan, but a named public hostname requires a domain configured in Cloudflare. The domain registration or renewal can have an external cost. The project currently has no domain and will not purchase one.

See [Cloudflare Tunnel setup](CLOUDFLARE-TUNNEL.md) for both setup procedures.

## 6. Request and data flows

### 6.1. Monitoring flow

1. The Worker starts independently of the PWA.
2. It polls Prometheus and Grafana on the configured interval. The initial target is 15 seconds, matching the WPF MVP default.
3. Each source has an independent connection state and last-success timestamp.
4. The first successful snapshot from each source establishes a baseline. Existing alerts are not replayed as new incidents.
5. The Worker normalises the source payloads into the common domain model.
6. The Worker deduplicates logically equivalent alerts across sources.
7. It detects new firing incidents, severity escalation, recovery and source-health transitions.
8. It writes state and event records in PostgreSQL in a transaction.
9. Notification work is recorded in the same transaction through an Outbox record.
10. The API publishes persisted events to connected clients and the notification dispatcher processes eligible deliveries.

### 6.2. PWA request flow

1. The user opens the PWA from GitHub Pages.
2. The PWA reads its public API base URL from `VITE_API_BASE_URL`.
3. The browser calls the API hostname over HTTPS.
4. Cloudflare routes the request through the active Quick Tunnel to the local API.
5. The API authenticates and authorises the request, validates inputs and queries PostgreSQL.
6. The PWA renders the response and connects to the WebSocket endpoint for live updates where supported.

The PWA must display a disconnected or stale state when the API is unreachable. Cached application files do not mean that live monitoring data is available offline.

## 7. Backend design boundaries

See [Backend design](BACKEND.md) for the target code structure and data model.

- The Domain layer owns alert and incident rules.
- The Application layer owns use cases and orchestration.
- The Infrastructure layer owns PostgreSQL and monitoring-source adapters.
- The API layer owns HTTP, WebSocket, authentication and request handling.
- The Worker process invokes application use cases and must not implement a second copy of domain rules.

The initial backend uses TypeScript and Node.js. The proposed HTTP framework is Fastify. SQL migrations and PostgreSQL are preferred for the initial learning path. No .NET runtime is part of the active architecture.

## 8. Reliability requirements

- Monitor sources independently.
- Preserve last-known alerts during source outages.
- Do not convert unavailable or stale data into a false recovery.
- Treat missing data as `UNKNOWN`, not `DOWN`.
- Establish an independent initial baseline per source.
- Deduplicate equivalent alerts returned by different sources.
- Persist transitions before sending notifications.
- Use idempotency keys for incident events and notification dispatch.
- Use a Transactional Outbox to avoid losing notification work after a process restart.
- Use bounded retries and exponential backoff for transient provider failures.
- Prevent multiple Worker instances from processing the same polling cycle without coordination.
- Store timestamps in UTC and render them in the user's local time zone.
- Retain incident history for 90 days by default unless the existing product settings require a different value.
- Provide database backup and restore procedures.
- Provide health endpoints and structured logs without secrets.

## 9. Security boundaries

### Public surface

Only the IT-Notifier API may be published through Cloudflare Tunnel. With Quick Tunnel, the random public URL is accessible to anyone who knows it.

Do not publish:
- PostgreSQL port 5432.
- Prometheus port 9090.
- Grafana port 3000.
- Loki port 3100.
- Exporter ports.
- Docker daemon or SSH endpoints.

### API

Cloudflare Tunnel is a network transport, not an application authentication system. The API must enforce authentication and authorisation before it is exposed publicly.

Required controls:
- HTTPS from the browser to the public hostname.
- Exact CORS allow-list for `https://degsterin.github.io`.
- Authentication and per-operation authorisation.
- Safe session/token handling and revocation.
- Input validation and request size limits.
- Rate limiting on sensitive endpoints.
- Security headers and safe error responses.
- No internal credentials in client responses.
- Read-only source credentials where possible.

An optional Quick Tunnel email restriction can be evaluated for interactive browser access, but it may not fit background API fetches from the PWA. It does not replace backend authentication. Cloudflare Access can also be evaluated later, subject to plan terms and browser testing.

### Secrets

- `VITE_*` values are public. They must never contain passwords, API tokens or private keys.
- The tunnel token must remain on the Linux host and outside source control.
- Database passwords and Prometheus/Grafana credentials belong in protected server-side secrets or environment files that are Git-ignored.
- Example environment files contain placeholders only.
- Logs must redact credentials, tokens, cookies and sensitive headers.

## 10. Availability and platform limitations

The backend must run on an always-on Linux host. If the host is powered off, suspended or disconnected from the Internet, monitoring stops and the PWA cannot retrieve current state.

The PWA can still open cached static files when offline, but live API requests and background processing require connectivity.

Web Push is subject to each platform's permission model and operating-system behaviour. On iOS, Web Push requires a supported iOS/iPadOS release, a Home Screen web app and explicit permission. Delivery, focus modes and sound remain controlled by the operating system. The backend's incident history remains authoritative if a push notification is missed.

## 11. Repository structure

Current active directories:
- `web/ITNotifier.Web/`: PWA.
- `docs/`: current architecture, backend, deployment, decisions and feature documentation.
- `inventory/`, `playbooks/`, `roles/`: existing Ansible infrastructure project.
- `archive/wpf/`: historical WPF application, tests, workflow and validation evidence.
- `archive/IT-Notifier-Legacy/`: earlier webhook prototype.

Planned backend directories, to be added only when implementation begins:

```text
backend/
├── package.json
├── tsconfig.base.json
├── apps/
│   ├── api/
│   └── worker/
├── packages/
│   ├── contracts/
│   ├── domain/
│   ├── application/
│   └── infrastructure/
└── tests/

deploy/
├── compose.yml
└── env/
    └── .env.example
```

## 12. Migration and cutover

The WPF source code is already archived as a historical implementation. This does not mean the new PWA/backend has achieved functional parity. The archive preserves a reference for behaviours and migration evidence.

The active migration must:
1. Reconcile the feature inventory against the archived WPF implementation and current PWA.
2. Implement the Node.js domain and application rules.
3. Implement PostgreSQL persistence and a verified import path for historical SQLite data if that data is to be retained.
4. Implement source adapters and the independent Worker.
5. Implement authenticated API endpoints and WebSocket updates.
6. Connect the PWA to the API.
7. Implement supported notifications and device preferences.
8. Test restart, source outage, duplicate alerts, recovery, data migration and backup restoration.
9. Demonstrate the accepted PWA-only workflows before calling the migration complete.

The active product does not require WPF to be restored or maintained during this work.

## 13. Explicit architecture decisions

| Decision | Result |
|---|---|
| Frontend | React + TypeScript PWA |
| Frontend hosting | GitHub Pages |
| Backend | TypeScript on Node.js |
| Backend host | Always-on local Linux server |
| Persistence | PostgreSQL |
| Monitoring sources | Existing Prometheus and Grafana only |
| Real-time transport | WebSocket |
| External API routing | Cloudflare Tunnel |
| Windows desktop client | None in the target product |
| WPF | Archived |
| Python | Optional; not required initially |
| Monitoring scope expansion | Out of scope |

See [DECISIONS.md](DECISIONS.md) for the decision log.
