# Backend design

**Status:** The private API, independent poller, ingress and restricted edge are running. GitHub device sign-in is active. The wider monitoring API remains a design target.<br>
**Runtime:** Node.js 26 Active LTS on Linux.  
**Language:** TypeScript.

## Local MVP-02

The [Node.js Worker](../backend/README.md) polls independently every 15 seconds, skips missed slots and serialises HTTP requests. Each request has a three-second timeout within a 12-second collection budget. The scheduler prevents overlapping cycles. A shutdown aborts outstanding requests. A persistence failure is reported without publishing uncommitted state or replaying a cycle immediately.

The Worker reads the enabled inventory, then calls GET `/api/v1/targets?state=active` once. Exact final `labels` match the configured job, instance with port and monitor_host. Discovery labels never substitute for final labels. Only the Worker receives the private `MONITOR_WINDOWS_GATEWAY` IPv4 label for Windows and Hyper-V. Missing or invalid configuration leaves those checks unresolved. All requests use local fixed destinations. Never derive URLs from labels.

| Environment | Service ID | Job or independent check | Evidence |
|---|---|---|---|
| Docker | docker-engine | docker | Scrape of the metrics endpoint only |
| Docker | mongodb-exporter | mongodb | Exporter scrape |
| Docker | mongodb | mongodb | `mongodb_up` measures MongoDB connectivity |
| Hyper-V | node-exporter | node | Exporter scrape |
| Hyper-V | mysql-exporter | mysql_destination | Exporter scrape |
| Hyper-V | mysql | mysql_destination | `mysql_up` measures MySQL connectivity |
| Windows | windows-exporter | windows | Exporter scrape |
| Windows | mssql-server | windows | Local `SELECT 1` through the Windows Exporter textfile collector |
| WSL 2 | node-exporter | wsl | Exporter scrape |
| WSL 2 | postgresql-exporter | postgres_destination | Exporter scrape |
| WSL 2 | postgresql | postgres_destination | `pg_up` measures exporter connectivity |
| WSL 2 | prometheus-api | GET `/-/ready` | HTTP 200 on loopback port 9090 |
| WSL 2 | grafana-api | GET `/api/health` | HTTP 200 with database ok on loopback port 3000 |

