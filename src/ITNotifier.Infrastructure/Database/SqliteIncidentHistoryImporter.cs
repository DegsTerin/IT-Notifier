using System.Globalization;
using Microsoft.Data.Sqlite;
using Npgsql;

namespace ITNotifier.Infrastructure.Database;

public sealed record SqliteHistoryImportResult(
    int SourceRows,
    int ImportedRows,
    int ExistingRows);

/// <summary>
/// Imports the WPF application's historical incident transitions into PostgreSQL.
/// The source SQLite database is opened read-only. Imported events do not enter the
/// notification outbox and therefore cannot generate historical push notifications.
/// </summary>
public sealed class SqliteIncidentHistoryImporter(NpgsqlDataSource dataSource)
{
    public async Task<int> CountSourceEventsAsync(
        string sqlitePath,
        CancellationToken cancellationToken)
    {
        var source = OpenSource(sqlitePath);
        await using (source)
        {
            await ValidateSourceSchemaAsync(source, cancellationToken);
            await using var command = source.CreateCommand();
            command.CommandText = "SELECT COUNT(*) FROM alert_events;";
            var count = await command.ExecuteScalarAsync(cancellationToken);
            return Convert.ToInt32(count, CultureInfo.InvariantCulture);
        }
    }

    public async Task<SqliteHistoryImportResult> ImportAsync(
        string sqlitePath,
        CancellationToken cancellationToken)
    {
        var source = OpenSource(sqlitePath);
        await using (source)
        {
            await ValidateSourceSchemaAsync(source, cancellationToken);

            await using var sourceCommand = source.CreateCommand();
            sourceCommand.CommandText = """
                SELECT event_key, fingerprint, source, title, severity, transition,
                       host, summary, starts_at, occurred_at
                FROM alert_events
                ORDER BY occurred_at ASC, event_key ASC;
                """;

            await using var reader = await sourceCommand.ExecuteReaderAsync(cancellationToken);
            await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
            await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

            var sourceRows = 0;
            var importedRows = 0;

            while (await reader.ReadAsync(cancellationToken))
            {
                cancellationToken.ThrowIfCancellationRequested();
                sourceRows++;

                var eventKey = RequiredText(reader, 0, "event_key", 64);
                var fingerprint = RequiredText(reader, 1, "fingerprint", 1024);
                var sourceName = RequiredText(reader, 2, "source", 256);
                var title = RequiredText(reader, 3, "title", 2048);
                var severity = RequiredText(reader, 4, "severity", 64);
                var transition = RequiredText(reader, 5, "transition", 64);
                var host = RequiredText(reader, 6, "host", 1024);
                var summary = RequiredText(reader, 7, "summary", 8192);
                var startsAt = ParseTimestamp(reader, 8, "starts_at");
                var occurredAt = ParseTimestamp(reader, 9, "occurred_at");

                await using var insert = new NpgsqlCommand(
                    """
                    INSERT INTO incident_transitions
                        (event_key, fingerprint, source, title, severity, transition,
                         host, summary, starts_at, occurred_at)
                    VALUES
                        (@event_key, @fingerprint, @source, @title, @severity, @transition,
                         @host, @summary, @starts_at, @occurred_at)
                    ON CONFLICT (event_key) DO NOTHING;
                    """,
                    connection,
                    transaction);

                insert.Parameters.AddWithValue("event_key", eventKey);
                insert.Parameters.AddWithValue("fingerprint", fingerprint);
                insert.Parameters.AddWithValue("source", sourceName);
                insert.Parameters.AddWithValue("title", title);
                insert.Parameters.AddWithValue("severity", severity);
                insert.Parameters.AddWithValue("transition", transition);
                insert.Parameters.AddWithValue("host", host);
                insert.Parameters.AddWithValue("summary", summary);
                insert.Parameters.AddWithValue("starts_at", startsAt);
                insert.Parameters.AddWithValue("occurred_at", occurredAt);

                importedRows += await insert.ExecuteNonQueryAsync(cancellationToken);
            }

            await transaction.CommitAsync(cancellationToken);

            return new SqliteHistoryImportResult(
                sourceRows,
                importedRows,
                sourceRows - importedRows);
        }
    }

    private static SqliteConnection OpenSource(string sqlitePath)
    {
        if (string.IsNullOrWhiteSpace(sqlitePath))
            throw new ArgumentException("The SQLite database path is required.", nameof(sqlitePath));

        var fullPath = Path.GetFullPath(sqlitePath);
        if (!File.Exists(fullPath))
            throw new FileNotFoundException("The WPF incident database was not found.", fullPath);

        var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = fullPath,
            Mode = SqliteOpenMode.ReadOnly,
            Cache = SqliteCacheMode.Private,
            Pooling = false
        }.ToString());

        return connection;
    }

    private static async Task ValidateSourceSchemaAsync(
        SqliteConnection connection,
        CancellationToken cancellationToken)
    {
        await connection.OpenAsync(cancellationToken);

        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT name
            FROM sqlite_master
            WHERE type = 'table' AND name = 'alert_events';
            """;

        var table = await command.ExecuteScalarAsync(cancellationToken) as string;
        if (!string.Equals(table, "alert_events", StringComparison.Ordinal))
        {
            throw new InvalidDataException(
                "The SQLite database does not contain the expected alert_events table.");
        }

        await using var columnsCommand = connection.CreateCommand();
        columnsCommand.CommandText = "PRAGMA table_info(alert_events);";
        await using var reader = await columnsCommand.ExecuteReaderAsync(cancellationToken);

        var columns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        while (await reader.ReadAsync(cancellationToken))
            columns.Add(reader.GetString(1));

        var required = new[]
        {
            "event_key", "fingerprint", "source", "title", "severity",
            "transition", "host", "summary", "starts_at", "occurred_at"
        };

        var missing = required.Where(column => !columns.Contains(column)).ToArray();
        if (missing.Length > 0)
        {
            throw new InvalidDataException(
                "The SQLite alert_events table is missing required columns: " +
                string.Join(", ", missing));
        }
    }

    private static string RequiredText(
        SqliteDataReader reader,
        int ordinal,
        string column,
        int maxLength)
    {
        if (reader.IsDBNull(ordinal))
            throw new InvalidDataException($"SQLite column '{column}' cannot be NULL.");

        var value = reader.GetString(ordinal);
        if (string.IsNullOrWhiteSpace(value) || value.Length > maxLength)
        {
            throw new InvalidDataException(
                $"SQLite column '{column}' must contain between 1 and {maxLength} characters.");
        }

        return value;
    }

    private static DateTimeOffset ParseTimestamp(
        SqliteDataReader reader,
        int ordinal,
        string column)
    {
        if (reader.IsDBNull(ordinal))
            throw new InvalidDataException($"SQLite timestamp '{column}' cannot be NULL.");

        var value = reader.GetString(ordinal);
        if (!DateTimeOffset.TryParse(
                value,
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out var timestamp))
        {
            throw new InvalidDataException(
                $"SQLite timestamp '{column}' has an invalid ISO-8601 value.");
        }

        return timestamp.ToUniversalTime();
    }
}
