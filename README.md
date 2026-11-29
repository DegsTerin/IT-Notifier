# Infrastructure Monitor

A modular and extensible platform for IT infrastructure monitoring and configuration automation.

The project uses Prometheus, Grafana and Ansible to collect, organise and visualise system and service metrics. Its architecture is designed to support integrations with servers, computers, databases, applications and network equipment.

> **Project status:** a working lab monitors Ubuntu Server, Ubuntu on WSL2 and Windows 11. The four Grafana-managed alert rules and local Loki state-history backend have been deployed and functionally validated with a real exporter outage and recovery. The dashboard incident-history panel is being changed from a log list to a structured table. Contact points and the Infrastructure Notifier remain under development.

## Objectives

- Bring metrics from different systems and technologies together.
- Monitor availability and resource utilisation.
- Automate installation and configuration with Ansible.
- Build general-purpose and technology-specific dashboards.
- Detect outages and abnormal conditions.
- Develop a Windows application that displays status and notifications in the system tray.
- Allow new devices to be added through configuration, without changing the core automation structure.
- Document how to rebuild the lab from a clean installation.

## Current architecture

```text
Ubuntu Server (Hyper-V) -- Node Exporter -------+
                                                |
Ubuntu 24.04 (WSL2) ----- Node Exporter --------+--> Prometheus --> Grafana
                                                |                    |
Windows 11 ------------- Windows Exporter ------+                    v
                                                        Loki (alert state history)

Prometheus and Grafana run on Ubuntu 24.04 under WSL2.
Ansible manages the installation and configuration of Linux components.
```

The exporters expose metrics. Prometheus periodically scrapes these endpoints, and Grafana uses Prometheus as its data source.

## Planned architecture

```text
Servers, desktops, laptops, VMs, databases,
applications, switches, routers and IP devices
                         |
                         v
        Exporters, agents, SNMP, APIs and probes
                         |
                         v
                    Prometheus
                         |
              +----------+----------+
              |                     |
              v                     v
           Grafana            Alerts and events
              |                     |
              v                     v
        Dashboards          Infrastructure Notifier
                            Planned Windows application
```

The planned architecture does not mean that every integration has already been implemented.

## Technologies

| Technology | Purpose | Status |
|---|---|---|
| Prometheus | Metrics collection and storage | Implemented |
| Grafana OSS | Dashboards and visualisation | Implemented |
| Grafana Loki | Grafana-managed alert state history | Implemented and functionally validated |
| Ansible | Configuration automation | Implemented, evolving |
| Node Exporter | Linux metrics | Implemented |
| Windows Exporter | Windows metrics | Implemented |
| Hyper-V | Lab virtualisation | In use in the lab |
| C# / .NET 10 | Infrastructure Notifier Windows application | MVP scaffold created; build validation pending |

## Currently monitored environments

| Environment | Exporter | Prometheus identification |
|---|---|---|
| Ubuntu Server on a Hyper-V VM | Node Exporter | `Ubuntu Server - Hyper-V` |
| Ubuntu 24.04 on WSL2 | Node Exporter | `Ubuntu 24.04 - WSL2` |
| Windows 11 host | Windows Exporter | `Windows 11 - Laptop` |

All three environments were validated as `UP` in Prometheus after the systems were restarted. Prometheus itself also has a health target.

### Available metrics

Linux environments expose CPU, memory, filesystem and network metrics, subject to the enabled collectors.

Windows exposes CPU, physical memory, logical volumes, operating system information and other metrics provided by its enabled collectors.

## Planned expansion

The architecture can support technology-specific integrations:

| Category | Examples | Possible integration |
|---|---|---|
| Operating systems | Linux and Windows | Node Exporter and Windows Exporter |
| Databases | MySQL, MariaDB, PostgreSQL, SQL Server, Oracle, MongoDB and Redis | Dedicated exporters |
| Applications and services | APIs, Java/.NET applications, Apache, Nginx and IIS | Exporters, application metrics and OpenTelemetry |
| Networking | Switches, routers, firewalls and access points | SNMP Exporter and vendor APIs |
| IP devices | Printers, cameras, NAS and UPS devices | SNMP, HTTP, TCP, ICMP and APIs |

