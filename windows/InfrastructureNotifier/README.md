# Infrastructure Notifier

A local Windows system-tray application for receiving infrastructure alert events from Grafana and Prometheus Alertmanager.

## MVP architecture

- **Desktop shell:** WPF on .NET 10 for the main window and system-tray lifecycle.
- **Webhook receiver:** an embedded ASP.NET Core Minimal API hosted by the desktop process.
- **Sources:** separate Grafana and Alertmanager webhook endpoints, normalised into one internal event model.
- **Persistence:** SQLite under the current Windows user's LocalAppData directory.
- **Notifications:** initial system-tray balloon notifications and configurable Windows system sounds.
- **Dashboard:** open the configured Grafana URL from the tray menu (planned).

## Network topology

Grafana and the future Prometheus Alertmanager run inside WSL2, while the Notifier runs on the Windows host. The receiver therefore needs to listen on a Windows interface reachable from WSL2. It must not be exposed to the public Internet or unrestricted LAN clients.

The MVP listens on TCP port **8765** on all Windows interfaces. Configure Windows Firewall to allow inbound traffic on this port only from the current WSL2 source address or subnet. WSL2 addresses can change after restart, so review the firewall rule when networking changes.

Both webhook endpoints require an HTTP bearer token supplied through the `INFRA_NOTIFIER_WEBHOOK_TOKEN` process environment variable. The token must contain at least 32 characters. Do not commit it. The receiver rejects requests without a valid token, limits JSON nesting depth and rejects declared request bodies larger than 1 MiB.

## Build and run

Prerequisites: Windows 11 and the .NET 10 SDK.

From PowerShell:

```powershell
$token = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
[Environment]::SetEnvironmentVariable("INFRA_NOTIFIER_WEBHOOK_TOKEN", $token, "User")
```

Open a new PowerShell window, then:

```powershell
cd windows/InfrastructureNotifier
dotnet restore
dotnet build
dotnet run
```

The application stores its SQLite database at:

```text
%LOCALAPPDATA%\InfrastructureNotifier\events.db
```

The receiver health endpoint is `http://127.0.0.1:8765/health`. The webhook endpoints are:

- `POST /api/webhooks/grafana`
- `POST /api/webhooks/alertmanager`

Supply the same bearer token in the webhook sender's `Authorization: Bearer <token>` header. Do not place the token in a tracked file or URL.

## Event normalisation and delivery

Grafana and Alertmanager payloads are different. Each adapter maps source-specific payloads to the same internal event structure. The current first-pass parser expects an `alerts` array containing `labels`, `annotations`, `fingerprint`, `status` and `startsAt`.

The event key includes the source, fingerprint, state and start time. Repeated delivery of the same state is ignored; a later firing cycle with a new start time is retained. A firing/resolved transition is recorded as a separate event.

Webhook delivery is at-least-once. A successful HTTP response means the event has been durably accepted, not that a notification was necessarily displayed.

## Security decisions

- Bind the listener to the Windows interfaces required for WSL2-to-host delivery.
- Restrict the Windows Firewall rule to WSL2.
- Require a high-entropy bearer token; store it outside source control.
- Never include credentials in logs or notification text.
- Do not expose a general-purpose management API in the MVP.
- Validate JSON shape, content type and payload size.
- Keep SQLite in the user's LocalAppData directory.

## Delivery stages

### MVP 1 [CREATED, NOT VALIDATED]
- WPF desktop shell and tray lifecycle.
- Embedded webhook receiver.
- Grafana and Alertmanager webhook routes.
- Shared event model and SQLite persistence.
- Duplicate delivery suppression and recovery event handling.
- Initial system-tray balloon and sound feedback.

### MVP 2 [PENDING]
- Native Windows toast notifications and activation actions.
- Per-severity sound, quiet hours and notification preferences.
- Tray status icon and per-host summary.
- Settings UI and secure token management.
- Full Grafana and Alertmanager payload fixture tests.

### MVP 3 [PENDING]
- Installer, automatic start-up, update strategy and diagnostics.
- Integration tests and deployment documentation.

## Known limitations

- The project has been scaffolded but has **not yet been built or run on Windows**.
- The initial balloon notification is not the final Windows toast experience.
- Grafana and Alertmanager are not yet configured to deliver to this receiver.
- Alertmanager is not currently part of the deployed lab; its installation and Prometheus routing are separate integration work.
- The first-pass normaliser needs fixture tests against the exact payloads emitted by the installed Grafana and Alertmanager versions.
- A Windows Firewall rule and WSL2-to-Windows connectivity test are required before remote webhook delivery can work.
