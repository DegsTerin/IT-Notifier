using ITNotifier.Models;
using ITNotifier.Services;
using Xunit;

namespace ITNotifier.Tests;

public sealed class AlertStoreTests : IDisposable
{
    private readonly string _testDirectory;
    private readonly AlertStore _store;

    public AlertStoreTests()
    {
        _testDirectory = Path.Combine(Path.GetTempPath(), "IT-Notifier.Tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_testDirectory);
        _store = new AlertStore(90, Path.Combine(_testDirectory, "events.db"));
    }

    [Fact]
    public void First_successful_snapshot_establishes_baseline_without_replaying_old_alerts()
    {
        var existingAlert = CreateAlert("Warning", "Prometheus");

        var first = _store.ApplySnapshots(
        [
            Available("Prometheus", existingAlert),
            Available("Grafana")
        ]);

        Assert.Single(first.ActiveAlerts);
        Assert.Empty(first.Changes);

        var second = _store.ApplySnapshots(
        [
            Available("Prometheus", existingAlert),
            Available("Grafana")
        ]);

        Assert.Single(second.ActiveAlerts);
        Assert.Empty(second.Changes);
        Assert.Empty(_store.GetRecent());
    }

    [Fact]
    public void Equivalent_alerts_are_deduplicated_and_escalation_and_recovery_are_recorded_once()
    {
        _store.ApplySnapshots(
        [
            Available("Prometheus", CreateAlert("Warning", "Prometheus")),
            Available("Grafana", CreateAlert("Warning", "Grafana"))
        ]);

        var escalated = _store.ApplySnapshots(
        [
            Available("Prometheus", CreateAlert("Critical", "Prometheus")),
            Available("Grafana", CreateAlert("Critical", "Grafana"))
        ]);

        Assert.Single(escalated.ActiveAlerts);
        var escalationEvent = Assert.Single(escalated.Changes);
        Assert.Equal("Escalated", escalationEvent.Transition);
        Assert.Equal("Critical", escalationEvent.Severity);

        var recovered = _store.ApplySnapshots(
        [
            Available("Prometheus"),
            Available("Grafana")
        ]);

        Assert.Empty(recovered.ActiveAlerts);
        var recoveryEvent = Assert.Single(recovered.Changes);
        Assert.Equal("Resolved", recoveryEvent.Transition);

        var history = _store.GetRecent();
        Assert.Equal(2, history.Count);
        Assert.Contains(history, item => item.Transition == "Escalated");
        Assert.Contains(history, item => item.Transition == "Resolved");
    }

    [Fact]
    public void Unavailable_source_keeps_last_known_alert_until_source_recovers()
    {
        _store.ApplySnapshots(
        [
            Available("Prometheus", CreateAlert("Critical", "Prometheus")),
            Available("Grafana", CreateAlert("Critical", "Grafana"))
        ]);

        var whileGrafanaIsUnavailable = _store.ApplySnapshots(
        [
            Available("Prometheus"),
            Unavailable("Grafana")
        ]);

        Assert.Single(whileGrafanaIsUnavailable.ActiveAlerts);
        Assert.Empty(whileGrafanaIsUnavailable.Changes);

        var afterGrafanaRecovers = _store.ApplySnapshots(
        [
            Available("Prometheus"),
            Available("Grafana")
        ]);

        Assert.Empty(afterGrafanaRecovers.ActiveAlerts);
        Assert.Equal("Resolved", Assert.Single(afterGrafanaRecovers.Changes).Transition);
    }

    [Fact]
    public void New_alert_after_initial_baseline_creates_one_firing_event_for_both_sources()
    {
        _store.ApplySnapshots(
        [
            Available("Prometheus"),
            Available("Grafana")
        ]);

        var result = _store.ApplySnapshots(
        [
            Available("Prometheus", CreateAlert("Warning", "Prometheus")),
            Available("Grafana", CreateAlert("Warning", "Grafana"))
        ]);

        Assert.Single(result.ActiveAlerts);
        Assert.Equal("Firing", Assert.Single(result.Changes).Transition);
    }

    [Fact]
    public void Different_services_and_environments_keep_independent_incident_lifecycles()
    {
        var wslNode = CreateServiceAlert(
            "node-exporter-down:Ubuntu 24.04 - WSL2:node:172.24.119.38:9100",
            "NodeExporterDown",
            "Ubuntu 24.04 - WSL2",
            "Node Exporter",
            "Prometheus");
        var windowsExporter = CreateServiceAlert(
            "windows-exporter-down:Windows 11 - Notebook:windows:192.168.1.20:9182",
            "WindowsExporterDown",
            "Windows 11 - Notebook",
            "Windows Exporter",
            "Prometheus");

        _store.ApplySnapshots([Available("Prometheus"), Available("Grafana")]);

        var bothFailed = _store.ApplySnapshots(
        [
            Available("Prometheus", wslNode, windowsExporter),
            Available("Grafana", wslNode with { Source = "Grafana" },
                windowsExporter with { Source = "Grafana" })
        ]);

        Assert.Equal(2, bothFailed.ActiveAlerts.Count);
        Assert.Equal(2, bothFailed.Changes.Count);
        Assert.All(bothFailed.Changes, item => Assert.Equal("Firing", item.Transition));

        var windowsRecovered = _store.ApplySnapshots(
        [
            Available("Prometheus", wslNode),
            Available("Grafana", wslNode with { Source = "Grafana" })
        ]);

        Assert.Single(windowsRecovered.ActiveAlerts);
        var windowsResolution = Assert.Single(windowsRecovered.Changes);
        Assert.Equal("Resolved", windowsResolution.Transition);
        Assert.Equal("WindowsExporterDown", windowsResolution.Title);
        Assert.Equal("Ubuntu 24.04 - WSL2", Assert.Single(windowsRecovered.ActiveAlerts).Host);

        var wslRecovered = _store.ApplySnapshots(
        [
            Available("Prometheus"),
            Available("Grafana")
        ]);

        Assert.Empty(wslRecovered.ActiveAlerts);
        var wslResolution = Assert.Single(wslRecovered.Changes);
        Assert.Equal("Resolved", wslResolution.Transition);
        Assert.Equal("NodeExporterDown", wslResolution.Title);
    }

    [Fact]
    public void PostgreSql_down_and_recovery_create_one_alert_and_one_resolution_event()
    {
        _store.ApplySnapshots([Available("PostgreSQL")]);

        var down = _store.ApplySnapshots(
        [
            Available("PostgreSQL", CreatePostgresAlert())
        ]);

        Assert.Single(down.ActiveAlerts);
        var firing = Assert.Single(down.Changes);
        Assert.Equal("Firing", firing.Transition);
        Assert.Equal("PostgreSQLDatabaseDown", firing.Title);
        Assert.Equal("Critical", firing.Severity);

        var stillDown = _store.ApplySnapshots(
        [
            Available("PostgreSQL", CreatePostgresAlert())
        ]);
        Assert.Empty(stillDown.Changes);
        Assert.Single(stillDown.ActiveAlerts);

        var recovered = _store.ApplySnapshots([Available("PostgreSQL")]);
        Assert.Empty(recovered.ActiveAlerts);
        Assert.Equal("Resolved", Assert.Single(recovered.Changes).Transition);
    }

    [Fact]
    public void PostgreSql_exporter_outage_and_recovery_create_one_alert_and_one_resolution_event()
    {
        _store.ApplySnapshots([Available("PostgreSQL Exporter")]);

        var exporterDown = _store.ApplySnapshots(
        [
            Available("PostgreSQL Exporter", CreatePostgresExporterAlert())
        ]);

        Assert.Single(exporterDown.ActiveAlerts);
        var firing = Assert.Single(exporterDown.Changes);
        Assert.Equal("Firing", firing.Transition);
        Assert.Equal("PostgreSQLExporterDown", firing.Title);
        Assert.Equal("Critical", firing.Severity);

        var stillDown = _store.ApplySnapshots(
        [
            Available("PostgreSQL Exporter", CreatePostgresExporterAlert())
        ]);
        Assert.Empty(stillDown.Changes);
        Assert.Single(stillDown.ActiveAlerts);

        var recovered = _store.ApplySnapshots([Available("PostgreSQL Exporter")]);
        Assert.Empty(recovered.ActiveAlerts);
        Assert.Equal("Resolved", Assert.Single(recovered.Changes).Transition);
    }


    [Fact]
    public void MySql_database_down_and_recovery_create_one_alert_and_one_resolution_event()
    {
        _store.ApplySnapshots([Available("MySQL")]);

        var down = _store.ApplySnapshots([Available("MySQL", CreateMySqlAlert())]);
        Assert.Single(down.ActiveAlerts);
        var firing = Assert.Single(down.Changes);
        Assert.Equal("Firing", firing.Transition);
        Assert.Equal("MySQLDatabaseDown", firing.Title);

        var stillDown = _store.ApplySnapshots([Available("MySQL", CreateMySqlAlert())]);
        Assert.Empty(stillDown.Changes);
        Assert.Single(stillDown.ActiveAlerts);

        var recovered = _store.ApplySnapshots([Available("MySQL")]);
        Assert.Empty(recovered.ActiveAlerts);
        Assert.Equal("Resolved", Assert.Single(recovered.Changes).Transition);
    }

    [Fact]
    public void MySql_exporter_down_and_recovery_create_one_alert_and_one_resolution_event()
    {
        _store.ApplySnapshots([Available("MySQL Exporter")]);

        var down = _store.ApplySnapshots([Available("MySQL Exporter", CreateMySqlExporterAlert())]);
        Assert.Single(down.ActiveAlerts);
        var firing = Assert.Single(down.Changes);
        Assert.Equal("Firing", firing.Transition);
        Assert.Equal("MySQLExporterDown", firing.Title);

        var stillDown = _store.ApplySnapshots([Available("MySQL Exporter", CreateMySqlExporterAlert())]);
        Assert.Empty(stillDown.Changes);
        Assert.Single(stillDown.ActiveAlerts);

        var recovered = _store.ApplySnapshots([Available("MySQL Exporter")]);
        Assert.Empty(recovered.ActiveAlerts);
        Assert.Equal("Resolved", Assert.Single(recovered.Changes).Transition);
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(_testDirectory, recursive: true);
        }
        catch (IOException)
        {
            // SQLite may briefly retain a file handle during test-runner shutdown.
        }
        catch (UnauthorizedAccessException)
        {
            // Do not fail an otherwise successful test for temporary-file cleanup.
        }
    }

