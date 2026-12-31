# IT-Notifier feature inventory

**Status:** existing monitoring infrastructure remains active; PWA/backend implementation is in progress. The approved monitoring scope is defined by ADR-012.
**Last reviewed:** 29 December 2026.
**Documentation language:** English (UK).

This document records existing behaviour to preserve. Status labels describe evidence, not promises.

## Product scope

IT-Notifier monitors the health status of supported operating systems, their services and system components, hosted applications and APIs, and database engines. It presents each target's current state, changes in state, history and related notifications. Prometheus metrics, exporter data, service-state checks and API health checks are supporting inputs to status evaluation. Raw metrics, performance dashboards, log analysis, tracing, capacity planning and general-purpose observability are outside the product scope.


- **[IMPLEMENTED]**: present in the existing infrastructure or archived WPF code.
- **[VALIDATED]**: exercised with recorded evidence.
- **[PARTIAL]**: exists but has known gaps or incomplete validation.
- **[PLANNED]**: required in the PWA/backend but not yet implemented.
- **[PROPOSED]**: design option that is not approved.

## 1. Existing monitoring platform

| Capability | Status | Notes |
|---|---|---|
| Ansible-based Linux provisioning and configuration | [IMPLEMENTED] | Existing roles and playbooks remain active. |
| Prometheus metrics collection | [IMPLEMENTED] | Existing lab deployment. |
| Grafana dashboards and alerting | [IMPLEMENTED] | Existing dashboard and rules remain in place. |
| Loki-backed Grafana alert-state history | [VALIDATED] | Alert transitions are retained in Loki. |
| Linux host monitoring | [IMPLEMENTED] | Existing Node Exporter targets. |
| Windows host monitoring | [IMPLEMENTED] | Existing windows_exporter target. |
| Windows service and Linux systemd unit monitoring | [PLANNED] | Register and evaluate service state independently from the parent operating system. |
| Hosted system/application monitoring | [PLANNED] | Monitor the availability state of registered applications hosted by managed environments. |
| Hosted API health monitoring | [PLANNED] | Check registered API health endpoints or an approved equivalent; do not expose response bodies or detailed telemetry. |
| PostgreSQL 18 monitoring | [IMPLEMENTED] | PostgreSQL Exporter is configured. Its Prometheus target was observed UP in the latest runtime inspection. |
| MySQL 8.4 monitoring | [PARTIAL] | MySQL Exporter is configured. Current runtime availability cannot be verified while the Hyper-V host is intentionally powered off. |
| MongoDB 8 monitoring | [VALIDATED] | The rebuilt lab passed its health check and Prometheus received successful connectivity samples. The public V2 database method remains indirect. |
| SQL Server 2025 monitoring | [PARTIAL] | The collector recovered in the lab. Direct database connectivity remains unverified. |
| Additional target categories | [OUT OF SCOPE] | Do not add categories beyond operating systems, hosted services/systems/applications/APIs and database engines without a separate decision. |

## 2. Existing WPF baseline (archived)

The maintained WPF implementation has been moved to `archive/wpf/`. Its code and historical test/validation evidence remain available. The features below describe the behaviour that the new PWA/backend must preserve where applicable.

| Capability | Existing evidence | PWA/backend requirement |
|---|---|---|
| Overall infrastructure state | [IMPLEMENTED] | [PLANNED] Preserve Healthy, Warning, Critical and Unknown semantics. |
| Separate Prometheus and Grafana source health | [IMPLEMENTED] | [PLANNED] Keep source outages separate from resource outages. |
| Active alerts | [IMPLEMENTED] | [PLANNED] Show identity, labels, severity and source. |
| Independent source polling | [IMPLEMENTED] | [PLANNED] Poll the two existing sources independently. |
| Initial source baseline | [IMPLEMENTED] | [PLANNED] Do not replay existing alerts as new incidents at first connection. |
| Cross-source deduplication | [IMPLEMENTED] | [PLANNED] Deduplicate equivalent alert identities. Dedicated E2E validation was pending in the WPF baseline. |
| Severity escalation | [IMPLEMENTED] | [PLANNED] Record one explicit escalation transition. |
| Recovery/resolution | [IMPLEMENTED] | [PLANNED] Record one explicit recovery transition. |
| Source outage state preservation | [IMPLEMENTED] | [PLANNED] Preserve last-known alert state when a source is unavailable. |
| Local SQLite incident history | [IMPLEMENTED] | [PLANNED] Migrate required historical records to PostgreSQL after reconciliation. |
| 90-day default history retention | [IMPLEMENTED] | [PLANNED] Preserve the default unless an existing setting overrides it. |
| System/Light/Dark theme | [IMPLEMENTED] | [PLANNED] Preserve an equivalent preference in the PWA. |
| Status-aware environment/target cards | [IMPLEMENTED] | [PLANNED] Preserve the existing catalogue and show independently monitored operating systems, services, systems, applications, APIs and databases. |
| Native Windows system tray | [IMPLEMENTED] | [NOT REQUIRED] The new product is PWA-only. |
| Native Windows notifications and sounds | [PARTIAL/VALIDATED] | [NOT REQUIRED AS NATIVE] Use supported browser/PWA notification behaviour. Do not claim system-tray parity. |
| External Grafana navigation | [IMPLEMENTED] | Optional link to the separate operator tool. Grafana dashboards and raw telemetry are not IT-Notifier product features. |