GET `/api/v1/query` uses fixed 75-second range vectors. Validate the newest raw sample against its actual scrape timestamp and final labels. Never promote an old sample when a fresh scrape omits the series. Pin each query to the successful target scrape and require one matching series at that timestamp. The [MySQL](https://github.com/prometheus/mysqld_exporter/blob/main/collector/exporter.go) and [MongoDB](https://github.com/percona/mongodb_exporter/blob/main/exporter/general_collector.go) connectivity gauges use the same binary rule as PostgreSQL. Failure of a metric query affects only the dependent check. The Prometheus source summarises the targets response. HTTP source availability describes receipt of a valid check response, including an explicit negative result.

The [SQL Server probe](OPERATIONS.md#sql-server-connectivity) requires a successful `windows_exporter_collector_success{collector="textfile"}`, `it_notifier_mssql_up` and `it_notifier_mssql_check_timestamp_seconds` from the same Windows scrape. Use the query completion time as the observation. Reject future results and results aged 75 seconds or more. Repeated scrapes cannot refresh a stopped probe. Service state and MSSQL performance counters alone provide no database conclusion. V2 coverage is independent of the frozen incident and resource preview inventories.

The repository matches all approved check keys and locks source and service rows before one conditional batch update. The entire write requires a complete eligible set and a newer cycle. Repeated samples preserve observation time. A read requires all 13 keys from one cycle. The application PostgreSQL instance also stores these observations. If it is inaccessible, the API may return 503 before any failure evidence can be saved.

See the [V2 contract](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md), [security controls](MVP-01-SECURITY.md) and [manual migration set](../backend/migrations/README.md). The running lab uses the dedicated `it_notifier` namespace. See [the activation record](OPERATIONS.md#lab-activation-record) for remaining gates.

## 1. Purpose

The backend moves status monitoring out of the client. It must continue polling the existing Prometheus and Grafana sources when the PWA is closed or no device is connected.

**Product scope:** the backend determines and provides health status for managed operating systems, all relevant services and system components expected to run on them, hosted systems, applications and APIs, and database engines. It records each target's status changes and triggers related notifications. The environment inventory must identify each relevant target and its health-check method. It does not provide raw metric series, detailed performance analytics, log analysis, tracing or general-purpose observability features.

The backend must reproduce the existing status and notification behaviour while supporting these target categories. Monitoring a registered service, application or API is in scope; arbitrary external endpoints, unrelated network devices and general-purpose telemetry integrations are not.

**PostgreSQL 18 on WSL 2 is the only database used for IT-Notifier application persistence.** MySQL on Hyper-V, MongoDB in Docker and Microsoft SQL Server on Windows 11 are monitoring-only targets. The API and Worker must not connect directly to those three databases. They obtain monitored state through Prometheus and Grafana APIs.

## 2. Technology baseline

| Concern | Choice | Reason |
|---|---|---|
| Runtime | Node.js 26 Active LTS | Supported LTS runtime on the reference date. Revalidate before implementation. |
| Language | TypeScript | One primary language across frontend and backend. |
| HTTP framework | Fastify | Lightweight, schema-friendly HTTP server with TypeScript support. |
| Validation | Zod or an equivalent schema validator | Validate environment variables and request payloads at runtime. |
| Database | PostgreSQL | Central source of truth shared by all PWA devices. |
| Database access | `pg` with explicit SQL migrations | Keeps SQL and transactions visible during the learning project. |
| Real-time | WebSocket | Push state changes to connected PWA clients. |
| Logging | Structured JSON logs | Supports troubleshooting without exposing secrets. |
| Tests | Vitest plus PostgreSQL integration tests | Unit-test domain rules and validate real database behaviour. |
| Process deployment | Docker Compose | Repeatable Linux deployment for API, Worker and PostgreSQL. |
| Optional scripts | Python only for a justified task | Python is not required by the main backend. |

Use npm workspaces for the initial monorepo unless a measured requirement justifies another package manager. Pin compatible dependencies and commit the lockfile.

## 3. Planned source structure

Create this structure when the first backend implementation begins. Do not add empty project folders only to make the tree look complete.

```text
backend/
├── package.json
├── package-lock.json
├── tsconfig.base.json
├── apps/
│   ├── api/
│   │   └── src/
│   │       ├── app.ts
│   │       ├── server.ts
│   │       ├── plugins/
│   │       ├── routes/
│   │       ├── auth/
│   │       └── realtime/
│   └── worker/
│       └── src/
│           ├── main.ts
│           ├── scheduler/
│           └── jobs/
├── packages/
│   ├── contracts/
│   │   └── src/
│   ├── domain/
│   │   └── src/
│   ├── application/
│   │   └── src/
│   └── infrastructure/
│       └── src/
│           ├── database/
│           ├── monitoring/
│           └── notifications/
└── tests/
    ├── integration/
    └── fixtures/

deploy/
├── compose.yml
└── env/
    └── .env.example
```

### Dependency direction

```mermaid
flowchart TB
  API[API application]
  WORKER[Worker application]
  APP[Application use cases]
  DOMAIN[Domain rules and entities]
  INFRA[Infrastructure adapters]
  CONTRACTS[Shared contracts]
  DB[(PostgreSQL)]
  SOURCES[Prometheus and Grafana]

  API --> APP
  WORKER --> APP
  APP --> DOMAIN
  APP --> CONTRACTS
  APP --> INFRA
  INFRA --> DB
  INFRA --> SOURCES
  API --> CONTRACTS
```

The Domain package must not import Fastify, PostgreSQL, Prometheus clients or browser code. The Worker and API call shared application use cases instead of implementing duplicate business rules.

## 4. Processes

### API process

Responsibilities:
- Expose authenticated REST endpoints.
- Validate and authorise every request.
- Return current operating-system, service, system, application, API and database status snapshots, status-change history and related notifications.
- Manage user/device preferences and push subscriptions.
- Provide WebSocket connections and publish persisted state changes.
- Expose liveness and readiness endpoints.
- Never expose internal Prometheus/Grafana credentials.

The API does not poll monitoring sources.

### Worker process

Responsibilities:
- Poll Prometheus and Grafana independently.
- Use the existing 15-second default polling interval as the initial compatibility target.
- Track source availability and last successful poll time separately from target status.
- Establish an initial baseline per source.
- Interpret the existing alert and metric signals for operating-system and database targets, and consume configured service-state checks and application/API health checks for registered targets.
- Keep the health of each service, application or API independent from the parent operating-system status. A child target failure must not automatically mark its host as down.
- Consolidate equivalent signals across sources.
- Determine `UP`, `DEGRADED`, `DOWN` or `UNKNOWN` for each target.
- Detect status changes and source-health transitions.
- Persist current status, status-change history and outbox events.
- Dispatch notification work with retries.
- Recover safely after process or host restart.

The Worker must operate when the API has no connected clients. The API and Worker may share application and infrastructure packages, but they must remain independently runnable processes.

## 5. Functional invariants

The following rules are inherited from the existing Notifier behaviour and must be covered by tests:

1. IT-Notifier monitors the status of registered operating systems, their services and system components, hosted applications and APIs, and database engines.
2. Raw metrics, source alerts and health-check responses are inputs to status evaluation. The PWA must not expose them as detailed telemetry features.
3. A Prometheus outage is not the same as every monitored target being down. A source API that is also a monitored target requires an independent health check to avoid circular evaluation.
4. A Grafana outage is tracked separately from a Prometheus outage.
5. A successful empty alert response means that the source is healthy and has no active alerts.
6. The first successful snapshot for each source establishes a baseline. Existing alerts must not generate a notification storm.
7. Equivalent status signals from Prometheus and Grafana must be deduplicated.
8. A monitored target status change creates one event.
9. Source unavailability must preserve the last known target status and must not create a false recovery.
10. Missing or stale values become `UNKNOWN`, not `DOWN`.
11. Client connectivity must not determine target status evaluation or persistence.
12. Notification delivery must not decide whether a target is healthy or unhealthy.

Keep current environment identifiers, target identifiers and Prometheus `monitor_host` labels stable. Each target must declare its type, parent environment and health-check method. The inventory must cover all relevant services, systems, applications and APIs expected to run in each managed environment. Keep child target status independent from the parent operating-system status. See [the PWA monitoring contract](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md).

## 6. PostgreSQL model

The applied MVP migration set contains exactly the first three tables below. Alerts and all subsequent entries belong to later releases.

| Table | Purpose |
|---|---|
| `monitoring_sources` | Prometheus/Grafana endpoint identity, enabled state and last-success state. Never store plaintext credentials in this table. |
| `environments` | Existing monitored environments and their stable identifiers. |
| `services` | Monitored targets displayed by the PWA. Keep the current table name initially for compatibility; records may represent an operating system, OS service, system, application, API or database. Include a stable target type, parent environment and configured health-check definition. The inventory must cover all relevant services, systems and APIs in each managed environment. |
| `alerts` | Latest known alert instances and deduplication identity. |
| `incidents` | Authoritative current incident records. |
| `incident_events` | Firing, escalation, resolution and source-health transitions. |
| `notification_preferences` | User-level event and channel preferences. |
| `push_subscriptions` | Device push endpoints and associated public-key material. Private subscription data must be protected. |
| `outbox_events` | Durable dispatch queue written transactionally with incident transitions. |

Requirements:
- Use primary keys, foreign keys, unique constraints and indexes that match actual query patterns.
- Store timestamps in UTC.
- Add a unique constraint for the logical alert/transition idempotency key.
- Use transactions for incident updates and outbox creation.
- Apply retention to history without deleting active incidents.
- Use versioned migrations and test both a fresh install and an upgrade.
- Keep database credentials out of the frontend and Git.

PostgreSQL is authoritative for the new system. Loki continues to retain Grafana alert-state history for its existing purpose.

## 7. Transactional processing and idempotency

Do not perform the sequence "write incident, then publish notification" as two unrelated operations.

For each state transition:
1. Begin a PostgreSQL transaction.
2. Insert or update the incident using a stable source-independent identity.
3. Insert the incident event with a unique idempotency key.
4. Insert an Outbox event for any notification or real-time publication work.
5. Commit the transaction.
6. A dispatcher claims pending Outbox records and attempts delivery.
7. Record attempts, provider response and final dispatch state.

If the Worker restarts after commit but before dispatch, the Outbox record remains available. If the same alert is received again, database constraints and domain idempotency prevent a duplicate transition.

If more than one Worker instance may run, use a database-backed claim/lease or advisory lock. Do not rely only on an in-memory mutex.

## 8. Proposed API surface

The public edge permits liveness, device start and poll, logout and the public read-only V2 four-environment snapshot. Readiness stays private. The broader routes and history below remain proposals.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health/live` | API process liveness. |
| GET | `/health/ready` | API and database readiness. |
| GET | `/api/v1/monitoring/snapshot` | Overall health, sources, environments and registered monitored targets (operating systems, services, systems, applications, APIs and databases). |
| GET | `/api/v1/alerts/active` | Current active alert list. |
| GET | `/api/v1/incidents` | Paginated incident history. |
| GET | `/api/v1/incidents/:id` | Incident details and transitions. |
| GET | `/api/v1/preferences` | Current user/device preferences. |
| PUT | `/api/v1/preferences` | Update allowed preferences. |
| POST | `/api/v1/push-subscriptions` | Register a push subscription where supported. |
| DELETE | `/api/v1/push-subscriptions/:id` | Revoke a device subscription. |
| GET | `/api/v1/realtime` | WebSocket upgrade endpoint, subject to final routing design. |

Use cursor or stable-key pagination for incident history. Apply authentication and authorisation before returning user data.

### Private access review

**[PROPOSED]** Before granting devices access to central incident history, compare server-side opaque sessions with signed JWTs using the [JOSE proposal](DECISIONS.md#adr-013-jose-for-web-push-and-future-private-access). Document how the API identifies the owner and device, checks each operation, expires access and revokes a lost device’s access. Retain opaque sessions unless a concrete need, such as independent verification by several services, justifies another model.

If signed JWTs are selected, follow [RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html#section-3). Use a maintained library, an explicit token type and a fixed list of permitted algorithms. Verify the signature, trusted issuer, intended audience and validity period before authorising a request. Reject credentials issued for another purpose, including VAPID tokens. Define revocation and key rotation independently of the delivery system.

Before adoption, demonstrate that an authorised device can read only its permitted records. Test expiry, logout, device revocation and denial of unauthorised operations. For signed tokens, also test incorrect issuer, audience, type or algorithm, invalid signatures and the transition from active to retired keys.

## 9. Real-time events

The WebSocket channel may publish events such as:

- `monitoring.snapshot.updated`
- `monitoring.source.health_changed`
- `incident.created`
- `incident.severity_changed`
- `incident.resolved`

Events must be published only after the database transaction commits. On reconnect, the PWA must fetch the authoritative snapshot and history rather than assuming that every event was received.

Do not use WebSocket delivery as the only persistence mechanism.

## 10. Notification delivery

The backend persists incidents first and dispatches notifications separately. Web Push is best-effort and must support subscription revocation, bounded retries and delivery-attempt records.

Platform rules:
- iOS Web Push requires a supported iOS/iPadOS version, Home Screen installation and explicit user permission.
- Android delivery depends on browser support, notification permission and OS settings.
- Windows browser notifications are not equivalent to a native system-tray application.
- Do not promise arbitrary background audio playback from a PWA.
- The central incident history remains authoritative if a notification is missed.

See [NOTIFICATIONS.md](NOTIFICATIONS.md).

## 11. Linux deployment

For continuous operation the target is an always-on Linux host. The current liveness listener runs under WSL 2.

Docker Compose is the recommended arrangement:
- Reserve a dedicated loopback port for the API. Port 3000 already belongs to Grafana.
- Worker container has no public port.
- PostgreSQL container has no published host port and is reachable only on the private Compose network.
- Persistent PostgreSQL volume stores the database.
- Health checks control startup order but application retry logic is still required.

The [Cloudflare Tunnel runbook](CLOUDFLARE-TUNNEL.md) describes the current user services. The launcher imports the compiled Fastify app, injects a disabled readiness probe, binds `127.0.0.1:41827` and rejects everything except the allowed liveness request before route handling. It starts neither the database runtime nor the monitoring Worker. Keep the connector token out of the API environment.

Do not deploy this backend inside a laptop or WSL2 environment that routinely suspends if continuous monitoring is required.

## 12. Configuration and secrets

The backend will use a server-side `.env` or protected secret source. Provide only placeholders in `.env.example`.

Possible non-secret configuration:
- API listen port.
- PostgreSQL host/database/user names, where the actual password comes from a protected secret.
- Prometheus and Grafana base URLs.
- Poll interval.
- History retention.
- Public application origin.
- Log level.

Secret configuration:
- Database password.
- Prometheus/Grafana credentials, if required.
- Authentication signing keys or OIDC client secrets, depending on the selected model.
- Web Push private key.
- Cloudflare Tunnel token, restricted to the connector token file.

Never use `VITE_*` for backend secrets. Vite embeds such values in public JavaScript bundles.

## 13. Testing strategy

Unit tests:
- Operating-system status evaluation.
- Windows service and Linux systemd service status evaluation.
- Application and API health-check outcomes.
- Database engine status evaluation.
- Parent/child target status independence.
- Initial source baseline.
- Empty healthy source response.
- Source outage and recovery.
- Cross-source deduplication.
- Severity escalation.
- Incident recovery.
- Stale data and unknown states.
- Notification preference evaluation.
- Idempotent reprocessing.

Integration tests:
- PostgreSQL migrations on a clean database.
- Transactional incident + Outbox commit.
- Unique constraints under duplicate events.
- Worker restart after commit.
- API authentication and CORS.
- Pagination and filtering.
- WebSocket reconnect and snapshot refresh.

End-to-end tests:
- Controlled alert firing and recovery from the existing monitoring stack.
- API continues when the PWA is closed.
- API/Worker restart does not lose incidents or duplicate transitions.
- PWA on Windows, iPhone and Android uses the same API state.
- Push limitations are recorded per tested platform.

## 14. Scope control

Do not add:
- Arbitrary external endpoint monitoring or unrelated network-device monitoring.
- SNMP discovery, generic port scanning or unrestricted black-box probing. Targeted health checks for registered APIs and applications are in scope.
- New database engines or a second monitoring platform.
- New alert thresholds or monitoring products.
- A native Windows desktop shell.
- A second monitoring engine in the PWA.

Changes that add new target categories beyond operating systems, hosted services/systems/applications/APIs and database engines require a separate user decision and an update to the feature inventory and decision log.
