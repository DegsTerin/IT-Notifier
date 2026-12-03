namespace ITNotifier.Application.Monitoring;

/// <summary>
/// One monitored service grouped under a Prometheus monitor_host label.
/// </summary>
public sealed record MonitoredServiceStatus(
    string Name,
    int TargetCount,
    int HealthyTargetCount,
    bool IsAvailable)
{
    public string Status => !IsAvailable || TargetCount <= 0
        ? "UNKNOWN"
        : HealthyTargetCount == TargetCount
            ? "UP"
            : HealthyTargetCount > 0
                ? "DEGRADED"
                : "DOWN";
}

/// <summary>
/// Availability summary for one infrastructure environment.
/// </summary>
public sealed record MonitoredEnvironmentStatus(
    string Name,
    int TargetCount,
    int HealthyTargetCount,
    IReadOnlyList<MonitoredServiceStatus> Services)
{
    public bool IsOnline => HealthyTargetCount > 0;
    public bool IsHealthy => TargetCount > 0 && HealthyTargetCount == TargetCount;
    public bool IsDegraded => IsOnline && UnhealthyTargetCount > 0;
    public int UnhealthyTargetCount => Math.Max(0, TargetCount - HealthyTargetCount);
}

/// <summary>
/// Latest Prometheus target inventory and its freshness metadata.
/// An unavailable poll may retain the last successful environment list.
/// </summary>
public sealed record MonitoringInventorySnapshot(
    bool IsAvailable,
    DateTimeOffset LastAttemptAt,
    DateTimeOffset? LastSuccessAt,
    string? LastError,
    IReadOnlyList<MonitoredEnvironmentStatus> Environments)
{
    public int OnlineCount => Environments.Count(environment => environment.IsOnline);
    public int TotalCount => Environments.Count;
    public int UnhealthyTargetCount => Environments.Sum(environment => environment.UnhealthyTargetCount);

    public static MonitoringInventorySnapshot Unavailable(
        DateTimeOffset attemptedAt,
        string error) =>
        new(false, attemptedAt, null, error, []);
}
