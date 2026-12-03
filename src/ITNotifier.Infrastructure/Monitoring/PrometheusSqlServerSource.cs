using System.Globalization;
using System.Text.Json;
using ITNotifier.Application.Monitoring;
using ITNotifier.Domain.Alerts;

namespace ITNotifier.Infrastructure.Monitoring;

/// <summary>
/// Monitors the Windows SQL Server Database Engine service through the
/// windows_service_state metric exposed by Windows Exporter.
/// </summary>
public sealed class PrometheusSqlServerSource(HttpClient httpClient) : IMonitoringSource
{
    private const string MetricQuery =
        "windows_service_state{service=\"MSSQLSERVER\",state=\"running\"}";

    public string Name => "Microsoft SQL Server";

    public async Task<AlertSourceSnapshot> PollAsync(CancellationToken cancellationToken)
    {
        try
        {
            var uri = "api/v1/query?query=" + Uri.EscapeDataString(MetricQuery);
            using var response = await httpClient.GetAsync(
                new Uri(uri, UriKind.Relative),
                HttpCompletionOption.ResponseHeadersRead,
                cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(
                stream,
                cancellationToken: cancellationToken);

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
                return Unavailable("Prometheus did not return a valid MSSQLSERVER service metric.");
            }

            var sample = value[1].ValueKind == JsonValueKind.String
                ? value[1].GetString()
                : value[1].ToString();

            if (!double.TryParse(sample, NumberStyles.Float, CultureInfo.InvariantCulture, out var state))
                return Unavailable("Prometheus returned an invalid MSSQLSERVER service state.");

            if (state == 1d)
                return new AlertSourceSnapshot(Name, true, [], null);

            if (state == 0d)
            {
                var observedAt = DateTimeOffset.UtcNow;
                return new AlertSourceSnapshot(
                    Name,
                    true,
                    [
                        new MonitorAlert(
                            "mssql-database-down:localhost:MSSQLSERVER",
                            "Microsoft SQL Server is down",
                            AlertSeverity.Critical,
                            "Firing",
                            "Windows 11 - Notebook",
                            "The SQL Server Database Engine service (MSSQLSERVER) is stopped.",
                            observedAt,
                            Name,
                            false)
                    ],
                    null);
            }

            return Unavailable("Prometheus returned an unsupported MSSQLSERVER service state.");
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return Unavailable("The MSSQLSERVER service metric could not be retrieved from Prometheus.");
        }
    }

    private AlertSourceSnapshot Unavailable(string error) =>
        new(Name, false, [], error);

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
}
