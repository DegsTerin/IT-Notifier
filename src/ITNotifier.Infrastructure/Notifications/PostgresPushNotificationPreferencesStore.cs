using Npgsql;

namespace ITNotifier.Infrastructure.Notifications;

/// <summary>
/// Reads and updates notification filters for one authenticated account.
/// Missing rows use the documented all-enabled defaults.
/// </summary>
public sealed class PostgresPushNotificationPreferencesStore(NpgsqlDataSource dataSource)
{
    public async Task<PushNotificationPreferences> GetAsync(
        string ownerId,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(ownerId);

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            SELECT critical_enabled, warning_enabled, information_enabled,
                   incident_recovery_enabled, source_health_enabled
            FROM push_notification_preferences
            WHERE owner_id = @owner;
            """,
            connection);
        command.Parameters.AddWithValue("owner", ownerId);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
            return new PushNotificationPreferences();

        return new PushNotificationPreferences(
            reader.GetBoolean(0),
            reader.GetBoolean(1),
            reader.GetBoolean(2),
            reader.GetBoolean(3),
            reader.GetBoolean(4));
    }

    public async Task SaveAsync(
        string ownerId,
        PushNotificationPreferences preferences,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(ownerId);
        ArgumentNullException.ThrowIfNull(preferences);

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO push_notification_preferences
                (owner_id, critical_enabled, warning_enabled, information_enabled,
                 incident_recovery_enabled, source_health_enabled, created_at, updated_at)
            VALUES
                (@owner, @critical, @warning, @information, @recovery, @source_health, now(), now())
            ON CONFLICT (owner_id) DO UPDATE SET
                critical_enabled = EXCLUDED.critical_enabled,
                warning_enabled = EXCLUDED.warning_enabled,
                information_enabled = EXCLUDED.information_enabled,
                incident_recovery_enabled = EXCLUDED.incident_recovery_enabled,
                source_health_enabled = EXCLUDED.source_health_enabled,
                updated_at = now();
            """,
            connection);
        command.Parameters.AddWithValue("owner", ownerId);
        command.Parameters.AddWithValue("critical", preferences.CriticalEnabled);
        command.Parameters.AddWithValue("warning", preferences.WarningEnabled);
        command.Parameters.AddWithValue("information", preferences.InformationEnabled);
        command.Parameters.AddWithValue("recovery", preferences.IncidentRecoveryEnabled);
        command.Parameters.AddWithValue("source_health", preferences.SourceHealthEnabled);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
