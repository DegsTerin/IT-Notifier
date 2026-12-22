# MVP-02 manual migration set

**Applied in the lab on 22 December 2026. Do not replay.** Both the database and its dedicated application schema are named `it_notifier`. The owner is `it_notifier_app`. Do not assume a default, create a namespace, or rely on a search path. The files require an explicit psql identifier variable named `namespace`. It must match the separately approved namespace in both operational grants. The application accepts lower-case SQL identifiers up to 63 characters, excluding PostgreSQL system namespaces.

## Before applying anything

1. Obtain the independent G03 and G04 approvals for identity checks and any necessary privilege changes. G05 controls release verification and local authority. G06 covers backup and the exact migration checksums. These files confer no approval.
2. Confirm the authorised destination, cluster, current database, namespace, object ownership, role memberships, inherited, default and PUBLIC privileges. Check that no conflicting objects, existing rows, triggers or row policies could interfere. Reject ambiguous state. The administrative migration identity must be distinct from both runtime roles.
3. Verify a recoverable backup. Record its reference, approval, release revision and the reviewed output of `sha256sum -c SHA256SUMS` from this directory. Use a trusted client, no user startup file, stop on error and an explicit namespace. Never run these files as an application startup step.

| Order | Change |
|---|---|
| 001 | Create only `monitoring_sources`, `environments` and `services`. Constrain statuses, timestamps, foreign keys and unique source/check pairs. Revoke broad table access at creation. |
| 002 | Seed Prometheus, Ubuntu WSL 2 and its Linux Exporter. Each starts without observed data. |
| 003 | Grant namespace usage and column-level access to existing roles. No ownership, membership, DDL, insert, delete or inventory updates. |
| 004 | Extend the source, verification method and sanitised failure constraints from 001. Check the generated constraint names before approval. |
| 005 | Add two HTTP sources, three environments and twelve services to the existing WSL 2 inventory. |
| 006 | Allow the Worker to read the previous source attempt time for the monotonic batch guard. |

Each file owns a transaction. Apply once in order, checking the resulting objects or row counts and effective permissions after each commit. Record each verified version and checksum in the external change record. There is no migration ledger table. Stop on a mismatch or uncertain outcome. Do not rerun committed files.

The API reads the snapshot projection. The Worker reads selectors and previous timestamps/status and can update operational columns only. PostgreSQL grants are column-level, not a row isolation scheme. The final inventory must contain three sources, four environments and thirteen services. Confirm the exact approved keys, role separation and absence of unexpected rows before enabling either process. A role with broader inherited rights or ownership fails acceptance.

On failure, stop activation, leave runtime access disabled, reconcile the change record against the actual catalogue under separate approval and use a reviewed forward fix or the approved recovery procedure. Never drop the protected database or restore old authorisations as a rollback shortcut.
