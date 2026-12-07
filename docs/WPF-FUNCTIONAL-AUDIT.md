# WPF functional audit

**Audit date:** 3 December 2026  
**Repository baseline:** `main`, commit `9186aef987c8cb9fe7b8a75e2352cc35da3cb419`  
**Scope:** maintained WPF application, shared Core project, tests and the current migration documentation.  
**Status:** source-level audit. This document does not claim a fresh local build or live-system test.

## 1. Executive summary

The maintained Windows application already contains more functionality than a simple alert list. It is a local monitoring client with source polling, alert normalisation, deduplication, incident lifecycle tracking, a local database, environment/service health views, themes, tray integration, Windows notifications and sound preferences.

The current separation is incomplete:

- `IT-Notifier.Core` targets .NET 10 and contains shared models, `AlertStore` and `PrometheusTargetParser`.
- `AlertPoller`, the polling schedule, orchestration, notification dispatch and most Windows integration remain in the WPF application.
- The WPF process is therefore still responsible for monitoring. Closing the window hides it in the tray, but exiting the application stops polling.
- The current data store is a local SQLite database, not a shared multi-device incident store.

The first migration task is to extract and test the monitoring engine as a backend worker. Rebuilding the UI first would leave the most important operational responsibility coupled to a desktop process.

## 2. Feature inventory and migration mapping

| Capability | Evidence in current implementation | Migration destination | Audit status |
|---|---|---|---|
| Overall health: Healthy, Warning, Critical, Unknown | Overall status is calculated from source availability and active alerts in the WPF application | Domain status calculator and API overview | Implemented; preserve exact precedence |
| Prometheus API polling | `GET /api/v1/alerts` | Prometheus adapter in backend worker | Implemented |
| Grafana Alertmanager polling | `GET /api/alertmanager/grafana/api/v2/alerts` with bearer token | Grafana adapter in backend worker | Implemented |
| Independent source health | Prometheus and Grafana snapshots carry independent availability and error details | Source poll-state model and API | Implemented |
| Successful empty alert response | Empty successful responses are represented as available sources with no alerts | Adapter contract and tests | Implemented |
| Initial baseline | Per-source baseline marker prevents replaying existing alerts as new events | Incident processor | Implemented |
| Cross-source deduplication | Fingerprint built from alert identity labels and aggregated by fingerprint | Incident processor with database uniqueness | Implemented; end-to-end live validation remains incomplete |
| Pending to firing transition | AlertStore records transition when an alert moves from Pending to Firing | Incident processor | Implemented |
| Severity escalation | Higher severity rank creates an Escalated event | Incident processor | Implemented; live acceptance remains pending |
| Recovery/resolution | Disappearance from a successful source snapshot creates Resolved | Incident processor | Implemented; source-outage guard is essential |
| Last-known state on source outage | Unavailable snapshots are not used to delete the source's previous alert rows | Incident processor | Implemented |
| Suppressed Grafana alerts | Suppression state is parsed and carried into aggregation | Incident processor | Implemented; preserve suppression semantics |
| Environment grouping | Prometheus targets grouped by `monitor_host`; service grouping uses `monitor_service` or job mapping | Environment/service projection | Implemented |
| PostgreSQL health | `pg_up` plus PostgreSQL exporter availability | PostgreSQL adapter and service projection | Implemented in current source; validate live configuration |
| MySQL health | `mysql_up` plus MySQL exporter availability | MySQL adapter and service projection | Implemented in current source; validate live configuration |
| Microsoft SQL Server service health | Polls the Prometheus query for the Windows SQL Server service state | SQL Server/Windows integration adapter | Implemented in current source; validate live configuration |
| Active alerts | Overview and Active Alerts views | Web UI | Implemented |
| Incident history | Recent events read from SQLite; default retention is 90 days | Incidents API and central database | Implemented |
| Manual refresh | Main-window Refresh action and tray Refresh monitoring action | API refresh command and client action | Implemented |
| Open Grafana | Configurable dashboard URL | Deep link/action in all clients | Implemented |
| Infrastructure footprint | Hyper-V Ubuntu, WSL2 Ubuntu and Windows notebook environments, with service lists | Responsive environment/service views | Implemented |
| System/Light/Dark theme | Theme selector; System follows Windows app theme | Shared UI theme preference | Implemented |
| Tray icon and status | Status-coloured custom icon; source and environment status in menu | Tauri tray host | Implemented |
| Tray context menu | Open app, open Grafana, refresh, exit; demo-only status simulation | Tauri tray host | Implemented |
| Hide to tray | Closing the main window hides the application; explicit tray Exit stops it | Tauri window lifecycle | Implemented |
| Windows native notifications | Windows App SDK AppNotificationManager; Start-menu shortcut registration for unpackaged app | Tauri/native Windows notification adapter | Implemented, target-host acceptance still required |
| Critical/warning/recovery sounds | System sounds; global sound toggle and optional recovery sound | Tauri/native audio adapter | Implemented |
| Global notification toggle | Notification preference | Notification policy | Implemented |
| Grafana credential security | Token read from Windows Credential Manager | Backend secret store in WSL2; OS-protected desktop/device credentials | Implemented on Windows; migration required |
| Local database | SQLite under LocalAppData, with legacy directory migration | PostgreSQL central store plus one-time SQLite importer | Implemented |
| Theme preference migration | `preferences.json` copied from legacy `Infra-Notifier` directory when needed | Import preference during desktop cutover | Implemented |
| Demo mode | `--demo`, temporary database and simulated statuses | Optional UI demo fixture, never production monitoring | Implemented |
| Startup with Windows | Listed as future capability in feature inventory; no verified implementation in audited startup path | Tauri autostart plugin/native registration | Planned, not confirmed as current |
| Notification throttling | Listed as planned and not established as current behaviour | Notification policy/rate limiter | Planned, not confirmed as current |
| Source-down/recovered notifications | Requirements document lists these events, but current notification dispatch is driven by AlertStore incident transitions | Source-health transition processor and notification policy | Requirement gap; do not claim current parity |

