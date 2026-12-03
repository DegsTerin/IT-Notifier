# Backend foundation

**Status:** functional .NET 10 monitoring API and Worker foundation. Backend deployment packaging is in progress. The WPF application remains unchanged and is not yet retired.

## Projects

- `ITNotifier.Domain`: platform-neutral alert contracts, severity normalisation and incident lifecycle rules.
- `ITNotifier.Application`: monitoring-source and incident-processing ports.
- `ITNotifier.Infrastructure`: Prometheus/Grafana adapters, PostgreSQL persistence, migrations, notification outbox, encrypted push subscriptions, account notification preferences and delivery pipeline.
- `ITNotifier.Api`: ASP.NET Core API with health checks, dashboard read models, OIDC/JWT validation, CORS and push-subscription/preferences endpoints.
- `ITNotifier.Worker`: independent monitoring and notification-delivery host. It polls Prometheus/Grafana, persists transitions and dispatches Web Push when configured.

## Extracted lifecycle behaviour

`AlertLifecycleProcessor` is a pure, persistence-independent extraction of the current WPF `AlertStore.ApplySnapshots` transition rules:

- Per-source baseline establishment without replaying existing alerts.
- Aggregation/deduplication by fingerprint across sources.
- Critical/Warning/Information severity precedence.
- Pending, Firing, Escalated and Resolved transitions.
- Suppressed new alerts remain active but do not emit a transition.
- Unavailable sources retain their last-known source alerts.
- A newly observed source establishes its own baseline without replaying alerts already tracked through another source.

The processor receives and returns explicit state. The PostgreSQL repository persists source state and emitted transitions transactionally. The WPF SQLite database is not yet imported into PostgreSQL.

## Current parity boundary

The WPF application remains the existing Windows desktop product. The new backend now owns its own polling, PostgreSQL incident state and Web Push pipeline. WPF tray integration, native notification parity and SQLite history import remain outstanding.

Domain tests cover baseline, cross-source deduplication, escalation, recovery, source outage, Pending-to-Firing, suppression and late source baselining. The existing WPF tests remain unchanged.

## Local build

From the repository root, with the .NET 10 SDK installed:

```bash
dotnet build src/ITNotifier.Api/ITNotifier.Api.csproj --configuration Release
dotnet build src/ITNotifier.Worker/ITNotifier.Worker.csproj --configuration Release
dotnet test tests/ITNotifier.Domain.Tests/ITNotifier.Domain.Tests.csproj --configuration Release
```

PostgreSQL, Npgsql, OIDC/JWT validation and the WebPush library are now part of the backend. SignalR and Windows Tauri integration remain future increments.

## Transition idempotency

Each emitted transition receives a deterministic SHA-256 key derived from the alert fingerprint, transition type and UTC occurrence instant. The application layer must create the occurrence instant once for a processing attempt and reuse it when retrying that same transaction. PostgreSQL must enforce a unique constraint on this key when durable transition storage is introduced. The key prevents duplicate persistence for retries of the same logical processing operation; it does not replace transaction boundaries or source-level deduplication.

## Monitoring source adapters

The Worker registers independent Prometheus and Grafana implementations of `IMonitoringSource`.

- Prometheus reads `GET /api/v1/alerts`.
- Grafana reads `GET /api/alertmanager/grafana/api/v2/alerts`.
- Both adapters preserve source availability separately from alert state.
- HTTP errors, timeouts and invalid payloads return an unavailable source snapshot. They do not return a successful empty snapshot.
- Caller-requested cancellation is propagated.
- Grafana authentication uses a backend-only bearer token. It is never sent to the browser or written to logs.
- Alert fingerprinting and severity normalisation preserve the current WPF rules.

Configure the Worker through environment variables or a protected configuration provider:

| Setting | Default |
|---|---|
| `Monitoring__Prometheus__BaseUrl` | `http://127.0.0.1:9090/` |
| `Monitoring__Grafana__BaseUrl` | `http://127.0.0.1:3000/` |
| `Monitoring__Grafana__BearerToken` | Required for Grafana polling |

