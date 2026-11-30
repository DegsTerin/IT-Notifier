using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using InfrastructureNotifier.Models;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Hosting;

namespace InfrastructureNotifier.Services;

public sealed class WebhookServer : IAsyncDisposable
{
    private readonly string _token;
    private readonly AlertStore _store;
    private WebApplication? _app;

    public event Action<AlertEvent>? AlertReceived;

    public WebhookServer(string token, AlertStore store)
    {
        _token = token;
        _store = store;
    }

    public async Task StartAsync(CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(_token) || _token.Length < 32)
            throw new InvalidOperationException(
                "Set INFRA_NOTIFIER_WEBHOOK_TOKEN to a random secret of at least 32 characters.");

        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://0.0.0.0:8765");
        _app = builder.Build();

        _app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
        _app.MapPost("/api/webhooks/grafana", (HttpContext context) => HandleAsync(context, "grafana"));
        _app.MapPost("/api/webhooks/alertmanager", (HttpContext context) => HandleAsync(context, "alertmanager"));

        await _app.StartAsync(cancellationToken);
    }

    private async Task<IResult> HandleAsync(HttpContext context, string source)
    {
        if (!IsAuthorised(context.Request.Headers.Authorization.ToString()))
            return Results.Unauthorized();

        if (context.Request.ContentLength is > 1_048_576)
            return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);

        if (context.Request.ContentType is null ||
            !context.Request.ContentType.StartsWith("application/json", StringComparison.OrdinalIgnoreCase))
            return Results.BadRequest(new { error = "Content-Type must be application/json." });

        try
        {
            using var document = await JsonDocument.ParseAsync(
                context.Request.Body,
                new JsonDocumentOptions { MaxDepth = 32 },
                context.RequestAborted);

            if (!document.RootElement.TryGetProperty("alerts", out var alerts) ||
                alerts.ValueKind != JsonValueKind.Array)
                return Results.BadRequest(new { error = "The payload must contain an alerts array." });

            var accepted = 0;
            foreach (var item in alerts.EnumerateArray())
            {
                var alert = Normalise(item, source);
                if (alert is null || !_store.TryAdd(alert))
                    continue;

                accepted++;
                AlertReceived?.Invoke(alert);
            }

            return Results.Accepted(value: new { accepted, source });
        }
        catch (JsonException)
        {
            return Results.BadRequest(new { error = "Invalid JSON payload." });
        }
    }

    private bool IsAuthorised(string header)
    {
        const string prefix = "Bearer ";
        if (!header.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            return false;

        var supplied = Encoding.UTF8.GetBytes(header[prefix.Length..].Trim());
        var expected = Encoding.UTF8.GetBytes(_token);
        return supplied.Length == expected.Length &&
               CryptographicOperations.FixedTimeEquals(supplied, expected);
    }

    private static AlertEvent? Normalise(JsonElement item, string source)
    {
        var labels = GetObject(item, "labels");
        var annotations = GetObject(item, "annotations");

        var fingerprint = GetString(item, "fingerprint");
        if (string.IsNullOrWhiteSpace(fingerprint))
        {
            var fingerprintInput = labels.ValueKind == JsonValueKind.Object
                ? labels.GetRawText()
                : item.GetRawText();
            fingerprint = Convert.ToHexString(
                SHA256.HashData(Encoding.UTF8.GetBytes(fingerprintInput)));
        }
        var title = GetString(labels, "alertname") ?? "Infrastructure alert";
        var severity = (GetString(labels, "severity") ?? "warning").ToLowerInvariant();
        var state = (GetString(item, "status") ?? "firing").ToLowerInvariant();
        if (state is "firing" or "alerting") state = "Firing";
        else if (state is "resolved" or "normal") state = "Resolved";
        else state = "Unknown";

        var host = GetString(labels, "monitor_host")
            ?? GetString(labels, "host")
            ?? GetString(labels, "instance")
            ?? "Unknown";
        var summary = GetString(annotations, "summary")
            ?? GetString(annotations, "description")
            ?? GetString(labels, "details")
            ?? string.Empty;

        var startsAt = DateTimeOffset.UtcNow;
        if (DateTimeOffset.TryParse(GetString(item, "startsAt"), out var parsed))
            startsAt = parsed;

        var receivedAt = DateTimeOffset.UtcNow;
        var eventKey = $"{source}:{fingerprint}:{state}:{startsAt:O}";
        return new AlertEvent(eventKey, source, fingerprint, title, severity,
            state, host, summary, startsAt, receivedAt);
    }

    private static JsonElement GetObject(JsonElement parent, string name) =>
        parent.ValueKind == JsonValueKind.Object &&
        parent.TryGetProperty(name, out var value) &&
        value.ValueKind == JsonValueKind.Object
            ? value
            : default;

    private static string? GetString(JsonElement parent, string name) =>
        parent.ValueKind == JsonValueKind.Object &&
        parent.TryGetProperty(name, out var value) &&
        value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    public async ValueTask DisposeAsync()
    {
        if (_app is not null)
            await _app.DisposeAsync();
    }
}
