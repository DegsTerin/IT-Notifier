# IT-Notifier

IT-Notifier is a local-first infrastructure monitoring project combining Ansible automation, Prometheus metrics, Grafana dashboards and alerting, Loki-backed alert history, and a Windows desktop companion.

**Windows application:** IT-Notifier  
**Canonical repository:** https://github.com/DegsTerin/IT-Notifier


## Mandatory infrastructure workflow

**Ansible must be prepared and validated before installing or configuring any database, monitoring platform, exporter, infrastructure service or application dependency in a new or rebuilt environment.** Remote access and connectivity must be verified for every environment in scope before deployment begins.

Follow the [Ansible-first infrastructure workflow](docs/ansible-first.md). This is a prerequisite for future provisioning and changes; it does not require reinstalling the existing, operational monitoring lab.

## Architecture

- **Automation:** Ansible provisions and configures the Linux monitoring stack.
- **Metrics:** Prometheus collects metrics from Linux and Windows exporters.
- **Dashboards and alerting:** Grafana provides dashboards, alert rules and alert-state history integration.
- **Logs and alert history:** Loki stores Grafana alert-state transitions.
- **Windows companion:** IT-Notifier polls Prometheus and Grafana, shows source and environment health, maintains a local SQLite incident history, and raises Windows notifications.

The Windows application is a companion, not a replacement for Prometheus or Grafana. It uses outbound API polling and does not expose an inbound webhook server.

## Cross-platform backend work

The target architecture is now being implemented incrementally:

- **Backend:** .NET 10 API and Worker with PostgreSQL persistence, running in WSL2 for the local lab.
- **Web and mobile:** React + TypeScript PWA, with GitHub Pages hosting the static frontend only.
- **Windows target:** Tauri 2 desktop shell in draft PR #35, reusing the shared React UI.
- **Notifications:** VAPID Web Push for supported browser/PWA devices.
- **Authentication:** OIDC/JWT for remote API access.

The backend and PWA work is being delivered through draft pull requests. The WPF application remains intact until the Tauri replacement reaches feature parity. GitHub Pages does not host the API, Worker or database.

See [the WSL2 backend deployment guide](docs/deployment/wsl2-backend.md) for the deployment template and its network/security requirements. See [the Tauri desktop guide](desktop/ITNotifier.Tauri/README.md) for Windows build and runtime requirements. The [Tauri Windows acceptance plan](docs/validation/tauri-windows-acceptance.md) defines the required migration checks.

## Windows application

The maintained WPF/.NET 10 application and its shared core/tests are:

- `windows/IT-Notifier/` – WPF application, themes, assets and configuration.
- `windows/IT-Notifier.Core/` – shared parsing and monitoring logic.
- `windows/IT-Notifier.Tests/` – xUnit automated tests.
- `windows/IT-Notifier/README.md` – application configuration, security and operating guide.
- `docs/validation/windows-acceptance-test-plan.md` – manual acceptance checks.
- `docs/validation/windows-11-mvp-2026-11-29.md` – recorded Windows 11 build and runtime validation.

The application includes active alerts, incident history, Prometheus target grouping by `monitor_host`, per-source health, SQLite persistence, System/Light/Dark themes, a status-aware tray icon and Windows notifications. Grafana credentials are read from Windows Credential Manager. Secrets must not be committed.

An earlier webhook-based prototype has been moved to `archive/IT-Notifier-Legacy/` for reference. It is not maintained, built by CI or part of the supported application.

## Current validation

The maintainer's Windows 11 record documents a successful .NET 10 restore/build, application startup and Prometheus/Grafana connectivity. A controlled Windows Exporter alert firing/recovery cycle was also manually observed, including incident history and user-reported notification/sound delivery.

Automated tests cover alert baseline handling, cross-source deduplication, escalation, recovery and source-unavailability state preservation. The consolidated CI workflow runs those tests before building the WPF application. Check the GitHub Actions runs for the result of the current commit; do not infer CI success from the presence of a workflow file.

Remaining validation includes cross-source duplicate delivery, severity escalation, Prometheus-only behaviour, monitoring-source outages and recovery, and repeatable end-to-end notification checks. See the validation documents for the current scope.

## Build and run on Windows

Prerequisites: Windows 11 and the .NET 10 SDK. Run PowerShell from the repository root:

```powershell
dotnet restore .\windows\IT-Notifier.Tests\IT-Notifier.Tests.csproj
dotnet test .\windows\IT-Notifier.Tests\IT-Notifier.Tests.csproj --configuration Release
dotnet build .\windows\IT-Notifier\IT-Notifier.csproj --configuration Release
dotnet run --project .\windows\IT-Notifier\IT-Notifier.csproj --configuration Release
```

Run the application as the normal signed-in user, not elevated as Administrator. The main window can be hidden to the system tray; use **Exit** in the tray menu to stop the application.

## Repository structure

- `AGENTS.md` – technical dossier and instructions for contributors and coding agents.
- `inventory/`, `playbooks/`, `roles/` – Ansible inventory examples and automation.
- `docs/` – product architecture, feature inventory, roadmap, design, lab and validation records.
- `windows/IT-Notifier/`, `windows/IT-Notifier.Core/`, `windows/IT-Notifier.Tests/` – maintained Windows application.
- `archive/IT-Notifier-Legacy/` – archived webhook prototype, retained for reference.
- `.github/workflows/infra-notifier.yml` – backend and Windows test/build workflow.
- `.github/workflows/wsl-backend-validation.yml` – Docker Compose and backend image validation.
- `.github/workflows/tauri-windows-validation.yml` – Windows Tauri installer build.

Keep real inventories, private addresses, credentials, tokens, local databases and generated build output out of Git. Human-readable project documentation uses English (UK).

## Scope

The current milestone is the cross-platform migration while preserving the WPF application. Tauri packaging is in progress. SQLite history import, SignalR, native notification delivery after app exit, updater, installer signing and production release hardening remain future work.

No open-source licence has been selected. Do not assume redistribution rights until a licence is added.
