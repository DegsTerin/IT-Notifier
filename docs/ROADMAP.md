# IT-Notifier roadmap

**Status:** migration plan. Items are not complete merely because they are documented.  
**Reference date:** 21 December 2026.

## Notification increments

[N03-A](N03-RELIABLE-INCIDENT-COLLECTION.md) covers evaluation contracts only. Require independent review and explicit authorisation at every boundary from N03-A to N03-G. The [local acceptance record](NOTIFICATION-ACCEPTANCE.md) covers N03-B and isolated parts of N04–N09. Review N03-B before authorising collector integration. The following acceptance boundaries remain pending.

| Increment | Acceptance boundary |
| --- | --- |
| N03 | Trusted collection and durable incident processing with the PWA closed |
| N04 | Private incident reads, isolated authorisation contract tests and separation of the aggregate public projection from operational detail |
| N05 | Authorised devices, access restoration for previously authorised installations only, explicit logout, revocation and Web Push integration |
| N06 | Authorised delivery of service, CPU, memory and disk events with a Pulse badge, service icon and catalogue wording on the lock screen |
| N07 | GPU and VRAM by validated adapter, with separate dedicated and shared memory semantics |
| N08 | Physical Windows, Linux, Android and iOS acceptance, including background delivery where supported |
| N09 | Individual preferences, configurable thresholds and recovery policies |

Keep V2 compatible during the transition. Private reads and delivery remain blocked until the approved authorisation mechanism exists. Record hardware limitations separately from acceptance of the other resource categories.

## MVP-02 four-environment delivery

