# Laboratory Environment and Rebuild Roadmap

**Status:** Planned execution roadmap. Only items explicitly marked as validated are confirmed as complete.

**Last reviewed:** 6 December 2026

## 1. Objective

Build a reproducible laboratory for the IT-Notifier project. The laboratory must support development, infrastructure automation, database migration and safe disposable testing.

A new environment should be created and validated with a small number of repeatable commands. The process must not depend on undocumented manual configuration.

The roadmap covers:

1. Network discovery and design.
2. Terraform and Ansible ownership boundaries.
3. A Linux SSH target in Docker Desktop.
4. PostgreSQL and MySQL relocation.
5. The IT-Notifier Node.js backend and Worker.
6. Repeatable environment creation, validation and recovery.

This roadmap is a plan, not evidence that the listed future components have been deployed.

## 2. Current environment baseline

| Environment | Current role | Confirmed state |
|---|---|---|
| Windows 11 Enterprise on Dell G3 3500 | Physical host, PowerShell, OpenSSH and Hyper-V | Existing host. |
| Ubuntu 24.04.5 on WSL 2 | Ansible control node and current Prometheus, Grafana, Loki and MySQL environment | Existing. |
| Ubuntu Server 24.04.5 on Hyper-V | Full Linux guest and current PostgreSQL source environment | Existing VM; SSH access validated. |
| Docker Desktop Linux runtime | Container execution platform | Available as a target platform; dedicated SSH container not yet created. |
| GitHub Pages | PWA hosting | Existing published PWA. |
| Cloudflare Quick Tunnel | Initial external API route | Selected, not yet configured. |

The machine has 16 GB of physical memory. Avoid running multiple full VMs and large database/monitoring stacks concurrently. Prefer one disposable test VM or container at a time. Record actual memory use before increasing resource allocations.

## 3. Current infrastructure validation

### 3.1. Terraform and Hyper-V

The Terraform read-only Hyper-V pilot has been validated locally and against the live Windows Hyper-V host.

- Terraform CLI 1.17.3 is installed in WSL 2.
- Provider `windsorcli/hyperv` version 0.6.0 is pinned in the lock file.
- `terraform fmt -check -recursive infra/terraform` passed.
- Provider initialisation with `terraform init -backend=false -input=false` passed in the Hyper-V module.
- `terraform validate` passed.
- A live `terraform plan -input=false` completed over SSH on 6 December 2026.
- The plan read Hyper-V host metadata and the existing Ubuntu VM state and IP information.
- The pilot uses data sources only. It has no managed resources.
- No `terraform apply`, `terraform destroy` or resource import has been performed.

