# Database migration runbook

**Status:** Preparation and read-only baseline audit  
**Reference date:** 5 December 2026  
**Scope:** Move the existing PostgreSQL and MySQL installations between the WSL2 and Hyper-V Ubuntu environments.  
**Change policy:** No source database or service is changed during the audit phase.

## 1. Confirmed current layout

This layout is based on the operator's confirmation on 5 December 2026.

| Environment | Current services relevant to this migration |
|---|---|
| Ubuntu 24.04 on WSL2 | MySQL, Prometheus, Grafana, Loki and Node Exporter |
| Ubuntu Server 24.04 on Hyper-V | PostgreSQL and Node Exporter |

The repository's earlier test-environment proposal described the opposite database placement. This runbook records the actual source locations for the migration.

## 2. Approved target layout

| Environment | Target services |
|---|---|
| Ubuntu 24.04 on WSL2 | PostgreSQL, Prometheus, Grafana, Loki and Node Exporter |
| Ubuntu Server 24.04 on Hyper-V | MySQL and Node Exporter |

The migration moves each database engine to the other Linux environment. It does not convert PostgreSQL data to MySQL or MySQL data to PostgreSQL.

## 3. Migration stages

1. **Read-only audit:** collect OS, kernel, virtualisation, resources, packages, database versions, clusters, services, listening sockets, storage capacity and database metadata.
2. **Review the baseline:** confirm database sizes, versions, encodings, collations, owners, roles, role memberships, extensions, tablespaces, engines, routines, triggers, events and accounts.
3. **Plan compatible destination versions:** keep the same major database versions unless a separate, explicitly reviewed upgrade is required.
4. **Prepare and verify backups:** back up PostgreSQL globals and each database. Back up MySQL schemas, users and grants, routines, triggers, events and required system metadata. Verify backup readability before any cutover.
5. **Prepare destination services:** install and configure the destination engines with Ansible. Do not stop or remove the source engines.
6. **Restore and validate:** restore the backups and compare object inventories, counts, sizes, roles, grants, extensions and application connectivity.
7. **Update integrations:** update exporter connection details, Prometheus scrape targets and any local application connection settings.
8. **Cut over:** change clients only after the destination is validated. Keep the source installation and verified backups available for rollback.
9. **Retire old instances:** remove old packages or data only in a separate, approved change after a stable observation period.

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

## 6. Review checklist

Do not begin backup or migration playbooks until the audit output answers all applicable questions:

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

- Keep the source PostgreSQL and MySQL instances unchanged until cutover is accepted.
- Keep verified backups outside the database data directories.
- Do not use a raw copy of `/var/lib/postgresql` or `/var/lib/mysql` as a cross-host migration method.
- Do not run source and destination as writable primaries for the same application at the same time.
- Record the exact point at which clients are redirected.
- If validation fails, redirect clients to the unchanged source instance and investigate the destination separately.
- Delete the source database only after an explicit approval and a verified recovery point.

**The audit is the only executable change in this stage. Backup, installation, restore, cutover and cleanup automation will be added only after the baseline has been reviewed.**
