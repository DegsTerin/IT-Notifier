# IT-Notifier Backend Phase 2 Minimum Viable Specification

## Document Control and Status

| Field | Value |
|---|---|
| Document version | 1.3.9 |
| Reference date | 12 December 2026 |
| Language | British English (en-GB) |
| Document status | Reconstructed replacement draft. Renewed maintainer approval is required before this document becomes the normative implementation reference. |

This document is a **reconstructed replacement draft**. The original Markdown file could not be recovered. This document is not a byte-for-byte recovery of that file.

The reconstruction uses the available historical specification capture, the recorded correction and reconciliation plans, approved maintainer constraints, and the project-document set identified in the preserved audit material: `AGENTS.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/BACKEND.md`, `docs/ROADMAP.md`, `docs/TECHNOLOGY-STACK.md`, `docs/DECISIONS.md`, `docs/DATABASE-TOPOLOGY.md`, and `docs/INFRASTRUCTURE.md`. The historical capture and audit reports are evidence about the prior document and its review; they are not the missing original Markdown file. Where the source material does not define a technical choice, this specification records the choice as pending instead of inventing a value.

This document does not claim that backend code, migrations, runtime configuration, tests, or CI workflows have been implemented or verified. It defines the requirements and boundaries for Phase 2. The maintainer must review and approve this reconstruction before implementation relies on it as the normative specification.

## Purpose and Scope

This specification defines the minimum viable scope for IT-Notifier Backend Phase 2. It covers the TypeScript and Node.js workspace, the API process, the persistent Worker process, PostgreSQL connectivity and isolation, the initial logical persistence model, migration controls, and the associated validation and CI requirements.

Phase 2 establishes the backend foundation. Its intended deliverables are:

- The six-project TypeScript workspace.
- A Fastify API process with liveness and database-readiness endpoints.
- A separately runnable, persistent Node.js Worker process.
- Explicit and isolated PostgreSQL connectivity for the API, Worker, tests, and CI.
- The logical persistence model for `monitoring_sources`, `environments`, and `services`.
- Select and configure a migration framework. Author the V1 migration for the three initial tables only after the physical schema has been defined and approved.
- Build, test, startup, shutdown, database-isolation, and migration validation for the Phase 2 foundation.

Phase 2 does **not** implement the monitoring or notification product workflows. Monitoring-source polling, the 15-second polling interval, monitoring adapters, target health evaluation, incident state transitions, Outbox processing, notification dispatch, WebSocket broadcasting, and PWA-to-API integration remain outside this phase.

The PWA remains the planned user interface. The backend must provide a controlled API boundary. The PWA must not connect directly to PostgreSQL, Prometheus, Grafana, or Loki.

## Architecture and Repository Baseline

The `IT-Notifier` repository root is the existing monitoring project. It is not a separate backend-only repository. The backend is planned under the `backend/` directory within this repository. Do not describe that directory or its contents as implemented until the corresponding code exists.

The planned backend structure follows the project documentation and contains the API application, Worker application, four shared TypeScript packages, and tests. The six TypeScript projects are defined in **Phase 2 Technology and Workspace Structure**.

The target runtime environment is an always-on Linux environment under WSL2 on the Windows host. PostgreSQL is the application persistence service. The existing Prometheus, Grafana, and Loki services remain the monitoring platform. Phase 2 creates the backend foundation; it does not add source polling or monitoring adapters.

The high-level architecture separates these responsibilities:

- The PWA runs in the visitor's browser and remains the user interface.
- The API provides the backend HTTP boundary.
- The Worker runs as an independent process. Its lifetime does not depend on an open PWA session or an API request.
- PostgreSQL stores application data.
- Prometheus, Grafana, and Loki remain separate monitoring services. The PWA must not access them directly.

The existing WPF application, shared C# core, related tests, Windows CI workflow, and validation material are archived under `archive/wpf/`. They are not active product dependencies for the new backend. Earlier .NET and Tauri draft pull requests are superseded and must not be treated as the approved implementation direction.

Do not create placeholder backend or deployment directories. Create a directory only when the corresponding implementation is being added in the authorised project workflow. Do not introduce an unapproved architecture or a second monitoring platform.

## Phase 2 Technology and Workspace Structure

### Runtime and package management

