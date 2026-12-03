namespace ITNotifier.Domain.Alerts;

/// <summary>
/// Platform-neutral representation of a source alert.
/// Field names and semantics intentionally mirror the current WPF model.
/// </summary>
public sealed record MonitorAlert(
    string Fingerprint,
    string Title,
    AlertSeverity Severity,
    string State,
    string Host,
    string Summary,
    DateTimeOffset StartsAt,
    string Source,
    bool IsSuppressed);

public sealed record AlertSourceSnapshot(
    string Name,
    bool IsAvailable,
    IReadOnlyList<MonitorAlert> Alerts,
    string? Error);

public sealed record AlertEvent(
    string EventKey,
    string Fingerprint,
    string Source,
    string Title,
    AlertSeverity Severity,
    string Transition,
    string Host,
    string Summary,
    DateTimeOffset StartsAt,
    DateTimeOffset OccurredAt);

public sealed record SourceHealthEvent(
    string EventKey,
    string Source,
    string Transition,
    AlertSeverity Severity,
    string Message,
    DateTimeOffset OccurredAt);

public sealed record AlertStateSnapshot(
    IReadOnlyList<MonitorAlert> ActiveAlerts,
    IReadOnlyList<AlertEvent> Changes,
    IReadOnlyList<SourceHealthEvent>? SourceHealthChanges = null);