    private static AlertSourceSnapshot Available(string source, params MonitorAlert[] alerts) =>
        new(source, true, alerts, null);

    private static AlertSourceSnapshot Unavailable(string source) =>
        new(source, false, [], "Simulated endpoint outage");

    private static MonitorAlert CreateServiceAlert(
        string fingerprint,
        string title,
        string host,
        string summary,
        string source) =>
        new(
            fingerprint,
            title,
            "Critical",
            "Firing",
            host,
            summary,
            DateTimeOffset.UtcNow,
            source,
            false);

    private static MonitorAlert CreateMySqlExporterAlert() =>
        new(
            "mysql-exporter-down:MySQL - Ubuntu 24.04 - WSL2:mysql:127.0.0.1:9104",
            "MySQLExporterDown",
            "Critical",
            "Firing",
            "MySQL - Ubuntu 24.04 - WSL2",
            "Prometheus cannot scrape the MySQL Exporter.",
            DateTimeOffset.UtcNow,
            "MySQL Exporter",
            false);

    private static MonitorAlert CreateMySqlAlert() =>
        new(
            "mysql-database-down:MySQL - Ubuntu 24.04 - WSL2:mysql:127.0.0.1:9104",
            "MySQLDatabaseDown",
            "Critical",
            "Firing",
            "MySQL - Ubuntu 24.04 - WSL2",
            "MySQL is not accepting connections (mysql_up = 0).",
            DateTimeOffset.UtcNow,
            "MySQL",
            false);

    private static MonitorAlert CreatePostgresExporterAlert() =>
        new(
            "postgres-exporter-down:172.24.112.1:9187",
            "PostgreSQLExporterDown",
            "Critical",
            "Firing",
            "PostgreSQL 18 - Ubuntu Server - Hyper-V",
            "Prometheus cannot scrape the PostgreSQL Exporter.",
            DateTimeOffset.UtcNow,
            "PostgreSQL Exporter",
            false);

    private static MonitorAlert CreatePostgresAlert() =>
        new(
            "postgres-database-down:172.24.112.1:9187",
            "PostgreSQLDatabaseDown",
            "Critical",
            "Firing",
            "172.24.112.1:9187",
            "PostgreSQL is not accepting connections (pg_up = 0).",
            DateTimeOffset.UtcNow,
            "PostgreSQL",
            false);

    private static MonitorAlert CreateAlert(string severity, string source) =>
        new(
            "windows-exporter-down",
            "WindowsExporterDown",
            severity,
            "Firing",
            "Windows 11 - Notebook",
            "Prometheus cannot scrape the configured Windows exporter.",
            DateTimeOffset.UtcNow,
            source,
            false);
}
