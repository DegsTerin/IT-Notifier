using ITNotifier.Application.Monitoring;
using ITNotifier.Domain.Alerts;
using ITNotifier.Infrastructure.Database;
using Npgsql;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Database;

[Collection("PostgreSQL integration")]
public sealed class PostgresMonitoringReadRepositoryTests
{
    [Fact]
    public async Task Returns_consistent_dashboard_metrics_alerts_sources_inventory_and_recent_events()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        await using var dataSource = NpgsqlDataSource.Create(connectionString!);
        await new PostgresDatabaseMigrator(dataSource).MigrateAsync(CancellationToken.None);
        await ResetDatabaseAsync(dataSource);

        var processor = new PostgresAlertSnapshotProcessor(dataSource, new AlertLifecycleProcessor());
        var baselineAt = DateTimeOffset.UtcNow.AddMinutes(-2);
        var occurredAt = DateTimeOffset.UtcNow;

        await processor.ApplyAsync(
            [Available("Prometheus"), Available("Grafana")],
            baselineAt,
            CancellationToken.None);

        var firingSnapshots = new[]
        {
            Available("Prometheus", Alert(
                "shared-critical-alert",
                AlertSeverity.Warning,
                "Prometheus")),
            Available("Grafana", Alert(
                "shared-critical-alert",
                AlertSeverity.Critical,
                "Grafana"))
        };
        await processor.ApplyAsync(firingSnapshots, occurredAt, CancellationToken.None);

        await processor.ApplyAsync(
            [Available("Prometheus"), Unavailable("Grafana")],
            occurredAt.AddSeconds(15),
            CancellationToken.None);
        await processor.ApplyAsync(
            firingSnapshots,
            occurredAt.AddSeconds(30),
            CancellationToken.None);

        var inventoryAt = occurredAt.AddSeconds(35);
        var inventoryStore = new PostgresMonitoringInventoryStore(dataSource);
        await inventoryStore.SaveAsync(
            new MonitoringInventorySnapshot(
                true,
                inventoryAt,
                inventoryAt,
                null,
                [
                    new MonitoredEnvironmentStatus(
                        "Windows 11 - Notebook",
                        2,
                        1,
                        [new MonitoredServiceStatus("Windows Exporter", 1, 1, true)])
                ]),
            CancellationToken.None);

        var repository = new PostgresMonitoringReadRepository(dataSource);
        var snapshot = await repository.GetSnapshotAsync(20, CancellationToken.None);

        Assert.Equal("CRITICAL", snapshot.OverallHealth);
        Assert.Equal(1, snapshot.Metrics.ActiveAlertCount);
        Assert.Equal(1, snapshot.Metrics.CriticalAlertCount);
        Assert.Equal(0, snapshot.Metrics.WarningAlertCount);
        Assert.Equal(1, snapshot.Metrics.EventsToday);

        var activeAlert = Assert.Single(snapshot.ActiveAlerts);
        Assert.Equal("shared-critical-alert", activeAlert.Fingerprint);
        Assert.Equal(AlertSeverity.Critical, activeAlert.Severity);
        Assert.Equal("Grafana + Prometheus", activeAlert.Source);

        Assert.Equal(2, snapshot.Sources.Count);
        Assert.All(snapshot.Sources, source => Assert.True(source.IsAvailable));
        Assert.True(snapshot.Inventory.IsAvailable);
        Assert.Equal(1, snapshot.Inventory.TotalCount);
        Assert.Equal("Windows 11 - Notebook", Assert.Single(snapshot.Inventory.Environments).Name);

        var recentEvent = Assert.Single(snapshot.RecentEvents);
        Assert.Equal("Firing", recentEvent.Transition);
        Assert.Equal(AlertSeverity.Critical, recentEvent.Severity);

