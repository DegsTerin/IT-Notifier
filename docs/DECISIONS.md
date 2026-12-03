# IT-Notifier architecture decision log

This log records decisions and proposals that affect product behaviour or architecture. A proposal is not an implementation approval.

## ADR-001: Preserve WPF feature parity during cross-platform evolution

- **Date:** 30 November 2026
- **Status:** Accepted as a product requirement
- **Context:** The current WPF application provides monitoring-source health, alert processing, deduplication, incident history, tray integration, Windows notifications, sounds, appearance settings and local persistence.
- **Decision:** No current WPF capability may be silently removed during migration. The replacement must provide equivalent behaviour or an explicitly approved alternative. WPF must not be retired until feature parity, data migration and rollback are validated.
- **Consequences:** A feature inventory and acceptance tests are required before cutover. Existing SQLite history and preferences need an explicit migration plan.

## ADR-002: One authoritative backend for all clients

- **Date:** 30 November 2026
- **Status:** Accepted as a product requirement
- **Context:** Browser, Windows and mobile clients must show consistent state. Monitoring cannot depend on an open browser tab or a running desktop window.
- **Decision:** Monitoring, alert normalisation, deduplication, incident transitions and persistence must run in a backend process independent of the clients. Clients consume the same API and event model.
- **Consequences:** The backend must be hosted on an always-on machine if monitoring is expected to continue while the user's PC is off. Push delivery is separate from authoritative incident persistence.

## ADR-003: React/PWA with .NET backend and Tauri Windows shell

- **Date:** 30 November 2026, approved 3 December 2026
- **Status:** Accepted
- **Context:** The product should support browser access, Windows tray integration and mobile push while sharing as much UI and business logic as practical.
- **Decision:** Use ASP.NET Core/.NET 10 for the API and background processing, React + TypeScript for the shared UI, PWA for browser/mobile installation, and Tauri 2 for Windows tray/startup/notification/audio integration. PostgreSQL is the central database. SignalR remains the planned real-time transport.
- **Consequences and risks:** Browser/PWA capabilities differ across OS and browser versions. Windows tray and reliable native background behaviour require a desktop host. Mobile push requires permissions and platform-specific validation. Production cutover remains blocked until technical spikes and acceptance tests prove Windows packaging, security, sound, push and deployment requirements.
- **Alternatives considered:** Retain WPF and add a separate web/mobile client; use a fully native mobile application; use another desktop host; use a managed push provider or self-hosted push infrastructure.
- **Decision criteria:** Feature parity, maintainability, platform support, accessibility, security, packaging, operating cost and ease of deployment.

## ADR-004: Preserve the monitoring platform

- **Date:** 30 November 2026
- **Status:** Accepted as a migration constraint
- **Context:** Ansible, Prometheus, Grafana and Loki already provide infrastructure automation, metrics, dashboards, alerting and alert-state history.
- **Decision:** The client migration must not replace or destabilise these components. Integrate through documented APIs and preserve existing dashboards, alert rules, exporters and automation unless a separately reviewed change is approved.
- **Consequences:** Backend adapters must handle Prometheus/Grafana source health and API differences without changing the monitoring source of truth.

## Change process

When a proposal becomes an approved implementation decision:
1. Update its status and rationale here.
2. Update [architecture](ARCHITECTURE.md) and [roadmap](ROADMAP.md).
3. Record the implementation PR and validation evidence.
4. Update the feature inventory and acceptance tests.


## ADR-005: Separate static PWA hosting from the backend

- **Date:** 3 December 2026
- **Status:** Accepted
- **Context:** GitHub Pages serves static files. It cannot host the ASP.NET Core API, Worker or PostgreSQL database.
- **Decision:** Host the React/PWA frontend on GitHub Pages. Run the API, monitoring Worker and PostgreSQL in WSL2 for the local lab. Use an always-on Linux host for unattended production monitoring. Expose the API only through an authenticated HTTPS endpoint.
- **Consequences:** The PWA must receive its API URL and OIDC client settings at build time. CORS must allow the exact Pages origin. Mobile access cannot use localhost; it requires a reachable HTTPS hostname over a controlled network or VPN. WSL2 shutdown stops monitoring.
