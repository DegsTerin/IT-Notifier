using System.Net;
using System.Text;
using ITNotifier.Infrastructure.Monitoring;
using ITNotifier.Domain.Alerts;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Monitoring;

public sealed class PrometheusSqlServerSourceTests
{
    [Fact]
    public async Task Running_service_returns_available_source_without_alerts()
    {
        var source = CreateSource("""
        {
          "status": "success",
          "data": {
            "result": [
              { "metric": { "service": "MSSQLSERVER", "state": "running" }, "value": [ 1, "1" ] }
            ]
          }
        }
        """);

        var result = await source.PollAsync(CancellationToken.None);

        Assert.True(result.IsAvailable);
        Assert.Equal("Microsoft SQL Server", result.Name);
        Assert.Empty(result.Alerts);
        Assert.Null(result.Error);
    }

    [Fact]
    public async Task Stopped_service_creates_a_critical_incident()
    {
        var source = CreateSource("""
        {
          "status": "success",
          "data": {
            "result": [
              { "metric": { "service": "MSSQLSERVER", "state": "running" }, "value": [ 1, "0" ] }
            ]
          }
        }
        """);

        var result = await source.PollAsync(CancellationToken.None);

        Assert.True(result.IsAvailable);
        var alert = Assert.Single(result.Alerts);
        Assert.Equal("mssql-database-down:localhost:MSSQLSERVER", alert.Fingerprint);
        Assert.Equal("Microsoft SQL Server is down", alert.Title);
        Assert.Equal(AlertSeverity.Critical, alert.Severity);
        Assert.Equal("Windows 11 - Notebook", alert.Host);
        Assert.Equal("Firing", alert.State);
    }

    [Fact]
    public async Task Missing_metric_returns_unavailable_instead_of_healthy()
    {
        var source = CreateSource("""
        {
          "status": "success",
          "data": { "result": [] }
        }
        """);

        var result = await source.PollAsync(CancellationToken.None);

        Assert.False(result.IsAvailable);
        Assert.Empty(result.Alerts);
        Assert.NotNull(result.Error);
    }

    [Fact]
    public async Task Invalid_json_returns_unavailable_without_throwing()
    {
        var source = CreateSource("{ invalid json");

        var result = await source.PollAsync(CancellationToken.None);

        Assert.False(result.IsAvailable);
        Assert.Empty(result.Alerts);
    }

    private static PrometheusSqlServerSource CreateSource(string responseBody)
    {
        var handler = new StubHttpMessageHandler(_ =>
            new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(responseBody, Encoding.UTF8, "application/json")
            });
        var client = new HttpClient(handler)
        {
            BaseAddress = new Uri("https://prometheus.example/")
        };

        return new PrometheusSqlServerSource(client);
    }

    private sealed class StubHttpMessageHandler(
        Func<HttpRequestMessage, HttpResponseMessage> responseFactory) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return Task.FromResult(responseFactory(request));
        }
    }
}
