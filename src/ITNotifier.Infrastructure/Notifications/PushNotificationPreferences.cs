namespace ITNotifier.Infrastructure.Notifications;

/// <summary>
/// User-level filters applied when notification outbox events are expanded to devices.
/// </summary>
public sealed record PushNotificationPreferences(
    bool CriticalEnabled = true,
    bool WarningEnabled = true,
    bool InformationEnabled = true,
    bool IncidentRecoveryEnabled = true,
    bool SourceHealthEnabled = true);
