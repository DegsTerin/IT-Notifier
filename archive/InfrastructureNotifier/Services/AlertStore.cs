using InfrastructureNotifier.Models;
using Microsoft.Data.Sqlite;

namespace InfrastructureNotifier.Services;

public sealed class AlertStore
{
    private readonly string _connectionString;

    public AlertStore()
    {
        var directory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "InfrastructureNotifier");

        Directory.CreateDirectory(directory);
        var databasePath = Path.Combine(directory, "events.db");
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadWriteCreate
        }.ToString();

        using var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE IF NOT EXISTS alert_events (
                event_key TEXT PRIMARY KEY,
                source TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                title TEXT NOT NULL,
                severity TEXT NOT NULL,
                state TEXT NOT NULL,
                host TEXT NOT NULL,
                summary TEXT NOT NULL,
                starts_at TEXT NOT NULL,
                received_at TEXT NOT NULL
            );
            """;
        command.ExecuteNonQuery();
    }

    public bool TryAdd(AlertEvent alert)
    {
        using var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT OR IGNORE INTO alert_events
            (event_key, source, fingerprint, title, severity, state, host, summary, starts_at, received_at)
            VALUES ($key, $source, $fingerprint, $title, $severity, $state, $host, $summary, $starts, $received);
            """;
        command.Parameters.AddWithValue("$key", alert.EventKey);
        command.Parameters.AddWithValue("$source", alert.Source);
        command.Parameters.AddWithValue("$fingerprint", alert.Fingerprint);
        command.Parameters.AddWithValue("$title", alert.Title);
        command.Parameters.AddWithValue("$severity", alert.Severity);
        command.Parameters.AddWithValue("$state", alert.State);
        command.Parameters.AddWithValue("$host", alert.Host);
        command.Parameters.AddWithValue("$summary", alert.Summary);
        command.Parameters.AddWithValue("$starts", alert.StartsAt.ToString("O"));
        command.Parameters.AddWithValue("$received", alert.ReceivedAt.ToString("O"));
        return command.ExecuteNonQuery() == 1;
    }

    public IReadOnlyList<AlertEvent> GetRecent(int limit = 200)
    {
        using var connection = new SqliteConnection(_connectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT event_key, source, fingerprint, title, severity, state, host, summary, starts_at, received_at
            FROM alert_events ORDER BY received_at DESC LIMIT $limit;
            """;
        command.Parameters.AddWithValue("$limit", Math.Clamp(limit, 1, 1000));

        using var reader = command.ExecuteReader();
        var events = new List<AlertEvent>();
        while (reader.Read())
        {
            events.Add(new AlertEvent(
                reader.GetString(0), reader.GetString(1), reader.GetString(2),
                reader.GetString(3), reader.GetString(4), reader.GetString(5),
                reader.GetString(6), reader.GetString(7),
                DateTimeOffset.Parse(reader.GetString(8)),
                DateTimeOffset.Parse(reader.GetString(9))));
        }
        return events;
    }
}
