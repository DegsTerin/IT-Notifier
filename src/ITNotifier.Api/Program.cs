using System.Text.Json.Serialization;
using System.Security.Claims;
using ITNotifier.Api.Security;
using ITNotifier.Application.Monitoring;
using ITNotifier.Infrastructure.Database;
using ITNotifier.Infrastructure.Notifications;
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
            .WithMethods("GET", "POST", "PUT", "DELETE", "OPTIONS")
            .WithHeaders("Accept", "Authorization", "Content-Type")));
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

var webPushConfiguration = WebPushConfiguration.FromConfiguration(builder.Configuration);
if (webPushConfiguration is not null)
{
    builder.Services.AddSingleton(webPushConfiguration);
    builder.Services.AddSingleton(new PushSubscriptionCipher(webPushConfiguration.SubscriptionEncryptionKey));
    builder.Services.AddScoped<PostgresPushSubscriptionStore>();
    builder.Services.AddScoped<PostgresPushNotificationPreferencesStore>();
}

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

api.MapGet("/incidents/history", async (
    int? limit,
    int? offset,
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    var pageSize = Math.Clamp(limit ?? 50, 1, 200);
    var pageOffset = Math.Clamp(offset ?? 0, 0, 1_000_000);
    var rows = await repository.GetIncidentHistoryAsync(
        pageSize + 1,
        pageOffset,
        cancellationToken);
    var items = rows.Take(pageSize).ToArray();

    return Results.Ok(new
    {
        items,
        limit = pageSize,
        offset = pageOffset,
        hasMore = rows.Count > pageSize
    });
});

api.MapGet("/sources", async (
    IMonitoringReadRepository repository,
    CancellationToken cancellationToken) =>
{
    var snapshot = await repository.GetSnapshotAsync(1, cancellationToken);
    return Results.Ok(snapshot.Sources);
});

api.MapGet("/push/config", () => webPushConfiguration is null
    ? Results.Ok(new { enabled = false, publicKey = (string?)null })
    : Results.Ok(new { enabled = true, publicKey = webPushConfiguration.PublicKey }));

api.MapGet("/push/subscriptions", async (
    ClaimsPrincipal principal,
    IServiceProvider services,
    CancellationToken cancellationToken) =>
{
    var store = services.GetService<PostgresPushSubscriptionStore>();
    if (store is null)
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);

    var ownerId = GetPushOwnerId(principal, authenticationEnabled);
    if (ownerId is null)
        return Results.Unauthorized();

    var count = await store.CountAsync(ownerId, cancellationToken);
    return Results.Ok(new { count });
});

api.MapPost("/push/subscriptions", async (
    PushSubscriptionRequest request,
    ClaimsPrincipal principal,
    IServiceProvider services,
    CancellationToken cancellationToken) =>
{
    var store = services.GetService<PostgresPushSubscriptionStore>();
    if (webPushConfiguration is null || store is null)
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);

    var ownerId = GetPushOwnerId(principal, authenticationEnabled);
    if (ownerId is null)
        return Results.Unauthorized();

    if (!IsAllowedPushEndpoint(request.Endpoint) ||
        !IsValidP256dh(request.Keys?.P256dh) ||
        !IsValidBase64Url(request.Keys?.Auth, 16))
        return Results.BadRequest(new { error = "invalid_push_subscription" });

    await store.UpsertAsync(
        ownerId,
        request.Endpoint,
        request.Keys!.P256dh,
        request.Keys.Auth,
        cancellationToken);
    return Results.NoContent();
});

api.MapDelete("/push/subscriptions", async (
    PushSubscriptionDeleteRequest request,
    ClaimsPrincipal principal,
    IServiceProvider services,
    CancellationToken cancellationToken) =>
{
    var store = services.GetService<PostgresPushSubscriptionStore>();
    if (store is null)
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);

    var ownerId = GetPushOwnerId(principal, authenticationEnabled);
    if (ownerId is null)
        return Results.Unauthorized();

    if (!IsAllowedPushEndpoint(request.Endpoint))
        return Results.BadRequest(new { error = "invalid_push_endpoint" });

    await store.DeleteAsync(ownerId, request.Endpoint, cancellationToken);
    return Results.NoContent();
});

