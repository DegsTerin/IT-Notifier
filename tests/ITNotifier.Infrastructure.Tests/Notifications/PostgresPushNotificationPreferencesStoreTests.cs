using ITNotifier.Infrastructure.Database;
using ITNotifier.Infrastructure.Notifications;
using Npgsql;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Notifications;

[Collection("PostgreSQL integration")]
public sealed class PostgresPushNotificationPreferencesStoreTests
{
    [Fact]
    public async Task Missing_preferences_default_to_enabled_and_saved_values_are_account_scoped()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        await using var dataSource = NpgsqlDataSource.Create(connectionString!);
        await new PostgresDatabaseMigrator(dataSource).MigrateAsync(CancellationToken.None);
        await ResetDatabaseAsync(dataSource);

        var store = new PostgresPushNotificationPreferencesStore(dataSource);
        var defaults = await store.GetAsync("user-123", CancellationToken.None);

        Assert.Equal(new PushNotificationPreferences(), defaults);

        var saved = new PushNotificationPreferences(
            CriticalEnabled: true,
            WarningEnabled: false,
            InformationEnabled: true,
            IncidentRecoveryEnabled: false,
            SourceHealthEnabled: false);
        await store.SaveAsync("user-123", saved, CancellationToken.None);

        Assert.Equal(saved, await store.GetAsync("user-123", CancellationToken.None));
        Assert.Equal(new PushNotificationPreferences(), await store.GetAsync("user-456", CancellationToken.None));
    }

    private static async Task ResetDatabaseAsync(NpgsqlDataSource dataSource)
    {
        await using var connection = await dataSource.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(
            "DELETE FROM push_notification_preferences;",
            connection);
        await command.ExecuteNonQueryAsync();
    }
}