An IP address being reachable does not guarantee access to internal metrics. CPU, memory, temperature and interface data depend on an agent, SNMP, an API or another protocol supported by the device.

## Infrastructure Notifier

Infrastructure Notifier is the working name for a Windows application inspired by the general concept of system-tray applications that report status changes.

### Planned features

- Green icon for healthy environments.
- Amber icon for warning conditions.
- Red icon for critical incidents.
- Unknown status when the central monitoring service is unavailable.
- Context menu showing the status of each monitored device.
- Native Windows notifications.
- Event and recovery history.
- Shortcut to open the Grafana dashboard.
- Optional automatic start-up with Windows.

An initial WPF/.NET 10 project scaffold has been created under `windows/InfrastructureNotifier`. The first implementation includes an embedded ASP.NET Core webhook receiver, Grafana and Alertmanager routes, a shared alert event model, SQLite event persistence, a system-tray icon, and initial balloon/sound feedback. It has not yet been built or run on Windows. Native Windows toast notifications, full source payload validation, secure settings, installer and end-to-end integration remain outstanding. The application is an independent implementation, with no copied code or proprietary resources from third-party products and no product affiliation.

## Repository structure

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
└── roles/
```

The technical dossier, including the detailed playbook and role inventory, architecture decisions and operational procedures, is in [AGENTS.md](AGENTS.md).

## Prerequisites

To reproduce the current lab:

- Windows 11 with hardware virtualisation enabled.
- Hyper-V.
- WSL2 with Ubuntu 24.04.
- An Ubuntu Server 24.04 virtual machine.
- Python 3, Ansible Core and Git.
- Administrative access to the systems that will receive the exporters.
- SSH connectivity from the Ansible control node to Linux hosts.
- PowerShell with administrative privileges to install Windows Exporter.

Read AGENTS.md for recorded versions, architecture decisions and operational procedures. Review software versions and instructions before rebuilding or upgrading the environment.

## Installation and configuration

The .example files are templates. Copy them to the corresponding local filenames and adjust the values for your network. Local files containing real values must not be committed.

### 1. Clone the repository

```bash
git clone git@github.com:DegsTerin/infrastructure-monitor.git
cd infrastructure-monitor
```

### 2. Prepare the inventory

```bash
cp inventory/hosts.ini.example inventory/hosts.ini
```

Edit inventory/hosts.ini and set the hosts, addresses, users, ports and SSH key paths that apply to your environment.

### 3. Configure Prometheus targets

```bash
cp inventory/group_vars/local.yml.example inventory/group_vars/local.yml
```

Edit inventory/group_vars/local.yml with endpoints that the Prometheus server can reach. Each target can have labels such as monitor_host for identification in dashboards and queries.

### 4. Validate the inventory and connectivity

```bash
ansible-inventory --graph
ansible linux_lab -m ping
```

The example inventory uses illustrative values. Adjust the group and hosts to match your environment. If you change a group name, update the hosts: entries in the relevant playbooks as well.

### 5. Install Node Exporter on a Linux host

```bash
ansible-playbook playbooks/monitoring.yml --ask-become-pass
```

The inventory and groups must match the hosts defined in the playbook.

### 6. Install Node Exporter on WSL2

```bash
ansible-playbook playbooks/wsl_monitoring.yml --ask-become-pass
```

Use this step when WSL2 is also to be monitored and Ansible is running inside that WSL2 instance.

### 7. Install Prometheus and Grafana

```bash
ansible-playbook playbooks/local_monitoring.yml --ask-become-pass
```

The monitoring_stack role installs and configures Prometheus, Grafana and a local Loki instance for Grafana-managed alert state history. It provisions Prometheus and Loki data sources, four infrastructure alert rules, the dashboard provider and the version-controlled Infrastructure Overview dashboard. Additional scrape configuration is loaded from inventory/group_vars/local.yml.

### 8. Install Windows Exporter

Install Windows Exporter on Windows using the official installer published at:

https://github.com/prometheus-community/windows_exporter/releases

Configure the firewall to allow connections only from the required source addresses. Do not expose the exporter port indiscriminately.

### 9. Validate services and targets

On the Ubuntu host running Prometheus:

```bash
systemctl is-active prometheus grafana-server prometheus-node-exporter
curl -fsS http://127.0.0.1:9090/-/healthy
```

Check active targets:

```bash
curl -sS http://127.0.0.1:9090/api/v1/targets
```

Grafana is available at http://localhost:3000, subject to the local configuration.

> **Documentation limitation:** the existing lab has been built and validated. The rebuild procedure is an initial guide; it must be followed in full on a clean environment before it can be considered fully reproducible.

## Dashboards and alerting

Grafana has provisioned Prometheus and Loki data sources, a dashboard provider, four Grafana-managed infrastructure alert rules and a version-controlled Infrastructure Overview dashboard. Loki stores Grafana alert state transitions for 30 days. A real exporter outage and recovery were detected and recorded in Loki. The event-history panel is being updated to a table with one row per transition and columns for date/time, alert, ID, UID, previous/current state, severity, type, host, origin, source, job, target, resource and details. Deployment of this table layout is pending.

The following work is still outstanding:

- Deploy and visually validate the new table layout for the dashboard event-history panel.
- Review the initial thresholds against the lab workload, especially Windows memory utilisation.
- Contact points and notification policies for outbound notifications.
- A version-controlled Windows-specific dashboard.
- Documented tests for firing, recovery and notification delivery.

## Security

- Never commit passwords, tokens, private keys, certificates or credentials.
- Keep local inventories and configuration files out of Git.
- Use Ansible Vault for automation secrets.
- Restrict exporter ports by firewall and source address.
- Do not expose Prometheus, Grafana or Loki directly to the Internet. Loki is configured for loopback access only and has no built-in authentication in this local setup.
- Use accounts with the least privileges required.
- Review files and Git history before publishing changes.

The .gitignore file helps exclude local files, but it does not replace a security audit.

## Technical documentation

AGENTS.md is the project's technical dossier and operational reference. It covers architecture, inventory, versions, configuration, playbooks, roles, templates, PromQL queries, operating procedures, the rebuild plan and the roadmap.

Read it before changing the infrastructure or automation.

## Roadmap

| Phase | Deliverable | Status |
|---|---|---|
| 1 | Linux and Windows lab | Complete |
| 2 | Prometheus and Grafana | Complete |
| 3 | Ansible automation | In progress |
| 4 | Infrastructure Overview dashboard | Provisioned; viewport and panel validation in progress |
| 5 | Grafana alert rules and event history | Alert transitions validated; table layout pending deployment |
| 6 | Infrastructure Notifier for Windows | Planned |
| 7 | Database integrations | Planned |
| 8 | SNMP network monitoring | Planned |
| 9 | Application and API integrations | Planned |
| 10 | Full clean rebuild and release preparation | Pending |

## Contributing

Before submitting changes:

1. Read AGENTS.md.
2. Keep universal defaults separate from local configuration.
3. Validate YAML and Ansible playbooks.
4. Validate Prometheus templates with promtool.
5. Document architecture changes.
6. Do not include private information from the lab environment.

## Licence

An open-source licence has not yet been selected. Until a licence is added, do not assume broad permissions to use, modify or redistribute this project.

## Disclaimer

This is an independent project. References to technologies, protocols, manufacturers and products are for compatibility and documentation purposes only and do not imply affiliation or endorsement.

---

**Project:** Infrastructure Monitor  
**Technical dossier:** [AGENTS.md](AGENTS.md)  
**Status:** Active development
