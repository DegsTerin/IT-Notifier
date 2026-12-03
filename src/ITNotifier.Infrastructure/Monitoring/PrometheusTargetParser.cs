using System.Globalization;
using System.Text.Json;
using ITNotifier.Application.Monitoring;

namespace ITNotifier.Infrastructure.Monitoring;

/// <summary>
/// Converts Prometheus active-target metadata into environment and service availability.
/// Only targets carrying the documented monitor_host label are included.
/// </summary>
public static class PrometheusTargetParser
{
    public static MonitoringInventorySnapshot Parse(
        string targetsJson,
        string? postgresHealthJson,
        string? mysqlHealthJson,
        DateTimeOffset attemptedAt,
        string? sqlServerHealthJson = null)
    {
        using var document = JsonDocument.Parse(targetsJson);
        var root = document.RootElement;

        if (!TryGetString(root, "status", out var status) ||
            !string.Equals(status, "success", StringComparison.OrdinalIgnoreCase) ||
            !root.TryGetProperty("data", out var data) ||
            data.ValueKind != JsonValueKind.Object ||
            !data.TryGetProperty("activeTargets", out var activeTargets) ||
            activeTargets.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidDataException(
                "Prometheus targets response does not contain a successful activeTargets array.");
        }

        var postgresByInstance = ParseDatabaseHealth(postgresHealthJson, "postgres", "postgresql");
        var mysqlByInstance = ParseDatabaseHealth(mysqlHealthJson, "mysql", "mysql-exporter");
        var environments = new Dictionary<string, EnvironmentBuilder>(StringComparer.OrdinalIgnoreCase);

        foreach (var target in activeTargets.EnumerateArray())
        {
            if (!target.TryGetProperty("labels", out var labels) ||
                labels.ValueKind != JsonValueKind.Object ||
                !TryGetString(labels, "monitor_host", out var monitorHost) ||
                string.IsNullOrWhiteSpace(monitorHost))
            {
                continue;
            }

            var environmentName = ResolveEnvironmentName(monitorHost);
            var jobName = TryGetString(labels, "job", out var job) && !string.IsNullOrWhiteSpace(job)
                ? job
                : "Exporter";
            var serviceName = TryGetString(labels, "monitor_service", out var configuredService) &&
                              !string.IsNullOrWhiteSpace(configuredService)
                ? configuredService
                : ResolveServiceName(jobName);
            var healthy = TryGetString(target, "health", out var health) &&
                          string.Equals(health, "up", StringComparison.OrdinalIgnoreCase);

            if (!environments.TryGetValue(environmentName, out var environment))
            {
                environment = new EnvironmentBuilder();
                environments.Add(environmentName, environment);
            }

            environment.Total++;
            if (healthy)
                environment.Healthy++;

            var service = environment.GetService(serviceName);
            service.Total++;
            if (healthy)
                service.Healthy++;

            if (IsPostgresJob(jobName))
            {
                AddDatabaseHealth(
                    environment,
                    "PostgreSQL",
                    labels,
                    postgresByInstance);
            }
            else if (IsMySqlJob(jobName) ||
                     string.Equals(serviceName, "MySQL Exporter", StringComparison.OrdinalIgnoreCase))
            {
                AddDatabaseHealth(
                    environment,
                    "MySQL",
                    labels,
                    mysqlByInstance);
            }
        }

        var sqlServerHealthy = ParseSingleMetricHealth(sqlServerHealthJson);
        if (environments.TryGetValue("Windows 11 - Notebook", out var windowsEnvironment) ||
            sqlServerHealthy.HasValue)
        {
            if (windowsEnvironment is null)
            {
                windowsEnvironment = new EnvironmentBuilder();
                environments.Add("Windows 11 - Notebook", windowsEnvironment);
            }

            var sqlServer = windowsEnvironment.GetService("Microsoft SQL Server");
            if (sqlServerHealthy.HasValue)
            {
                sqlServer.IsAvailable = true;
                sqlServer.Total++;
                if (sqlServerHealthy.Value)
                    sqlServer.Healthy++;

                windowsEnvironment.Total++;
                if (sqlServerHealthy.Value)
                    windowsEnvironment.Healthy++;
            }
            else
            {
                sqlServer.IsAvailable = false;
            }
        }

        var result = environments
            .OrderBy(item => item.Key, StringComparer.OrdinalIgnoreCase)
            .Select(item => new MonitoredEnvironmentStatus(
                item.Key,
                item.Value.Total,
                item.Value.Healthy,
                item.Value.Services
                    .OrderBy(service => service.Key, StringComparer.OrdinalIgnoreCase)
                    .Select(service => new MonitoredServiceStatus(
                        service.Key,
                        service.Value.Total,
                        service.Value.Healthy,
                        service.Value.IsAvailable))
                    .ToArray()))
            .ToArray();

        return new MonitoringInventorySnapshot(
            true,
            attemptedAt,
            attemptedAt,
            null,
            result);
    }

