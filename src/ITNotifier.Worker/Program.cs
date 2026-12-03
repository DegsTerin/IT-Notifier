using System.Net.Http.Headers;
using Microsoft.Extensions.DependencyInjection;
using ITNotifier.Application.Monitoring;
using ITNotifier.Infrastructure.Monitoring;
using Microsoft.Extensions.Hosting;

var builder = Host.CreateApplicationBuilder(args);

var prometheusBaseUrl = builder.Configuration["Monitoring:Prometheus:BaseUrl"]
    ?? "http://127.0.0.1:9090/";
var grafanaBaseUrl = builder.Configuration["Monitoring:Grafana:BaseUrl"]
    ?? "http://127.0.0.1:3000/";
var grafanaBearerToken = builder.Configuration["Monitoring:Grafana:BearerToken"];

builder.Services.AddHttpClient<PrometheusAlertSource>(client =>
{
    client.BaseAddress = new Uri(prometheusBaseUrl, UriKind.Absolute);
    client.Timeout = TimeSpan.FromSeconds(6);
});
builder.Services.AddHttpClient<GrafanaAlertSource>(client =>
{
    client.BaseAddress = new Uri(grafanaBaseUrl, UriKind.Absolute);
    client.Timeout = TimeSpan.FromSeconds(6);
    if (!string.IsNullOrWhiteSpace(grafanaBearerToken))
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", grafanaBearerToken);
});

builder.Services.AddTransient<IMonitoringSource>(services =>
    services.GetRequiredService<PrometheusAlertSource>());
builder.Services.AddTransient<IMonitoringSource>(services =>
    services.GetRequiredService<GrafanaAlertSource>());

using var host = builder.Build();

// Source adapters are registered and independently testable. The Worker does
// not start polling until transactional incident persistence is implemented.
await host.RunAsync();
