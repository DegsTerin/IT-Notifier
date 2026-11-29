# Infrastructure Notifier

A local Windows system-tray application for receiving infrastructure alert events from Grafana and Prometheus Alertmanager.

## MVP architecture

- **Desktop shell:** WPF on .NET 10 for the main window and system-tray lifecycle.
- **Webhook receiver:** an embedded ASP.NET Core Minimal API hosted by the desktop process.
- **Sources:** separate Grafana and Alertmanager webhook endpoints, normalised into one internal event model.
- **Persistence:** SQLite under the current Windows user's LocalAppData directory.
- **Notifications:** Windows notification surface and configurable sound, with deduplication and recovery handling.
- **Dashboard:** open the configured Grafana URL from the tray menu.

## Network topology

Grafana and the future Prometheus Alertmanager run inside WSL2, while the Notifier runs on the Windows host. The receiver therefore needs to listen on a Windows interface reachable from WSL2. It must not be exposed to the public Internet or unrestricted LAN clients.

The MVP uses TCP port **8765**. Configure Windows Firewall to allow inbound traffic on this port only from the current WSL2 source address/subnet. WSL2 addresses can change after restart, so the firewall rule must be reviewed when networking changes.

Both webhook endpoints require a bearer token supplied through the process environment. Do not commit a real token. The receiver must reject requests without a valid token and must enforce a request-size limit.

## Webhook endpoints

- `POST /api/webhooks/grafana`
- `POST /api/webhooks/alertmanager`
- `GET /health`

Grafana and Alertmanager payloads are different. Each adapter must map source-specific payloads to the same internal event structure. Use the source plus alert fingerprint/group key as the deduplication identity. Treat `firing` / `alerting` as active and `resolved` / `normal` as recovery. Preserve the original labels and annotations for troubleshooting.

## Event lifecycle

1. Receive and authenticate the webhook.
2. Validate the payload and normalise each alert.
3. Persist the event and update the current incident state.
4. Suppress duplicate notifications for repeated deliveries of the same state.
5. Notify only on a new incident, a meaningful severity change, or recovery.
6. Retain the event history locally and expose it in the application.

Webhook delivery is at-least-once. The receiver must be idempotent. A successful HTTP response means the event has been durably accepted, not that a toast was necessarily displayed.

## Security decisions

- Bind only to the Windows interfaces required for WSL2-to-host delivery.
- Restrict the Windows Firewall rule to WSL2.
- Require a high-entropy bearer token; store it outside source control.
- Never include credentials in logs or notification text.
- Do not expose a general-purpose management API in the MVP.
- Validate JSON shape, content type and payload size.
- Keep SQLite in the user's LocalAppData directory.

## Delivery stages

### MVP 1
- WPF desktop shell and tray lifecycle.
- Embedded webhook receiver.
- Grafana and Alertmanager payload adapters.
- Shared event model and SQLite persistence.
- New, duplicate and resolved event handling.
- Basic event list and configurable notification sound.

### MVP 2
- Native Windows toast notifications and activation actions.
- Per-severity sound and quiet hours.
- Tray status icon and per-host summary.
- Settings UI and secure token management.

### MVP 3
- Installer, automatic start-up, update strategy and diagnostics.
- Integration tests using captured Grafana and Alertmanager payloads.

## Current status

The architecture and repository location are **proposed**. No Windows application has been built, installed or functionally validated yet.