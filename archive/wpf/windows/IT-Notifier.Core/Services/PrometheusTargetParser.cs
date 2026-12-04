using System.Globalization;
using System.IO;
using System.Text.Json;
using ITNotifier.Models;

namespace ITNotifier.Services;

/// <summary>
/// Converts Prometheus active-target metadata into environment and service availability.
/// Only targets carrying the documented monitor_host label are counted.
/// </summary>
public static class PrometheusTargetParser
{
    public static MonitoredEnvironmentSnapshot Parse(string json, string? postgresHealthJson = null, string? mysqlHealthJson = null)
    {
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        if (!TryGetString(root, "status", out var status) ||
            !string.Equals(status, "success", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException("Prometheus returned an unsuccessful targets response.");
        }

        if (!root.TryGetProperty("data", out var data) ||
            data.ValueKind != JsonValueKind.Object ||
            !data.TryGetProperty("activeTargets", out var activeTargets) ||
            activeTargets.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidDataException("Prometheus targets response does not contain an activeTargets array.");
        }

        var postgresHealthByInstance = ParsePostgresHealth(postgresHealthJson);
        var mysqlHealthByInstance = ParseMySqlHealth(mysqlHealthJson);
        var groupedTargets = new Dictionary<string, EnvironmentBuilder>(
            StringComparer.OrdinalIgnoreCase);

        foreach (var target in activeTargets.EnumerateArray())
        {
            if (!target.TryGetProperty("labels", out var labels) ||
                labels.ValueKind != JsonValueKind.Object ||
                !TryGetString(labels, "monitor_host", out var monitorHost) ||
                string.IsNullOrWhiteSpace(monitorHost))
            {
                // Internal jobs, including the Prometheus self-scrape, are not monitored environments.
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

            if (!groupedTargets.TryGetValue(environmentName, out var environment))
            {
                environment = new EnvironmentBuilder();
                groupedTargets.Add(environmentName, environment);
            }

            environment.Total++;
            if (healthy)
                environment.Healthy++;

            if (!environment.Services.TryGetValue(serviceName, out var service))
            {
                service = new ServiceBuilder();
                environment.Services.Add(serviceName, service);
            }

            service.Total++;
            if (healthy)
                service.Healthy++;

            // The exporter target and the database are separate health checks.
            // Keep the exporter state intact and add a database-level service state from pg_up.
            if (string.Equals(jobName, "postgres", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(jobName, "postgresql", StringComparison.OrdinalIgnoreCase))
            {
                const string databaseServiceName = "PostgreSQL";
                if (!environment.Services.TryGetValue(databaseServiceName, out var databaseService))
                {
                    databaseService = new ServiceBuilder();
                    environment.Services.Add(databaseServiceName, databaseService);
                }

                if (TryGetString(labels, "instance", out var instance) &&
                    postgresHealthByInstance.TryGetValue(instance, out var databaseHealthy))
                {
                    databaseService.IsAvailable = true;
                    databaseService.Total++;
                    if (databaseHealthy)
                        databaseService.Healthy++;

                    environment.Total++;
                    if (databaseHealthy)
                        environment.Healthy++;
                }
                else
                {
                    // Keep the database visible without treating missing exporter metrics as a database failure.
                    databaseService.IsAvailable = false;
                }
            }

            if (string.Equals(jobName, "mysql", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(jobName, "mysql-exporter", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(serviceName, "MySQL Exporter", StringComparison.OrdinalIgnoreCase))
            {
                const string databaseServiceName = "MySQL";
                if (!environment.Services.TryGetValue(databaseServiceName, out var databaseService))
                {
                    databaseService = new ServiceBuilder();
                    environment.Services.Add(databaseServiceName, databaseService);
                }

                if (TryGetString(labels, "instance", out var instance) &&
                    mysqlHealthByInstance.TryGetValue(instance, out var databaseHealthy))
                {
                    databaseService.IsAvailable = true;
                    databaseService.Total++;
                    if (databaseHealthy)
                        databaseService.Healthy++;

                    environment.Total++;
                    if (databaseHealthy)
                        environment.Healthy++;
                }
                else
                {
                    // Missing mysql_up means database health is unknown, not DOWN.
                    databaseService.IsAvailable = false;
                }
            }
        }

        var environments = groupedTargets
            .OrderBy(item => item.Key, StringComparer.OrdinalIgnoreCase)
            .Select(item => new MonitoredEnvironmentState(
                item.Key,
                item.Value.Total,
                item.Value.Healthy)
            {
                Services = item.Value.Services
                    .OrderBy(service => service.Key, StringComparer.OrdinalIgnoreCase)
                    .Select(service => new MonitoredServiceState(
                        service.Key,
                        service.Value.Total,
                        service.Value.Healthy)
                    {
                        IsAvailable = service.Value.IsAvailable
                    })
                    .ToArray()
            })
            .ToArray();

        return new MonitoredEnvironmentSnapshot(true, environments, null);
    }

    private static IReadOnlyDictionary<string, bool> ParsePostgresHealth(string? json)
    {
        var healthByInstance = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(json))
            return healthByInstance;

        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        if (!TryGetString(root, "status", out var status) ||
            !string.Equals(status, "success", StringComparison.OrdinalIgnoreCase) ||
            !root.TryGetProperty("data", out var data) ||
            data.ValueKind != JsonValueKind.Object ||
            !data.TryGetProperty("result", out var results) ||
            results.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidDataException("Prometheus pg_up response does not contain a successful result array.");
        }

        foreach (var result in results.EnumerateArray())
        {
            if (!result.TryGetProperty("metric", out var metric) ||
                metric.ValueKind != JsonValueKind.Object ||
                !TryGetString(metric, "job", out var job) ||
                (!string.Equals(job, "postgres", StringComparison.OrdinalIgnoreCase) &&
                 !string.Equals(job, "postgresql", StringComparison.OrdinalIgnoreCase)) ||
                !TryGetString(metric, "instance", out var instance) ||
                !result.TryGetProperty("value", out var value) ||
                value.ValueKind != JsonValueKind.Array ||
                value.GetArrayLength() < 2)
            {
                continue;
            }

            var sample = value[1];
            var sampleText = sample.ValueKind == JsonValueKind.String
                ? sample.GetString()
                : sample.ToString();

            if (double.TryParse(sampleText, NumberStyles.Float, CultureInfo.InvariantCulture, out var numericValue))
                healthByInstance[instance] = numericValue == 1d;
        }

        return healthByInstance;
    }

    private static IReadOnlyDictionary<string, bool> ParseMySqlHealth(string? json)
    {
        var healthByInstance = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(json))
            return healthByInstance;

        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        if (!TryGetString(root, "status", out var status) ||
            !string.Equals(status, "success", StringComparison.OrdinalIgnoreCase) ||
            !root.TryGetProperty("data", out var data) ||
            data.ValueKind != JsonValueKind.Object ||
            !data.TryGetProperty("result", out var results) ||
            results.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidDataException("Prometheus mysql_up response does not contain a successful result array.");
        }

        foreach (var result in results.EnumerateArray())
        {
            if (!result.TryGetProperty("metric", out var metric) ||
                metric.ValueKind != JsonValueKind.Object ||
                !TryGetString(metric, "job", out var job) ||
                (!string.Equals(job, "mysql", StringComparison.OrdinalIgnoreCase) &&
                 !string.Equals(job, "mysql-exporter", StringComparison.OrdinalIgnoreCase)) ||
                !TryGetString(metric, "instance", out var instance) ||
                !result.TryGetProperty("value", out var value) ||
                value.ValueKind != JsonValueKind.Array ||
                value.GetArrayLength() < 2)
            {
                continue;
            }

            var sample = value[1];
            var sampleText = sample.ValueKind == JsonValueKind.String
                ? sample.GetString()
                : sample.ToString();

            if (double.TryParse(sampleText, NumberStyles.Float, CultureInfo.InvariantCulture, out var numericValue))
                healthByInstance[instance] = numericValue == 1d;
        }

        return healthByInstance;
    }

    private static string ResolveEnvironmentName(string monitorHost)
    {
        string[] exporterPrefixes =
        [
            "MySQL - ",
            "PostgreSQL 18 - ",
            "PostgreSQL - "
        ];

        var prefix = exporterPrefixes.FirstOrDefault(item =>
            monitorHost.StartsWith(item, StringComparison.OrdinalIgnoreCase));

        return prefix is null
            ? monitorHost
            : monitorHost[prefix.Length..].Trim();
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

    private static bool TryGetString(JsonElement element, string propertyName, out string value)
    {
        value = string.Empty;
        if (element.ValueKind != JsonValueKind.Object ||
            !element.TryGetProperty(propertyName, out var property) ||
            property.ValueKind != JsonValueKind.String)
        {
            return false;
        }

        value = property.GetString() ?? string.Empty;
        return true;
    }

    private sealed class EnvironmentBuilder
    {
        public int Total { get; set; }
        public int Healthy { get; set; }
        public Dictionary<string, ServiceBuilder> Services { get; } =
            new(StringComparer.OrdinalIgnoreCase);
    }

    private sealed class ServiceBuilder
    {
        public int Total { get; set; }
        public int Healthy { get; set; }
        public bool IsAvailable { get; set; } = true;
    }
}
