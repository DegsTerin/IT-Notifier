using System.IO;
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
    private Forms.ContextMenuStrip? _trayMenu;
    private DispatcherTimer? _timer;
    private Icon? _currentIcon;
    private bool _isRefreshing;
    private bool _notificationManagerRegistered;
    private bool _demoMode;
    private string? _demoDatabaseDirectory;
    private string _demoStatus = "Unknown";

    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        try
        {
            ThemeManager.Initialise();
            ThemeManager.ThemeChanged += OnThemeChanged;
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
            _demoMode = e.Args.Any(argument =>
                string.Equals(argument, "--demo", StringComparison.OrdinalIgnoreCase));

            if (_demoMode)
            {
                _demoDatabaseDirectory = Path.Combine(
                    Path.GetTempPath(),
                    "IT-Notifier-Demo",
                    Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(_demoDatabaseDirectory);

                _store = new AlertStore(
                    options.HistoryRetentionDays,
                    Path.Combine(_demoDatabaseDirectory, "events.db"));
            }
            else
            {
                _store = new AlertStore(options.HistoryRetentionDays);
            }

            _poller = _demoMode ? null : new AlertPoller(options);
            _notifications = _demoMode ? null : new NotificationService(options);

            _window = new MainWindow(_store, options);
            _window.RefreshRequested += OnRefreshRequested;
            _window.OpenDashboardRequested += (_, _) => OpenUrl(options.DashboardUrl);
            if (_demoMode)
                _window.Title += " · DEMO MODE";
            MainWindow = _window;
            _window.Show();

            CreateTrayIcon(options.DashboardUrl);

            if (_demoMode)
            {
                ShowDemoStatus("Unknown");
            }
            else
            {
                _timer = new DispatcherTimer
                {
                    Interval = TimeSpan.FromSeconds(options.PollIntervalSeconds)
                };
                _timer.Tick += async (_, _) => await RefreshAsync();
                _timer.Start();

                await RefreshAsync();
            }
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
        var menu = new Forms.ContextMenuStrip
        {
            ShowImageMargin = false,
            ShowCheckMargin = false,
            Padding = new Forms.Padding(5),
            Font = new Font("Segoe UI", 9.5f),
            Renderer = new Forms.ToolStripProfessionalRenderer(new TrayMenuColorTable(ThemeManager.IsDark)),
            BackColor = ThemeManager.IsDark ? Color.FromArgb(17, 29, 39) : Color.FromArgb(250, 252, 254),
            ForeColor = ThemeManager.IsDark ? Color.FromArgb(235, 242, 247) : Color.FromArgb(28, 43, 56)
        };
        _trayMenu = menu;

        _overallMenuItem = new Forms.ToolStripMenuItem("●  OVERALL STATUS     UNKNOWN")
        {
            Enabled = false,
            ForeColor = Color.FromArgb(145, 158, 175),
            Font = new Font("Segoe UI Semibold", 9.5f),
            Padding = new Forms.Padding(12, 8, 12, 8)
        };
        _prometheusMenuItem = new Forms.ToolStripMenuItem("●  PROMETHEUS         Connecting")
        {
            Enabled = false,
            ForeColor = Color.Gray,
            Padding = new Forms.Padding(12, 6, 12, 6)
        };
        _grafanaMenuItem = new Forms.ToolStripMenuItem("●  GRAFANA                Connecting")
        {
            Enabled = false,
            ForeColor = Color.Gray,
            Padding = new Forms.Padding(12, 6, 12, 6)
        };

        menu.Items.Add(_overallMenuItem);
        menu.Items.Add(_prometheusMenuItem);
        menu.Items.Add(_grafanaMenuItem);
        menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 5, 8, 5) });

        if (_demoMode)
        {
            menu.Items.Add(new Forms.ToolStripMenuItem("DEMO MODE · SIMULATE STATUS")
            {
                Enabled = false,
                Font = new Font("Segoe UI Semibold", 9f),
                Padding = new Forms.Padding(12, 7, 12, 7)
            });

            foreach (var status in new[] { "Healthy", "Warning", "Critical", "Unknown" })
            {
                var selectedStatus = status;
                menu.Items.Add(new Forms.ToolStripMenuItem(status, null,
                    (_, _) => ShowDemoStatus(selectedStatus))
                {
                    Padding = new Forms.Padding(12, 7, 12, 7)
                });
            }

            menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 5, 8, 5) });
            menu.Items.Add(new Forms.ToolStripMenuItem("Exit demo mode and restart normally", null,
                (_, _) => RestartWithoutDemoMode())
            {
                Padding = new Forms.Padding(12, 8, 12, 8),
                Font = new Font("Segoe UI Semibold", 9f)
            });
            menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 5, 8, 5) });
        }

        menu.Items.Add(new Forms.ToolStripMenuItem("Open Infrastructure Notifier", null, (_, _) => ShowWindow())
        {
            Padding = new Forms.Padding(12, 8, 12, 8),
            Font = new Font("Segoe UI Semibold", 9.5f)
        });
        menu.Items.Add(new Forms.ToolStripMenuItem("Open Grafana dashboard", null, (_, _) => OpenUrl(dashboardUrl))
        {
            Padding = new Forms.Padding(12, 8, 12, 8)
        });
        menu.Items.Add(new Forms.ToolStripMenuItem("Refresh monitoring", null, async (_, _) => await RefreshAsync())
        {
            Padding = new Forms.Padding(12, 8, 12, 8)
        });
        menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 5, 8, 5) });
        menu.Items.Add(new Forms.ToolStripMenuItem("Exit Infrastructure Notifier", null, (_, _) => Shutdown())
        {
            Padding = new Forms.Padding(12, 8, 12, 8)
        });

        _currentIcon = TrayIconFactory.Create(TrayIconFactory.GetStatusColor("Unknown"));
        _trayIcon = new Forms.NotifyIcon
        {
            Icon = _currentIcon,
            Text = "Infrastructure Notifier · Unknown",
            ContextMenuStrip = menu,
            Visible = true
        };
        _trayIcon.DoubleClick += (_, _) => ShowWindow();
    }

    private void OnThemeChanged(object? sender, EventArgs e)
    {
        if (_trayMenu is null)
            return;

        _trayMenu.Renderer = new Forms.ToolStripProfessionalRenderer(
            new TrayMenuColorTable(ThemeManager.IsDark));
        _trayMenu.BackColor = ThemeManager.IsDark
            ? Color.FromArgb(17, 29, 39)
            : Color.FromArgb(250, 252, 254);
        _trayMenu.ForeColor = ThemeManager.IsDark
            ? Color.FromArgb(235, 242, 247)
            : Color.FromArgb(28, 43, 56);
    }

    private async Task RefreshAsync()
    {
        if (_isRefreshing || _store is null)
            return;

        if (_demoMode)
        {
            ShowDemoStatus(_demoStatus);
            return;
        }

        if (_poller is null)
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

    private void RestartWithoutDemoMode()
    {
        try
        {
            var executablePath = Environment.ProcessPath;
            if (string.IsNullOrWhiteSpace(executablePath))
                throw new InvalidOperationException("The application executable path could not be determined.");

            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
            {
                FileName = executablePath,
                UseShellExecute = true
            });

            Shutdown();
        }
        catch (Exception ex)
        {
            System.Windows.MessageBox.Show(
                "The application could not restart without demo mode. Close it and launch it again without the --demo argument.\n\n" + ex.Message,
                "Exit demo mode",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }

    private void ShowDemoStatus(string status)
    {
        if (!_demoMode || _store is null || _window is null)
            return;

        _demoStatus = status;
        var now = DateTimeOffset.UtcNow;

        IReadOnlyList<MonitorAlert> prometheusAlerts = status switch
        {
            "Warning" =>
            [
                new MonitorAlert(
                    "demo-cpu-warning",
                    "Demo: high CPU utilisation",
                    "Warning",
                    "Firing",
                    "demo-server-01",
                    "CPU utilisation has exceeded the warning threshold of 85%.",
                    now.AddMinutes(-4),
                    "Prometheus",
                    false)
            ],
            "Critical" =>
            [
                new MonitorAlert(
                    "demo-service-critical",
                    "Demo: critical service unavailable",
                    "Critical",
                    "Firing",
                    "demo-server-02",
                    "A critical infrastructure service is not responding.",
                    now.AddMinutes(-2),
                    "Prometheus",
                    false)
            ],
            _ => []
        };

        IReadOnlyList<AlertSourceSnapshot> sources = status == "Unknown"
            ?
            [
                new AlertSourceSnapshot("Prometheus", false, [], "Demo mode: simulated connection failure."),
                new AlertSourceSnapshot("Grafana", false, [], "Demo mode: simulated connection failure.")
            ]
            :
            [
                new AlertSourceSnapshot("Prometheus", true, prometheusAlerts, null),
                new AlertSourceSnapshot("Grafana", true, [], null)
            ];

        // Unknown represents unavailable sources. Do not persist it as a real resolved snapshot.
        var state = status == "Unknown"
            ? new AlertStateSnapshot([], [])
            : _store.ApplySnapshots(sources);

        var overallStatus = status == "Unknown"
            ? "Unknown"
            : DetermineOverallStatus(sources, state.ActiveAlerts);

        _window.UpdateSnapshot(overallStatus, sources, state);
        UpdateTray(overallStatus, sources, state.ActiveAlerts);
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

        var colour = TrayIconFactory.GetStatusColor(overallStatus);

        if (_overallMenuItem is not null)
        {
            _overallMenuItem.Text = _demoMode
                ? "●  DEMO · " + overallStatus.ToUpperInvariant()
                : "●  OVERALL STATUS     " + overallStatus.ToUpperInvariant();
            _overallMenuItem.ForeColor = colour;
        }

        if (_prometheusMenuItem is not null)
        {
            _prometheusMenuItem.Text = "●  PROMETHEUS         " + SourceMenuText(prometheus);
            _prometheusMenuItem.ForeColor = prometheus?.IsAvailable == true
                ? Color.FromArgb(40, 165, 100)
                : Color.Gray;
        }

        if (_grafanaMenuItem is not null)
        {
            _grafanaMenuItem.Text = "●  GRAFANA                " + SourceMenuText(grafana);
            _grafanaMenuItem.ForeColor = grafana?.IsAvailable == true
                ? Color.FromArgb(40, 165, 100)
                : Color.Gray;
        }

        var icon = TrayIconFactory.Create(colour);
        var previousIcon = _currentIcon;
        _currentIcon = icon;
        _trayIcon.Icon = icon;
        previousIcon?.Dispose();

        var tooltip = _demoMode
            ? "Infrastructure Notifier · DEMO · " + overallStatus + " · " + activeAlerts.Count + " active"
            : "Infrastructure Notifier · " + overallStatus + " · " + activeAlerts.Count + " active";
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

    private sealed class TrayMenuColorTable : Forms.ProfessionalColorTable
    {
        private readonly bool _dark;

        public TrayMenuColorTable(bool dark)
        {
            _dark = dark;
            UseSystemColors = false;
        }
        public override Color ToolStripDropDownBackground =>
            _dark ? Color.FromArgb(17, 29, 39) : Color.FromArgb(250, 252, 254);
        public override Color MenuBorder =>
            _dark ? Color.FromArgb(57, 82, 99) : Color.FromArgb(204, 216, 226);
        public override Color MenuItemBorder =>
            _dark ? Color.FromArgb(62, 124, 158) : Color.FromArgb(160, 198, 222);
        public override Color MenuItemSelected =>
            _dark ? Color.FromArgb(31, 67, 91) : Color.FromArgb(225, 240, 250);
        public override Color MenuItemSelectedGradientBegin =>
            _dark ? Color.FromArgb(31, 67, 91) : Color.FromArgb(225, 240, 250);
        public override Color MenuItemSelectedGradientEnd =>
            _dark ? Color.FromArgb(25, 54, 75) : Color.FromArgb(215, 234, 247);
        public override Color MenuItemPressedGradientBegin =>
            _dark ? Color.FromArgb(18, 47, 67) : Color.FromArgb(204, 227, 243);
        public override Color MenuItemPressedGradientMiddle =>
            _dark ? Color.FromArgb(18, 47, 67) : Color.FromArgb(204, 227, 243);
        public override Color MenuItemPressedGradientEnd =>
            _dark ? Color.FromArgb(18, 47, 67) : Color.FromArgb(204, 227, 243);
        public override Color ImageMarginGradientBegin => ToolStripDropDownBackground;
        public override Color ImageMarginGradientMiddle => ToolStripDropDownBackground;
        public override Color ImageMarginGradientEnd => ToolStripDropDownBackground;
        public override Color ToolStripBorder => MenuBorder;
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _timer?.Stop();
        _poller?.Dispose();
        ThemeManager.ThemeChanged -= OnThemeChanged;
        ThemeManager.Dispose();
        _trayMenu?.Dispose();

        if (_trayIcon is not null)
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
        }

        _currentIcon?.Dispose();

        if (_demoDatabaseDirectory is not null)
        {
            try
            {
                Directory.Delete(_demoDatabaseDirectory, recursive: true);
            }
            catch (IOException)
            {
                // Temporary demo data can be removed manually if Windows still holds a file handle.
            }
            catch (UnauthorizedAccessException)
            {
                // Temporary demo data can be removed manually if Windows denies cleanup.
            }
        }

        if (_notificationManagerRegistered)
        {
            AppNotificationManager.Default.NotificationInvoked -= OnNotificationInvoked;
            AppNotificationManager.Default.Unregister();
        }

        base.OnExit(e);
    }
}
