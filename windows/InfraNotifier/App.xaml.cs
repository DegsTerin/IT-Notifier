using System.Drawing;
using System.Windows;
using System.Windows.Threading;
using InfraNotifier.Models;
using InfraNotifier.Services;
using Microsoft.Windows.AppNotifications;
using Forms = System.Windows.Forms;

namespace InfraNotifier;

public partial class App : System.Windows.Application
{
    private AlertStore? _store;
    private AlertPoller? _poller;
    private NotificationService? _notifications;
    private MainWindow? _window;
    private Forms.NotifyIcon? _trayIcon;
    private Forms.ToolStripMenuItem? _overallMenuItem;
    private Forms.ToolStripMenuItem? _prometheusMenuItem;
    private Forms.ToolStripMenuItem? _grafanaMenuItem;
    private DispatcherTimer? _timer;
    private Icon? _currentIcon;
    private bool _isRefreshing;
    private bool _notificationManagerRegistered;

    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        try
        {
            ThemeManager.Initialise();
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine("Theme initialisation failed: " + ex.Message);
        }

        try
        {
            AppNotificationManager.Default.NotificationInvoked += OnNotificationInvoked;
            AppNotificationManager.Default.Register();
            _notificationManagerRegistered = true;
        }
        catch (Exception ex)
        {
            System.Windows.MessageBox.Show(
                "Windows notifications could not be registered. Tray notifications will still be available.\n\n" + ex.Message,
                "Infrastructure Notifier",
                MessageBoxButton.OK,
                MessageBoxImage.Warning);
        }

        try
        {
            var options = NotifierOptions.Load();
            _store = new AlertStore(options.HistoryRetentionDays);
            _poller = new AlertPoller(options);
            _notifications = new NotificationService(options);

            _window = new MainWindow(_store, options);
            _window.RefreshRequested += OnRefreshRequested;
            _window.OpenDashboardRequested += (_, _) => OpenUrl(options.DashboardUrl);
            MainWindow = _window;
            _window.Show();

            CreateTrayIcon(options.DashboardUrl);

            _timer = new DispatcherTimer
            {
                Interval = TimeSpan.FromSeconds(options.PollIntervalSeconds)
            };
            _timer.Tick += async (_, _) => await RefreshAsync();
            _timer.Start();

            await RefreshAsync();
        }
        catch (Exception ex)
        {
            System.Windows.MessageBox.Show(
                "Infrastructure Notifier could not start.\n\n" + ex.Message,
                "Infrastructure Notifier",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
            Shutdown();
        }
    }

    private async void OnRefreshRequested(object? sender, EventArgs e) =>
        await RefreshAsync();

    private void CreateTrayIcon(string dashboardUrl)
    {
        var menu = new Forms.ContextMenuStrip();

        _overallMenuItem = new Forms.ToolStripMenuItem("● Overall status: Unknown")
        {
            Enabled = false,
            ForeColor = Color.Gray
        };
        _prometheusMenuItem = new Forms.ToolStripMenuItem("● Prometheus: Connecting…")
        {
            Enabled = false,
            ForeColor = Color.Gray
        };
        _grafanaMenuItem = new Forms.ToolStripMenuItem("● Grafana: Connecting…")
        {
            Enabled = false,
            ForeColor = Color.Gray
        };

        menu.Items.Add(_overallMenuItem);
        menu.Items.Add(_prometheusMenuItem);
        menu.Items.Add(_grafanaMenuItem);
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("Open Infrastructure Notifier", null, (_, _) => ShowWindow());
        menu.Items.Add("Open Grafana dashboard", null, (_, _) => OpenUrl(dashboardUrl));
        menu.Items.Add("Refresh now", null, async (_, _) => await RefreshAsync());
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("Exit", null, (_, _) => Shutdown());

        _currentIcon = TrayIconFactory.Create(Color.FromArgb(145, 158, 175));
        _trayIcon = new Forms.NotifyIcon
        {
            Icon = _currentIcon,
            Text = "Infrastructure Notifier · Unknown",
            ContextMenuStrip = menu,
            Visible = true
        };
        _trayIcon.DoubleClick += (_, _) => ShowWindow();
    }

