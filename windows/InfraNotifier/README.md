# Infrastructure Notifier

**Project/repository name:** Infra-Notifier  
**Windows application:** Infrastructure Notifier

A local-first Windows system-tray companion for the Prometheus and Grafana monitoring lab.

## Architecture decisions

| Area | MVP decision |
|---|---|
| Execution | Local Windows desktop process in the signed-in user's session |
| Desktop UI | WPF main window plus Windows Forms system-tray icon |
| Runtime | .NET 10 LTS |
| Native notifications | Windows App SDK AppNotificationManager |
| Sources | Both Prometheus and Grafana |
| Prometheus endpoint | GET /api/v1/alerts |
| Grafana endpoint | GET /api/alertmanager/grafana/api/v2/alerts |
| Polling | 15 seconds by default |
| Deduplication | Stable identity fingerprint derived from alert labels |
| Local persistence | SQLite in LocalAppData |
| Default history retention | 90 days |
| Secrets | Grafana read-only service-account token in Windows Credential Manager |
| Network exposure | Outbound loopback requests only; no inbound receiver |

Grafana remains the central metrics and incident-history interface. Loki continues to store Grafana alert state transitions. The Notifier keeps its own local event history for quick review and notification delivery.

## Sources and event handling

Prometheus and Grafana are polled independently. A successful empty response means that source is healthy with no active alerts; an HTTP or connectivity failure means that source is unavailable.

Source-specific alert responses are converted to a common model. A stable fingerprint is generated from alert identity labels such as alert name, monitor host, job, instance and resource. This allows an equivalent alert returned by both sources to be shown once.

Each source establishes its own baseline on its first successful snapshot. Existing alerts from that source are not replayed as new incidents when it first becomes reachable. Later firing, severity escalation and recovery transitions are written to SQLite. A failed source does not clear its last known state or generate a false recovery.

Overall status rules:

- **Healthy / green:** both sources respond and there are no active warning or critical alerts.
- **Warning / amber:** at least one warning is active, or only one source is available.
- **Critical / red:** an active critical alert exists while at least one source is reachable.
- **Unknown / grey:** neither source is reachable.

## Grafana authentication

Grafana requires an authenticated request for its active alert API. Create a Grafana service account, assign the built-in Viewer role, and create a token. The Viewer role provides read access to alert instances; do not grant Editor or Admin to this application.

Open **Windows Credential Manager → Windows Credentials → Add a generic credential**:

| Field | Value |
|---|---|
| Internet or network address | InfraNotifier/Grafana |
| User name | token |
| Password | Grafana service-account token |

The token is read at runtime through Windows Credential Manager. It must not be placed in appsettings.json, source code, command-line arguments or Git. If the credential is missing or rejected, the Grafana source shows as unavailable while Prometheus polling continues.

## Configuration

Settings are in appsettings.json:

| Property | Default |
|---|---|
| PrometheusBaseUrl | http://127.0.0.1:9090/ |
| GrafanaBaseUrl | http://127.0.0.1:3000/ |
| DashboardUrl | http://127.0.0.1:3000/ |
| GrafanaCredentialTarget | InfraNotifier/Grafana |
| PollIntervalSeconds | 15 |
| HistoryRetentionDays | 90 |
| NotificationsEnabled | true |
| SoundsEnabled | true |
| CriticalSound | Hand |
| WarningSound | Exclamation |
| RecoverySound | Asterisk |
| RecoverySoundEnabled | false |

Allowed sound names: Asterisk, Beep, Exclamation, Hand and Question. URLs must be absolute HTTP or HTTPS loopback URLs in this local MVP. Poll intervals must be from 5 to 300 seconds; history retention must be from 1 to 3650 days.

SQLite database path:

~~~text
%LOCALAPPDATA%\Infra-Notifier\events.db
~~~

## Build and run

Prerequisites:

- Windows 11.
- .NET 10 SDK.
- Network access to NuGet during the first restore.
- Prometheus and Grafana reachable from Windows at the configured loopback URLs.

Run from PowerShell in the project directory:

~~~powershell
dotnet restore
dotnet build --configuration Release
dotnet run
~~~

Run the application as the normal signed-in user, not elevated as Administrator. Windows App SDK app notifications are not supported for elevated processes.

Closing the main window hides it in the system tray. Use the tray menu's Exit command to stop the application.

## Local networking

The monitoring services are in Ubuntu on WSL2, while the Notifier runs in Windows. The application expects Windows to reach WSL2 services through loopback forwarding at 127.0.0.1. Validate these URLs in PowerShell before starting the application:

~~~powershell
Invoke-WebRequest http://127.0.0.1:9090/-/ready
Invoke-WebRequest http://127.0.0.1:3000/api/health
~~~

If WSL2 is stopped, both sources become unavailable and the tray changes to Unknown. A single source failure changes the overall state to Warning and preserves the last known alerts from that source.

The MVP opens no inbound listener and requires no Windows Firewall rule for alert delivery.

## Native notifications and sounds

Local app notifications use Windows App SDK AppNotificationManager. Sounds are Windows system sounds and can be switched on/off globally or selected independently for critical and warning events. Recovery sound is optional and disabled by default.

The app must be registered with Windows App SDK before it can send local app notifications. A tray balloon is used only as a fallback if native notification delivery fails, to avoid duplicate notifications.

## Security

- Store the Grafana token in Windows Credential Manager.
- Do not run the application as Administrator.
- Do not add remote URLs to the local-MVP configuration.
- Do not add an inbound listener or open firewall ports for this polling design.
- Treat the SQLite event database as local operational data; do not commit or publish it.
- Notification contents should not contain credentials or other secrets.

## MVP status

- **[CREATED]** WPF window with separate Active alerts and Incident history tabs, plus the system-tray lifecycle.
- **[CREATED]** Prometheus and Grafana API polling.
- **[CREATED]** Common alert model and cross-source deduplication.
- **[CREATED]** SQLite local state and incident history.
- **[CREATED]** Native Windows notifications and configurable system sounds.
- **[CREATED]** Grafana credential reader using Windows Credential Manager.
- **[CREATED]** Windows CI build workflow.
- **[VALIDATED]** Windows CI compilation on Windows Server 2025 with .NET SDK 10.0.404, 0 warnings and 0 errors.
- **[PENDING]** Runtime and end-to-end validation on the target Windows 11 machine.
- **[PENDING]** Validate actual response parsing on the lab's Prometheus 3.16.0 and Grafana 13.3.2.
- **[PENDING]** Validate Windows toast registration, WSL2 loopback access, alert firing, escalation and recovery.
- **[PENDING]** Settings UI, quiet hours, start-up registration and installer.

## Independence

This is an independent implementation. It does not copy code, visual identity, icons, artwork or proprietary resources from MySQL Notifier and is not affiliated with Oracle or MySQL.