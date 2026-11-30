using System.IO;
using System.Text.Json;
using InfraNotifier.Models;

namespace InfraNotifier.Services;

/// <summary>
/// Converts Prometheus active-target metadata into host-level availability.
/// Only targets carrying the documented monitor_host label are counted as environments.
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

        var groupedTargets = new Dictionary<string, (int Total, int Healthy)>(
            StringComparer.OrdinalIgnoreCase);

        foreach (var target in activeTargets.EnumerateArray())
        {
            if (!target.TryGetProperty("labels", out var labels) ||
                labels.ValueKind != JsonValueKind.Object ||
                !TryGetString(labels, "monitor_host", out var environmentName) ||
                string.IsNullOrWhiteSpace(environmentName))
            {
                // Internal jobs, including the Prometheus self-scrape, are not monitored environments.
                continue;
            }

            var health = TryGetString(target, "health", out var healthValue)
                ? healthValue
                : string.Empty;

            groupedTargets.TryGetValue(environmentName, out var counts);
            groupedTargets[environmentName] = (
                counts.Total + 1,
                counts.Healthy + (string.Equals(health, "up", StringComparison.OrdinalIgnoreCase) ? 1 : 0));
        }

        var environments = groupedTargets
            .OrderBy(item => item.Key, StringComparer.OrdinalIgnoreCase)
            .Select(item => new MonitoredEnvironmentState(
                item.Key,
                item.Value.Total,
                item.Value.Healthy))
            .ToArray();

        return new MonitoredEnvironmentSnapshot(true, environments, null);
    }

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
}
