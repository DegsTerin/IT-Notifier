using System.Media;
using InfraNotifier.Models;
using Microsoft.Windows.AppNotifications;
using Microsoft.Windows.AppNotifications.Builder;

namespace InfraNotifier.Services;

public sealed class NotificationService
{
    private readonly NotifierOptions _options;

    public NotificationService(NotifierOptions options)
    {
        _options = options;
    }

    public void Notify(AlertEvent alert)
    {
        if (!_options.NotificationsEnabled || alert.Transition == "Pending")
            return;

        PlaySound(alert);

        var title = alert.Transition switch
        {
            "Resolved" => "Recovered: " + alert.Title,
            "Escalated" => "Severity increased: " + alert.Title,
            _ => alert.Severity + ": " + alert.Title
        };

        var body = alert.Host + " | " + alert.Summary;
        if (body.Length > 220)
            body = body[..217] + "...";

        var notification = new AppNotificationBuilder()
            .AddText(title)
            .AddText(body)
            .BuildNotification();

        AppNotificationManager.Default.Show(notification);
    }

    private void PlaySound(AlertEvent alert)
    {
        if (!_options.SoundsEnabled)
            return;

        if (alert.Transition == "Resolved")
        {
            if (_options.RecoverySoundEnabled)
                SystemSounds.Asterisk.Play();
            return;
        }

        if (alert.Severity.Equals("Critical", StringComparison.OrdinalIgnoreCase))
            SystemSounds.Hand.Play();
        else
            SystemSounds.Exclamation.Play();
    }
}
