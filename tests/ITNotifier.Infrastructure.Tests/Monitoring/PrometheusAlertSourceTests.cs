using System.Net;
using System.Text;
using ITNotifier.Domain.Alerts;
using ITNotifier.Infrastructure.Monitoring;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Monitoring;

public sealed class PrometheusAlertSourceTests
{
    [Fact]
    public async Task Parses_firing_and_pending_alerts_and_normalises_severity()
    {
        const string payload = """
        {
          "status": "success",
          "data": {
            "alerts": [
              {
                "state": "firing",
                "activeAt": "2026-12-03T10:00:00Z",
                "labels": {
                  "alertname": "HostDown",
                  "monitor_host": "windows-host",
                  "severity": "page",
                  "instance": "windows-host:9182"
                },
                "annotations": { "summary": "Windows exporter is unavailable." }
              },
              {
                "state": "pending",
                "activeAt": "2026-12-03T10:01:00Z",
                "labels": {
                  "alertname": "DiskWarning",
                  "monitor_host": "linux-host",
                  "severity": "warn"
                },
                "annotations": {}
              }
            ]
          }
        }
        """;

        using var client = CreateClient(payload);
        var source = new PrometheusAlertSource(client);

        var result = await source.PollAsync(CancellationToken.None);

        Assert.True(result.IsAvailable);
        Assert.Equal(2, result.Alerts.Count);
        Assert.Equal(AlertSeverity.Critical, result.Alerts[0].Severity);
        Assert.Equal("Firing", result.Alerts[0].State);
        Assert.Equal("Windows exporter is unavailable.", result.Alerts[0].Summary);
        Assert.Equal(AlertSeverity.Warning, result.Alerts[1].Severity);
        Assert.Equal("Pending", result.Alerts[1].State);
        Assert.Equal(24, result.Alerts[0].Fingerprint.Length);
    }

    [Fact]
    public async Task Invalid_success_payload_is_reported_as_source_unavailable()
    {
        using var client = CreateClient("""{"status":"success","data":{}}""");
        var source = new PrometheusAlertSource(client);

        var result = await source.PollAsync(CancellationToken.None);

        Assert.False(result.IsAvailable);
        Assert.Empty(result.Alerts);
        Assert.NotNull(result.Error);
    }

    private static HttpClient CreateClient(string payload) =>
        new(new StubHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json")
        }))
        {
            BaseAddress = new Uri("http://prometheus.test/")
        };

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> responseFactory)
        : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken) =>
            Task.FromResult(responseFactory(request));
    }
}
