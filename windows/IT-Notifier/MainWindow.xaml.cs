using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Shapes;
using ITNotifier.Models;
using ITNotifier.Services;

namespace ITNotifier;

public partial class MainWindow : Window
{
    private readonly AlertStore _store;
    private readonly NotifierOptions _options;
    private readonly ObservableCollection<AlertEvent> _events = [];
    private readonly ObservableCollection<MonitorAlert> _activeAlerts = [];
    private bool _initialising;

    private const int DwmwaUseImmersiveDarkMode = 20;
    private const int DwmwaUseImmersiveDarkModeLegacy = 19;

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(
        IntPtr hwnd,
        int attribute,
        ref int attributeValue,
        int attributeSize);

    public event EventHandler? RefreshRequested;
    public event EventHandler? OpenDashboardRequested;

    public MainWindow(AlertStore store, NotifierOptions options)
    {
        InitializeComponent();

        SourceInitialized += (_, _) => ApplyWindowFrameTheme();
        ThemeManager.ThemeChanged += OnApplicationThemeChanged;
        Closed += (_, _) => ThemeManager.ThemeChanged -= OnApplicationThemeChanged;

        _store = store;
        _options = options;
        _initialising = true;

        ActiveAlertsGrid.ItemsSource = _activeAlerts;
        OverviewAlertsGrid.ItemsSource = _activeAlerts;
        EventsGrid.ItemsSource = _events;
        OverviewEventsGrid.ItemsSource = _events;

        PrometheusEndpointDetail.Text = options.PrometheusBaseUrl;
        GrafanaEndpointDetail.Text = options.GrafanaBaseUrl;
        PollingConfigurationText.Text =
            $"Prometheus and Grafana are polled every {options.PollIntervalSeconds} seconds. " +
            "A successful empty response is treated as healthy; failed sources retain their last known alert state.";
        LocalDatabasePath.Text = _store.DatabasePath;
        HistoryRetentionText.Text = $"History retention: {options.HistoryRetentionDays} days";
        ThemeSelector.SelectedValue = ThemeManager.Preference;
        ThemePreferenceText.Text = ThemeManager.Preference switch
        {
            "Dark" => "Dark",
            "Light" => "Light",
            _ => "Follow Windows"
        };

        _initialising = false;
        ReloadHistory();
        SetPage("Overview");
        SetOverallStatus("Unknown");
        SetSourceState(
            SidebarPrometheusIndicator,
            SidebarPrometheusStatus,
            PrometheusSourceBadge,
            PrometheusSourceState,
            PrometheusSourceDescription,
            null);
        SetSourceState(
            SidebarGrafanaIndicator,
            SidebarGrafanaStatus,
            GrafanaSourceBadge,
            GrafanaSourceState,
            GrafanaSourceDescription,
            null);
        var initialEnvironmentStatus = MonitoredEnvironmentSnapshot.Unavailable(
            "Waiting for the first Prometheus target poll.");
        SetEnvironmentState(
            HyperVEnvironmentBadge,
            HyperVEnvironmentStatus,
            HyperVEnvironmentDetail,
            initialEnvironmentStatus,
            "Ubuntu Server - Hyper-V");
        SetEnvironmentState(
            WslEnvironmentBadge,
            WslEnvironmentStatus,
            WslEnvironmentDetail,
            initialEnvironmentStatus,
            "Ubuntu 24.04 - WSL2");
        SetEnvironmentState(
            WindowsEnvironmentBadge,
            WindowsEnvironmentStatus,
            WindowsEnvironmentDetail,
            initialEnvironmentStatus,
            "Windows 11 - Notebook");
        SetEnvironmentServices(HyperVServicesList, HyperVServicesEmpty, initialEnvironmentStatus,
            "Ubuntu Server - Hyper-V");
        SetEnvironmentServices(WslServicesList, WslServicesEmpty, initialEnvironmentStatus,
            "Ubuntu 24.04 - WSL2");
        SetEnvironmentServices(
            WindowsServicesList,
            WindowsServicesEmpty,
            initialEnvironmentStatus,
            "Windows 11 - Notebook",
            [new MonitoredServiceState("Microsoft SQL Server", 0, 0)]);
        UpdateEmptyStates();
    }

