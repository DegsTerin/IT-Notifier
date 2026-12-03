using System.IO;

namespace ITNotifier.Models;

public sealed record MonitorAlert(
    string Fingerprint,
    string Title,
    string Severity,
    string State,
    string Host,
    string Summary,
    DateTimeOffset StartsAt,
    string Source,
    bool IsSuppressed);

public sealed record AlertEvent(
    string EventKey,
    string Fingerprint,
    string Source,
    string Title,
    string Severity,
    string Transition,
    string Host,
    string Summary,
    DateTimeOffset StartsAt,
    DateTimeOffset OccurredAt);

public sealed record AlertSourceSnapshot(
    string Name,
    bool IsAvailable,
    IReadOnlyList<MonitorAlert> Alerts,
    string? Error);

public sealed record AlertStateSnapshot(
    IReadOnlyList<MonitorAlert> ActiveAlerts,
    IReadOnlyList<AlertEvent> Changes);

public sealed record MonitoredServiceState(
    string Name,
    int TargetCount,
    int HealthyTargetCount)
{
    public bool IsAvailable { get; init; } = true;

    public string Status => !IsAvailable || TargetCount <= 0
        ? "UNKNOWN"
        : HealthyTargetCount == TargetCount
            ? "UP"
            : HealthyTargetCount > 0
                ? "DEGRADED"
                : "DOWN";
}

public sealed record MonitoredEnvironmentState(
    string Name,
    int TargetCount,
    int HealthyTargetCount)
{
    public IReadOnlyList<MonitoredServiceState> Services { get; init; } = [];

    public bool IsOnline => HealthyTargetCount > 0;

    public bool IsHealthy => TargetCount > 0 && HealthyTargetCount == TargetCount;

    public bool IsDegraded => IsOnline && UnhealthyTargetCount > 0;

    public int UnhealthyTargetCount => Math.Max(0, TargetCount - HealthyTargetCount);
}

public sealed record MonitoredEnvironmentSnapshot(
    bool IsAvailable,
    IReadOnlyList<MonitoredEnvironmentState> Environments,
    string? Error)
{
    public int OnlineCount => Environments.Count(environment => environment.IsOnline);
    public int TotalCount => Environments.Count;
    public int UnhealthyTargetCount => Environments.Sum(environment => environment.UnhealthyTargetCount);

    public static MonitoredEnvironmentSnapshot Unavailable(string? error) =>
        new(false, [], error);
}

public sealed class NotifierOptions
{
    public string PrometheusBaseUrl { get; init; } = "http://127.0.0.1:9090/";
    public string GrafanaBaseUrl { get; init; } = "http://127.0.0.1:3000/";
    public string DashboardUrl { get; init; } = "http://127.0.0.1:3000/";
    public string GrafanaCredentialTarget { get; init; } = "IT-Notifier/Grafana";
    public int PollIntervalSeconds { get; init; } = 15;
    public int HistoryRetentionDays { get; init; } = 90;
    public bool NotificationsEnabled { get; init; } = true;
    public bool SoundsEnabled { get; init; } = true;
    public string CriticalSound { get; init; } = "Hand";
    public string WarningSound { get; init; } = "Exclamation";
    public string RecoverySound { get; init; } = "Asterisk";
    public bool RecoverySoundEnabled { get; init; }

    public static NotifierOptions Load()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "appsettings.json");
        if (!File.Exists(path))
            return new NotifierOptions();

        var options = System.Text.Json.JsonSerializer.Deserialize<NotifierOptions>(
            File.ReadAllText(path),
            new System.Text.Json.JsonSerializerOptions
            {
                PropertyNameCaseInsensitive = true
            }) ?? new NotifierOptions();

        ValidateBaseUrl(options.PrometheusBaseUrl, nameof(PrometheusBaseUrl));
        ValidateBaseUrl(options.GrafanaBaseUrl, nameof(GrafanaBaseUrl));
        ValidateBaseUrl(options.DashboardUrl, nameof(DashboardUrl));

        if (options.PollIntervalSeconds is < 5 or > 300)
            throw new InvalidOperationException("PollIntervalSeconds must be between 5 and 300.");

        if (options.HistoryRetentionDays is < 1 or > 3650)
            throw new InvalidOperationException("HistoryRetentionDays must be between 1 and 3650.");

        return options;
    }

    private static void ValidateBaseUrl(string value, string settingName)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("http" or "https"))
        {
            throw new InvalidOperationException(
                settingName + " must be an absolute HTTP or HTTPS URL.");
        }

        if (!uri.IsLoopback)
        {
            throw new InvalidOperationException(
                settingName + " must point to a loopback address. Remote endpoints are disabled in this local MVP.");
        }
    }
}
