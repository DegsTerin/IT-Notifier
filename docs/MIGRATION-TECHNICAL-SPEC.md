# IT-Notifier cross-platform technical specification

**Specification date:** 3 December 2026  
**Repository baseline:** `main`, commit `9186aef987c8cb9fe7b8a75e2352cc35da3cb419`  
**Decision status:** WSL2 backend development, Tauri for Windows, and PWA for mobile are selected by the product owner. Production hosting, identity provider and external push provider remain open decisions.  
**Scope:** technical target and staged migration. This document does not represent implemented code.

## 1. Approved direction

| Concern | Decision | Boundary |
|---|---|---|
| Backend development host | WSL2 | Local development and lab mode, not an always-on production guarantee |
| Windows client | Tauri | Native tray, lifecycle, notifications, sounds and startup integration |
| Mobile client | PWA | Shared responsive web application, installed from supported browsers |
| Backend framework | ASP.NET Core / .NET 10 | API and independent background worker |
| Web UI | React + TypeScript | Shared UI packaged as PWA and embedded in Tauri |
| Real-time updates | SignalR | UI refresh without polling the API continuously |
| Central database | PostgreSQL | Authoritative incidents, transitions, preferences and device registrations |
| Existing monitoring | Prometheus, Grafana, Loki and Ansible | Retain current infrastructure and integrate through APIs |

The WPF application remains operational during migration. No WPF feature or local data is removed until parity and rollback are accepted.

## 2. Target topology

### 2.1 Development topology on WSL2

Run the backend services inside the existing Ubuntu WSL2 development environment:

- `it-notifier-api`: ASP.NET Core HTTP API and SignalR hub.
- `it-notifier-worker`: independent .NET Worker Service responsible for polling and incident processing.
- `postgres`: central development database.
- Existing Prometheus, Grafana and Loki remain separate services and are not replaced by IT-Notifier.

The API and worker may share application/domain libraries, but must be separate deployable processes. A worker failure must not be hidden by a healthy API response. A client disconnect must never stop polling.

For initial local Windows development, Windows can reach WSL2 services through a controlled localhost-forwarded endpoint. Do not assume that a mobile device can use `127.0.0.1` on the development laptop: on a phone, loopback refers to the phone itself.

### 2.2 Mobile development access

To test the PWA on a physical mobile device:

1. Expose only the IT-Notifier API/web origin through a controlled HTTPS reverse proxy.
2. Bind access to the trusted local network and configure the host firewall narrowly.
3. Use a valid certificate trusted by the test device.
4. Configure CORS and allowed origins explicitly.
5. Do not expose Prometheus, Grafana, Loki, PostgreSQL or exporter ports directly to the mobile network or the internet.
6. Do not treat WSL2 NAT or localhost forwarding as a stable production networking contract.

Service workers and push require a secure context. HTTP on arbitrary LAN addresses is not a production-equivalent PWA test.

### 2.3 Production topology

Production hosting is deliberately not selected yet. The design must support moving API, worker and PostgreSQL to an always-on Linux host without changing the clients or rewriting the domain logic.

If monitoring must continue while the notebook is asleep or powered off, the backend and its monitoring dependencies must run on a separate always-on machine. A VM hosted by the same suspended notebook does not satisfy this requirement.

## 3. Repository target structure

Keep the existing `windows/` tree intact during migration. Add new areas alongside it:

```text
src/
  ITNotifier.Domain/
  ITNotifier.Application/
  ITNotifier.Infrastructure/
  ITNotifier.Api/
  ITNotifier.Worker/
web/
  it-notifier-web/
desktop/
  it-notifier-tauri/
tests/
  ITNotifier.Domain.Tests/
  ITNotifier.Application.Tests/
  ITNotifier.Infrastructure.Tests/
  ITNotifier.Api.IntegrationTests/
  ITNotifier.Worker.IntegrationTests/
docs/
  MIGRATION-TECHNICAL-SPEC.md
  WPF-FUNCTIONAL-AUDIT.md
```

Responsibilities:

- **Domain:** alert, incident, source, environment, service, transition and notification-policy entities; status rules; no WPF, browser or OS dependencies.
- **Application:** use cases, polling orchestration, incident processing, retention, notification dispatch and ports/interfaces.
- **Infrastructure:** Prometheus/Grafana HTTP clients, PostgreSQL repositories, push provider, secret/configuration adapters and observability.
- **API:** authentication, REST endpoints, SignalR, validation and API versioning.
- **Worker:** scheduled source polling, source-health transitions, incident processing, outbox dispatch and retention.
- **Web:** responsive React UI, PWA manifest, service worker and push subscription lifecycle.
- **Desktop:** Tauri capabilities, tray, autostart, Windows notifications, sound playback and secure local device/session storage.

Do not move or rename existing WPF projects as part of the initial scaffolding.

## 4. Backend responsibilities

### 4.1 Worker pipeline

The worker is the only component that polls monitoring sources and creates authoritative incident transitions.

For each configured source:

1. Poll independently with a bounded timeout.
2. Record source availability, last attempt, last success and a safe error summary.
3. Treat a successful empty response as healthy.
4. On failure, preserve the last-known source snapshot and do not resolve its alerts.
5. On the first successful poll, establish a baseline without replaying old incidents.
6. Normalise source alerts into the shared domain model.
7. Deduplicate equivalent alerts across sources.
8. Detect new firing, Pending-to-Firing, severity escalation and recovery.
9. Persist source state and incident transitions transactionally.
10. Add notification work to a durable outbox only after the transition is persisted.
11. Publish real-time updates and dispatch push notifications independently of the UI.

Use a single active polling owner for each configured monitoring group. If the worker is deployed with multiple replicas, use a database lease/advisory lock or an equivalent leader-election mechanism to prevent duplicate polling and duplicate transitions.

### 4.2 Polling compatibility

Preserve current defaults initially:

- Poll interval: 15 seconds.
- Allowed configured interval: 5–300 seconds.
- HTTP timeout: current implementation uses 6 seconds; make this configurable per adapter.
- History retention: 90 days by default, configurable from 1–3650 days.

Keep Prometheus and Grafana independent. PostgreSQL, MySQL, their exporters and SQL Server service health must remain distinct checks rather than being collapsed into one generic host state.

### 4.3 Incident semantics

The backend must preserve these invariants:

- Source health is distinct from monitored resource health.
- A failed source does not imply all its resources are down.
- A failed source cannot resolve incidents from its last successful snapshot.
- A successful empty snapshot can resolve incidents owned only by that source.
- First successful snapshot establishes a baseline.
- Equivalent cross-source alerts share one logical incident.
- Severity escalation and recovery create explicit transitions.
- Suppression remains represented.
- Notification delivery never determines incident state.
- Every transition has a stable idempotency key.

Source-unavailable and source-recovered events are separate event types. They are requirements in the notification specification, but are not currently part of the WPF incident notification path; implement and test them explicitly.

## 5. Persistence model

PostgreSQL is the authoritative database for the cross-platform product. Suggested logical tables:

| Table | Purpose |
|---|---|
| `monitoring_sources` | Source type, endpoint reference, enabled state and polling configuration |
| `source_poll_states` | Current availability, last attempt, last success and error |
| `source_alerts` | Last-known alert snapshot per source and fingerprint |
| `incidents` | Deduplicated logical incident and current state |
| `incident_sources` | Mapping from one incident to its source-specific alert identities |
| `incident_transitions` | Immutable firing, escalation, resolution and source-health events |
| `environments` | Environment metadata and display grouping |
| `monitored_services` | Service/target status projections |
| `user_preferences` | Theme, retention and notification preferences |
| `device_registrations` | Registered browser/desktop device metadata |
| `push_subscriptions` | Encrypted or access-controlled push subscription material |
| `notification_outbox` | Durable pending delivery work and retry state |
| `notification_deliveries` | Provider attempts and acceptance/error outcomes |
| `audit_log` | Security-sensitive configuration and administrative changes |

Use EF Core migrations or another versioned migration mechanism. Add database uniqueness constraints for incident identity and transition idempotency. Store UTC timestamps and convert only for display.

### 5.1 SQLite import

Create a one-time importer for the existing `events.db`:

- Read the source database without modifying it.
- Support the existing `source_alerts`, `alert_events` and `app_meta` schema.
- Map baseline metadata and incident transitions explicitly.
- Use stable import identifiers so rerunning the import is safe.
- Provide a dry-run report with counts and conflicts.
- Back up the source file before import.
- Compare source/imported counts and representative records.
- Keep the original SQLite database untouched until the owner accepts the import.
- Document rollback to the WPF application and its original database.

Do not silently start with an empty PostgreSQL history.

## 6. API and real-time contract

Use versioned REST endpoints. Initial resource surface:

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/health` | API liveness/readiness |
| GET | `/api/v1/overview` | Overall status, source state and summary metrics |
| GET | `/api/v1/sources` | Source availability and last successful poll |
| GET | `/api/v1/environments` | Environment and service footprint |
| GET | `/api/v1/alerts` | Current active alerts with filters |
| GET | `/api/v1/incidents` | Paginated incident history |
| GET | `/api/v1/incidents/{id}` | Incident detail and transition timeline |
| GET/PATCH | `/api/v1/preferences` | Read/update user preferences |
| POST/DELETE | `/api/v1/devices/push-subscriptions` | Register or revoke a push subscription |
| POST | `/api/v1/monitoring/refresh` | Request a controlled immediate poll |

SignalR hub: `/hubs/monitoring`.

Publish typed events such as `overview.updated`, `source.state.changed`, `incident.created`, `incident.escalated`, `incident.resolved` and `notification.delivery.updated`. Clients must be able to reconnect and fetch a complete snapshot; SignalR is an optimisation, not the only source of truth.

Use cursor-based pagination for incident history. Avoid returning unbounded history to mobile clients.

## 7. Web/PWA client

React + TypeScript is the shared UI for browser, mobile and Tauri. Preserve the current information architecture and workflows:

- Overview and overall status.
- Prometheus/Grafana source status.
- Infrastructure footprint by environment.
- Service-level availability.
- Active alerts and severity.
- Incident history and transition details.
- Manual refresh.
- Grafana dashboard links.
- System/Light/Dark theme.
- Notification preferences and permission state.

PWA requirements:

- Web app manifest and installable responsive layout.
- Service worker with versioned cache strategy.
- Do not cache authenticated API responses or incident data in a way that leaks between users.
- Push subscription registration, renewal and revocation.
- Deep links from push to the incident route.
- Visible stale/offline state and recovery after reconnect.
- Permission-denied and unsupported-browser states.
- Push is best-effort; missed events are recovered by fetching the authoritative incident history.

Mobile OS/browser behaviour, especially iOS Home Screen Web Push and notification sounds, must be validated on real devices. Do not promise arbitrary background audio playback.

## 8. Windows Tauri client

Tauri hosts the same compiled React application. The native shell must own Windows-specific functions:

- Status-aware system tray icon.
- Tray context menu with Open IT-Notifier, Open Grafana, Refresh and Exit.
- Hide-to-tray on window close.
- Explicit Exit that stops the desktop shell.
- Native Windows notifications for incident and source-health transitions.
- Critical, warning and optional recovery sound preferences.
- Optional startup with Windows.
- Secure device/session credential storage using Windows-protected facilities.
- Backend availability indicator and reconnect behaviour.
- Installer, upgrade, uninstall and user-data preservation.

The Tauri shell is a client, not a monitoring worker. Closing or exiting it must not stop the backend worker. If WSL2 is stopped, the shell should clearly show that monitoring is unavailable rather than silently presenting stale state as current.

Do not assume a Tauri notification plugin alone reproduces all current WPF behaviour. Prove tray lifecycle, notification registration, sound playback and packaged-app behaviour in a technical spike on Windows 11 before declaring parity.

## 9. Security

### Development baseline

- Bind API to loopback for Windows-local development.
- For mobile LAN testing, expose only the web/API origin through HTTPS and a narrowly scoped firewall rule.
- Keep Prometheus, Grafana, Loki, PostgreSQL and exporters private.
- Store secrets outside Git, in protected WSL2 files or a suitable secret store.
- Use separate read-only credentials for Prometheus/Grafana where supported.
- Redact tokens, authorization headers and sensitive endpoint details from logs.
- Validate URLs and prevent server-side request forgery by restricting configured monitoring endpoints to explicitly approved hosts/networks.
- Configure CORS to known origins only.
- Apply request validation, rate limits and security headers.

### Identity decision still open

The current WPF MVP is a single-user local application and does not define a cross-device identity model. Before exposing the service beyond loopback, select an authentication approach. Preferred direction is standards-based OIDC with Authorization Code + PKCE for browser/PWA and an appropriate native desktop flow for Tauri. Do not build a custom password/token system without a separate security review.

## 10. Notifications and delivery

Separate incident processing from delivery:

- Persist transition first.
- Create an outbox record in the same database transaction.
- Dispatch to SignalR, Windows native notifications and Web Push independently.
- Retry transient failures with bounded exponential backoff.
- Use idempotency keys to avoid duplicate delivery.
- Record provider acceptance separately from proof of display on the device.
- Respect user preferences, OS permissions, Focus/Do Not Disturb and browser restrictions.
- Keep notification text free of secrets.
- Provide explicit source-unavailable and source-recovered notification policy.

Windows sounds are played by the Tauri desktop host. Mobile sounds are controlled primarily by the operating system's notification settings/channels and cannot be guaranteed by a PWA.

## 11. Observability and operations

The backend must expose health/readiness checks and structured logs. Monitor:

- Worker heartbeat and last successful poll per source.
- Poll duration, failures and timeout counts.
- Active incident and transition counts.
- Outbox backlog, retry count and delivery errors.
- Database connectivity and migration version.
- SignalR connection counts.
- Push subscription failures.

Do not send credentials or full secret-bearing configuration to logs. Keep the existing Prometheus/Grafana/Loki stack as the monitoring platform for IT-Notifier itself when practical.

## 12. Migration phases and exit criteria

### Phase 0: Audit and specification
- [x] Record initial source-level WPF audit.
- [x] Record WSL2/Tauri/PWA direction.
- [ ] Confirm complete screen/settings inventory and run a fresh Windows build/test.
- [ ] Approve authentication, mobile LAN access and production hosting decisions.

### Phase 1: Extract domain and backend
- [ ] Move alert models, normalisation, deduplication and lifecycle processing into platform-neutral projects.
- [ ] Implement PostgreSQL schema and migrations.
- [ ] Implement Prometheus, Grafana, PostgreSQL, MySQL and SQL Server adapters.
- [ ] Implement API and separate Worker Service.
- [ ] Add integration tests for outages, baselines, duplicate sources, restart and idempotency.
- [ ] Demonstrate polling while all clients are closed.

### Phase 2: Web UI and PWA
- [ ] Recreate all WPF workflows in React.
- [ ] Add API and SignalR integration.
- [ ] Add PWA installability, offline/stale states and push subscription lifecycle.
- [ ] Validate Android and iOS on physical devices.

### Phase 3: Tauri Windows shell
- [ ] Embed the shared UI.
- [ ] Implement tray, hide-to-tray, Exit, notifications, sounds and startup.
- [ ] Validate packaged installer, upgrade, uninstall and credential storage.

### Phase 4: Data migration and hardening
- [ ] Dry-run and import SQLite history.
- [ ] Verify data and preferences.
- [ ] Test backup/restore, security, source outages, backend restarts and notification retries.
- [ ] Document WSL2 local mode and always-on deployment mode.

### Phase 5: Parallel run and cutover
- [ ] Compare WPF and new backend incident state.
- [ ] Prevent double polling/duplicate notifications during parallel operation.
- [ ] Obtain explicit acceptance for every parity item.
- [ ] Prove rollback and database preservation.
- [ ] Only then decide whether to retire WPF.

## 13. Decisions intentionally not made

These are not blockers for writing platform-neutral domain code, but must be decided before external/mobile deployment:

1. Production always-on host: VPS, dedicated Linux server or another always-on environment.
2. Authentication provider and user/account model.
3. HTTPS reverse proxy and mobile LAN access design for development.
4. Push delivery provider and VAPID key lifecycle.
5. Backup retention, recovery objectives and operational ownership.
6. Installer signing and release/update distribution.

## 14. Definition of done

The migration is complete only when all current WPF capabilities have an explicit destination, automated tests cover domain behaviour, OS-specific acceptance tests pass, SQLite history and preferences are preserved, mobile push limitations are documented, backend monitoring continues without connected clients, and rollback is proven. The WPF application remains supported until these conditions are met.
