# AGENTS.md

## Technical dossier and development-agent instructions

**Project:** IT-Notifier  
**Product:** IT-Notifier  
**Document:** Technical baseline, operating guide, rebuild plan and development guidance  
**Document version:** 1.2.0<br>
**Reference date:** 21 December 2026<br>
**Language:** English (United Kingdom)  
**Status:** The existing Ansible/Prometheus/Grafana/Loki monitoring lab remains the active infrastructure baseline. The PWA is published on GitHub Pages. It checks Fastify liveness through a Cloudflare Worker, Workers VPC and a persistent Cloudflare Tunnel. The independent Worker persists live observations. Earlier lab evidence covers GitHub Device Flow and logout. The current dashboard reads the public V2 projection without sign-in. See docs/AUDIT.md for the unresolved ADR-006 discrepancy. The local MVP-02 implementation covers four environments, 13 direct V2 methods, including four database checks. Keep the separately pinned incident inventories unchanged. See docs/BACKEND.md for the approved selectors and docs/OPERATIONS.md for activation gates. The approved target is a PWA-only product using a TypeScript/Node.js backend, a separate monitoring Worker and PostgreSQL on an always-on local Linux server. The former WPF application, shared C# core, tests, Windows CI workflow and validation evidence have been archived under `archive/wpf/`; WPF is no longer an active client. Previous .NET/Tauri draft PRs are superseded and must not be merged as-is. Human-readable documentation uses English (UK).

> This is the primary reference for people and coding agents working in this repository. Read it before changing code, playbooks, templates, dashboards, the PWA or backend.

---

# 1. Instructions for coding agents

## 1.1. Mandatory rules

1. Read this document before proposing or making changes.
2. Do not assume that a step has been completed merely because a file or instruction exists. Distinguish between **created**, **applied**, **validated** and **published**.
3. Preserve the current Prometheus collection and Grafana behaviour. Make changes small, idempotent and reversible.
4. Use Ansible to install and configure Linux components wherever suitable modules are available. Do not replace existing automation with manual commands without a clear reason.
5. Do not invent metrics, collector names, options, APIs, software versions or compatibility claims. Consult official documentation and validate with real commands before implementing.
6. Validate YAML, Jinja2 templates and Prometheus configuration before restarting services. Use `promtool check config` to validate Prometheus configuration.
7. Do not expose metrics services to the entire network. Restrict firewall rules and listening interfaces to the minimum required.
8. Never commit credentials, passwords, tokens, SSH keys, private certificates, database files, dumps, time-series data or local inventories containing real addresses.
9. Never place credentials directly in templates, dashboards, C# code or tracked files. Use Ansible Vault, protected environment variables or secure Windows credential storage.
10. Do not copy code, images, icons, visual identity or proprietary resources from MySQL Notifier. The planned application must be an independent implementation inspired only by the general concept of system-tray monitoring and state-change notifications.
11. Do not use the MySQL or Oracle name, logo or visual identity to present the application as an official product. This project is not affiliated with Oracle or MySQL.
12. Keep documentation aligned with actual behaviour. When a decision changes, update this file and the related documents.
13. For destructive operations, migrations, data removal or opening network ports, explain the impact and provide a validation or rollback step.
14. Prefer clear, sequential instructions, with one command or change per step when operator interaction is required.
15. Keep human-readable project content in British English. Preserve exact third-party identifiers, Ansible module names, command names, configuration keys, protocols and API fields where changing them would break compatibility.

### Single working directory

Use the existing `~/Projects/IT-Notifier` checkout for all development. Use Git branches in that directory and inspect `git status --short --branch` before switching. Keep unfinished work in a reviewed commit or a named local stash. Preserve the index when restoring staged work. Do not create sibling clones, worktrees or source copies unless the owner specifically requests one. Keep private inventories, subscription material, database files, Terraform state and generated output out of commits. A push to a feature branch does not authorise a merge or a deployment.

## 1.2. Status conventions

Use these markers in documentation and task descriptions:

- **[VALIDATED]**: executed and confirmed by command output or a test.
- **[APPLIED]**: configuration deployed to an environment, but not yet fully functionally tested.
- **[CREATED]**: a file or code exists but has not been applied.
- **[PENDING]**: not implemented yet.
- **[PROPOSED]**: recommended design, subject to validation or a decision.
- **[CAUTION]**: limitation, risk or assumption that must be checked.

Never change a [CREATED] or [PROPOSED] item to [VALIDATED] without evidence.

---

# 2. Product overview

The goal is to provide one PWA-based IT-Notifier experience across Windows, iOS, Android and desktop browsers. The PWA is hosted on GitHub Pages. The target TypeScript/Node.js backend will run on an always-on local Linux server and own monitoring, alert processing, persistence and notification orchestration.

The project is also a full-stack learning project. TypeScript is the primary language across the frontend and backend. Python is optional and must only be added when a specific task demonstrates a need.

The approved monitoring scope is defined by ADR-012 in docs/DECISIONS.md. It covers operating systems, their services and system components, hosted systems and applications, APIs, and database engines. Preserve the existing Prometheus, Grafana, Loki, exporter and Ansible infrastructure unless a separately approved task requires a change. Do not add unrelated network-device monitoring, SNMP discovery, generic port scanning, arbitrary external endpoint checks or general-purpose observability.

The WPF application, shared C# core, tests, Windows CI workflow and validation evidence are archived under `archive/wpf/`. The archived source is for historical reference only. No new WPF or Tauri client is planned.

## 2.1. Intended PWA experience

The PWA must preserve the existing user workflows where supported by web platform capabilities:

- Overall states: Healthy, Warning, Critical and Unknown.
- Separate Prometheus and Grafana source health.
- Existing environments and service availability. Keep the [PWA dashboard](web/ITNotifier.Web/README.md#dashboard) service rows compact. Modern is the default. Honour saved layout choices. Use shared navigation and environment cards. Classic expands host details by default. Modern and Focus reveal them on request. Focus prioritises alerts above the inventory. Keep inconclusive checks distinct from confirmed failures and label retained evidence when updates stop. Keep direct coverage separate from availability in all three layouts. Dashboard lists show up to four records before scrolling.
- Active alerts, source context, severity and incident history.
- Initial source baseline, cross-source deduplication, severity escalation and recovery.
- Last-known state preservation when a source is unavailable.
- Existing Grafana dashboard links.
- Equivalent theme and notification preferences where supported by the PWA.
- Align the shared toolbar card with the indicators in all three layouts. Outline the menu, appearance and refresh buttons. Keep the surrounding area and the requested PWA window colour in sync with the page background.

Do not claim native Windows tray, hide-to-tray or arbitrary background audio parity. These were WPF capabilities and are not requirements for the PWA-only product.

**[VALIDATED]** The PWA requests Pulse as the small badge and a catalogue icon for the affected service as the large [notification icon](docs/NOTIFICATIONS.md#notification-icons). Include the catalogue name, severity and event-specific wording. Exclude hosts, IP addresses, readings and diagnostics. Preserve the Pulse fallback for unknown subjects.

**[VALIDATED]** The local [device setup reminder](docs/NOTIFICATIONS.md#device-setup-on-opening) checks installation, browser permission and the foreground alert preference on each opening. Keep installation and permission prompts user-initiated. Private Web Push registration remains a separate action.

## 2.2. Scope boundary

The PWA/backend migration changes the client and backend architecture. The approved monitoring coverage is defined by ADR-012, not limited to the archived WPF implementation. Prometheus, Grafana, Loki, exporters, Ansible roles and current scrape jobs remain the existing monitoring platform unless a separately approved task requires an infrastructure change.

# 3. Current and target architecture

## 3.1. Existing monitoring platform

The existing Ansible, Prometheus, Grafana and Loki environment remains active. Prometheus collects the current targets. Grafana provides dashboards, alert rules and its existing alert API. Loki retains Grafana alert-state history.

The active IT-Notifier backend must use the existing Prometheus and Grafana APIs as its initial monitoring sources. It may also consume explicitly configured and validated health-check results for registered services, systems, applications and APIs, as required by ADR-012. Do not introduce a second monitoring platform or unrelated monitoring integrations without a separate approved decision.

## 3.2. Approved target architecture

```mermaid
flowchart TB
  subgraph Clients[User devices]
    WIN[Windows browser / PWA]
    IOS[iOS Home Screen PWA]
    AND[Android PWA]
  end
  PAGES[GitHub Pages - React + TypeScript PWA]
  EDGE[Cloudflare Worker + VPC Service]
  TUNNEL[Cloudflare Tunnel]
  subgraph Linux[Always-on Linux server]
    API[Fastify API - Node.js + TypeScript]
    WORKER[Monitoring Worker - Node.js + TypeScript]
    DB[(PostgreSQL)]
    API --> DB
    WORKER --> DB
  end
  PROM[Existing Prometheus]
  GRAF[Existing Grafana]
  LOKI[Existing Loki]
  WIN --> PAGES
  IOS --> PAGES
  AND --> PAGES
  PAGES -->|Browser GET /health/live| EDGE
  EDGE --> TUNNEL
  TUNNEL --> API
  WORKER --> PROM
  WORKER --> GRAF
  GRAF --> LOKI
```

Responsibilities:
- GitHub Pages hosts the PWA only.
- The PWA reads the public V2 projection and never calls Prometheus, Grafana or PostgreSQL directly.
- Fastify exposes REST endpoints. WebSocket support remains planned.
- A separate Worker polls the existing sources even when all clients are closed.
- PostgreSQL stores monitoring state. The isolated preview also persists incident transitions and Outbox entries. Central preferences remain planned.
- Cloudflare Tunnel connects the private VPC Service to the loopback bridge.
- The WPF implementation is archived and is not a product dependency.

## 3.3. Approved technology direction

| Layer | Technology | Status |
|---|---|---|
| Frontend | React + TypeScript + Vite PWA | Active and published |
| Frontend hosting | GitHub Pages | Active |
| Backend runtime | Node.js 26 Active LTS | Approved target; revalidate before implementation |
| Backend language | TypeScript | Approved |
| HTTP API | Fastify | Approved baseline |
| Worker | Separate Node.js process | Approved |
| Database | PostgreSQL | Approved |
| Real-time | WebSocket | Approved target |
| Deployment | Docker Compose on Linux | Recommended baseline |
| Public routing | Cloudflare Tunnel | Approved |
| Python | Optional only | Not required initially |
| WPF/Tauri/.NET backend | None | Superseded/archived |

## 3.4. Network path

The original edge for `https://degsterin.github.io/IT-Notifier/` supports five allow-listed [REST routes](web/ITNotifier.Web/docs/MONITORING_CONTRACT.md) including `GET /health/live` from `https://it-notifier-api.degsterin.workers.dev`. The public Cloudflare Worker uses its private `API` binding to reach the `it-notifier-api` VPC Service through the managed Cloudflare Tunnel `it-notifier`. Keep the connector and Fastify listener in the same Linux network namespace. The allow-listed ingress binds only to `127.0.0.1:41827` and forwards fixed paths to Fastify on loopback port 41828. See docs/OPERATIONS.md for the installed state.

**[VALIDATED]** On 29 December 2026 the [custom domain configuration](docs/CUSTOM-DOMAINS.md) served the PWA at `https://it-notifier.degsterin.com/` and the public Worker at `https://it-notifier-api.degsterin.com`. The PWA read liveness and the public V2 snapshot over HTTPS. Keep the Pages build portable between the project path and root.

Keep the named tunnel private. Do not add public hostname routes, inbound port forwarding or wildcard proxies. Use the `cf` CLI for administration and keep connector tokens outside the repository. Restarting the connector leaves the Worker URL unchanged. Follow [the runbook](docs/CLOUDFLARE-TUNNEL.md) for deployment and recovery.

The health response establishes API process liveness only. Readiness, databases, monitoring systems, exporters and administrative endpoints stay private. CORS cannot authenticate users.

## 3.5. Reliability and security

- Monitoring must continue when all clients are closed.
- Source health is separate from resource health.
- First successful polling establishes a baseline per source.
- Duplicate alerts are idempotently processed.
- Incident transitions are persisted before notification dispatch.
- Use a Transactional Outbox for notification delivery.
- Keep credentials on the Linux server.
- `VITE_*` values are public and must not contain secrets.
- Allow the exact `https://degsterin.github.io` origin. Limit the new origin `https://it-notifier.degsterin.com` and the new API host to liveness and public V2 reads plus their edge preflights. Keep legacy POSTs on the original host and origin only.
- Preserve access controls for administrative services. Keep the PWA free of account prompts and sessions. [CREATED] Single-user push management runs only in the isolated development composition described in [the notification runbook](docs/NOTIFICATIONS.md#7-development-and-device-checks). Keep it off the public edge.
- Use WebSocket for live updates and REST snapshots as the reconnect recovery path.

See `docs/ARCHITECTURE.md`, `docs/BACKEND.md` and `docs/CLOUDFLARE-TUNNEL.md`.

**[VALIDATED]** The [isolated resource preview](docs/NOTIFICATIONS.md#8-resource-incidents-in-the-isolated-preview) uses a separate incident scope and a private loopback read API on port 41839. Keep that listener, device controls and incident history off the public edge. This development path needs no user login. The lab has produced a real memory warning and recovery in the isolated Outbox. Remote delivery for this scope is pending.

# 4. Current lab environment

Private IP addresses are intentionally omitted from this document to avoid publishing the local network topology. Use local variables and untracked inventory files.

## 4.1. Physical Windows host

- Lab laptop running Windows 11 Enterprise. The PWA uses the display names **Windows Server 2025** and **Microsoft SQL Server 2025**. Preserve V2 identities, the actual host inventory and the Windows Exporter selectors when changing presentation labels.
- Observed CPU: Intel Core i5-10300H, 4 cores / 8 threads.
- 16 GB RAM and a 1 TB SSD.
- The laptop's commercial model is omitted from this public documentation; hardware details are retained only as sizing references.
- Hyper-V enabled.
- PowerShell 7.7.0 observed in the lab.
- `iphlpsvc` service running, used by `netsh interface portproxy`.
- Windows Exporter 0.32.1 installed as the `windows_exporter` service.
- Service confirmed as `Running`.
- TCP port 9182 in `Listen` state; observed local address `::`.
- `http://127.0.0.1:9182/metrics` returned HTTP 200.
- Firewall rule created: `Prometheus Windows Exporter from WSL2`, inbound TCP 9182, source restricted to the current WSL2 IP address.

**Caution:** the WSL2 IP address may change after a restart. Review or update the fixed-source firewall rule when the address changes. Do not open port 9182 to every source.

## 4.2. Ubuntu 24.04 on WSL2

- Ubuntu 24.04.5 LTS.
- Observed kernel: `6.18.58.1-microsoft-standard-WSL2`.
- 4 visible CPUs.
- Approximately 3.8 GiB visible RAM and 4 GiB swap in the observed configuration.
- Ansible Core 2.16.3.
- Python 3.12.3.
- Git 2.43.0.
- Prometheus 3.16.0 installed natively, systemd service `prometheus`.
- Grafana OSS 13.3.2, service `grafana-server`.
- Node Exporter installed from the Ubuntu `prometheus-node-exporter` package.
- Prometheus listens on `127.0.0.1:9090`.
- Grafana listens on `127.0.0.1:3000`.
- WSL Node Exporter listens on port 9100; `/metrics` returned HTTP 200.
- Current Ansible project directory: `~/lab/ansible`.

`systemctl` may report a `degraded` state because of a `getty@tty1.service` failure under WSL2. This was considered non-blocking in the lab because the required services work. Reassess it if it affects start-up or operation.

## 4.3. Ubuntu Server on the Hyper-V VM

- Ubuntu Server 24.04.5 LTS.
- Hostname: `lab-ubuntu-srv01`.
- Observed kernel: `6.8.0-151-generic`.
- 2 vCPUs, approximately 4 GiB RAM and 2 GiB swap.
- SSH active.
- Node Exporter installed through the Ansible `node_exporter` role.
- Node Exporter listens on port 9100.
- VM connected to an internal Hyper-V network.
- **[CAUTION]** The owner keeps this VM off to conserve physical memory. Leave it off unless the owner explicitly requests a start. Do not infer database failure from the missing scrapes.
- WSL2-to-VM communication uses Windows `netsh interface portproxy` forwarding. Observed ports: 2222 for SSH and 9100 for metrics.
- In the Ansible inventory, the remote host uses the alias `lab-ubuntu-srv01` and SSH port 2222.

Do not assume that the VM, Windows gateway or WSL2 addresses are permanent. Discover current values before reproducing the lab.

---

# 5. Confirmed versions and components

| Component | Observed version/state | Notes |
|---|---|---|
| Windows | Windows 11 Enterprise | Physical host |
| PowerShell | 7.7.0 | Exporter installer was run here |
| Ubuntu WSL2 | 24.04.5 LTS | Current control plane |
| Ubuntu VM | 24.04.5 LTS | Remote Linux host |
| Ansible Core | 2.16.3 | Run from WSL2 |
| Python | 3.12.3 | WSL2 |
| Git | 2.43.0 | WSL2 |
| Prometheus | 3.16.0 | WSL2 service |
| Grafana OSS | 13.3.2 | WSL2 service |
| Node Exporter | Ubuntu `prometheus-node-exporter` package | WSL2 and VM |
| Windows Exporter | 0.32.1 | Official MSI, Windows service |

These versions describe the lab at the time of recording. Before rebuilding or publishing releases, check supported versions and update hashes and documentation using official sources.

---

# 6. Ansible project structure

**Project directory on WSL2:** `~/lab/ansible`.

## 6.1. Current tracked tree

```text
.
├── .gitignore
├── AGENTS.md
├── README.md
├── ansible.cfg
├── inventory/
│   ├── hosts.ini.example
│   └── group_vars/
│       ├── linux_lab.yml
│       └── local.yml.example
├── playbooks/
│   ├── demo_handlers_role.yml
│   ├── diagnostics.yml
│   ├── storage_diagnostics.yml
│   ├── storage_diagnostics_role.yml
│   ├── service_diagnostics.yml
│   ├── vm_diagnostics.yml
│   ├── directory_structure.yml
│   ├── manage_packages.yml
│   ├── manage_services.yml
│   ├── manage_services_role.yml
│   ├── system_identity.yml
│   ├── monitoring.yml
│   ├── host_monitoring.yml
│   ├── local_monitoring.yml
│   ├── wsl_monitoring.yml
│   └── users_groups.yml
└── roles/
    ├── demo_handlers/
    │   ├── handlers/main.yml
    │   └── tasks/main.yml
    ├── storage_diagnostics/
    │   ├── defaults/main.yml
    │   └── tasks/main.yml
    ├── manage_services/
    │   └── tasks/main.yml
    ├── monitoring_stack/
    │   ├── defaults/main.yml
    │   ├── handlers/main.yml
    │   ├── tasks/main.yml
    │   └── templates/
    │       ├── grafana-dashboards-provider.yml.j2
    │       ├── infrastructure-overview.json.j2
    │       ├── prometheus-datasource.yml.j2
    │       ├── prometheus.service.j2
    │       └── prometheus.yml.j2
    └── node_exporter/
        ├── defaults/main.yml
        └── tasks/main.yml
```

This is the tracked repository layout. Run `find . -not -path './.git/*' -type f` to inspect additional local files that may have been created.

## 6.2. Ansible configuration

The current `ansible.cfg` is:

```ini
[defaults]
inventory = ./inventory/hosts.ini
roles_path = ./roles
host_key_checking = True
interpreter_python = auto_silent
forks = 5
timeout = 20

[privilege_escalation]
become = False
```

The default inventory is local and excluded from Git. The repository provides `inventory/hosts.ini.example` as a template.

## 6.3. Local inventory and public example

The current generic naming convention is:

- Remote group: `linux_lab`.
- Remote host alias: `lab-ubuntu-srv01`.
- Local group: `local`.
- Local host: `localhost`.

The real `inventory/hosts.ini` contains the Windows gateway address, forwarded SSH port, remote user and private-key path. It is local and must not be published.

The public `inventory/hosts.ini.example` uses the documentation-only address `192.0.2.10`:

```ini
[local]
localhost ansible_connection=local

[linux_lab]
linux-server-01 ansible_host=192.0.2.10 ansible_port=22 ansible_user=ubuntu ansible_ssh_private_key_file=~/.ssh/id_ed25519
```

`192.0.2.10` is reserved for documentation and does not identify the actual host. To rebuild the lab, copy the example to `inventory/hosts.ini` and adjust the fields locally.

Previously completed checks:

```bash
ansible-inventory --graph
ansible linux_lab -m ping
```

The inventory tree showed `local/localhost` and `linux_lab/lab-ubuntu-srv01`. The SSH ping returned `SUCCESS` and `pong` after the group and host alias were standardised.

## 6.4. Group variables and installation-specific configuration

### `inventory/group_vars/linux_lab.yml`

Current non-secret group variable:

```yaml
---
disk_usage_alert_pct: 25
```

It may remain tracked while it is used and documented.

### `inventory/group_vars/local.yml`

This file contains configuration specific to the local lab and is excluded from Git. Its ignore rule was checked with:

```bash
git check-ignore -v inventory/group_vars/local.yml
```

It contains:

- `grafana_prometheus_datasource_uid`, using the UID observed in this installation.
- `prometheus_additional_scrape_configs`, with the `node`, `wsl` and `windows` jobs.
- Local targets and `monitor_host` labels for Ubuntu Server on Hyper-V, Ubuntu WSL2 and Windows 11.

The real file contains private addresses and installation-specific identifiers, so it must not be published. The repository includes `inventory/group_vars/local.yml.example` with illustrative targets. Copy it to `local.yml` and enter real values locally.

## 6.5. Git and repository publication

- `.gitignore` excludes the real inventory, local monitoring configuration, credentials and private keys.
- `inventory/hosts.ini.example` and `inventory/group_vars/local.yml.example` are tracked templates.
- Windows download metadata files such as `AGENTS.md:Zone.Identifier` and `AGENTS.md:mshield` were inspected and removed; the main `AGENTS.md` was preserved.
- The local repository was initialised with `git init` and uses the `main` branch.
- The initial repository commit was created and pushed to the public GitHub repository before the current project naming was adopted.
- The current GitHub remote is `https://github.com/DegsTerin/IT-Notifier.git`; the local clone has been verified against this canonical URL.
- The local `main` branch was configured to track `origin/main`.
- The GitHub commit author uses the account's noreply email address. Do not add personal email addresses to source files or documentation.

Before every subsequent commit, review `git status --short --untracked-files=all`, check ignored local files and scan staged changes for credentials or private infrastructure details.

## 6.6. Main roles

### `roles/node_exporter`

Defaults:

```yaml
---
node_exporter_package: prometheus-node-exporter
node_exporter_service: prometheus-node-exporter
```

The role installs the Ubuntu package through APT and ensures that the service is started and enabled.

### `roles/monitoring_stack`

This role installs and configures Prometheus and Grafana on WSL2. It creates the Prometheus user and group, directories, downloads a release archive with SHA256 verification, installs binaries, writes configuration and a systemd unit, configures the official Grafana APT repository, and provisions the data source, dashboard provider and Infrastructure Overview dashboard.

The role uses `prometheus_additional_scrape_configs` to receive jobs from local configuration. Exporter addresses are not stored in public defaults.

### `roles/storage_diagnostics`

This role validates the disk-usage alert threshold, inspects the root filesystem and the optional `/data` mount, calculates root filesystem utilisation and prints capacity information.

### `roles/manage_services`

This role ensures that the SSH and Cron services are started and enabled.

### `roles/demo_handlers`

This demonstration role creates a temporary file and notifies a handler when the file is created or changed.

## 6.7. Playbooks and validation

The main monitoring playbooks are:

- `playbooks/monitoring.yml`: applies the `node_exporter` role to `linux_lab` (the Ubuntu VM).
- `playbooks/wsl_monitoring.yml`: applies the `node_exporter` role to the local WSL2 host.
- `playbooks/local_monitoring.yml`: applies the `monitoring_stack` role on WSL2.

The remaining playbooks cover diagnostics, package and service management, directory creation, host identity, local users and handler demonstrations. All 16 playbooks passed `ansible-playbook <playbook> --syntax-check` in the latest recorded validation. This checks syntax and structure; it does not execute tasks or prove runtime behaviour.

The remote connection was tested successfully with `ansible linux_lab -m ping`. The inventory structure was:

```text
all
├── local
│   └── localhost
└── linux_lab
    └── lab-ubuntu-srv01
```

---

# 7. Current Prometheus configuration

## 7.1. Role defaults

The public defaults in `roles/monitoring_stack/defaults/main.yml` include:

```yaml
prometheus_version: "3.16.0"
prometheus_listen_address: "127.0.0.1:9090"
prometheus_retention_time: "7d"
prometheus_scrape_interval: "30s"
prometheus_additional_scrape_configs: []
grafana_repository_key: "/etc/apt/keyrings/grafana.asc"
grafana_http_addr: "127.0.0.1"
grafana_prometheus_datasource_uid: "PBFA97CFB590B2093"
```

The UID is the value observed and adopted by the current installation. It is not a secret, but a public project should allow it to be overridden per installation. The local configuration also declares it to preserve the data source identity in this instance.

The defaults do not contain lab IP addresses or separate `prometheus_node_exporter_target`/`prometheus_windows_exporter_target` variables. Additional jobs are supplied by the Git-ignored `inventory/group_vars/local.yml`.

## 7.2. Dynamic template

The current `roles/monitoring_stack/templates/prometheus.yml.j2` contains:

```jinja2
global:
  scrape_interval: {{ prometheus_scrape_interval }}
  evaluation_interval: {{ prometheus_scrape_interval }}

scrape_configs:
  - job_name: prometheus
    static_configs:
      - targets:
          - "127.0.0.1:9090"

{% if prometheus_additional_scrape_configs | length > 0 %}
{{ prometheus_additional_scrape_configs | to_nice_yaml(indent=2) | indent(2, true) }}
{% endif %}
```

When recreating this template, ensure that the first `global:` line has no leading spaces. The tracked template is the source of truth.

The `prometheus_additional_scrape_configs` list receives installation-specific jobs. In the current lab it generates `node`, `wsl` and `windows`, each with a `monitor_host` label:

- `Ubuntu Server - Hyper-V`
- `Ubuntu 24.04 - WSL2`
- `Windows 11 - Laptop`

The `prometheus` job monitors `127.0.0.1:9090` and has no `monitor_host` label, so it is not counted as a monitored endpoint in the overview dashboard.

## 7.3. Rendering and validation

An initial ad-hoc render using `-e @roles/monitoring_stack/defaults/main.yml` produced only the Prometheus job because the empty `prometheus_additional_scrape_configs` extra variable took precedence over the inventory variable. Do not use that procedure to test local jobs.

The validated test supplied only `prometheus_scrape_interval=30s`, allowing Ansible to load `inventory/group_vars/local.yml` automatically:

```bash
ansible localhost -m ansible.builtin.template \
  -e "prometheus_scrape_interval=30s" \
  -a "src=roles/monitoring_stack/templates/prometheus.yml.j2 dest=/tmp/prometheus-validation.yml"

/usr/local/bin/promtool check config /tmp/prometheus-validation.yml
```

The rendered configuration contained the four expected jobs (`prometheus`, `node`, `wsl`, `windows`) and `promtool` returned `SUCCESS`.

## 7.4. Targets after refactoring and restart

After applying the refactored role and restarting services, the check returned:

| Job | Environment | Observed state |
|---|---|---|
| `prometheus` | Prometheus | `up` |
| `node` | Ubuntu Server - Hyper-V | `up` |
| `wsl` | Ubuntu 24.04 - WSL2 | `up` |
| `windows` | Windows 11 - Laptop | `up` |

All targets were `up`, with no `lastError`.

The query `up{monitor_host!=""}` returned exactly the three monitored hosts, each with a value of `1`.

## 7.5. Confirmed metrics

Linux:

- `node_cpu_seconds_total`
- `node_memory_MemAvailable_bytes`
- `node_memory_MemTotal_bytes`
- `node_filesystem_avail_bytes`
- `node_filesystem_size_bytes`

Windows:

- `windows_cpu_time_seconds_total`
- `windows_memory_physical_free_bytes`
- `windows_memory_physical_total_bytes`
- `windows_logical_disk_free_bytes`
- `windows_logical_disk_size_bytes`
- `windows_os_info`

Windows Exporter exposed eight logical processors, with series by `core` and `mode`. Observed volumes were `C:`, `HarddiskVolume1` and `HarddiskVolume4`. For the initial overview, `C:` was selected as the primary volume.

The Ubuntu Server had mount points `/`, `/boot`, `/boot/efi` and `/data`. WSL2 has virtual filesystems and special mounts. The initial dashboard should explicitly filter relevant filesystems and avoid treating `tmpfs`, `overlay`, `9p`, `rootfs` and kernel mounts as ordinary physical disks.

## 7.6. Tested PromQL queries

### Availability

```promql
up{monitor_host!=""}
```

### CPU utilisation percentage

```promql
100 * (1 - avg by (monitor_host, instance) (rate(node_cpu_seconds_total{monitor_host!="",mode="idle"}[5m])))
or
100 * (1 - avg by (monitor_host, instance) (rate(windows_cpu_time_seconds_total{monitor_host!="",mode="idle"}[5m])))
```

### Memory utilisation percentage

```promql
100 * (1 - node_memory_MemAvailable_bytes{monitor_host!=""} / node_memory_MemTotal_bytes{monitor_host!=""})
or
100 * (1 - windows_memory_physical_free_bytes{monitor_host!=""} / windows_memory_physical_total_bytes{monitor_host!=""})
```

### Disk utilisation: Linux root and Windows C:

```promql
100 * (1 - node_filesystem_avail_bytes{monitor_host!="",mountpoint="/",fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes{monitor_host!="",mountpoint="/",fstype!~"tmpfs|overlay"})
or
100 * (1 - windows_logical_disk_free_bytes{monitor_host!="",volume="C:"} / windows_logical_disk_size_bytes{monitor_host!="",volume="C:"})
```

All three queries were executed and returned data for the three environments.

## 7.7. Sample observed values

These are readings from a single query, not targets or a permanent baseline:

| Environment | CPU | Memory used | Selected disk |
|---|---:|---:|---:|
| Ubuntu Server - Hyper-V | 0.37% | 11.41% | 29.16% (`/`) |
| Ubuntu 24.04 - WSL2 | 3.42% | 22.10% | 5.65% (`/`) |
| Windows 11 - Laptop | 3.65% | 86.19% | 46.78% (`C:`) |

Windows memory usage was 86.19% in this sample. This is a point-in-time observation; review the trend before defining alerts.

---

# 8. Grafana: current configuration and ongoing work

## 8.1. Data source

Provisioned data source:

- Name: `Prometheus`.
- Type: `prometheus`.
- URL: `http://127.0.0.1:9090`.
- Set as the default data source.
- Current installation UID: `PBFA97CFB590B2093`.

The template `roles/monitoring_stack/templates/prometheus-datasource.yml.j2` uses the variable `grafana_prometheus_datasource_uid`. Its rendering was validated and returned the UID `PBFA97CFB590B2093`.

## 8.2. Known dashboards

- **Node Exporter Full, ID 1860:** imported manually and used for Ubuntu environments. It is not yet provisioned by Ansible.
- A Windows dashboard was suggested earlier, but there is no confirmation that it was imported or validated. Do not report it as installed.
- **Central Infrastructure dashboard:** the JSON template is provisioned by Ansible and the dashboard is visible in Grafana. Version 0.3.4 has been applied; viewport and panel validation remain outstanding.

## 8.3. Dashboard provider applied

Template:

`roles/monitoring_stack/templates/grafana-dashboards-provider.yml.j2`

It defines the `Infrastructure` folder and reads dashboard files from `/var/lib/grafana/dashboards/infrastructure`. The role deploys `infrastructure-overview.json.j2` to this directory, with the Prometheus data source UID taken from the configured Ansible variable. The dashboard uses four top-level stat panels, side-by-side CPU and memory time-series panels, and a full-width disk-utilisation bar gauge. The compact revision removes the redundant per-environment status panel and oversized Markdown section headers. Revision 0.3.4 increases the height of the summary, resource charts and storage panel to restore visual balance.

The Ansible role creates that directory with owner/group `grafana` and mode `0750`, then installs the provider at `/etc/grafana/provisioning/dashboards/infrastructure.yml`, with owner `root`, group `grafana` and mode `0640`. The task notifies the `Restart Grafana` handler.

**State:** [APPLIED]. Dashboard version 0.3.4 is restored and applied. The user confirmed that the dashboard displays metrics for Ubuntu Server, Ubuntu WSL2 and Windows 11. Four alert rules and Loki state history were [VALIDATED] with an exporter outage/recovery test. Loki's systemd unit now receives Group=loki through an Ansible-managed drop-in. The former WPF MVP has been archived under `archive/wpf/`; it is not an active product component.

The default `/etc/grafana/provisioning/dashboards/sample.yaml` file was inspected and was commented out, with no active provider.

## 8.4. Next Grafana steps

1. The dashboard provider and Infrastructure folder have been confirmed in the Grafana UI.
2. The current dashboard is provisioned through Ansible and displays metrics for all three environments.
3. Confirm that the balanced dashboard layout remains legible at the target desktop viewport.
4. [COMPLETED] Deploy Loki, Grafana state-history configuration, the Loki data source and the four initial alert rules with `playbooks/local_monitoring.yml`.
5. [COMPLETED] Verify the Loki state-history stream and confirm exporter transitions from Normal to Pending, Alerting and back to Normal.
6. Keep the restored dashboard layout stable; any future history-panel redesign must be proposed separately and visually validated.
7. Review CPU, memory and disk thresholds against live workload data.

Recommended panels:

- Overall status of the three environments.
- CPU by host.
- Memory utilisation by host.
- Disk utilisation by host and volume.
- Network traffic by host, after confirming metrics and units.
- Active alert list.
- Incident history or state transitions.
- Links to technology-specific detailed dashboards.

## 8.5. Grafana alert rules and persistent event history

The initial alerting implementation uses Grafana-managed rules provisioned through Ansible and a local Grafana Loki instance as the alert state-history backend.

Loki is installed from the official Grafana APT repository and listens only on loopback. Keep the package-created `loki` service account intact; do not attempt to modify it while the package service may be running. Its filesystem-backed TSDB store uses schema v13 and a 24-hour index period. The Compactor enforces a 30-day retention period. Loki has no built-in authentication in this local configuration; do not expose ports 3100 or 9096 beyond loopback.

Grafana is configured with the `[unified_alerting.state_history]` backend set to `loki`, and a provisioned Loki data source with UID `loki`. Grafana OSS requires Loki state history to enable the Alerting History page and state-history view. Each recorded event represents an alert-instance state transition, including recovery.

The initial provisioned rules are:

| Rule UID | Purpose | Severity | Initial condition |
|---|---|---|---|
| `infra-exporter-down` | Exporter availability | Critical | `up < 1` for 1 minute |
| `infra-cpu-high` | CPU utilisation | Warning | Above 85% for 5 minutes |
| `infra-memory-high` | Physical memory utilisation | Warning | Above 85% for 5 minutes |
| `infra-disk-high` | Selected filesystem utilisation | Warning | Above 80% for 5 minutes |

Thresholds and evaluation durations are Ansible defaults and can be overridden by inventory variables. The Windows host recently reported memory utilisation above 90%; the memory rule may therefore enter the Warning state after the configured pending period. This is expected and should be reviewed against the actual workload before changing the threshold.

Alert labels include severity, alert type, resource, source, origin, and Prometheus series labels such as `monitor_host`, `job`, `instance`, `mountpoint` and `volume`, where applicable. Annotations provide a concise summary and operational detail. Grafana history records rule UID/ID, rule title, previous/current states and alert-instance labels.

The dashboard's final panel queries Loki's `{from="state-history"}` stream and retains the previously applied event-history presentation. A table-based redesign was tested and then reverted after review; it is not part of the current dashboard.

**State:** The Loki configuration, Grafana state-history backend, Loki data source and four alert rules are [APPLIED] and functionally validated. A controlled exporter outage produced Normal → Pending → Alerting → Normal transitions, and the events were confirmed in Loki. The earlier table-panel experiment was reverted; the previous dashboard layout is restored and applied.

**Limitations:** alert rules create Grafana alert events, but outbound email/chat notifications are not configured yet. Contact points and notification policies require a separate step. These initial rules are threshold-based and do not perform root-cause diagnosis.

---

# 9. Alerting: provisioned baseline and operational guidance

The following initial thresholds are provisioned as Grafana-managed rules. They remain subject to validation against real observations.

| Rule | Suggested initial condition | Duration | Severity |
|---|---|---:|---|
| Exporter unavailable | `up < 1` | 1 min | Critical |
| High CPU | Above 85% | 5 min | Warning |
| High memory | Above 85% | 5 min | Warning |
| Disk utilisation | Above 80% | 5 min | Warning |

Recommendations:

- Apply common thresholds carefully because Windows, WSL2 and the VM have different usage profiles.
- Create disk alerts per filesystem/volume, not just per computer.
- Handle missing metrics as `Unknown` or `No data` explicitly.
- Define grouping, deduplication, silence windows and recovery policies.
- Avoid notifications on every evaluation; notify on state changes and recovery.
- Distinguish `warning` from `critical` severity.
- Test each alert by creating a controlled condition or temporarily using test rules.

Grafana alert rules and Loki-backed state history are provisioned from version-controlled files and passed an exporter outage/recovery test. The previous dashboard layout is restored. The Notifier polls active alerts directly and does not require Grafana contact points or an additional Alertmanager for its MVP.

---

# 10. IT-Notifier: requirements and design

## 10.1. Product requirements

- Use the PWA as the only planned user interface.
- Host the static PWA on GitHub Pages.
- Run the backend on an always-on local Linux server.
- Use Fastify and one central PostgreSQL database for all devices. Do not require a user account to use the PWA or manage notifications.
- Run monitoring independently of the PWA and browser sessions.
- Preserve the monitoring and alert behaviour already present in the archived WPF MVP.
- Preserve the existing Prometheus and Grafana monitoring sources. Implement the additional registered-target health checks approved by ADR-012 without introducing an unapproved monitoring platform, exporter or unrelated integration.
- Treat push as best-effort; central incident history remains authoritative.

## 10.2. Backend technology

- Node.js and npm versions pinned in `backend/package.json`.
- TypeScript for all main backend code.
- Fastify for HTTP API.
- Separate Node.js Worker for source polling and incident processing.
- PostgreSQL with versioned SQL migrations.
- WebSocket for live updates.
- Vitest and PostgreSQL integration tests.
- Docker Compose for the Linux deployment.
- Python only when a justified task requires it.

Do not implement the previously proposed ASP.NET Core/.NET backend, SignalR or Tauri client. Those designs are superseded.

## 10.3. Existing source APIs

- Prometheus: `GET /api/v1/alerts`.
- Grafana: `GET /api/alertmanager/grafana/api/v2/alerts`.

Poll independently. Preserve the initial baseline, empty-success response, cross-source deduplication, severity escalation, recovery and source-outage state rules.

## 10.4. PWA integration

Set the public GitHub Actions variable `VITE_API_BASE_URL` to the exact HTTPS Worker origin. Keep it aligned with the allow-list in `use-api-liveness.ts`. Never place secrets in Vite variables.

The API must allow only the GitHub Pages origin. The PWA must render disconnected and stale states and recover by fetching a new snapshot after a reconnect.

## 10.5. Archived WPF baseline

The maintained WPF application, shared C# core, xUnit tests, workflow and Windows validation evidence are retained under `archive/wpf/`. Refer to the archive to understand existing behaviour and historical tests. Do not build new features in WPF and do not treat its .NET runtime or local SQLite architecture as the target.

The WPF archive is not evidence that the PWA/backend replacement has achieved feature parity. See `docs/FEATURES.md` and `docs/ROADMAP.md`.

# 11. Security and privacy

## 11.1. Network and exporters

- Prometheus and Grafana listen on the WSL2 loopback interface (`127.0.0.1`).
- Windows Exporter listens on port 9182; the firewall rule restricts the source to the current WSL2 IP address.
- The VM Node Exporter is reached through Windows port forwarding. Keep firewall access restricted to the required source.
- The firewall rule that depends on the WSL2 IP must be updated if the address changes.
- Do not expose ports 9100, 9182, 9090 or 3000 to the Internet.
- For future networks, prefer a VPN or administrative network and source-based firewall rules; consider TLS/authentication where appropriate.

## 11.2. Credentials

- The private SSH key `~/.ssh/id_ed25519` is local and must never be committed.
- Never store become passwords, Grafana passwords, database credentials, API tokens or SNMPv3 community strings in plain text.
- Use Ansible Vault for automation secrets.
- For the active Node.js backend, use protected server-side environment files or a suitable secrets manager. Never expose backend credentials to the PWA or include them in the repository. Windows Credential Manager and DPAPI references apply only to the archived WPF implementation.
- Provide .example files without real values.

## 11.3. Data to exclude from Git

At a minimum, review and ignore:

```gitignore
# Local Ansible files and secrets
inventory/hosts.ini
inventory/hosts.local.ini
**/*vault*.yml
.vault-pass
*.pem
*.key
id_rsa
id_ed25519

# Local environment
.env
.env.*
!.env.example
*.local.yml
*.local.yaml

# Runtime data, databases and logs
*.db
*.sqlite
*.sqlite3
prometheus-data/
/var/lib/prometheus/
logs/
*.log

# Installers and build output
*.msi
*.exe
bin/
obj/
dist/
artifacts/

# IDE and operating system
.vscode/
.idea/
.DS_Store
Thumbs.db
```

Review the repository's actual `.gitignore` and adapt the example to the final layout. Also check Git history before publishing changes.

---

# 12. Rebuilding the lab from scratch

This section records the known sequence. It is a rebuild runbook, but the initial Hyper-V/WSL installation, VM creation, network addressing and SSH bootstrap have not yet been validated as one complete clean rebuild.

## Phase 0 — Preparation

1. Confirm that hardware virtualisation is enabled in firmware and Windows.
2. Enable and validate Hyper-V and WSL2 on Windows 11.
3. Install Ubuntu 24.04 LTS on WSL2.
4. Configure WSL to start `systemd` and confirm that `systemctl` works.
5. Create the Ubuntu Server 24.04 VM in Hyper-V, using an internal network and a locally reserved/documented IP address.
6. Update both Ubuntu systems and install the SSH server on the VM.
7. Create a dedicated administrative Ansible user and configure an SSH key.
8. Do not reuse addresses from this document; discover current values.

## Phase 1 — Hyper-V networking and Windows

In PowerShell as Administrator, configure SSH and Node Exporter forwarding using the VM's actual address:

```powershell
Set-Service iphlpsvc -StartupType Automatic
Start-Service iphlpsvc

# Replace <VM_IP> with the VM's current address.
netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=2222 connectaddress=<VM_IP> connectport=22
netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=9100 connectaddress=<VM_IP> connectport=9100

netsh interface portproxy show all
```

Create suitable firewall rules, limiting TCP 2222 and 9100 to the required source. Confirm connectivity with `Test-NetConnection` and HTTP `/metrics`. Do not create unrestricted rules without a reason.

## Phase 2 — Prepare Ansible on WSL2

1. Install Ansible, Python and Git.
2. Clone or copy the repository.
3. Create an SSH key for the Ansible user and install the public key on the VM.
4. Create local `inventory/hosts.ini` from the example.
5. Confirm connectivity:

```bash
ansible -i inventory/hosts.ini linux_lab -m ping
```

6. Check `ansible.cfg`, `roles_path`, user, port and key path.

## Phase 3 — Install Node Exporter

On the Ubuntu VM:

```bash
ansible-playbook playbooks/monitoring.yml --ask-become-pass
```

On WSL2:

```bash
ansible-playbook playbooks/wsl_monitoring.yml --ask-become-pass
```

Validate the service and endpoint in each environment. For the VM, the endpoint must be reachable through the address forwarded by Windows.

## Phase 4 — Install Windows Exporter

In PowerShell 7 as Administrator, the lab used the official Windows Exporter 0.32.1 MSI:

```powershell
$Url = "https://github.com/prometheus-community/windows_exporter/releases/download/v0.32.1/windows_exporter-0.32.1-amd64.msi"
$Installer = "$env:TEMP\windows_exporter-0.32.1-amd64.msi"

Invoke-WebRequest -Uri $Url -OutFile $Installer
Start-Process msiexec.exe -ArgumentList "/i `"$Installer`" /passive" -Wait
```

Validate:

```powershell
Get-Service windows_exporter
Get-NetTCPConnection -LocalPort 9182 -State Listen
Invoke-WebRequest http://127.0.0.1:9182/metrics -TimeoutSec 5 | Select-Object -ExpandProperty StatusCode
```

Discover the current WSL2 IP address with `hostname -I` and create a TCP 9182 firewall rule with `-RemoteAddress` restricted to that address. Then test `/metrics` from WSL2 using the current Windows gateway address.

## Phase 5 — Install Prometheus and Grafana

On WSL2:

```bash
ansible-playbook playbooks/local_monitoring.yml --ask-become-pass
```

The playbook installs Prometheus, validates its configuration, installs Grafana OSS from the official APT repository, and configures the data source and services.

Confirm:

```bash
systemctl status prometheus --no-pager
systemctl status grafana-server --no-pager
curl -fsS http://127.0.0.1:9090/-/healthy
curl -fsS http://127.0.0.1:3000/api/health
```

## Phase 6 — Configure scrape jobs and labels

1. Create `inventory/group_vars/local.yml` from the tracked example.
2. Set `grafana_prometheus_datasource_uid` and `prometheus_additional_scrape_configs` with local targets and labels.
3. Keep the `prometheus`, `node`, `wsl` and `windows` jobs as this lab's configuration only; the public role accepts a dynamic list of jobs.
4. Do not publish `local.yml`, as it contains private IP addresses and installation-specific identifiers.

Validate the rendered file before applying:

```bash
ansible localhost -m ansible.builtin.template \
  -e "prometheus_scrape_interval=30s" \
  -a "src=roles/monitoring_stack/templates/prometheus.yml.j2 dest=/tmp/prometheus-validation.yml"
/usr/local/bin/promtool check config /tmp/prometheus-validation.yml
ansible-playbook playbooks/local_monitoring.yml --ask-become-pass
```

Wait for at least one scrape interval and query:

```bash
curl -sG 'http://127.0.0.1:9090/api/v1/query' \
  --data-urlencode 'query=up{monitor_host!=""}'
```

The expected result in this lab is three environments with a value of `1`.

## Phase 7 — Grafana and dashboards

1. Open `http://localhost:3000`.
2. Change the initial password if the default credential is still in use.
3. Confirm the Prometheus data source.
4. Import Node Exporter Full (ID 1860), or use a validated version-controlled JSON file.
5. Confirm the balanced dashboard layout is legible at the desktop viewport and revalidate values from all three monitored hosts.

## Phase 8 — Alerting and Notifier

1. Deploy Loki, the Grafana state-history backend and the four initial Grafana-managed alert rules.
2. Confirm that the rules load without provisioning errors and that the Alerting > History page is available.
3. Test exporter failure and recovery, verifying both transitions in history.
4. Review CPU, memory and disk thresholds against the live lab workload.
5. Choose contact points and notification policies for any required outbound notifications.
6. Define the versioned contract/API consumed by the PWA.
7. Implement and test the Notifier, including the case where WSL2/Prometheus is unavailable.

---

# 13. Consolidated project status

## 13.1. Existing infrastructure

The Ansible, Prometheus, Grafana and Loki lab remains the active monitoring platform. Existing infrastructure validation records are retained in the dossier and validation history.

## 13.2. PWA

- [x] React + TypeScript PWA source exists under `web/ITNotifier.Web`.
- [x] GitHub Pages deployment workflow exists.
- [x] PWA is published.
- [x] Responsive UI and Home Screen icon changes have been validated.
- [VALIDATED] The [Pulse identity](web/ITNotifier.Web/docs/IDENTITY.md) passed local browser checks. Physical installation remains [PENDING]. See the Pages workflow for deployment status.
- [x] Monitoring snapshot contract exists.
- [x] Public monitoring client and independent liveness polling.
- [ ] Authentication and authorisation.
- [ ] WebSocket updates.
- [ ] Push subscription and dispatch.

**[VALIDATED]** Keep public V2 status changes, logs and notification references in page memory only. Preserve non-sensitive preferences independently. Only the [loopback status preview](web/ITNotifier.Web/README.md#live-status-preview) may persist its experimental V2 journal. Keep private history, device management and delivery off the public edge.

**[PENDING]** The target public portfolio view is aggregate-only. Operational history belongs in PostgreSQL and will require a private API restricted to authorised devices. Retain V2 compatibility during the transition.

## 13.3. Backend

- [x] TypeScript/Node.js on Linux approved as the target.
- [x] PostgreSQL approved as central persistence.
- [x] Separate API and Worker processes approved.
- [x] npm workspace and backend projects.
- [x] PostgreSQL monitoring schema and migrations.
- [x] Prometheus targets and queries, plus Grafana health checks.
- [ ] Idempotent incident lifecycle processor.
- [ ] Transactional Outbox and notification dispatcher.
- [ ] API, authentication and WebSocket endpoints.
- [ ] Integration and end-to-end tests.

**[CREATED]** [N03-B and notification acceptance](docs/NOTIFICATION-ACCEPTANCE.md) cover a disconnected transport, private contract and isolated tests. Require independent review and explicit approval before N03-C. Keep the private routes unmounted and operational dispatch disabled pending approved device authorisation.

**[CREATED]** [N03-A](docs/N03-RELIABLE-INCIDENT-COLLECTION.md) defines pure evaluation contracts and synthetic checks in the application package. N01, N02 and the isolated resource preview already exist. The unchecked incident and delivery items above refer to operational acceptance. Keep N03-A disconnected from the Worker, persistence and public V2. Leave Hyper-V intentionally off. Each later increment requires independent review and explicit authorisation.

## 13.4. Cloudflare

- [x] Use a remotely managed Cloudflare Tunnel and a private HTTP VPC Service.
- [x] Restrict the public Worker and private bridge to the five REST routes.
- [ ] Validate availability on an always-on host and review Workers VPC pricing before production.

## 13.5. WPF

- [x] WPF is no longer the active product direction.
- [x] Preserve source, tests, workflow and validation evidence under `archive/wpf/` and validate moved links.

## 13.6. Scope

Do not introduce a second monitoring platform, unapproved exporters or unrelated monitoring integrations as part of this migration. Implement the target categories and configured health checks approved by ADR-012 using the existing monitoring platform and explicitly approved mechanisms.

# 14. Development and release plan

## 14.1. Active repository structure

The root remains the Ansible monitoring project and the active PWA lives under `web/ITNotifier.Web`. Do not move the Ansible inventory, roles or playbooks as part of backend implementation.

The implemented backend layout is described in `backend/README.md`. The deployment layout remains proposed.

```text
backend/
├── package.json
├── tsconfig.base.json
├── apps/
│   ├── api/
│   └── worker/
├── packages/
│   ├── contracts/
│   ├── domain/
│   ├── application/
│   └── infrastructure/
├── migrations/
└── test/

deploy/
├── compose.yml
└── env/
    └── .env.example
```

Create directories only when the corresponding code is implemented.

## 14.2. WPF archive policy

The existing WPF app, C# core, tests, Windows CI workflow and Windows validation evidence are historical material under `archive/wpf/`. Do not restore WPF as an active dependency. Do not remove the archive without an explicit decision.

## 14.3. Release preparation

1. Complete backend API, Worker and database migrations.
2. Complete the existing-source alert lifecycle tests.
3. Connect the PWA to the public snapshot and keep device management private to the isolated installation.
4. Complete WebSocket reconnect and snapshot recovery.
5. Complete push tests on supported mobile platforms.
6. Validate Cloudflare Tunnel and API exposure.
7. Test database backup, restore, upgrades and rollback.
8. Keep documentation aligned with implemented behaviour.
9. Scan for secrets and dependency/licence issues.
10. Publish releases only after acceptance evidence exists.

The project has no selected open-source licence. Do not add one without the maintainer's decision.

# 15. Immediate next actions

Perform these in order:

1. [x] Complete the archive move of WPF code, tests, workflow and validation evidence.
2. [x] Check all active documentation links and references after the move.
3. [ ] Revalidate the Cloudflare route after any move to an always-on Linux host. Keep all services except liveness private.
4. [ ] Confirm the Linux server is always-on and has a recovery/backup plan.
5. [x] Create the Node.js/TypeScript backend workspace.
6. [x] Implement monitoring migrations and domain tests.
7. [ ] Complete alert collection without expanding source scope.
8. [ ] Add transactional incident processing to the Worker.
9. [ ] Complete private API authorisation and WebSocket updates.
10. [ ] Validate the connected PWA on Windows, iPhone and Android.
11. [ ] Implement push notifications and historical SQLite import only after the core API is stable.
12. [ ] Validate backup, restore, host restart and network outage scenarios.

# 16. Official technical references

Consult current documentation before implementing or upgrading components:

- Prometheus exporters and integrations: https://prometheus.io/docs/instrumenting/exporters/
- Prometheus configuration: https://prometheus.io/docs/prometheus/latest/configuration/configuration/
- Prometheus queries and PromQL: https://prometheus.io/docs/prometheus/latest/querying/basics/
- Prometheus Node Exporter: https://github.com/prometheus/node_exporter
- Windows Exporter: https://github.com/prometheus-community/windows_exporter
- Grafana provisioning: https://grafana.com/docs/grafana/latest/administration/provisioning/
- Grafana file provisioning for alerting: https://grafana.com/docs/grafana/latest/alerting/set-up/provision-alerting-resources/file-provisioning/
- Grafana Alloy: https://grafana.com/docs/alloy/latest/
- Grafana Loki: https://grafana.com/docs/loki/latest/
- Ansible documentation: https://docs.ansible.com/

Additional current references:
- Node.js release schedule: https://nodejs.org/en/about/previous-releases
- Fastify documentation: https://fastify.dev/
- PostgreSQL documentation: https://www.postgresql.org/docs/
- Cloudflare Tunnel: https://developers.cloudflare.com/tunnel/
- React documentation: https://react.dev/
- Vite documentation: https://vite.dev/

The versions documented in the infrastructure sections were observed in the lab on 28 November 2026. Revalidate versions and links when rebuilding the project or preparing a release.

---

# 17. Document revision history

| Version | Date | Changes |
|---|---|---|
| 0.1.0 | 28/11/2026 | Initial record of the validated lab, current/target architecture, Ansible/Prometheus/Grafana configuration, provider status, tested metrics, Notifier plan and release outline. |
| 0.1.1 | 28/11/2026 | Standardised generic naming in the documentation; removed product-specific references from application examples; introduced generic inventory group, host and variable names. |
| 0.1.2 | 28/11/2026 | Recorded the inventory refactor to `linux_lab`/`lab-ubuntu-srv01`, generic playbooks, public inventory example, local-only scrape configuration, dynamic Prometheus template, parameterised data source UID, dashboard provider and post-restart target validation. |
| 0.2.0 | 29/11/2026 | Translated the dossier into English (UK), updated repository publication status, standardised playbook/role names and variables, and aligned documented paths with the repository. |
| 0.3.0 | 29/11/2026 | Added a version-controlled Infrastructure Overview dashboard template, Ansible provisioning and JSON validation; live Grafana validation remains pending. |
| 0.3.1 | 29/11/2026 | Refined dashboard layout, stat labels, Prometheus health query and filesystem selection to reduce visual clutter and false 100% readings. |
| 0.3.2 | 29/11/2026 | Added section hierarchy, a current disk-usage bar gauge, clearer legends and bounded CPU/memory/disk percentage queries. |
| 0.3.3 | 29/11/2026 | Removed redundant dashboard status and Markdown heading panels, compacted the panel grid for a single-screen desktop view, and updated deployment/validation status. |
| 0.3.4 | 29/11/2026 | Increased summary, CPU, memory and storage panel heights to restore visual balance while retaining the seven-panel layout. |
| 0.4.0 | 29/11/2026 | Added Loki-backed Grafana alert state history, four provisioned infrastructure alert rules, and a dashboard event-history panel; deployment and functional testing pending. |
| 0.4.1 | 29/11/2026 | Deployed and validated the four alert rules and Loki state history with a controlled exporter outage/recovery test; restored the previous dashboard layout after reviewing the table experiment. |
| 0.5.0 | 29/11/2026 | Defined the local IT-Notifier architecture and created the initial WPF/.NET 10 MVP scaffold on a feature branch. |
| 0.6.0 | 29/11/2026 | Rebranded the repository/project as IT-Notifier; recorded Windows 11 restore/build, WPF startup, Prometheus/Grafana connectivity and initial Healthy state. Alert lifecycle and native notification tests remain pending. |
| 0.7.0 | 29/11/2026 | Standardised the product name as IT-Notifier, updated the WPF visible branding and replaced the legacy Infrastructure Monitor wording in current project documentation. |
| 0.8.0 | 29/11/2026 | Recorded the completed GitHub repository rename to IT-Notifier and synchronised repository/clone references with the canonical URL. |\n| 0.9.0 | 29/11/2026 | Redesigned the WPF status dashboard, added Windows-aware System/Light/Dark themes and a custom status tray emblem, introduced isolated SQLite unit tests, updated Windows CI to run tests and added a manual acceptance plan. |
| 1.0.0 | 30/11/2026 | Consolidated the maintained Windows application structure, archived the separate webhook prototype, retained a single Windows CI workflow and aligned repository documentation with the supported architecture and observed validation. |
| 1.1.0 | 04/12/2026 | Approved a PWA-only product direction with a TypeScript/Node.js backend on Linux, PostgreSQL, GitHub Pages and Cloudflare Tunnel. Superseded the .NET/Tauri proposals and defined the WPF archive policy. |
| 1.2.0 | 21/12/2026 | Replaced temporary public routing with a persistent private Cloudflare Tunnel and a fixed Worker origin for liveness. |
