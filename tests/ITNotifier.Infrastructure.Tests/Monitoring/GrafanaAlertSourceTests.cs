using System.Net;
using System.Net.Http.Headers;
using System.Text;
using ITNotifier.Domain.Alerts;
using ITNotifier.Infrastructure.Monitoring;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Monitoring;

public sealed class GrafanaAlertSourceTests
{
    [Fact]
    public async Task Sends_bearer_token_and_preserves_suppressed_alert_state()
    {
        const string payload = """
        [
          {
            "labels": {
              "alertname": "ServiceUnavailable",
              "monitor_host": "linux-host",
              "severity": "critical"
            },
            "annotations": { "description": "Service is unavailable." },
            "startsAt": "2026-12-03T10:00:00Z",
            "status": { "state": "suppressed" }
          }
        ]
        """;
        string? observedAuthorization = null;
        using var client = new HttpClient(new StubHandler(request =>
        {
            observedAuthorization = request.Headers.Authorization?.ToString();
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(payload, Encoding.UTF8, "application/json")
            };
        }))
        {
            BaseAddress = new Uri("http://grafana.test/")
        };
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "test-token");
        var source = new GrafanaAlertSource(client);

        var result = await source.PollAsync(CancellationToken.None);

        Assert.True(result.IsAvailable);
        Assert.Equal("Bearer test-token", observedAuthorization);
        var alert = Assert.Single(result.Alerts);
        Assert.True(alert.IsSuppressed);
        Assert.Equal("Suppressed", alert.State);
        Assert.Equal(AlertSeverity.Critical, alert.Severity);
    }

    [Fact]
    public async Task Missing_bearer_token_marks_source_unavailable()
    {
        using var client = new HttpClient(new StubHandler(_ =>
            new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("[]", Encoding.UTF8, "application/json")
            }))
        {
            BaseAddress = new Uri("http://grafana.test/")
        };
        var source = new GrafanaAlertSource(client);

        var result = await source.PollAsync(CancellationToken.None);

        Assert.False(result.IsAvailable);
        Assert.Empty(result.Alerts);
        Assert.True(result.Error?.Contains("token", StringComparison.OrdinalIgnoreCase));
    }

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> responseFactory)
        : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken) =>
            Task.FromResult(responseFactory(request));
    }
}
