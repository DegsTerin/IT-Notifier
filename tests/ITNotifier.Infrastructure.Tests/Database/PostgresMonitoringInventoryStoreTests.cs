using ITNotifier.Application.Monitoring;
using ITNotifier.Infrastructure.Database;
using Npgsql;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Database;

[Collection("PostgreSQL integration")]
public sealed class PostgresMonitoringInventoryStoreTests
{
    [Fact]
    public async Task Unavailable_poll_updates_health_without_erasing_last_successful_inventory()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        await using var dataSource = NpgsqlDataSource.Create(connectionString!);
        var migrator = new PostgresDatabaseMigrator(dataSource);
        await migrator.MigrateAsync(CancellationToken.None);

        var store = new PostgresMonitoringInventoryStore(dataSource);
        var successfulAt = new DateTimeOffset(2026, 12, 3, 16, 0, 0, TimeSpan.Zero);
        var environments = new[]
        {
            new MonitoredEnvironmentStatus(
                "Windows 11 - Notebook",
                2,
                2,
                [new MonitoredServiceStatus("Windows Exporter", 1, 1, true)])
        };

        await store.SaveAsync(
            new MonitoringInventorySnapshot(true, successfulAt, successfulAt, null, environments),
            CancellationToken.None);

        var failedAt = successfulAt.AddSeconds(15);
        await store.SaveAsync(
            MonitoringInventorySnapshot.Unavailable(failedAt, "Simulated Prometheus outage"),
            CancellationToken.None);

        await using var connection = await dataSource.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(
            """
            SELECT is_available, last_attempt_at, last_success_at, last_error, payload::text
            FROM monitoring_inventory_state
            WHERE id = 1;
            """,
            connection);
        await using var reader = await command.ExecuteReaderAsync();
        Assert.True(await reader.ReadAsync());

        Assert.False(reader.GetBoolean(0));
        Assert.Equal(failedAt, reader.GetFieldValue<DateTimeOffset>(1));
        Assert.Equal(successfulAt, reader.GetFieldValue<DateTimeOffset>(2));
        Assert.Equal("Simulated Prometheus outage", reader.GetString(3));
        Assert.Contains("Windows 11 - Notebook", reader.GetString(4));
    }
}
