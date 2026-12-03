using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ITNotifier.Models;

namespace ITNotifier.Services;

public sealed class AlertPoller : IDisposable
{
    private readonly HttpClient _httpClient = new()
    {
        Timeout = TimeSpan.FromSeconds(6)
    };

    private readonly NotifierOptions _options;

    public AlertPoller(NotifierOptions options)
    {
        _options = options;
    }

    public async Task<IReadOnlyList<AlertSourceSnapshot>> PollAsync(
        CancellationToken cancellationToken = default)
    {
        var prometheusTask = FetchPrometheusAsync(cancellationToken);
        var grafanaTask = FetchGrafanaAsync(cancellationToken);

        return await Task.WhenAll(prometheusTask, grafanaTask);
    }

    public async Task<MonitoredEnvironmentSnapshot> PollMonitoredEnvironmentsAsync(
        CancellationToken cancellationToken = default)
    {
        try
        {
            var uri = BuildUri(_options.PrometheusBaseUrl, "api/v1/targets?state=active");
            using var response = await _httpClient.GetAsync(uri, cancellationToken);
            response.EnsureSuccessStatusCode();

            var json = await response.Content.ReadAsStringAsync(cancellationToken);
            return PrometheusTargetParser.Parse(json);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return MonitoredEnvironmentSnapshot.Unavailable(SafeError(ex));
        }
    }

