using ITNotifier.Domain.Alerts;
using ITNotifier.Infrastructure.Database;
using Npgsql;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Database;

[Collection("PostgreSQL integration")]
public sealed class PostgresAlertSnapshotProcessorTests
{
    [Fact]
    public async Task Persists_state_and_transitions_atomically_and_serialises_concurrent_processing()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        await using var dataSource = NpgsqlDataSource.Create(connectionString!);
        var migrator = new PostgresDatabaseMigrator(dataSource);
        await migrator.MigrateAsync(CancellationToken.None);
        await ResetDatabaseAsync(dataSource);

        var processor = new PostgresAlertSnapshotProcessor(dataSource, new AlertLifecycleProcessor());
        var baselineAt = new DateTimeOffset(2026, 12, 3, 15, 0, 0, TimeSpan.Zero);
        var firingAt = baselineAt.AddSeconds(15);

        var baseline = await processor.ApplyAsync(
            [Available("Prometheus")],
            baselineAt,
            CancellationToken.None);
        Assert.Empty(baseline.Changes);
        var baselineSourceStatus = await ReadSourceStatusAsync(dataSource);
        Assert.True(baselineSourceStatus.IsAvailable);
        Assert.Equal(baselineAt, baselineSourceStatus.LastSuccessAt);

        var alert = new MonitorAlert(
            "postgres-integration-alert",
            "HostDown",
            AlertSeverity.Critical,
            "Firing",
            "integration-host",
            "Integration test alert",
            firingAt,
            "Prometheus",
            false);
        var firingSnapshot = new[] { Available("Prometheus", alert) };

        var concurrentResults = await Task.WhenAll(
            processor.ApplyAsync(firingSnapshot, firingAt, CancellationToken.None),
            processor.ApplyAsync(firingSnapshot, firingAt, CancellationToken.None));

        Assert.Equal(1, concurrentResults.Sum(result =>
            result.Changes.Count(change => change.Transition == "Firing")));
        Assert.All(concurrentResults, result => Assert.Single(result.ActiveAlerts));

        var outage = await processor.ApplyAsync(
            [Unavailable("Prometheus")],
            firingAt.AddSeconds(15),
            CancellationToken.None);
        Assert.Single(outage.ActiveAlerts);
        Assert.Empty(outage.Changes);
        var outageSourceStatus = await ReadSourceStatusAsync(dataSource);
        Assert.False(outageSourceStatus.IsAvailable);
        Assert.Equal(firingAt, outageSourceStatus.LastSuccessAt);
        Assert.Equal("Simulated source outage", outageSourceStatus.LastError);

        var recovery = await processor.ApplyAsync(
            [Available("Prometheus")],
            firingAt.AddSeconds(30),
            CancellationToken.None);
        Assert.Empty(recovery.ActiveAlerts);
        Assert.Equal("Resolved", Assert.Single(recovery.Changes).Transition);
        var recoveredSourceStatus = await ReadSourceStatusAsync(dataSource);
        Assert.True(recoveredSourceStatus.IsAvailable);
        Assert.Equal(firingAt.AddSeconds(30), recoveredSourceStatus.LastSuccessAt);

        var transitionCount = await CountTransitionsAsync(dataSource);
        Assert.Equal(2, transitionCount);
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

        await using var delete = new NpgsqlCommand("DELETE FROM incident_transitions;", connection);
        await delete.ExecuteNonQueryAsync();
    }

    private static async Task<SourceStatus> ReadSourceStatusAsync(NpgsqlDataSource dataSource)
    {
        await using var connection = await dataSource.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(
            """
            SELECT is_available, last_success_at, last_error
            FROM monitoring_source_states
            WHERE source_name = 'Prometheus';
            """,
            connection);
        await using var reader = await command.ExecuteReaderAsync();
        Assert.True(await reader.ReadAsync());

        return new SourceStatus(
            reader.GetBoolean(0),
            reader.IsDBNull(1) ? null : reader.GetFieldValue<DateTimeOffset>(1),
            reader.IsDBNull(2) ? null : reader.GetString(2));
    }

    private static async Task<int> CountTransitionsAsync(NpgsqlDataSource dataSource)
    {
        await using var connection = await dataSource.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(
            "SELECT count(*)::int FROM incident_transitions;",
            connection);
        return (int)(await command.ExecuteScalarAsync())!;
    }

    private sealed record SourceStatus(bool IsAvailable, DateTimeOffset? LastSuccessAt, string? LastError);

    private static AlertSourceSnapshot Available(string source, params MonitorAlert[] alerts) =>
        new(source, true, alerts, null);

    private static AlertSourceSnapshot Unavailable(string source) =>
        new(source, false, [], "Simulated source outage");
}
