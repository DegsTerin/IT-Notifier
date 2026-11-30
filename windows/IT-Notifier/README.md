# IT-Notifier for Windows

**Repository/project:** IT-Notifier

IT-Notifier is a local Windows system-tray companion for the Prometheus and Grafana monitoring lab.

## Current status

| Validation | Result |
|---|---|
| .NET restore on Windows 11 | Passed |
| Release build on Windows 11 | Passed |
| WPF application startup | Confirmed |
| Prometheus API connectivity | Connected; zero active alerts during the smoke test |
| Grafana API connectivity and service-account credential | Connected; zero active alerts during the smoke test |
| Overall application state | Healthy during the smoke test |
| Controlled Windows Exporter firing and recovery | Manually validated on Windows 11; Firing/Resolved history and final Healthy state observed |
| Native notification and alert sound | User-reported working during the controlled exporter test |

The controlled Windows Exporter outage/recovery test has now been exercised manually. The user observed the Critical alert in Active alerts, Firing/Resolved history, notification and sound, and a final Healthy state after the service was restored. The detailed evidence and remaining checks are recorded in [the Windows 11 validation log](../../docs/validation/windows-11-mvp-2026-11-29.md).

## Architecture decisions

| Area | MVP decision |
|---|---|
| Execution | Local Windows desktop process in the signed-in user's session |
| Desktop UI | WPF main window with System/Light/Dark themes plus Windows Forms system tray |
| Runtime | .NET 10 LTS |
| Native notifications | Windows App SDK `AppNotificationManager` |
| Sources | Both Prometheus and Grafana |
| Prometheus endpoint | `GET /api/v1/alerts` |
| Grafana endpoint | `GET /api/alertmanager/grafana/api/v2/alerts` |
| Polling | 15 seconds by default |
| Deduplication | Stable alert identity fingerprint derived from alert labels |
| Local persistence | SQLite in LocalAppData |
| Default history retention | 90 days |
| Secrets | Grafana read-only service-account token in Windows Credential Manager |
| Network exposure | Outbound loopback requests only; no inbound receiver |

Grafana remains the central metrics and incident-history interface. Loki stores Grafana alert state transitions. IT-Notifier maintains its own local event history for quick review and notification delivery.

## Sources and event handling

Prometheus and Grafana are polled independently. A successful empty response means that the source is healthy with no active alerts; an HTTP or connectivity failure means that the source is unavailable.

Source-specific alert responses are converted to a common model. A stable fingerprint is generated from alert identity labels, including alert name, monitor host, job, instance and resource where available. This allows an equivalent alert returned by both sources to be shown once.

Each source establishes its own baseline on its first successful snapshot. Existing alerts from that source are not replayed as new incidents when it first becomes reachable. Later firing, severity escalation and recovery transitions are written to SQLite. A failed source does not clear its last known state or generate a false recovery.

Overall status rules:

- **Healthy / green:** both sources respond and there are no active warning or critical alerts.
- **Warning / amber:** at least one warning is active, or only one source is available.
- **Critical / red:** an active critical alert exists while at least one source is reachable.
- **Unknown / grey:** neither source is reachable.

These transitions are implemented in the MVP. A controlled Windows Exporter failure/recovery cycle has been manually observed, including Critical alert display, Firing/Resolved history and return to Healthy. Notification and sound delivery were user-reported working. Cross-source deduplication, escalation, Prometheus-only alerts and Prometheus/Grafana source-outage behaviour still require dedicated end-to-end tests.

## Grafana authentication

Grafana requires an authenticated request for its active-alert API. Create a Grafana service account, assign the built-in Viewer role, and create a token. Do not grant Editor or Admin to this application.

Open **Windows Credential Manager → Windows Credentials → Add a generic credential**:

| Field | Value |
|---|---|
| Internet or network address | `IT-Notifier/Grafana` |
| User name | `token` |
| Password | Grafana service-account token |

The canonical credential target is `IT-Notifier/Grafana`. The reader also checks the legacy `InfraNotifier/Grafana` target so existing installations continue to work without re-entering the token. The token is read at runtime through Windows Credential Manager. It must not be placed in `appsettings.json`, source code, command-line arguments or Git.

## Configuration

Settings are in `appsettings.json`:

| Property | Default |
|---|---|
| PrometheusBaseUrl | `http://127.0.0.1:9090/` |
| GrafanaBaseUrl | `http://127.0.0.1:3000/` |
| DashboardUrl | `http://127.0.0.1:3000/` |
| GrafanaCredentialTarget | `IT-Notifier/Grafana` |
| PollIntervalSeconds | 15 |
| HistoryRetentionDays | 90 |
| NotificationsEnabled | true |
| SoundsEnabled | true |
| CriticalSound | Hand |
| WarningSound | Exclamation |
| RecoverySound | Asterisk |
| RecoverySoundEnabled | false |