- [x] Implement the local V2 projection, 13 service mappings, ten direct methods and three explicit indirect checks.
- [x] Prepare migrations 004 to 006 for manual review.
- [x] Confirm Docker and Hyper-V collection and investigate the MSSQL collector under separate authority.
- [x] Establish direct MySQL, MongoDB and SQL Server signals and verify 13/13 with real observations in the [local V2 poller](BACKEND.md#local-mvp-02).
- [ ] Complete the [operational gates](OPERATIONS.md) and confirm desktop and installed iPhone behaviour.

## MVP-01 vertical delivery

- [x] Prepare isolated backend and frontend sources, three migration files and offline contract tests.
- [x] Implement the first WSL 2 Linux Exporter poll, authenticated REST snapshot, edge policy and PWA display locally.
- [x] Approve the namespace, roles, transport, local release, local grants and database migrations 001 to 006.
- [x] Complete GitHub Device Flow with a dedicated OAuth application and verify a real authenticated V2 request.
- [x] Register the OAuth application and approve private runtime activation.
- [ ] Validate a real persisted observation, publish through the protected workflow and check the installed iPhone PWA.
- [ ] Record a real failure and recovery under a separate operational decision.

The following phases describe wider product work. Local implementation does not close their operational exit criteria.

## Guiding rules

1. The PWA is the only planned client.
2. The backend uses TypeScript and Node.js on an always-on Linux server.
3. Implement the complete approved monitoring scope defined by ADR-012. Preserve the existing monitoring platform and avoid unrelated observability features.
4. Monitoring must continue when every PWA client is closed.
5. PostgreSQL is the central source of truth.
6. The WPF application is archived as a historical reference and is not an active development target.
7. Use the [persistent Cloudflare Tunnel](CLOUDFLARE-TUNNEL.md) through a restricted Worker origin. Keep all other routes private.

## Phase 0: Architecture and repository transition

**Status: [IN PROGRESS]**

- [x] Approve PWA-only product direction.
- [x] Approve TypeScript/Node.js backend on Linux.
- [x] Approve GitHub Pages as the frontend host.
- [x] Approve PostgreSQL as central persistence.
- [x] Approve Cloudflare Tunnel for API routing.
- [x] Approve the monitoring target categories defined by ADR-012.
- [x] Archive WPF source, tests, Windows CI workflow and validation records.
- [x] Update README and project documentation.
- [ ] Reconcile and mark older .NET/Tauri draft PRs as superseded.
- [x] Validate repository links after the archive move.

**Exit criteria:** active documentation and repository tree describe the new architecture without presenting WPF or .NET as active.

## Phase 1: Prepare Cloudflare and Linux host

**Status: [PARTIAL]**

- [x] Install `cloudflared` and enable the API and connector as WSL user services.
- [x] Restrict the VPC Service to Fastify on loopback without opening inbound ports.
- [x] Serve only `GET /health/live` through the Worker and confirm that the address survives a connector restart.
- [x] Document the Worker origin, `VITE_API_BASE_URL` and Pages deployment.
- [ ] Validate unattended recovery and backups on the final always-on host.
- [ ] Review Workers VPC beta terms and capacity before production.

**Exit criteria:** the liveness path survives host recovery and no monitoring or database service is exposed.

## Phase 2: Backend foundation

**Status: [PLANNED]**

- [ ] Create an npm workspace for the TypeScript backend.
- [ ] Pin a supported Node.js Active LTS release.
- [ ] Create Fastify API and separate Worker applications.
- [ ] Create shared contracts, domain, application and infrastructure packages.
- [ ] Configure runtime environment validation and structured logging.
- [ ] Validate the prepared migrations under separate approval on the designated existing PostgreSQL service.
- [ ] Prepare the initial persistence model for monitoring sources, environments and registered targets.
- [ ] Add health and readiness endpoints.
- [ ] Add unit and integration test workflows.

**Exit criteria:** API and Worker can run independently against a clean PostgreSQL database. No monitoring integration is claimed until live tests pass.

## Phase 3: Implement monitoring sources and registered-target health checks

**Status: [PLANNED]**

- [ ] Implement Prometheus read-only integration for the existing alert and metric signals required by target evaluation.
- [ ] Implement Grafana read-only adapter using the existing alert API.
- [ ] Poll the two sources independently.
- [ ] Track source availability and last-success timestamps.
- [ ] Implement target registration, inventory lifecycle and coverage validation using the persistence model prepared in Phase 2.
- [ ] Implement configured health checks for registered services, system components, hosted systems, applications and APIs.
- [ ] Apply explicit expected-state rules to intentionally stopped or disabled targets.
- [ ] Keep child target health independent from parent operating-system health.
- [ ] Track health-check availability and freshness separately from target health.
- [ ] Implement per-source baseline handling.
- [ ] Implement normalisation and cross-source deduplication.
- [ ] Implement firing, escalation, recovery and unknown/stale handling.
- [ ] Implement idempotent incident transitions.
- [ ] Persist incidents and transitions transactionally.
- [ ] Implement Transactional Outbox for notification dispatch.
- [ ] Test Worker restart and source outage/recovery.

**Exit criteria:** the Worker evaluates every target in the approved inventory using its configured monitoring method, including existing Prometheus/Grafana signals and direct health checks where configured. It distinguishes source and check availability from target health, applies expected-state and parent/child rules, and preserves baseline behaviour with all clients disconnected.

## Phase 4: API and PWA integration

**Status: [PLANNED]**

- [ ] Define and version the REST API contract.
- [ ] Require authentication and per-operation authorisation for private application data and actions. Preserve the existing public V2 contract during the transition.
- [ ] At the [private access review](BACKEND.md#private-access-review), assess independent verification, device revocation and key rotation. Compare opaque sessions with signed tokens under [ADR-013](DECISIONS.md#adr-013-jose-for-web-push-and-future-private-access). Foreground alerts can proceed independently.
- [x] Restrict liveness CORS to the GitHub Pages origin.
- [ ] Implement snapshot, active alerts and paginated incident history endpoints.
- [ ] Implement user/device preferences.
- [ ] Implement WebSocket updates.
- [x] Connect the liveness indicator through `VITE_API_BASE_URL`.
- [ ] Add stale/disconnected states and reconnect handling.
- [ ] Verify the PWA does not call monitoring sources directly.
- [ ] Validate the same central state on Windows, iPhone and Android browsers.

**Exit criteria:** the PWA shows live backend state and recovers through a fresh REST snapshot after reconnecting.

## Phase 5: Notifications and data migration

**Status: [PLANNED]**

- [ ] Implement user/device notification preferences.
- [ ] Implement Web Push subscription registration and revocation.
- [ ] Implement bounded delivery retries and audit records.
- [ ] Test notification delivery on supported Android versions.
- [ ] Test iOS Home Screen installation and Web Push on supported releases.
- [ ] Record browser/OS permission, Focus, Do Not Disturb and sound limitations.
- [ ] Inspect archived WPF SQLite schema and data.
- [ ] Define a field-by-field SQLite-to-PostgreSQL mapping.
- [ ] Implement import with row counts, reconciliation and rollback.
- [ ] Preserve original SQLite files until import is accepted.

**Exit criteria:** notifications are best-effort and incident history remains authoritative; historical data import is verified.

## Phase 6: Hardening and operational deployment

**Status: [PLANNED]**

- [ ] Finalise Docker Compose for API, Worker and PostgreSQL.
- [ ] Restrict API host port to loopback.
- [ ] Keep PostgreSQL private to the Compose network.
- [ ] Review the public Worker allow-list before adding authenticated API routes.
- [ ] Add backup and restore procedures.
- [ ] Test clean installation and upgrade migrations.
- [ ] Test backend/database restart and host reboot.
- [ ] Test source outage, network outage and tunnel outage.
- [ ] Review authentication, CORS, rate limiting and secret handling.
- [ ] Document recovery and rollback.

**Exit criteria:** repeatable Linux deployment, secure public API routing and recovery evidence.

## Phase 7: PWA-only acceptance

**Status: [BLOCKED UNTIL PHASES 2-6 PASS]**

- [ ] Confirm every required feature from the archived WPF inventory is mapped or explicitly excluded as native-Windows-only.
- [ ] Verify overall, source and environment status.
- [ ] Verify operating-system and service/system-component status.
- [ ] Verify hosted-system, application and API health checks.
- [ ] Verify database engine and instance status.
- [ ] Verify expected-state rules for intentionally stopped or disabled targets.
- [ ] Verify child-target health independently from parent operating-system health.
- [ ] Verify source and health-check availability separately from target health.
- [ ] Verify alert baseline, deduplication, escalation and recovery.
- [ ] Verify incident history and retention.
- [ ] Verify PWA preferences and supported notifications.
- [ ] Verify operation with the PWA closed.
- [ ] Verify Windows, iOS and Android access to the same backend data.
- [ ] Verify backup/restore and migration evidence.

**Exit criteria:** the PWA is the accepted active client and the backend is independent of the archived WPF application.

## Definition of done

A phase is complete only when requirements, implementation, automated tests, manual evidence, security considerations and documentation all agree. A green frontend build does not prove backend correctness.
