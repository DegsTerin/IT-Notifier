# Ansible-first infrastructure workflow

**Status:** [ADOPTED]
**Scope:** Infrastructure provisioning, configuration, monitoring, databases, exporters and supporting services
**Language:** British English

## Mandatory prerequisite

> No database, monitoring platform, exporter, infrastructure service or application dependency may be newly installed or configured in an environment until Ansible has been prepared, remote access has been configured, and connectivity has been validated for every environment in scope.

This is the required order for a clean rebuild, a new environment, or the introduction of a new infrastructure component. The existing monitoring lab is already deployed; this policy does not require reinstalling working services.

## Remote transport standard: SSH preferred

**SSH is the preferred remote transport for Ansible wherever the managed operating system supports it.** This includes Windows hosts using Microsoft's OpenSSH Server and PowerShell as the remote shell.

- Prefer SSH with public-key authentication over password-based remote authentication.
- For Windows hosts, use OpenSSH Server, an appropriately scoped authorised-keys file, and PowerShell as the Ansible shell.
- Verify SSH host keys. Do not disable host-key checking as a workaround.
- Keep private keys protected on the Ansible control node. Never commit private keys or copy them into the repository.
- Use the existing Windows user account where appropriate; configuring SSH must not require changing that user's password or replacing the account.
- Use WinRM only when SSH is unavailable, unsupported, or a documented technical requirement makes WinRM necessary. Record the reason for the exception.
- Do not enable multiple remote transports unnecessarily. Keep only the required management services and firewall rules enabled.
- Restrict SSH firewall access to the required management network or control-node addresses.

Example Windows inventory using SSH:

```yaml
all:
  children:
    windows:
      hosts:
        windows_host:
          ansible_host: 192.0.2.10
          ansible_connection: ssh
          ansible_port: 22
          ansible_user: automation_user
          ansible_ssh_private_key_file: ~/.ssh/ansible_ed25519
          ansible_shell_type: powershell
          ansible_shell_executable: powershell.exe
```

Use the actual host address and account in the private inventory. The example address and account above are placeholders. On Windows, configure OpenSSH authorised keys and their ACLs according to Microsoft's OpenSSH requirements. For accounts in the local Administrators group, Windows may use `C:\ProgramData\ssh\administrators_authorized_keys`.

Example Linux inventory using SSH:

```yaml
all:
  children:
    linux:
      hosts:
        linux_host:
          ansible_host: 192.0.2.20
          ansible_connection: ssh
          ansible_user: automation_user
          ansible_ssh_private_key_file: ~/.ssh/ansible_ed25519
```

For Windows over SSH, validate the required Ansible Windows collections and modules against the installed Ansible version before deployment. Use `ansible.windows.win_ping` as the Windows connectivity test; the generic `ansible.builtin.ping` module is intended for POSIX targets.

## Required phases

### 1. Prepare the Ansible control node

- Use the designated control environment (currently Ubuntu on WSL2).
- Install Ansible in an isolated Python virtual environment where practical.
- Validate repository configuration, including `ansible.cfg`, inventory, collections, roles and playbooks.
- Record supported Ansible and Python versions.
- Document how to reproduce the control environment.

### 2. Establish remote connectivity

For every managed environment:

- Prefer SSH as defined in the remote transport standard above.
- Configure key-based authentication and verify host keys.
- Configure privilege escalation only where required.
- Confirm the required Python/runtime prerequisites on the target.
- Store credentials and private material outside version control; use Ansible Vault or an approved secret store.
- Do not weaken authentication or host-key checking to make a connection test pass.
- Use WinRM only for documented exceptions, with authentication and firewall scope configured deliberately.

### 3. Build and validate the inventory

- Register every in-scope host and group with environment-specific variables.
- Set the connection transport explicitly for each host group.
- Separate public, shared and secret variables.
- Keep real addresses, credentials, keys and private connection details out of tracked example inventories.
- Run transport-appropriate Ansible connectivity checks against all in-scope hosts, not just one representative host.
- Resolve unreachable hosts before proceeding.

### 4. Discover and audit the baseline

Use read-only playbooks first to collect operating system, versions, package state, storage, network interfaces, listening services, firewall state, time synchronisation and required runtime information.

