# WPF SQLite history importer

This tool copies the historical `alert_events` rows from the maintained WPF application's SQLite database into PostgreSQL.

It does not delete, modify or rename the source database. It imports historical incident transitions only. It does not import current active-alert snapshots, UI preferences or credentials. Live monitoring sources rebuild current alert state after the backend starts.

## Safety and behaviour

- Close the WPF application before importing. This avoids a changing source database during migration.
- The source database is opened in SQLite read-only mode.
- The tool validates the expected table and columns before reading.
- PostgreSQL writes run in one transaction. A malformed row rolls back the complete import.
- Existing event keys are skipped. Re-running the import is safe.
- Imported history is written directly to `incident_transitions`. It does not enter the notification outbox and does not generate historical push notifications.
- The importer preserves event keys, source, fingerprint, severity, transition, host, summary and timestamps.
- The tool runs a dry run by default. Only `--apply` commits changes.
- The PostgreSQL connection string is read from an environment variable. It is never accepted as a command-line argument.
- Keep the original SQLite database and a separate backup until the imported history is verified.

## Source database

Default WPF database path:

```text
%LOCALAPPDATA%\IT-Notifier\events.db
```

The previous application folder may contain:

```text
%LOCALAPPDATA%\Infra-Notifier\events.db
```

Use the actual path reported by the WPF application if the database was configured elsewhere.

## Configure the PostgreSQL connection

Set the connection string in the current PowerShell session. Do not save it in the repository:

```powershell
$env:ConnectionStrings__ITNotifier = "Host=127.0.0.1;Port=5432;Database=it_notifier;Username=it_notifier;Password=<PASSWORD>;SSL Mode=Require"
$env:ITNOTIFIER_SQLITE_PATH = "$env:LOCALAPPDATA\IT-Notifier\events.db"
```

Use the host, port, database, account and TLS settings from the actual WSL2 deployment. Do not copy the example password.

## Preview

From the repository root:

```powershell
dotnet run --project .\tools\ITNotifier.HistoryImporter\ITNotifier.HistoryImporter.csproj
```

The tool validates the SQLite schema and reports the number of historical events. It does not write incident rows.

## Import

After reviewing the source path and preview:

```powershell
dotnet run --project .\tools\ITNotifier.HistoryImporter\ITNotifier.HistoryImporter.csproj -- --apply
```

A successful run reports imported and already-present event counts.

## Verify

Use a read-only PostgreSQL query:

```sql
SELECT source, transition, severity, COUNT(*) AS event_count,
       MIN(occurred_at) AS first_event,
       MAX(occurred_at) AS last_event
FROM incident_transitions
GROUP BY source, transition, severity
ORDER BY source, transition, severity;
```

Compare the totals with the WPF SQLite `alert_events` table. Existing event keys are intentionally not overwritten.

## Limitations

- This is a one-time history migration, not continuous SQLite/PostgreSQL synchronisation.
- The source `source_alerts` table is not imported. The Worker establishes fresh baselines from the live monitoring sources.
- WPF source health events are not present in the existing SQLite schema and cannot be reconstructed.
- The importer does not migrate credentials or user preferences.
- Back up PostgreSQL before a production migration. The import itself is atomic and repeatable.
