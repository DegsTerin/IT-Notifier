namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Retrieves infrastructure target health independently from alert polling.
/// </summary>
public interface IMonitoringInventorySource
{
    Task<MonitoringInventorySnapshot> PollAsync(
        DateTimeOffset attemptedAt,
        CancellationToken cancellationToken);
}
