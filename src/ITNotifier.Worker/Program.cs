using System.Net.Http.Headers;
using ITNotifier.Application.Alerts;
using ITNotifier.Application.Monitoring;
using ITNotifier.Domain.Alerts;
using ITNotifier.Infrastructure.Database;
using ITNotifier.Infrastructure.Monitoring;
using ITNotifier.Infrastructure.Notifications;
using ITNotifier.Worker;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Npgsql;
using WebPush;

var builder = Host.CreateApplicationBuilder(args);

var prometheusBaseUrl = builder.Configuration["Monitoring:Prometheus:BaseUrl"]
    ?? "http://127.0.0.1:9090/";
var grafanaBaseUrl = builder.Configuration["Monitoring:Grafana:BaseUrl"]
    ?? "http://127.0.0.1:3000/";
var grafanaBearerToken = builder.Configuration["Monitoring:Grafana:BearerToken"];
var workerOptions = MonitoringWorkerOptions.FromConfiguration(builder.Configuration);

builder.Services.AddHttpClient<PrometheusAlertSource>(client =>
{
    client.BaseAddress = new Uri(prometheusBaseUrl, UriKind.Absolute);
    client.Timeout = TimeSpan.FromSeconds(6);
});
builder.Services.AddHttpClient<PrometheusTargetSource>(client =>
{
    client.BaseAddress = new Uri(prometheusBaseUrl, UriKind.Absolute);
    client.Timeout = TimeSpan.FromSeconds(6);
});
builder.Services.AddHttpClient<PrometheusSqlServerSource>(client =>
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
    services.GetRequiredService<PrometheusSqlServerSource>());
builder.Services.AddTransient<IMonitoringSource>(services =>
    services.GetRequiredService<GrafanaAlertSource>());
builder.Services.AddTransient<IMonitoringInventorySource>(services =>
    services.GetRequiredService<PrometheusTargetSource>());

var databaseConnectionString = builder.Configuration["ConnectionStrings:ITNotifier"];
if (!string.IsNullOrWhiteSpace(databaseConnectionString))
{
    builder.Services.AddSingleton(_ => NpgsqlDataSource.Create(databaseConnectionString));
    builder.Services.AddSingleton<PostgresDatabaseMigrator>();
    builder.Services.AddSingleton<AlertLifecycleProcessor>();
    builder.Services.AddScoped<IAlertSnapshotProcessor, PostgresAlertSnapshotProcessor>();
    builder.Services.AddScoped<IMonitoringInventoryStore, PostgresMonitoringInventoryStore>();
    builder.Services.AddScoped<MonitoringPollingCoordinator>();
    builder.Services.AddSingleton(workerOptions);
    builder.Services.AddHostedService<MonitoringWorker>();

    var webPushConfiguration = WebPushConfiguration.FromConfiguration(builder.Configuration);
    if (webPushConfiguration is not null)
    {
        builder.Services.AddSingleton(webPushConfiguration);
        builder.Services.AddSingleton(new PushSubscriptionCipher(webPushConfiguration.SubscriptionEncryptionKey));
        builder.Services.AddSingleton<IWebPushClient, WebPushClient>();
        builder.Services.AddSingleton<PostgresWebPushDispatcher>();
        builder.Services.AddHostedService<WebPushDeliveryWorker>();
    }
}

using var host = builder.Build();

// Apply the idempotent schema migrations when a database connection is configured.
// Hosted polling starts only after database migrations complete successfully.
var migrator = host.Services.GetService<PostgresDatabaseMigrator>();
if (migrator is not null)
    await migrator.MigrateAsync(CancellationToken.None);

await host.RunAsync();
