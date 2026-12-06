# IT-Notifier operational workflow

**Reference date:** 6 December 2026  
**Audience:** Project maintainers and operators.  
**Purpose:** Define the safe workflow for infrastructure changes, monitoring, database migration and application delivery.

## 1. Operating principles

1. Inspect the current state before changing it.
2. Prefer read-only discovery and audit.
3. Use Ansible for repeatable guest configuration.
4. Use Terraform only for its approved Hyper-V infrastructure scope after provider validation and resource adoption.
5. Keep secrets and private host configuration outside Git.
6. Preserve SSH host-key verification.
7. Do not expose internal services publicly.
8. Validate configuration before restarting or reloading a service.
9. Keep source databases until destination validation and cutover approval.
10. Record what was actually applied and tested. A configuration file alone is not evidence of deployment.

## 2. Change lifecycle

Use the following sequence for a material change:

1. **Define scope:** identify the exact host, service, database or application component.
2. **Inspect:** collect versions, configuration, service state, ports, routes and dependencies.
3. **Baseline:** save relevant read-only output and current configuration.
4. **Design:** document expected change, impact, prerequisites and rollback.
5. **Review:** inspect the diff and validate syntax or configuration.
6. **Approve:** obtain explicit approval for state-changing, disruptive or destructive operations.
7. **Apply:** use the appropriate automation tool.
8. **Verify:** validate service health and application behaviour from the relevant client/source.
9. **Document:** record versions, outcome, evidence and remaining risks.
10. **Close:** keep rollback material until the observation/acceptance period has passed.

Do not combine unrelated network, database, monitoring and application changes in one unreviewed operation.

## 3. Ansible operating workflow

### 3.1. Control environment

Run Ansible from the Ubuntu distribution on WSL 2, from the repository root.

Check the version and inventory:

```bash
ansible --version
ansible-inventory --graph
```

Check Linux connectivity:

```bash
ansible hyperv -m ansible.builtin.ping
```

Check Windows connectivity over SSH:

```bash
ansible windows -m ansible.windows.win_ping
```

Use the actual group names in the private inventory. Do not add real host addresses or credentials to tracked examples.

### 3.2. Validate before execution

```bash
ansible-playbook --syntax-check playbooks/<playbook>.yml
```

For a read-only audit, inspect the playbook first and confirm that it does not:
- install or remove packages;
- stop, start or restart services;
- edit configuration or firewall rules;
- create, alter or drop database objects;
- write or copy database files.

Run only the relevant hosts and tasks. Use privilege escalation only where required.

### 3.3. Ansible-first readiness gate

Before installing or configuring a new service, confirm:
- [ ] Ansible control node and version are recorded.
- [ ] Inventory parses correctly.
- [ ] Every in-scope host is reachable.
- [ ] SSH transport and host-key verification work.
- [ ] Privilege escalation works where needed.
- [ ] Runtime prerequisites are confirmed.
- [ ] Baseline discovery is complete.
- [ ] Security and network exposure are reviewed.
- [ ] Playbook syntax and applicable checks pass.
- [ ] Secrets are externalised.
- [ ] Recovery or rollback is documented.

Read [Ansible-first workflow](ansible-first.md) for the full policy.

## 4. Terraform operating workflow

