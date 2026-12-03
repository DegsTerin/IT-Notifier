using System.Text.Json.Serialization;
using ITNotifier.Api.Security;
using ITNotifier.Application.Monitoring;
using ITNotifier.Infrastructure.Database;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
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

var authenticationEnabled = builder.Configuration.GetValue<bool>("Authentication:Enabled");
var authority = builder.Configuration["Authentication:Authority"];
var audience = builder.Configuration["Authentication:Audience"];
var apiUrls = builder.Configuration["Api:Urls"] ?? "http://127.0.0.1:5080";
var allowedOrigins = (builder.Configuration["Api:AllowedOrigins"] ?? string.Empty)
    .Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

ApiSecurityConfigurationValidator.Validate(
    authenticationEnabled,
    builder.Environment.IsDevelopment(),
    apiUrls,
    authority,
    audience,
    allowedOrigins);

builder.WebHost.UseUrls(apiUrls);

if (allowedOrigins.Length > 0)
{
    builder.Services.AddCors(options => options.AddPolicy("BrowserClients", policy =>
        policy.WithOrigins(allowedOrigins)
            .WithMethods("GET", "OPTIONS")
            .WithHeaders("Accept", "Authorization")));
}

if (authenticationEnabled)
{
    builder.Services
        .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
        .AddJwtBearer(options =>
        {
            options.Authority = authority!;
            options.Audience = audience!;
            options.RequireHttpsMetadata = true;
            options.MapInboundClaims = false;
            options.TokenValidationParameters = new TokenValidationParameters
            {
                NameClaimType = "preferred_username",
                RoleClaimType = "roles"
            };
        });

    builder.Services.AddAuthorization();
}

builder.Services.AddSingleton(_ => NpgsqlDataSource.Create(connectionString));
builder.Services.AddSingleton<PostgresDatabaseMigrator>();
builder.Services.AddScoped<IMonitoringReadRepository, PostgresMonitoringReadRepository>();

var app = builder.Build();

app.UseExceptionHandler(handler => handler.Run(async context =>
{
    context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
    await context.Response.WriteAsJsonAsync(new
    {
        error = "monitoring_data_unavailable",
        message = "Monitoring data is temporarily unavailable."
    });
}));

if (allowedOrigins.Length > 0)
    app.UseCors("BrowserClients");

if (authenticationEnabled)
{
    app.UseAuthentication();
    app.UseAuthorization();
}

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

var api = app.MapGroup("/api/v1");
if (authenticationEnabled)
    api.RequireAuthorization();

api.MapGet("/monitoring/snapshot", async (
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    var snapshot = await repository.GetSnapshotAsync(50, cancellationToken);
    return Results.Ok(snapshot);
});

api.MapGet("/alerts", async (
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    var snapshot = await repository.GetSnapshotAsync(1, cancellationToken);
    return Results.Ok(snapshot.ActiveAlerts);
});

api.MapGet("/incidents", async (
    int? limit,
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    var boundedLimit = Math.Clamp(limit ?? 50, 1, 200);
    var snapshot = await repository.GetSnapshotAsync(boundedLimit, cancellationToken);
    return Results.Ok(snapshot.RecentEvents);
});

api.MapGet("/sources", async (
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
