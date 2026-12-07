# Laboratory Network Architecture

**Status:** Design baseline. The current topology is documented at a logical level. The proposed segmentation and any network changes are not implemented or approved for execution.

**Last reviewed:** 6 December 2026

## 1. Purpose

This document defines the network design principles for the IT-Notifier development and infrastructure laboratory.

The target is a predictable, secure and reproducible environment. A future rebuild must not depend on undocumented host addresses, manually remembered port forwards or implicit network behaviour.

The laboratory includes:

- Windows 11 Enterprise as the physical host.
- Ubuntu 24.04 on WSL 2 as the automation control node and current monitoring host.
- Ubuntu Server 24.04 on Hyper-V as a full Linux virtual machine.
- Linux containers managed by Docker Desktop.
- An iPhone and desktop browsers used to validate the PWA.
- External access through Cloudflare Quick Tunnel, once the protected API is ready.

This is a logical architecture. It does not imply that all systems share one subnet or that all routes currently exist.

## 2. Current topology

### 2.1. Existing network domains

| Domain | Current role | Notes |
|---|---|---|
| Windows host network | Physical host connectivity, PowerShell and OpenSSH | Windows is the Hyper-V host and provides the administrative entry point. |
| WSL 2 virtual network | WSL distribution connectivity | WSL 2 currently uses its own virtual NAT network. Its addresses can change after restart. |
| Hyper-V internal switch | Private VM connectivity | The existing Ubuntu VM uses a dedicated Hyper-V internal virtual switch. |
| Docker Desktop networking | Container connectivity | Docker Desktop manages its Linux runtime and container networks. Its internal Linux VM is not a general-purpose SSH target. |
| Internet edge | Outbound access and future API access | Cloudflare Quick Tunnel is selected for the initial API route. It is not configured yet. |

The current WSL 2 and Hyper-V guest networks are separate. Direct routing from WSL 2 to the Hyper-V guest has not been established. Existing SSH access to the VM uses a Windows-hosted forwarding path. Keep this distinction explicit in inventories and runbooks.

### 2.2. Verified management paths

The following paths have been tested:

- WSL 2 to Windows OpenSSH Server.
- WSL 2 to the Hyper-V Ubuntu VM through the existing Windows forwarding path.
- Windows to the Hyper-V Ubuntu VM.
- Terraform running in WSL 2 to the Hyper-V provider over the Windows SSH endpoint.

The Terraform Hyper-V provider completed a live read-only plan on 6 December 2026. The plan read host metadata and the existing VM state and IP information. It did not create, modify, import or delete resources.

### 2.3. Information that must remain private

Do not commit the following information:

- Actual private IP addresses and subnets.
- Real hostnames if they expose personal or home-lab details.
- Port-proxy rules and complete port mappings.
- Firewall rules and interface identifiers.
- SSH private keys, passwords, tokens or connection strings.
- Full Ansible inventories containing real endpoints.

Use sanitised examples and local ignored files. Keep secrets in an appropriate secret store or protected local configuration.

## 3. Design principles

1. Use one clearly documented management entry point.
2. Keep management, application services and disposable tests logically separate.
3. Permit only the traffic required by a documented use case.
4. Prefer outbound-initiated SSH sessions from the WSL 2 control node.
5. Keep SSH host-key verification enabled.
6. Bind published test ports to loopback unless remote access is explicitly required.
7. Do not expose SSH, databases, monitoring interfaces, exporters or Docker Engine APIs to the public Internet.
8. Do not enable global Windows IP forwarding or disable firewalls as a shortcut.
9. Avoid overlapping address ranges between WSL 2, Hyper-V, Docker networks, VPNs and the physical LAN.
10. Treat dynamic WSL and Docker addresses as implementation details. Prefer stable hostnames, inventory variables and published host ports.
11. Make every route, NAT rule and firewall exception traceable to a requirement.
12. Validate reachability from the actual source environment. A successful connection from Windows does not prove that WSL 2 or a container can connect.

## 4. Proposed logical segmentation

