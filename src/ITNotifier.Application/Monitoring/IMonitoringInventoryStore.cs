namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Persists inventory poll status while retaining the last successful payload on failure.
/// </summary>
public interface IMonitoringInventoryStore
{
    Task SaveAsync(
        MonitoringInventorySnapshot snapshot,
        CancellationToken cancellationToken);
}
