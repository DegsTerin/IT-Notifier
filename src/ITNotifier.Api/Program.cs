using System.Text.Json.Serialization;
using ITNotifier.Application.Monitoring;
using ITNotifier.Infrastructure.Database;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
builder.Services.ConfigureHttpJsonOptions(options =>
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter()));

var connectionString = builder.Configuration["ConnectionStrings:ITNotifier"];
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException(
        "ConnectionStrings:ITNotifier must be configured before the API can start.");
}

// The API binds to loopback by default. Do not expose it through a reverse proxy
// or a public interface until authentication and HTTPS are configured.
var apiUrls = builder.Configuration["Api:Urls"] ?? "http://127.0.0.1:5080";
builder.WebHost.UseUrls(apiUrls);

var allowedOrigins = (builder.Configuration["Api:AllowedOrigins"] ?? string.Empty)
    .Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
if (allowedOrigins.Length > 0)
{
    builder.Services.AddCors(options => options.AddPolicy("PwaLocalDevelopment", policy =>
        policy.WithOrigins(allowedOrigins)
            .WithMethods("GET", "OPTIONS")
            .WithHeaders("Accept")));
}

builder.Services.AddSingleton(_ => NpgsqlDataSource.Create(connectionString));
builder.Services.AddSingleton<PostgresDatabaseMigrator>();
builder.Services.AddScoped<IMonitoringReadRepository, PostgresMonitoringReadRepository>();

var app = builder.Build();

if (allowedOrigins.Length > 0)
    app.UseCors("PwaLocalDevelopment");

app.UseExceptionHandler(handler => handler.Run(async context =>
{
    context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
    await context.Response.WriteAsJsonAsync(new
    {
        error = "monitoring_data_unavailable",
        message = "Monitoring data is temporarily unavailable."
    });
}));

// Ensure the API can start independently of the Worker startup order.
await app.Services.GetRequiredService<PostgresDatabaseMigrator>()
    .MigrateAsync(CancellationToken.None);

app.MapGet("/health/live", () => Results.Ok(new
{
    status = "alive",
    service = "it-notifier-api"
}));

app.MapGet("/health/ready", async (
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    await repository.GetSnapshotAsync(1, cancellationToken);
    return Results.Ok(new { status = "ready", database = "available" });
});

app.MapGet("/api/v1/monitoring/snapshot", async (
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    var snapshot = await repository.GetSnapshotAsync(50, cancellationToken);
    return Results.Ok(snapshot);
});

app.MapGet("/api/v1/alerts", async (
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    var snapshot = await repository.GetSnapshotAsync(1, cancellationToken);
    return Results.Ok(snapshot.ActiveAlerts);
});

app.MapGet("/api/v1/incidents", async (
    int? limit,
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    var boundedLimit = Math.Clamp(limit ?? 50, 1, 200);
    var snapshot = await repository.GetSnapshotAsync(boundedLimit, cancellationToken);
    return Results.Ok(snapshot.RecentEvents);
});

app.MapGet("/api/v1/sources", async (
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    var snapshot = await repository.GetSnapshotAsync(1, cancellationToken);
    return Results.Ok(snapshot.Sources);
});

app.Run();

public partial class Program
{
}