The following segments are design candidates. Their address ranges, switch types, NAT behaviour and routing rules must be confirmed after a full network inventory.

| Logical segment | Intended use | Default policy |
|---|---|---|
| `LAB-MGMT` | Administrative access, SSH, Ansible and infrastructure management | Accessible only from approved management endpoints. |
| `LAB-SERVICES` | Databases, monitoring, exporters and the IT-Notifier backend | Permit only explicitly required service-to-service flows. |
| `LAB-TEST` | Disposable VMs and temporary integration environments | Isolated by default. Allow only required test dependencies and controlled outbound access. |
| Docker user-defined networks | Container-to-container communication | Use dedicated networks per application stack. Do not assume these are routed into Hyper-V subnets. |

The names are logical labels. They do not prove that separate physical or virtual subnets already exist.

### 4.1. Candidate implementation

Evaluate these options before creating or changing switches:

- **Hyper-V Internal switch with Windows NAT:** predictable private subnet and host-mediated outbound access. It requires careful NAT, route and firewall planning.
- **Hyper-V External switch:** guest machines connect to the physical LAN. This may simplify LAN access but increases exposure and can affect host connectivity, especially on Wi-Fi.
- **Hyper-V Default Switch:** convenient for temporary use, but its dynamic addressing and managed NAT are less suitable for a reproducible fixed lab.
- **WSL 2 networking:** retain the existing mode unless a specific requirement justifies a change. Mirrored networking must be tested separately; do not assume it bridges a custom Hyper-V internal switch.
- **Docker Desktop bridge networks:** use user-defined networks for container-to-container DNS and isolation. Publish only required ports to the host.

Do not create multiple NAT networks or modify existing switch configuration until current NAT objects, routes, interfaces, port proxies and firewall rules have been inventoried. Check for subnet overlap first.

## 5. Internet access policy

The preferred default is:

- Windows and WSL 2 retain their current outbound Internet access.
- Hyper-V guests may receive controlled outbound Internet access for package installation and updates.
- Docker containers may receive outbound access when required to pull images, install packages or reach approved test dependencies.
- Inbound access from the Internet is denied by default.
- No database, monitoring, exporter, Docker Engine or SSH endpoint is published through Cloudflare.
- Only the authenticated IT-Notifier API may be exposed through the approved Quick Tunnel workflow.

Outbound access and inbound access are separate decisions. A guest needing Ubuntu updates does not need an inbound public port.

The final egress design must account for the Windows NAT configuration, WSL 2 networking and Docker Desktop networking. Do not assume that one NAT rule automatically provides connectivity to all environments.

## 6. SSH and administration paths

### 6.1. Windows

Windows OpenSSH Server is an administrative endpoint for the WSL 2 control node and for the tested Terraform Hyper-V provider connection.

- Keep public-key authentication.
- Keep password authentication disabled where operationally possible.
- Restrict allowed users and source interfaces.
- Keep the host key pinned in the relevant known-hosts file.
- Do not reuse one private key across unrelated users or systems without a documented reason.

### 6.2. Hyper-V Ubuntu VM

The Hyper-V VM is a full Linux guest with its own kernel, systemd, network interface and SSH service.

- Terraform owns the supported VM infrastructure lifecycle only after resource adoption and state protection are designed.
- Ansible owns guest operating-system configuration.
- SSH access uses a dedicated Linux account and public-key authentication.
- Hyper-V integration services provide guest IP reporting to the host.

### 6.3. Docker Desktop Linux test container

Do not attempt to SSH into Docker Desktop's internal managed Linux VM. That VM is an implementation detail of Docker Desktop.

The planned SSH target is a dedicated Ubuntu container created for automation practice:

1. Terraform, using a pinned and validated Docker provider, manages the container lifecycle.
2. Ansible connects to the container through a published host port.
3. OpenSSH is installed and configured inside the container.
4. Authentication uses a dedicated public key. Password authentication and direct root login are disabled.
5. The SSH host port is bound to loopback by default. A dedicated port is reserved after checking for conflicts.
6. The container uses a non-root administrative account with narrowly scoped privilege escalation.
7. Persistent data is stored in explicit volumes. The container writable layer is disposable.
8. The container image tag or digest is pinned and documented.
9. Container SSH host keys are handled deliberately. If the container is recreated, the known-hosts entry must be refreshed through a verified process rather than disabling host-key checking.

