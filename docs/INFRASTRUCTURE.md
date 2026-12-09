# IT-Notifier infrastructure and network topology

**Reference date:** 6 December 2026  
**Scope:** Physical host, WSL 2, Hyper-V, Linux guests, remote management and network boundaries.  
**Security:** Real host addresses, account names, SSH keys and private firewall rules are intentionally excluded.

## 1. Infrastructure overview

The project uses one physical Windows notebook with two Linux environments:

1. Ubuntu on WSL 2 runs the Ansible control node and the current monitoring stack.
2. Ubuntu Server runs as a Hyper-V virtual machine and is managed remotely from WSL 2.

The Windows host is also a monitored environment. It runs Windows services and the SQL Server test workload.

## 2. Environments and responsibilities

| Environment | Operating system | Main responsibilities | State |
|---|---|---|---|
| Physical notebook | Windows 11 Enterprise on Dell G3 3500 | Hyper-V host, Windows administration, OpenSSH Server, Windows Exporter, SQL Server monitoring target and Docker host for the MongoDB lab container | In use |
| WSL 2 distribution | Ubuntu 24.04 | Ansible control node, PostgreSQL 18.7 application database, Prometheus, Grafana, Loki, Node Exporter and monitoring exporters | In use |
| Hyper-V guest | Ubuntu Server 24.04 | Remote Linux host, MySQL 8.4 monitoring target, Node Exporter, MySQL Exporter and PostgreSQL source retained but stopped | In use |
| Mobile validation device | iPhone 12 | PWA Home Screen installation and mobile UI validation | Manually tested |

The PWA is hosted separately by GitHub Pages. The planned API and Worker will run on an always-on Linux host. The exact final Linux placement must be confirmed before deployment.

## 3. Logical topology

```mermaid
flowchart TB
  subgraph PHYSICAL[Physical Windows 11 notebook]
    WIN[Windows 11 Enterprise]
    HYPERV[Hyper-V]
    WSL[WSL 2 Ubuntu]
    WINEXP[Windows Exporter]
    SQL[Microsoft SQL Server<br/>Monitoring only]
    DOCKER[Docker]
    MONGO[MongoDB container<br/>Monitoring only]
    WIN --- HYPERV
    WIN --- WSL
    WIN --- WINEXP
    WIN --- SQL
    WIN --- DOCKER
    DOCKER --- MONGO
    HYPERV --> VM
  end

  subgraph GUEST[Hyper-V virtual machine]
    VM[Ubuntu Server]
    NODEVM[Node Exporter]
    MYSQL[MySQL 8.4<br/>Monitoring only]
    MYEXP[MySQL Exporter]
    VM --- NODEVM
    VM --- MYSQL
    VM --- MYEXP
  end

  subgraph WSLENV[WSL 2 services]
    ANSIBLE[Ansible control node]
    PROM[Prometheus]
    GRAF[Grafana]
    LOKI[Loki]
    NODEWSL[Node Exporter]
    PG[PostgreSQL 18<br/>Only application database]
    PGEXP[PostgreSQL Exporter]
    ANSIBLE --- PROM
    PROM --- GRAF
    GRAF --- LOKI
    PROM --- NODEWSL
    PROM --- PGEXP
    PG --- PGEXP
  end

  ANSIBLE -->|SSH| VM
  ANSIBLE -->|SSH / PowerShell| WIN
  PROM -->|Scrape configured metrics| VM
  PROM -->|Scrape configured metrics| WIN
  PROM -.->|MongoDB exporter path to validate| MONGO
```

PostgreSQL on WSL 2 is the only IT-Notifier application database. MySQL, MongoDB and SQL Server are monitoring-only targets. Prometheus collects metrics through exporters/collectors; the future backend Worker reads Prometheus and Grafana APIs and does not connect directly to the monitoring-only databases.

The dotted MongoDB path is not evidence of a working exporter. Validate the MongoDB exporter and Prometheus target before marking that integration operational.

This is a logical view. It does not specify every interface, route or firewall rule. The actual network addressing belongs in the private Ansible inventory.

## 4. WSL 2 and Hyper-V networking

The lab has multiple virtual network boundaries:
- Windows host networking.
- WSL 2 virtual networking.
- Hyper-V virtual switch networking.
- Guest operating-system interfaces.
- NAT/routing and host port-forwarding paths where configured.

These networks do not automatically provide unrestricted reachability in every direction. A route that allows WSL 2 to initiate an SSH connection to a guest does not prove that the guest can initiate a new connection back to WSL 2.

