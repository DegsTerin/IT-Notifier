using ITNotifier.Domain.Alerts;

namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Read-only dashboard contract consumed by the API and PWA.
/// </summary>
public sealed record MonitoringDashboardSnapshot(
    DateTimeOffset GeneratedAt,
    string OverallHealth,
    MonitoringMetrics Metrics,
    IReadOnlyList<MonitoringSourceStatus> Sources,
    MonitoringInventorySnapshot Inventory,
    IReadOnlyList<MonitorAlert> ActiveAlerts,
    IReadOnlyList<AlertEvent> RecentEvents,
    IReadOnlyList<SourceHealthEvent> RecentSourceEvents);
