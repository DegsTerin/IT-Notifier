namespace ITNotifier.Domain.Alerts;

/// <summary>
/// Normalised severity values shared by every monitoring-source adapter.
/// The parser intentionally preserves the current WPF normalisation rules.
/// </summary>
public enum AlertSeverity
{
    Critical,
    Warning,
    Information
}

public static class AlertSeverityParser
{
    public static AlertSeverity Parse(string? value) =>
        value?.Trim().ToLowerInvariant() switch
        {
            "critical" or "page" => AlertSeverity.Critical,
            "warning" or "warn" => AlertSeverity.Warning,
            "info" or "informational" => AlertSeverity.Information,
            _ => AlertSeverity.Warning
        };
}