Historical validation records are retained under `archive/wpf/docs/validation/`.

## 3. Current PWA

| Capability | Status | Notes |
|---|---|---|
| React + TypeScript interface | [IMPLEMENTED] | Source under `web/ITNotifier.Web/`. |
| Vite production build | [VALIDATED] | GitHub Pages workflow builds the PWA. |
| PWA manifest and service worker | [IMPLEMENTED] | Static shell support. |
| Responsive desktop/mobile interface | [VALIDATED] | The [local dashboard](../web/ITNotifier.Web/README.md#dashboard) defaults to Modern. Preferences saves Modern, Classic or Focus per browser. Classic shares the top navigation and expands host details. Focus prioritises alerts, separates inconclusive checks and filters services by state. Dashboard lists show up to four rows before scrolling. Publication pending. |
| Home Screen icon for iOS | [VALIDATED] | Current icon safe-area change merged and verified by the user. |
| Existing environment and service catalogue | [IMPLEMENTED] | The catalogue shows 14 services across four environments, including the optional readiness check for Grafana Loki on WSL 2. |
| Monitoring snapshot TypeScript contract | [IMPLEMENTED] | `docs/MONITORING_CONTRACT.md`. |
| Live backend API client | [IMPLEMENTED] | The PWA polls liveness and the public V2 projection independently. |
| Status history and collection log | [VALIDATED] | Up to 100 changes and 20 cycles in page memory. Experimental journal persistence is confined to the [local preview](../web/ITNotifier.Web/README.md#live-status-preview). Publication pending. |
| Live incident history | [PARTIAL] | Committed PostgreSQL history is available only in the isolated resource preview when running. |
| WebSocket updates | [PENDING] | Requires backend implementation. |
| User authentication | [PARTIAL] | Fastify supports GitHub Device Flow. The public dashboard has no login prompt. |
| Web Push registration and dispatch | [PARTIAL] | Local simulations work independently. Remote delivery requires the private notification service and platform testing. |

The PWA must not call Prometheus, Grafana or PostgreSQL directly.

## 4. Functional invariants

1. A monitoring-source failure is distinct from a monitored-target failure. A source API monitored as a target requires an independent health check.
2. A successful empty alert response means the source is healthy and has no active alerts.
3. The first successful snapshot from each source establishes a baseline and must not create a notification storm.
4. Equivalent alerts from multiple sources are deduplicated.
5. Severity escalation and recovery create explicit event transitions.
6. A failed source does not erase its last known alert state or create a false recovery.
7. Alert processing continues independently of whether a PWA is open.
8. Notification delivery does not determine the authoritative incident state.
9. Secrets are never stored in the PWA bundle, source control or notification text.
10. Existing SQLite history is not silently discarded. Any import must be validated and reversible.

## 5. Scope boundary

The migration moves the notifier behaviour to:
- a Node.js/TypeScript backend on Linux;
- PostgreSQL central persistence;
- the existing React/TypeScript PWA;
- [Cloudflare Tunnel](CLOUDFLARE-TUNNEL.md) with a public Worker and private VPC Service for the five approved REST routes.

The approved target categories are operating systems, their registered services and system components, hosted applications and APIs, and database engines. Targeted service-state and API health checks are in scope. Do not add unrelated network-device monitoring, SNMP discovery, generic port scanning, arbitrary external endpoint checks or a general-purpose observability platform.

## 6. Acceptance rule

A feature is preserved only when:
- its behaviour is mapped to a Node.js backend or PWA component;
- automated tests cover domain rules where practical;
- platform-specific manual tests are recorded;
- failure, recovery and restart scenarios are tested;
- documentation records evidence and known limitations.

See [Architecture](ARCHITECTURE.md), [Backend design](BACKEND.md), [Roadmap](ROADMAP.md) and [Notifications](NOTIFICATIONS.md).
