using ITNotifier.Domain.Alerts;

namespace ITNotifier.Application.Alerts;

/// <summary>
/// Applies a set of source snapshots to the incident lifecycle.
/// Implementations must preserve last-known alerts for unavailable sources.
/// </summary>
public interface IAlertSnapshotProcessor
{
    Task<AlertStateSnapshot> ApplyAsync(
        IReadOnlyList<AlertSourceSnapshot> snapshots,
        CancellationToken cancellationToken);
}