    public void UpdateSnapshot(
        string overallStatus,
        IReadOnlyList<AlertSourceSnapshot> sources,
        AlertStateSnapshot state,
        MonitoredEnvironmentSnapshot environmentStatus,
        MonitoredServiceState? sqlServerStatus = null)
    {
        SetOverallStatus(overallStatus);

        _activeAlerts.Clear();
        foreach (var alert in state.ActiveAlerts)
            _activeAlerts.Add(alert);

        var prometheus = sources.FirstOrDefault(item => item.Name == "Prometheus");
        var grafana = sources.FirstOrDefault(item => item.Name == "Grafana");

        SetSourceState(
            SidebarPrometheusIndicator,
            SidebarPrometheusStatus,
            PrometheusSourceBadge,
            PrometheusSourceState,
            PrometheusSourceDescription,
            prometheus);
        SetSourceState(
            SidebarGrafanaIndicator,
            SidebarGrafanaStatus,
            GrafanaSourceBadge,
            GrafanaSourceState,
            GrafanaSourceDescription,
            grafana);

        if (!environmentStatus.IsAvailable)
        {
            EnvironmentsMetric.Text = "—";
            EnvironmentsMetricCaption.Text = "Prometheus target status unavailable";
        }
        else if (environmentStatus.TotalCount == 0)
        {
            EnvironmentsMetric.Text = "—";
            EnvironmentsMetricCaption.Text = "No targets labelled monitor_host";
        }
        else
        {
            EnvironmentsMetric.Text = $"{environmentStatus.OnlineCount} / {environmentStatus.TotalCount}";
            EnvironmentsMetricCaption.Text = environmentStatus.UnhealthyTargetCount == 0
                ? "All monitored targets responding"
                : $"{environmentStatus.UnhealthyTargetCount} target(s) unavailable";
        }

        SetEnvironmentState(
            HyperVEnvironmentBadge,
            HyperVEnvironmentStatus,
            HyperVEnvironmentDetail,
            environmentStatus,
            "Ubuntu Server - Hyper-V");
        SetEnvironmentState(
            WslEnvironmentBadge,
            WslEnvironmentStatus,
            WslEnvironmentDetail,
            environmentStatus,
            "Ubuntu 24.04 - WSL2");
        SetEnvironmentState(
            WindowsEnvironmentBadge,
            WindowsEnvironmentStatus,
            WindowsEnvironmentDetail,
            environmentStatus,
            "Windows 11 - Notebook");

        SetEnvironmentServices(HyperVServicesList, HyperVServicesEmpty, environmentStatus,
            "Ubuntu Server - Hyper-V");
        SetEnvironmentServices(
            WslServicesList,
            WslServicesEmpty,
            environmentStatus,
            "Ubuntu 24.04 - WSL2",
            [
                ToServiceState("Prometheus API", sources.FirstOrDefault(item => item.Name == "Prometheus")),
                ToServiceState("Grafana API", sources.FirstOrDefault(item => item.Name == "Grafana"))
            ]);
        SetEnvironmentServices(
            WindowsServicesList,
            WindowsServicesEmpty,
            environmentStatus,
            "Windows 11 - Notebook",
            [sqlServerStatus ?? new MonitoredServiceState("Microsoft SQL Server", 0, 0)]);

        var critical = state.ActiveAlerts.Count(alert => alert.Severity == "Critical");
        var warning = state.ActiveAlerts.Count(alert => alert.Severity == "Warning");
        ActiveAlertsMetric.Text = state.ActiveAlerts.Count.ToString();
        CriticalMetric.Text = critical.ToString();
        TodayEventsMetric.Text = _events.Count(item =>
            item.OccurredAt.LocalDateTime.Date == DateTime.Today).ToString();

        SidebarAlertCount.Text = state.ActiveAlerts.Count > 99
            ? "99+"
            : state.ActiveAlerts.Count.ToString();
        SidebarAlertCountBadge.Visibility = state.ActiveAlerts.Count > 0
            ? Visibility.Visible
            : Visibility.Collapsed;

        OverallHeadline.Text = overallStatus switch
        {
            "Healthy" => "All monitored systems operational",
            "Warning" => "Some monitored systems need attention",
            "Critical" => "A critical incident is in progress",
            _ => "Monitoring status is unavailable"
        };

        var alertDescription = state.ActiveAlerts.Count == 0
            ? "No active incidents"
            : $"{state.ActiveAlerts.Count} active incidents · {critical} critical · {warning} warning";
        var environmentSummary = !environmentStatus.IsAvailable
            ? "Environment status unavailable"
            : environmentStatus.TotalCount == 0
                ? "No monitored environments found"
                : $"{environmentStatus.OnlineCount}/{environmentStatus.TotalCount} monitored environments responding";
        OverallDescription.Text = $"{environmentSummary} · {alertDescription}";

        LastRefresh.Text = "Last checked: " + DateTimeOffset.Now.ToString("dd MMM yyyy, HH:mm:ss");
        ReloadHistory();
        UpdateEmptyStates();
    }

