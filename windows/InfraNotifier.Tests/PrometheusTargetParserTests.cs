using InfraNotifier.Services;
using Xunit;

namespace InfraNotifier.Tests;

public sealed class PrometheusTargetParserTests
{
    [Fact]
    public void Groups_targets_by_monitor_host_and_reports_environment_availability()
    {
        const string json = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": { "job": "linux", "monitor_host": "Ubuntu Server - Hyper-V" },
                "health": "up"
              },
              {
                "labels": { "job": "node", "monitor_host": "Ubuntu Server - Hyper-V" },
                "health": "down"
              },
              {
                "labels": { "job": "linux", "monitor_host": "Ubuntu 24.04 - WSL2" },
                "health": "down"
              },
              {
                "labels": { "job": "windows", "monitor_host": "Windows 11 - Notebook" },
                "health": "up"
              },
              {
                "labels": { "job": "prometheus" },
                "health": "up"
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(json);

        Assert.True(result.IsAvailable);
        Assert.Equal(3, result.TotalCount);
        Assert.Equal(2, result.OnlineCount);
        Assert.Equal(2, result.UnhealthyTargetCount);

        var hyperV = Assert.Single(result.Environments, item => item.Name == "Ubuntu Server - Hyper-V");
        Assert.Equal(2, hyperV.TargetCount);
        Assert.Equal(1, hyperV.HealthyTargetCount);
        Assert.True(hyperV.IsOnline);
        Assert.False(hyperV.IsHealthy);
        Assert.True(hyperV.IsDegraded);

        var wsl = Assert.Single(result.Environments, item => item.Name == "Ubuntu 24.04 - WSL2");
        Assert.False(wsl.IsOnline);
        Assert.False(wsl.IsHealthy);
        Assert.False(wsl.IsDegraded);

        var windows = Assert.Single(result.Environments, item => item.Name == "Windows 11 - Notebook");
        Assert.True(windows.IsOnline);
        Assert.True(windows.IsHealthy);
        Assert.False(windows.IsDegraded);
    }

    [Fact]
    public void Ignores_active_targets_without_monitor_host_label()
    {
        const string json = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": { "job": "prometheus" },
                "health": "up"
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(json);

        Assert.True(result.IsAvailable);
        Assert.Empty(result.Environments);
        Assert.Equal(0, result.OnlineCount);
        Assert.Equal(0, result.TotalCount);
    }

    [Fact]
    public void Rejects_unsuccessful_or_malformed_targets_response()
    {
        const string unsuccessful = """
        {
          "status": "error",
          "data": {}
        }
        """;

        const string malformed = """
        {
          "status": "success",
          "data": {}
        }
        """;

        Assert.Throws<InvalidDataException>(() => PrometheusTargetParser.Parse(unsuccessful));
        Assert.Throws<InvalidDataException>(() => PrometheusTargetParser.Parse(malformed));
    }
}
