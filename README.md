# Infra-Notifier

**Product:** Infrastructure Notifier  
**Repository rename:** proposed; the GitHub repository is still named `infrastructure-monitor` until its owner changes it in GitHub Settings.

Infra-Notifier is a local-first infrastructure monitoring project. It combines Prometheus, Grafana, Loki and Ansible with a Windows companion application for tray status, native notifications and a local incident journal.

## Product layers

1. **Grafana:** detailed metrics, active alerts and central incident-state history. Loki stores Grafana alert state transitions.
2. **Windows notifications:** native Windows app notifications and configurable system sounds.
3. **Infrastructure Notifier:** a local Windows system-tray application with state icons, source health, deduplicated alerts, an active-alert list and a local incident history.

Grafana remains the central monitoring interface. The Notifier does not replace Prometheus, Grafana or Loki.

## Architecture

~~~mermaid
flowchart TB
  subgraph Linux[Ubuntu 24.04 on WSL2]
    P[Prometheus]
    G[Grafana Alerting and dashboards]
    L[Loki state history]
    G -->|Alert state transitions| L
  end
  E[Linux and Windows exporters] --> P
  P --> G
  subgraph Windows[Windows 11 user session]
    N[Infrastructure Notifier]
    DB[(Local SQLite history)]
    TR[System tray and status icons]
    W[Windows native notifications and sounds]
    N --> DB
    N --> TR
    N --> W
  end
  P -->|Local API polling| N
  G -->|Local API polling| N
~~~

### Local execution decisions

| Concern | MVP decision |
|---|---|
| Execution | Local Windows desktop process in the signed-in user's session |
| Alert sources | Both Prometheus and Grafana |
| Prometheus API | GET `/api/v1/alerts` |
| Grafana API | GET `/api/alertmanager/grafana/api/v2/alerts` |
| Poll interval | 15 seconds by default |
| Deduplication | Stable alert identity derived from labels shared by both sources |
| Local history | SQLite in `%LOCALAPPDATA%/Infra-Notifier` |
| Default retention | 90 days |
| Native notifications | Windows App SDK `AppNotificationManager` |
| Sounds | Configurable Windows system sounds by severity and recovery |
| Inbound ports | None; the application only calls loopback APIs |
| Grafana token | Read-only service-account token in Windows Credential Manager |

The MVP uses polling rather than webhooks. It does not require a standalone Prometheus Alertmanager service, an inbound listener or an additional Windows Firewall rule. Windows-to-WSL2 loopback access must still be validated on the target machine.

## Current monitoring lab

| Component | Purpose | Status |
|---|---|---|
| Prometheus 3.16.0 | Metrics collection and storage | Applied; history observed before and after host restart |
| Grafana OSS 13.3.2 | Dashboards and managed alert rules | Applied |
| Grafana Loki | Grafana alert state history | Applied; readiness and service-restart persistence tested |
| Ansible | Linux installation and configuration | Applied; Loki systemd group fix automated |
| Node Exporter | Ubuntu Server and WSL2 metrics | Applied |
| Windows Exporter 0.32.1 | Windows metrics | Applied |
| Infrastructure Notifier | Windows companion app | Initial MVP scaffold created; Windows build pending |

Monitored lab targets:

| Environment | Exporter | Prometheus label |
|---|---|---|
| Ubuntu Server on Hyper-V | Node Exporter | `Ubuntu Server - Hyper-V` |
| Ubuntu 24.04 on WSL2 | Node Exporter | `Ubuntu 24.04 - WSL2` |
| Windows 11 host | Windows Exporter | `Windows 11 - Notebook` |

## Infrastructure Notifier MVP

The initial project is in `windows/InfraNotifier`.

Included in the current scaffold:

- WPF window and Windows system-tray icon with Healthy, Warning, Critical and Unknown colours.
- Independent polling of Prometheus and Grafana active-alert APIs.
- Normalised alert model and cross-source deduplication.
- SQLite current-state and incident-transition history.
- Native Windows app notifications with system-sound selection.
- Configurable polling interval and history retention.
- Grafana token access through Windows Credential Manager.

Not yet validated:

- Windows build and startup.
- Exact alert response parsing on the installed Prometheus and Grafana versions.
- Grafana service-account token permissions and Credential Manager integration.
- Native notification registration and delivery on the target Windows 11 installation.
- WSL2-to-Windows loopback access.
- Firing, severity escalation, recovery and full outage test scenarios.

