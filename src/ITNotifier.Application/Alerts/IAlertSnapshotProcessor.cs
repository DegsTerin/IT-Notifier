using ITNotifier.Domain.Alerts;

namespace ITNotifier.Application.Alerts;

/// <summary>
/// Applies source snapshots to the incident lifecycle and persists the result atomically.
/// The caller supplies one occurrence instant and must reuse it when retrying the same operation.
/// </summary>
public interface IAlertSnapshotProcessor
{
    Task<AlertStateSnapshot> ApplyAsync(
        IReadOnlyList<AlertSourceSnapshot> snapshots,
        DateTimeOffset occurredAt,
        CancellationToken cancellationToken);
}
