using ITNotifier.Infrastructure.Database;
using ITNotifier.Infrastructure.Notifications;
using Npgsql;
using WebPush;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Notifications;

[Collection("PostgreSQL integration")]
public sealed class PostgresWebPushDispatcherTests
{
    [Fact]
    public async Task Outbox_event_creates_and_completes_a_distinct_delivery_for_each_device()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        await using var dataSource = NpgsqlDataSource.Create(connectionString!);
        await new PostgresDatabaseMigrator(dataSource).MigrateAsync(CancellationToken.None);
        await ResetDatabaseAsync(dataSource);

        var encryptionKey = Convert.ToBase64String(
            System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
        var cipher = new PushSubscriptionCipher(encryptionKey);
        var subscriptions = new PostgresPushSubscriptionStore(dataSource, cipher);

        await subscriptions.UpsertAsync(
            "user-123",
            "https://fcm.googleapis.com/fcm/send/device-one",
            "device-one-p256dh",
            "device-one-auth",
            CancellationToken.None);
        await subscriptions.UpsertAsync(
            "user-123",
            "https://fcm.googleapis.com/fcm/send/device-two",
            "device-two-p256dh",
            "device-two-auth",
            CancellationToken.None);

        const string eventKey = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        await using (var connection = await dataSource.OpenConnectionAsync())
        await using (var command = new NpgsqlCommand(
            """
            INSERT INTO notification_outbox
                (outbox_id, event_key, event_type, severity, title, body, target_url, occurred_at)
            VALUES
                (@id, @event_key, 'IncidentFiring', 'Critical',
                 'Critical alert firing: HostDown', 'integration-host is unavailable',
                 '/IT-Notifier/', now());
            """,
            connection))
        {
            command.Parameters.AddWithValue("id", Guid.NewGuid());
            command.Parameters.AddWithValue("event_key", eventKey);
            await command.ExecuteNonQueryAsync();
        }

        var vapidKeys = VapidHelper.GenerateVapidKeys();
        var configuration = new WebPushConfiguration(
            vapidKeys.PublicKey,
            vapidKeys.PrivateKey,
            "mailto:it-notifier@example.com",
            encryptionKey);
        var client = new RecordingWebPushClient();
        var dispatcher = new PostgresWebPushDispatcher(dataSource, cipher, configuration, client);

        var processed = await dispatcher.DispatchBatchAsync(10, CancellationToken.None);

        Assert.Equal(2, processed);
        Assert.Equal(2, client.SendCount);
        Assert.All(client.Payloads, payload => Assert.Contains(eventKey, payload));

        await using (var connection = await dataSource.OpenConnectionAsync())
        await using (var command = new NpgsqlCommand(
            """
            SELECT count(*)::int,
                   count(*) FILTER (WHERE completed_at IS NOT NULL)::int
            FROM notification_deliveries;
            """,
            connection))
        await using (var reader = await command.ExecuteReaderAsync())
        {
            Assert.True(await reader.ReadAsync());
            Assert.Equal(2, reader.GetInt32(0));
            Assert.Equal(2, reader.GetInt32(1));
        }

        await using (var connection = await dataSource.OpenConnectionAsync())
        await using (var command = new NpgsqlCommand(
            "SELECT dispatched_at IS NOT NULL FROM notification_outbox WHERE event_key = @key;",
            connection))
        {
            command.Parameters.AddWithValue("key", eventKey);
            Assert.Equal(true, await command.ExecuteScalarAsync());
        }
    }

    [Fact]
    public async Task Outbox_expansion_respects_severity_recovery_and_source_health_preferences()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        await using var dataSource = NpgsqlDataSource.Create(connectionString!);
        await new PostgresDatabaseMigrator(dataSource).MigrateAsync(CancellationToken.None);
        await ResetDatabaseAsync(dataSource);