## Build and run on Windows

Prerequisites: Windows 11 and the .NET 10 SDK. The application uses .NET 10 LTS and Windows App SDK 2.7.0. Run it as the normal signed-in user, not elevated as Administrator; Windows App SDK app notifications are not supported for elevated applications.

~~~powershell
cd windows/InfraNotifier
dotnet restore
dotnet build --configuration Release
dotnet run
~~~

### Configure Grafana access

Create a Grafana service account with the Viewer role, which grants read access to Grafana alert rules, notification resources and alert instances in Grafana OSS, then generate a token. Do not grant Editor or Admin to this application. In Windows, open **Credential Manager → Windows Credentials → Add a generic credential** and enter:

| Field | Value |
|---|---|
| Internet or network address | `InfraNotifier/Grafana` |
| User name | `token` |
| Password | The Grafana service-account token |

Do not put the token in `appsettings.json`, source code, command-line arguments, or Git. Without this credential, Prometheus polling can still work, but the Grafana source will be shown as unavailable.

### Local settings

Defaults are in `windows/InfraNotifier/appsettings.json`:

| Setting | Default |
|---|---|
| Prometheus URL | `http://127.0.0.1:9090/` |
| Grafana URL | `http://127.0.0.1:3000/` |
| Poll interval | 15 seconds |
| Local history retention | 90 days |
| Notifications | Enabled |
| Sounds | Enabled |
| Critical sound | Hand |
| Warning sound | Exclamation |
| Recovery sound | Asterisk, disabled by default |

Only loopback HTTP/HTTPS URLs are accepted in this local MVP.

SQLite database: `%LOCALAPPDATA%/Infra-Notifier/events.db`.

Closing the main window hides it in the system tray. Select **Exit** from the tray menu to stop the application.

## Repository and development

Human-readable project documentation and source comments use British English. The repository includes:

- `AGENTS.md`: technical dossier, operating guide and development rules.
- `playbooks/` and `roles/`: Ansible automation for the Linux monitoring stack.
- `windows/InfraNotifier/`: Windows application.
- `.github/workflows/infra-notifier.yml`: Windows CI build workflow.

The application is developed on `feature/infra-notifier-local-mvp`. The MVP has not been merged into `main` and must pass the Windows build before it is treated as validated.

## Database and network expansion

The platform is designed to add database exporters (MySQL, MariaDB, PostgreSQL, SQL Server, Oracle, MongoDB and Redis), application metrics, SNMP devices, Blackbox probes and APIs. A reachable IP address alone does not expose CPU, memory, temperature or interface metrics; those require an exporter, agent, SNMP, an API or a supported protocol.

## Security

- Keep local inventories, private addresses, passwords, tokens, SSH keys and credentials out of Git.
- Use Ansible Vault for automation secrets.
- Store the Grafana token in Windows Credential Manager.
- Keep Prometheus, Grafana and Loki bound to loopback in this lab.
- Restrict exporter ports by firewall and source address.
- Do not run the Notifier elevated; do not expose an inbound listener in the polling MVP.
- Never commit SQLite database files or monitoring data.

## Branding and independence

Infra-Notifier and Infrastructure Notifier are independent project names. MySQL Notifier is referenced only as the high-level product concept that motivated a system-tray notifier. This project does not copy code, artwork, icons, brand assets or proprietary resources and is not affiliated with Oracle or MySQL.

An open-source licence has not yet been selected. Do not assume redistribution rights until a licence is added.

## Roadmap

| Phase | Deliverable | Status |
|---|---|---|
| 1 | Windows and Linux monitoring lab | Complete |
| 2 | Prometheus and Grafana | Applied |
| 3 | Ansible automation | Applied; evolving |
| 4 | Infrastructure Overview dashboard | Version 0.3.4 restored and applied |
| 5 | Grafana alert rules and Loki history | Functionally validated |
| 6 | Infrastructure Notifier local MVP | Scaffold created; Windows build pending |
| 7 | Notification settings, quiet hours and installer | Pending |
| 8 | Database exporters | Planned |
| 9 | SNMP, application and API monitoring | Planned |
| 10 | Full clean rebuild and release | Pending |

---

**Project:** Infra-Notifier  
**Product:** Infrastructure Notifier  
**Technical dossier:** `AGENTS.md`