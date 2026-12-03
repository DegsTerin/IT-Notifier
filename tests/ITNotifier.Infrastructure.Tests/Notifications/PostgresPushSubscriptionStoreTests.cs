using ITNotifier.Infrastructure.Database;
using ITNotifier.Infrastructure.Notifications;
using Npgsql;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Notifications;

[Collection("PostgreSQL integration")]
public sealed class PostgresPushSubscriptionStoreTests
{
    [Fact]
    public async Task Subscription_is_encrypted_scoped_to_owner_and_can_be_removed()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        await using var dataSource = NpgsqlDataSource.Create(connectionString!);
        await new PostgresDatabaseMigrator(dataSource).MigrateAsync(CancellationToken.None);
        await ResetDatabaseAsync(dataSource);

        var key = Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
        var store = new PostgresPushSubscriptionStore(dataSource, new PushSubscriptionCipher(key));
        const string endpoint = "https://fcm.googleapis.com/fcm/send/test-endpoint-token";
        const string p256dh = "BN8xVn7fR0k5Z6uL2c9Q3w1Y4a7D0e2F5h8J1m4P7s0V3x6A9c2E5g8K1n4Q7t0W3z6B9d2F5h8J1m4P7s0V3x6A9c2E5g8K1n4Q7t0W3z6B9d2F5h8J1m4P7s0V3x6A";
        const string auth = "test-auth-secret";

        await store.UpsertAsync("user-123", endpoint, p256dh, auth, CancellationToken.None);

        Assert.Equal(1, await store.CountAsync("user-123", CancellationToken.None));
        Assert.Equal(0, await store.CountAsync("user-456", CancellationToken.None));

        await using (var connection = await dataSource.OpenConnectionAsync())
        await using (var command = new NpgsqlCommand(
            """
            SELECT endpoint_ciphertext, p256dh_ciphertext, auth_ciphertext
            FROM push_subscriptions
            WHERE owner_id = 'user-123';
            """,
            connection))
        await using (var reader = await command.ExecuteReaderAsync())
        {
            Assert.True(await reader.ReadAsync());
            Assert.DoesNotContain(endpoint, reader.GetString(0));
            Assert.DoesNotContain(p256dh, reader.GetString(1));
            Assert.DoesNotContain(auth, reader.GetString(2));
        }

        Assert.True(await store.DeleteAsync("user-123", endpoint, CancellationToken.None));
        Assert.Equal(0, await store.CountAsync("user-123", CancellationToken.None));
    }

    private static async Task ResetDatabaseAsync(NpgsqlDataSource dataSource)
    {
        await using var connection = await dataSource.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(
            """
            DELETE FROM notification_deliveries;
            DELETE FROM notification_outbox;
            DELETE FROM push_subscriptions;
            DELETE FROM push_notification_preferences;
            """,
            connection);
        await command.ExecuteNonQueryAsync();
    }
}
