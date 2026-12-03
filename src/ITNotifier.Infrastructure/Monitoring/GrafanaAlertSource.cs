using System.Net.Http.Headers;
using System.Text.Json;
using ITNotifier.Application.Monitoring;
using ITNotifier.Domain.Alerts;

namespace ITNotifier.Infrastructure.Monitoring;

/// <summary>
/// Reads Grafana Alertmanager v2 alerts using a server-side bearer token.
/// The token is supplied through HttpClient configuration and is never returned.
/// </summary>
public sealed class GrafanaAlertSource(HttpClient httpClient) : IMonitoringSource
{
    public string Name => "Grafana";

    public async Task<AlertSourceSnapshot> PollAsync(CancellationToken cancellationToken)
    {
        try
        {
            if (httpClient.DefaultRequestHeaders.Authorization is not { Scheme: "Bearer" })
            {
                return new AlertSourceSnapshot(
                    Name,
                    false,
                    [],
                    "Grafana API bearer token is not configured on the backend.");
            }

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                new Uri("api/alertmanager/grafana/api/v2/alerts", UriKind.Relative));
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

            using var response = await httpClient.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
            var root = document.RootElement;
            var alertArray = root.ValueKind == JsonValueKind.Array
                ? root
                : root.ValueKind == JsonValueKind.Object &&
                  root.TryGetProperty("data", out var data) &&
                  data.ValueKind == JsonValueKind.Array
                    ? data
                    : default;

            if (alertArray.ValueKind != JsonValueKind.Array)
                throw new InvalidDataException("Grafana returned an invalid Alertmanager v2 response.");

            var alerts = new List<MonitorAlert>();
            foreach (var item in alertArray.EnumerateArray())
            {
                var labels = AlertPayloadParser.ReadStringDictionary(item, "labels");
                var annotations = AlertPayloadParser.ReadStringDictionary(item, "annotations");
                var status = item.TryGetProperty("status", out var statusElement)
                    ? AlertPayloadParser.GetString(statusElement, "state") ?? AlertPayloadParser.GetString(item, "state")
                    : AlertPayloadParser.GetString(item, "state");

                var suppressed = string.Equals(status, "suppressed", StringComparison.OrdinalIgnoreCase);
                alerts.Add(AlertPayloadParser.CreateAlert(
                    labels,
                    annotations,
                    suppressed ? "Suppressed" : "Firing",
                    Name,
                    AlertPayloadParser.ParseDate(AlertPayloadParser.GetString(item, "startsAt")),
                    suppressed));
            }

            return new AlertSourceSnapshot(Name, true, alerts, null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            return new AlertSourceSnapshot(Name, false, [], AlertPayloadParser.SafeError(exception));
        }
    }
}
