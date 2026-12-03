using System.Globalization;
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
        var postgresTask = FetchPostgresHealthAsync(cancellationToken);
        var postgresExporterTask = FetchPostgresExporterHealthAsync(cancellationToken);
        var mysqlTask = FetchMySqlHealthAsync(cancellationToken);
        var mysqlExporterTask = FetchMySqlExporterHealthAsync(cancellationToken);

        return await Task.WhenAll(
            prometheusTask,
            grafanaTask,
            postgresTask,
            postgresExporterTask,
            mysqlTask,
            mysqlExporterTask);
    }

    public async Task<MonitoredEnvironmentSnapshot> PollMonitoredEnvironmentsAsync(
        CancellationToken cancellationToken = default)
    {
        try
        {
            var targetsUri = BuildUri(_options.PrometheusBaseUrl, "api/v1/targets?state=active");
            var postgresHealthUri = BuildUri(_options.PrometheusBaseUrl, "api/v1/query?query=pg_up");
            var mysqlHealthUri = BuildUri(_options.PrometheusBaseUrl, "api/v1/query?query=mysql_up");

            using var targetsResponse = await _httpClient.GetAsync(targetsUri, cancellationToken);
            targetsResponse.EnsureSuccessStatusCode();
            using var postgresHealthResponse = await _httpClient.GetAsync(postgresHealthUri, cancellationToken);
            postgresHealthResponse.EnsureSuccessStatusCode();
            using var mysqlHealthResponse = await _httpClient.GetAsync(mysqlHealthUri, cancellationToken);
            mysqlHealthResponse.EnsureSuccessStatusCode();

            var targetsJson = await targetsResponse.Content.ReadAsStringAsync(cancellationToken);
            var postgresHealthJson = await postgresHealthResponse.Content.ReadAsStringAsync(cancellationToken);
            var mysqlHealthJson = await mysqlHealthResponse.Content.ReadAsStringAsync(cancellationToken);
            return PrometheusTargetParser.Parse(targetsJson, postgresHealthJson, mysqlHealthJson);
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

    private async Task<AlertSourceSnapshot> FetchPostgresHealthAsync(CancellationToken cancellationToken)
    {
        try
        {
            var uri = BuildUri(_options.PrometheusBaseUrl, "api/v1/query?query=pg_up");
            using var response = await _httpClient.GetAsync(uri, cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);

            var root = document.RootElement;
            if (GetString(root, "status") != "success" ||
                !root.TryGetProperty("data", out var data) ||
                !data.TryGetProperty("result", out var results) ||
                results.ValueKind != JsonValueKind.Array)
            {
                throw new InvalidDataException("Prometheus returned an invalid pg_up query response.");
            }

            var alerts = new List<MonitorAlert>();
            var observedPostgresInstances = 0;
            var now = DateTimeOffset.UtcNow;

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

                if (!double.TryParse(sampleText, NumberStyles.Float, CultureInfo.InvariantCulture, out var databaseUp) ||
                    (databaseUp != 0d && databaseUp != 1d))
                {
                    continue;
                }

                observedPostgresInstances++;
                if (databaseUp == 1d)
                    continue;

                var host = TryGetString(metric, "monitor_host", out var monitorHost)
                    ? monitorHost
                    : instance;

                alerts.Add(new MonitorAlert(
                    "postgres-database-down:" + host + ":" + job + ":" + instance,
                    "PostgreSQLDatabaseDown",
                    "Critical",
                    "Firing",
                    host,
                    "PostgreSQL is not accepting connections (pg_up = 0). The exporter is reachable, but the database is unavailable.",
                    now,
                    "PostgreSQL",
                    false));
            }

            if (observedPostgresInstances == 0)
            {
                return new AlertSourceSnapshot(
                    "PostgreSQL",
                    false,
                    [],
                    "Prometheus did not return any pg_up samples for the configured PostgreSQL jobs.");
            }

            return new AlertSourceSnapshot("PostgreSQL", true, alerts, null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return new AlertSourceSnapshot("PostgreSQL", false, [], SafeError(ex));
        }
    }

    private async Task<AlertSourceSnapshot> FetchPostgresExporterHealthAsync(
        CancellationToken cancellationToken)
    {
        try
        {
            var uri = BuildUri(
                _options.PrometheusBaseUrl,
                "api/v1/query?query=up%7Bjob%3D~%22postgres%7Cpostgresql%22%7D");
            using var response = await _httpClient.GetAsync(uri, cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);

            var root = document.RootElement;
            if (GetString(root, "status") != "success" ||
                !root.TryGetProperty("data", out var data) ||
                !data.TryGetProperty("result", out var results) ||
                results.ValueKind != JsonValueKind.Array)
            {
                throw new InvalidDataException("Prometheus returned an invalid PostgreSQL exporter health response.");
            }

            var alerts = new List<MonitorAlert>();
            var observedInstances = 0;
            var now = DateTimeOffset.UtcNow;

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

                if (!double.TryParse(sampleText, NumberStyles.Float, CultureInfo.InvariantCulture, out var exporterUp) ||
                    (exporterUp != 0d && exporterUp != 1d))
                {
                    continue;
                }

                observedInstances++;
                if (exporterUp == 1d)
                    continue;

                var host = TryGetString(metric, "monitor_host", out var monitorHost)
                    ? monitorHost
                    : instance;

                alerts.Add(new MonitorAlert(
                    "postgres-exporter-down:" + host + ":" + job + ":" + instance,
                    "PostgreSQLExporterDown",
                    "Critical",
                    "Firing",
                    host,
                    "Prometheus cannot scrape the PostgreSQL Exporter. Database health is unknown until the exporter recovers.",
                    now,
                    "PostgreSQL Exporter",
                    false));
            }

            if (observedInstances == 0)
            {
                return new AlertSourceSnapshot(
                    "PostgreSQL Exporter",
                    false,
                    [],
                    "Prometheus did not return any up samples for the configured PostgreSQL exporter jobs.");
            }

            return new AlertSourceSnapshot("PostgreSQL Exporter", true, alerts, null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return new AlertSourceSnapshot("PostgreSQL Exporter", false, [], SafeError(ex));
        }
    }

    private async Task<AlertSourceSnapshot> FetchMySqlHealthAsync(CancellationToken cancellationToken)
    {
        try
        {
            var uri = BuildUri(_options.PrometheusBaseUrl, "api/v1/query?query=mysql_up");
            using var response = await _httpClient.GetAsync(uri, cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);

            var root = document.RootElement;
            if (GetString(root, "status") != "success" ||
                !root.TryGetProperty("data", out var data) ||
                !data.TryGetProperty("result", out var results) ||
                results.ValueKind != JsonValueKind.Array)
            {
                throw new InvalidDataException("Prometheus returned an invalid mysql_up query response.");
            }

            var alerts = new List<MonitorAlert>();
            var observedMySqlInstances = 0;
            var now = DateTimeOffset.UtcNow;

            foreach (var result in results.EnumerateArray())
            {
                if (!result.TryGetProperty("metric", out var metric) ||
                    metric.ValueKind != JsonValueKind.Object ||
                    !TryGetString(metric, "job", out var job) ||
                    !string.Equals(job, "mysql", StringComparison.OrdinalIgnoreCase) ||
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

                if (!double.TryParse(sampleText, NumberStyles.Float, CultureInfo.InvariantCulture, out var databaseUp) ||
                    (databaseUp != 0d && databaseUp != 1d))
                {
                    continue;
                }

                observedMySqlInstances++;
                if (databaseUp == 1d)
                    continue;

                var host = TryGetString(metric, "monitor_host", out var monitorHost)
                    ? monitorHost
                    : instance;

                alerts.Add(new MonitorAlert(
                    "mysql-database-down:" + host + ":" + job + ":" + instance,
                    "MySQLDatabaseDown",
                    "Critical",
                    "Firing",
                    host,
                    "MySQL is not accepting connections (mysql_up = 0). The exporter is reachable, but the database is unavailable.",
                    now,
                    "MySQL",
                    false));
            }

            if (observedMySqlInstances == 0)
            {
                return new AlertSourceSnapshot(
                    "MySQL",
                    false,
                    [],
                    "Prometheus did not return any mysql_up samples for the configured MySQL jobs.");
            }

            return new AlertSourceSnapshot("MySQL", true, alerts, null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return new AlertSourceSnapshot("MySQL", false, [], SafeError(ex));
        }
    }

    private async Task<AlertSourceSnapshot> FetchMySqlExporterHealthAsync(
        CancellationToken cancellationToken)
    {
        try
        {
            var uri = BuildUri(
                _options.PrometheusBaseUrl,
                "api/v1/query?query=up%7Bjob%3D%22mysql%22%7D");
            using var response = await _httpClient.GetAsync(uri, cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);

            var root = document.RootElement;
            if (GetString(root, "status") != "success" ||
                !root.TryGetProperty("data", out var data) ||
                !data.TryGetProperty("result", out var results) ||
                results.ValueKind != JsonValueKind.Array)
            {
                throw new InvalidDataException("Prometheus returned an invalid MySQL exporter health response.");
            }

            var alerts = new List<MonitorAlert>();
            var observedInstances = 0;
            var now = DateTimeOffset.UtcNow;

            foreach (var result in results.EnumerateArray())
            {
                if (!result.TryGetProperty("metric", out var metric) ||
                    metric.ValueKind != JsonValueKind.Object ||
                    !TryGetString(metric, "job", out var job) ||
                    !string.Equals(job, "mysql", StringComparison.OrdinalIgnoreCase) ||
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

                if (!double.TryParse(sampleText, NumberStyles.Float, CultureInfo.InvariantCulture, out var exporterUp) ||
                    (exporterUp != 0d && exporterUp != 1d))
                {
                    continue;
                }

                observedInstances++;
                if (exporterUp == 1d)
                    continue;

                var host = TryGetString(metric, "monitor_host", out var monitorHost)
                    ? monitorHost
                    : instance;

                alerts.Add(new MonitorAlert(
                    "mysql-exporter-down:" + host + ":" + job + ":" + instance,
                    "MySQLExporterDown",
                    "Critical",
                    "Firing",
                    host,
                    "Prometheus cannot scrape the MySQL Exporter. Database health is unknown until the exporter recovers.",
                    now,
                    "MySQL Exporter",
                    false));
            }

            if (observedInstances == 0)
            {
                return new AlertSourceSnapshot(
                    "MySQL Exporter",
                    false,
                    [],
                    "Prometheus did not return any up samples for the configured MySQL exporter jobs.");
            }

            return new AlertSourceSnapshot("MySQL Exporter", true, alerts, null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return new AlertSourceSnapshot("MySQL Exporter", false, [], SafeError(ex));
        }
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
        return !string.IsNullOrWhiteSpace(value);
    }

    public async Task<(MonitoredServiceState Service, AlertSourceSnapshot Alerts)> PollSqlServerStatusAsync(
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
                return CreateUnknownSqlServerSnapshot(
                    "Prometheus did not return the MSSQLSERVER service metric.");
            }

            var sample = results[0];
            if (!sample.TryGetProperty("value", out var value) ||
                value.ValueKind != JsonValueKind.Array ||
                value.GetArrayLength() < 2 ||
                value[1].ValueKind != JsonValueKind.String)
            {
                return CreateUnknownSqlServerSnapshot(
                    "Prometheus returned an invalid MSSQLSERVER service metric.");
            }

            var observedAt = DateTimeOffset.UtcNow;
            return value[1].GetString() switch
            {
                "1" => (
                    new MonitoredServiceState("Microsoft SQL Server", 1, 1),
                    new AlertSourceSnapshot("Microsoft SQL Server", true, [], null)),
                "0" => (
                    new MonitoredServiceState("Microsoft SQL Server", 1, 0),
                    new AlertSourceSnapshot(
                        "Microsoft SQL Server",
                        true,
                        [
                            new MonitorAlert(
                                "mssql-database-down:localhost:MSSQLSERVER",
                                "Microsoft SQL Server is down",
                                "Critical",
                                "Firing",
                                "Windows 11 - Notebook",
                                "The SQL Server Database Engine service (MSSQLSERVER) is stopped.",
                                observedAt,
                                "Microsoft SQL Server",
                                false)
                        ],
                        null)),
                _ => CreateUnknownSqlServerSnapshot(
                    "Prometheus returned an unsupported MSSQLSERVER service state.")
            };
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return CreateUnknownSqlServerSnapshot(SafeError(ex));
        }
    }

    private static (MonitoredServiceState Service, AlertSourceSnapshot Alerts)
        CreateUnknownSqlServerSnapshot(string error) =>
        (
            new MonitoredServiceState("Microsoft SQL Server", 0, 0),
            new AlertSourceSnapshot("Microsoft SQL Server", false, [], error)
        );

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
