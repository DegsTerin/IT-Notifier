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
    public static MonitoredEnvironmentSnapshot Parse(string json)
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
                        service.Value.Healthy))
                    .ToArray()
            })
            .ToArray();

        return new MonitoredEnvironmentSnapshot(true, environments, null);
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
            "mysql" => "MySQL Exporter",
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
    }
}