Document the initial state. Do not make configuration changes during discovery unless a separate, reviewed remediation task has been approved.

### 5. Apply the security and readiness baseline

Validate, and where explicitly approved configure, least-privilege access, firewall boundaries, SSH/OpenSSH policy, package sources, time synchronisation, required dependencies and service accounts.

Do not expose monitoring or database endpoints to broader networks than required. Validate proposed changes before applying them.

### 6. Automate infrastructure changes

- Implement changes as reusable Ansible roles, tasks, handlers, templates and playbooks.
- Prefer idempotent modules over ad-hoc shell commands.
- Separate discovery, installation, configuration, upgrade, validation and rollback workflows.
- Pin or constrain versions where reproducibility requires it.
- Protect secrets with Ansible Vault or an equivalent secret manager.
- Include pre-checks, post-checks and a documented rollback path for material changes.

### 7. Install and configure services

Only after phases 1–6 have passed for the relevant scope may service deployment begin. This includes databases, Prometheus, Grafana, Loki, exporters, agents and application dependencies.

Deploy one logical component at a time through Ansible. Do not perform an unrelated installation or modify unrelated services as part of a task.

### 8. Validate, document and operate

Verify service health, listening interfaces, authentication, exporter collection, Prometheus targets, dashboards, alerts and end-to-end behaviour. Record actual versions and validation evidence. Update operational documentation, backup and recovery procedures, and rollback instructions.

## Readiness gate

Before any installation or infrastructure configuration playbook is run, all applicable checks below must pass:

- [ ] Ansible control environment is installed and its version is recorded.
- [ ] Repository configuration, inventory and required collections are validated.
- [ ] Every in-scope host is present in the inventory.
- [ ] The preferred SSH transport is configured where supported; any WinRM exception is documented.
- [ ] Remote connectivity succeeds for every in-scope host.
- [ ] Authentication, host-key verification and required privilege escalation work.
- [ ] Target runtime prerequisites are verified.
- [ ] Baseline discovery has completed and its results have been reviewed.
- [ ] Security, network exposure, dependencies and change impact have been reviewed.
- [ ] The proposed playbook has passed syntax and applicable configuration checks.
- [ ] Secrets are externalised and a rollback or recovery approach is documented where relevant.

If a host is unreachable or a prerequisite is not met, stop and resolve that issue. Do not bypass the gate by installing or configuring the service manually.

## Automation and change-control principles

1. Ansible is the source of truth for managed infrastructure configuration.
2. Prefer Ansible over manual installation or configuration whenever the change can reasonably be automated.
3. Prefer SSH for Ansible remote connectivity. WinRM is an exception, not the default.
4. Playbooks must be idempotent and safe to re-run.
5. Check connectivity and preconditions before making changes.
6. Keep read-only discovery separate from state-changing deployment.
7. Do not restart services, open ports, change firewall rules or alter unrelated settings without an explicit requirement.
8. Validate configuration before restarting or reloading a service.
9. Record versions, dependencies, expected impact, validation and rollback.
10. Never commit secrets, private keys, production credentials or real private inventories.
11. Distinguish between [CREATED], [APPLIED] and [VALIDATED]. A playbook existing in Git does not prove that it has been applied or validated.

## Suggested execution commands

Run these from the repository root on the Ansible control node. Adapt the inventory path and groups to the actual project configuration.

Check the Ansible installation:

```bash
ansible --version
```

Validate inventory parsing:

```bash
ansible-inventory --graph
```

Validate connectivity to Linux hosts:

```bash
ansible linux -m ansible.builtin.ping
```

Validate connectivity to Windows hosts over SSH:

```bash
ansible windows -m ansible.windows.win_ping
```

Validate a playbook before execution:

```bash
ansible-playbook --syntax-check playbooks/<playbook>.yml
```

Use the project's virtual-environment executable paths when Ansible is installed in a virtual environment, for example `.venv/bin/ansible` and `.venv/bin/ansible-playbook`.

## Definition of done

An infrastructure change is complete only when the intended state has been applied through the appropriate automation, relevant post-checks have passed, the resulting state is documented, and any required recovery procedure is available. A successful Ansible run alone is not sufficient evidence of application-level health.
