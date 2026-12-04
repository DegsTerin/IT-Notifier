namespace ITNotifier.Domain.Alerts;

/// <summary>
/// Persistable input/output state for incident lifecycle processing.
/// A repository must load and save this state transactionally.
/// </summary>
public sealed record SourceAlertRecord(
    string Source,
    MonitorAlert Alert);

public sealed record AlertProcessingState(
    IReadOnlyList<SourceAlertRecord> SourceAlerts,
    IReadOnlySet<string> BaselinedSources)
{
    public static AlertProcessingState Empty { get; } = new(
        [],
        new HashSet<string>(StringComparer.OrdinalIgnoreCase));
}

public sealed record AlertProcessingResult(
    AlertProcessingState State,
    AlertStateSnapshot Snapshot);
