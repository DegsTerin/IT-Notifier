# Manual migration sets

**MVP-02 files 001–006 only. Applied in the lab on 22 December 2026. Do not replay.** Both the database and its dedicated application schema are named `it_notifier`. The owner is `it_notifier_app`. Do not assume a default, create a namespace, or rely on a search path. The files require an explicit psql identifier variable named `namespace`. It must match the separately approved namespace in both operational grants. The application accepts lower-case SQL identifiers up to 63 characters, excluding PostgreSQL system namespaces.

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

Each MVP-02 file owns a transaction. Apply once in order, checking the resulting objects or row counts and effective permissions after each commit. Record each verified version and checksum in the external change record. There is no migration ledger table. Stop on a mismatch or uncertain outcome. Do not rerun committed files.

The API reads the snapshot projection. The Worker reads selectors and previous timestamps/status and can update operational columns only. PostgreSQL grants are column-level, not a row isolation scheme. The final inventory must contain three sources, four environments and thirteen services. Confirm the exact approved keys, role separation and absence of unexpected rows before enabling either process. A role with broader inherited rights or ownership fails acceptance.

On failure, stop activation, leave runtime access disabled, reconcile the change record against the actual catalogue under separate approval and use a reviewed forward fix or the approved recovery procedure. Never drop the protected database or restore old authorisations as a rollback shortcut.

## N02 incident persistence

**[VALIDATED] 007–009 were applied in an isolated PostgreSQL 18.7 fixture only.** Their presence in `SHA256SUMS` does not authorise execution or replay of 001–006. The [N02 runbook](../../docs/N02-TRANSACTIONAL-PERSISTENCE.md) describes the additional schema ownership, privilege, isolated testing and activation gates. The new functions confer no runtime access by default.

## Web Push candidate

**[VALIDATED]** 010 was tested in isolation after 007–009. Enrolment requires a materialised incident scope. It adds encrypted subscriptions, per-device deliveries, attempt receipts, a time index on the existing Outbox and restricted functions. The development identities receive no grants from the migration. The new index may block writers during creation. The initial test revision deferred new deliveries until the next poll. The corrected candidate was applied to clean schemas only. Never replay 010 over an existing installation. Check the recorded digest and require a reviewed forward migration for any earlier revision. Stop on an uncertain commit. Disable both development processes before any approved recovery. See the [Web Push runbook](../../docs/NOTIFICATIONS.md#7-development-and-device-checks).

**[VALIDATED]** 011_resource_alerts.sql was applied only to the temporary N02 test cluster after 007–010. It retains the 009 inventory digest and accepts a second pinned inventory for the separate resource scope. It adds numeric readings linked to durable observations, a typed wrapper around the existing fenced observation function and a scope-limited read projection. It grants no runtime permissions. Apply once as the restricted owner after checking the installed functions and migration digests. Stop the resource processes before recovery. A failed DDL transaction rolls back. Restoring the old inventory function alone after a successful migration would invalidate the resource scope. Preserve the data and use a reviewed forward migration or restore an approved isolated backup. See [the resource runbook](../../docs/NOTIFICATIONS.md#8-resource-incidents-in-the-isolated-preview).

**[CREATED]** 012_resource_last_success.sql extends the private `resource_feed()` projection with the last committed successful evaluation time for each source, including successes older than the displayed log. The existing reader grant is retained. The partial index build can block observation writes. Pause the isolated resource processes before an authorised upgrade from 011 and verify the checksum and schema owner. After application, compare `lastSuccess` with committed COMPLETE observations, including an outage longer than 20 cycles. Check that the existing reader can execute the function and that operational roles still lack access. A failed transaction rolls back. After a confirmed commit use a reviewed forward correction or the approved backup. Do not replay 011.