- Use **Node.js 26 Active LTS** as the target runtime.
- Verify the installed Node.js version and its supported LTS status before implementation. Do not claim that a particular Node.js 26 patch release is installed without evidence.
- Use TypeScript for the backend projects.
- Use npm workspaces and commit the root `package-lock.json`.
- Keep the root TypeScript configuration in `tsconfig.base.json` and use TypeScript project references.
- Preserve the six-project workspace. Do not add projects or change dependency direction without maintainer approval.

### Required workspace projects

| Project | Responsibility |
|---|---|
| `packages/contracts` | Shared contracts and types exchanged across backend boundaries. |
| `packages/domain` | Domain concepts and rules that are in scope for the backend foundation. |
| `packages/application` | Application-level orchestration and use-case boundaries. |
| `packages/infrastructure` | External resource and persistence integration. |
| `apps/api` | Fastify HTTP API process. |
| `apps/worker` | Independent persistent Worker process. |

The dependency direction and detailed source layout must follow the approved backend architecture documentation. This specification does not invent additional dependency edges or require placeholder source directories.

### Framework and library choices

- Use **Fastify** for the API.
- Use PostgreSQL for application persistence.
- Keep the API and Worker as independently runnable Node.js processes.
- Emit structured startup logs from the API and Worker.
- Select the structured logging framework and configuration-validation library through explicit implementation decisions. Neither framework is selected by this specification.

Do not add a database migration framework, logging framework, validation library, or other runtime dependency merely because it is common or convenient. Record the selected dependency in the project documentation when the maintainer approves the choice.

## Configuration and Environment Validation

The API and Worker must validate their runtime configuration before normal operation. Both processes require `DATABASE_URL`. Missing or invalid required configuration must produce a clear startup failure. A process must not continue with an implicit or default database connection.

| Variable | API | Worker | Purpose |
|---|---|---|---|
| `DATABASE_URL` | Required | Required | Runtime PostgreSQL connection for that process. |
| `API_PORT` | Optional | Not applicable | API listen port. Proposed default: `3001`. |
| `TEST_DATABASE_URL` | Direct integration tests only | Direct integration tests only | Database URL for direct integration tests. It is not a runtime fallback. |

The proposed API port is `3001` because Grafana uses TCP port `3000` in the current lab. Treat `3001` as an implementation choice, not an architectural mandate. Confirm the final port in the implementation configuration. The API must bind to loopback as specified in **API Requirements**.

Do not hardcode database names, passwords, or connection strings in source code. Do not expose credentials or complete connection strings in logs. Do not place secrets in frontend `VITE_` environment variables or in values delivered to the browser.

The runtime configuration must not silently fall back to `it_notifier` or to any other database. The explicit protection for `it_notifier` is defined in **PostgreSQL Connectivity and Database Isolation** and **Operational Restrictions and Human Approval Gates**.

The configuration-validation library remains a pending implementation choice. Its selection must not change the required configuration semantics in this specification.

## API Requirements

The API must use Fastify and run as an independently startable Node.js process.

The API must:

- Bind to `127.0.0.1` by default. Do not bind to all network interfaces as part of Phase 2.
- Use the configured `API_PORT`, with `3001` as the proposed default unless the maintainer approves another non-conflicting value.
- Require and validate `DATABASE_URL`.
- Create and manage its own PostgreSQL connection pool. It must not share a pool instance with the Worker.
- Implement `GET /health/live` as a liveness endpoint for the API process.
- Implement `GET /health/ready` as a readiness endpoint that checks the database configured for that API instance.
- Determine readiness from actual database availability. Creating a lazy pool object without verifying a real connection is not sufficient evidence of database readiness.

The liveness endpoint must report whether the API process is alive. Database availability belongs to the readiness check and must not be confused with process liveness.

The readiness endpoint must reflect the actual availability of the configured database. The authoritative project material does not define the exact HTTP status-code semantics or response body. Do not invent a final response contract in this specification. Record those details as an implementation decision and define them before the API acceptance tests are finalised.

The API must not poll Prometheus or Grafana, evaluate monitored-target health, process incidents, dispatch notifications, broadcast WebSocket events, or implement PWA integration in Phase 2.

## Worker Requirements

The Worker is a persistent, independently runnable Node.js process. It must remain alive after successful startup. It must not exit merely because startup validation and the initial database connection have completed.

The Worker must:

1. Start independently of the API process.
2. Require and validate `DATABASE_URL`.
3. Create and manage its own PostgreSQL connection pool. It must not share the API pool.
4. Acquire an actual PostgreSQL connection during startup and release it after the connectivity check.
5. Fail startup if the required configuration is invalid or the required database connection cannot be established.
6. Emit structured startup logs without exposing credentials or connection secrets.
7. Remain alive after successful startup, independently of API requests and PWA browser sessions.
8. Handle `SIGTERM`.
9. Apply an explicit shutdown timeout.
10. Close its PostgreSQL pool and release resources during graceful shutdown.
11. Exit with code `0` after successful graceful shutdown.
12. Exit with a non-zero code after an unrecoverable startup or runtime failure.

A lazy pool object without an actual connection attempt is insufficient to satisfy the startup connectivity requirement.

The Phase 2 Worker establishes the persistent process and its database lifecycle. It does **not** perform monitoring-source polling, use the 15-second polling interval, evaluate target health, process incidents, run notification workflows, or perform other background business processing in this phase. Those behaviours remain outside Phase 2.

The structured logging framework remains a pending implementation choice. The logging requirement itself is not pending: the Worker must emit structured startup logs.

## PostgreSQL Connectivity and Database Isolation

PostgreSQL is the application persistence service. The API and Worker must use separate PostgreSQL pools and explicitly configured runtime database connections. Each process must validate its own `DATABASE_URL` and must not infer a database from another process, environment, or default value.

### Database isolation rules

- Local development must use explicitly designated databases isolated from protected or unrelated data.
- API and Worker runtime tests must use `DATABASE_URL` values that point to isolated test databases for the process under test.
- Direct integration tests must use `TEST_DATABASE_URL`.
- `TEST_DATABASE_URL` is reserved for direct integration tests. It must not replace the required runtime `DATABASE_URL` for API or Worker startup.
- CI must provision and use a dedicated PostgreSQL service and isolated database.
- Migration validation must use an isolated, disposable, clean database.
- Test fixtures may execute DDL and DML only against their explicitly designated disposable databases.
- A missing or unavailable test database must cause the relevant test or CI job to fail. Tests must not be silently skipped or redirected to another database.

### Protected database

The existing PostgreSQL database named `it_notifier` is protected. Without separate, explicit human authorisation, no process or task may connect to it, inspect it, query it, perform a health check against it, migrate it, or modify it.

This protection remains in force even if the database name is absent from a particular project document. Do not remove or weaken the restriction based on documentation-search results.

No API, Worker, test, migration, health check, script, or CI workflow may silently fall back to `it_notifier`. The presence of a valid PostgreSQL server or connection pool does not authorise access to that database.

## Initial Persistence Model

The Phase 2 V1 migration scope is exactly these three tables:

| Table | Logical purpose |
|---|---|
| `monitoring_sources` | Identifies Prometheus and Grafana monitoring endpoints and records their enabled state and last-success state. Plaintext credentials must never be stored in this table. |
| `environments` | Represents existing monitored environments and their stable identifiers. |
| `services` | Represents monitored targets displayed by the PWA. For initial compatibility, retain the table name `services`. Records may represent an operating system, OS service, system, application, API, or database. The logical model includes a stable target type, parent environment, and configured health-check definition. The inventory must cover relevant services, systems, and APIs in each managed environment. |

These descriptions define the logical purpose only. They do not define the physical SQL schema.

Do not invent or infer physical schema details that are not approved by the project maintainer. This includes:

- Column names.
- Data types.
- Primary keys.
- Foreign keys.
- Unique constraints.
- Indexes.
- Nullability.
- Default values.
- Referential actions.

The logical persistence model is a Phase 2 deliverable. The physical schema for the three tables must be designed, reviewed, and approved by the project maintainer before the V1 migration is authored. This approval gate blocks V1 migration authoring and application. It does not block unrelated backend foundation work.

The following tables are deferred and must not be created by the Phase 2 V1 migration:

- `alerts`
- `incidents`
- `incident_events`
- `outbox_events`
- `notification_preferences`
- `push_subscriptions`

## Database Migration Strategy

The migration framework has not been selected. Its selection is a pending implementation decision. Do not assume framework-specific commands, metadata structures, or migration table names before the framework is approved.

The V1 migration sequence is:

1. Select, install, and configure the migration framework.
2. Define the physical schema for `monitoring_sources`, `environments`, and `services`.
3. Obtain explicit project maintainer approval for the physical schema.
4. Author the V1 migration for the approved three-table schema.
5. Apply the migration to an isolated, clean, disposable database.
6. Verify that the three expected tables exist and that all six deferred tables are absent.
7. Verify the selected framework's behaviour when an already-applied migration is encountered.

