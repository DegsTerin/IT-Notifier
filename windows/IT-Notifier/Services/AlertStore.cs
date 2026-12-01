using System.IO;

using System.Globalization;
using ITNotifier.Models;
using Microsoft.Data.Sqlite;

namespace ITNotifier.Services;

public sealed class AlertStore
{
    private readonly string _connectionString;
    private readonly int _retentionDays;

    public string DatabasePath { get; }

    public AlertStore(int retentionDays, string? databasePath = null)
    {
        _retentionDays = Math.Clamp(retentionDays, 1, 3650);
        if (string.IsNullOrWhiteSpace(databasePath))
        {
            var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var directory = Path.Combine(localAppData, "IT-Notifier");
            var legacyDirectory = Path.Combine(localAppData, "Infra-Notifier");
            Directory.CreateDirectory(directory);

            var currentDatabasePath = Path.Combine(directory, "events.db");
            var legacyDatabasePath = Path.Combine(legacyDirectory, "events.db");
            DatabasePath = ResolveDatabasePath(currentDatabasePath, legacyDatabasePath);
        }
        else
        {
            DatabasePath = Path.GetFullPath(databasePath);
            var directory = Path.GetDirectoryName(DatabasePath)
                ?? throw new ArgumentException("The database path must include a directory.", nameof(databasePath));
            Directory.CreateDirectory(directory);
        }
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = DatabasePath,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Shared
        }.ToString();

        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            PRAGMA journal_mode=WAL;
            PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS source_alerts (
                source TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                title TEXT NOT NULL,
                severity TEXT NOT NULL,
                state TEXT NOT NULL,
                host TEXT NOT NULL,
                summary TEXT NOT NULL,
                starts_at TEXT NOT NULL,
                suppressed INTEGER NOT NULL,
                PRIMARY KEY (source, fingerprint)
            );
            CREATE TABLE IF NOT EXISTS alert_events (
                event_key TEXT PRIMARY KEY,
                fingerprint TEXT NOT NULL,
                source TEXT NOT NULL,
                title TEXT NOT NULL,
                severity TEXT NOT NULL,
                transition TEXT NOT NULL,
                host TEXT NOT NULL,
                summary TEXT NOT NULL,
                starts_at TEXT NOT NULL,
                occurred_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS ix_alert_events_occurred_at
                ON alert_events (occurred_at DESC);
            CREATE TABLE IF NOT EXISTS app_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """;
        command.ExecuteNonQuery();
    }

    public AlertStateSnapshot ApplySnapshots(IReadOnlyList<AlertSourceSnapshot> snapshots)
    {
        using var connection = OpenConnection();
        using var transaction = connection.BeginTransaction();

        var previousRows = ReadSourceAlerts(connection, transaction);
        var previousTracked = Aggregate(previousRows.Where(alert =>
            ReadMeta(connection, transaction, BaselineMetaKey(alert.Source)) == "true"));

        var newlyBaselinedSources = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var snapshot in snapshots.Where(item => item.IsAvailable))
        {
            var baselineKey = BaselineMetaKey(snapshot.Name);
            if (ReadMeta(connection, transaction, baselineKey) != "true")
            {
                newlyBaselinedSources.Add(snapshot.Name);
                WriteMeta(connection, transaction, baselineKey, "true");
            }

            using (var delete = connection.CreateCommand())
            {
                delete.Transaction = transaction;
                delete.CommandText = "DELETE FROM source_alerts WHERE source = $source;";
                delete.Parameters.AddWithValue("$source", snapshot.Name);
                delete.ExecuteNonQuery();
            }

            foreach (var alert in snapshot.Alerts)
            {
                using var insert = connection.CreateCommand();
                insert.Transaction = transaction;
                insert.CommandText = """
                    INSERT INTO source_alerts
                    (source, fingerprint, title, severity, state, host, summary, starts_at, suppressed)
                    VALUES ($source, $fingerprint, $title, $severity, $state, $host, $summary, $starts, $suppressed);
                    """;
                insert.Parameters.AddWithValue("$source", snapshot.Name);
                insert.Parameters.AddWithValue("$fingerprint", alert.Fingerprint);
                insert.Parameters.AddWithValue("$title", alert.Title);
                insert.Parameters.AddWithValue("$severity", alert.Severity);
                insert.Parameters.AddWithValue("$state", alert.State);
                insert.Parameters.AddWithValue("$host", alert.Host);
                insert.Parameters.AddWithValue("$summary", alert.Summary);
                insert.Parameters.AddWithValue("$starts", alert.StartsAt.ToString("O", CultureInfo.InvariantCulture));
                insert.Parameters.AddWithValue("$suppressed", alert.IsSuppressed ? 1 : 0);
                insert.ExecuteNonQuery();
            }
        }

        var currentRows = ReadSourceAlerts(connection, transaction);
        var current = Aggregate(currentRows);
        var trackedCurrent = Aggregate(currentRows.Where(alert =>
            !newlyBaselinedSources.Contains(alert.Source) &&
            ReadMeta(connection, transaction, BaselineMetaKey(alert.Source)) == "true"));

        var changes = new List<AlertEvent>();
        var now = DateTimeOffset.UtcNow;

        foreach (var pair in trackedCurrent)
        {
            if (!previousTracked.TryGetValue(pair.Key, out var oldAlert))
            {
                var transition = pair.Value.State == "Pending" ? "Pending" : "Firing";
                if (!pair.Value.IsSuppressed)
                    changes.Add(CreateEvent(pair.Value, transition, now));
                continue;
            }

            if (SeverityRank(pair.Value.Severity) > SeverityRank(oldAlert.Severity))
                changes.Add(CreateEvent(pair.Value, "Escalated", now));
            else if (oldAlert.State == "Pending" && pair.Value.State == "Firing")
                changes.Add(CreateEvent(pair.Value, "Firing", now));
        }

        foreach (var pair in previousTracked)
        {
            if (!trackedCurrent.ContainsKey(pair.Key))
                changes.Add(CreateEvent(pair.Value, "Resolved", now));
        }

        foreach (var change in changes)
            InsertEvent(connection, transaction, change);

        var cutoff = DateTimeOffset.UtcNow.AddDays(-_retentionDays);
        using (var prune = connection.CreateCommand())
        {
            prune.Transaction = transaction;
            prune.CommandText = "DELETE FROM alert_events WHERE occurred_at < $cutoff;";
            prune.Parameters.AddWithValue("$cutoff", cutoff.ToString("O", CultureInfo.InvariantCulture));
            prune.ExecuteNonQuery();
        }

        transaction.Commit();
        return new AlertStateSnapshot(
            current.Values.OrderByDescending(alert => SeverityRank(alert.Severity))
                .ThenBy(alert => alert.Host, StringComparer.OrdinalIgnoreCase).ToArray(),
            changes);
    }

    public IReadOnlyList<AlertEvent> GetRecent(int limit = 300)
    {
        using var connection = OpenConnection();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT event_key, fingerprint, source, title, severity, transition,
                   host, summary, starts_at, occurred_at
            FROM alert_events
            ORDER BY occurred_at DESC
            LIMIT $limit;
            """;
        command.Parameters.AddWithValue("$limit", Math.Clamp(limit, 1, 1000));

        using var reader = command.ExecuteReader();
        var events = new List<AlertEvent>();
        while (reader.Read())
        {
            events.Add(new AlertEvent(
                reader.GetString(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.GetString(4),
                reader.GetString(5),
                reader.GetString(6),
                reader.GetString(7),
                DateTimeOffset.Parse(reader.GetString(8), CultureInfo.InvariantCulture),
                DateTimeOffset.Parse(reader.GetString(9), CultureInfo.InvariantCulture)));
        }

        return events;
    }

    private static string ResolveDatabasePath(string currentPath, string legacyPath)
    {
        if (File.Exists(currentPath) || !File.Exists(legacyPath))
            return currentPath;

        var migrationPath = currentPath + ".migration";
        try
        {
            if (File.Exists(migrationPath))
                File.Delete(migrationPath);

            using (var source = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = legacyPath,
                Mode = SqliteOpenMode.ReadOnly
            }.ToString()))
            using (var destination = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = migrationPath,
                Mode = SqliteOpenMode.ReadWriteCreate
            }.ToString()))
            {
                source.Open();
                destination.Open();
                source.BackupDatabase(destination);
            }

            File.Move(migrationPath, currentPath, overwrite: false);
            return currentPath;
        }
        catch (Exception ex) when (ex is SqliteException or IOException or UnauthorizedAccessException)
        {
            try
            {
                if (File.Exists(migrationPath))
                    File.Delete(migrationPath);
            }
            catch (Exception cleanupException) when (
                cleanupException is IOException or UnauthorizedAccessException)
            {
                System.Diagnostics.Debug.WriteLine(
                    "Could not clean up the temporary IT-Notifier database migration file: " +
                    cleanupException.Message);
            }

            System.Diagnostics.Debug.WriteLine(
                "Could not migrate the legacy IT-Notifier incident database; continuing with the existing database: " +
                ex.Message);
            return legacyPath;
        }
    }

    private SqliteConnection OpenConnection()
    {
        var connection = new SqliteConnection(_connectionString);
        connection.Open();
        return connection;
    }

    private static List<MonitorAlert> ReadSourceAlerts(SqliteConnection connection, SqliteTransaction transaction)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            SELECT source, fingerprint, title, severity, state, host, summary, starts_at, suppressed
            FROM source_alerts;
            """;

        using var reader = command.ExecuteReader();
        var alerts = new List<MonitorAlert>();
        while (reader.Read())
        {
            alerts.Add(new MonitorAlert(
                reader.GetString(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.GetString(4),
                reader.GetString(5),
                reader.GetString(6),
                DateTimeOffset.Parse(reader.GetString(7), CultureInfo.InvariantCulture),
                reader.GetString(0),
                reader.GetInt32(8) != 0));
        }

        return alerts;
    }

    private static Dictionary<string, MonitorAlert> Aggregate(IEnumerable<MonitorAlert> alerts) =>
        alerts.GroupBy(alert => alert.Fingerprint, StringComparer.Ordinal)
            .ToDictionary(
                group => group.Key,
                group =>
                {
                    var preferred = group
                        .OrderByDescending(alert => SeverityRank(alert.Severity))
                        .ThenByDescending(alert => StateRank(alert.State))
                        .First();

                    return preferred with
                    {
                        Source = string.Join(" + ", group.Select(alert => alert.Source)
                            .Distinct(StringComparer.OrdinalIgnoreCase)
                            .OrderBy(source => source, StringComparer.OrdinalIgnoreCase)),
                        IsSuppressed = group.All(alert => alert.IsSuppressed)
                    };
                },
                StringComparer.Ordinal);

    private static int SeverityRank(string severity) => severity.ToLowerInvariant() switch
    {
        "critical" => 3,
        "warning" => 2,
        _ => 1
    };

    private static int StateRank(string state) => state switch
    {
        "Firing" => 2,
        "Pending" => 1,
        _ => 0
    };

    private static AlertEvent CreateEvent(MonitorAlert alert, string transition, DateTimeOffset occurredAt) =>
        new(
            Guid.NewGuid().ToString("N"),
            alert.Fingerprint,
            alert.Source,
            alert.Title,
            alert.Severity,
            transition,
            alert.Host,
            alert.Summary,
            alert.StartsAt,
            occurredAt);

    private static void InsertEvent(
        SqliteConnection connection,
        SqliteTransaction transaction,
        AlertEvent alert)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            INSERT INTO alert_events
            (event_key, fingerprint, source, title, severity, transition, host, summary, starts_at, occurred_at)
            VALUES ($key, $fingerprint, $source, $title, $severity, $transition, $host, $summary, $starts, $occurred);
            """;
        command.Parameters.AddWithValue("$key", alert.EventKey);
        command.Parameters.AddWithValue("$fingerprint", alert.Fingerprint);
        command.Parameters.AddWithValue("$source", alert.Source);
        command.Parameters.AddWithValue("$title", alert.Title);
        command.Parameters.AddWithValue("$severity", alert.Severity);
        command.Parameters.AddWithValue("$transition", alert.Transition);
        command.Parameters.AddWithValue("$host", alert.Host);
        command.Parameters.AddWithValue("$summary", alert.Summary);
        command.Parameters.AddWithValue("$starts", alert.StartsAt.ToString("O", CultureInfo.InvariantCulture));
        command.Parameters.AddWithValue("$occurred", alert.OccurredAt.ToString("O", CultureInfo.InvariantCulture));
        command.ExecuteNonQuery();
    }

    private static string BaselineMetaKey(string source) =>
        "baseline_initialised:" + source.Trim().ToLowerInvariant();

    private static string? ReadMeta(SqliteConnection connection, SqliteTransaction transaction, string key)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "SELECT value FROM app_meta WHERE key = $key;";
        command.Parameters.AddWithValue("$key", key);
        return command.ExecuteScalar() as string;
    }

    private static void WriteMeta(SqliteConnection connection, SqliteTransaction transaction, string key, string value)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            INSERT INTO app_meta (key, value) VALUES ($key, $value)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value;
            """;
        command.Parameters.AddWithValue("$key", key);
        command.Parameters.AddWithValue("$value", value);
        command.ExecuteNonQuery();
    }
}
