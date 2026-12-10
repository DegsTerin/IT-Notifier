# Database migration runbook

**Status:** PostgreSQL/MySQL restore and structural validation complete; application cutover pending  
**Reference date:** 9 December 2026  
**Scope:** Relocate PostgreSQL and MySQL between WSL2 and Hyper-V Ubuntu environments.  
**Change policy:** Original source packages and data are retained. Their services are stopped. Do not uninstall or delete source data without separate approval.

## 1. Final database layout

The operator-confirmed final layout on 9 December 2026 is:

| Environment | Final services relevant to the project |
|---|---|
| Ubuntu 24.04 on WSL2 | PostgreSQL 18.7 destination, Prometheus, Grafana, Loki, Node Exporter and PostgreSQL Exporter |
| Ubuntu Server 24.04 on Hyper-V | MySQL 8.4.13 destination, Node Exporter and MySQL Exporter |
| Windows 11 | Microsoft SQL Server 2025 monitoring target |
| Docker environment | MongoDB 8 monitoring target |

PostgreSQL Exporter belongs to the WSL2 PostgreSQL destination. Any PostgreSQL Exporter installation retained on Hyper-V is a legacy component and is not part of the current monitoring topology. This documentation update does not remove or disable that installation.

The original WSL2 MySQL service is stopped and disabled. The original Hyper-V PostgreSQL 18-main cluster is stopped and configured for manual start. Original packages and data directories remain available for rollback.

## 2. Approved relocation and outcome

| Engine | Original source | Final destination | Outcome |
|---|---|---|---|
| PostgreSQL 18.7 | Hyper-V Ubuntu Server | WSL2 Ubuntu | Restored and structurally validated |
| MySQL 8.4.13 | WSL2 Ubuntu | Hyper-V Ubuntu Server | Restored and structurally validated |

This was an engine-preserving relocation. It did not convert PostgreSQL data to MySQL or MySQL data to PostgreSQL.

The source and destination application databases were audited. They contained no application tables, views, routines or triggers to transfer. PostgreSQL also had no application sequences. The work therefore validated database setup, roles, grants, encoding/locale and connectivity, but did not migrate existing IT-Notifier business records.

The PostgreSQL destination on WSL2 is the approved sole application database for the future IT-Notifier backend. Its application schema and backend integration have not yet been implemented.

The other database engines have separate monitoring roles:
- MySQL on Hyper-V: monitoring-only target.
- MongoDB 8 in Docker: monitoring-only target.
- Microsoft SQL Server 2025 on Windows 11: monitoring-only target.

See [Database topology and responsibilities](../DATABASE-TOPOLOGY.md).

## 3. Completed migration stages and remaining work

Completed on 9 December 2026:
1. Audited both source environments and database metadata.
2. Created and verified protected PostgreSQL and MySQL backups.
3. Installed compatible destination engine versions.
4. Restored database definitions, roles and grants.
5. Validated database properties, object inventories and connectivity.
6. Updated and validated monitoring targets for the relocated PostgreSQL and MySQL environments.
7. Stopped the original WSL2 MySQL service and disabled its automatic start.
8. Stopped the original Hyper-V PostgreSQL cluster and set its cluster start mode to manual.
9. Preserved original packages, data directories and verified backups.

Remaining work:
1. Implement the IT-Notifier PostgreSQL application schema and migrations.
2. Implement the Node.js API and Worker.
3. Configure the backend to use only the WSL2 PostgreSQL database for application persistence.
4. Validate MongoDB exporter and Windows Exporter MSSQL collector monitoring paths.
5. Complete application-level backup/restore and end-to-end acceptance tests.

Do not uninstall the original database packages or delete retained source data as part of this completed relocation. That requires a separate approved change.

## 4. Read-only audit playbook

The initial playbook is:

`playbooks/audit_database_migration.yml`

It audits the WSL2 control node as implicit `localhost` and the remote host in the existing `hyperv` inventory group.

