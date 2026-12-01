using ITNotifier.Services;
using Xunit;

namespace ITNotifier.Tests;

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
    public void Groups_mysql_exporter_under_its_parent_wsl_environment()
    {
        const string json = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": { "job": "wsl", "monitor_host": "Ubuntu 24.04 - WSL2" },
                "health": "up"
              },
              {
                "labels": { "job": "mysql", "monitor_host": "MySQL - Ubuntu 24.04 - WSL2" },
                "health": "up"
              },
              {
                "labels": { "job": "windows", "monitor_host": "Windows 11 - Notebook" },
                "health": "up"
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(json);

        Assert.Equal(2, result.TotalCount);
        Assert.DoesNotContain(result.Environments, item =>
            item.Name == "MySQL - Ubuntu 24.04 - WSL2");

        var wsl = Assert.Single(result.Environments, item => item.Name == "Ubuntu 24.04 - WSL2");
        Assert.Equal(2, wsl.TargetCount);
        Assert.Equal(2, wsl.HealthyTargetCount);
        Assert.Collection(
            wsl.Services.OrderBy(item => item.Name),
            service =>
            {
                Assert.Equal("MySQL", service.Name);
                Assert.Equal("UNKNOWN", service.Status);
            },
            service =>
            {
                Assert.Equal("MySQL Exporter", service.Name);
                Assert.Equal("UP", service.Status);
            },
            service =>
            {
                Assert.Equal("Node Exporter", service.Name);
                Assert.Equal("UP", service.Status);
            });
    }

    [Fact]
    public void Groups_postgresql_exporter_under_its_parent_hyperv_environment()
    {
        const string json = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": { "job": "node", "monitor_host": "Ubuntu Server - Hyper-V" },
                "health": "up"
              },
              {
                "labels": { "job": "postgres", "monitor_host": "PostgreSQL 18 - Ubuntu Server - Hyper-V" },
                "health": "up"
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(json);

        Assert.Equal(1, result.TotalCount);
        var hyperV = Assert.Single(result.Environments, item =>
            item.Name == "Ubuntu Server - Hyper-V");
        Assert.Equal(2, hyperV.TargetCount);
        Assert.Equal(2, hyperV.HealthyTargetCount);
        Assert.Collection(
            hyperV.Services.OrderBy(item => item.Name),
            service =>
            {
                Assert.Equal("Node Exporter", service.Name);
                Assert.Equal("UP", service.Status);
            },
            service =>
            {
                Assert.Equal("PostgreSQL", service.Name);
                Assert.Equal("UNKNOWN", service.Status);
            },
            service =>
            {
                Assert.Equal("PostgreSQL Exporter", service.Name);
                Assert.Equal("UP", service.Status);
            });
    }

    [Fact]
    public void Reports_postgresql_down_when_exporter_is_up_and_pg_up_is_zero()
    {
        const string targetsJson = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": {
                  "job": "postgres",
                  "instance": "172.24.112.1:9187",
                  "monitor_host": "PostgreSQL 18 - Ubuntu Server - Hyper-V"
                },
                "health": "up"
              }
            ]
          }
        }
        """;
        const string postgresHealthJson = """
        {
          "status": "success",
          "data": {
            "resultType": "vector",
            "result": [
              {
                "metric": {
                  "__name__": "pg_up",
                  "instance": "172.24.112.1:9187",
                  "job": "postgres"
                },
                "value": [1796125924.582, "0"]
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(targetsJson, postgresHealthJson);

        var hyperV = Assert.Single(result.Environments, item =>
            item.Name == "Ubuntu Server - Hyper-V");
        Assert.Equal(2, hyperV.TargetCount);
        Assert.Equal(1, hyperV.HealthyTargetCount);
        Assert.True(hyperV.IsOnline);
        Assert.True(hyperV.IsDegraded);

        var exporter = Assert.Single(hyperV.Services, item => item.Name == "PostgreSQL Exporter");
        Assert.Equal("UP", exporter.Status);

        var database = Assert.Single(hyperV.Services, item => item.Name == "PostgreSQL");
        Assert.Equal("DOWN", database.Status);
    }

    [Fact]
    public void Reports_postgresql_up_when_exporter_and_pg_up_are_healthy()
    {
        const string targetsJson = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": {
                  "job": "postgres",
                  "instance": "172.24.112.1:9187",
                  "monitor_host": "PostgreSQL 18 - Ubuntu Server - Hyper-V"
                },
                "health": "up"
              }
            ]
          }
        }
        """;
        const string postgresHealthJson = """
        {
          "status": "success",
          "data": {
            "resultType": "vector",
            "result": [
              {
                "metric": {
                  "__name__": "pg_up",
                  "instance": "172.24.112.1:9187",
                  "job": "postgres"
                },
                "value": [1796125924.582, "1"]
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(targetsJson, postgresHealthJson);

        var hyperV = Assert.Single(result.Environments, item =>
            item.Name == "Ubuntu Server - Hyper-V");
        Assert.Equal(2, hyperV.TargetCount);
        Assert.Equal(2, hyperV.HealthyTargetCount);
        Assert.True(hyperV.IsHealthy);

        Assert.Equal("UP", Assert.Single(hyperV.Services, item =>
            item.Name == "PostgreSQL Exporter").Status);
        Assert.Equal("UP", Assert.Single(hyperV.Services, item =>
            item.Name == "PostgreSQL").Status);
    }

    [Fact]
    public void Keeps_postgresql_visible_as_unknown_when_exporter_is_down_and_pg_up_is_missing()
    {
        const string targetsJson = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": {
                  "job": "postgres",
                  "instance": "172.24.112.1:9187",
                  "monitor_host": "PostgreSQL 18 - Ubuntu Server - Hyper-V"
                },
                "health": "down"
              }
            ]
          }
        }
        """;
        const string postgresHealthJson = """
        {
          "status": "success",
          "data": { "resultType": "vector", "result": [] }
        }
        """;

        var result = PrometheusTargetParser.Parse(targetsJson, postgresHealthJson);

        var hyperV = Assert.Single(result.Environments, item =>
            item.Name == "Ubuntu Server - Hyper-V");
        Assert.False(hyperV.IsHealthy);
        Assert.Equal("DOWN", Assert.Single(hyperV.Services, item =>
            item.Name == "PostgreSQL Exporter").Status);
        Assert.Equal("UNKNOWN", Assert.Single(hyperV.Services, item =>
            item.Name == "PostgreSQL").Status);
    }

    [Fact]
    public void Keeps_postgresql_unknown_when_pg_up_query_is_unavailable()
    {
        const string targetsJson = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": {
                  "job": "postgres",
                  "instance": "172.24.112.1:9187",
                  "monitor_host": "PostgreSQL 18 - Ubuntu Server - Hyper-V"
                },
                "health": "up"
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(targetsJson);

        var hyperV = Assert.Single(result.Environments, item =>
            item.Name == "Ubuntu Server - Hyper-V");
        Assert.Equal("UP", Assert.Single(hyperV.Services, item =>
            item.Name == "PostgreSQL Exporter").Status);
        Assert.Equal("UNKNOWN", Assert.Single(hyperV.Services, item =>
            item.Name == "PostgreSQL").Status);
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


    [Fact]
    public void Reports_mysql_down_when_exporter_is_up_and_mysql_up_is_zero()
    {
        const string targetsJson = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": {
                  "job": "mysql",
                  "instance": "127.0.0.1:9104",
                  "monitor_host": "MySQL - Ubuntu 24.04 - WSL2"
                },
                "health": "up"
              }
            ]
          }
        }
        """;
        const string mysqlHealthJson = """
        {
          "status": "success",
          "data": {
            "resultType": "vector",
            "result": [
              {
                "metric": {
                  "__name__": "mysql_up",
                  "instance": "127.0.0.1:9104",
                  "job": "mysql"
                },
                "value": [1796141709.774, "0"]
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(targetsJson, null, mysqlHealthJson);

        var wsl = Assert.Single(result.Environments, item => item.Name == "Ubuntu 24.04 - WSL2");
        Assert.Equal(2, wsl.TargetCount);
        Assert.Equal(1, wsl.HealthyTargetCount);
        Assert.Equal("UP", Assert.Single(wsl.Services, item => item.Name == "MySQL Exporter").Status);
        Assert.Equal("DOWN", Assert.Single(wsl.Services, item => item.Name == "MySQL").Status);
    }

    [Fact]
    public void Keeps_mysql_unknown_when_exporter_is_down_and_mysql_up_is_missing()
    {
        const string targetsJson = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": {
                  "job": "mysql",
                  "instance": "127.0.0.1:9104",
                  "monitor_host": "MySQL - Ubuntu 24.04 - WSL2"
                },
                "health": "down"
              }
            ]
          }
        }
        """;
        const string mysqlHealthJson = """
        {
          "status": "success",
          "data": { "resultType": "vector", "result": [] }
        }
        """;

        var result = PrometheusTargetParser.Parse(targetsJson, null, mysqlHealthJson);

        var wsl = Assert.Single(result.Environments, item => item.Name == "Ubuntu 24.04 - WSL2");
        Assert.Equal("DOWN", Assert.Single(wsl.Services, item => item.Name == "MySQL Exporter").Status);
        Assert.Equal("UNKNOWN", Assert.Single(wsl.Services, item => item.Name == "MySQL").Status);
    }

    [Fact]
    public void Reports_mysql_up_when_exporter_and_mysql_up_are_healthy()
    {
        const string targetsJson = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": {
                  "job": "mysql",
                  "instance": "127.0.0.1:9104",
                  "monitor_host": "MySQL - Ubuntu 24.04 - WSL2"
                },
                "health": "up"
              }
            ]
          }
        }
        """;
        const string mysqlHealthJson = """
        {
          "status": "success",
          "data": {
            "resultType": "vector",
            "result": [
              {
                "metric": {
                  "__name__": "mysql_up",
                  "instance": "127.0.0.1:9104",
                  "job": "mysql"
                },
                "value": [1796141709.774, "1"]
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(targetsJson, null, mysqlHealthJson);

        var wsl = Assert.Single(result.Environments, item => item.Name == "Ubuntu 24.04 - WSL2");
        Assert.Equal(2, wsl.TargetCount);
        Assert.Equal(2, wsl.HealthyTargetCount);
        Assert.Equal("UP", Assert.Single(wsl.Services, item => item.Name == "MySQL Exporter").Status);
        Assert.Equal("UP", Assert.Single(wsl.Services, item => item.Name == "MySQL").Status);
    }

    [Fact]
    public void Adds_mysql_database_service_when_exporter_uses_mysql_exporter_job_name()
    {
        const string targetsJson = """
        {
          "status": "success",
          "data": {
            "activeTargets": [
              {
                "labels": {
                  "job": "mysql-exporter",
                  "instance": "127.0.0.1:9104",
                  "monitor_host": "MySQL - Ubuntu 24.04 - WSL2"
                },
                "health": "up"
              }
            ]
          }
        }
        """;
        const string mysqlHealthJson = """
        {
          "status": "success",
          "data": {
            "resultType": "vector",
            "result": [
              {
                "metric": {
                  "__name__": "mysql_up",
                  "instance": "127.0.0.1:9104",
                  "job": "mysql-exporter"
                },
                "value": [1796141709.774, "0"]
              }
            ]
          }
        }
        """;

        var result = PrometheusTargetParser.Parse(targetsJson, null, mysqlHealthJson);

        var wsl = Assert.Single(result.Environments, item => item.Name == "Ubuntu 24.04 - WSL2");
        Assert.Equal("UP", Assert.Single(wsl.Services, item => item.Name == "MySQL Exporter").Status);
        Assert.Equal("DOWN", Assert.Single(wsl.Services, item => item.Name == "MySQL").Status);
    }

}
