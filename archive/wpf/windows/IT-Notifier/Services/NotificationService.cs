using System.Media;
using ITNotifier.Models;
using Microsoft.Windows.AppNotifications;
using Microsoft.Windows.AppNotifications.Builder;

namespace ITNotifier.Services;

public sealed class NotificationService
{
    private readonly NotifierOptions _options;

    public NotificationService(NotifierOptions options)
    {
        _options = options;
    }

    public void Notify(AlertEvent alert)
    {
        if (alert.Transition == "Pending")
            return;

        PlaySound(alert);

        if (!_options.NotificationsEnabled)
            return;

        var title = alert.Transition switch
        {
            "Resolved" => "Recovered: " + alert.Title,
            "Escalated" => "Severity increased: " + alert.Title,
            _ => alert.Severity + ": " + alert.Title
        };

        var body = alert.Host + " | " + alert.Summary;
        if (body.Length > 220)
            body = body[..217] + "...";

        var manager = AppNotificationManager.Default;
        if (manager.Setting != AppNotificationSetting.Enabled)
        {
            throw new InvalidOperationException(
                "Windows app notifications are disabled or unsupported for IT-Notifier (" +
                manager.Setting + "). Enable notifications in Windows Settings > System > Notifications.");
        }

        var notification = new AppNotificationBuilder()
            .AddText(title)
            .AddText(body)
            .BuildNotification();

        manager.Show(notification);
    }

    private void PlaySound(AlertEvent alert)
    {
        if (!_options.SoundsEnabled)
            return;

        if (alert.Transition == "Resolved")
        {
            if (_options.RecoverySoundEnabled)
                ResolveSound(_options.RecoverySound, SystemSounds.Asterisk).Play();
            return;
        }

        if (alert.Severity.Equals("Critical", StringComparison.OrdinalIgnoreCase))
            ResolveSound(_options.CriticalSound, SystemSounds.Hand).Play();
        else
            ResolveSound(_options.WarningSound, SystemSounds.Exclamation).Play();
    }

    private static SystemSound ResolveSound(string? name, SystemSound fallback) =>
        name?.Trim().ToLowerInvariant() switch
        {
            "asterisk" => SystemSounds.Asterisk,
            "beep" => SystemSounds.Beep,
            "exclamation" => SystemSounds.Exclamation,
            "hand" => SystemSounds.Hand,
            "question" => SystemSounds.Question,
            _ => fallback
        };
}
