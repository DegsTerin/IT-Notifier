# IT-Notifier operational workflow

**Reference date:** 9 December 2026
**Audience:** Project maintainers and operators.  
**Purpose:** Define the safe workflow for infrastructure changes, monitoring, database migration and application delivery.

## Current source and historical deployments

The [current contract](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md) permits public read-only monitoring. Confirm the deployed revision separately. The earlier sign-in evidence below describes a previous release.

## Lab activation record

On 22 December 2026, G04-B through G07 enabled real monitoring in Ubuntu WSL 2. G08 subsequently verified the private V2 projection through the public edge with manual GitHub authorisation.

- The installed PostgreSQL 18/main database and dedicated schema are both named `it_notifier`. The owner is `it_notifier_app`. A protected custom-format dump was decoded offline before the role changes. The six checksummed transactions ran once as the owner. Their receipts are external. Never replay them on this database.
- The runtime roles have SCRAM over TLS on IPv4 loopback only. Their specific TCP rules precede the generic rules. Socket peer rules remain. The database-level TEMPORARY privilege was removed from PUBLIC on this database alone. Existing non-owner consumers retained effective access via explicit grants. PUBLIC retains CONNECT and usage of the public schema, with no application schema privileges.
- The system units `it-notifier-api.service` and `it-notifier-worker.service` use distinct non-login Linux users, separate reader groups and systemd LoadCredential files named `database-url`. No database password belongs in an environment file. Their protected launcher settings specify the release, TLS files and pins, limits, and one H02 path each. Only the Worker receives the approved Windows gateway label.
- H01 covers Node, compiled code, the lockfile, production dependencies, the source inventory and the two public certificate files. Before each launch, run the independently installed verifier and [database preflight](../ops/systemd/preflight.mjs) as the service user. A failed preflight blocks startup. H02 binds the namespace and manifest to each capability. The initial grants expire on 21 January 2027 at 18:28 UTC. Schedule separately reviewed replacement grants and restart only the corresponding services. Never roll back revocation state from a backup.
- Check `systemctl is-active it-notifier-api it-notifier-worker`, internal readiness at `http://127.0.0.1:41828/health/ready` and advancing common check times for 13 services. The user units for ingress and the connector are separate. The PostgreSQL exporter signal is independent of API readiness. A failed scrape establishes no database outage by itself.
- The private API has the verified GitHub owner ID. G08 used a dedicated OAuth application and the private API environment file. The API alone uses IPv4 DNS lookups to avoid WSL resolver timeouts. A real sign-in, HTTP 200 snapshot and HTTP 204 logout were observed. The local session is invalidated on logout. No client secret was configured for provider-side token revocation. Never use another CLI's application or issue a test session on the running service.
- G09 deployed the restricted Cloudflare Worker with the existing VPC binding. G10 checks the Pages build and deployment for the merged revision and checks the public snapshot without sign-in. Physical iPhone acceptance and G11 failure and recovery are separate checks.

For recovery, retain the protected pre-change archive, separate H02 state and versioned migration receipts. Reconcile committed changes before any separately approved recovery. Reverting the ingress and Worker to the paired previous liveness release leaves database history intact. Do not restore the database or remove roles as a routine application rollback.

## MVP-02 activation gates

The following checklist describes the evidence required for each deployment. Stop at each independent approval boundary.

| Gate | Required evidence before progressing |
|---|---|
| G03 | Explicit diagnostic connection approval for the designated cluster, real namespace and identities. No alternative database. |
| G04 | Separate approval for any changes to effective privileges, SCRAM or certificate trust. |
| G05 | External H01 verifier, protected manifests, H02 state and separate time-bounded grants. See [security](MVP-01-SECURITY.md). |
| G06 | Verified backup, approved namespace, checksums, [manual migration order](../backend/migrations/README.md), inventory and effective privileges. |
| G07 | Authorised private API and Worker connections. Verify polling with the PWA closed, committed timestamps and an authenticated read. |
| G08 | Dedicated GitHub application and owner ID validation. Complete before testing real sign-in at G07. |
| G09 | Approved switch from the liveness launcher to the reviewed loopback API, independent Node.js Worker service and restricted Cloudflare Worker. |
| G10 | Explicit Git operations and protected Pages publication. Record the exact approved release revision before binding G05 grants. |
| G11 | Separately authorised brief Linux Exporter interruption and restoration, or observation of a natural failure and recovery. |

These identifiers name decisions, not an unconditional sequence. The private service must pass validation before widening the public allow-list. Test the correct origin, blocked readiness, public snapshot reads without credentials, 401 for missing poll or logout handles, denied foreign identities and no duplicate CORS headers. Compare the original observation time, committed result, public snapshot and visible service row on desktop and a physical iPhone. Test expiry, reconnection and a natural or separately approved failure and recovery. Host status stays unknown.