        var encryptionKey = Convert.ToBase64String(
            System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
        var cipher = new PushSubscriptionCipher(encryptionKey);
        var subscriptions = new PostgresPushSubscriptionStore(dataSource, cipher);
        await subscriptions.UpsertAsync(
            "user-123",
            "https://fcm.googleapis.com/fcm/send/preferences-device",
            "device-p256dh",
            "device-auth",
            CancellationToken.None);

        var preferenceStore = new PostgresPushNotificationPreferencesStore(dataSource);
        await preferenceStore.SaveAsync(
            "user-123",
            new PushNotificationPreferences(
                CriticalEnabled: false,
                WarningEnabled: true,
                InformationEnabled: true,
                IncidentRecoveryEnabled: false,
                SourceHealthEnabled: false),
            CancellationToken.None);

        await InsertOutboxEventAsync(dataSource,
            "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            "IncidentFiring", "Critical");
        await InsertOutboxEventAsync(dataSource,
            "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
            "IncidentResolved", "Information");
        await InsertOutboxEventAsync(dataSource,
            "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
            "SourceUnavailable", "Warning");

        var vapidKeys = VapidHelper.GenerateVapidKeys();
        var configuration = new WebPushConfiguration(
            vapidKeys.PublicKey,
            vapidKeys.PrivateKey,
            "mailto:it-notifier@example.com",
            encryptionKey);
        var client = new RecordingWebPushClient();
        var dispatcher = new PostgresWebPushDispatcher(dataSource, cipher, configuration, client);

        var processed = await dispatcher.DispatchBatchAsync(10, CancellationToken.None);

        Assert.Equal(0, processed);
        Assert.Equal(0, client.SendCount);

        await using var connection = await dataSource.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(
            """
            SELECT
                (SELECT count(*)::int FROM notification_deliveries),
                (SELECT count(*)::int FROM notification_outbox WHERE dispatched_at IS NOT NULL);
            """,
            connection);
        await using var reader = await command.ExecuteReaderAsync();
        Assert.True(await reader.ReadAsync());
        Assert.Equal(0, reader.GetInt32(0));
        Assert.Equal(3, reader.GetInt32(1));
    }

    private static async Task InsertOutboxEventAsync(
        NpgsqlDataSource dataSource,
        string eventKey,
        string eventType,
        string severity)
    {
        await using var connection = await dataSource.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO notification_outbox
                (outbox_id, event_key, event_type, severity, title, body, target_url, occurred_at)
            VALUES
                (@id, @event_key, @event_type, @severity, 'Test notification',
                 'Test message', '/IT-Notifier/', now());
            """,
            connection);
        command.Parameters.AddWithValue("id", Guid.NewGuid());
        command.Parameters.AddWithValue("event_key", eventKey);
        command.Parameters.AddWithValue("event_type", eventType);
        command.Parameters.AddWithValue("severity", severity);
        await command.ExecuteNonQueryAsync();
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

    private sealed class RecordingWebPushClient : IWebPushClient
    {
        public int SendCount { get; private set; }
        public List<string> Payloads { get; } = [];

        public void SetGcmApiKey(string gcmApiKey) => throw new NotSupportedException();
        public void SetVapidDetails(VapidDetails vapidDetails) => throw new NotSupportedException();
        public void SetVapidDetails(string subject, string publicKey, string privateKey) =>
            throw new NotSupportedException();

        public HttpRequestMessage GenerateRequestDetails(
            PushSubscription subscription,
            string payload,
            Dictionary<string, object>? options = null) =>
            throw new NotSupportedException();

        public void SendNotification(
            PushSubscription subscription,
            string? payload = null,
            Dictionary<string, object>? options = null) =>
            throw new NotSupportedException();

        public void SendNotification(
            PushSubscription subscription,
            string payload,
            VapidDetails vapidDetails) =>
            throw new NotSupportedException();

        public void SendNotification(
            PushSubscription subscription,
            string payload,
            string gcmApiKey) =>
            throw new NotSupportedException();

        public Task SendNotificationAsync(
            PushSubscription subscription,
            string? payload = null,
            Dictionary<string, object>? options = null,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public Task SendNotificationAsync(
            PushSubscription subscription,
            string payload,
            VapidDetails vapidDetails,
            CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            SendCount++;
            Payloads.Add(payload);
            return Task.CompletedTask;
        }

        public Task SendNotificationAsync(
            PushSubscription subscription,
            string payload,
            string gcmApiKey,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public void Dispose() { }
    }
}