    public void SetNotificationWarning(string message)
    {
        LastRefresh.Text = "Notification warning: " + message;
    }

    public void SetError(string message)
    {
        SetOverallStatus("Unknown");
        OverallHeadline.Text = "Unable to refresh monitoring data";
        EnvironmentsMetric.Text = "—";
        EnvironmentsMetricCaption.Text = "Prometheus target status unavailable";
        var unavailableEnvironmentStatus = MonitoredEnvironmentSnapshot.Unavailable(
            "Prometheus target status could not be refreshed.");
        SetEnvironmentState(
            HyperVEnvironmentBadge,
            HyperVEnvironmentStatus,
            HyperVEnvironmentDetail,
            unavailableEnvironmentStatus,
            "Ubuntu Server - Hyper-V");
        SetEnvironmentState(
            WslEnvironmentBadge,
            WslEnvironmentStatus,
            WslEnvironmentDetail,
            unavailableEnvironmentStatus,
            "Ubuntu 24.04 - WSL2");
        SetEnvironmentState(
            WindowsEnvironmentBadge,
            WindowsEnvironmentStatus,
            WindowsEnvironmentDetail,
            unavailableEnvironmentStatus,
            "Windows 11 - Notebook");
        SetEnvironmentServices(HyperVServicesList, HyperVServicesEmpty, unavailableEnvironmentStatus,
            "Ubuntu Server - Hyper-V");
        SetEnvironmentServices(WslServicesList, WslServicesEmpty, unavailableEnvironmentStatus,
            "Ubuntu 24.04 - WSL2");
        SetEnvironmentServices(
            WindowsServicesList,
            WindowsServicesEmpty,
            unavailableEnvironmentStatus,
            "Windows 11 - Notebook",
            [new MonitoredServiceState("Microsoft SQL Server", 0, 0)]);
        OverallDescription.Text = "Environment status unavailable · The last successful snapshot has been preserved where available.";
        LastRefresh.Text = "Refresh failed: " + message;
    }

    private void SetOverallStatus(string status)
    {
        var (foreground, background) = StatusResources(status);
        UpdateWindowIcon(status);

        OverallStatus.Text = status.ToUpperInvariant();
        OverallStatus.SetResourceReference(TextBlock.ForegroundProperty, foreground);
        OverallBadge.SetResourceReference(Border.BackgroundProperty, background);
        OverallGlyph.SetResourceReference(TextBlock.ForegroundProperty, foreground);
        OverallIconSurface.SetResourceReference(Border.BackgroundProperty, background);
        OverallGlyph.Text = status switch
        {
            "Healthy" => "✓",
            "Warning" => "!",
            "Critical" => "×",
            _ => "?"
        };
    }

    private void UpdateWindowIcon(string status)
    {
        var colour = TrayIconFactory.GetStatusColor(status);

        var image = TrayIconFactory.CreateImageSource(colour);
        Icon = image;
        ProductMarkImage.Source = image;
    }

