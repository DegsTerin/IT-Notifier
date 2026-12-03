using System.Data;
using System.Text.Json;
using System.Text.Json.Serialization;
using ITNotifier.Application.Monitoring;
using ITNotifier.Domain.Alerts;
using Npgsql;

namespace ITNotifier.Infrastructure.Database;

/// <summary>
/// Reads dashboard state from one repeatable-read PostgreSQL snapshot.
/// </summary>
public sealed class PostgresMonitoringReadRepository(NpgsqlDataSource dataSource)
    : IMonitoringReadRepository
{
    private static readonly JsonSerializerOptions JsonOptions = CreateJsonOptions();

    public async Task<MonitoringDashboardSnapshot> GetSnapshotAsync(
        int recentEventLimit,
        CancellationToken cancellationToken)
    {
        if (recentEventLimit is < 1 or > 200)
            throw new ArgumentOutOfRangeException(nameof(recentEventLimit));

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(
            IsolationLevel.RepeatableRead,
            cancellationToken);

        var activeAlerts = await ReadActiveAlertsAsync(connection, transaction, cancellationToken);
        var sources = await ReadSourcesAsync(connection, transaction, cancellationToken);
        var inventory = await ReadInventoryAsync(connection, transaction, cancellationToken);
        var recentEvents = await ReadRecentEventsAsync(
            connection,
            transaction,
            recentEventLimit,
            cancellationToken);
        var recentSourceEvents = await ReadRecentSourceEventsAsync(
            connection,
            transaction,
            recentEventLimit,
            cancellationToken);
        var eventsToday = await CountEventsTodayAsync(connection, transaction, cancellationToken);

        await transaction.CommitAsync(cancellationToken);

        var metrics = new MonitoringMetrics(
            activeAlerts.Count,
            activeAlerts.Count(alert => alert.Severity == AlertSeverity.Critical && !alert.IsSuppressed),
            activeAlerts.Count(alert => alert.Severity == AlertSeverity.Warning && !alert.IsSuppressed),
            activeAlerts.Count(alert => alert.Severity == AlertSeverity.Information && !alert.IsSuppressed),
            eventsToday);

        return new MonitoringDashboardSnapshot(
            DateTimeOffset.UtcNow,
            DetermineOverallHealth(sources, activeAlerts),
            metrics,
            sources,
            inventory,
            activeAlerts,
            recentEvents,
            recentSourceEvents);
    }

    public async Task<IReadOnlyList<AlertEvent>> GetIncidentHistoryAsync(
        int limit,
        int offset,
        CancellationToken cancellationToken)
    {
        if (limit is < 1 or > 201)
            throw new ArgumentOutOfRangeException(nameof(limit));
        if (offset is < 0 or > 1_000_000)
            throw new ArgumentOutOfRangeException(nameof(offset));

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            SELECT event_key, fingerprint, source, title, severity, transition,
                   host, summary, starts_at, occurred_at
            FROM incident_transitions
            ORDER BY occurred_at DESC, event_key DESC
            LIMIT @limit OFFSET @offset;
            """,
            connection);
        command.Parameters.AddWithValue("limit", limit);
        command.Parameters.AddWithValue("offset", offset);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var events = new List<AlertEvent>();
        while (await reader.ReadAsync(cancellationToken))
        {
            var severityText = reader.GetString(4);
            var severity = Enum.TryParse<AlertSeverity>(severityText, true, out var parsed)
                ? parsed
                : AlertSeverity.Warning;

            events.Add(new AlertEvent(
                reader.GetString(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetString(3),
                severity,
                reader.GetString(5),
                reader.GetString(6),
                reader.GetString(7),
                reader.GetFieldValue<DateTimeOffset>(8),
                reader.GetFieldValue<DateTimeOffset>(9)));
        }

        return events;
    }

    private static async Task<IReadOnlyList<MonitorAlert>> ReadActiveAlertsAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "SELECT payload::text FROM alert_processing_state WHERE id = 1;",
            connection,
            transaction);
        var payload = await command.ExecuteScalarAsync(cancellationToken) as string;
        if (string.IsNullOrWhiteSpace(payload))
            return [];

        var persisted = JsonSerializer.Deserialize<PersistedState>(payload, JsonOptions);
        if (persisted?.SourceAlerts is null || persisted.SourceAlerts.Length == 0)
            return [];

        return Aggregate(persisted.SourceAlerts.Select(record => record.Alert));
    }

    private static async Task<IReadOnlyList<MonitoringSourceStatus>> ReadSourcesAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT source_name, is_available, last_attempt_at, last_success_at, last_error
            FROM monitoring_source_states
            ORDER BY source_name;
            """,
            connection,
            transaction);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        var sources = new List<MonitoringSourceStatus>();
        while (await reader.ReadAsync(cancellationToken))
        {
            sources.Add(new MonitoringSourceStatus(
                reader.GetString(0),
                reader.GetBoolean(1),
                reader.GetFieldValue<DateTimeOffset>(2),
                reader.IsDBNull(3) ? null : reader.GetFieldValue<DateTimeOffset>(3),
                reader.IsDBNull(4) ? null : reader.GetString(4)));
        }

        return sources;
    }

    private static async Task<MonitoringInventorySnapshot> ReadInventoryAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT is_available, last_attempt_at, last_success_at, last_error, payload::text
            FROM monitoring_inventory_state
            WHERE id = 1;
            """,
            connection,
            transaction);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        if (!await reader.ReadAsync(cancellationToken))
        {
            return MonitoringInventorySnapshot.Unavailable(
                DateTimeOffset.UtcNow,
                "No Prometheus inventory poll has been recorded.");
        }

        var payload = reader.GetString(4);
        var environments = JsonSerializer.Deserialize<MonitoredEnvironmentStatus[]>(payload, JsonOptions)
            ?? [];

        return new MonitoringInventorySnapshot(
            reader.GetBoolean(0),
            reader.GetFieldValue<DateTimeOffset>(1),
            reader.IsDBNull(2) ? null : reader.GetFieldValue<DateTimeOffset>(2),
            reader.IsDBNull(3) ? null : reader.GetString(3),
            environments);
    }

    private static async Task<IReadOnlyList<AlertEvent>> ReadRecentEventsAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        int limit,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT event_key, fingerprint, source, title, severity, transition,
                   host, summary, starts_at, occurred_at
            FROM incident_transitions
            ORDER BY occurred_at DESC, event_key DESC
            LIMIT @limit;
            """,
            connection,
            transaction);
        command.Parameters.AddWithValue("limit", limit);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var events = new List<AlertEvent>();
        while (await reader.ReadAsync(cancellationToken))
        {
            var severityText = reader.GetString(4);
            var severity = Enum.TryParse<AlertSeverity>(severityText, true, out var parsed)
                ? parsed
                : AlertSeverity.Warning;

            events.Add(new AlertEvent(
                reader.GetString(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetString(3),
                severity,
                reader.GetString(5),
                reader.GetString(6),
                reader.GetString(7),
                reader.GetFieldValue<DateTimeOffset>(8),
                reader.GetFieldValue<DateTimeOffset>(9)));
        }

        return events;
    }

    private static async Task<IReadOnlyList<SourceHealthEvent>> ReadRecentSourceEventsAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        int limit,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT event_key, source_name, transition, severity, message, occurred_at
            FROM source_health_events
            ORDER BY occurred_at DESC, event_key DESC
            LIMIT @limit;
            """,
            connection,
            transaction);
        command.Parameters.AddWithValue("limit", limit);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var events = new List<SourceHealthEvent>();
        while (await reader.ReadAsync(cancellationToken))
        {
            var severityText = reader.GetString(3);
            var severity = Enum.TryParse<AlertSeverity>(severityText, true, out var parsed)
                ? parsed
                : AlertSeverity.Warning;

            events.Add(new SourceHealthEvent(
                reader.GetString(0),
                reader.GetString(1),
                reader.GetString(2),
                severity,
                reader.GetString(4),
                reader.GetFieldValue<DateTimeOffset>(5)));
        }

        return events;
    }

    private static async Task<int> CountEventsTodayAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        CancellationToken cancellationToken)
    {
        var utcMidnight = new DateTimeOffset(
            DateTimeOffset.UtcNow.UtcDateTime.Date,
            TimeSpan.Zero);

        await using var command = new NpgsqlCommand(
            "SELECT count(*)::int FROM incident_transitions WHERE occurred_at >= @utc_midnight AND occurred_at < @next_utc_midnight;",
            connection,
            transaction);
        command.Parameters.AddWithValue("utc_midnight", utcMidnight);
        command.Parameters.AddWithValue("next_utc_midnight", utcMidnight.AddDays(1));
        return (int)(await command.ExecuteScalarAsync(cancellationToken))!;
    }

    private static IReadOnlyList<MonitorAlert> Aggregate(IEnumerable<MonitorAlert> alerts) =>
        alerts
            .GroupBy(alert => alert.Fingerprint, StringComparer.Ordinal)
            .Select(group =>
            {
                var preferred = group
                    .OrderByDescending(alert => SeverityRank(alert.Severity))
                    .ThenByDescending(alert => StateRank(alert.State))
                    .First();

                return preferred with
                {
                    Source = string.Join(
                        " + ",
                        group.Select(alert => alert.Source)
                            .Distinct(StringComparer.OrdinalIgnoreCase)
                            .OrderBy(source => source, StringComparer.OrdinalIgnoreCase)),
                    IsSuppressed = group.All(alert => alert.IsSuppressed)
                };
            })
            .OrderByDescending(alert => SeverityRank(alert.Severity))
            .ThenBy(alert => alert.Title, StringComparer.OrdinalIgnoreCase)
            .ToArray();

    private static string DetermineOverallHealth(
        IReadOnlyList<MonitoringSourceStatus> sources,
        IReadOnlyList<MonitorAlert> alerts)
    {
        if (sources.Count == 0)
            return "UNKNOWN";
        if (sources.All(source => !source.IsAvailable))
            return "UNAVAILABLE";
        if (alerts.Any(alert => alert.Severity == AlertSeverity.Critical && !alert.IsSuppressed))
            return "CRITICAL";
        if (sources.Any(source => !source.IsAvailable) ||
            alerts.Any(alert => alert.Severity == AlertSeverity.Warning && !alert.IsSuppressed))
            return "DEGRADED";

        return "HEALTHY";
    }

    private static int SeverityRank(AlertSeverity severity) => severity switch
    {
        AlertSeverity.Critical => 3,
        AlertSeverity.Warning => 2,
        _ => 1
    };

    private static int StateRank(string state) => state switch
    {
        "Firing" => 2,
        "Pending" => 1,
        _ => 0
    };

    private static JsonSerializerOptions CreateJsonOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        options.Converters.Add(new JsonStringEnumConverter());
        return options;
    }

    private sealed record PersistedState(
        SourceAlertRecord[]? SourceAlerts,
        string[]? BaselinedSources);
}
