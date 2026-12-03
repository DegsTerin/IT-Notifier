# IT-Notifier roadmap

**Status:** implementation roadmap. Draft PRs provide partial implementation evidence; production acceptance remains pending.  
**Reference date:** 30 November 2026.

## Guiding rule

The cross-platform replacement must reach functional parity with the maintained WPF application before WPF is retired. Existing monitoring infrastructure, automation and data must remain operational.

## Phase 0: Baseline and decisions

**Status: [IN PROGRESS]**

- [x] Inspect current repository documentation and maintained WPF application description.
- [x] Record current feature inventory.
- [x] Record current and proposed architecture.
- [x] Record migration principles and open decisions.
- [ ] Reconcile the inventory against every WPF screen, setting, tray command, notification path and data model.
- [x] Approve WSL2 local backend hosting, PostgreSQL, OIDC/JWT, React/PWA and Tauri 2 target architecture. Production hosting and platform acceptance remain pending.
- [ ] Confirm whether the existing Infrastructure footprint change in PR #5 is accepted and validated.

**Exit criteria:** approved feature inventory, architecture decision record and migration acceptance plan.

## Phase 1: Backend foundation

**Status: [IN PROGRESS]**

- [x] Create ASP.NET Core API and background worker solution (draft PR #19 and follow-up work).
- [x] Define shared domain models for alerts, incidents, source health, transitions and notification preferences.
- [x] Implement Prometheus and Grafana adapters.
- [x] Preserve source-specific health and last-success timestamps.
- [x] Implement source baselines, cross-source deduplication, escalation and recovery. Stale-state and full parity validation remain pending.
- [x] Implement PostgreSQL persistence and schema migrations.
- [ ] Import existing SQLite incident history with reconciliation and rollback.
- [x] Add OIDC/JWT API authentication, CORS policy and protected secret configuration. Role-based authorisation and audit logging remain pending.
- [x] Add automated unit and PostgreSQL integration tests.

**Exit criteria:** backend continues processing and persisting alerts with all UI clients disconnected; parity tests pass for the current WPF alert engine.

## Phase 2: Web dashboard

**Status: [IN PROGRESS]**

- [x] Build responsive React + TypeScript PWA dashboard.
- [x] Recreate overall status, source health, Infrastructure footprint, service lists and active alerts.
- [ ] Recreate incident history, filtering and severity indicators.
- [ ] Recreate manual refresh and Grafana navigation.
- [ ] Add SignalR live updates and reconnect handling.
- [x] Add appearance and account-level notification preferences shared by Web Push and Tauri desktop alerts. Full WPF settings parity remains pending.
- [ ] Add accessibility and keyboard-navigation checks.
- [ ] Validate desktop, tablet and mobile layouts.

**Exit criteria:** all existing dashboard workflows are available in the browser and match backend state.

## Phase 3: Windows desktop integration

**Status: [PLANNED]**

- [ ] Validate Tauri 2 packaging, tray, startup, notification, audio and update behaviour.
- [ ] Package the shared UI as an installable Windows application.
- [ ] Implement system tray icon, status changes and context menu.
- [ ] Implement hide-to-tray and explicit Exit behaviour.
- [ ] Implement native Windows notifications.
- [ ] Implement configurable critical, warning and recovery sounds.
- [ ] Implement optional startup with Windows.
- [ ] Verify that closing the window does not stop backend monitoring.
- [ ] Secure local tokens and device registration.
- [ ] Test installer, upgrades, uninstall and data preservation.

**Exit criteria:** Windows feature parity with the WPF application, including tray, notification and sound acceptance tests.

## Phase 4: Mobile PWA and push

**Status: [IN PROGRESS]**

- [x] Make the web client installable as a PWA.
- [x] Implement push subscription registration and revocation.
- [x] Implement push for new incidents, escalation, recovery and source-health transitions.
- [ ] Implement deep links to incident details.
- [ ] Test Android installation, background push and sound behaviour.
- [ ] Test iOS installation from the Home Screen and Web Push behaviour.
- [x] Document permission, Focus/Do Not Disturb, battery and network limitations. Device acceptance remains pending.
- [ ] Verify that missed push messages can be recovered from the authoritative incident history.

**Exit criteria:** tested notification delivery and documented platform limitations on supported Android and iOS versions.

## Phase 5: Hardening and deployment

**Status: [IN PROGRESS]**

- [x] Document local WSL2 and always-on Linux deployment modes.
- [x] Add HTTPS deployment configuration, PostgreSQL backup/restore guidance and API health endpoints. Runtime acceptance remains pending.
- [ ] Add monitoring for the IT-Notifier backend itself.
- [ ] Test backend restart, database restart, network outage and notification-provider outage.
- [ ] Test duplicate delivery, retry and idempotency.
- [ ] Test upgrades and rollback.
- [ ] Review dependency and licence obligations.
- [ ] Publish installation, configuration, recovery and security guides.

**Exit criteria:** repeatable installation and recovery, security review and end-to-end acceptance across supported clients.

## Phase 6: Cutover and WPF retirement

**Status: [BLOCKED UNTIL PARITY]**

- [ ] Run old and new clients in parallel without duplicate alert processing.
- [ ] Compare incident states and history.
- [ ] Verify import of existing SQLite history and preferences.
- [ ] Obtain explicit acceptance of Windows and mobile feature parity.
- [ ] Publish migration instructions and rollback procedure.
- [ ] Only then decide whether to archive or remove WPF.

**Exit criteria:** no required WPF feature is lost; rollback and data preservation are proven.

## Definition of done for every phase

- Requirements and acceptance criteria are documented.
- Code is reviewed and automated tests pass.
- Relevant manual tests are recorded.
- Security and failure modes are considered.
- Documentation and changelog are updated.
- No existing capability is silently removed.


### Implementation evidence

The backend, PWA and notification increments are currently in draft PRs #19 and #28–#33. WSL2 Docker deployment packaging is being added in PR #34. These changes are not merged or deployed merely because the roadmap marks their implementation tasks complete. Check each PR's CI and complete manual acceptance before production use.