### Network configuration principles

- Record the source, destination, protocol, port and purpose for each required flow.
- Prefer private virtual networking for management and monitoring.
- Keep host and guest firewall rules scoped to required source networks.
- Avoid broad any-to-any rules.
- Do not expose database or monitoring interfaces to public networks.
- Review port forwarding and Windows portproxy entries before changing them.
- Confirm the listener address on the service itself. A firewall rule alone does not make a service reachable.
- Validate routing and name resolution from the actual source environment.

### Private network data

The following information must remain local and untracked:
- private IP addresses and subnet assignments;
- Windows portproxy rules;
- firewall rule names and scopes;
- private hostnames where they reveal the lab;
- SSH usernames and key paths;
- private key material and credentials.

Use `inventory/hosts.ini.example` and `inventory/hosts-full.example.ini` as sanitised templates. Keep the real `inventory/hosts.ini` local.

## 5. Remote management model

### 5.1. Ansible control node

The current control node is Ubuntu on WSL 2. Ansible runs from the repository working tree.

The control node initiates management sessions. Targets do not need to initiate a separate management connection back to the controller for ordinary Ansible SSH operation.

### 5.2. Linux target

Linux hosts use OpenSSH and SSH public-key authentication.

The inventory defines:
- target address;
- connection type;
- SSH port;
- automation user;
- private key path on the control node;
- privilege escalation where required.

Use the actual values only in the private inventory.

### 5.3. Windows target

Windows uses Microsoft OpenSSH Server. Ansible connects over SSH and invokes PowerShell as the remote shell.

Requirements:
- OpenSSH Server service enabled.
- SSH public-key authentication.
- Correct authorised-keys file and Windows ACLs.
- PowerShell configured as the Ansible shell.
- Firewall access restricted to the management source.
- Host-key checking enabled.

Use `ansible.windows.win_ping` to validate Windows connectivity. The generic Ansible ping module is intended for POSIX targets.

### 5.4. SSH security

- Keep host-key verification enabled.
- Do not use `host_key_checking = False`.
- Keep private keys on the control node.
- Protect private key file permissions.
- Do not commit private keys or copy them into the repository.
- Prefer public-key authentication.
- Do not reset a user's password to repair SSH access.
- Use WinRM only as a documented exception.

The project configuration in `ansible.cfg` enables host-key checking.

## 6. Terraform connectivity boundary