Terraform is proposed for Hyper-V infrastructure. PR [#69](https://github.com/DegsTerin/IT-Notifier/pull/69) is open and not merged as of 6 December 2026.

The initial proposal:
- pins `windsorcli/hyperv` to `0.6.0`;
- uses SSH as the provider backend;
- declares read-only data sources;
- declares no managed resources;
- does not import existing resources;
- does not apply or destroy infrastructure.

The local WSL 2 environment reported that the Terraform CLI was not installed. Live validation against the Windows 11 Hyper-V host is pending.

Before using Terraform:
1. Install Terraform from the official HashiCorp distribution source.
2. Verify `terraform version`.
3. Run `terraform fmt -check`.
4. Run `terraform init` and commit the provider lock file where required.
5. Run `terraform validate`.
6. Run a read-only `terraform plan`.
7. Inspect every proposed create, update, replacement and destroy.
8. Stop if any unapproved infrastructure change appears.

Never run `terraform apply` or `terraform destroy` without a separate explicit approval. Protect local state, saved plans and variable files. Do not disable SSH host-key checking.

## 5. Monitoring operations

The existing monitoring stack is Prometheus, Grafana, Loki and exporters.

For a monitoring change:
1. Inspect the relevant Ansible role, playbook and template.
2. Check the current target and service state.
3. Validate configuration before reload/restart.
4. Apply only the required monitoring component.
5. Confirm exporter service and listener.
6. Confirm Prometheus target health and metrics.
7. Confirm Grafana dashboard and alert state.
8. Confirm Loki behaviour where relevant.
9. Confirm that the PWA monitoring catalogue and snapshot contract remain compatible.

Do not add new exporters or monitoring products as part of the PWA/backend migration unless separately approved.

## 6. Database migration controls

### 6.1. Current migration direction

| Engine | Source | Destination |
|---|---|---|
| PostgreSQL 18.7 | Hyper-V Ubuntu Server | WSL 2 Ubuntu |
| MySQL 8.4.13 | WSL 2 Ubuntu | Hyper-V Ubuntu Server |
| Microsoft SQL Server | Windows host | Monitoring only; not part of this migration |

The PostgreSQL/MySQL migration is a move of each engine, not a conversion between engines.

The PostgreSQL 18.7 destination service is installed and active in WSL 2, but restore and cutover are not complete. The PostgreSQL source remains on Hyper-V. The MySQL source remains on WSL 2 and the Hyper-V destination has not yet been installed.

### 6.2. Required stages

1. Read-only source and destination audit.
2. Review versions, schemas, objects, roles, grants, encodings, collations, storage and capacity.
3. Resolve any incomplete audit query without weakening authentication.
4. Prepare backups and verify that they can be read.
5. Prepare destination services through Ansible.
6. Restore to destination.
7. Compare schema/object inventories, roles, grants and application connectivity.
8. Update exporter and monitoring configuration.
9. Obtain explicit cutover approval.
10. Keep source instances and verified backups for rollback.
11. Retire the source only after a separate approval and stable observation period.

### 6.3. Current audit facts and limitations

The read-only audit completed with no Ansible changes or failed hosts. PostgreSQL metadata was inspected on the Hyper-V source. The MySQL administrative metadata query using local root socket authentication without a password returned an authentication error.

That MySQL error means the audit query could not authenticate. It does not prove that MySQL is unavailable. Do not reset credentials or weaken authentication to make the audit pass. Resolve the audit path through the existing secure administrative credential mechanism.

No database cutover or source retirement is authorised by the audit.

See [Database migration runbook](lab/database-migration-runbook.md) for exact procedures and baseline details.

## 7. Git and GitHub workflow

Use a branch and Pull Request for project changes.

Recommended sequence:

1. Update local `main` with a fast-forward-only pull.
2. Create a focused branch from current `main`.
3. Make a scoped change.
4. Inspect `git diff` and `git status`.
5. Run relevant local validation.
6. Commit using a concise English commit message.
7. Push the branch.
8. Review the Pull Request diff, checks and comments.
9. Merge only after the required review and explicit authorisation.

Do not force-push, delete branches or merge a PR without explicit approval.

## 8. GitHub Actions and PWA release

The Pages workflow builds the PWA using Node.js 22 in GitHub Actions, runs the configured npm build script and deploys the generated `dist/` directory from `main`.

The mobile visual audit workflow runs after a successful deployment. It uses Playwright with Chromium and WebKit and uploads audit screenshots/report artifacts.

A successful frontend build does not validate:
- backend connectivity;
- API authentication;
- monitoring source credentials;
- WebSocket updates;
- database persistence;
- Web Push delivery.

Check the workflow run for the exact commit before reporting a deployment as successful.

## 9. Security and secret handling

Never commit:
- SSH private keys;
- real Ansible inventory files;
- Ansible Vault passwords;
- database credentials;
- Cloudflare tunnel tokens;
- API signing secrets;
- private environment files;
- Terraform state or saved plans;
- unredacted logs containing credentials or tokens.

Additional rules:
- Keep `host_key_checking = True`.
- Treat all `VITE_*` values as public.
- Restrict API CORS to the exact GitHub Pages origin.
- Require API authentication and authorisation before public exposure.
- Do not publish database, monitoring, exporter, Docker or SSH endpoints.
- Use read-only monitoring credentials where supported.
- Redact secrets from application and automation logs.

## 10. Backup, rollback and recovery

Before a change that can affect availability or data:
- identify the recovery point;
- verify the backup or configuration copy;
- record the current service and network state;
- define the rollback action;
- confirm that rollback does not destroy new data;
- retain source systems until acceptance.

For database relocation, do not use a raw cross-host copy of PostgreSQL or MySQL data directories as the migration method. Use engine-supported logical/physical backup and restore procedures appropriate to the version and topology.

## 11. Related documentation

- [Ansible-first workflow](ansible-first.md)
- [Infrastructure](INFRASTRUCTURE.md)
- [Technology stack](TECHNOLOGY-STACK.md)
- [Monitoring platform](MONITORING-PLATFORM.md)
- [Database migration runbook](lab/database-migration-runbook.md)
- [Architecture](ARCHITECTURE.md)
- [Terraform proposal PR #69](https://github.com/DegsTerin/IT-Notifier/pull/69)
