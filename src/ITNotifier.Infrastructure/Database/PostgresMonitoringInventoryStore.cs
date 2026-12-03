using System.Text.Json;
using System.Text.Json.Serialization;
using ITNotifier.Application.Monitoring;
using Npgsql;

namespace ITNotifier.Infrastructure.Database;

/// <summary>
/// Stores Prometheus target inventory without discarding the last successful
/// payload when a later inventory poll fails.
/// </summary>
public sealed class PostgresMonitoringInventoryStore(NpgsqlDataSource dataSource)
    : IMonitoringInventoryStore
{
    private static readonly JsonSerializerOptions JsonOptions = CreateJsonOptions();

    public async Task SaveAsync(
        MonitoringInventorySnapshot snapshot,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(snapshot);

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (snapshot.IsAvailable)
        {
            var payload = JsonSerializer.Serialize(snapshot.Environments, JsonOptions);
            await using var command = new NpgsqlCommand(
                """
                UPDATE monitoring_inventory_state
                SET is_available = true,
                    last_attempt_at = @attempted_at,
                    last_success_at = @successful_at,
                    last_error = @last_error,
                    payload = @payload::jsonb,
                    updated_at = now()
                WHERE id = 1;
                """,
                connection,
                transaction);
            command.Parameters.AddWithValue("attempted_at", snapshot.LastAttemptAt);
            command.Parameters.AddWithValue("successful_at", snapshot.LastSuccessAt ?? snapshot.LastAttemptAt);
            command.Parameters.AddWithValue("last_error", (object?)snapshot.LastError ?? DBNull.Value);
            command.Parameters.AddWithValue("payload", payload);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
        else
        {
            await using var command = new NpgsqlCommand(
                """
                UPDATE monitoring_inventory_state
                SET is_available = false,
                    last_attempt_at = @attempted_at,
                    last_error = @last_error,
                    updated_at = now()
                WHERE id = 1;
                """,
                connection,
                transaction);
            command.Parameters.AddWithValue("attempted_at", snapshot.LastAttemptAt);
            command.Parameters.AddWithValue("last_error", (object?)snapshot.LastError ?? DBNull.Value);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
    }

    private static JsonSerializerOptions CreateJsonOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        options.Converters.Add(new JsonStringEnumConverter());
        return options;
    }
}
