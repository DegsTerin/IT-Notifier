using System.Net.Http.Json;
using System.Text.Json;
using ITNotifier.Application.Monitoring;
using ITNotifier.Domain.Alerts;

namespace ITNotifier.Infrastructure.Monitoring;

/// <summary>
/// Reads active alerts from the Prometheus v1 alerts endpoint.
/// The adapter never changes incident state or stores credentials.
/// </summary>
public sealed class PrometheusAlertSource(HttpClient httpClient) : IMonitoringSource
{
    public string Name => "Prometheus";

    public async Task<AlertSourceSnapshot> PollAsync(CancellationToken cancellationToken)
    {
        try
        {
            using var response = await httpClient.GetAsync(
                new Uri("api/v1/alerts", UriKind.Relative),
                HttpCompletionOption.ResponseHeadersRead,
                cancellationToken);
            response.EnsureSuccessStatusCode();

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
            var root = document.RootElement;

            if (!string.Equals(AlertPayloadParser.GetString(root, "status"), "success", StringComparison.OrdinalIgnoreCase) ||
                !root.TryGetProperty("data", out var data) ||
                data.ValueKind != JsonValueKind.Object ||
                !data.TryGetProperty("alerts", out var alertArray) ||
                alertArray.ValueKind != JsonValueKind.Array)
            {
                throw new InvalidDataException("Prometheus returned an invalid alerts response.");
            }

            var alerts = new List<MonitorAlert>();
            foreach (var item in alertArray.EnumerateArray())
            {
                var state = AlertPayloadParser.GetString(item, "state")?.ToLowerInvariant();
                if (state is not ("firing" or "pending"))
                    continue;

                var labels = AlertPayloadParser.ReadStringDictionary(item, "labels");
                var annotations = AlertPayloadParser.ReadStringDictionary(item, "annotations");
                alerts.Add(AlertPayloadParser.CreateAlert(
                    labels,
                    annotations,
                    state == "pending" ? "Pending" : "Firing",
                    Name,
                    AlertPayloadParser.ParseDate(AlertPayloadParser.GetString(item, "activeAt"))));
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