The published port must be reachable from WSL 2 before adding it to the Ansible inventory. Docker Desktop port forwarding and WSL integration must be tested on the actual machine.

This container is a disposable Ansible target. It is not a replacement for a full Linux VM or a production server.

### 6.4. SSH path acceptance tests

For every target, validate:

- DNS or host resolution from the control node.
- TCP reachability to the intended host port.
- SSH host-key verification.
- Public-key authentication.
- Correct remote username and privilege escalation.
- Ansible ping and a harmless fact-gathering playbook.
- Failure when an unauthorised key or user is used.
- No unintended listener on LAN or public interfaces.

## 7. Required traffic matrix

The final matrix must be based on deployed services. The table below is a planning baseline, not a firewall configuration.

| Source | Destination | Purpose | Policy |
|---|---|---|---|
| WSL 2 control node | Windows SSH endpoint | Ansible and Terraform administration | Allow from the WSL management path only. |
| WSL 2 control node | Hyper-V Ubuntu SSH endpoint | Ansible administration | Allow through the verified host forwarding path. |
| WSL 2 control node | Docker published SSH endpoint | Ansible administration of the test container | Allow on loopback/host path only. |
| Prometheus | Approved exporters | Metrics scraping | Allow only configured exporter ports and targets. |
| Backend Worker | Prometheus API | Monitoring data collection | Allow from the backend host/container only. |
| Backend API and Worker | PostgreSQL | Application persistence | Allow only from application components. |
| PWA client | Cloudflare HTTPS endpoint | API requests and WebSocket updates | Allow after authentication and API protection are implemented. |
| LAB-TEST | LAB-MGMT | Administrative access | Deny by default. Add temporary, scoped exceptions only when a test requires them. |
| Internet | Lab SSH, database and monitoring ports | Unsolicited inbound access | Deny. |

Before implementation, replace logical endpoint names with local inventory variables and record the exact source, destination, protocol, port, reason and rollback procedure in a private operational record.

## 8. Docker networking rules

- Use user-defined bridge networks instead of relying on the default bridge for application stacks.
- Use service names for communication between containers on the same user-defined network.
- Publish only ports that must be reached from outside the container network.
- Bind administrative test ports to loopback by default.
- Do not expose the Docker Engine API over an unauthenticated TCP socket.
- Do not put databases and unrelated test containers on one shared network without a requirement.
- Use named volumes for data that must survive container recreation.
- For MongoDB on Docker Desktop, use a Docker-managed named volume for `/data/db`. Do not bind-mount MongoDB database files from the Windows filesystem.
- Keep secrets out of Dockerfiles, image layers and committed Compose files.
- Distinguish a container's internal port from its published host port.

Docker Desktop, WSL 2 and Hyper-V networking are separate layers. Validate every required path instead of assuming that shared use of the Windows host makes the networks directly routable.


### 8.1. MongoDB test service

MongoDB will run as a dedicated database container. It will not be installed inside the Ubuntu SSH/Ansible target.

- Use an official MongoDB image with an explicit, tested version tag. Do not use `latest`.
- Place MongoDB on a dedicated user-defined Docker network. Attach only client containers that require database access.
- Do not publish the MongoDB port to the Windows host by default.
- If host-side administration is required, use a temporary loopback-only port binding and remove it after the task.
- Require authentication. Supply initial credentials through local secrets or protected environment files that are excluded from Git.
- Persist the database directory with a named Docker volume.
- Define resource limits appropriate to the 16 GB host and monitor actual memory use.
- Keep MongoDB data volumes separate from the disposable Ubuntu SSH container lifecycle.
- Back up test data before destructive experiments. Container recreation must not silently delete the volume.
- Do not expose MongoDB through Cloudflare Quick Tunnel or the public Internet.

