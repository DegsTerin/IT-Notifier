namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Last-known health and polling timestamps for one monitoring source.
/// </summary>
public sealed record MonitoringSourceStatus(
    string Name,
    bool IsAvailable,
    DateTimeOffset LastAttemptAt,
    DateTimeOffset? LastSuccessAt,
    string? LastError);
