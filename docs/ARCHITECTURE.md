# IT-Notifier architecture

**Status:** Collection and persistence are active. GitHub Device Flow is active. Browser acceptance of each release requires a Pages check.<br>
**Reference date:** 21 December 2026.<br>
**Product model:** PWA-first, one client, one Node.js backend.

## MVP-02 implementation boundary

The diagram shows the V2 path. The deployed edge already restricts access to five routes. The PWA checks liveness independently of the public read-only snapshot. The wider architecture below remains the product target.

```mermaid
flowchart LR
  Browser[GitHub Pages PWA] -->|HTTPS| Edge[Cloudflare Worker]
  Edge -->|Private VPC Service| Tunnel[Cloudflare Tunnel]
  Tunnel -->|Existing outbound connector| Ingress[Loopback allow-list]
  Ingress --> API[Fastify]
  API -->|GitHub device identity| Provider[GitHub]
  API -->|Snapshot read| DB[(PostgreSQL)]
  Poller[Node.js monitoring Worker] -->|Read inventory and write state| DB
  Poller -->|Targets and range vectors every 15 s| Prom[Prometheus]
  Poller -->|Independent readiness| Prom
  Poller -->|Independent health| Grafana[Grafana]
  Prom -->|Existing 30 s scrapes| Exporter[WSL 2, Windows, Hyper-V and Docker endpoints]
```

Only the Node.js Worker polls the source. The edge controls public routes, CORS, payload limits and forwarding. Fastify owns in-memory sessions and the public status projection. Three source outcomes and 13 service results share one atomic update. The environment and service ID pair distinguishes the two Linux Exporters. API reads re-evaluate freshness, even after the poller stops. No history, notification, WebSocket or lab configuration change is included. See [security](MVP-01-SECURITY.md).

## 1. Architecture goals

The project will provide one installable PWA for Windows, iOS, Android and desktop browsers. The PWA will use a TypeScript/Node.js backend running on an always-on local Linux server.

The migration has two goals:

1. Move status evaluation, status-change processing, persistence and notification orchestration out of the Windows desktop process and into an independent backend.
2. Preserve the existing monitoring and notification behaviour while monitoring the full approved target set: operating systems, services and system components, applications and APIs hosted on those environments, and database engines. This does not turn IT-Notifier into a general-purpose observability platform.

**Product scope:** IT-Notifier reports the health status of managed operating systems, all relevant services and system components expected to run on them, hosted systems, applications and APIs, and database engines. Each target has its own status, history and related notifications. The environment inventory must identify the relevant targets and assign an appropriate health check. Raw time-series metrics, detailed performance dashboards, log analysis, tracing and capacity planning are not product features.

This is also a learning project. TypeScript is the main language across the frontend and backend. Python is optional and is not required by the initial architecture.

## 2. Non-goals

The following are not part of the approved target:

- Replacing Prometheus, Grafana or Loki.
- Becoming a general-purpose observability platform or monitoring arbitrary external endpoints, unrelated network devices or third-party APIs that are not hosted by a managed environment.
- Building a new WPF application.
- Building a Tauri desktop application or a separate native desktop shell.
- Implementing a new agent or exporter platform.
- Making the PWA responsible for continuous monitoring.
- Publishing PostgreSQL, Prometheus, Grafana or Loki to the public Internet.
- Exposing raw Prometheus metrics, time-series charts, detailed performance analytics, logs or tracing in the IT-Notifier PWA.
- Requiring a paid Cloudflare plan for the basic tunnel.

## 3. Existing monitoring platform

The current lab is retained as supporting infrastructure:

- Ansible provisions and configures the existing infrastructure.
- Prometheus collects technical health signals from the existing Linux, Windows and database exporters and evaluates the current rules.
- Grafana provides its existing operator dashboards, alerting and alert API.
- Loki stores Grafana alert-state history.
- The planned monitoring Worker will read the existing Prometheus and Grafana APIs and the configured health-check results to determine the status of operating systems, hosted services/systems/applications/APIs and database targets.

The collection platform may contain more detail than the product needs. IT-Notifier presents target status only. Every relevant service, system, application and API on a managed environment belongs in the target inventory. A target's raw metrics, time-series, logs and detailed performance data are not product features.

The current source API baseline is:

| Source | API | Behaviour to preserve |
|---|---|---|
| Prometheus | `GET /api/v1/alerts` | Read active Prometheus alert instances. |
| Grafana | `GET /api/alertmanager/grafana/api/v2/alerts` | Read active Grafana/Alertmanager-compatible alert instances. |

The monitoring Worker must poll these sources independently. A successful empty response means the source is healthy and has no active alerts. An HTTP error, timeout or connection failure means the source is unavailable.

Do not add a second monitoring platform or a general-purpose telemetry pipeline as part of this migration. Health checks for registered services, applications and APIs are in scope; their check mechanism must be selected and validated without exposing detailed telemetry in the product.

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
  EDGE[Cloudflare Worker + VPC Service]
  TUNNEL[Private Cloudflare Tunnel]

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
  PAGES -->|Browser GET /health/live| EDGE
  EDGE --> TUNNEL
  TUNNEL --> CF
  WORKER -->|Read-only API| PROM
  WORKER -->|Read-only API| GRAF
```

### Component responsibilities

| Component | Responsibility |
|---|---|
| GitHub Pages | Host the static PWA build. |
| PWA | Display the current status of operating systems, services, systems, applications, APIs and databases, plus status changes and related notifications. Manage user preferences. Do not display raw metrics or performance dashboards. |
| Cloudflare Worker | Validate the five routes, apply CORS and project the response fields. |
| Cloudflare Tunnel | Carry private HTTP traffic from the VPC Service to the loopback listener. |
| Fastify API | Validate requests, authenticate users/devices, expose status snapshots and status history, and manage real-time connections. |
| Monitoring Worker | Poll Prometheus and Grafana independently, evaluate registered operating-system, service, system, application, API and database targets, detect status changes and persist them. |
| PostgreSQL | Store authoritative monitored-target status, target identity/type, status changes, source health, preferences, push subscriptions and outbox records. |
| Prometheus and Grafana | Remain the existing monitoring sources and alert producers. |
| Loki | Retain its existing role as Grafana alert-state history. |

The API and Worker are separate processes. Restarting the PWA or disconnecting every client must not stop monitoring.

### Database ownership boundary

**PostgreSQL 18 on WSL 2 is the only application database.** The API and Worker use it for all IT-Notifier persistence. The PWA never connects to it directly.

MySQL 8.4 on Hyper-V, MongoDB in Docker and Microsoft SQL Server on Windows 11 are monitoring-only database targets. They do not store IT-Notifier application data. The backend must not connect directly to these three engines.

Prometheus collects technical signals through configured exporters or host collectors. Registered system services, applications and APIs may also use service-state checks or dedicated health endpoints. The Worker reads Prometheus and Grafana APIs and consumes the configured check results, determines each target's status, and persists status and status-change history in PostgreSQL. These metrics and check details are inputs to status evaluation, not detailed telemetry shown by IT-Notifier. MongoDB Exporter and its Prometheus/Grafana integration were validated end to end when Docker Desktop was running; current availability depends on Docker Desktop. The Windows Exporter MSSQL collector still requires validation before its monitoring path is called operational. A collector or source API can also be monitored as a service/API target, but its own status must be checked independently of the data it provides.

See [Database topology and responsibilities](DATABASE-TOPOLOGY.md) for the ownership matrix and complete data flow.

## 5. Client hosting and API routing

### 5.1. Frontend

The PWA remains hosted by GitHub Pages:

`https://it-notifier.degsterin.com/`

**[VALIDATED]** The [custom domain rollout](CUSTOM-DOMAINS.md) uses the same Pages artefact at the root of `https://it-notifier.degsterin.com/` and attaches `it-notifier-api.degsterin.com` to the existing Worker. The private network path stays unchanged.

GitHub Actions builds the Vite project and publishes the generated `dist/` directory. The frontend does not connect directly to Prometheus, Grafana, Loki or PostgreSQL.

### 5.2. Backend

The WSL 2 bridge at `127.0.0.1:41827` forwards approved requests to Fastify at `127.0.0.1:41828`. The monitoring Worker runs independently. The diagram also shows the future always-on Linux deployment. Docker Compose remains an option for that deployment.

### 5.3. Cloudflare Tunnel