        Assert.Equal(2, snapshot.RecentSourceEvents.Count);
        Assert.Equal("Recovered", snapshot.RecentSourceEvents[0].Transition);
        Assert.Equal("Unavailable", snapshot.RecentSourceEvents[1].Transition);
        Assert.Equal("Grafana", snapshot.RecentSourceEvents[0].Source);
    }

    [Fact]
    public async Task Returns_incident_history_in_stable_pages_without_skipping_rows()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        await using var dataSource = NpgsqlDataSource.Create(connectionString!);
        await new PostgresDatabaseMigrator(dataSource).MigrateAsync(CancellationToken.None);
        await ResetDatabaseAsync(dataSource);

        var occurredAt = DateTimeOffset.UtcNow;
        await using (var connection = await dataSource.OpenConnectionAsync())
        {
            for (var index = 0; index < 3; index++)
            {
                await using var insert = new NpgsqlCommand(
                    """
                    INSERT INTO incident_transitions
                        (event_key, fingerprint, source, title, severity, transition,
                         host, summary, starts_at, occurred_at)
                    VALUES
                        (@event_key, @fingerprint, 'Prometheus', 'HostDown', 'Critical',
                         'Firing', 'history-host', 'History pagination test',
                         @starts_at, @occurred_at);
                    """,
                    connection);
                insert.Parameters.AddWithValue("event_key", $"history-page-event-{index}");
                insert.Parameters.AddWithValue("fingerprint", $"history-page-fingerprint-{index}");
                insert.Parameters.AddWithValue("starts_at", occurredAt.AddMinutes(-10));
                insert.Parameters.AddWithValue("occurred_at", occurredAt.AddMinutes(-index));
                await insert.ExecuteNonQueryAsync();
            }
        }

        var repository = new PostgresMonitoringReadRepository(dataSource);
        var firstPage = await repository.GetIncidentHistoryAsync(2, 0, CancellationToken.None);
        var secondPage = await repository.GetIncidentHistoryAsync(2, 2, CancellationToken.None);

        Assert.Equal(2, firstPage.Count);
        Assert.Single(secondPage);
        Assert.Equal("history-page-event-0", firstPage[0].EventKey);
        Assert.Equal("history-page-event-1", firstPage[1].EventKey);
        Assert.Equal("history-page-event-2", secondPage[0].EventKey);
    }

    private static async Task ResetDatabaseAsync(NpgsqlDataSource dataSource)
    {
        await using var connection = await dataSource.OpenConnectionAsync();

        await using (var update = new NpgsqlCommand(
            """
            UPDATE alert_processing_state
            SET payload = CAST(@payload AS jsonb), updated_at = now()
            WHERE id = 1;
            """,
            connection))
        {
            update.Parameters.AddWithValue("payload", """{"sourceAlerts":[],"baselinedSources":[]}""");
            await update.ExecuteNonQueryAsync();
        }

        await using (var deleteEvents = new NpgsqlCommand(
            "DELETE FROM incident_transitions;",
            connection))
        {
            await deleteEvents.ExecuteNonQueryAsync();
        }

        await using (var deleteSourceEvents = new NpgsqlCommand(
            "DELETE FROM source_health_events;",
            connection))
        {
            await deleteSourceEvents.ExecuteNonQueryAsync();
        }

        await using var deleteSources = new NpgsqlCommand(
            "DELETE FROM monitoring_source_states;",
            connection);
        await deleteSources.ExecuteNonQueryAsync();

        await using var resetInventory = new NpgsqlCommand(
            """
            UPDATE monitoring_inventory_state
            SET is_available = false,
                last_attempt_at = now(),
                last_success_at = NULL,
                last_error = NULL,
                payload = '{"environments":[]}'::jsonb,
                updated_at = now()
            WHERE id = 1;
            """,
            connection);
        await resetInventory.ExecuteNonQueryAsync();
    }

    private static AlertSourceSnapshot Available(string source, params MonitorAlert[] alerts) =>
        new(source, true, alerts, null);

    private static AlertSourceSnapshot Unavailable(string source) =>
        new(source, false, [], "Simulated source outage");

    private static MonitorAlert Alert(string fingerprint, AlertSeverity severity, string source) =>
        new(
            fingerprint,
            "HostDown",
            severity,
            "Firing",
            "integration-host",
            "Integration test alert",
            DateTimeOffset.UtcNow,
            source,
            false);
}
