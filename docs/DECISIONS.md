# IT-Notifier architecture decision log

**Last updated:** 9 December 2026.

This log records the approved product and architecture decisions. A planned component is not considered implemented until code, tests and deployment evidence exist.

## ADR-001: PWA is the only planned user interface

- **Date:** 4 December 2026
- **Status:** Accepted
- **Context:** The previous implementation used a Windows WPF client. The project now prioritises a cross-platform application and full-stack TypeScript learning.
- **Decision:** React + TypeScript PWA is the only planned client. It will run in browsers and may be installed on supported Windows, iOS and Android platforms.
- **Consequences:** No new WPF or Tauri desktop application will be developed. Browser and PWA platform limitations must be documented and tested. Native tray behaviour is not a requirement of the new product.

## ADR-002: Archive the existing WPF implementation

- **Date:** 4 December 2026
- **Status:** Accepted
- **Decision:** Move the maintained WPF application, shared C# core, tests, Windows CI workflow and WPF validation records under `archive/wpf/`.
- **Consequences:** The archived source remains available as historical reference and as evidence of existing behaviour. It is not part of active builds or product development. Archiving the code does not mean that the new PWA/backend has already achieved feature parity.

## ADR-003: Node.js and TypeScript are the backend platform

- **Date:** 4 December 2026
- **Status:** Accepted
- **Decision:** Implement the backend in TypeScript on Node.js, running on Linux. Use a separate API process and monitoring Worker. Python is optional and must only be added for a specific, justified task.
- **Consequences:** Previous ASP.NET Core/.NET backend proposals and PRs are superseded. Do not merge them as-is. Reuse behaviour, requirements and useful test cases, not the old runtime architecture.
- **Initial technology baseline:** Node.js 26 Active LTS, Fastify, PostgreSQL, SQL migrations, WebSocket, Vitest and Docker Compose. Revalidate supported releases before implementation.

## ADR-004: GitHub Pages remains the frontend host

- **Date:** 4 December 2026
- **Status:** Accepted
- **Decision:** Keep the PWA hosted at `https://degsterin.github.io/IT-Notifier/`. GitHub Actions builds and deploys only the static frontend.
- **Consequences:** The backend is not deployed to GitHub Pages. The public API URL is supplied at frontend build time through `VITE_API_BASE_URL`. This variable is public and cannot contain secrets.

## ADR-005: Backend runs on an always-on local Linux server

- **Date:** 4 December 2026
- **Status:** Accepted
- **Decision:** Run the Node.js API, Worker and PostgreSQL on a local Linux server that remains powered on and connected.
- **Consequences:** Monitoring stops if that Linux host is powered off, suspended or disconnected. WSL2 on a laptop is not the preferred permanent host if the machine sleeps or shuts down.

## ADR-006: Stable HTTPS liveness through Cloudflare Tunnel

> **Review needed.** The historical decision below specifies liveness only. The [implemented contract](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md) now includes a public status projection and device flow. Confirm the intended exposure with the operator before release and record a superseding decision. See the [audit](AUDIT.md).

