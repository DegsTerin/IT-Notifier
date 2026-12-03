# IT-Notifier architecture

**Status:** current architecture documented; cross-platform target architecture approved on 3 December 2026. Implementation remains in progress.  
**Reference date:** 30 November 2026.

## 1. Current architecture

The repository currently contains an infrastructure lab and a Windows desktop companion:

- Ansible provisions/configures Linux monitoring components.
- Prometheus scrapes host and service exporters.
- Grafana provides dashboards, alert rules and alert APIs.
- Loki stores Grafana alert-state transitions.
- The maintained WPF/.NET 10 application polls Prometheus and Grafana, normalises and deduplicates alerts, maintains local SQLite incident history, and raises Windows notifications.
- Shared parsing and monitoring logic is in `windows/InfraNotifier.Core`; xUnit tests are in `windows/InfraNotifier.Tests`.

The WPF application is a local Windows process running in the signed-in user's session. It uses outbound API polling and has no inbound webhook receiver.

## 2. Product direction

The desired product is a single IT-Notifier experience available through:
- a browser;
- an installable Windows desktop application with native tray and notification integration;
- installable mobile experiences for Android and iOS.

All clients must use the same authoritative backend and incident model. The browser/mobile UI must not become responsible for continuous monitoring.

## 3. Approved target architecture

```mermaid
flowchart TB
  subgraph Monitoring[Monitoring and telemetry]
    PROM[Prometheus]
    GRAF[Grafana Alerting and APIs]
    LOKI[Loki]
    EXPORTERS[Exporters, agents, probes and integrations]
    EXPORTERS --> PROM
    PROM --> GRAF
    GRAF --> LOKI
  end

  subgraph Server[IT-Notifier backend]
    API[ASP.NET Core API]
    WORKER[Background monitoring and alert processor]
    DB[(Central relational database)]
    PUSH[Push notification dispatcher]
    HUB[SignalR real-time hub]
    WORKER --> DB
    WORKER --> PUSH
    WORKER --> HUB
    API --> DB
    API --> HUB
  end

  PROM --> WORKER
  GRAF --> WORKER
  API --> DB

  subgraph Clients[Client applications]
    WEB[React responsive web app / PWA]
    DESKTOP[Windows desktop shell: Tauri 2]
    MOBILE[Mobile PWA]
  end
  HUB <--> WEB
  HUB <--> DESKTOP
  HUB <--> MOBILE
  PUSH --> MOBILE
  PUSH --> WEB
  API <--> WEB
  API <--> DESKTOP
  API <--> MOBILE
```

## 4. Approved technology choices

| Layer | Candidate | Status and rationale |
|---|---|---|
| Backend API | ASP.NET Core on .NET 10 | [APPROVED] Reuses the existing .NET ecosystem and supports APIs and hosted background workers. |
| Background processing | .NET Worker Service / hosted service | [APPROVED] Owns polling, normalisation, deduplication, transitions and delivery retries independently of clients. |
| Real-time updates | SignalR | [PLANNED] Pushes live state to connected web and desktop clients after the API/Worker event contract is implemented. |
| Web UI | React + TypeScript | [APPROVED] Shared responsive UI and broad ecosystem. |
| Installable web client | PWA | [APPROVED] Browser-based installation and service-worker support; not a replacement for native Windows tray integration. |
| Windows desktop shell | Tauri 2 | [APPROVED] Provides tray, startup integration and native notification/audio capabilities while reusing the Web UI. The shell is in progress. Windows installer and runtime acceptance remain pending. |
| Mobile push | Web Push | [IN PROGRESS] VAPID delivery and subscription management are implemented in draft PRs. Android and iOS device acceptance remains pending. |
| Database | PostgreSQL | [APPROVED] Central persistence is required for multiple devices to share history and settings. SQLite remains the existing WPF store until history import is validated. |
| Monitoring | Existing Prometheus, Grafana and Loki | [CURRENT] Retain these as the monitoring source of truth and detailed analysis tools. |

Technology selection is not final. Before implementation, verify current support, packaging, licensing, security, mobile background behaviour and operational cost.

## 5. Responsibilities and boundaries

### Backend
- Own monitoring-source connectivity and polling.
- Track source health separately from resource health.
- Establish per-source baselines.
- Normalise alerts into a common model.
- Deduplicate across sources.
- detect firing, severity escalation, resolution and stale data.
- Persist incidents and transitions.
- Apply retention and notification policies.
- Dispatch notifications and record delivery outcomes.
- Expose authenticated APIs and real-time updates.
- Continue processing when all user interfaces are disconnected.

