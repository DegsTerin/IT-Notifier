# IT-Notifier roadmap

**Status:** migration plan. Items are not complete merely because they are documented.  
**Reference date:** 4 December 2026.

## Guiding rules

1. The PWA is the only planned client.
2. The backend uses TypeScript and Node.js on an always-on Linux server.
3. Implement the complete approved monitoring scope defined by ADR-012. Preserve the existing monitoring platform and avoid unrelated observability features.
4. Monitoring must continue when every PWA client is closed.
5. PostgreSQL is the central source of truth.
6. The WPF application is archived as a historical reference and is not an active development target.
7. Use Quick Tunnel first. It requires no Cloudflare account or domain. A named tunnel is a future option and requires a domain, which may cost money.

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

**Status: [PLANNED]**

- [ ] Install `cloudflared` on the Linux host from the official package repository.
- [ ] Start a Quick Tunnel to a local test service.
- [ ] Record the generated `trycloudflare.com` URL without committing it.
- [ ] Confirm that the local API port is bound to loopback only.
- [ ] Confirm that no inbound router port is required.
- [ ] Document and test how to update `VITE_API_BASE_URL` and redeploy GitHub Pages when the tunnel URL changes.
- [ ] Define the Linux host backup and availability approach.
- [ ] Keep the named-tunnel/domain procedure documented as a future option; do not purchase a domain.

**Exit criteria:** a Quick Tunnel reaches only a protected local test service. No monitoring API or database is exposed. The temporary hostname and restart limitations are understood.

## Phase 2: Backend foundation

**Status: [PLANNED]**

- [ ] Create an npm workspace for the TypeScript backend.
- [ ] Pin a supported Node.js Active LTS release.
- [ ] Create Fastify API and separate Worker applications.
- [ ] Create shared contracts, domain, application and infrastructure packages.
- [ ] Configure runtime environment validation and structured logging.
- [ ] Create PostgreSQL development service and versioned SQL migrations.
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
- [ ] Implement authentication and authorisation before public exposure.
- [ ] Restrict CORS to the GitHub Pages origin.
- [ ] Implement snapshot, active alerts and paginated incident history endpoints.
- [ ] Implement user/device preferences.
- [ ] Implement WebSocket updates.
- [ ] Connect the PWA through `VITE_API_BASE_URL`.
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
- [ ] Configure the Quick Tunnel to the API only; retain named-tunnel migration as a future option.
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