The stable HTTPS origin belongs to the Cloudflare Worker. Its `API` binding addresses a private Workers VPC Service attached to the remotely managed tunnel `it-notifier`. The connector establishes outbound QUIC sessions. It requires no public DNS record for the tunnel, inbound port forwarding or purchased domain. The Worker and connector have independent lifecycles.

See the [Cloudflare Tunnel runbook](CLOUDFLARE-TUNNEL.md) for deployment, limits and recovery.

## 6. Request and data flows

### 6.1. Monitoring flow

1. The Worker starts independently of the PWA.
2. It polls Prometheus and Grafana on the configured interval. The initial target is 15 seconds, matching the WPF MVP default.
3. Each source has an independent connection state and last-success timestamp.
4. The first successful snapshot from each source establishes a baseline. Existing alerts are not replayed as new incidents.
5. The Worker interprets source payloads and configured health checks for operating systems, system services, applications, APIs and database targets.
6. The Worker consolidates equivalent status signals from the configured sources while keeping each target's identity and status independent.
7. It determines `UP`, `DEGRADED`, `DOWN` or `UNKNOWN` and detects status changes. Monitoring-source failure remains separate from target status.
8. It writes current status and status-change records in PostgreSQL in a transaction.
9. Notification work is recorded in the same transaction through an Outbox record.
10. The API publishes persisted events to connected clients and the notification dispatcher processes eligible deliveries.

### 6.2. PWA request flow

1. The user opens the PWA from GitHub Pages.
2. The PWA reads its public API base URL from `VITE_API_BASE_URL`.
3. The browser requests `GET /health/live` from the permitted Worker origin without credentials.
4. The Worker checks the path, method and Pages origin and issues a fixed private request through the VPC Service and tunnel.
5. The loopback listener applies the same restrictions and Fastify returns its liveness result.
6. The PWA updates API availability independently of the monitoring catalogue. The dashboard polls the status snapshot separately. WebSocket updates require a separate route and review.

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

The [REST contract](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md) limits the custom domain to liveness and the public, read-only V2 snapshot. The original host also supports the legacy GitHub device flow and logout with their existing origin restrictions. Keep readiness and internal systems private.

### Identity and notification boundaries

| Path | Trust boundary |
| --- | --- |
| Public dashboard and foreground alerts | The browser reads V2 without a session. It keeps operational history in page memory, retains non-sensitive preferences separately and uses browser permission for local Pulse notifications. |
| GitHub device flow | Fastify checks [separate opaque handles](MVP-01-SECURITY.md#github-identity-and-browser-session) for polling and logout. |
| Isolated Web Push | The dispatcher identifies the application server to the push provider using [VAPID](NOTIFICATIONS.md#vapid-and-message-encryption). Device management remains private. |
| Future private API | Authorised devices will access operational history held in PostgreSQL through the API. [ADR-013](DECISIONS.md#adr-013-jose-for-web-push-and-future-private-access) proposes criteria for choosing credentials. |

The long-term public view is aggregate-only. Retain the existing V2 projection during the transition without adding public operational data.

Do not publish:
- PostgreSQL port 5432.
- Prometheus port 9090.
- Grafana port 3000.
- Loki port 3100.
- Exporter ports.
- Docker daemon or SSH endpoints.

### API

The tunnel provides connectivity. Require authentication and per-operation authorisation for private application data and actions.

Required controls:
- HTTPS from the browser to the public hostname.
- Exact CORS allow-list for `https://degsterin.github.io` plus `https://it-notifier.degsterin.com` for public reads only. The custom API host excludes legacy authentication routes.
- Authentication and per-operation authorisation.
- Safe session/token handling and revocation.
- Input validation and request size limits.
- Rate limiting on sensitive endpoints.
- Security headers and safe error responses.
- No internal credentials in client responses.
- Read-only source credentials where possible.

The Pages origin check applies to the entire GitHub Pages origin. Other clients can set an Origin header. Never rely on that header for access to private data.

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
| External API routing | Cloudflare Worker, Workers VPC and Cloudflare Tunnel |
| Windows desktop client | None in the target product |
| WPF | Archived |
| Python | Optional; not required initially |
| Monitoring scope | Operating systems, their registered services/systems/applications/APIs, and database engines; raw telemetry and general-purpose observability remain out of scope |

See [DECISIONS.md](DECISIONS.md) for the decision log.