### Web/PWA client
- Render dashboard, environments, services, active alerts and incident history.
- Manage user preferences through the backend.
- Receive live updates while connected.
- Register for push where supported and permitted.
- Clearly indicate stale data and disconnected state.
- Never be the only component responsible for detecting or recording incidents.

### Windows desktop shell
- Reuse the shared web UI where practical.
- Own system tray, context menu, hide-to-tray, explicit exit and optional startup.
- Request and display native notifications.
- Play configured local sounds when supported.
- Handle OS integration and secure credential storage.
- Avoid running a second independent monitoring engine that can create duplicate incidents.

### Mobile clients
- Reuse the responsive UI/PWA where platform support permits.
- Register and renew push subscriptions.
- Deep-link notifications to incident details.
- Respect OS notification permissions, Focus/Do Not Disturb and power-management policies.
- Treat push as best-effort delivery; backend incident history remains authoritative.

## 6. Reliability and security requirements

- Use authenticated access for remote clients; do not expose unauthenticated monitoring APIs.
- Use HTTPS outside a trusted loopback-only development environment.
- Store API credentials and push-provider secrets in protected server-side configuration or a secrets manager.
- Apply least privilege to Prometheus/Grafana credentials.
- Use per-user/device push subscriptions and support revocation.
- Persist incident transitions before attempting notification delivery.
- Use idempotency keys and retry/backoff for notification dispatch.
- Do not mark an incident delivered merely because a push request was accepted by a provider.
- Record source last-success time and distinguish unavailable, stale and healthy states.
- Support database backup, restore and schema migrations.
- Preserve the current local SQLite database through a tested import/migration path.
- Keep monitoring services private; expose only the intended IT-Notifier API endpoint.

## 7. Deployment modes

1. **Local lab mode:** backend API, Worker and PostgreSQL run on the existing WSL2/Ubuntu environment. GitHub Pages hosts only the static PWA. Windows and mobile clients connect through a controlled HTTPS endpoint.
2. **Always-on server mode:** backend and database run on an always-on Linux host or VM; clients connect remotely over HTTPS/VPN. This is required if monitoring must continue while the Windows/WSL2 host is off.
3. **Single-user mode:** local-only deployment with no public exposure and a clearly documented limitation that remote mobile access requires network connectivity.

The always-on backend is preferred if alerts must be detected while the user's PC is shut down. A backend hosted inside WSL2 or on the Windows laptop cannot provide reliable monitoring when that host is powered off or suspended.

## 8. Migration constraints

- Do not remove or rewrite the WPF implementation before the replacement passes feature parity tests.
- Extract reusable domain logic from UI-specific code where feasible.
- Do not duplicate alert-processing logic between WPF and the new backend.
- Preserve current configuration semantics where safe and document breaking changes.
- Preserve or explicitly migrate SQLite incident history and appearance/preferences.
- Keep existing Ansible, Prometheus, Grafana and Loki functionality working.
- Build the new product incrementally behind a separate branch and pull request.
- No production cutover until the parity checklist and acceptance plan pass.

## 9. Open architecture decisions

- Exact backend hosting location and availability target.
- Authentication model and whether single-user mode is sufficient initially.
- PostgreSQL versus SQLite for the first central deployment.
- Tauri versus another Windows native shell.
- PWA versus native mobile packaging if push/background limitations prove unacceptable.
- Push delivery provider and its cost/operational implications.
- Whether the existing WPF app remains a supported client during a transition period.

These decisions require explicit review before implementation. See [DECISIONS.md](DECISIONS.md).


## 9. Implementation status

The approved stack is being delivered through draft pull requests. The backend foundation, monitoring adapters, PostgreSQL persistence, OIDC/JWT API protection, PWA dashboard, Web Push and per-account notification filters have implementation and automated validation in the current PR stack. WSL2 Docker deployment packaging is in progress.

The Tauri desktop shell is being implemented in draft PR #35. SignalR real-time updates, WPF SQLite history import, native notification delivery after app exit and end-to-end mobile device acceptance remain outstanding. Draft PRs are not production releases. Do not retire WPF or expose the backend publicly until the migration acceptance criteria pass.