## 3. Current code boundaries

### 3.1 Windows application

- `windows/IT-Notifier/App.xaml.cs`: startup, option loading, theme initialisation, notification registration, tray creation, polling timer, orchestration and shutdown.
- `windows/IT-Notifier/MainWindow.xaml` and `MainWindow.xaml.cs`: overview, active alerts, history, source/environment status, service lists, refresh and Grafana navigation.
- `windows/IT-Notifier/Services/AlertPoller.cs`: Prometheus/Grafana polling, PostgreSQL/MySQL health queries, exporter availability and SQL Server service query.
- `windows/IT-Notifier/Services/NotificationService.cs`: Windows notification creation and sound playback.
- `windows/IT-Notifier/Services/WindowsCredentialReader.cs` (confirm exact path/name before refactoring): reads the Grafana token from Windows Credential Manager.
- `windows/IT-Notifier/Services/ThemeManager.cs`: System/Light/Dark preference, Windows theme observation and local preference migration.
- `windows/IT-Notifier/Services/AlertStore.cs`: SQLite schema, source snapshots, baselines, deduplication, transitions, retention and legacy database copy.

### 3.2 Shared Core

The Core project targets `net10.0` and links the application model files and `AlertStore.cs`. It also contains `PrometheusTargetParser.cs`. It is useful shared code, but it is not yet a complete cross-platform monitoring engine: the network polling and orchestration remain in the WPF application.

### 3.3 Configuration

`NotifierOptions` currently loads `appsettings.json` from the application directory. Defaults include:

- Prometheus: `http://127.0.0.1:9090/`
- Grafana: `http://127.0.0.1:3000/`
- Poll interval: 15 seconds, constrained to 5–300 seconds
- History retention: 90 days, constrained to 1–3650 days
- Notifications and sounds enabled by default
- Critical sound: Hand
- Warning sound: Exclamation
- Recovery sound: Asterisk, disabled by default

The current local MVP validates all configured endpoints as loopback URLs. That is an intentional security boundary for the current Windows application, not a suitable final configuration model for a remotely reachable backend.

Theme preference is stored separately in `%LOCALAPPDATA%\\IT-Notifier\\preferences.json`.

## 4. Data and behaviour that must not be lost

### 4.1 Alert identity and lifecycle

Preserve the existing identity fields and normalisation rules. The current fingerprint uses available values among:

`alertname`, `monitor_host`, `host`, `job`, `instance`, `resource`, `alert_type`.

The processor must preserve:

- One logical incident when equivalent alerts arrive from Prometheus and Grafana.
- Per-source snapshots, so one source's outage cannot resolve an alert still present in another source.
- A baseline per source, so the first successful poll does not replay old alerts.
- Pending-to-firing, severity escalation and resolution transitions.
- Suppressed alert handling.
- Stable ordering and useful source/host/service context in the UI and notification.

### 4.2 SQLite

The current database contains at least:

- `source_alerts`: last-known alert rows by source and fingerprint.
- `alert_events`: incident transition history.
- `app_meta`: per-source baseline markers.