Do not commit bearer tokens or production endpoints containing credentials. The adapters are registered but polling remains disabled until the transactional processing and persistence pipeline is ready.


## PostgreSQL incident persistence

The Worker can now persist alert-processing state and incident transitions transactionally.

- One PostgreSQL JSONB state row stores per-source alerts and baseline metadata.
- A transaction-scoped advisory lock serialises processing across Worker replicas.
- The state update and transition inserts commit in the same transaction.
- Transition keys have a unique constraint. Duplicate inserts are ignored.
- Source outages retain the last-known source alerts because the domain processor receives the persisted state.
- The migration creates the state table, transition history table and query indexes.
- The Worker applies the idempotent embedded migrations at startup when a database connection is configured.

Configure the database through a protected connection string:

```text
ConnectionStrings__ITNotifier=Host=127.0.0.1;Port=5432;Database=it_notifier;Username=it_notifier;Password=<secret>
```

Set the connection string in the WSL2 environment or secret store. Do not commit it to the repository. Use a dedicated PostgreSQL role with only the permissions required by the application.

The processing port requires the caller to supply `occurredAt` once. Reuse that timestamp when retrying the same processing operation so deterministic transition keys remain stable.

The Worker starts its monitoring loop only when a PostgreSQL connection string is configured and all migrations complete successfully. It polls Prometheus and Grafana independently, then applies their snapshots in one transactional lifecycle operation. The default polling interval is 15 seconds and the accepted range is 5 to 300 seconds. Configure it with `Monitoring__PollIntervalSeconds`.

The latest source availability, last attempt, last successful poll and last error are persisted separately from incident state. A source outage does not clear its last-known alerts or overwrite its last successful poll time. Run one Worker instance only until distributed polling ownership is implemented. SignalR and SQLite import remain separate increments. The Tauri Windows shell reuses the shared PWA frontend; native notifications are available while the desktop process is running.


## Monitoring API and push endpoints

The API reads a consistent dashboard snapshot from PostgreSQL.

| Endpoint | Purpose |
|---|---|
| `GET /health/live` | Process liveness |
| `GET /health/ready` | Database and schema readiness |
| `GET /api/v1/monitoring/snapshot` | Dashboard metrics, source health, active alerts and recent events |
| `GET /api/v1/alerts` | Current aggregated alerts |
| `GET /api/v1/incidents?limit=50` | Recent incident transitions. Limit is bounded to 1–200 |
| `GET /api/v1/sources` | Last-known source availability and polling timestamps |
| `GET /api/v1/push/config` | Web Push enabled state and public VAPID key |
| `GET /api/v1/push/subscriptions` | Current account's registered device count |
| `POST /api/v1/push/subscriptions` | Register or update the current device subscription |
| `DELETE /api/v1/push/subscriptions` | Revoke the current device subscription |
| `GET /api/v1/push/preferences` | Read account-wide notification filters |
| `PUT /api/v1/push/preferences` | Update account-wide notification filters |

The dashboard snapshot uses a PostgreSQL repeatable-read transaction. It aggregates alerts by fingerprint and combines duplicate source records. Overall health is derived from source availability and unsuppressed alert severity. The API does not fabricate environment or host metrics that are not yet collected by the backend.

The API applies the idempotent database migrations at startup. It requires the same `ConnectionStrings__ITNotifier` setting as the Worker.

The API defaults to `http://127.0.0.1:5080` for local Development. Outside Development, authentication must be enabled. Non-loopback bindings must use HTTPS. CORS accepts exact configured origins and the required API methods/headers. The WSL2 Docker deployment template binds HTTPS on port 5443 and publishes it to loopback by default.

For local PWA development, configure `Api__AllowedOrigins` with the exact Vite origins, separated by semicolons:

```text
Api__AllowedOrigins=http://localhost:5173;http://127.0.0.1:5173
```

No CORS origins are allowed by default. CORS is not authentication. Configure the GitHub Pages Actions variables `VITE_API_BASE_URL`, `VITE_OIDC_AUTHORITY`, `VITE_OIDC_CLIENT_ID` and `VITE_OIDC_SCOPE` before deploying a connected PWA.


## Prometheus environment and service inventory

