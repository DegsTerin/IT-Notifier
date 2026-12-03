using ITNotifier.Application.Alerts;
using ITNotifier.Domain.Alerts;

namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Polls alert sources and the Prometheus target inventory independently.
/// Unexpected adapter failures become unavailable snapshots, never successful empty snapshots.
/// </summary>
public sealed class MonitoringPollingCoordinator
{
    private readonly IMonitoringSource[] _sources;
    private readonly IAlertSnapshotProcessor _processor;
    private readonly IMonitoringInventorySource? _inventorySource;
    private readonly IMonitoringInventoryStore? _inventoryStore;

    public MonitoringPollingCoordinator(
        IEnumerable<IMonitoringSource> sources,
        IAlertSnapshotProcessor processor,
        IMonitoringInventorySource? inventorySource = null,
        IMonitoringInventoryStore? inventoryStore = null)
    {
        _sources = sources?.ToArray() ?? throw new ArgumentNullException(nameof(sources));
        _processor = processor ?? throw new ArgumentNullException(nameof(processor));
        _inventorySource = inventorySource;
        _inventoryStore = inventoryStore;

        if (_sources.Length == 0)
            throw new InvalidOperationException("At least one monitoring source must be configured.");

        if ((_inventorySource is null) != (_inventoryStore is null))
            throw new ArgumentException(
                "The inventory source and inventory store must be configured together.");
    }

    public async Task<MonitoringPollResult> PollOnceAsync(
        DateTimeOffset occurredAt,
        CancellationToken cancellationToken)
    {
        if (occurredAt == default)
            throw new ArgumentOutOfRangeException(nameof(occurredAt));

        var inventoryTask = _inventorySource is null
            ? Task.FromResult<MonitoringInventorySnapshot?>(null)
            : PollInventorySafelyAsync(_inventorySource, occurredAt, cancellationToken);

        var snapshots = await Task.WhenAll(
            _sources.Select(source => PollSafelyAsync(source, cancellationToken)));
        var inventory = await inventoryTask;

        var alertsTask = _processor.ApplyAsync(snapshots, occurredAt, cancellationToken);
        var inventoryPersistenceTask = inventory is null || _inventoryStore is null
            ? Task.FromResult<string?>(null)
            : PersistInventorySafelyAsync(_inventoryStore, inventory, cancellationToken);

        // A persistence error in the inventory stream must not skip incident processing.
        await Task.WhenAll(alertsTask, inventoryPersistenceTask);

        return new MonitoringPollResult(
            snapshots,
            await alertsTask,
            inventory,
            await inventoryPersistenceTask);
    }

    private static async Task<AlertSourceSnapshot> PollSafelyAsync(
        IMonitoringSource source,
        CancellationToken cancellationToken)
    {
        try
        {
            return await source.PollAsync(cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return new AlertSourceSnapshot(
                source.Name,
                false,
                [],
                "The monitoring adapter failed unexpectedly.");
        }
    }

    private static async Task<MonitoringInventorySnapshot?> PollInventorySafelyAsync(
        IMonitoringInventorySource source,
        DateTimeOffset attemptedAt,
        CancellationToken cancellationToken)
    {
        try
        {
            return await source.PollAsync(attemptedAt, cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return MonitoringInventorySnapshot.Unavailable(
                attemptedAt,
                "The Prometheus inventory adapter failed unexpectedly.");
        }
    }

    private static async Task<string?> PersistInventorySafelyAsync(
        IMonitoringInventoryStore store,
        MonitoringInventorySnapshot inventory,
        CancellationToken cancellationToken)
    {
        try
        {
            await store.SaveAsync(inventory, cancellationToken);
            return null;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return "The Prometheus inventory snapshot could not be persisted. The last stored snapshot remains available.";
        }
    }
}