PR [#71](https://github.com/DegsTerin/IT-Notifier/pull/71) contains the Terraform pilot and its supporting documentation. The PR remains subject to review and must not be merged without explicit approval.

### 3.2. SSH and network paths

The following paths have been tested:

- WSL 2 to Windows OpenSSH.
- WSL 2 to the Hyper-V Ubuntu VM through the existing Windows forwarding path.
- Windows to the Hyper-V Ubuntu VM.
- Terraform in WSL 2 to the Hyper-V provider over the Windows SSH endpoint.

Direct routing from WSL 2 to the Hyper-V guest network has not been established. The current forwarding path must not be confused with direct subnet connectivity.

See [Laboratory Network Architecture](NETWORK-ARCHITECTURE.md) for the network baseline and design requirements.

### 3.3. Database migration baseline

The approved direction is:

| Engine | Current source | Planned destination |
|---|---|---|
| PostgreSQL 18 | Hyper-V Ubuntu | WSL 2 Ubuntu |
| MySQL 8.4 | WSL 2 Ubuntu | Hyper-V Ubuntu |
| Microsoft SQL Server | Windows | Monitoring target only; not part of the migration |

The source instances must remain intact until backup, restore, data validation, application checks and rollback readiness are proven. Do not reset database credentials to bypass an audit limitation.

The current database audit and migration procedure are documented in [Database migration runbook](database-migration-runbook.md).

## 4. Tool ownership

Keep one owner for each resource lifecycle.

| Tool | Responsibility | Must not become responsible for |
|---|---|---|
| Terraform | Supported infrastructure lifecycle: virtual machines, virtual switches, container resources and other explicitly adopted provider resources | Guest package configuration, application deployment or database data migration |
| Ansible | Linux and Windows configuration, users, SSH, packages, services, exporters, database server configuration and validation | Creating the same infrastructure objects managed by Terraform |
| Docker Compose | Application stack definition and container service deployment | Hyper-V VM lifecycle or host network configuration |
| Native database tools | Backup, restore, consistency checks, migration and cutover | Infrastructure provisioning |
| GitHub Actions | Static validation, build, tests and controlled delivery | Unreviewed infrastructure mutation |
| PowerShell | Windows host discovery and approved Windows administration | Replacing Terraform/Ansible ownership boundaries |

Do not add a second tool to manage a resource already owned by another tool. Document any ownership transfer before changing it.

## 5. Execution phases

### Phase 0. Protect the baseline

**Status:** In progress.

Tasks:

- [x] Keep the Terraform Hyper-V pilot read-only.
- [x] Validate the live provider connection and discovery plan.
- [x] Confirm SSH access to Windows and the Hyper-V Ubuntu VM.
- [ ] Review and approve PR #71 before merge.
- [ ] Keep source databases unchanged until migration acceptance.
- [ ] Preserve private inventories, keys and credentials outside Git.

Exit criteria:

- The current environment can be accessed through documented SSH paths.
- Terraform state and provider ownership are understood.
- No infrastructure mutation occurs without a reviewed plan and explicit approval.

### Phase 1. Discover and design the network

**Status:** Planned. No network redesign is authorised by this document.

Tasks:

- [ ] Capture read-only Windows network, route, NAT, Hyper-V switch, port-proxy and firewall information.
- [ ] Capture WSL 2 interfaces, routes, DNS and Docker integration state.
- [ ] Capture Hyper-V guest interfaces, routes, DNS and listeners.
- [ ] Capture Docker Desktop context, networks, subnets, gateways, ports and volumes.
- [ ] Check for overlapping subnets.
- [ ] Define management, services and disposable test boundaries.
- [ ] Decide whether Hyper-V guests use an Internal switch with controlled Windows NAT or another documented model.
- [ ] Define outbound Internet access for package installation and updates.
- [ ] Define inbound-deny policy and exact allowed service flows.
- [ ] Record rollback steps before any network change.

Candidate logical segments:

- `LAB-MGMT`: administrative access, SSH, Ansible and infrastructure management.
- `LAB-SERVICES`: databases, monitoring, exporters and backend services.
- `LAB-TEST`: disposable VMs and integration environments.

These are logical design labels. Do not assign subnets or create switches until the discovery and overlap checks are complete.

Exit criteria:

- A reviewed network diagram and traffic matrix exist.
- All required management paths are proven from WSL 2.
- The network can be recreated without undocumented manual steps.

### Phase 2. Provision an Ubuntu SSH container in Docker Desktop

**Status:** Planned. The container does not yet exist.

Purpose:

Provide a disposable Linux target for SSH, Ansible, package configuration and automation testing. Do not use Docker Desktop's internal managed Linux VM as the target.

#### 2.1. Provisioning design

- Evaluate and pin a supported Terraform Docker provider.
- Confirm that Terraform in WSL 2 can reach the Docker Desktop Engine API through the intended Docker context.
- Define a dedicated container resource and explicit image version or digest.
- Use a dedicated user-defined Docker network.
- Publish the SSH port on loopback only by default.
- Check host port conflicts before provisioning.
- Define CPU and memory limits appropriate to the 16 GB host.
- Use explicit volumes only for data that must persist across container recreation.
- Keep provider credentials and Docker access local. Never expose an unauthenticated Docker Engine TCP endpoint.

Terraform owns the container lifecycle. It does not configure the guest operating system.

#### 2.2. Ansible configuration

Ansible will:

1. Connect from WSL 2 through the published host port.
2. Verify the SSH host key.
3. Create or configure a dedicated non-root administrative user.
4. Install and configure OpenSSH Server.
5. Install the approved baseline packages.
6. Configure public-key authentication.
7. Disable password authentication and direct root login.
8. Configure narrowly scoped privilege escalation.
9. Validate service state, listener binding and login policy.

The SSH port must be reachable from WSL 2 before adding the host to the active inventory. Do not disable host-key checking to work around a recreated container.

#### 2.3. Acceptance tests

- [ ] Terraform plan shows only the intended container changes.
- [ ] Container starts and reports healthy process state.
- [ ] SSH port is bound only to the intended host interface.
- [ ] WSL 2 can reach the published port.
- [ ] SSH public-key authentication succeeds.
- [ ] Password authentication fails.
- [ ] Root SSH login fails.
- [ ] Ansible ping succeeds.
- [ ] Ansible fact gathering succeeds.
- [ ] Recreating the container follows the documented host-key and volume procedure.
- [ ] No database, monitoring or Docker Engine port is exposed unintentionally.

Exit criteria:

A new container can be provisioned and configured from documented Terraform and Ansible commands without manual SSH setup.


### Phase 2A. Provision a MongoDB test service

**Status:** Terraform configuration created in [PR #73](https://github.com/DegsTerin/IT-Notifier/pull/73). It has not been initialised, planned, applied or runtime-validated.

Purpose:

Provide an isolated MongoDB service for application development and integration tests. MongoDB must be independent of the disposable Ubuntu SSH/Ansible target.

#### Provisioning design

- Use the official MongoDB container image and pin an explicit version tag. Select the version after checking application compatibility.
- Use a dedicated user-defined Docker network. Do not attach unrelated containers.
- Keep MongoDB's service port internal to the Docker network by default.
- Do not publish port 27017 to the LAN or Internet. If host administration is needed, bind a temporary port to loopback only.
- Require authentication and use a dedicated application user with least-privilege roles.
- Supply bootstrap credentials through protected local secrets or an ignored environment file. Never commit credentials or bake them into an image.
- Persist `/data/db` with a named volume. Keep database data independent of the MongoDB container lifecycle.
- Configure memory and CPU limits after checking Docker Desktop resource availability.
- Add a health check and validate readiness before dependent integration tests.
- Document backup, restore and volume-retention procedures before storing data that matters.

Terraform may own the Docker network, MongoDB container and named volume if the selected provider supports the required lifecycle safely. Docker Compose is an alternative for application-stack services. Do not let Terraform and Compose manage the same MongoDB container or volume.

#### Acceptance tests

- [ ] Run Terraform init, fmt, validate and plan in the Docker Desktop/WSL 2 environment.
- [ ] Review the plan and approve the first apply.
- [ ] The pinned MongoDB image is pulled and the container starts.
- [ ] The health check reports healthy.
- [ ] Authentication is enabled.
- [ ] An authorised client on the dedicated network can connect using the service name.
- [ ] An unauthorised client cannot authenticate.
- [ ] The MongoDB port is not published externally.
- [ ] A test database and collection can be written and read.
- [ ] Data survives container recreation when the named volume is retained.
- [ ] A test backup can be restored.
- [ ] Memory use is acceptable alongside the existing WSL 2 monitoring stack.

Exit criteria:

A repeatable MongoDB service can be created, validated and removed without affecting the Ubuntu SSH target, Hyper-V VM or existing databases.

### Phase 3. Complete database relocation

**Status:** Audit and preparation. No cutover is authorised.

Order:

1. Resolve read-only audit access without resetting credentials.
2. Confirm source and destination versions, settings, extensions, character sets and collations.
3. Confirm available disk space and memory.
4. Define backup locations, retention and checksums.
5. Produce and verify a backup of PostgreSQL on Hyper-V.
6. Restore PostgreSQL into WSL 2 and validate roles, schemas, objects and application access.
7. Produce and verify a backup of MySQL on WSL 2.
8. Install and configure MySQL on Hyper-V.
9. Restore MySQL and validate users, grants, schemas, routines, events and triggers.
10. Test exporters and monitoring against the intended database locations.
11. Prepare a rollback plan for each engine.
12. Request explicit approval before any application cutover or source retirement.

Important boundaries:

- PostgreSQL remains PostgreSQL.
- MySQL remains MySQL.
- SQL Server on Windows is only a monitoring target.
- Do not delete, stop or repurpose source instances until acceptance and rollback readiness are confirmed.

Exit criteria:

Both target databases pass restore, consistency, permissions, application and monitoring checks. The sources remain available until the cutover is separately approved.

### Phase 4. Implement the IT-Notifier backend

**Status:** Planned. The live backend is not implemented.

Target deployment:

- TypeScript on Node.js.
- Fastify API for REST endpoints, authentication, validation, preferences and WebSocket connections.
- Independent Worker for monitoring polling, source health, alert normalisation, deduplication and incident lifecycle.
- PostgreSQL for incidents, events, source state, preferences, push subscriptions and transactional outbox.
- Docker Compose for API, Worker and application dependencies.
- Cloudflare Quick Tunnel for the protected API route only.

Implementation order:

1. Confirm backend runtime and repository structure.
2. Define API contracts and authentication model.
3. Design PostgreSQL schema and versioned migrations.
4. Implement configuration and secret handling.
5. Implement API health and readiness endpoints.
6. Implement monitoring-source client and Worker scheduling.
7. Implement incident normalisation, deduplication and lifecycle.
8. Implement REST snapshots and WebSocket updates.
9. Implement notification delivery and retry/outbox handling.
10. Add unit, integration and end-to-end tests.
11. Deploy locally with Docker Compose.
12. Validate API and Worker restart, database outage and source outage behaviour.
13. Configure Quick Tunnel only after authentication and access controls pass review.
14. Connect the PWA to the authenticated API.

Security rules:

- The PWA must not connect directly to PostgreSQL, Prometheus, Grafana or Loki.
- Do not expose database, monitoring, exporter, SSH or Docker Engine ports through the tunnel.
- Treat all `VITE_*` values as public.
- Keep secrets outside Git and container images.
- Authenticate and authorise API requests before public exposure.

Exit criteria:

The PWA consumes authenticated API data. The Worker runs independently of the browser. Persistence, restart, failure and notification behaviour pass automated tests.

### Phase 5. Rebuild and disaster-recovery exercises

**Status:** Planned.

Create a repeatable rebuild procedure with the following order:

1. Prepare the Windows host and verify required virtualisation features.
2. Install or validate WSL 2 and the Ubuntu control distribution.
3. Install pinned Terraform and Ansible versions.
4. Configure SSH keys and host-key records.
5. Provision the required Hyper-V networks and VMs with Terraform.
6. Provision the Docker SSH test container when required.
7. Configure guest operating systems with Ansible.
8. Deploy monitoring and application stacks with their designated deployment tools.
9. Restore databases only from verified backups.
10. Validate DNS, routes, SSH, service ports, database access and metrics.
11. Run application and PWA integration tests.
12. Record versions, evidence, deviations and recovery steps.

Test at least:

- Clean Ubuntu VM creation.
- Clean Docker SSH container creation.
- Container recreation and volume persistence.
- Windows host restart.
- WSL 2 restart.
- Hyper-V VM restart.
- Docker Desktop restart.
- Database backup and restore.
- Network outage and recovery.
- SSH key rotation and host-key change.
- Monitoring source outage.
- Backend API and Worker restart.

Exit criteria:

A clean rebuild can be completed from tracked documentation, version-pinned configuration and private local inventories. No undocumented manual network changes are required.

## 6. Repository structure target

Use the existing repository conventions. The following is a target organisation, not a request to create every file immediately.

```text
infra/
  terraform/
    hyperv-lab/
    docker-lab/
  ansible/
    inventories/
    group_vars/
    host_vars/
    playbooks/
    roles/
  docker/
    ssh-lab/
    backend/
docs/
  lab/
    NETWORK-ARCHITECTURE.md
    ENVIRONMENT-REBUILD-ROADMAP.md
    database-migration-runbook.md
```

Do not move existing files or create duplicate configuration trees without reviewing the current repository structure first.

## 7. Operational workflow

Use this sequence for infrastructure changes:

1. Discover the current state with read-only commands.
2. Update the design and local inventory.
3. Review the Terraform plan.
4. Review the exact Ansible target hosts and tasks.
5. Confirm the change has a rollback path.
6. Obtain explicit approval for state-changing operations.
7. Apply one logical change at a time.
8. Run connectivity and service validation.
9. Record evidence and update the documentation.

For Terraform, do not run `apply` or `destroy` without explicit approval. For database migration, do not perform cutover or source retirement without explicit approval.

## 8. Progress tracker

| Workstream | Current state | Next action |
|---|---|---|
| Terraform Hyper-V | Read-only live validation passed; PR #71 open | Review and approve PR separately |
| Network architecture | Existing paths partly validated; redesign pending | Complete read-only discovery and subnet overlap review |
| Docker Desktop SSH target | Not provisioned | Validate Docker provider and WSL-to-published-port path |
| MongoDB test service | Terraform module created in PR #73; not applied | Complete Docker preflight, validate Terraform and review plan |
| PostgreSQL relocation | Source on Hyper-V; target on WSL 2 | Complete backup/restore preparation and validation |
| MySQL relocation | Source on WSL 2; target on Hyper-V | Resolve audit access and prepare destination |
| Node.js API | Planned | Confirm contracts, structure and schema |
| Monitoring Worker | Planned | Design polling and incident lifecycle |
| Quick Tunnel | Selected, not configured | Wait for authenticated API readiness |
| Clean rebuild | Not yet validated end to end | Build the runbook and execute controlled rebuild tests |

## 9. Change log

| Date | Update |
|---|---|
| 6 December 2026 | Recorded the validated read-only Terraform Hyper-V pilot, current SSH paths, separate Docker Desktop Ubuntu SSH and MongoDB container plans, and added the un-applied MongoDB Terraform module in PR #73. |

## 10. Related documentation

- [Laboratory Network Architecture](NETWORK-ARCHITECTURE.md)
- [Infrastructure overview](../INFRASTRUCTURE.md)
- [Ansible-first workflow](../ansible-first.md)
- [Database migration runbook](database-migration-runbook.md)
- [Backend design](../BACKEND.md)
- [Architecture](../ARCHITECTURE.md)
- [Roadmap](../ROADMAP.md)
- [Terraform Hyper-V pilot PR #71](https://github.com/DegsTerin/IT-Notifier/pull/71)
- [Docker Desktop MongoDB lab PR #73](https://github.com/DegsTerin/IT-Notifier/pull/73)