- **Date** 4 December 2026, revised 21 December 2026.
- **Status** Accepted. This supersedes the temporary public hostname decision.
- **Decision** Use the `it-notifier-api` Cloudflare Worker on `workers.dev`. Its VPC Service connects through the private named tunnel `it-notifier` to `127.0.0.1:41827`. Allow only the Pages request for `GET /health/live`.
- **Cost** No purchased domain or paid upgrade is required for this configuration. Workers Free quotas apply. Reassess [VPC pricing](https://developers.cloudflare.com/workers-vpc/platform/pricing/) before beta ends.
- **Consequences** The public origin survives connector restarts. WSL availability still matters. Keep the tunnel outbound-only and require authentication before adding any data routes. Changes to the public origin require a matching PWA allow-list, `VITE_API_BASE_URL` and Pages build. See the [runbook](CLOUDFLARE-TUNNEL.md).

## ADR-007: PostgreSQL is the central source of truth

- **Date:** 4 December 2026
- **Status:** Accepted
- **Decision:** Use PostgreSQL 18 on WSL 2 as the sole application database for incident records, state transitions, source health, preferences, push subscriptions and notification delivery state.
- **Consequences:** The PWA does not access the database directly. API and Worker are the only application components that access PostgreSQL for application persistence. MySQL on Hyper-V, MongoDB in Docker and Microsoft SQL Server 2025 on Windows 11 are monitoring-only targets. The backend must not connect directly to those three engines. Existing WPF SQLite history may be imported after a tested mapping and reconciliation plan is approved.

## ADR-008: Preserve the existing monitoring behaviour and source platform

- **Date:** 4 December 2026
- **Status:** Accepted; target coverage clarified by ADR-012
- **Decision:** The new backend must preserve the monitoring and alert behaviour already present in the maintained WPF MVP and continue using the existing Prometheus/Grafana/Loki platform as the initial source infrastructure. The product target inventory includes operating systems, services and system components, hosted applications and APIs, and database engines, as clarified by ADR-012.
- **Consequences:** Prometheus and Grafana remain the existing source APIs. Loki retains its current role for Grafana alert-state history. Supporting the additional service, application and API target categories does not authorise a second monitoring platform, generic observability features or arbitrary external endpoint monitoring.

## ADR-009: WebSocket is the real-time transport

- **Date:** 4 December 2026
- **Status:** Accepted as the target transport
- **Decision:** Use WebSocket for live PWA updates, with REST snapshots/history as the authoritative recovery path.
- **Consequences:** The PWA must fetch a fresh snapshot after reconnecting. WebSocket delivery must not be the only place an incident is stored. The public Worker accepts the five REST routes. Any future WebSocket route requires authentication and end-to-end validation.

## ADR-010: PostgreSQL is the only application database; other database engines are monitoring targets

- **Date:** 9 December 2026
- **Status:** Accepted
- **Context:** The lab contains PostgreSQL on WSL 2, MySQL on Hyper-V, MongoDB 8 in Docker and Microsoft SQL Server 2025 on Windows 11. These engines have different operational roles.
- **Decision:** PostgreSQL 18 on WSL 2 is the only database used by the IT-Notifier API and Worker for application persistence. MySQL, MongoDB and SQL Server are independent monitoring-only targets.
- **Consequences:**
  - The API and Worker persist all IT-Notifier application data in PostgreSQL.
  - The PWA accesses application data only through the backend API.
  - Prometheus exporters/collectors expose metrics from monitored databases.
  - The Worker reads Prometheus and Grafana APIs. It does not connect directly to MySQL, MongoDB or SQL Server.
  - Monitoring credentials remain separate and least-privileged.
  - The MongoDB Exporter and Prometheus/Grafana integration were subsequently validated end to end when Docker Desktop was running. Current availability depends on Docker Desktop. The Windows Exporter MSSQL collector path still requires validation.
  - See [Database topology and responsibilities](DATABASE-TOPOLOGY.md).

## ADR-011: IT-Notifier reports operating-system and database status only

- **Date:** 9 December 2026
- **Status:** Superseded by ADR-012
- **Context:** The lab contains a full Prometheus/Grafana/Loki toolchain. Those tools can collect and display more telemetry than the IT-Notifier application needs.
- **Decision:** The initial scope was recorded as health status for supported operating systems and database engines only. This decision is retained as historical context and is superseded by ADR-012, which clarifies the full target scope.
- **Historical consequences:**
  - Operating-system exporters and database exporters remain separate collection inputs.
  - Prometheus metrics and existing alert rules may be used internally to determine target status.
  - The PWA and API expose status information, not raw time series, detailed performance dashboards, log analysis, tracing or capacity-planning features.
  - Grafana and Loki remain supporting infrastructure and external operator tools. They are not expanded into detailed telemetry features in IT-Notifier.
  - The supported status values remain `UP`, `DEGRADED`, `DOWN` and `UNKNOWN`.

## ADR-012: Monitor operating systems, hosted components, APIs and databases

- **Date:** 9 December 2026
- **Status:** Accepted
- **Context:** The status-only scope in ADR-011 was too narrow. IT-Notifier must cover operating systems and database engines plus all relevant services, systems, applications and APIs expected to run on the managed environments.
- **Decision:** IT-Notifier monitors the health status of these target categories:
  1. Operating-system instances.
  2. Services and system components running on those operating systems, including Windows services and Linux systemd units.
  3. Systems hosted on the managed environments.
  4. Applications hosted on the managed environments.
  5. APIs hosted on the managed environments.
  6. Database engines and instances.

  The inventory must cover all relevant services, systems, applications and APIs expected to run in each managed environment. Each target has its own identity, type, status, health-check method and status-change history. Services intentionally stopped or disabled require an explicit expected-state rule. The application presents `UP`, `DEGRADED`, `DOWN` or `UNKNOWN`. A service, application, API or database failure does not automatically mark its parent operating system as down. A monitoring source failure remains separate from the status of the targets it observes.
- **Consequences:**
  - The product remains status monitoring and notification, not general-purpose observability.
  - Raw metrics, time-series exploration, detailed performance analysis, logs, tracing and capacity planning remain outside the product scope.
  - Health checks for all relevant services, systems, applications and APIs hosted on managed environments are in scope. Arbitrary external endpoints, unrelated network devices, generic port scanning and unrestricted endpoint discovery are not.
  - This decision defines product coverage, not automatic discovery. The implementation must build and maintain a complete target inventory and associate an appropriate check with each target.
  - Exporters and monitoring APIs are supporting components, but they may also be monitored as service/API targets when explicitly registered. Their own health must be evaluated separately from the target or data source they support.
  - Containerised applications and APIs may be monitored as individual targets. Docker's internal Linux operating system is not an automatic target; Docker Desktop/Engine may be monitored as a service when explicitly configured.
  - Existing Prometheus, Grafana, Loki and exporter infrastructure remains the initial collection platform.
  - Status-change history and notifications may refer to any registered target category.

## N03-A implementation note for ADR-012

**[CREATED]** The [N03-A evaluation contract](N03-RELIABLE-INCIDENT-COLLECTION.md) separates observed evidence from the expectation that a target should be running. It derives 23 checks from the existing catalogues. Hyper-V starts intentionally off. After a suspension, both the calculation and confirmation windows require new evidence. The collector, incident engine, SQL and delivery paths retain their previous behaviour.

**[PROPOSED]** The recovery thresholds and timings are isolated candidates. Operational activation, the migration number and critical resource limits remain separate decisions. GPU and dedicated GPU memory retain their own N07 review.

## ADR-013. JOSE for Web Push and future private access

**[PROPOSED]** 30 December 2026. This proposal records the criteria for a future access decision. It grants no authority to deploy or change authentication.

### Context

The isolated [Web Push transport](NOTIFICATIONS.md#vapid-and-message-encryption) already uses the JSON Object Signing and Encryption (JOSE) family of standards. The dashboard reads the public V2 projection anonymously. The separate GitHub device flow uses [opaque handles](MVP-01-SECURITY.md#github-identity-and-browser-session).

### Proposed decision

Keep these responsibilities separate. Retain opaque sessions as the baseline for the private API review. Consider signed tokens only when a documented requirement outweighs the costs of revocation, key rotation and additional validation.

| Standard | Role in IT-Notifier |
| --- | --- |
| [JSON Web Token (JWT), RFC 7519](https://www.rfc-editor.org/rfc/rfc7519.html) | Carries application server claims for VAPID. Private access tokens remain undecided. |
| [JSON Web Signature (JWS), RFC 7515](https://www.rfc-editor.org/rfc/rfc7515.html) | Protects the integrity and authenticity of the VAPID token. Its claims remain readable. |
| [JSON Web Algorithms (JWA), RFC 7518](https://www.rfc-editor.org/rfc/rfc7518.html) | Defines the ES256 algorithm identifier used by VAPID. |
| [JSON Web Key (JWK), RFC 7517](https://www.rfc-editor.org/rfc/rfc7517.html) | Consider a JWK Set if multiple trusted verifiers need to obtain and rotate public verification keys. |
| [JSON Web Encryption (JWE), RFC 7516](https://www.rfc-editor.org/rfc/rfc7516.html) | Defer until a specific message must remain confidential beyond transport encryption and the intended recipients are defined. |

### Consequences

The [private access review](BACKEND.md#private-access-review) must precede any new token format or key distribution mechanism. This proposal leaves the public contract, existing sessions, Web Push payload, dependencies and operational settings unchanged.

## Superseded proposals

The following earlier proposals are no longer the approved target:
- ASP.NET Core/.NET 10 API and Worker.
- SignalR as the real-time transport.
- Tauri as a Windows desktop shell.
- A WPF parity migration with a supported native Windows client.
- A WSL2-hosted .NET backend as the deployment target.

Open draft PRs based on those proposals must not be merged without review and rework against this decision log.

## Change process

For a new architecture decision:
1. Record the context, decision, status and consequences here.
2. Update [Architecture](ARCHITECTURE.md), [Backend design](BACKEND.md) and [Roadmap](ROADMAP.md).
3. Update the feature inventory and acceptance tests.
4. Link the implementation PR and validation evidence.