Do not author or apply the V1 migration before the physical schema has been approved. Schema approval is a prerequisite for migration authoring, not a prerequisite for unrelated workspace, API, or Worker foundation work.

Do not assume that the migration framework uses a table named `schema_migrations`. Do not manually create migration metadata tables. Migration metadata handling and repeat-application behaviour depend on the selected framework and must be verified using that framework.

Never run migration validation against the protected `it_notifier` database. Migration tests must use isolated disposable databases only.

## CI Requirements and Acceptance Criteria

CI must validate the Phase 2 foundation using an explicitly provisioned PostgreSQL service. CI must verify database service readiness before running database-dependent tests. If PostgreSQL is unavailable, the relevant job must fail explicitly. Do not silently skip integration or migration tests and do not fall back to a developer or protected database.

### Required CI validation

CI and the associated test suite must cover:

- Installation from the committed npm lockfile.
- Build and TypeScript validation for all six workspace projects.
- Static analysis configured for the backend workspace.
- Unit tests for Phase 2 code that has been implemented. Do not import Phase 3 business-logic test requirements into Phase 2.
- Direct integration tests using `TEST_DATABASE_URL` and an isolated database.
- API startup, loopback binding, liveness, readiness, and actual connectivity to the database configured for the API instance.
- Worker startup, required configuration validation, actual PostgreSQL connection acquisition and release, and persistent process lifecycle.
- Worker `SIGTERM` handling, shutdown timeout, pool closure, and graceful exit behaviour.
- Failure behaviour for unrecoverable Worker startup or runtime errors.
- Migration execution against an isolated clean database after the physical schema and migration framework are approved.
- Presence of `monitoring_sources`, `environments`, and `services` after the approved V1 migration.
- Absence of `alerts`, `incidents`, `incident_events`, `outbox_events`, `notification_preferences`, and `push_subscriptions` from the Phase 2 V1 migration.
- The selected migration framework's already-applied migration behaviour.
- Explicit failure when the CI PostgreSQL service is unavailable.
- Assurance that tests and CI do not connect to or fall back to `it_notifier`.

### Acceptance gates

Phase 2 is not ready for acceptance until all applicable checks above pass. Migration-specific acceptance remains gated by selection of the migration framework and approval of the physical schema. Do not report migration acceptance before those prerequisites are met.

A successful build does not prove database isolation, API readiness, Worker persistence, or migration correctness. Each requirement must have direct test evidence. Do not claim tests, runtime behaviour, or CI validation that has not actually been executed and observed.

## Network Topology and PWA Integration Boundaries

The PWA executes JavaScript in the visitor's browser. GitHub Pages hosts the PWA but does not proxy requests to the local backend API.

The planned future PWA origin is `https://degsterin.github.io`.

The network model must distinguish local and remote browsers:

- A browser running on the same Windows host may reach a WSL2-hosted API through configured localhost forwarding.
- A browser on another device addresses that device's own loopback interface when it requests `127.0.0.1`. It does not thereby reach the Windows host or its WSL2 API.
- The loopback architecture does not provide remote public API connectivity.
- A GitHub Pages deployment does not make a loopback API remotely reachable.

The API must remain loopback-bound during Phase 2. Do not configure public inbound access, port forwarding, or a public tunnel as part of this phase.

PWA-to-API integration is outside Phase 2. CORS middleware, authentication, and authorisation are also outside Phase 2, but they are required before the API is exposed for public or remote use. Loopback binding does not make browser CORS restrictions irrelevant.

Do not add Chrome Local Network Access, browser permission, or `targetAddressSpace` implementation requirements to this backend Phase 2 specification. Those details belong in the future PWA-to-API integration design.

The PWA must not connect directly to PostgreSQL, Prometheus, Grafana, or Loki. Future API access must use the backend boundary and its approved security controls.

## Phase 3 and Later Exclusions

The following capabilities are explicitly outside Phase 2. Do not implement them as part of the Phase 2 backend foundation:

- Prometheus or Grafana polling.
- The 15-second monitoring polling interval.
- Monitoring-source adapters and polling orchestration.
- Target health evaluation.
- Incident state transitions and incident-event processing.
- Transactional Outbox processing.
- Notification dispatch and push-subscription workflows.
- WebSocket broadcasting.
- PWA-to-API integration.
- CORS middleware, authentication, and authorisation implementation.
- Cloudflare Quick Tunnel configuration or other public API exposure.
- Docker Compose deployment configuration. The project roadmap assigns deployment configuration to a later phase; it is not a Phase 2 implementation requirement.

