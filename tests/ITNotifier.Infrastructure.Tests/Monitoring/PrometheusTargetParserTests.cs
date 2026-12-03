using ITNotifier.Infrastructure.Monitoring;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Monitoring;

public sealed class PrometheusTargetParserTests
{
    [Fact]
    public void Groups_targets_by_monitor_host_and_includes_database_health_metrics()
    {
        const string targets = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              { "labels": { "job": "node", "monitor_host": "Ubuntu Server - Hyper-V" }, "health": "up" },
              { "labels": { "job": "postgres", "instance": "10.0.0.1:9187", "monitor_host": "PostgreSQL 18 - Ubuntu Server - Hyper-V" }, "health": "up" },
              { "labels": { "job": "wsl", "monitor_host": "Ubuntu 24.04 - WSL2" }, "health": "up" },
              { "labels": { "job": "mysql", "instance": "10.0.0.2:9104", "monitor_host": "MySQL - Ubuntu 24.04 - WSL2" }, "health": "up" },
              { "labels": { "job": "windows", "monitor_host": "Windows 11 - Notebook" }, "health": "down" },
              { "labels": { "job": "prometheus" }, "health": "up" }
            ]
          }
        }
        """;
        const string postgres = """
        {
          "status": "success",
          "data": {
            "result": [
              { "metric": { "job": "postgres", "instance": "10.0.0.1:9187" }, "value": [ 1, "1" ] }
            ]
          }
        }
        """;
        const string mysql = """
        {
          "status": "success",
          "data": {
            "result": [
              { "metric": { "job": "mysql", "instance": "10.0.0.2:9104" }, "value": [ 1, "0" ] }
            ]
          }
        }
        """;
        var attemptedAt = new DateTimeOffset(2026, 12, 3, 16, 0, 0, TimeSpan.Zero);

        var result = PrometheusTargetParser.Parse(targets, postgres, mysql, attemptedAt);

        Assert.True(result.IsAvailable);
        Assert.Equal(attemptedAt, result.LastSuccessAt);
        Assert.Equal(3, result.TotalCount);
        Assert.Equal(2, result.OnlineCount);

        var hyperV = Assert.Single(result.Environments, item => item.Name == "Ubuntu Server - Hyper-V");
        Assert.Equal(3, hyperV.TargetCount);
        Assert.Equal(3, hyperV.HealthyTargetCount);
        Assert.True(hyperV.IsHealthy);
        Assert.Contains(hyperV.Services, service => service.Name == "PostgreSQL" && service.Status == "UP");

        var wsl = Assert.Single(result.Environments, item => item.Name == "Ubuntu 24.04 - WSL2");
        Assert.Equal(3, wsl.TargetCount);
        Assert.Equal(2, wsl.HealthyTargetCount);
        Assert.True(wsl.IsDegraded);
        Assert.Contains(wsl.Services, service => service.Name == "MySQL" && service.Status == "DOWN");

        var windows = Assert.Single(result.Environments, item => item.Name == "Windows 11 - Notebook");
        Assert.False(windows.IsOnline);
        Assert.Equal("DOWN", Assert.Single(windows.Services, service => service.Name == "Windows Exporter").Status);
        Assert.Equal("UNKNOWN", Assert.Single(windows.Services, service => service.Name == "Microsoft SQL Server").Status);
    }

    [Theory]
    [InlineData("1", "UP", 2)]
    [InlineData("0", "DOWN", 1)]
    public void Includes_SQL_Server_service_state_in_the_Windows_environment(
        string sample,
        string expectedStatus,
        int expectedHealthyTargets)
    {
        const string targets = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              { "labels": { "job": "windows", "monitor_host": "Windows 11 - Notebook" }, "health": "up" }
            ]
          }
        }
        """;
        const string sqlServerTemplate = """
        {
          "status": "success",
          "data": {
            "result": [
              { "metric": { "service": "MSSQLSERVER", "state": "running" }, "value": [ 1, "__SAMPLE__" ] }
            ]
          }
        }
        """;
        var sqlServer = sqlServerTemplate.Replace("__SAMPLE__", sample, StringComparison.Ordinal);

        var result = PrometheusTargetParser.Parse(
            targets,
            postgresHealthJson: null,
            mysqlHealthJson: null,
            attemptedAt: DateTimeOffset.UtcNow,
            sqlServerHealthJson: sqlServer);

        var environment = Assert.Single(result.Environments);
        Assert.Equal(2, environment.TargetCount);
        Assert.Equal(expectedHealthyTargets, environment.HealthyTargetCount);
        var service = Assert.Single(environment.Services, item => item.Name == "Microsoft SQL Server");
        Assert.Equal(expectedStatus, service.Status);
    }

    [Fact]
    public void Missing_database_metric_is_unknown_and_does_not_count_as_down()
    {
        const string targets = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              { "labels": { "job": "postgres", "instance": "10.0.0.1:9187", "monitor_host": "PostgreSQL 18 - Ubuntu Server - Hyper-V" }, "health": "up" }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(
            targets,
            postgresHealthJson: null,
            mysqlHealthJson: null,
            attemptedAt: new DateTimeOffset(2026, 12, 3, 16, 0, 0, TimeSpan.Zero));

        var environment = Assert.Single(result.Environments);
        Assert.Equal(1, environment.TargetCount);
        var database = Assert.Single(environment.Services, service => service.Name == "PostgreSQL");
        Assert.Equal("UNKNOWN", database.Status);
        Assert.Equal(1, environment.HealthyTargetCount);
    }

    [Fact]
    public void Malformed_optional_database_metric_does_not_invalidate_target_inventory()
    {
        const string targets = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              { "labels": { "job": "postgres", "instance": "10.0.0.1:9187", "monitor_host": "PostgreSQL 18 - Ubuntu Server - Hyper-V" }, "health": "up" }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(
            targets,
            postgresHealthJson: "{ invalid json",
            mysqlHealthJson: null,
            attemptedAt: DateTimeOffset.UtcNow);

        Assert.True(result.IsAvailable);
        Assert.Equal("UNKNOWN", Assert.Single(result.Environments).Services.Single(service => service.Name == "PostgreSQL").Status);
    }

    [Fact]
    public void Rejects_unsuccessful_or_malformed_target_responses()
    {
        Assert.Throws<InvalidDataException>(() =>
            PrometheusTargetParser.Parse(
                """{"status":"error","data":{}}""",
                null,
                null,
                DateTimeOffset.UtcNow));
    }
}
