# IT-Notifier

IT-Notifier is a local-first infrastructure monitoring project combining Ansible automation, Prometheus metrics, Grafana dashboards and alerting, Loki-backed alert history, and a Windows desktop companion.

**Windows application:** Infrastructure Notifier  
**Canonical repository:** https://github.com/DegsTerin/IT-Notifier

## Architecture

- **Automation:** Ansible provisions and configures the Linux monitoring stack.
- **Metrics:** Prometheus collects metrics from Linux and Windows exporters.
- **Dashboards and alerting:** Grafana provides dashboards, alert rules and alert-state history integration.
- **Logs and alert history:** Loki stores Grafana alert-state transitions.
- **Windows companion:** Infrastructure Notifier polls Prometheus and Grafana, shows source and environment health, maintains a local SQLite incident history, and raises Windows notifications.

The Windows application is a companion, not a replacement for Prometheus or Grafana. It uses outbound API polling and does not expose an inbound webhook server.

## Product documentation

The current cross-platform direction is documented separately from the validated WPF baseline. The proposed migration must preserve all existing WPF capabilities and is not approved for cutover until feature parity is demonstrated.

- [Feature inventory](docs/FEATURES.md) – current capabilities, planned cross-platform requirements and behavioural invariants.
- [Architecture](docs/ARCHITECTURE.md) – current architecture, proposed target architecture, responsibilities and open technical decisions.
- [Roadmap](docs/ROADMAP.md) – phased migration plan and exit criteria.
- [Architecture decisions](docs/DECISIONS.md) – accepted product constraints and proposals awaiting validation.
- [Notification requirements](docs/NOTIFICATIONS.md) – Windows, Android, iOS and browser notification behaviour and acceptance tests.

## Windows application

The maintained WPF/.NET 10 application and its shared core/tests are:

- `windows/InfraNotifier/` – WPF application, themes, assets and configuration.
- `windows/InfraNotifier.Core/` – shared parsing and monitoring logic.
- `windows/InfraNotifier.Tests/` – xUnit automated tests.
- `windows/InfraNotifier/README.md` – application configuration, security and operating guide.
- `docs/validation/windows-acceptance-test-plan.md` – manual acceptance checks.
- `docs/validation/windows-11-mvp-2026-11-29.md` – recorded Windows 11 build and runtime validation.

The application includes active alerts, incident history, Prometheus target grouping by `monitor_host`, per-source health, SQLite persistence, System/Light/Dark themes, a status-aware tray icon and Windows notifications. Grafana credentials are read from Windows Credential Manager. Secrets must not be committed.

An earlier webhook-based prototype has been moved to `archive/InfrastructureNotifier/` for reference. It is not maintained, built by CI or part of the supported application.

## Current validation

The maintainer's Windows 11 record documents a successful .NET 10 restore/build, application startup and Prometheus/Grafana connectivity. A controlled Windows Exporter alert firing/recovery cycle was also manually observed, including incident history and user-reported notification/sound delivery.

Automated tests cover alert baseline handling, cross-source deduplication, escalation, recovery and source-unavailability state preservation. The consolidated CI workflow runs those tests before building the WPF application. Check the GitHub Actions runs for the result of the current commit; do not infer CI success from the presence of a workflow file.

Remaining validation includes cross-source duplicate delivery, severity escalation, Prometheus-only behaviour, monitoring-source outages and recovery, and repeatable end-to-end notification checks. See the validation documents for the current scope.

## Build and run on Windows

Prerequisites: Windows 11 and the .NET 10 SDK. Run PowerShell from the repository root:

```powershell
dotnet restore .\windows\InfraNotifier.Tests\InfraNotifier.Tests.csproj
dotnet test .\windows\InfraNotifier.Tests\InfraNotifier.Tests.csproj --configuration Release
dotnet build .\windows\InfraNotifier\InfraNotifier.csproj --configuration Release
dotnet run --project .\windows\InfraNotifier\InfraNotifier.csproj --configuration Release
```

Run the application as the normal signed-in user, not elevated as Administrator. The main window can be hidden to the system tray; use **Exit** in the tray menu to stop the application.

## Repository structure

- `AGENTS.md` – technical dossier and instructions for contributors and coding agents.
- `inventory/`, `playbooks/`, `roles/` – Ansible inventory examples and automation.
- `docs/` – product architecture, feature inventory, roadmap, design, lab and validation records.
- `windows/InfraNotifier/`, `windows/InfraNotifier.Core/`, `windows/InfraNotifier.Tests/` – maintained Windows application.
- `archive/InfrastructureNotifier/` – archived webhook prototype, retained for reference.
- `.github/workflows/infra-notifier.yml` – single Windows test/build workflow.

Keep real inventories, private addresses, credentials, tokens, local databases and generated build output out of Git. Human-readable project documentation uses English (UK).

## Scope

The current milestone is a local Windows MVP. Remote agents, additional database and network-device integrations, centralised management, installer, code signing and production release hardening remain future work.

No open-source licence has been selected. Do not assume redistribution rights until a licence is added.