A later phase may implement these capabilities only in accordance with the authoritative project roadmap and approved architecture. Do not assign a specific later phase where the roadmap does not do so.

Although CORS, authentication, and authorisation are outside Phase 2, the API must not be exposed publicly before appropriate security controls are designed, implemented, and verified.

## Operational Restrictions and Human Approval Gates

The following restrictions apply throughout Phase 2:

- Do not connect to, inspect, query, health-check, migrate, or modify the protected `it_notifier` database without separate explicit human authorisation.
- Do not allow runtime processes, tests, scripts, migrations, or CI to fall back silently to `it_notifier`.
- Do not author or apply the V1 migration until the physical schema for the three initial tables has been reviewed and approved by the project maintainer.
- Do not invent physical schema details or migration-framework metadata.
- Do not select unapproved frameworks, libraries, dependencies, or architecture changes.
- Do not treat the proposed API port `3001` as an architectural mandate.
- Do not claim a Node.js runtime version is installed or supported without verifying it at implementation time.
- Do not create placeholder backend or deployment directories or describe planned directories as implemented.
- Do not include secrets in frontend variables, source code, committed configuration, or logs.
- Do not expose the API publicly before CORS, authentication, and authorisation requirements have been implemented and verified.
- Do not claim implementation, test, migration, or runtime success without direct evidence.

The following decisions require explicit approval or verification at the appropriate stage: approval of this reconstructed specification, physical schema approval, migration framework selection, and any separate authorisation to access the protected database. Other implementation choices are listed in **Pending Decisions**.

## Pending Decisions

The following items remain unresolved. Their status must be updated only when an actual decision or verification is recorded.

| Item | Current status | Required action or impact |
|---|---|---|
| Approval of this reconstructed replacement specification | Pending | The maintainer must review and approve it before it becomes the normative implementation reference. |
| Physical SQL schema for the three initial tables | Pending | Define and review the physical schema. Obtain maintainer approval before authoring the V1 migration. |
| Migration framework | Not selected | Select and configure a framework before authoring the V1 migration. Verify its metadata and already-applied migration behaviour. |
| Structured logging framework | Not selected | Select an implementation framework. The requirement for structured startup logs is already established. |
| Configuration-validation library | Not selected | Select an implementation library without changing the required validation semantics. |
| Node.js 26 runtime installation and exact supported release | Must be verified | Verify the installed runtime and its supported Active LTS status before implementation. |
| Final API port | Not finalised | `3001` is the proposed default to avoid Grafana on `3000`. Confirm the implementation value. |
| Readiness response semantics | Not fully defined | Define HTTP status codes and response body before finalising API readiness acceptance tests. The readiness check must still reflect actual database availability. |
| Access to protected database `it_notifier` | Prohibited unless separately authorised | Any future access requires separate, explicit human authorisation. This is not implied by approval of this specification. |

The Worker `DATABASE_URL` requirement is **not** a pending decision. It is a mandatory Phase 2 requirement. The `TEST_DATABASE_URL` restriction is also established: it is for direct integration tests and is not a runtime fallback.

Do not invent a version increment. Retain version `1.3.9` for this reconstructed draft. Any versioning-policy question must be resolved separately and must not be used to imply recovery of the original file.

## Change History

| Version | Date | Changes |
|---|---|---|
| 1.3.9 | 12 December 2026 | Reconstructed replacement draft prepared from available historical specification material, recorded correction decisions, maintainer constraints, and project documentation. Clarifies the 16-section structure, Phase 2 boundaries, database isolation, Worker lifecycle, persistence model, migration approval gates, and acceptance requirements. The original Markdown was not recovered. Renewed maintainer approval is required. |
| 1.0.0 | 30 November 2026 | Consolidated the maintained Windows application structure, archived the separate webhook prototype, retained a single Windows CI workflow, and aligned repository documentation with the supported architecture and observed validation. |
| 0.9.0 | 29 November 2026 | Redesigned the WPF status dashboard, added Windows-aware System/Light/Dark themes and a custom status tray emblem, introduced isolated SQLite unit tests, updated Windows CI to run tests, and added a manual acceptance plan. |
| 0.8.0 | 29 November 2026 | Recorded the completed GitHub repository rename to IT-Notifier and synchronised repository and clone references with the canonical URL. |

Historical entries are retained only where they were present in the available source capture. Missing intermediate entries have not been inferred or fabricated.
