using System.Data;
using System.Text.Json;
using System.Text.Json.Serialization;
using ITNotifier.Application.Alerts;
using ITNotifier.Domain.Alerts;
using Npgsql;
using NpgsqlTypes;

namespace ITNotifier.Infrastructure.Database;

/// <summary>
/// Persists lifecycle state and emitted transitions in one PostgreSQL transaction.
/// A transaction-scoped advisory lock serialises processing across Worker replicas.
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
        var result = lifecycleProcessor.Apply(previousState, snapshots, occurredAt);

        await SaveStateAsync(connection, transaction, result.State, cancellationToken);
        await SaveSourceStatusesAsync(connection, transaction, snapshots, occurredAt, cancellationToken);
        foreach (var transition in result.Snapshot.Changes)
            await InsertTransitionAsync(connection, transaction, transition, cancellationToken);

        await transaction.CommitAsync(cancellationToken);
        return result.Snapshot;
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