Allowed sound names: Asterisk, Beep, Exclamation, Hand and Question. URLs must be absolute HTTP or HTTPS loopback URLs in this local MVP. Poll intervals must be from 5 to 300 seconds; history retention must be from 1 to 3650 days.

The local SQLite database is deliberately retained at:

~~~text
%LOCALAPPDATA%\IT-Notifier\events.db
~~~

On first startup, if the new database does not exist but `%LOCALAPPDATA%\\Infra-Notifier\\events.db` does, IT-Notifier copies the database through SQLite's backup API into the new directory. If migration fails, the application continues using the legacy database. Keep the old directory until the new history has been verified.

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
dotnet run --configuration Release
~~~

The maintained project is `windows/IT-Notifier/IT-Notifier.csproj`. C# namespaces use the valid identifier `ITNotifier`; the application assembly is `IT-Notifier`.

Run the application as the normal signed-in user, not elevated as Administrator. Windows App SDK app notifications are not supported for elevated processes.

Closing the main window hides it in the system tray. Use the tray menu's **Exit** command to stop the application.

## Appearance and visual status

The Windows interface uses a compact status dashboard with separate cards for overall health, Prometheus and Grafana. Alert rows are highlighted by severity, and incident history distinguishes recovery and escalation events.

The Appearance selector supports:

- **System:** follows the Windows app theme using the current user's Windows personalisation setting.
- **Light:** forces the light palette.
- **Dark:** forces the dark palette.

The preference is stored locally in `%LOCALAPPDATA%\\IT-Notifier\\preferences.json`. On first startup, the application copies the existing preference file from `%LOCALAPPDATA%\\Infra-Notifier` when needed. It is separate from tracked application configuration and does not contain secrets. The tray icon uses a custom server emblem with a status-coloured indicator.

The main-window **Refresh** button requests an immediate poll without waiting for the configured interval.

## Local networking

The monitoring services run in Ubuntu on WSL2, while IT-Notifier runs in Windows. The application expects Windows to reach WSL2 services through loopback forwarding at `127.0.0.1`. Validate these URLs in PowerShell before starting the application:

~~~powershell
Invoke-WebRequest http://127.0.0.1:9090/-/ready
Invoke-WebRequest http://127.0.0.1:3000/api/health
~~~

If WSL2 is stopped, both sources become unavailable and the tray should change to Unknown. A single source failure should change the overall state to Warning and preserve the last known alerts from that source. These outage/recovery cases remain to be tested end to end.

The MVP opens no inbound listener and requires no Windows Firewall rule for alert delivery.

## Native notifications and sounds

Local app notifications use Windows App SDK `AppNotificationManager`. Sounds are Windows system sounds and can be switched on/off globally or selected independently for critical and warning events. Recovery sound is optional and disabled by default.

The app registers with Windows App SDK during startup. Native notification and sound delivery were reported working during the controlled Windows Exporter alert test on the target Windows 11 environment. This is user-observed evidence; OS-level notification logs have not been collected. A tray balloon is used only as a fallback if native notification delivery fails, to avoid duplicate notifications.

## Security

- Store the Grafana token in Windows Credential Manager.
- Do not run the application as Administrator.
- Do not add remote URLs to the local-MVP configuration.
- Do not add an inbound listener or open firewall ports for this polling design.
- Treat the SQLite event database as local operational data; do not commit or publish it.
- Notification contents should not contain credentials or other secrets.

## Automated validation

A dedicated xUnit project is available at `windows/IT-Notifier.Tests`. It uses an isolated temporary SQLite database and currently covers baseline initialisation, cross-source deduplication, severity escalation, recovery and preservation of last-known alerts while a source is unavailable.

Run the automated tests and build from the repository root:

~~~powershell
dotnet restore .\\windows\\IT-Notifier.Tests\\IT-Notifier.Tests.csproj
dotnet test .\\windows\\IT-Notifier.Tests\\IT-Notifier.Tests.csproj --configuration Release
dotnet build .\\windows\\IT-Notifier\\IT-Notifier.csproj --configuration Release
~~~

GitHub Actions now runs the unit tests before building the WPF application. The manual Windows 11 acceptance sequence is in [the Windows acceptance test plan](../../docs/validation/windows-acceptance-test-plan.md). Automated test and CI results must be checked before the PR is considered ready. Native toast/sound delivery was reported working during the controlled exporter test; repeatable notification checks and theme switching on the target machine still require further interactive validation.

## Independence

IT-Notifier is an independent implementation. It does not copy code, visual identity, icons, artwork or proprietary resources from MySQL Notifier and is not affiliated with Oracle or MySQL.