api.MapGet("/push/preferences", async (
    ClaimsPrincipal principal,
    IServiceProvider services,
    CancellationToken cancellationToken) =>
{
    var store = services.GetService<PostgresPushNotificationPreferencesStore>();
    if (store is null)
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);

    var ownerId = GetPushOwnerId(principal, authenticationEnabled);
    if (ownerId is null)
        return Results.Unauthorized();

    var preferences = await store.GetAsync(ownerId, cancellationToken);
    return Results.Ok(preferences);
});

api.MapPut("/push/preferences", async (
    PushNotificationPreferencesRequest request,
    ClaimsPrincipal principal,
    IServiceProvider services,
    CancellationToken cancellationToken) =>
{
    var store = services.GetService<PostgresPushNotificationPreferencesStore>();
    if (store is null)
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);

    var ownerId = GetPushOwnerId(principal, authenticationEnabled);
    if (ownerId is null)
        return Results.Unauthorized();

    var preferences = new PushNotificationPreferences(
        request.CriticalEnabled,
        request.WarningEnabled,
        request.InformationEnabled,
        request.IncidentRecoveryEnabled,
        request.SourceHealthEnabled);
    await store.SaveAsync(ownerId, preferences, cancellationToken);
    return Results.NoContent();
});

app.Run();

static string? GetPushOwnerId(ClaimsPrincipal principal, bool authenticationEnabled)
{
    if (!authenticationEnabled)
        return "development";

    var subject = principal.FindFirstValue("sub");
    return string.IsNullOrWhiteSpace(subject) ? null : subject;
}

static bool IsAllowedPushEndpoint(string? value)
{
    if (string.IsNullOrWhiteSpace(value) || value.Length > 4096 ||
        !Uri.TryCreate(value, UriKind.Absolute, out var uri) ||
        uri.Scheme != Uri.UriSchemeHttps ||
        !string.IsNullOrEmpty(uri.UserInfo) ||
        uri.Port != 443 ||
        !string.IsNullOrEmpty(uri.Fragment))
        return false;

    var host = uri.Host.ToLowerInvariant();
    return host == "fcm.googleapis.com" ||
           host.EndsWith(".fcm.googleapis.com", StringComparison.Ordinal) ||
           host == "updates.push.services.mozilla.com" ||
           host.EndsWith(".push.services.mozilla.com", StringComparison.Ordinal) ||
           host == "web.push.apple.com" ||
           host.EndsWith(".push.apple.com", StringComparison.Ordinal) ||
           host == "notify.windows.com" ||
           host.EndsWith(".notify.windows.com", StringComparison.Ordinal);
}

static bool IsValidP256dh(string? value)
{
    if (!TryDecodeBase64Url(value, out var bytes))
        return false;

    return bytes.Length == 65 && bytes[0] == 0x04;
}

static bool IsValidBase64Url(string? value, int expectedLength)
{
    if (string.IsNullOrWhiteSpace(value) || value.Length > 256 ||
        value.Any(character => !(char.IsAsciiLetterOrDigit(character) || character is '-' or '_')))
        return false;

    return TryDecodeBase64Url(value, out var bytes) && bytes.Length == expectedLength;
}

static bool TryDecodeBase64Url(string? value, out byte[] bytes)
{
    bytes = [];
    if (string.IsNullOrWhiteSpace(value) || value.Length > 256 ||
        value.Any(character => !(char.IsAsciiLetterOrDigit(character) || character is '-' or '_')))
        return false;

    try
    {
        var base64 = value.Replace('-', '+').Replace('_', '/');
        base64 = base64.PadRight((base64.Length + 3) / 4 * 4, '=');
        bytes = Convert.FromBase64String(base64);
        return true;
    }
    catch (FormatException)
    {
        return false;
    }
}

public sealed record PushSubscriptionRequest(
    string Endpoint,
    PushSubscriptionKeys? Keys);

public sealed record PushSubscriptionKeys(string P256dh, string Auth);

public sealed record PushSubscriptionDeleteRequest(string Endpoint);

public sealed record PushNotificationPreferencesRequest(
    bool CriticalEnabled,
    bool WarningEnabled,
    bool InformationEnabled,
    bool IncidentRecoveryEnabled,
    bool SourceHealthEnabled);

public partial class Program
{
}
