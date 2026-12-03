using ITNotifier.Domain.Alerts;
using Microsoft.Data.Sqlite;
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
        Assert.Empty(baseline.SourceHealthChanges ?? []);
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
        var unavailableEvent = Assert.Single(outage.SourceHealthChanges ?? []);
        Assert.Equal("Unavailable", unavailableEvent.Transition);
        Assert.Equal(AlertSeverity.Warning, unavailableEvent.Severity);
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
        var recoveredEvent = Assert.Single(recovery.SourceHealthChanges ?? []);
        Assert.Equal("Recovered", recoveredEvent.Transition);
        Assert.Equal(AlertSeverity.Information, recoveredEvent.Severity);
        var recoveredSourceStatus = await ReadSourceStatusAsync(dataSource);
        Assert.True(recoveredSourceStatus.IsAvailable);
        Assert.Equal(firingAt.AddSeconds(30), recoveredSourceStatus.LastSuccessAt);

        var transitionCount = await CountTransitionsAsync(dataSource);
        Assert.Equal(2, transitionCount);
        Assert.Equal(2, await CountSourceHealthEventsAsync(dataSource));
        Assert.Equal(4, await CountNotificationOutboxAsync(dataSource));
    }

    [Fact]
    public async Task Initial_source_failure_and_first_success_are_baselined_without_transition_events()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        await using var dataSource = NpgsqlDataSource.Create(connectionString!);
        await new PostgresDatabaseMigrator(dataSource).MigrateAsync(CancellationToken.None);
        await ResetDatabaseAsync(dataSource);

        var processor = new PostgresAlertSnapshotProcessor(dataSource, new AlertLifecycleProcessor());
        var attemptedAt = new DateTimeOffset(2026, 12, 3, 17, 0, 0, TimeSpan.Zero);

        var initialFailure = await processor.ApplyAsync(
            [Unavailable("Grafana")],
            attemptedAt,
            CancellationToken.None);
        Assert.Empty(initialFailure.SourceHealthChanges ?? []);

        var firstSuccess = await processor.ApplyAsync(
            [Available("Grafana")],
            attemptedAt.AddSeconds(15),
            CancellationToken.None);
        Assert.Empty(firstSuccess.SourceHealthChanges ?? []);

        var laterFailure = await processor.ApplyAsync(
            [Unavailable("Grafana")],
            attemptedAt.AddSeconds(30),
            CancellationToken.None);
        Assert.Equal("Unavailable", Assert.Single(laterFailure.SourceHealthChanges ?? []).Transition);

        var recovery = await processor.ApplyAsync(
            [Available("Grafana")],
            attemptedAt.AddSeconds(45),
            CancellationToken.None);
        Assert.Equal("Recovered", Assert.Single(recovery.SourceHealthChanges ?? []).Transition);
        Assert.Equal(2, await CountSourceHealthEventsAsync(dataSource));
        Assert.Equal(2, await CountNotificationOutboxAsync(dataSource));
    }

    [Fact]
    public async Task Imports_WPF_SQLite_history_idempotently_without_creating_notifications()
    {
        var connectionString = Environment.GetEnvironmentVariable("ITNOTIFIER_TEST_CONNECTION_STRING");
        Assert.False(string.IsNullOrWhiteSpace(connectionString));

        var sqlitePath = Path.Combine(Path.GetTempPath(), $"it-notifier-history-{Guid.NewGuid():N}.db");
        try
        {
            await using (var sqlite = new SqliteConnection(
                new SqliteConnectionStringBuilder
                {
                    DataSource = sqlitePath,
                    Mode = SqliteOpenMode.ReadWriteCreate,
                    Pooling = false
                }.ToString()))
            {
                await sqlite.OpenAsync();
                await using var create = sqlite.CreateCommand();
                create.CommandText = """
                    CREATE TABLE alert_events (
                        event_key TEXT PRIMARY KEY,
                        fingerprint TEXT NOT NULL,
                        source TEXT NOT NULL,
                        title TEXT NOT NULL,
                        severity TEXT NOT NULL,
                        transition TEXT NOT NULL,
                        host TEXT NOT NULL,
                        summary TEXT NOT NULL,
                        starts_at TEXT NOT NULL,
                        occurred_at TEXT NOT NULL
                    );
                    INSERT INTO alert_events VALUES
                    ('0123456789abcdef0123456789abcdef', 'fingerprint-a', 'Prometheus',
                     'HostDown', 'Critical', 'Firing', 'windows-host', 'Host is unavailable',
                     '2026-12-01T10:00:00.0000000+00:00', '2026-12-01T10:00:15.0000000+00:00'),
                    ('1123456789abcdef0123456789abcdef', 'fingerprint-a', 'Prometheus',
                     'HostDown', 'Critical', 'Resolved', 'windows-host', 'Host recovered',
                     '2026-12-01T10:00:00.0000000+00:00', '2026-12-01T10:05:15.0000000+00:00');
                    """;
                await create.ExecuteNonQueryAsync();
            }

            await using var dataSource = NpgsqlDataSource.Create(connectionString!);
            await new PostgresDatabaseMigrator(dataSource).MigrateAsync(CancellationToken.None);
            await ResetDatabaseAsync(dataSource);

            var importer = new SqliteIncidentHistoryImporter(dataSource);
            Assert.Equal(2, await importer.CountSourceEventsAsync(sqlitePath, CancellationToken.None));

            var firstImport = await importer.ImportAsync(sqlitePath, CancellationToken.None);
            Assert.Equal(2, firstImport.SourceRows);
            Assert.Equal(2, firstImport.ImportedRows);
            Assert.Equal(0, firstImport.ExistingRows);

            var secondImport = await importer.ImportAsync(sqlitePath, CancellationToken.None);
            Assert.Equal(2, secondImport.SourceRows);
            Assert.Equal(0, secondImport.ImportedRows);
            Assert.Equal(2, secondImport.ExistingRows);

            Assert.Equal(2, await CountTransitionsAsync(dataSource));
            Assert.Equal(0, await CountNotificationOutboxAsync(dataSource));

            await ResetDatabaseAsync(dataSource);
            await using (var sqlite = new SqliteConnection(
                new SqliteConnectionStringBuilder
                {
                    DataSource = sqlitePath,
                    Mode = SqliteOpenMode.ReadWrite,
                    Pooling = false
                }.ToString()))
            {
                await sqlite.OpenAsync();
                await using var corrupt = sqlite.CreateCommand();
                corrupt.CommandText = """
                    UPDATE alert_events
                    SET occurred_at = 'not-an-ISO-8601-timestamp'
                    WHERE event_key = '1123456789abcdef0123456789abcdef';
                    """;
                await corrupt.ExecuteNonQueryAsync();
            }

            await Assert.ThrowsAsync<InvalidDataException>(
                () => importer.ImportAsync(sqlitePath, CancellationToken.None));
            Assert.Equal(0, await CountTransitionsAsync(dataSource));
            Assert.Equal(0, await CountNotificationOutboxAsync(dataSource));
        }
        finally
        {
            if (File.Exists(sqlitePath))
                File.Delete(sqlitePath);
        }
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

        await using (var delete = new NpgsqlCommand("DELETE FROM incident_transitions;", connection))
            await delete.ExecuteNonQueryAsync();

        await using (var deleteDeliveries = new NpgsqlCommand("DELETE FROM notification_deliveries;", connection))
            await deleteDeliveries.ExecuteNonQueryAsync();

        await using (var deleteOutbox = new NpgsqlCommand("DELETE FROM notification_outbox;", connection))
            await deleteOutbox.ExecuteNonQueryAsync();

        await using (var deleteSubscriptions = new NpgsqlCommand("DELETE FROM push_subscriptions;", connection))
            await deleteSubscriptions.ExecuteNonQueryAsync();

        await using (var deletePreferences = new NpgsqlCommand("DELETE FROM push_notification_preferences;", connection))
            await deletePreferences.ExecuteNonQueryAsync();

        await using var deleteSourceEvents = new NpgsqlCommand("DELETE FROM source_health_events;", connection);
        await deleteSourceEvents.ExecuteNonQueryAsync();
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

    private static async Task<int> CountNotificationOutboxAsync(NpgsqlDataSource dataSource)
    {
        await using var connection = await dataSource.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(
            "SELECT count(*)::int FROM notification_outbox;",
            connection);
        return (int)(await command.ExecuteScalarAsync())!;
    }

    private static async Task<int> CountSourceHealthEventsAsync(NpgsqlDataSource dataSource)
    {
        await using var connection = await dataSource.OpenConnectionAsync();
        await using var command = new NpgsqlCommand(
            "SELECT count(*)::int FROM source_health_events;",
            connection);
        return (int)(await command.ExecuteScalarAsync())!;
    }

    private sealed record SourceStatus(bool IsAvailable, DateTimeOffset? LastSuccessAt, string? LastError);

    private static AlertSourceSnapshot Available(string source, params MonitorAlert[] alerts) =>
        new(source, true, alerts, null);

    private static AlertSourceSnapshot Unavailable(string source) =>
        new(source, false, [], "Simulated source outage");
}
