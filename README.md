# IT-Notifier

**Product and application:** Infrastructure Notifier  
**GitHub repository:** `IT-Notifier` (renamed from `infra-notifier`)  
**Repository rename:** completed on GitHub. Canonical repository: `https://github.com/DegsTerin/IT-Notifier`.

IT-Notifier is the repository and project name. Infrastructure Notifier is the Windows application and product. It is a local-first infrastructure monitoring solution. It combines Ansible, Prometheus, Grafana and Loki with a Windows desktop companion that displays monitoring status, active alerts and a local incident history.

## Product layers

1. **Monitoring and metrics:** Prometheus collects metrics from Linux and Windows exporters.
2. **Dashboards and alerting:** Grafana provides the central monitoring interface, managed alert rules and alert-state history.
3. **Log-backed alert history:** Loki stores Grafana alert state transitions.
4. **Windows companion:** Infrastructure Notifier aggregates Prometheus and Grafana alert APIs, displays source health and alerts, stores local transitions and can raise native Windows notifications.

Infrastructure Notifier complements the monitoring stack. It does not replace Prometheus, Grafana or Loki.

## Architecture

~~~mermaid
flowchart TB
  subgraph Linux[Ubuntu 24.04 on WSL2]
    P[Prometheus]
    G[Grafana dashboards and alerting]
    L[Loki alert state history]
    G -->|State transitions| L
  end
  E[Linux and Windows exporters] --> P
  P --> G
  subgraph Windows[Windows 11 user session]
    N[Infrastructure Notifier WPF application]
    DB[(Local SQLite history)]
    TR[System tray and status icons]
    W[Native Windows notifications and sounds]
    N --> DB
    N --> TR
    N --> W
  end
  P -->|Local API polling| N
  G -->|Local API polling| N
~~~

## Current monitoring lab

| Component | Purpose | Current status |
|---|---|---|
| Prometheus 3.16.0 | Metrics collection and storage | Applied; Windows API readiness check returned HTTP 200 |
| Grafana OSS 13.3.2 | Dashboards and managed alert rules | Applied; Windows health check returned HTTP 200; authenticated API connected in Infrastructure Notifier |
| Loki | Grafana alert state history | Applied; service readiness and persistence across a Loki process restart were verified |
| Ansible | Linux installation and configuration | Applied; Loki systemd group correction is automated |
| Node Exporter | Ubuntu Server on Hyper-V and Ubuntu on WSL2 | Applied |
| Windows Exporter 0.32.1 | Windows host metrics | Applied |
| Infrastructure Notifier | Windows desktop companion | WPF build, application startup and basic Prometheus/Grafana connectivity validated on Windows 11 |

Monitored environments:

| Environment | Exporter | Prometheus label |
|---|---|---|
| Ubuntu Server on Hyper-V | Node Exporter | `Ubuntu Server - Hyper-V` |
| Ubuntu 24.04 on WSL2 | Node Exporter | `Ubuntu 24.04 - WSL2` |
| Windows 11 host | Windows Exporter | `Windows 11 - Notebook` |

## Infrastructure Notifier Windows application

