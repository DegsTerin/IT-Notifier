# Monitoring snapshot contract V2

The edge implementation enforces this contract. Fastify handles GitHub Device Flow. The client covers the 13 registered services in four environments and a separate Grafana Loki readiness check. The edge and PWA require schema version 2 on the existing v1 route. All calls use the configured HTTPS Worker origin, no query parameters, no cookies, no redirects and no request body. The public base URL is the only Vite setting. See [security and sessions](../../../docs/MVP-01-SECURITY.md).

## Routes

**[VALIDATED]** The [custom Worker domain](../../../docs/CUSTOM-DOMAINS.md) serves only the two GETs below and their preflights. The new PWA origin also has read-only access on the original Worker. The three legacy POSTs remain restricted to the original workers.dev host and GitHub Pages origin. No login is required by the dashboard.

| Method and path | Request | Success |
|---|---|---|
| GET `/health/live` | No session | 200 with JSON status `live`. Independent of monitoring. |
| POST `/api/v1/auth/device/start` | No session | 200 with `transaction`, `userCode`, `verificationUri`, `interval` and `expiresAt` |
| POST `/api/v1/auth/device/poll` | Transaction as Bearer | 202 with next `interval` or 200 with `session` and `expiresAt` |
| POST `/api/v1/auth/logout` | Session as Bearer | 204 with no body |
| GET `/api/v1/monitoring/snapshot` | **No session — public, read-only** | 200 with a V2 snapshot, at most 16 KiB |

The snapshot endpoint is **public, unauthenticated and read-only**. No `Authorization: Bearer` header is required, and none is forwarded to the upstream API. Device polling requires a transaction handle. Logout requires a session handle. The dashboard calls neither route. `device/start` remains public to allow initiating authentication.

Send the transient handle only in `Authorization: Bearer <handle>`. Intervals are seconds and authentication deadlines are Unix milliseconds. Show only the user code and https://github.com/login/device during authorisation. The public read requires neither handle.

Responses are non-cacheable. Handle 401 for invalid or expired credentials, 403 for rejected identity or origin, 404 for unpublished routes, 429 for throttling and 503 for dependency or snapshot failures. Treat all other failures as unavailable. A successful snapshot can report an unavailable Prometheus source. The browser must never query monitoring services directly.

## Response fields

- `schemaVersion` is 2. `generatedAt` is the UTC projection time. `checkedAt` is the common Worker evaluation time, null before the first write. Timestamps use ISO 8601 UTC with milliseconds.
- `sources` contains `prometheus` (targets request), `prometheus-health` and `grafana-health` (independent API responses). Each carries `availability` (AVAILABLE, UNAVAILABLE or UNKNOWN), nullable `lastSuccessAt` and nullable `errorCode`. Receiving a valid negative health response is distinct from losing the source.
- `environments` contains `docker-desktop`, `ubuntu-hyperv`, `windows-notebook` and `ubuntu-wsl2`. Each carries its fixed `monitorHost`, UNKNOWN host status, `targetCount`, `directCount`, `healthyTargetCount` and `services`. The denominators are 3, 3, 2 and 5 respectively. Direct coverage counts configured methods, even when a current result is missing.
- Each service has `id`, `name`, `targetType`, `sourceId`, `coverage` (DIRECT or INDIRECT), `status`, `lastKnownStatus`, `isAvailable`, `observedAt`, `checkedAt`, `freshness` and `errorCode`. The environment and service ID form the identity. Array positions and names never identify a target. `isAvailable` means a conclusion was possible, including DOWN.
- Only direct, conclusive observations advance `observedAt` and `lastKnownStatus`. The assessment time may advance independently. The edge and client reject malformed dates, duplicate or missing keys, invalid source associations and inconsistent counts. They discard arbitrary extra fields and never expose raw diagnostics.

## Interpretation and privacy

| Evidence | Service state |
|---|---|
| Recent healthy scrape, positive connectivity sample or successful HTTP health check | UP |
| Failed scrape of a registered endpoint | DOWN for that endpoint with SCRAPE_FAILED |
| Confirmed negative HTTP health or database connectivity check | DOWN with HEALTH_FAILED or CONNECTION_FAILED |
| Failed exporter dependency, unconfirmed database series or unsuccessful collector | UNKNOWN with DEPENDENCY_FAILED, SIGNAL_UNVERIFIED or COLLECTOR_FAILED |
| Missing, ambiguous, malformed or unavailable evidence | UNKNOWN with a sanitised reason |
| Targets API failure | Prometheus source unavailable and dependent checks UNKNOWN. Independent HTTP checks continue. |
| Prometheus evidence aged at least 75 seconds or local HTTP evidence aged at least 45 seconds | UNKNOWN and STALE |
| Cycle age at least 45 seconds | All checks UNKNOWN with WORKER_STALE |

Freshness is CURRENT, MISSING or STALE. DEGRADED is reserved for explicit approved rules. The visible dashboard requests a snapshot on opening, on return and 15 seconds after each completed poll. Manual refresh cancels the previous request. Requests time out after five seconds. Failed or invalid responses clear the displayed observations. Hiding the page stops polling and clears the snapshot.

## Data staleness

Fastify computes staleness when presenting the stored cycle. The edge and client verify freshness against the response generation time. When the cycle age reaches 45 seconds, all services are reported as UNKNOWN with `WORKER_STALE`. Individual service evidence older than its lifetime (45s for API targets, 75s for exporters) is reported as STALE. The client displays `UNKNOWN` for stale data and does not recalculate freshness between polls.

