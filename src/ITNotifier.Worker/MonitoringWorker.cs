using ITNotifier.Application.Monitoring;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ITNotifier.Worker;

/// <summary>
/// Runs monitoring cycles independently of connected clients.
/// A single Worker instance is required until distributed polling ownership is added.
/// </summary>
public sealed class MonitoringWorker(
    IServiceScopeFactory scopeFactory,
    ILogger<MonitoringWorker> logger,
    MonitoringWorkerOptions options) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        logger.LogInformation(
            "IT-Notifier monitoring worker started. Poll interval: {PollIntervalSeconds} seconds.",
            options.PollIntervalSeconds);

        while (!stoppingToken.IsCancellationRequested)
        {
            var cycleStartedAt = DateTimeOffset.UtcNow;

            try
            {
                using var scope = scopeFactory.CreateScope();
                var coordinator = scope.ServiceProvider
                    .GetRequiredService<MonitoringPollingCoordinator>();

                var result = await coordinator.PollOnceAsync(cycleStartedAt, stoppingToken);

                foreach (var source in result.Sources)
                {
                    if (source.IsAvailable)
                    {
                        logger.LogInformation(
                            "Monitoring source {SourceName} is available. Active alerts: {AlertCount}.",
                            source.Name,
                            source.Alerts.Count);
                    }
                    else
                    {
                        logger.LogWarning(
                            "Monitoring source {SourceName} is unavailable: {Error}",
                            source.Name,
                            source.Error);
                    }
                }

                if (result.Inventory is { } inventory)
                {
                    if (inventory.IsAvailable)
                    {
                        logger.LogInformation(
                            "Prometheus inventory poll completed. Environments online: {OnlineCount}/{TotalCount}; unhealthy targets: {UnhealthyTargetCount}.",
                            inventory.OnlineCount,
                            inventory.TotalCount,
                            inventory.UnhealthyTargetCount);
                    }
                    else
                    {
                        logger.LogWarning(
                            "Prometheus inventory is unavailable. Last successful data is retained: {Error}",
                            inventory.LastError);
                    }
                }

                if (!string.IsNullOrWhiteSpace(result.InventoryPersistenceError))
                {
                    logger.LogWarning(
                        "{InventoryPersistenceError}",
                        result.InventoryPersistenceError);
                }

                foreach (var sourceChange in result.Alerts.SourceHealthChanges ?? [])
                {
                    if (sourceChange.Transition == "Unavailable")
                    {
                        logger.LogWarning(
                            "Monitoring source {SourceName} became unavailable: {Message}",
                            sourceChange.Source,
                            sourceChange.Message);
                    }
                    else
                    {
                        logger.LogInformation(
                            "Monitoring source {SourceName} recovered: {Message}",
                            sourceChange.Source,
                            sourceChange.Message);
                    }
                }

                if (result.Alerts.Changes.Count > 0)
                {
                    logger.LogInformation(
                        "Monitoring cycle recorded {TransitionCount} incident transitions.",
                        result.Alerts.Changes.Count);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogError(exception, "The IT-Notifier monitoring cycle failed.");
            }

            var elapsed = DateTimeOffset.UtcNow - cycleStartedAt;
            var remaining = TimeSpan.FromSeconds(options.PollIntervalSeconds) - elapsed;
            if (remaining > TimeSpan.Zero)
            {
                try
                {
                    await Task.Delay(remaining, stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
            }
        }

        logger.LogInformation("IT-Notifier monitoring worker stopped.");
    }
}