Terraform is proposed for Hyper-V host-level infrastructure management. PR [#69](https://github.com/DegsTerin/IT-Notifier/pull/69) uses the `windsorcli/hyperv` provider with an SSH backend.

This provider has its own Windows OpenSSH shell and permission requirements. A successful Ansible SSH connection does not prove that the provider can run its PowerShell commands or access Hyper-V metadata.

Before Terraform can be adopted:
1. Install the Terraform CLI from the official distribution source.
2. Verify the exact provider version and lock file.
3. Validate Windows OpenSSH default-shell requirements.
4. Verify the required Hyper-V permissions using the provider's documented least-privilege model.
5. Test read-only data sources.
6. Inspect the complete plan.
7. Confirm that no existing VM, disk, switch or other resource will be created, changed or destroyed unexpectedly.

The PR's initial configuration is read-only and has no Terraform managed resources. It has not been live-validated on the Windows host.

## 7. Monitoring endpoints and ports

The following are standard service ports used in the current lab design. Actual bind addresses and firewall scopes must be checked on the host before relying on them.

| Service | Default port | Purpose | Exposure rule |
|---|---:|---|---|
| PostgreSQL | TCP 5432 | Database service | Private/local only |
| MySQL | TCP 3306 | Database service | Private/local only |
| Prometheus | TCP 9090 | Metrics and alert API | Private/local only |
| Grafana | TCP 3000 | Dashboards and alert API | Private/local only |
| Loki | TCP 3100 | Log API | Private/local only |
| Node Exporter | TCP 9100 | Linux metrics | Monitoring network only |
| Windows Exporter | TCP 9182 | Windows metrics | Monitoring network only |
| PostgreSQL Exporter | TCP 9187 | PostgreSQL metrics | Monitoring network only |
| MySQL Exporter | TCP 9104 | MySQL metrics | Monitoring network only |
| Future IT-Notifier API | Dedicated port to be selected | PWA API | Loopback/private listener behind Cloudflare Tunnel; avoid port conflicts with existing services |

Grafana currently uses TCP 3000 in the WSL 2 monitoring environment. The future API must use a separately selected port or an explicitly isolated network namespace/container binding. Do not assign the same host IP/port pair to both services.

Do not expose the database, monitoring, exporter, Docker or SSH ports through Cloudflare Tunnel.

## 8. Firewall, routing and port forwarding

Firewall and routing changes can interrupt management access or expose internal services. Use this sequence for any network change:

1. Identify the source and destination hosts.
2. Identify the required protocol and destination port.
3. Check the route and listener address.
4. Inspect the existing firewall and port-forwarding configuration.
5. Propose the narrowest required rule.
6. Check for an existing equivalent rule.
7. Apply only after explicit approval.
8. Test from the real source host.
9. Confirm unrelated routes and services remain unchanged.
10. Document rollback.

Do not use broad firewall disabling as a connectivity troubleshooting method.

## 9. Cloudflare Quick Tunnel boundary

The initial public API route is a Cloudflare Quick Tunnel from the Linux host to Cloudflare.

Target flow:

```text
Browser / installed PWA
    |
    | HTTPS
    v
Cloudflare edge
    |
    v
Quick Tunnel
    |
    | outbound connector from Linux
    v
cloudflared
    |
    | local HTTP
    v
IT-Notifier API (loopback listener)
```

Rules:
- Route only the IT-Notifier API.
- Do not route PostgreSQL, Prometheus, Grafana, Loki, exporters, SSH or Docker.
- The API must enforce authentication and authorisation.
- Restrict CORS to the exact PWA origin.
- Treat the generated hostname as public.
- Do not commit tunnel tokens or credentials.
- Expect the Quick Tunnel hostname to change when recreated.
- Quick Tunnel is for development and testing, not a production availability guarantee.

A named Tunnel is a future option only if a domain becomes available. It is not required for the initial workflow.

## 10. Database placement and final responsibilities

| Engine | Final environment | IT-Notifier role | Application data |
|---|---|---|---|
| PostgreSQL 18.7 | Ubuntu 24.04 on WSL 2 | Sole application database and monitored service | Yes |
| MySQL 8.4.13 | Ubuntu Server 24.04 on Hyper-V | Monitoring-only target | No |
| MongoDB | Docker container in the Windows 11 lab | Monitoring-only target | No |
| Microsoft SQL Server | Windows 11 host | Monitoring-only target | No |

PostgreSQL on WSL 2 is the only database that the future API and Worker may use for IT-Notifier application persistence. The PWA accesses it only through the backend API.

MySQL, MongoDB and SQL Server are independent monitoring targets. The backend must not connect directly to them. Prometheus collects metrics through exporters/collectors, and the future Worker consumes Prometheus and Grafana APIs.

The PostgreSQL/MySQL relocation completed on 9 December 2026:
- PostgreSQL 18.7 was restored and validated on WSL 2.
- MySQL 8.4.13 was restored and validated on Hyper-V.
- The old WSL 2 MySQL service is stopped and disabled.
- The old Hyper-V PostgreSQL cluster is stopped and configured for manual start.
- Original packages and data directories remain in place for rollback. They were not uninstalled or deleted.

The audited source and destination application databases contained no application tables, views, routines or triggers to transfer. PostgreSQL also had no application sequences. The relocation validated database setup, roles/grants, encoding/locale and connectivity. It did not migrate existing IT-Notifier business records.

The application schema, backend integration and application cutover remain pending. MongoDB exporter and Windows Exporter MSSQL collector configuration must be validated before claiming those monitoring integrations are operational.

See [Database topology and responsibilities](DATABASE-TOPOLOGY.md) and [Database migration runbook](lab/database-migration-runbook.md).

## 11. Change safety and recovery

- Prefer read-only discovery before a change.
- Save the current configuration before editing it.
- Do not change SSH, firewall or routing and database settings in the same unreviewed operation.
- Preserve management connectivity during network changes.
- Use Ansible for repeatable guest configuration.
- Use Terraform only for resources within its approved scope.
- Do not run Terraform apply/destroy without explicit approval.
- Keep source databases and backups until cutover acceptance.
- Record validation evidence and rollback steps.

## 12. Related documentation

- [Technology stack](TECHNOLOGY-STACK.md)
- [Ansible-first workflow](ansible-first.md)
- [Operations](OPERATIONS.md)
- [Architecture](ARCHITECTURE.md)
- [Cloudflare Tunnel](CLOUDFLARE-TUNNEL.md)
- [Database migration runbook](lab/database-migration-runbook.md)
