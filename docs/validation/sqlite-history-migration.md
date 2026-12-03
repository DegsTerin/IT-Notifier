# SQLite incident history migration

## Purpose

Preserve the maintained WPF application's historical incident timeline when moving to the PostgreSQL-backed API and shared PWA/Tauri clients.

## Scope

The importer copies the WPF `alert_events` table to PostgreSQL `incident_transitions`.

It preserves:
- Event key.
- Fingerprint.
- Source.
- Title.
- Severity.
- Transition.
- Host.
- Summary.
- Alert start timestamp.
- Transition timestamp.

It does not migrate `source_alerts`, `app_meta`, local theme preferences or credentials. The Worker establishes a new live monitoring baseline. Historical rows are not sent to the notification outbox.

## Procedure

1. Back up the SQLite database.
2. Close the WPF application.
3. Configure the PostgreSQL connection string through the current shell environment.
4. Run the importer without `--apply`.
5. Confirm the source database path and event count.
6. Back up PostgreSQL.
7. Run the importer with `--apply`.
8. Compare imported totals and timestamp ranges with SQLite.
9. Open the PWA or Tauri client and confirm the incident timeline.
10. Open the Incident history page. It loads 50 events at a time and provides a Load more action for older records.
11. Keep the original SQLite file until the owner accepts the migrated history.

## Safety properties

- SQLite is opened read-only.
- The PostgreSQL transaction is all-or-nothing.
- Event keys are retained and form the idempotency key.
- Duplicate event keys are skipped without overwriting existing records.
- Re-running the same import does not duplicate history.
- Imported events do not generate push notifications.
- No credential is accepted through a command-line argument.
- No source database is deleted.

## Acceptance

- [ ] A dry run reports the source event count without changing PostgreSQL incident rows.
- [ ] A successful import preserves every source row not already present.
- [ ] Re-running the import reports the existing rows and inserts no duplicates.
- [ ] A malformed row causes the transaction to roll back.
- [ ] Imported rows retain their original timestamps and event identity.
- [ ] No notification outbox rows are created by the import.
- [ ] The WPF database remains unchanged.
- [ ] The incident history is visible through the monitoring read API.
