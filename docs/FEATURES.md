# IT-Notifier feature inventory

**Status:** baseline compiled from the maintained repository documentation on 30 November 2026.  
**Language:** English (UK).

This document is the functional reference for preserving existing behaviour during the proposed cross-platform evolution. Status labels describe evidence, not promises.

- **[IMPLEMENTED]**: described as present in the current maintained application or infrastructure.
- **[VALIDATED]**: exercised with recorded evidence.
- **[PARTIAL]**: exists but has known gaps or incomplete validation.
- **[PLANNED]**: desired capability not yet implemented.
- **[PROPOSED]**: candidate implementation approach, not an approved technical commitment.

## 1. Infrastructure platform

| Capability | Current status | Notes |
|---|---|---|
| Ansible-based Linux provisioning and configuration | [IMPLEMENTED] | Roles and playbooks are maintained in the repository. |
| Prometheus metrics collection | [IMPLEMENTED] | Central metrics service in Ubuntu 24.04 on WSL2. |
| Grafana dashboards and alerting | [IMPLEMENTED] | Prometheus data source and Infrastructure Overview dashboard. |
| Loki-backed Grafana alert-state history | [VALIDATED] | Alert transitions are retained in Loki. |
| Linux host monitoring | [IMPLEMENTED] | Node Exporter on WSL2 and Hyper-V Ubuntu VM. |
| Windows host monitoring | [IMPLEMENTED] | windows_exporter on Windows 11. |
| Database monitoring | [PARTIAL] | PostgreSQL (`pg_up`) and MySQL (`mysql_up`) database reachability are polled separately from their exporter availability. MySQL support is implemented in the current PR branch but still requires build and live validation; SQL Server exporter integration remains incomplete. |
| Additional database, network and application integrations | [PLANNED] | Must use suitable exporters, agents, SNMP, probes or APIs. |

## 2. Current Windows Notifier capabilities

| Capability | Current status | Preservation requirement |
|---|---|---|
| Overall infrastructure health | [IMPLEMENTED] | Preserve Healthy, Warning, Critical and Unknown semantics. |
| Separate Prometheus and Grafana source health | [IMPLEMENTED] | A source outage must not be mistaken for every monitored host being down. |
| Active alerts view | [IMPLEMENTED] | Preserve alert identity, labels, severity and source context. |
| Prometheus alert polling | [IMPLEMENTED] | Current endpoint: `GET /api/v1/alerts`. |
| Grafana alert polling | [IMPLEMENTED] | Current endpoint: `GET /api/alertmanager/grafana/api/v2/alerts`. |
| Independent source polling | [IMPLEMENTED] | A successful empty response means healthy source with no active alerts. |
| Initial source baseline | [IMPLEMENTED] | Existing alerts are not replayed as new incidents on first successful poll. |
| Cross-source alert deduplication | [IMPLEMENTED] | Stable fingerprint based on alert identity labels. Dedicated end-to-end validation remains pending. |
| Severity escalation events | [IMPLEMENTED] | Dedicated end-to-end validation remains pending. |
| Recovery/resolution events | [IMPLEMENTED] | One controlled Windows Exporter recovery cycle was manually observed. |
| Local incident history | [IMPLEMENTED] | SQLite in LocalAppData; default retention 90 days. |
| Source outage state preservation | [IMPLEMENTED] | Last known alerts are retained when a source becomes unavailable. Dedicated end-to-end validation remains pending. |
| System/Light/Dark appearance | [IMPLEMENTED] | Preference is stored locally. |
| Status-aware dashboard cards | [IMPLEMENTED] | Overall, Prometheus and Grafana, with service availability grouped under the WSL2, Hyper-V and Windows environments. |
| System tray icon and context menu | [IMPLEMENTED] | Status-aware icon; closing the window hides the app to tray. |
| Native Windows notifications | [PARTIAL] | Windows App SDK AppNotificationManager is registered and invoked for incident transitions. Startup now creates a Start-menu shortcut with the unpackaged app notification AUMID/activator metadata required by Windows Shell, and checks the Windows notification setting; live delivery still requires acceptance testing on the target Windows host. |
| Severity-specific notification sounds | [IMPLEMENTED] | Windows system sounds for critical and warning events; optional recovery sound. |
| Global notification and sound toggles | [IMPLEMENTED] | Configurable. |
| Manual refresh | [IMPLEMENTED] | Requests an immediate poll. |
| Open Grafana dashboard | [IMPLEMENTED] | Dashboard URL is configurable. |
| Secure Grafana credential storage | [IMPLEMENTED] | Read-only service-account token in Windows Credential Manager. |
| Local-only outbound polling | [IMPLEMENTED] | No inbound webhook listener in the maintained MVP. |
| Startup with Windows | [PLANNED] | Intended capability; confirm implementation status before migration. |
| Notification throttling | [PLANNED] | Described in the technical dossier as intended behaviour; verify exact current implementation before treating as a requirement already delivered. |

## 3. Cross-platform product requirements

The following are requirements for the proposed product evolution. They must not be marked implemented until tested on the target operating systems.

### Shared experience
- [PLANNED] Responsive dashboard for desktop, tablet and mobile.
- [PLANNED] One account/configuration model and one central alert/event history.
- [PLANNED] Live updates without requiring manual refresh.
- [PLANNED] Equivalent active-alert, environment/service status and incident-history workflows.
- [PLANNED] Preserve System/Light/Dark appearance or an equivalent accessible theme selector.
- [PLANNED] User-configurable monitoring endpoints, polling, retention and notification preferences.
- [PLANNED] Links from incidents to the relevant Grafana dashboard or alert details.

### Windows
- [PLANNED] Installable desktop application.
- [PLANNED] Persistent system-tray icon and context menu.
- [PLANNED] Hide-to-tray and explicit Exit behaviour.
- [PLANNED] Native Windows notifications.
- [PLANNED] Critical, warning and recovery sound preferences.
- [PLANNED] Optional startup with Windows.
- [PLANNED] Monitoring and notifications continue when the UI window is closed.
- [PLANNED] Secure storage of credentials using an OS-protected mechanism.

### Android and iOS
- [PLANNED] Installable mobile experience.
- [PLANNED] Push notifications for new incidents, severity changes and recovery.
- [PLANNED] Notification preferences and operating-system sound behaviour.
- [PLANNED] Deep links from a notification to the relevant incident.
- [PLANNED] Reconnection and stale-data indication.
- [PLANNED] Document and test platform-specific limitations, permissions and background delivery behaviour.

## 4. Behavioural invariants

These are non-negotiable during migration:

1. A monitoring-source failure is distinct from a monitored-resource failure.
2. A successful empty alert response is healthy, not unknown.
3. The first successful snapshot from a source establishes a baseline and must not create a flood of historical notifications.
4. The same logical alert from multiple sources must be deduplicated.
5. Severity escalation and recovery must create clear event transitions.
6. A failed source must not erase its last known alert state or create a false recovery.
7. Alert processing must continue independently of whether a dashboard is open.
8. Notification delivery must not change or determine the authoritative incident state.
9. Secrets must never be stored in source control or exposed in notification content.
10. The existing SQLite incident history must be preserved or migrated explicitly; it must never be silently abandoned.

## 5. Acceptance rule

A feature is considered preserved only when:
- its behaviour is mapped to a new component;
- automated tests cover the business logic where practical;
- manual acceptance tests cover OS-specific behaviour;
- failure, recovery and restart scenarios are tested;
- documentation records evidence and known limitations.

See [the migration roadmap](ROADMAP.md), [the architecture proposal](ARCHITECTURE.md), and [notification requirements](NOTIFICATIONS.md).