    private static void AddDatabaseHealth(
        EnvironmentBuilder environment,
        string serviceName,
        JsonElement labels,
        IReadOnlyDictionary<string, bool> healthByInstance)
    {
        var service = environment.GetService(serviceName);
        if (TryGetString(labels, "instance", out var instance) &&
            healthByInstance.TryGetValue(instance, out var databaseHealthy))
        {
            service.IsAvailable = true;
            service.Total++;
            if (databaseHealthy)
                service.Healthy++;

            environment.Total++;
            if (databaseHealthy)
                environment.Healthy++;
        }
        else
        {
            // Missing database metrics mean unknown, not down.
            service.IsAvailable = false;
        }
    }

    private static IReadOnlyDictionary<string, bool> ParseDatabaseHealth(
        string? json,
        params string[] acceptedJobs)
    {
        var result = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(json))
            return result;

        try
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            if (!TryGetString(root, "status", out var status) ||
                !string.Equals(status, "success", StringComparison.OrdinalIgnoreCase) ||
                !root.TryGetProperty("data", out var data) ||
                data.ValueKind != JsonValueKind.Object ||
                !data.TryGetProperty("result", out var results) ||
                results.ValueKind != JsonValueKind.Array)
            {
                return result;
            }

            foreach (var item in results.EnumerateArray())
            {
                if (!item.TryGetProperty("metric", out var metric) ||
                    metric.ValueKind != JsonValueKind.Object ||
                    !TryGetString(metric, "job", out var job) ||
                    !acceptedJobs.Contains(job, StringComparer.OrdinalIgnoreCase) ||
                    !TryGetString(metric, "instance", out var instance) ||
                    !item.TryGetProperty("value", out var value) ||
                    value.ValueKind != JsonValueKind.Array ||
                    value.GetArrayLength() < 2)
                {
                    continue;
                }

                var sample = value[1].ValueKind == JsonValueKind.String
                    ? value[1].GetString()
                    : value[1].ToString();

                if (double.TryParse(sample, NumberStyles.Float, CultureInfo.InvariantCulture, out var number))
                    result[instance] = number == 1d;
            }
        }
        catch (JsonException)
        {
            // An invalid optional database query must not invalidate a successful target inventory.
        }

        return result;
    }

    private static bool? ParseSingleMetricHealth(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
            return null;

        try
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            if (!TryGetString(root, "status", out var status) ||
                !string.Equals(status, "success", StringComparison.OrdinalIgnoreCase) ||
                !root.TryGetProperty("data", out var data) ||
                data.ValueKind != JsonValueKind.Object ||
                !data.TryGetProperty("result", out var results) ||
                results.ValueKind != JsonValueKind.Array ||
                results.GetArrayLength() == 0 ||
                !results[0].TryGetProperty("value", out var value) ||
                value.ValueKind != JsonValueKind.Array ||
                value.GetArrayLength() < 2)
            {
                return null;
            }

            var sample = value[1].ValueKind == JsonValueKind.String
                ? value[1].GetString()
                : value[1].ToString();

            if (!double.TryParse(sample, NumberStyles.Float, CultureInfo.InvariantCulture, out var number))
                return null;

            return number switch
            {
                1d => true,
                0d => false,
                _ => null
            };
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string ResolveEnvironmentName(string monitorHost)
    {
        string[] prefixes = ["MySQL - ", "PostgreSQL 18 - ", "PostgreSQL - "];
        var prefix = prefixes.FirstOrDefault(value =>
            monitorHost.StartsWith(value, StringComparison.OrdinalIgnoreCase));

        return prefix is null ? monitorHost : monitorHost[prefix.Length..].Trim();
    }

    private static string ResolveServiceName(string jobName) =>
        jobName.Trim().ToLowerInvariant() switch
        {
            "node" or "wsl" => "Node Exporter",
            "windows" => "Windows Exporter",
            "mysql" or "mysql-exporter" => "MySQL Exporter",
            "postgres" or "postgresql" => "PostgreSQL Exporter",
            _ => jobName
        };

    private static bool IsPostgresJob(string job) =>
        job.Equals("postgres", StringComparison.OrdinalIgnoreCase) ||
        job.Equals("postgresql", StringComparison.OrdinalIgnoreCase);

    private static bool IsMySqlJob(string job) =>
        job.Equals("mysql", StringComparison.OrdinalIgnoreCase) ||
        job.Equals("mysql-exporter", StringComparison.OrdinalIgnoreCase);

    private static bool TryGetString(JsonElement element, string name, out string value)
    {
        value = string.Empty;
        if (element.ValueKind != JsonValueKind.Object ||
            !element.TryGetProperty(name, out var property) ||
            property.ValueKind != JsonValueKind.String)
            return false;

        value = property.GetString() ?? string.Empty;
        return true;
    }

    private sealed class EnvironmentBuilder
    {
        public int Total { get; set; }
        public int Healthy { get; set; }
        public Dictionary<string, ServiceBuilder> Services { get; } =
            new(StringComparer.OrdinalIgnoreCase);

        public ServiceBuilder GetService(string name)
        {
            if (!Services.TryGetValue(name, out var service))
            {
                service = new ServiceBuilder();
                Services.Add(name, service);
            }

            return service;
        }
    }

    private sealed class ServiceBuilder
    {
        public int Total { get; set; }
        public int Healthy { get; set; }
        public bool IsAvailable { get; set; } = true;
    }
}
