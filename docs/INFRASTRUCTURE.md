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
| Physical notebook | Windows 11 Enterprise on Dell G3 3500 | Hyper-V host, Windows administration, OpenSSH Server, Windows Exporter and SQL Server monitoring target | In use |
| WSL 2 distribution | Ubuntu 24.04 | Ansible control node, Prometheus, Grafana, Loki, Node Exporter, MySQL/MySQL Exporter and the installed PostgreSQL 18.7 destination service | In use; PostgreSQL destination preparation pending |
| Hyper-V guest | Ubuntu Server 24.04 | Remote Linux host, Node Exporter, PostgreSQL 18.7 source and PostgreSQL Exporter | In use |
| Mobile validation device | iPhone 12 | PWA Home Screen installation and mobile UI validation | Manually tested |

The PWA is hosted separately by GitHub Pages. The planned API and Worker will run on an always-on Linux host. The exact final Linux placement must be confirmed before deployment.

## 3. Logical topology

```mermaid
flowchart TB
  subgraph PHYSICAL[Physical Windows notebook]
    WIN[Windows 11 Enterprise]
    HYPERV[Hyper-V]
    WSL[WSL 2 Ubuntu]
    WINEXP[Windows Exporter]
    SQL[Microsoft SQL Server]
    WIN --- HYPERV
    WIN --- WSL
    WIN --- WINEXP
    WIN --- SQL
    HYPERV --> VM
  end

  subgraph GUEST[Hyper-V virtual machine]
    VM[Ubuntu Server]
    NODEVM[Node Exporter]
    PG[PostgreSQL]
    PGEXP[PostgreSQL Exporter]
    VM --- NODEVM
    VM --- PG
    VM --- PGEXP
  end

  subgraph WSLENV[WSL 2 services]
    ANSIBLE[Ansible control node]
    PROM[Prometheus]
    GRAF[Grafana]
    LOKI[Loki]
    NODEWSL[Node Exporter]
    MYSQL[MySQL]
    MYEXP[MySQL Exporter]
    ANSIBLE --- PROM
    PROM --- GRAF
    GRAF --- LOKI
    PROM --- NODEWSL
    PROM --- MYEXP
    MYSQL --- MYEXP
  end

  ANSIBLE -->|SSH| VM
  ANSIBLE -->|SSH / PowerShell| WIN
  PROM -->|Scrape metrics| VM
  PROM -->|Scrape metrics| WIN
```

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

## 6. Terraform across the lab environments

Terraform is the intended cross-platform Infrastructure as Code control plane. It is not a Hyper-V-only tool. Hyper-V is the first provider pilot because it manages the virtualisation layer that hosts the current Ubuntu Server VM.

| Environment | Terraform target | Current status and boundary |
|---|---|---|
| Windows 11 Enterprise / Hyper-V | Hyper-V host metadata, VM lifecycle, virtual disks and virtual switches. | Read-only provider pilot. Windows configuration, OpenSSH, firewall and services remain outside this provider's scope. |
| WSL 2 Ubuntu | Only external resources exposed by a suitable, validated provider. | No direct Terraform ownership of the WSL distribution or its internal services is adopted. Use Windows/WSL administration and Ansible. |
| Ubuntu Server guest | VM and virtual hardware through the Hyper-V provider. | Guest OS, packages, users, services and databases are configured with Ansible/native tools. |
| Docker Desktop Linux container | Evaluate a pinned Docker provider for the lifecycle of a dedicated, disposable Ubuntu SSH container. | Terraform provisions the container; Ansible configures the Linux user, OpenSSH, packages and firewall. Do not target Docker Desktop's internal managed VM. Docker Compose remains the application deployment interface. This is planned, not configured. |
| Cloudflare | Supported account resources, named tunnels, DNS and access policies. | Future provider integration. The temporary Quick Tunnel is not a named tunnel resource and does not need a domain. |
| GitHub | Optional repository settings, environments and supported Actions configuration. | Future provider integration, subject to a defined need. |
| Docker | Container infrastructure only if a clear ownership need is established. | Docker Compose remains the approved application deployment tool. |
| PostgreSQL / MySQL | Optional logical resources if provider behaviour and ownership are validated. | Migration, backup, restore, data movement and schema migrations remain native database/Ansible workflows. SQL Server is monitoring-only. |