The Ubuntu SSH container is an administration target. MongoDB is a separate service. Ansible may configure client tools or validate connectivity, but the MongoDB server lifecycle remains owned by the Docker service definition/Terraform boundary selected for the lab.

### 8.2. MongoDB acceptance tests

- [ ] MongoDB starts with the pinned image version.
- [ ] The database process reports healthy status.
- [ ] Authentication is required for application connections.
- [ ] An authorised client container resolves the MongoDB service name and connects.
- [ ] An unauthorised connection is rejected.
- [ ] MongoDB is not listening on a LAN or public host interface.
- [ ] A test database and collection can be created and queried.
- [ ] Data survives container recreation because the named volume remains attached.
- [ ] Backup and restore of a test database are verified.
- [ ] Resource usage is acceptable on the host.

## 9. Network discovery before implementation

Run and record read-only discovery before changing any network configuration.

### Windows PowerShell

Collect:

- Windows version and build.
- Network adapters and interface addresses.
- IPv4 and IPv6 route tables.
- Hyper-V virtual switches and VM network adapters.
- Existing Windows NAT objects.
- Existing port-proxy rules.
- Relevant firewall rules and listening ports.
- OpenSSH service state and listener bindings.
- Docker Desktop version and networking mode, where available.

### WSL 2

Collect:

- Distribution and kernel versions.
- Interface addresses and routes.
- DNS configuration.
- Reachability to Windows SSH.
- Reachability to the Hyper-V VM through the current path.
- Docker CLI context and daemon connectivity.
- Reachability to the published Docker SSH test port after it exists.

### Hyper-V Ubuntu

Collect:

- OS and kernel versions.
- Network interfaces, routes and DNS.
- SSH service state and listening addresses.
- Hyper-V integration services.
- Required exporter and database listeners.
- Default route and outbound package repository reachability.

### Docker Desktop

Collect:

- Docker Desktop version and selected container backend.
- Docker Engine version and active context.
- Existing Docker networks, subnets and gateways.
- Existing published ports and volumes.
- WSL integration status for the intended distribution.
- Container reachability from WSL 2 and Windows.

Do not include credentials, private keys, complete private inventories or sensitive network mappings in public command output.

## 10. Change control and rollback

Network changes can interrupt SSH, monitoring, database access and host connectivity.

Before any change:

1. Save the current read-only discovery output locally.
2. Identify the exact interface, switch, NAT object, route or firewall rule to change.
3. Check subnet overlap and port conflicts.
4. Define the expected path before and after the change.
5. Keep an alternative administrative session available.
6. Apply one logical change at a time.
7. Validate from the actual source and destination.
8. Record the rollback command and the evidence required to use it.

Do not enable global IP forwarding, replace an existing virtual switch, remove port proxies, reset firewall policy or change Docker Desktop networking as an exploratory shortcut.

## 11. Completion criteria

The network design is ready for implementation only when:

- The current topology and all required paths are inventoried.
- Subnet ranges do not overlap.
- Management, services and test boundaries are defined.
- The Internet egress and inbound policies are documented.
- Every required SSH path is tested from WSL 2.
- Docker published-port behaviour is confirmed.
- Firewall rules are least-privilege and have rollback steps.
- The private inventory and sanitised repository examples are consistent.
- A clean rebuild can reproduce the required network paths without undocumented manual steps.

## 12. Related documentation

- [Laboratory environment and rebuild roadmap](ENVIRONMENT-REBUILD-ROADMAP.md)
- [Infrastructure overview](../INFRASTRUCTURE.md)
- [Ansible-first workflow](../ansible-first.md)
- [Operations](../OPERATIONS.md)
- [Terraform proposal](https://github.com/DegsTerin/IT-Notifier/pull/71)
- [Docker documentation](https://docs.docker.com/)
- [Docker Desktop networking](https://docs.docker.com/desktop/features/networking/)
- [Hyper-V virtual switches](https://learn.microsoft.com/windows-server/virtualization/hyper-v/virtual-switch)
- [WSL networking](https://learn.microsoft.com/windows/wsl/networking)
