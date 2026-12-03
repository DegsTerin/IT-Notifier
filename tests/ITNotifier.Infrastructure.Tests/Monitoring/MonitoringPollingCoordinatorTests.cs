using ITNotifier.Application.Alerts;
using ITNotifier.Application.Monitoring;
using ITNotifier.Domain.Alerts;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Monitoring;

public sealed class MonitoringPollingCoordinatorTests
{
    [Fact]
    public async Task Polls_each_source_and_applies_one_combined_snapshot()
    {
        var occurredAt = new DateTimeOffset(2026, 12, 3, 15, 30, 0, TimeSpan.Zero);
        var prometheus = new StubSource(
            "Prometheus",
            _ => Task.FromResult(new AlertSourceSnapshot("Prometheus", true, [], null)));
        var grafana = new StubSource(
            "Grafana",
            _ => Task.FromResult(new AlertSourceSnapshot("Grafana", true, [], null)));
        var processor = new StubProcessor();
        var coordinator = new MonitoringPollingCoordinator([prometheus, grafana], processor);

        var result = await coordinator.PollOnceAsync(occurredAt, CancellationToken.None);

        Assert.Equal(2, result.Sources.Count);
        Assert.All(result.Sources, source => Assert.True(source.IsAvailable));
        Assert.Equal(2, processor.Snapshots!.Count);
        Assert.Equal(occurredAt, processor.OccurredAt);
    }

    [Fact]
    public async Task Unexpected_adapter_failure_becomes_unavailable_without_exposing_exception_details()
    {
        var source = new StubSource(
            "Grafana",
            _ => throw new InvalidOperationException("sensitive internal detail"));
        var processor = new StubProcessor();
        var coordinator = new MonitoringPollingCoordinator([source], processor);

        var result = await coordinator.PollOnceAsync(DateTimeOffset.UtcNow, CancellationToken.None);

        var snapshot = Assert.Single(result.Sources);
        Assert.False(snapshot.IsAvailable);
        Assert.Empty(snapshot.Alerts);
        Assert.Equal("The monitoring adapter failed unexpectedly.", snapshot.Error);
        Assert.Single(processor.Snapshots!);
    }

    [Fact]
    public async Task Polls_and_persists_inventory_independently_from_alert_sources()
    {
        var occurredAt = new DateTimeOffset(2026, 12, 3, 16, 0, 0, TimeSpan.Zero);
        var inventory = new MonitoringInventorySnapshot(
            true,
            occurredAt,
            occurredAt,
            null,
            [new MonitoredEnvironmentStatus("Windows 11 - Notebook", 1, 1, [])]);
        var source = new StubInventorySource(inventory);
        var store = new StubInventoryStore();
        var coordinator = new MonitoringPollingCoordinator(
            [new StubSource("Prometheus", _ =>
                Task.FromResult(new AlertSourceSnapshot("Prometheus", true, [], null)))],
            new StubProcessor(),
            source,
            store);

        var result = await coordinator.PollOnceAsync(occurredAt, CancellationToken.None);

        Assert.Same(inventory, result.Inventory);
        Assert.Same(inventory, store.Saved);
    }

    [Fact]
    public async Task Inventory_persistence_failure_does_not_skip_incident_processing()
    {
        var occurredAt = new DateTimeOffset(2026, 12, 3, 16, 0, 0, TimeSpan.Zero);
        var inventory = new MonitoringInventorySnapshot(true, occurredAt, occurredAt, null, []);
        var processor = new StubProcessor();
        var coordinator = new MonitoringPollingCoordinator(
            [new StubSource("Prometheus", _ =>
                Task.FromResult(new AlertSourceSnapshot("Prometheus", true, [], null)))],
            processor,
            new StubInventorySource(inventory),
            new StubInventoryStore(shouldFail: true));

        var result = await coordinator.PollOnceAsync(occurredAt, CancellationToken.None);

        Assert.True(processor.WasCalled);
        Assert.NotNull(result.InventoryPersistenceError);
        Assert.Same(inventory, result.Inventory);
    }

    [Fact]
    public async Task Caller_cancellation_is_propagated()
    {
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        var source = new StubSource(
            "Prometheus",
            token => Task.FromCanceled<AlertSourceSnapshot>(token));
        var coordinator = new MonitoringPollingCoordinator([source], new StubProcessor());

        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => coordinator.PollOnceAsync(DateTimeOffset.UtcNow, cancellation.Token));
    }

    private sealed class StubSource(
        string name,
        Func<CancellationToken, Task<AlertSourceSnapshot>> poll) : IMonitoringSource
    {
        public string Name => name;

        public Task<AlertSourceSnapshot> PollAsync(CancellationToken cancellationToken) =>
            poll(cancellationToken);
    }

    private sealed class StubInventorySource(MonitoringInventorySnapshot snapshot)
        : IMonitoringInventorySource
    {
        public Task<MonitoringInventorySnapshot> PollAsync(
            DateTimeOffset attemptedAt,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return Task.FromResult(snapshot);
        }
    }

    private sealed class StubInventoryStore(bool shouldFail = false) : IMonitoringInventoryStore
    {
        public MonitoringInventorySnapshot? Saved { get; private set; }

        public Task SaveAsync(
            MonitoringInventorySnapshot snapshot,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (shouldFail)
                throw new InvalidOperationException("Simulated inventory database failure.");
            Saved = snapshot;
            return Task.CompletedTask;
        }
    }

    private sealed class StubProcessor : IAlertSnapshotProcessor
    {
        public IReadOnlyList<AlertSourceSnapshot>? Snapshots { get; private set; }
        public DateTimeOffset? OccurredAt { get; private set; }
        public bool WasCalled { get; private set; }

        public Task<AlertStateSnapshot> ApplyAsync(
            IReadOnlyList<AlertSourceSnapshot> snapshots,
            DateTimeOffset occurredAt,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            WasCalled = true;
            Snapshots = snapshots;
            OccurredAt = occurredAt;
            return Task.FromResult(new AlertStateSnapshot([], []));
        }
    }
}
