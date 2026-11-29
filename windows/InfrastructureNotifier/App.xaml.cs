using System.Drawing;
using System.Media;
using System.Windows;
using InfrastructureNotifier.Models;
using InfrastructureNotifier.Services;
using Forms = System.Windows.Forms;

namespace InfrastructureNotifier;

public partial class App : Application
{
    private AlertStore? _store;
    private WebhookServer? _server;
    private Forms.NotifyIcon? _trayIcon;

    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        _store = new AlertStore();
        var token = Environment.GetEnvironmentVariable("INFRA_NOTIFIER_WEBHOOK_TOKEN");
        _server = new WebhookServer(token ?? string.Empty, _store);
        _server.AlertReceived += OnAlertReceived;

        var window = new MainWindow(_store);
        MainWindow = window;
        window.Show();

        _trayIcon = new Forms.NotifyIcon
        {
            Icon = SystemIcons.Application,
            Text = "Infrastructure Notifier",
            Visible = true,
            ContextMenuStrip = new Forms.ContextMenuStrip()
        };

        _trayIcon.ContextMenuStrip.Items.Add("Open", null, (_, _) =>
            Dispatcher.Invoke(() => { window.Show(); window.Activate(); }));
        _trayIcon.ContextMenuStrip.Items.Add("Exit", null, async (_, _) =>
        {
            _trayIcon.Visible = false;
            await _server.DisposeAsync();
            Shutdown();
        });

        try
        {
            await _server.StartAsync();
            window.SetReceiverStatus("Receiver listening on TCP 8765");
        }
        catch (Exception ex)
        {
            window.SetReceiverStatus($"Receiver unavailable: {ex.Message}");
        }
    }

    private void OnAlertReceived(AlertEvent alert)
    {
        Dispatcher.Invoke(() =>
        {
            if (MainWindow is MainWindow window)
                window.AddAlert(alert);

            if (alert.State == "Firing")
            {
                SystemSounds.Exclamation.Play();
                _trayIcon?.ShowBalloonTip(5000, $"{alert.Severity}: {alert.Title}",
                    $"{alert.Host} · {alert.Summary}", Forms.ToolTipIcon.Warning);
            }
            else if (alert.State == "Resolved")
            {
                SystemSounds.Asterisk.Play();
                _trayIcon?.ShowBalloonTip(4000, $"Resolved: {alert.Title}",
                    alert.Host, Forms.ToolTipIcon.Info);
            }
        });
    }

    protected override async void OnExit(ExitEventArgs e)
    {
        if (_server is not null)
            await _server.DisposeAsync();
        if (_trayIcon is not null)
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
        }
        base.OnExit(e);
    }
}