Before G07, confirm the private Worker gateway label and the [13 mappings](BACKEND.md#local-mvp-02). Docker and Hyper-V recovery and MSSQL collector remediation require separate permission. Confirm real health endpoint responses and the exact database connectivity series with the corresponding exporters available. Check current results separately from the number of configured methods. A confirmed DOWN counts as measured. Indirect, stale and missing evidence never count as current measurements.

Check the entire flow with the PWA closed and again after resuming the installed app. Verify all 13 distinct rows, the two Linux Exporters independently, source failures, service recovery and no cached private content. A snapshot failure can reflect database, network or API failure. Do not infer the cause from a 503.

For containment, close the private routes at the edge, stop the new processes under authority, revoke the relevant grants and revert to the reviewed liveness-only release. Preserve database evidence. Never undo a revocation by copying old records or roll back database contents without an approved recovery operation.

## SQL Server connectivity

**[VALIDATED]** On 1 January 2027 the Windows event log showed Perflib 1009 followed by 1017. The default instance counters were disabled. Re-enabling only MSSQLSERVER and restarting Windows Exporter restored the MSSQL counter samples. Recheck the event log if the provider fails again. The [connectivity task](../ops/windows/check-mssql.ps1) is independent of these counters.

1. Verify the default instance and the approved Windows user's local integrated access to `master`. The task runs only `SELECT 1` over shared memory. Neither the API nor the Worker receives SQL credentials.
2. Review the [installer](../ops/windows/install-mssql-check.ps1) and probe together on Windows. Use Windows PowerShell as administrator under that identity. The installer expects the lab's two-line exporter configuration and dedicated, empty `textfile_inputs` directory. Keep the scripts in a trusted local location.
3. Run `.\install-mssql-check.ps1`. This grants the task identity Modify access to the input directory, registers a limited S4U task without a stored password and enables the [textfile collector](https://github.com/prometheus-community/windows_exporter/blob/v0.32.2/docs/collector.textfile.md). The exporter restarts briefly when the configuration changes. No new port or Prometheus job is needed.
4. Check `Get-ScheduledTaskInfo -TaskName 'IT-Notifier SQL Server connectivity'`. Each minute the task runs two checks about 30 seconds apart. Confirm successive advancing timestamps and a successful textfile scrape in [Prometheus](BACKEND.md#local-mvp-02). A failed SQL connection with the service stopped yields zero. Inconclusive errors leave the old file to expire.
5. For rollback, disable and stop this task. Restore the reviewed `config.yaml.before-it-notifier-textfile` after checking for intervening edits. Validate YAML and restart only Windows Exporter. Confirm the other Windows metrics still advance. Remove only this task, its files and its added directory permission. Without fresh evidence the SQL Server status becomes UNKNOWN.

Deploy the compatible PWA and edge before activating the new API, then the Worker. Confirm that all 13 rows survive both projections and that the four database observations advance. Retain the previous releases. A rollback requires fresh H01/H02 approvals for their respective manifests. Never restore authorisation state from backup.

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

### 6.1. Completed migration and current topology

The PostgreSQL/MySQL relocation was completed on 9 December 2026. Each engine was moved to its destination environment without conversion to another database product.

| Engine | Former source | Current destination | Current role |
|---|---|---|---|
| PostgreSQL 18.7 | Hyper-V Ubuntu Server | WSL 2 Ubuntu | Sole IT-Notifier application database |
| MySQL 8.4.13 | WSL 2 Ubuntu | Hyper-V Ubuntu Server | Monitoring-only target |
| Microsoft SQL Server 2025 | Windows 11 | Unchanged | Monitoring-only target |

The former WSL 2 MySQL service is stopped and disabled. The former Hyper-V PostgreSQL cluster is stopped and configured for manual start. Their packages and data directories remain in place for rollback. They have not been uninstalled or deleted.

The relocation validated database setup, roles and grants, encoding and locale, and connectivity. The audited databases contained no IT-Notifier application tables, views, routines or triggers to transfer. PostgreSQL also had no application sequences. No existing IT-Notifier business records were migrated.

### 6.2. Migration controls and retained sources

1. Keep the former source instances and their data available for rollback.
2. Do not remove packages or data directories as part of routine documentation or monitoring work.
3. Retire a former source only after a separate approval and a stable observation period.
4. Keep exporter credentials separate from application credentials.
5. Update monitoring configuration when the active database destination changes.
6. Do not treat database relocation as implementation of the IT-Notifier application schema or backend.

### 6.3. Historical audit facts and limitations

The earlier read-only audit completed without Ansible changes or failed hosts. At that time, PostgreSQL metadata was inspected on the Hyper-V source. The MySQL administrative metadata query using local root socket authentication without a password returned an authentication error.

That error meant the audit query could not authenticate. It did not prove that MySQL was unavailable. The migration was subsequently completed and validated through the destination procedures recorded in the database migration runbook.

The earlier audit did not authorise source retirement. The former source services remain stopped and retained for rollback, as described above.

See [Database migration runbook](lab/database-migration-runbook.md) for the operational record and validation details.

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

The Pages workflow builds the PWA using Node.js 22 in GitHub Actions, runs the frontend tests and build and deploys the generated `dist/` directory from `main`.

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
- Cloudflare Tunnel tokens and CLI credentials
- API signing secrets;
- private environment files;
- Terraform state or saved plans;
- unredacted logs containing credentials or tokens.

Additional rules:
- Keep `host_key_checking = True`.
- Treat all `VITE_*` values as public.
- Apply the [exact origin and route matrix](CUSTOM-DOMAINS.md#access-rules) at the Worker and bridge. Keep the custom domain limited to public reads.
- Require authentication and per-operation authorisation before exposing any application data or actions.
- Do not publish database, monitoring, exporter, Docker or SSH endpoints.
- Use read-only monitoring credentials where supported.
- Redact secrets from application and automation logs.

### Cloudflare Tunnel operations

Use the [deployment and recovery guide](CLOUDFLARE-TUNNEL.md) to check Fastify, the WSL user services, the private VPC binding and the public Worker in order. A healthy connector alone does not prove API availability.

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