The default database is `%LOCALAPPDATA%\\IT-Notifier\\events.db`. The application also recognises the previous `Infra-Notifier` directory and attempts a SQLite backup migration. The migration must retain the source database until the imported record counts and representative records are verified.

### 4.3 Notification semantics

The current Windows notification service plays the configured sound before checking whether visual notifications are enabled. Therefore the global sound and notification switches are independent and must remain independent.

Current incident notification types include firing, escalation and resolution. Source availability transitions are a separate requirement and need an explicit implementation in the new backend; they must not be inferred from the current incident event path.

## 5. Gaps, risks and required verification

| Finding | Risk | Required action |
|---|---|---|
| Polling timer and orchestration live in WPF startup | Monitoring stops when the desktop process exits | Move polling into a backend Worker Service |
| Core is only partially extracted | Reusing Core alone would not make the web product independent | Extract source adapters, normalisation and incident processing into platform-neutral services |
| SQLite is local to one Windows profile | Devices cannot share authoritative incident history | Introduce PostgreSQL and a verified SQLite import |
| Grafana token is in Windows Credential Manager | WSL2 worker cannot directly use the Windows credential target as its native secret store | Provision a separate backend secret in a protected WSL2 environment file/secret store; never copy it into Git |
| Loopback-only URL validation | Current options cannot represent a remote backend or remote monitoring source | Separate backend public/base URL from monitoring-source URLs and apply explicit allow-lists |
| WSL2 can stop with the host | Monitoring and push dispatch stop when the laptop sleeps or shuts down | Treat WSL2 as development/local-lab mode; production needs an always-on host |
| Mobile devices cannot use the laptop's loopback address | PWA on a phone cannot reach a service bound only to WSL/Windows loopback | Provide HTTPS reverse proxy and controlled LAN access for mobile testing |
| PWA push is OS/browser controlled | Delivery and sound cannot be guaranteed | Make push best-effort and retain server-side incident history |
| Source outage notifications are specified but not present in the current incident notification path | Feature parity can be overstated | Add explicit source-health transition tests and policy |
| Startup with Windows and throttling are planned, not confirmed | Migration may accidentally label planned features as existing | Keep them as roadmap items unless separately approved |
| Test coverage is strongest around AlertStore | API adapters, source failures, notification delivery and process restart need coverage | Add adapter contract, integration, persistence and end-to-end tests |

## 6. Acceptance matrix for parity

A replacement feature is not complete until the relevant automated and manual checks pass.

- [ ] First successful poll establishes a baseline without generating incident notifications.
- [ ] Empty successful Prometheus and Grafana responses are healthy.
- [ ] Prometheus outage preserves its last-known incidents.
- [ ] Grafana outage preserves its last-known incidents.
- [ ] Recovery of a source does not create false incident resolutions.
- [ ] Same alert from both sources creates one incident and one transition.
- [ ] Severity escalation creates one event.
- [ ] Pending-to-firing creates the expected transition.
- [ ] Suppressed alerts do not create unwanted notifications.
- [ ] PostgreSQL database and exporter failures are distinct.
- [ ] MySQL database and exporter failures are distinct.
- [ ] SQL Server service failure and recovery are represented correctly.
- [ ] Environment and service grouping matches the `monitor_host` and `monitor_service` rules.
- [ ] Incident history, retention and ordering match the current application.
- [ ] Existing SQLite data imports without loss or duplicate events.
- [ ] Theme preference imports and System/Light/Dark work.
- [ ] Tauri tray status, menu, hide-to-tray and explicit Exit work.
- [ ] Windows notifications and critical/warning/recovery sounds work with the window hidden.
- [ ] Notification and sound toggles remain independent.
- [ ] Backend continues polling with all clients disconnected.
- [ ] Backend restart does not lose incidents or replay a notification storm.
- [ ] Source outage/recovery notifications are implemented and tested as a separate event category.

## 7. Evidence and limitations

This audit is based on source files and repository documentation in the stated commit. It is not a fresh build, live API test, Windows notification test or deployment test. The README records earlier Windows 11 build/runtime validation and a controlled Windows Exporter lifecycle, but that evidence must be checked against the current commit before release.

The following documentation files need reconciliation after this audit:

- `docs/FEATURES.md`
- `docs/ARCHITECTURE.md`
- `docs/ROADMAP.md`
- `docs/DECISIONS.md`
- `docs/NOTIFICATIONS.md`
- `windows/IT-Notifier/README.md`

Several still contain the old `windows/InfraNotifier` paths or the 30 November reference date.
