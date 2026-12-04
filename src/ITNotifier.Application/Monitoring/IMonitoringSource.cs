using ITNotifier.Domain.Alerts;

namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Adapter contract for one independently polled monitoring source.
/// Implementations must return unavailable snapshots on source failures and
/// must honour cancellation. They must not mutate incident history.
/// </summary>
public interface IMonitoringSource
{
    string Name { get; }

    Task<AlertSourceSnapshot> PollAsync(CancellationToken cancellationToken);
}
