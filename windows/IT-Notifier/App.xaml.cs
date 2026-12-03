using System.IO;
using System.Drawing;
using System.Windows;
using System.Windows.Threading;
using ITNotifier.Models;
using ITNotifier.Services;
using Microsoft.Windows.AppNotifications;
using Forms = System.Windows.Forms;

namespace ITNotifier;

public partial class App : System.Windows.Application
{
    private AlertStore? _store;
    private AlertPoller? _poller;
    private NotificationService? _notifications;
    private MainWindow? _window;
    private Forms.NotifyIcon? _trayIcon;
    private Forms.ToolStripLabel? _overallMenuItem;
    private Forms.ToolStripLabel? _prometheusMenuItem;
    private Forms.ToolStripLabel? _grafanaMenuItem;
    private Forms.ToolStripLabel? _environmentsMenuItem;
    private Forms.ToolStripLabel? _trayBrandMenuItem;
    private Forms.ContextMenuStrip? _trayMenu;
    private Bitmap? _overallStatusImage;
    private Bitmap? _prometheusStatusImage;
    private Bitmap? _grafanaStatusImage;
    private Bitmap? _environmentStatusImage;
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

            // Unpackaged desktop notifications need a Start-menu shortcut carrying
            // the AppUserModelID and toast activator CLSID registered by the SDK.
            try
            {
                var executablePath = Environment.ProcessPath;
                if (!string.IsNullOrWhiteSpace(executablePath))
                    NotificationShortcutRegistrar.EnsureShortcut(executablePath);
            }
            catch (Exception shortcutError)
            {
                System.Diagnostics.Debug.WriteLine(
                    "Notification shortcut registration failed: " + shortcutError);
            }
        }
        catch (Exception ex)
        {
            System.Windows.MessageBox.Show(
                "Windows notifications could not be registered. Tray notifications will still be available.\n\n" + ex.Message,
                "IT-Notifier",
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
                "IT-Notifier could not start.\n\n" + ex.Message,
                "IT-Notifier",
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
            ShowImageMargin = true,
            ShowCheckMargin = false,
            ShowItemToolTips = true,
            ImageScalingSize = new System.Drawing.Size(14, 14),
            Padding = new Forms.Padding(6),
            Font = new Font("Segoe UI", 9.25f),
            Renderer = new Forms.ToolStripProfessionalRenderer(new TrayMenuColorTable(ThemeManager.IsDark))
        };
        _trayMenu = menu;

        _trayBrandMenuItem = new Forms.ToolStripLabel(
            _demoMode ? "IT-Notifier  ·  DEMO" : "IT-Notifier")
        {
            Tag = "brand",
            Font = new Font("Segoe UI Semibold", 10f),
            Padding = new Forms.Padding(12, 8, 12, 8)
        };

        var overallSection = new Forms.ToolStripLabel("OVERALL HEALTH")
        {
            Tag = "section",
            Font = new Font("Segoe UI Semibold", 8f),
            Padding = new Forms.Padding(12, 7, 12, 2)
        };

        _overallStatusImage = CreateStatusDot(TrayIconFactory.GetStatusColor("Unknown"));
        _overallMenuItem = new Forms.ToolStripLabel("Unknown  ·  No active incidents")
        {
            Tag = "status",
            Image = _overallStatusImage,
            Padding = new Forms.Padding(12, 4, 12, 10),
            Font = new Font("Segoe UI Semibold", 9.5f)
        };

        var sourcesSection = new Forms.ToolStripLabel("MONITORING APIS")
        {
            Tag = "section",
            Font = new Font("Segoe UI Semibold", 8f),
            Padding = new Forms.Padding(12, 7, 12, 3)
        };

        _prometheusStatusImage = CreateStatusDot(Color.FromArgb(108, 124, 135));
        _prometheusMenuItem = new Forms.ToolStripLabel("Prometheus  ·  Connecting")
        {
            Tag = "source",
            Image = _prometheusStatusImage,
            Padding = new Forms.Padding(12, 5, 12, 5)
        };

        _grafanaStatusImage = CreateStatusDot(Color.FromArgb(108, 124, 135));
        _grafanaMenuItem = new Forms.ToolStripLabel("Grafana  ·  Connecting")
        {
            Tag = "source",
            Image = _grafanaStatusImage,
            Padding = new Forms.Padding(12, 5, 12, 7)
        };

        var environmentsSection = new Forms.ToolStripLabel("MONITORED ENVIRONMENTS")
        {
            Tag = "section",
            Font = new Font("Segoe UI Semibold", 8f),
            Padding = new Forms.Padding(12, 7, 12, 3)
        };
        _environmentStatusImage = CreateStatusDot(Color.FromArgb(108, 124, 135));
        _environmentsMenuItem = new Forms.ToolStripLabel("Waiting for Prometheus targets")
        {
            Tag = "environment",
            Image = _environmentStatusImage,
            Padding = new Forms.Padding(12, 5, 12, 7)
        };

        menu.Items.Add(_trayBrandMenuItem);
        menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 3, 8, 3) });
        menu.Items.Add(overallSection);
        menu.Items.Add(_overallMenuItem);
        menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 3, 8, 3) });
        menu.Items.Add(sourcesSection);
        menu.Items.Add(_prometheusMenuItem);
        menu.Items.Add(_grafanaMenuItem);
        menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 3, 8, 3) });
        menu.Items.Add(environmentsSection);
        menu.Items.Add(_environmentsMenuItem);

        if (_demoMode)
        {
            menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 3, 8, 3) });
            menu.Items.Add(new Forms.ToolStripLabel("SIMULATE OVERALL STATUS")
            {
                Tag = "section",
                Font = new Font("Segoe UI Semibold", 8f),
                Padding = new Forms.Padding(12, 7, 12, 3)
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

            menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 3, 8, 3) });
            menu.Items.Add(new Forms.ToolStripMenuItem("Restart in normal mode", null,
                (_, _) => RestartWithoutDemoMode())
            {
                Padding = new Forms.Padding(12, 8, 12, 8)
            });
        }

        menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 3, 8, 3) });
        menu.Items.Add(new Forms.ToolStripMenuItem("Open IT-Notifier", null, (_, _) => ShowWindow())
        {
            Tag = "primary-action",
            Padding = new Forms.Padding(12, 8, 12, 8),
            Font = new Font("Segoe UI Semibold", 9.25f)
        });
        menu.Items.Add(new Forms.ToolStripMenuItem("Open Grafana dashboard", null, (_, _) => OpenUrl(dashboardUrl))
        {
            Padding = new Forms.Padding(12, 8, 12, 8)
        });
        menu.Items.Add(new Forms.ToolStripMenuItem("Refresh monitoring", null, async (_, _) => await RefreshAsync())
        {
            Padding = new Forms.Padding(12, 8, 12, 8)
        });
        menu.Items.Add(new Forms.ToolStripSeparator { Margin = new Forms.Padding(8, 3, 8, 3) });
        menu.Items.Add(new Forms.ToolStripMenuItem("Exit IT-Notifier", null, (_, _) => Shutdown())
        {
            Tag = "exit",
            Padding = new Forms.Padding(12, 8, 12, 8)
        });

        ApplyTrayMenuTheme();

        _currentIcon = TrayIconFactory.Create(TrayIconFactory.GetStatusColor("Unknown"));
        _trayIcon = new Forms.NotifyIcon
        {
            Icon = _currentIcon,
            Text = "IT-Notifier · Unknown",
            ContextMenuStrip = menu,
            Visible = true
        };
        _trayIcon.DoubleClick += (_, _) => ShowWindow();
    }

    private void OnThemeChanged(object? sender, EventArgs e) =>
        ApplyTrayMenuTheme();

    private void ApplyTrayMenuTheme()
    {
        if (_trayMenu is null)
            return;

        var dark = ThemeManager.IsDark;
        _trayMenu.Renderer = new Forms.ToolStripProfessionalRenderer(new TrayMenuColorTable(dark));
        _trayMenu.BackColor = dark
            ? Color.FromArgb(17, 29, 39)
            : Color.FromArgb(250, 252, 254);
        _trayMenu.ForeColor = dark
            ? Color.FromArgb(229, 237, 243)
            : Color.FromArgb(35, 53, 68);

        foreach (Forms.ToolStripItem item in _trayMenu.Items)
        {
            item.ForeColor = item.Tag?.ToString() switch
            {
                "brand" => dark ? Color.FromArgb(245, 248, 251) : Color.FromArgb(20, 43, 58),
                "section" => dark ? Color.FromArgb(139, 160, 176) : Color.FromArgb(105, 125, 141),
                "exit" => dark ? Color.FromArgb(224, 160, 160) : Color.FromArgb(164, 62, 62),
                _ => _trayMenu.ForeColor
            };
        }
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
            var sourcesTask = _poller.PollAsync();
            var environmentsTask = _poller.PollMonitoredEnvironmentsAsync();
            var sqlServerTask = _poller.PollSqlServerStatusAsync();
            await Task.WhenAll(sourcesTask, environmentsTask, sqlServerTask);

            var sources = (await sourcesTask).ToList();
            var environmentStatus = await environmentsTask;
            var sqlServerSnapshot = await sqlServerTask;
            sources.Add(sqlServerSnapshot.Alerts);
            var state = _store.ApplySnapshots(sources);
            var overallStatus = DetermineOverallStatus(sources, state.ActiveAlerts);

            _window?.UpdateSnapshot(overallStatus, sources, state, environmentStatus, sqlServerSnapshot.Service);
            UpdateTray(overallStatus, sources, state.ActiveAlerts, environmentStatus);

            foreach (var alertEvent in state.Changes)
            {
                try
                {
                    _notifications?.Notify(alertEvent);
                }
                catch (Exception notificationError)
                {
                    _window?.SetNotificationWarning("Native notification failed; using tray fallback: " + notificationError.Message);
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
            UpdateTray(
                "Unknown",
                [],
                [],
                MonitoredEnvironmentSnapshot.Unavailable("Monitoring refresh failed."));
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

        var environmentStatus = status == "Unknown"
            ? MonitoredEnvironmentSnapshot.Unavailable("Demo mode: simulated target status is unavailable.")
            : new MonitoredEnvironmentSnapshot(
                true,
                [
                    new MonitoredEnvironmentState("Ubuntu Server - Hyper-V", 1, 1),
                    new MonitoredEnvironmentState("Ubuntu 24.04 - WSL2", 1, 1),
                    new MonitoredEnvironmentState("Windows 11 - Notebook", 1, 1)
                ],
                null);

        _window.UpdateSnapshot(overallStatus, sources, state, environmentStatus);
        UpdateTray(overallStatus, sources, state.ActiveAlerts, environmentStatus);
    }

    private void UpdateTray(
        string overallStatus,
        IReadOnlyList<AlertSourceSnapshot> sources,
        IReadOnlyList<MonitorAlert> activeAlerts,
        MonitoredEnvironmentSnapshot environmentStatus)
    {
        if (_trayIcon is null)
            return;

        var prometheus = sources.FirstOrDefault(item => item.Name == "Prometheus");
        var grafana = sources.FirstOrDefault(item => item.Name == "Grafana");

        var colour = TrayIconFactory.GetStatusColor(overallStatus);

        if (_overallMenuItem is not null)
        {
            _overallMenuItem.Text = FormatOverallMenuText(overallStatus, activeAlerts.Count);
            SetTrayStatusImage(_overallMenuItem, ref _overallStatusImage, colour);
        }

        if (_prometheusMenuItem is not null)
        {
            _prometheusMenuItem.Text = "Prometheus  ·  " + SourceMenuText(prometheus);
            _prometheusMenuItem.ToolTipText = prometheus?.Error ??
                (prometheus?.IsAvailable == true ? "Prometheus is connected." : "Prometheus is unavailable.");
            SetTrayStatusImage(
                _prometheusMenuItem,
                ref _prometheusStatusImage,
                prometheus?.IsAvailable == true
                    ? Color.FromArgb(35, 158, 104)
                    : Color.FromArgb(108, 124, 135));
        }

        if (_grafanaMenuItem is not null)
        {
            _grafanaMenuItem.Text = "Grafana  ·  " + SourceMenuText(grafana);
            _grafanaMenuItem.ToolTipText = grafana?.Error ??
                (grafana?.IsAvailable == true ? "Grafana is connected." : "Grafana is unavailable.");
            SetTrayStatusImage(
                _grafanaMenuItem,
                ref _grafanaStatusImage,
                grafana?.IsAvailable == true
                    ? Color.FromArgb(35, 158, 104)
                    : Color.FromArgb(108, 124, 135));
        }

        if (_environmentsMenuItem is not null)
        {
            _environmentsMenuItem.Text = FormatEnvironmentMenuText(environmentStatus);
            _environmentsMenuItem.ToolTipText = environmentStatus.Error ??
                "Availability is grouped by the Prometheus monitor_host label.";
            var environmentState = !environmentStatus.IsAvailable || environmentStatus.TotalCount == 0
                ? "Unknown"
                : environmentStatus.OnlineCount == environmentStatus.TotalCount
                    ? "Healthy"
                    : environmentStatus.OnlineCount > 0
                        ? "Warning"
                        : "Critical";
            SetTrayStatusImage(
                _environmentsMenuItem,
                ref _environmentStatusImage,
                TrayIconFactory.GetStatusColor(environmentState));
        }

        var icon = TrayIconFactory.Create(colour);
        var previousIcon = _currentIcon;
        _currentIcon = icon;
        _trayIcon.Icon = icon;
        previousIcon?.Dispose();

        var tooltip = _demoMode
            ? "IT-Notifier · DEMO · " + overallStatus + " · " + activeAlerts.Count + " active"
            : "IT-Notifier · " + overallStatus + " · " + activeAlerts.Count + " active";
        _trayIcon.Text = tooltip.Length > 63 ? tooltip[..63] : tooltip;
    }

    private static string SourceMenuText(AlertSourceSnapshot? source)
    {
        if (source is null || !source.IsAvailable)
            return "Unavailable";

        return $"Connected  ·  {source.Alerts.Count} active";
    }

    private static string FormatEnvironmentMenuText(MonitoredEnvironmentSnapshot status)
    {
        if (!status.IsAvailable)
            return "Status unavailable";

        if (status.TotalCount == 0)
            return "No labelled targets found";

        var text = $"{status.OnlineCount} / {status.TotalCount} responding";
        return status.UnhealthyTargetCount == 0
            ? text
            : $"{text}  ·  {status.UnhealthyTargetCount} target(s) down";
    }

    private static string FormatOverallMenuText(string status, int activeCount)
    {
        var incidentText = activeCount == 0
            ? "No active incidents"
            : $"{activeCount} active incident{(activeCount == 1 ? string.Empty : "s")}";

        var statusText = status switch
        {
            "Healthy" => "Healthy",
            "Warning" => "Warning",
            "Critical" => "Critical",
            _ => "Unknown"
        };

        return $"{statusText}  ·  {incidentText}";
    }

    private static Bitmap CreateStatusDot(Color colour)
    {
        var bitmap = new Bitmap(14, 14);
        using var graphics = Graphics.FromImage(bitmap);
        graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        graphics.Clear(Color.Transparent);

        using var halo = new SolidBrush(Color.FromArgb(42, colour));
        using var dot = new SolidBrush(colour);
        graphics.FillEllipse(halo, 1, 1, 12, 12);
        graphics.FillEllipse(dot, 3.5f, 3.5f, 7, 7);

        return bitmap;
    }

    private static void SetTrayStatusImage(
        Forms.ToolStripLabel menuItem,
        ref Bitmap? currentImage,
        Color colour)
    {
        var nextImage = CreateStatusDot(colour);
        var previousImage = currentImage;
        currentImage = nextImage;
        menuItem.Image = nextImage;
        previousImage?.Dispose();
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
            _dark ? Color.FromArgb(48, 68, 83) : Color.FromArgb(211, 222, 231);
        public override Color MenuItemBorder =>
            _dark ? Color.FromArgb(70, 111, 137) : Color.FromArgb(174, 201, 218);
        public override Color MenuItemSelected =>
            _dark ? Color.FromArgb(31, 53, 69) : Color.FromArgb(233, 242, 248);
        public override Color MenuItemSelectedGradientBegin =>
            _dark ? Color.FromArgb(31, 53, 69) : Color.FromArgb(233, 242, 248);
        public override Color MenuItemSelectedGradientEnd =>
            _dark ? Color.FromArgb(31, 53, 69) : Color.FromArgb(233, 242, 248);
        public override Color MenuItemPressedGradientBegin =>
            _dark ? Color.FromArgb(25, 45, 60) : Color.FromArgb(222, 235, 243);
        public override Color MenuItemPressedGradientMiddle =>
            _dark ? Color.FromArgb(25, 45, 60) : Color.FromArgb(222, 235, 243);
        public override Color MenuItemPressedGradientEnd =>
            _dark ? Color.FromArgb(25, 45, 60) : Color.FromArgb(222, 235, 243);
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
        _overallStatusImage?.Dispose();
        _prometheusStatusImage?.Dispose();
        _grafanaStatusImage?.Dispose();
        _environmentStatusImage?.Dispose();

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