The playbook:

- Does not install packages.
- Does not stop, start or restart services.
- Does not edit configuration files or firewall rules.
- Does not create, alter or drop database objects.
- Does not create backups or copy database files.
- Does not print password hashes or authentication strings.
- Attempts local administrative metadata queries through the MySQL socket and PostgreSQL's `postgres` OS account. The queries are read-only.

Database metadata tasks use privilege escalation. Use the existing Ansible Vault or the secure become-password prompt. Do not add passwords to the inventory or repository.

## 5. Run the audit from WSL2

Run these commands from the repository root inside the WSL2 Ubuntu distribution.

Validate the inventory and confirm that the Hyper-V host is present:

```bash
ansible --version
ansible-inventory --graph
```

Check local and remote connectivity:

```bash
ansible localhost -m ansible.builtin.ping
ansible hyperv -m ansible.builtin.ping
```

Validate the playbook:

```bash
ansible-playbook --syntax-check playbooks/audit_database_migration.yml
```

Run the complete read-only audit:

```bash
ansible-playbook playbooks/audit_database_migration.yml --ask-become-pass
```

If passwordless sudo is already configured for the required commands, the become-password option may be omitted.

If the WSL2 and Hyper-V sudo passwords differ, run each part separately so Ansible can prompt for the correct password:

```bash
ansible-playbook playbooks/audit_database_migration.yml --limit localhost --ask-become-pass
ansible-playbook playbooks/audit_database_migration.yml --limit hyperv --ask-become-pass
```

If a host is unreachable, stop and correct the inventory or SSH connectivity. Do not bypass host-key verification.

## 6. Original pre-migration review checklist (historical)

This checklist records the baseline questions used before the relocation. It is retained as audit history, not as a pending migration gate:

- [ ] Both hosts are reachable from the WSL2 Ansible control node.
- [ ] Both OS releases and kernel/virtualisation details are confirmed.
- [ ] PostgreSQL and MySQL exact versions are confirmed.
- [ ] PostgreSQL cluster name, port, data directory and service state are confirmed.
- [ ] MySQL service state, port, bind address and data directory are confirmed.
- [ ] Database names and approximate sizes are recorded.
- [ ] PostgreSQL encodings, collations, owners, roles, memberships and extensions are recorded.
- [ ] PostgreSQL tablespaces and replication slots are checked.
- [ ] MySQL schemas, character sets, collations and storage engines are recorded.
- [ ] MySQL accounts and authentication plugins are recorded without exposing authentication data.
- [ ] MySQL routines, triggers and events are inventoried.
- [ ] Free space and memory headroom are sufficient on both destinations.
- [ ] Existing exporter and Prometheus connectivity requirements are understood.
- [ ] Any metadata query that could not run due to privileges or authentication is resolved.

## 7. Known automation issue to review

The existing `playbooks/audit_postgresql.yml` uses the `postgresql_audit` role. That role currently contains fixed exporter and PostgreSQL HBA address assumptions. Review those assumptions before reusing that role after the host migration. This new baseline playbook does not depend on those fixed addresses.

## 8. Rollback and data-retention policy

- Preserve the source PostgreSQL and MySQL packages, data directories and configuration until cutover is accepted. Keep their services stopped unless rollback is required.
- Keep verified backups outside the database data directories.
- Do not use a raw copy of `/var/lib/postgresql` or `/var/lib/mysql` as a cross-host migration method.
- Do not run source and destination as writable primaries for the same application at the same time.
- Record the exact point at which clients are redirected.
- If validation fails, restore the required source services to operation, validate database availability and connectivity, and then redirect clients to the source instances. Investigate the destination separately.
- Delete the source database only after an explicit approval and a verified recovery point.

**Current state:** the PostgreSQL/MySQL relocation, restore and structural validation are complete. The audit commands above are retained as historical operational documentation. Application schema creation, backend integration and application cutover remain separate future work. Source package removal and data deletion are not authorised by this runbook.