The Worker also polls Prometheus target metadata independently from alert polling.

- GET /api/v1/targets?state=active supplies active scrape targets.
- GET /api/v1/query?query=pg_up supplies PostgreSQL reachability.
- GET /api/v1/query?query=mysql_up supplies MySQL reachability.
- Only targets with the documented monitor_host label are grouped into environments.
- The optional monitor_service label overrides the default service name derived from the Prometheus job label.
- PostgreSQL and MySQL database health remain separate from exporter health. A missing database metric is displayed as UNKNOWN, not DOWN.
- The existing WPF grouping rules for Hyper-V, WSL2 and Windows are preserved in the backend parser.
- Inventory status, last attempt, last successful poll and error are stored separately from alert state.
- An unsuccessful inventory poll updates source health but retains the last successful environment payload.

The dashboard snapshot now includes inventory, with environment and service counts, status and freshness metadata. The PWA renders these values in the Infrastructure footprint section. It does not invent environment counts while the first successful inventory poll is pending.

The Worker uses the same Monitoring__Prometheus__BaseUrl setting as the Prometheus alert adapter. No additional credentials are required for the Prometheus targets and instant-query endpoints.


## Microsoft SQL Server service monitoring

The Worker monitors the Windows SQL Server Database Engine service (MSSQLSERVER) through the Prometheus metric `windows_service_state{service="MSSQLSERVER",state="running"}`.

- A value of 1 means the service is running.
- A value of 0 creates a Critical incident and records the service as DOWN.
- A missing or invalid metric marks the source and service state as UNKNOWN. It is never interpreted as healthy.
- The Windows environment inventory includes the Microsoft SQL Server service when the Windows target or service metric is available.

This preserves the existing WPF behaviour and sends SQL Server transitions through the same incident lifecycle and PostgreSQL event history as Prometheus and Grafana alerts.


## Source availability transitions

The Worker records source availability transitions separately from alert incidents.

- A transition from an established available state to unavailable creates an Unavailable event with Warning severity.
- A transition from unavailable to available creates a Recovered event with Information severity, but only when the source had a prior successful poll.
- The first observed source state is a baseline. An initial failure and its first subsequent success do not create false outage/recovery events.
- Source transitions are persisted in the same transaction as source poll state and incident processing.
- Event keys are deterministic and unique, so retries do not duplicate history.
- The dashboard API exposes recent source health events separately from incident transitions.

These events are persisted and logged. They also enter the transactional notification outbox for Web Push delivery when VAPID configuration and device subscriptions are available.


## Web Push notifications

The API and Worker support Web Push with VAPID. Configure `WebPush:PublicKey`, `WebPush:PrivateKey`, `WebPush:Subject` and `WebPush:SubscriptionEncryptionKey` in both processes. The encryption key must be Base64 for exactly 32 random bytes and must be identical in the API and Worker.

The API stores subscriptions by OIDC subject and encrypts endpoint and key material with AES-256-GCM. The monitoring transaction writes incident/source events to the notification outbox. The Worker expands each event into per-device deliveries, retries transient failures up to 12 times and removes expired subscriptions after HTTP 404/410 responses.

See [notification requirements](../docs/NOTIFICATIONS.md) and [security and access](../docs/SECURITY-AND-ACCESS.md) before deployment.


Push notification filters are stored per OIDC subject in `push_notification_preferences`. The API derives the owner from the authenticated identity. The Worker applies severity, incident-recovery and source-health filters when creating per-device delivery rows. Missing preference rows use all-enabled defaults.


## WSL2 Docker deployment

The repository includes Dockerfiles for the API and Worker, a Docker Compose stack with PostgreSQL, a non-secret `.env.example` and a deployment guide.

Follow [the WSL2 backend deployment guide](../docs/deployment/wsl2-backend.md). The deployment template keeps PostgreSQL on the private Compose network, publishes the API on loopback by default and requires HTTPS plus OIDC authentication. It does not expose Prometheus or Grafana.

The Compose stack is a deployment template. Validate the certificate, OIDC issuer, CORS origin and WSL-to-monitoring network path before enabling remote clients.