    public async Task<MonitoredServiceState> PollSqlServerStatusAsync(
        CancellationToken cancellationToken = default)
    {
        const string metricQuery =
            "windows_service_state{service=\"MSSQLSERVER\",state=\"running\"}";

        try
        {
            var query = Uri.EscapeDataString(metricQuery);
            var uri = BuildUri(_options.PrometheusBaseUrl, "api/v1/query?query=" + query);
            using var response = await _httpClient.GetAsync(uri, cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(
                stream,
                cancellationToken: cancellationToken);

            var root = document.RootElement;
            if (GetString(root, "status") != "success" ||
                !root.TryGetProperty("data", out var data) ||
                !data.TryGetProperty("result", out var results) ||
                results.ValueKind != JsonValueKind.Array ||
                results.GetArrayLength() == 0)
            {
                return new MonitoredServiceState("Microsoft SQL Server", 0, 0);
            }

            var sample = results[0];
            if (!sample.TryGetProperty("value", out var value) ||
                value.ValueKind != JsonValueKind.Array ||
                value.GetArrayLength() < 2 ||
                value[1].ValueKind != JsonValueKind.String)
            {
                return new MonitoredServiceState("Microsoft SQL Server", 0, 0);
            }

            return value[1].GetString() switch
            {
                "1" => new MonitoredServiceState("Microsoft SQL Server", 1, 1),
                "0" => new MonitoredServiceState("Microsoft SQL Server", 1, 0),
                _ => new MonitoredServiceState("Microsoft SQL Server", 0, 0)
            };
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return new MonitoredServiceState("Microsoft SQL Server", 0, 0);
        }
    }

    private async Task<AlertSourceSnapshot> FetchPrometheusAsync(CancellationToken cancellationToken)
    {
        try
        {
            var uri = BuildUri(_options.PrometheusBaseUrl, "api/v1/alerts");
            using var response = await _httpClient.GetAsync(uri, cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);

            var root = document.RootElement;
            if (GetString(root, "status") != "success")
                throw new InvalidDataException("Prometheus returned an unsuccessful API response.");

            var alerts = new List<MonitorAlert>();
            if (root.TryGetProperty("data", out var data) &&
                data.TryGetProperty("alerts", out var alertArray) &&
                alertArray.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in alertArray.EnumerateArray())
                {
                    var state = GetString(item, "state")?.ToLowerInvariant();
                    if (state is not ("firing" or "pending"))
                        continue;

                    var labels = ReadStringDictionary(item, "labels");
                    var annotations = ReadStringDictionary(item, "annotations");
                    alerts.Add(CreateAlert(
                        labels,
                        annotations,
                        state == "pending" ? "Pending" : "Firing",
                        "Prometheus",
                        ParseDate(GetString(item, "activeAt"))));
                }
            }

            return new AlertSourceSnapshot("Prometheus", true, alerts, null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return new AlertSourceSnapshot("Prometheus", false, [], SafeError(ex));
        }
    }

    private async Task<AlertSourceSnapshot> FetchGrafanaAsync(CancellationToken cancellationToken)
    {
        try
        {
            var token = WindowsCredentialReader.Read(_options.GrafanaCredentialTarget);
            if (string.IsNullOrWhiteSpace(token))
            {
                throw new InvalidOperationException(
                    "Grafana API token not found in Windows Credential Manager. Add a generic credential named '" +
                    _options.GrafanaCredentialTarget + "'.");
            }

            var uri = BuildUri(_options.GrafanaBaseUrl, "api/alertmanager/grafana/api/v2/alerts");
            using var request = new HttpRequestMessage(HttpMethod.Get, uri);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

            using var response = await _httpClient.SendAsync(request, cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);

            var root = document.RootElement;
            var alertArray = root.ValueKind == JsonValueKind.Array
                ? root
                : root.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Array
                    ? data
                    : default;

            var alerts = new List<MonitorAlert>();
            if (alertArray.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in alertArray.EnumerateArray())
                {
                    var labels = ReadStringDictionary(item, "labels");
                    var annotations = ReadStringDictionary(item, "annotations");
                    var status = item.TryGetProperty("status", out var statusElement)
                        ? GetString(statusElement, "state") ?? GetString(item, "state")
                        : GetString(item, "state");

                    var suppressed = string.Equals(status, "suppressed", StringComparison.OrdinalIgnoreCase);
                    alerts.Add(CreateAlert(
                        labels,
                        annotations,
                        suppressed ? "Suppressed" : "Firing",
                        "Grafana",
                        ParseDate(GetString(item, "startsAt")),
                        suppressed));
                }
            }

            return new AlertSourceSnapshot("Grafana", true, alerts, null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return new AlertSourceSnapshot("Grafana", false, [], SafeError(ex));
        }
    }

    private static MonitorAlert CreateAlert(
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
        var severity = NormaliseSeverity(GetValue(labels, "severity"));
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

    private static string BuildFingerprint(
        IReadOnlyDictionary<string, string> labels,
        string title,
        string host)
    {
        var identityKeys = new[] { "alertname", "monitor_host", "host", "job", "instance", "resource", "alert_type" };
        var parts = identityKeys
            .Select(key => labels.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value)
                ? key + "=" + value
                : null)
            .Where(value => value is not null)
            .ToArray();

        var identity = parts.Length > 0
            ? string.Join("|", parts)
            : title + "|" + host;

        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(identity));
        return Convert.ToHexString(hash)[..24].ToLowerInvariant();
    }

    private static Dictionary<string, string> ReadStringDictionary(JsonElement parent, string propertyName)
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

    private static string? GetValue(IReadOnlyDictionary<string, string> values, string key) =>
        values.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value) ? value : null;

    private static string? GetString(JsonElement element, string propertyName) =>
        element.ValueKind == JsonValueKind.Object &&
        element.TryGetProperty(propertyName, out var value) &&
        value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static DateTimeOffset ParseDate(string? value) =>
        DateTimeOffset.TryParse(value, out var parsed) ? parsed : DateTimeOffset.UtcNow;

    private static string NormaliseSeverity(string? severity) =>
        severity?.Trim().ToLowerInvariant() switch
        {
            "critical" or "page" => "Critical",
            "warning" or "warn" => "Warning",
            "info" or "informational" => "Information",
            _ => "Warning"
        };

    private static Uri BuildUri(string baseUrl, string relativePath) =>
        new(new Uri(baseUrl.TrimEnd('/') + "/", UriKind.Absolute), relativePath);

    private static string SafeError(Exception exception) =>
        exception is HttpRequestException
            ? "The endpoint could not be reached or returned an HTTP error: " + exception.Message
            : exception.Message;

    public void Dispose() => _httpClient.Dispose();
}
