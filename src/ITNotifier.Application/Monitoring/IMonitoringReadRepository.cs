namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Provides a consistent, read-only view of monitoring and incident data.
/// </summary>
public interface IMonitoringReadRepository
{
    Task<MonitoringDashboardSnapshot> GetSnapshotAsync(
        int recentEventLimit,
        CancellationToken cancellationToken);

    Task<IReadOnlyList<ITNotifier.Domain.Alerts.AlertEvent>> GetIncidentHistoryAsync(
        int limit,
        int offset,
        CancellationToken cancellationToken);
}
