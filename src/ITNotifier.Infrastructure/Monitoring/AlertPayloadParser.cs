using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ITNotifier.Domain.Alerts;

namespace ITNotifier.Infrastructure.Monitoring;

internal static class AlertPayloadParser
{
    public static IReadOnlyDictionary<string, string> ReadStringDictionary(JsonElement parent, string propertyName)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (parent.ValueKind != JsonValueKind.Object ||
            !parent.TryGetProperty(propertyName, out var value) ||
            value.ValueKind != JsonValueKind.Object)
        {
            return result;
        }

        foreach (var property in value.EnumerateObject())
        {
            if (property.Value.ValueKind == JsonValueKind.String)
                result[property.Name] = property.Value.GetString() ?? string.Empty;
        }

        return result;
    }

    public static MonitorAlert CreateAlert(
        IReadOnlyDictionary<string, string> labels,
        IReadOnlyDictionary<string, string> annotations,
        string state,
        string source,
        DateTimeOffset startsAt,
        bool suppressed = false)
    {
        var title = GetValue(labels, "alertname") ?? "Infrastructure alert";
        var host = GetValue(labels, "monitor_host")
            ?? GetValue(labels, "host")
            ?? GetValue(labels, "instance")
            ?? "Unknown";
        var severity = AlertSeverityParser.Parse(GetValue(labels, "severity"));
        var summary = GetValue(annotations, "summary")
            ?? GetValue(annotations, "description")
            ?? GetValue(labels, "details")
            ?? "No additional details were supplied.";

        return new MonitorAlert(
            BuildFingerprint(labels, title, host),
            title,
            severity,
            state,
            host,
            summary,
            startsAt,
            source,
            suppressed);
    }

    public static string? GetString(JsonElement element, string propertyName) =>
        element.ValueKind == JsonValueKind.Object &&
        element.TryGetProperty(propertyName, out var value) &&
        value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    public static DateTimeOffset ParseDate(string? value) =>
        DateTimeOffset.TryParse(
            value,
            CultureInfo.InvariantCulture,
            DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
            out var parsed)
            ? parsed
            : DateTimeOffset.UtcNow;

    public static string SafeError(Exception exception) =>
        exception is HttpRequestException
            ? "The monitoring endpoint could not be reached or returned an HTTP error."
            : exception is JsonException
                ? "The monitoring endpoint returned invalid JSON."
                : exception.Message;

    private static string? GetValue(IReadOnlyDictionary<string, string> values, string key) =>
        values.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value) ? value : null;

    private static string BuildFingerprint(
        IReadOnlyDictionary<string, string> labels,
        string title,
        string host)
    {
        var identityKeys = new[]
        {
            "alertname", "monitor_host", "host", "job", "instance", "resource", "alert_type"
        };
        var parts = identityKeys
            .Select(key => valuesTryGet(labels, key))
            .Where(value => value is not null)
            .ToArray();

        var identity = parts.Length > 0
            ? string.Join("|", parts)
            : title + "|" + host;

        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(identity));
        return Convert.ToHexString(hash)[..24].ToLowerInvariant();
    }

    private static string? valuesTryGet(IReadOnlyDictionary<string, string> labels, string key) =>
        labels.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value)
            ? key + "=" + value
            : null;
}