    private static void SetSourceState(
        Ellipse sidebarIndicator,
        TextBlock sidebarStatus,
        Border detailsBadge,
        TextBlock detailsStatus,
        TextBlock detailsDescription,
        AlertSourceSnapshot? source)
    {
        var status = source?.IsAvailable == true ? "Healthy" : "Unknown";
        var (foreground, background) = StatusResources(status);
        var connected = source?.IsAvailable == true;

        sidebarStatus.Text = connected ? "Online" : "Offline";
        sidebarStatus.SetResourceReference(TextBlock.ForegroundProperty, foreground);
        sidebarIndicator.SetResourceReference(Shape.FillProperty, foreground);

        detailsStatus.Text = connected ? "CONNECTED" : "UNAVAILABLE";
        detailsStatus.SetResourceReference(TextBlock.ForegroundProperty, foreground);
        detailsBadge.SetResourceReference(Border.BackgroundProperty, background);
        detailsDescription.Text = connected
            ? $"API responded successfully · {source!.Alerts.Count} active alerts"
            : source?.Error ?? "The source has not completed a successful poll.";
    }

    private static void SetEnvironmentState(
        Border badge,
        TextBlock statusText,
        TextBlock detailText,
        MonitoredEnvironmentSnapshot snapshot,
        string environmentName)
    {
        var environment = snapshot.Environments.FirstOrDefault(item =>
            string.Equals(item.Name, environmentName, StringComparison.OrdinalIgnoreCase));

        string status;
        string label;
        string detail;

        if (!snapshot.IsAvailable)
        {
            status = "Unknown";
            label = "UNKNOWN";
            detail = "Prometheus target status unavailable";
        }
        else if (environment is null)
        {
            status = "Unknown";
            label = "NOT FOUND";
            detail = "No active target with the expected monitor_host label";
        }
        else
        {
            var targetLabel = environment.TargetCount == 1 ? "target" : "targets";
            detail = $"{environmentName} · {environment.HealthyTargetCount}/{environment.TargetCount} {targetLabel} responding";

            if (environment.IsHealthy)
            {
                status = "Healthy";
                label = "ONLINE";
            }
            else if (environment.IsDegraded)
            {
                status = "Warning";
                label = "DEGRADED";
            }
            else
            {
                status = "Critical";
                label = "OFFLINE";
            }
        }

        var (foreground, background) = StatusResources(status);
        badge.SetResourceReference(Border.BackgroundProperty, background);
        statusText.SetResourceReference(TextBlock.ForegroundProperty, foreground);
        statusText.Text = label;
        detailText.Text = detail;
        badge.ToolTip = $"{environmentName}: {detail}";
    }

    private static MonitoredServiceState ToServiceState(
        string name,
        AlertSourceSnapshot? source) =>
        new(name, source is null ? 0 : 1, source?.IsAvailable == true ? 1 : 0);

