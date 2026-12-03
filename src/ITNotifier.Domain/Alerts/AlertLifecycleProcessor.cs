using System.Security.Cryptography;
using System.Text;

namespace ITNotifier.Domain.Alerts;

/// <summary>
/// Pure implementation of the current WPF incident lifecycle rules.
/// Persistence and transaction management belong to an infrastructure adapter.
/// </summary>
public sealed class AlertLifecycleProcessor
{
    public AlertProcessingResult Apply(
        AlertProcessingState previousState,
        IReadOnlyList<AlertSourceSnapshot> snapshots,
        DateTimeOffset occurredAt)
    {
        ArgumentNullException.ThrowIfNull(previousState);
        ArgumentNullException.ThrowIfNull(snapshots);

        var sourceAlerts = previousState.SourceAlerts.ToList();
        var baselinedSources = new HashSet<string>(
            previousState.BaselinedSources,
            StringComparer.OrdinalIgnoreCase);
        var previousTracked = Aggregate(sourceAlerts.Where(
            item => IsBaselined(baselinedSources, item.Source)));

        var newlyBaselinedSources = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var snapshot in snapshots.Where(item => item.IsAvailable))
        {
            if (!IsBaselined(baselinedSources, snapshot.Name))
            {
                newlyBaselinedSources.Add(snapshot.Name);
                baselinedSources.Add(snapshot.Name);
            }

            sourceAlerts.RemoveAll(item =>
                string.Equals(item.Source, snapshot.Name, StringComparison.OrdinalIgnoreCase));

            sourceAlerts.AddRange(snapshot.Alerts.Select(alert =>
                new SourceAlertRecord(snapshot.Name, alert with { Source = snapshot.Name })));
        }

        var current = Aggregate(sourceAlerts);
        var trackedCurrent = Aggregate(sourceAlerts.Where(item =>
            !newlyBaselinedSources.Contains(item.Source) &&
            IsBaselined(baselinedSources, item.Source)));

        var changes = new List<AlertEvent>();

        foreach (var pair in trackedCurrent)
        {
            if (!previousTracked.TryGetValue(pair.Key, out var oldAlert))
            {
                var transition = pair.Value.State == "Pending" ? "Pending" : "Firing";
                if (!pair.Value.IsSuppressed)
                    changes.Add(CreateEvent(pair.Value, transition, occurredAt));

                continue;
            }

            if (SeverityRank(pair.Value.Severity) > SeverityRank(oldAlert.Severity))
                changes.Add(CreateEvent(pair.Value, "Escalated", occurredAt));
            else if (oldAlert.State == "Pending" && pair.Value.State == "Firing")
                changes.Add(CreateEvent(pair.Value, "Firing", occurredAt));
        }

        foreach (var pair in previousTracked)
        {
            if (!trackedCurrent.ContainsKey(pair.Key))
                changes.Add(CreateEvent(pair.Value, "Resolved", occurredAt));
        }

        var nextState = new AlertProcessingState(
            sourceAlerts.ToArray(),
            baselinedSources);

        var activeAlerts = current.Values
            .OrderByDescending(alert => SeverityRank(alert.Severity))
            .ThenBy(alert => alert.Host, StringComparer.OrdinalIgnoreCase)
            .ToArray();

        return new AlertProcessingResult(
            nextState,
            new AlertStateSnapshot(activeAlerts, changes));
    }

    private static bool IsBaselined(IReadOnlySet<string> baselinedSources, string source) =>
        baselinedSources.Contains(source);

    private static Dictionary<string, MonitorAlert> Aggregate(IEnumerable<SourceAlertRecord> records) =>
        records
            .GroupBy(item => item.Alert.Fingerprint, StringComparer.Ordinal)
            .ToDictionary(
                group => group.Key,
                group =>
                {
                    var preferred = group
                        .Select(item => item.Alert)
                        .OrderByDescending(alert => SeverityRank(alert.Severity))
                        .ThenByDescending(alert => StateRank(alert.State))
                        .First();

                    var sources = group
                        .Select(item => item.Source)
                        .Distinct(StringComparer.OrdinalIgnoreCase)
                        .OrderBy(source => source, StringComparer.OrdinalIgnoreCase);

                    return preferred with
                    {
                        Source = string.Join(" + ", sources),
                        IsSuppressed = group.All(item => item.Alert.IsSuppressed)
                    };
                },
                StringComparer.Ordinal);

    private static int SeverityRank(AlertSeverity severity) => severity switch
    {
        AlertSeverity.Critical => 3,
        AlertSeverity.Warning => 2,
        _ => 1
    };

    private static int StateRank(string state) => state switch
    {
        "Firing" => 2,
        "Pending" => 1,
        _ => 0
    };

    private static string CreateEventKey(
        string fingerprint,
        string transition,
        DateTimeOffset occurredAt)
    {
        var identity = $"{fingerprint}|{transition}|{occurredAt.UtcDateTime.Ticks}";
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(identity));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static AlertEvent CreateEvent(
        MonitorAlert alert,
        string transition,
        DateTimeOffset occurredAt) =>
        new(
            CreateEventKey(alert.Fingerprint, transition, occurredAt),
            alert.Fingerprint,
            alert.Source,
            alert.Title,
            alert.Severity,
            transition,
            alert.Host,
            alert.Summary,
            alert.StartsAt,
            occurredAt);
}
