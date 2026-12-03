using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using ITNotifier.Application.Alerts;
using ITNotifier.Domain.Alerts;
using Npgsql;
using NpgsqlTypes;

namespace ITNotifier.Infrastructure.Database;

/// <summary>
/// Persists lifecycle state, source health transitions and alert transitions
/// in one PostgreSQL transaction.
/// </summary>
public sealed class PostgresAlertSnapshotProcessor(
    NpgsqlDataSource dataSource,
    AlertLifecycleProcessor lifecycleProcessor) : IAlertSnapshotProcessor
{
    private const long ProcessingLockKey = 0x49544E4F54494659;
    private static readonly JsonSerializerOptions JsonOptions = CreateJsonOptions();

    public async Task<AlertStateSnapshot> ApplyAsync(
        IReadOnlyList<AlertSourceSnapshot> snapshots,
        DateTimeOffset occurredAt,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(snapshots);
        if (occurredAt == default)
            throw new ArgumentOutOfRangeException(nameof(occurredAt));

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(
            IsolationLevel.ReadCommitted,
            cancellationToken);

        await AcquireProcessingLockAsync(connection, transaction, cancellationToken);
        var previousState = await ReadStateAsync(connection, transaction, cancellationToken);
        var previousSourceStatuses = await ReadSourceStatusesAsync(
            connection,
            transaction,
            cancellationToken);

        var result = lifecycleProcessor.Apply(previousState, snapshots, occurredAt);
        var sourceHealthChanges = CreateSourceHealthChanges(
            previousSourceStatuses,
            snapshots,
            occurredAt);

        await SaveStateAsync(connection, transaction, result.State, cancellationToken);
        await SaveSourceStatusesAsync(connection, transaction, snapshots, occurredAt, cancellationToken);

        foreach (var transition in result.Snapshot.Changes)
            await InsertTransitionAsync(connection, transaction, transition, cancellationToken);

        foreach (var sourceChange in sourceHealthChanges)
        {
            await InsertSourceHealthEventAsync(connection, transaction, sourceChange, cancellationToken);
            await InsertSourceNotificationAsync(connection, transaction, sourceChange, cancellationToken);
        }

        foreach (var alertChange in result.Snapshot.Changes)
            await InsertAlertNotificationAsync(connection, transaction, alertChange, cancellationToken);

        await transaction.CommitAsync(cancellationToken);

        return result.Snapshot with { SourceHealthChanges = sourceHealthChanges };
    }

    private static async Task AcquireProcessingLockAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "SELECT pg_advisory_xact_lock(@lock_key);",
            connection,
            transaction);
        command.Parameters.AddWithValue("lock_key", ProcessingLockKey);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task<AlertProcessingState> ReadStateAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "SELECT payload::text FROM alert_processing_state WHERE id = 1 FOR UPDATE;",
            connection,
            transaction);
        var payload = await command.ExecuteScalarAsync(cancellationToken) as string;
        if (string.IsNullOrWhiteSpace(payload))
        {
            throw new InvalidOperationException(
                "The IT-Notifier database schema is not initialised. Apply the PostgreSQL migrations first.");
        }

        var persisted = JsonSerializer.Deserialize<PersistedState>(payload, JsonOptions)
            ?? throw new InvalidDataException("The persisted alert-processing state is invalid.");

        return new AlertProcessingState(
            persisted.SourceAlerts ?? [],
            new HashSet<string>(
                persisted.BaselinedSources ?? [],
                StringComparer.OrdinalIgnoreCase));
    }

    private static async Task<IReadOnlyDictionary<string, PreviousSourceStatus>> ReadSourceStatusesAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT source_name, is_available, last_success_at
            FROM monitoring_source_states
            FOR UPDATE;
            """,
            connection,
            transaction);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        var statuses = new Dictionary<string, PreviousSourceStatus>(StringComparer.OrdinalIgnoreCase);
        while (await reader.ReadAsync(cancellationToken))
        {
            statuses[reader.GetString(0)] = new PreviousSourceStatus(
                reader.GetBoolean(1),
                reader.IsDBNull(2) ? null : reader.GetFieldValue<DateTimeOffset>(2));
        }

        return statuses;
    }

    private static IReadOnlyList<SourceHealthEvent> CreateSourceHealthChanges(
        IReadOnlyDictionary<string, PreviousSourceStatus> previousStatuses,
        IReadOnlyList<AlertSourceSnapshot> snapshots,
        DateTimeOffset occurredAt)
    {
        var changes = new List<SourceHealthEvent>();

        foreach (var snapshot in snapshots)
        {
            if (!previousStatuses.TryGetValue(snapshot.Name, out var previous))
                continue;

            string? transition = null;
            if (previous.IsAvailable && !snapshot.IsAvailable)
                transition = "Unavailable";
            else if (!previous.IsAvailable &&
                     snapshot.IsAvailable &&
                     previous.LastSuccessAt.HasValue)
                transition = "Recovered";

            if (transition is null)
                continue;

            var recovered = transition == "Recovered";
            var message = recovered
                ? $"{snapshot.Name} monitoring source recovered."
                : $"{snapshot.Name} monitoring source became unavailable.";

            changes.Add(new SourceHealthEvent(
                CreateSourceEventKey(snapshot.Name, transition, occurredAt),
                snapshot.Name,
                transition,
                recovered ? AlertSeverity.Information : AlertSeverity.Warning,
                message,
                occurredAt));
        }

        return changes;
    }

    private static string CreateSourceEventKey(
        string source,
        string transition,
        DateTimeOffset occurredAt)
    {
        var identity = $"{source}|{transition}|{occurredAt.UtcDateTime.Ticks}";
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(identity));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static async Task SaveStateAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        AlertProcessingState state,
        CancellationToken cancellationToken)
    {
        var persisted = new PersistedState(
            state.SourceAlerts.ToArray(),
            state.BaselinedSources.ToArray());
        var payload = JsonSerializer.Serialize(persisted, JsonOptions);

        await using var command = new NpgsqlCommand(
            """
            UPDATE alert_processing_state
            SET payload = @payload, updated_at = now()
            WHERE id = 1;
            """,
            connection,
            transaction);
        command.Parameters.Add(new NpgsqlParameter("payload", NpgsqlDbType.Jsonb)
        {
            Value = payload
        });

        var affected = await command.ExecuteNonQueryAsync(cancellationToken);
        if (affected != 1)
            throw new InvalidOperationException("The alert-processing state row is missing.");
    }

    private static async Task SaveSourceStatusesAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        IReadOnlyList<AlertSourceSnapshot> snapshots,
        DateTimeOffset attemptedAt,
        CancellationToken cancellationToken)
    {
        foreach (var source in snapshots)
        {
            await using var command = new NpgsqlCommand(
                """
                INSERT INTO monitoring_source_states
                    (source_name, is_available, last_attempt_at, last_success_at, last_error, updated_at)
                VALUES
                    (@source_name, @is_available, @last_attempt_at,
                     CASE WHEN @is_available THEN @last_attempt_at ELSE NULL END,
                     @last_error, now())
                ON CONFLICT (source_name) DO UPDATE SET
                    is_available = EXCLUDED.is_available,
                    last_attempt_at = EXCLUDED.last_attempt_at,
                    last_success_at = CASE
                        WHEN EXCLUDED.is_available THEN EXCLUDED.last_attempt_at
                        ELSE monitoring_source_states.last_success_at
                    END,
                    last_error = EXCLUDED.last_error,
                    updated_at = now();
                """,
                connection,
                transaction);

            command.Parameters.AddWithValue("source_name", source.Name);
            command.Parameters.AddWithValue("is_available", source.IsAvailable);
            command.Parameters.AddWithValue("last_attempt_at", attemptedAt.ToUniversalTime());
            command.Parameters.Add(new NpgsqlParameter("last_error", NpgsqlDbType.Text)
            {
                Value = (object?)source.Error ?? DBNull.Value
            });
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
    }

    private static async Task InsertTransitionAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        AlertEvent alert,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO incident_transitions
                (event_key, fingerprint, source, title, severity, transition, host, summary, starts_at, occurred_at)
            VALUES
                (@event_key, @fingerprint, @source, @title, @severity, @transition, @host, @summary, @starts_at, @occurred_at)
            ON CONFLICT (event_key) DO NOTHING;
            """,
            connection,
            transaction);

        command.Parameters.AddWithValue("event_key", alert.EventKey);
        command.Parameters.AddWithValue("fingerprint", alert.Fingerprint);
        command.Parameters.AddWithValue("source", alert.Source);
        command.Parameters.AddWithValue("title", alert.Title);
        command.Parameters.AddWithValue("severity", alert.Severity.ToString());
        command.Parameters.AddWithValue("transition", alert.Transition);
        command.Parameters.AddWithValue("host", alert.Host);
        command.Parameters.AddWithValue("summary", alert.Summary);
        command.Parameters.AddWithValue("starts_at", alert.StartsAt.ToUniversalTime());
        command.Parameters.AddWithValue("occurred_at", alert.OccurredAt.ToUniversalTime());
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task InsertSourceHealthEventAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        SourceHealthEvent sourceEvent,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO source_health_events
                (event_key, source_name, transition, severity, message, occurred_at)
            VALUES
                (@event_key, @source_name, @transition, @severity, @message, @occurred_at)
            ON CONFLICT (event_key) DO NOTHING;
            """,
            connection,
            transaction);

        command.Parameters.AddWithValue("event_key", sourceEvent.EventKey);
        command.Parameters.AddWithValue("source_name", sourceEvent.Source);
        command.Parameters.AddWithValue("transition", sourceEvent.Transition);
        command.Parameters.AddWithValue("severity", sourceEvent.Severity.ToString());
        command.Parameters.AddWithValue("message", sourceEvent.Message);
        command.Parameters.AddWithValue("occurred_at", sourceEvent.OccurredAt.ToUniversalTime());
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task InsertAlertNotificationAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        AlertEvent alert,
        CancellationToken cancellationToken)
    {
        var eventType = alert.Transition switch
        {
            "Firing" => "IncidentFiring",
            "Escalated" => "IncidentEscalated",
            "Resolved" => "IncidentResolved",
            _ => null
        };

        if (eventType is null)
            return;

        var action = alert.Transition switch
        {
            "Firing" => "firing",
            "Escalated" => "escalated",
            "Resolved" => "recovered",
            _ => alert.Transition.ToLowerInvariant()
        };
        var title = $"{alert.Severity} alert {action}: {alert.Title}";
        var body = string.Join(" ", new[] { alert.Host, alert.Summary }
            .Where(value => !string.IsNullOrWhiteSpace(value)));

        await InsertOutboxAsync(
            connection,
            transaction,
            alert.EventKey,
            eventType,
            alert.Severity.ToString(),
            title,
            body,
            alert.OccurredAt,
            cancellationToken);
    }

    private static async Task InsertSourceNotificationAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        SourceHealthEvent sourceEvent,
        CancellationToken cancellationToken)
    {
        var recovered = sourceEvent.Transition == "Recovered";
        await InsertOutboxAsync(
            connection,
            transaction,
            sourceEvent.EventKey,
            recovered ? "SourceRecovered" : "SourceUnavailable",
            sourceEvent.Severity.ToString(),
            recovered
                ? $"Monitoring source recovered: {sourceEvent.Source}"
                : $"Monitoring source unavailable: {sourceEvent.Source}",
            sourceEvent.Message,
            sourceEvent.OccurredAt,
            cancellationToken);
    }

    private static async Task InsertOutboxAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        string eventKey,
        string eventType,
        string severity,
        string title,
        string body,
        DateTimeOffset occurredAt,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO notification_outbox
                (outbox_id, event_key, event_type, severity, title, body, target_url, occurred_at)
            VALUES
                (@id, @event_key, @event_type, @severity, @title, @body, @target_url, @occurred_at)
            ON CONFLICT (event_key) DO NOTHING;
            """,
            connection,
            transaction);

        command.Parameters.AddWithValue("id", Guid.NewGuid());
        command.Parameters.AddWithValue("event_key", eventKey);
        command.Parameters.AddWithValue("event_type", eventType);
        command.Parameters.AddWithValue("severity", severity);
        command.Parameters.AddWithValue("title", title.Length > 180 ? title[..180] : title);
        command.Parameters.AddWithValue("body", body.Length > 500 ? body[..500] : body);
        command.Parameters.AddWithValue("target_url", "/IT-Notifier/");
        command.Parameters.AddWithValue("occurred_at", occurredAt.ToUniversalTime());
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static JsonSerializerOptions CreateJsonOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        options.Converters.Add(new JsonStringEnumConverter());
        return options;
    }

    private sealed record PreviousSourceStatus(
        bool IsAvailable,
        DateTimeOffset? LastSuccessAt);

    private sealed record PersistedState(
        SourceAlertRecord[]? SourceAlerts,
        string[]? BaselinedSources);
}