    private static void SetEnvironmentServices(
        ItemsControl itemsControl,
        TextBlock emptyText,
        MonitoredEnvironmentSnapshot snapshot,
        string environmentName,
        IReadOnlyList<MonitoredServiceState>? additionalServices = null)
    {
        var environment = snapshot.Environments.FirstOrDefault(item =>
            string.Equals(item.Name, environmentName, StringComparison.OrdinalIgnoreCase));
        var services = new List<MonitoredServiceState>();

        if (additionalServices is not null)
            services.AddRange(additionalServices);

        if (!snapshot.IsAvailable)
        {
            services.Add(new MonitoredServiceState("Monitoring unavailable", 0, 0));
        }
        else if (environment is not null)
        {
            services.AddRange(environment.Services);
        }

        itemsControl.ItemsSource = services;
        emptyText.Visibility = services.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private static (string Foreground, string Background) StatusResources(string status) =>
        status switch
        {
            "Healthy" => ("ColourStatusHealthyForegroundBrush", "ColourStatusHealthyBackgroundBrush"),
            "Warning" => ("ColourStatusWarningForegroundBrush", "ColourStatusWarningBackgroundBrush"),
            "Critical" => ("ColourStatusCriticalForegroundBrush", "ColourStatusCriticalBackgroundBrush"),
            _ => ("ColourStatusNeutralForegroundBrush", "ColourStatusNeutralBackgroundBrush")
        };

    private void UpdateEmptyStates()
    {
        var hasAlerts = _activeAlerts.Count > 0;
        OverviewAlertsEmpty.Visibility = hasAlerts ? Visibility.Collapsed : Visibility.Visible;
        OverviewAlertsGrid.Visibility = hasAlerts ? Visibility.Visible : Visibility.Collapsed;
        ActiveAlertsEmpty.Visibility = hasAlerts ? Visibility.Collapsed : Visibility.Visible;
        ActiveAlertsGrid.Visibility = hasAlerts ? Visibility.Visible : Visibility.Collapsed;

        var hasHistory = _events.Count > 0;
        OverviewEventsEmpty.Visibility = hasHistory ? Visibility.Collapsed : Visibility.Visible;
        OverviewEventsGrid.Visibility = hasHistory ? Visibility.Visible : Visibility.Collapsed;
        HistoryEmpty.Visibility = hasHistory ? Visibility.Collapsed : Visibility.Visible;
        EventsGrid.Visibility = hasHistory ? Visibility.Visible : Visibility.Collapsed;
    }

    private void ReloadHistory()
    {
        _events.Clear();
        foreach (var alertEvent in _store.GetRecent(300))
            _events.Add(alertEvent);
    }

    private void SetPage(string page)
    {
        OverviewPage.Visibility = page == "Overview" ? Visibility.Visible : Visibility.Collapsed;
        ActiveAlertsPage.Visibility = page == "Alerts" ? Visibility.Visible : Visibility.Collapsed;
        IncidentHistoryPage.Visibility = page == "History" ? Visibility.Visible : Visibility.Collapsed;
        SourcesPage.Visibility = page == "Sources" ? Visibility.Visible : Visibility.Collapsed;
        SettingsPage.Visibility = page == "Settings" ? Visibility.Visible : Visibility.Collapsed;

        // Overall infrastructure health remains visible in the application toolbar on every page.
        PageSubtitle.Visibility = Visibility.Visible;

        (PageTitle.Text, PageSubtitle.Text) = page switch
        {
            "Overview" => ("Infrastructure overview", "Operational health across your monitored environment."),
            "Alerts" => ("Active alerts", "Current incidents that require monitoring or action."),
            "History" => ("Incident history", "A local timeline of firing, escalation and recovery events."),
            "Sources" => ("Monitoring APIs", "Connectivity and status of the Prometheus and Grafana APIs."),
            "Settings" => ("Preferences", "Appearance and local incident-history information."),
            _ => ("Operations overview", "Live health, active incidents and source availability across your environment.")
        };

        var activeStyle = (Style)FindResource("NavigationButtonActiveStyle");
        var normalStyle = (Style)FindResource("NavigationButtonStyle");
        foreach (var button in new[]
        {
            NavOverviewButton, NavAlertsButton, NavHistoryButton, NavSourcesButton, NavSettingsButton
        })
        {
            button.Style = string.Equals(button.Tag?.ToString(), page, StringComparison.Ordinal)
                ? activeStyle
                : normalStyle;
        }
    }

    private void OnNavigateClick(object sender, RoutedEventArgs e)
    {
        if (sender is System.Windows.Controls.Button button && button.Tag is string page)
            SetPage(page);
    }

    private void OnApplicationThemeChanged(object? sender, EventArgs e) =>
        ApplyWindowFrameTheme();

    private void ApplyWindowFrameTheme()
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd == IntPtr.Zero)
            return;

        var enabled = ThemeManager.IsDark ? 1 : 0;
        var result = DwmSetWindowAttribute(
            hwnd,
            DwmwaUseImmersiveDarkMode,
            ref enabled,
            sizeof(int));

        if (result != 0)
        {
            _ = DwmSetWindowAttribute(
                hwnd,
                DwmwaUseImmersiveDarkModeLegacy,
                ref enabled,
                sizeof(int));
        }
    }

    private void OnThemeSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_initialising || ThemeSelector.SelectedValue is not string preference)
            return;

        ThemeManager.SetPreference(preference);
        ThemePreferenceText.Text = preference switch
        {
            "Dark" => "Dark",
            "Light" => "Light",
            _ => "Follow Windows"
        };
    }

    private void OnRefreshClick(object sender, RoutedEventArgs e) =>
        RefreshRequested?.Invoke(this, EventArgs.Empty);

    private void OnOpenDashboardClick(object sender, RoutedEventArgs e) =>
        OpenDashboardRequested?.Invoke(this, EventArgs.Empty);

    private void OnClosing(object? sender, CancelEventArgs e)
    {
        e.Cancel = true;
        Hide();
    }
}