The [coverage matrix](../../../docs/BACKEND.md#local-mvp-02) lists all 13 direct methods. The edge and browser also accept the [earlier example](monitoring-snapshot.example.json) with ten direct methods and three indirect UNKNOWN database rows during rollout. Mixed coverage profiles are invalid. The SQL Server observation uses the local query completion time, which can precede the exporter scrape. The two identically named Linux Exporters must never share an observation. Alert collection and host-level conclusions remain outside this snapshot.

## Display names

The dashboard uses **Windows Server 2025** and **Microsoft SQL Server 2025** as display aliases. Database product names are catalogue labels. Do not publish additional patch versions from local inventories.

Keep the V2 values `Windows 11 - Notebook`, `Microsoft SQL Server`, `windows-notebook` and `mssql-server` unchanged. Renaming a label must not create an alert, discard browser records or change source matching. The Hyper-V guest is used on demand. Its observed scrape results remain visible while it is switched off.

## Browser status journal

**[VALIDATED]** The client derives a local journal from the sanitised V2 projection. It uses environment and service IDs, with a separate identity for each source. A repeated cycle can expire evidence without creating another log entry. Missing or indirect evidence cannot create or resolve a failure. A source outage preserves the last confirmed state of the affected checks.

The public PWA keeps up to 100 changes and 20 collection cycles in memory for the lifetime of the page. Each tab has its own history. A first observation is silent. A reload or new page starts with a fresh baseline. Notification references link accepted display requests to the leading change in each cycle. They cannot establish delivery to a person.

The [local preview](../README.md#live-status-preview) at the exact origin `http://127.0.0.1:4175` may persist this bounded journal and up to 100 notice references. Its two same-origin GETs return public data only. This development exception never applies to private incident or device records.

The separate [Loki preview](../README.md#grafana-loki-readiness) at `http://127.0.0.1:4176` keeps history in memory. Its server validates V2 before appending a local `loki` observation alongside the projection. The browser validates V2 independently and only this exact origin can use the extra observation. The public PWA ignores this local field.

The private bridge can attach an optional top-level `lokiReadiness` object on the same GET. The edge and PWA project only `checkedAt`, `observedAt` and `status`. The cycle must match the V2 snapshot. Observation time must fall between that cycle and the current time. The PWA accepts the extension only from the two configured IT-Notifier Worker origins. It adds the `ubuntu-wsl2/loki` row after validating the original 13 rows. The WSL 2 display denominator is six. Without a valid reading, the row stays UNKNOWN and contributes no direct coverage. The existing routes, three source identities and persistent inventory stay unchanged.

The probe uses a fixed loopback GET to port 3100 at `/ready`. It shares one result per cycle and accepts a plain-text `ready` response with HTTP 200 as UP. HTTP 503 or a refused connection to the local listener means DOWN. Timeouts, other failures, unexpected payloads and mismatched or expired evidence yield UNKNOWN. A 45-second freshness limit applies. Unknown evidence cannot open or resolve a service incident. The bridge and preview share the same probe implementation.

Public pages never read, write or synchronise an operational journal through browser storage. Only non-sensitive preferences persist. The service worker caches static assets. Monitoring requests use `no-store`. There is no public history or log endpoint.

**[PENDING]** Retain the existing V2 projection during the transition to an aggregate-only public view. Keep snapshot interpretation separate from storage. Future persistent operational history will come from PostgreSQL through the private API for authorised devices.

## Product scope beyond MVP-02

The snapshot represents the health status of registered operating-system, service, system, application, API and database targets. It must not return raw time-series samples, performance statistics, PromQL query results, log records or exporter internals.

The approved target categories are:

| Target type | Meaning |
|---|---|
| `operating_system` | Windows or Linux operating-system instance. |
| `system_service` | Windows service, Linux systemd unit or equivalent managed service. |
| `system` | System component hosted on a managed environment. |
| `application` | Application hosted on a managed environment. |
| `api` | API hosted on a managed environment and checked through a health endpoint or equivalent method. |
| `database` | Database engine or instance. |

The inventory must cover all relevant services, systems, applications and APIs expected to run in each managed environment. Each must have a stable target identifier, declared target type and appropriate health check. This decision does not imply automatic discovery of every process.

The initial environment inventory is:

| Environment | `monitor_host` | Target inventory |
|---|---|---|
| Hyper-V | `Ubuntu Server - Hyper-V` | Ubuntu Server 24.04.5 OS; registered systemd services, systems, applications and APIs; MySQL 8.4.13 database |
| WSL 2 | `Ubuntu 24.04 - WSL2` | Ubuntu 24.04.5 OS; registered systemd services, Prometheus/Grafana/Loki services and APIs, other applications/APIs; PostgreSQL 18.7 database |
| Windows | `Windows 11 - Notebook` | Windows 11 OS; registered Windows services, applications and APIs; Microsoft SQL Server 2025 database |
| Docker Desktop | `Docker Desktop` | MongoDB 8 database; registered containerised applications/APIs and Docker Desktop/Engine service when configured. Docker's internal Linux OS is not an automatic target. |

Node Exporter, Windows Exporter, PostgreSQL Exporter, MySQL Exporter and MongoDB Exporter can be registered as service targets because they run as services. Prometheus API and Grafana API can be registered as API targets. Their status must be checked independently from the monitoring data they provide. They are not automatically considered targets merely because another target uses them.
