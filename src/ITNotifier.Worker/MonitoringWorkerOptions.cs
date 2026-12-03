using Microsoft.Extensions.Configuration;

namespace ITNotifier.Worker;

/// <summary>
/// Validated polling interval for the background monitoring worker.
/// </summary>
public sealed record MonitoringWorkerOptions(int PollIntervalSeconds)
{
    public static MonitoringWorkerOptions FromConfiguration(IConfiguration configuration)
    {
        var configured = configuration["Monitoring:PollIntervalSeconds"];
        var interval = int.TryParse(configured, out var parsed) ? parsed : 15;

        if (interval is < 5 or > 300)
        {
            throw new InvalidOperationException(
                "Monitoring:PollIntervalSeconds must be between 5 and 300.");
        }

        return new MonitoringWorkerOptions(interval);
    }
}
