using ITNotifier.Application.Alerts;
using ITNotifier.Domain.Alerts;

namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Polls every configured source independently and applies the combined snapshots once.
/// Unexpected adapter failures become unavailable snapshots, never successful empty snapshots.
/// </summary>
public sealed class MonitoringPollingCoordinator
{
    private readonly IMonitoringSource[] _sources;
    private readonly IAlertSnapshotProcessor _processor;

    public MonitoringPollingCoordinator(
        IEnumerable<IMonitoringSource> sources,
        IAlertSnapshotProcessor processor)
    {
        _sources = sources?.ToArray() ?? throw new ArgumentNullException(nameof(sources));
        _processor = processor ?? throw new ArgumentNullException(nameof(processor));

        if (_sources.Length == 0)
            throw new InvalidOperationException("At least one monitoring source must be configured.");
    }

    public async Task<MonitoringPollResult> PollOnceAsync(
        DateTimeOffset occurredAt,
        CancellationToken cancellationToken)
    {
        if (occurredAt == default)
            throw new ArgumentOutOfRangeException(nameof(occurredAt));

        var snapshots = await Task.WhenAll(
            _sources.Select(source => PollSafelyAsync(source, cancellationToken)));

        var alerts = await _processor.ApplyAsync(snapshots, occurredAt, cancellationToken);
        return new MonitoringPollResult(snapshots, alerts);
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
}