The WPF/.NET 10 application source is currently in the pull request branch `feature/infra-notifier-local-mvp`, not in `main`. Pull request [#1](https://github.com/DegsTerin/IT-Notifier/pull/1) remains open as Draft.

The application project is currently stored at `windows/InfraNotifier`. The directory, project filename and C# namespace retain their original technical identifiers for compatibility with the existing local setup; the visible product name is Infrastructure Notifier.

Implemented in the current branch:

- WPF window with Active alerts and Incident history views.
- Custom system-tray server icon and status menu with Healthy, Warning, Critical and Unknown states.
- Windows-aware System theme plus selectable Light and Dark appearances.
- Status cards, severity-aware alert rows, incident history and manual refresh control.
- Independent Prometheus and Grafana polling, using `GET /api/v1/alerts` and `GET /api/alertmanager/grafana/api/v2/alerts`.
- Prometheus active-target polling through `GET /api/v1/targets?state=active`, grouping targets by the `monitor_host` label to report unique environment availability separately from API connectivity.
- Common alert model and cross-source deduplication.
- SQLite storage for current alert state and incident transitions.
- Windows App SDK notification integration and configurable Windows system sounds.
- Configurable polling, retention and notification preferences.
- Grafana read-only token retrieval through Windows Credential Manager.
- Windows GitHub Actions build workflow.

### Windows 11 validation completed

The following smoke checks were completed on 29 November 2026 with Windows PowerShell 7.7.0 and .NET SDK 10.0.404:

- `dotnet restore` completed successfully.
- `dotnet build --configuration Release` completed successfully.
- The WPF application opened successfully.
- Windows could reach Prometheus at `http://127.0.0.1:9090/-/ready` (HTTP 200).
- Windows could reach Grafana at `http://127.0.0.1:3000/api/health` (HTTP 200; database reported `ok`; version 13.3.2).
- Inside Infrastructure Notifier, Prometheus and Grafana both reported `Connected · 0 active`, and the overall status was `Healthy`.
- The local SQLite database was created under `%LOCALAPPDATA%/Infra-Notifier/events.db`.

This confirms basic startup, API connectivity, authentication and empty-alert response handling. It does **not** yet prove the complete incident lifecycle.

### Still to validate

- A real or controlled alert appearing in Infrastructure Notifier.
- Severity escalation, incident history insertion and recovery handling.
- Native Windows toast delivery and sound playback.
- Source-unavailable behaviour and automatic recovery after WSL2/service downtime.
- History retention and database restart/recovery behaviour.
- Startup registration, installer, signing and release packaging.

A dedicated xUnit project now covers alert baseline handling, cross-source deduplication, escalation, recovery and source-unavailability state preservation. GitHub Actions runs these tests before building the WPF application. See the [Windows acceptance test plan](docs/validation/windows-acceptance-test-plan.md) for the manual theme and controlled exporter outage/recovery checks. These new tests must pass before the PR is considered ready.

See [the Windows 11 validation record](docs/validation/windows-11-mvp-2026-11-29.md) and the [application operating guide](windows/InfraNotifier/README.md).

## Build and run on Windows

Prerequisites: Windows 11 and the .NET 10 SDK. Restore requires NuGet access on first run. Run Infrastructure Notifier as the normal signed-in user, not elevated as Administrator; Windows App SDK app notifications are not supported for elevated processes.

~~~powershell
Set-Location .\windows\InfraNotifier
dotnet restore
dotnet build --configuration Release
dotnet run --configuration Release
~~~

The main window closing button hides the application in the system tray. Select **Exit** from the tray menu to stop it.

## Grafana credential

The Grafana API uses a read-only service-account token. Create a service account with the Viewer role and store its token in **Windows Credential Manager → Windows Credentials → Add a generic credential**.

| Field | Value |
|---|---|
| Internet or network address | `InfraNotifier/Grafana` |
| User name | `token` |
| Password | The Grafana service-account token |

The credential target retains its original identifier so the existing local token continues to work after the visible rebrand. Do not put the token in source code, `appsettings.json`, command-line arguments or Git.

## Local data and compatibility identifiers

The existing local SQLite database is kept at:

~~~text
%LOCALAPPDATA%\Infra-Notifier\events.db
~~~

The folder name and credential target are retained intentionally during this rebrand. This avoids silently creating a second history database or breaking the currently configured Grafana credential. A future storage-path migration must explicitly move the database and preserve its contents.

## Repository structure

- `AGENTS.md`: technical dossier, operating guide, rebuild plan and development instructions.
- `playbooks/` and `roles/`: Ansible automation for the monitoring stack.
- `windows/InfraNotifier/`: WPF application source, configuration and operating guide (legacy technical folder name).
- `.github/workflows/infra-notifier.yml`: Windows restore/build workflow (legacy workflow filename).

Project documentation and source comments use English (United Kingdom). Keep local inventories, credentials, tokens, private addresses and runtime database files out of Git.

## Scope and roadmap

The current milestone is a local Windows MVP. Remote agents, multiple database engines, SNMP, application monitoring, centralised management, quiet hours, automatic startup, installer and production release hardening remain future work.

No open-source licence has been selected yet. Do not assume redistribution rights until a licence is added.
