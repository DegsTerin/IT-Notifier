namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Counts derived from the currently persisted incident state and event history.
/// </summary>
public sealed record MonitoringMetrics(
    int ActiveAlertCount,
    int CriticalAlertCount,
    int WarningAlertCount,
    int InformationAlertCount,
    int EventsToday);