### 6.1. Hyper-V provider connection

The initial pilot uses the windsorcli/hyperv provider with an SSH backend. The provider has its own Windows OpenSSH shell and permission requirements. A successful Ansible SSH connection does not prove that the provider can run its PowerShell commands or access Hyper-V metadata.

Before adding managed resources:
1. Install the Terraform CLI from the official distribution source.
2. Verify the exact provider version and lock file.
3. Validate Windows OpenSSH default-shell requirements.
4. Verify the required Hyper-V permissions using the provider's documented least-privilege model.
5. Test read-only data sources.
6. Inspect the complete plan.
7. Confirm that no existing VM, disk, switch or other resource will be created, changed or destroyed unexpectedly.

The current configuration is read-only and has no Terraform managed resources. On 6 December 2026, Terraform 1.17.3 completed a live plan through the pinned `windsorcli/hyperv` 0.6.0 provider and the Windows OpenSSH endpoint. The plan read the Hyper-V host metadata and the existing `lab-ubuntu-srv01` VM state and IP addresses. No apply, destroy, import or infrastructure change was performed. PR #71 remains open and unmerged.

### 6.2. Provider adoption sequence

Add providers in small, independent stages:
1. Record the platform resources and the current system of record.
2. Confirm provider maintenance, platform compatibility, authentication and permission requirements.
3. Pin the provider version and commit .terraform.lock.hcl.
4. Start with read-only data sources where available.
5. Add resource definitions and import existing resources only after inventory and state-backup review.
6. Require a reviewed plan with no unintended replacement or destruction.
7. Keep Ansible and Terraform ownership separate for every resource.

### 6.3. Docker Desktop Linux SSH test target

The planned Docker Desktop Linux target is a dedicated Ubuntu container, not the internal Linux VM managed by Docker Desktop. The container will provide a disposable Linux host for SSH and Ansible practice.

The intended ownership boundary is:
1. Terraform, through a separately validated and pinned Docker provider, manages the container lifecycle.
2. Ansible connects to the published SSH endpoint and configures the Linux user, public-key authentication, OpenSSH service, packages and host settings.
3. Docker networking and port publication provide the controlled path from WSL 2 to the container. Use a dedicated, documented host port and restrict its exposure to the required interfaces.
4. Container data that must survive recreation is stored in explicitly declared volumes. Do not treat the container's writable layer as durable storage.
5. The container is a test target, not a replacement for the Hyper-V Ubuntu VM or a production server.

Do not configure this target until the Docker Desktop networking mode, WSL integration, SSH reachability, provider state and port-conflict checks have been reviewed. Do not expose SSH to the LAN or Internet.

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

## 10. Database placement and planned relocation

Current source and destination preparation:

| Engine | Current source | Planned destination |
|---|---|---|
| PostgreSQL 18.7 | Hyper-V Ubuntu Server | WSL 2 Ubuntu |
| MySQL 8.4.13 | WSL 2 Ubuntu | Hyper-V Ubuntu Server |
| Microsoft SQL Server | Windows 11 host | Remains on Windows as a monitored workload |

The PostgreSQL/MySQL relocation is a separate database-engine migration. SQL Server is not part of it.

The PostgreSQL 18.7 service is installed and active in WSL 2 as the destination, but destination preparation and restore are not complete. The MySQL destination on Hyper-V has not yet been installed. The Hyper-V PostgreSQL source and WSL 2 MySQL source remain in place.

No source database may be retired until:
- backup readability is verified;
- destination restore is complete;
- roles, privileges and schema metadata are compared;
- application/exporter connectivity is tested;
- monitoring targets are updated and validated;
- rollback is available;
- cutover is explicitly approved.

See [Database migration runbook](lab/database-migration-runbook.md).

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