    private async Task RefreshAsync()
    {
        if (_isRefreshing || _poller is null || _store is null)
            return;

        _isRefreshing = true;
        try
        {
            var sources = await _poller.PollAsync();
            var state = _store.ApplySnapshots(sources);
            var overallStatus = DetermineOverallStatus(sources, state.ActiveAlerts);

            _window?.UpdateSnapshot(overallStatus, sources, state);
            UpdateTray(overallStatus, sources, state.ActiveAlerts);

            foreach (var alertEvent in state.Changes)
            {
                try
                {
                    _notifications?.Notify(alertEvent);
                }
                catch (Exception notificationError)
                {
                    _window?.SetError("Native notification failed; using tray fallback: " + notificationError.Message);
                    if (alertEvent.Transition != "Pending")
                    {
                        _trayIcon?.ShowBalloonTip(
                            4000,
                            alertEvent.Transition + ": " + alertEvent.Title,
                            alertEvent.Host + " · " + alertEvent.Severity,
                            alertEvent.Transition == "Resolved"
                                ? Forms.ToolTipIcon.Info
                                : Forms.ToolTipIcon.Warning);
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _window?.SetError(ex.Message);
            UpdateTray("Unknown", [], []);
        }
        finally
        {
            _isRefreshing = false;
        }
    }

    private void UpdateTray(
        string overallStatus,
        IReadOnlyList<AlertSourceSnapshot> sources,
        IReadOnlyList<MonitorAlert> activeAlerts)
    {
        if (_trayIcon is null)
            return;

        var prometheus = sources.FirstOrDefault(item => item.Name == "Prometheus");
        var grafana = sources.FirstOrDefault(item => item.Name == "Grafana");

        var colour = overallStatus switch
        {
            "Healthy" => Color.FromArgb(40, 190, 115),
            "Warning" => Color.FromArgb(245, 174, 55),
            "Critical" => Color.FromArgb(235, 78, 82),
            _ => Color.FromArgb(145, 158, 175)
        };

        if (_overallMenuItem is not null)
        {
            _overallMenuItem.Text = "● Overall status: " + overallStatus;
            _overallMenuItem.ForeColor = colour;
        }

        if (_prometheusMenuItem is not null)
        {
            _prometheusMenuItem.Text = "● Prometheus: " + SourceMenuText(prometheus);
            _prometheusMenuItem.ForeColor = prometheus?.IsAvailable == true
                ? Color.FromArgb(40, 165, 100)
                : Color.Gray;
        }

        if (_grafanaMenuItem is not null)
        {
            _grafanaMenuItem.Text = "● Grafana: " + SourceMenuText(grafana);
            _grafanaMenuItem.ForeColor = grafana?.IsAvailable == true
                ? Color.FromArgb(40, 165, 100)
                : Color.Gray;
        }

        var icon = TrayIconFactory.Create(colour);
        var previousIcon = _currentIcon;
        _currentIcon = icon;
        _trayIcon.Icon = icon;
        previousIcon?.Dispose();

        var tooltip = "Infrastructure Notifier · " + overallStatus +
                      " · " + activeAlerts.Count + " active";
        _trayIcon.Text = tooltip.Length > 63 ? tooltip[..63] : tooltip;
    }

    private static string SourceMenuText(AlertSourceSnapshot? source)
    {
        if (source is null || !source.IsAvailable)
            return "Unavailable";

        return source.Alerts.Count + " active";
    }

    private static string DetermineOverallStatus(
        IReadOnlyList<AlertSourceSnapshot> sources,
        IReadOnlyList<MonitorAlert> alerts)
    {
        if (sources.Count == 0 || sources.All(source => !source.IsAvailable))
            return "Unknown";

        if (alerts.Any(alert => alert.Severity == "Critical"))
            return "Critical";

        if (alerts.Any(alert => alert.Severity == "Warning"))
            return "Warning";

        if (sources.Any(source => !source.IsAvailable))
            return "Warning";

        return "Healthy";
    }

    private void OnNotificationInvoked(
        AppNotificationManager sender,
        AppNotificationActivatedEventArgs args)
    {
        Dispatcher.BeginInvoke(new Action(ShowWindow));
    }

    private void ShowWindow()
    {
        if (_window is null)
            return;

        _window.Show();
        if (_window.WindowState == WindowState.Minimized)
            _window.WindowState = WindowState.Normal;
        _window.Activate();
    }

    private static void OpenUrl(string url)
    {
        try
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url)
            {
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            System.Windows.MessageBox.Show(ex.Message, "Could not open the dashboard",
                MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _timer?.Stop();
        _poller?.Dispose();
        ThemeManager.Dispose();

        if (_trayIcon is not null)
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
        }

        _currentIcon?.Dispose();

        if (_notificationManagerRegistered)
        {
            AppNotificationManager.Default.NotificationInvoked -= OnNotificationInvoked;
            AppNotificationManager.Default.Unregister();
        }

        base.OnExit(e);
    }
}
