using ITNotifier.Infrastructure.Notifications;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ITNotifier.Worker;

/// <summary>
/// Delivers committed notification outbox events independently of monitoring polls.
/// </summary>
public sealed class WebPushDeliveryWorker(
    PostgresWebPushDispatcher dispatcher,
    ILogger<WebPushDeliveryWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        logger.LogInformation("IT-Notifier Web Push delivery worker started.");

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var processed = await dispatcher.DispatchBatchAsync(25, stoppingToken);
                if (processed == 0)
                    await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogError(exception, "The Web Push delivery cycle failed.");
                await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);
            }
        }

        logger.LogInformation("IT-Notifier Web Push delivery worker stopped.");
    }
}
