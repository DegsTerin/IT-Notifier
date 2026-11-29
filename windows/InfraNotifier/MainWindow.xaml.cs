using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Shapes;
using InfraNotifier.Models;
using InfraNotifier.Services;

namespace InfraNotifier;

public partial class MainWindow : Window
{
    private readonly AlertStore _store;
    private readonly ObservableCollection<AlertEvent> _events = [];
    private readonly ObservableCollection<MonitorAlert> _activeAlerts = [];
    private bool _initialising;

    public event EventHandler? RefreshRequested;

    public MainWindow(AlertStore store)
    {
        InitializeComponent();
        _store = store;
        _initialising = true;

        EventsGrid.ItemsSource = _events;
        ActiveAlertsGrid.ItemsSource = _activeAlerts;
        DatabaseStatus.Text = "Local history: " + _store.DatabasePath;
        ThemeSelector.SelectedValue = ThemeManager.Preference;

        _initialising = false;
        ReloadHistory();
        SetOverallStatus("Unknown");
        SetSourceStatus(PrometheusCard, PrometheusStatus, "Connecting…", "Unknown");
        SetSourceStatus(GrafanaCard, GrafanaStatus, "Connecting…", "Unknown");
    }

    public void UpdateSnapshot(
        string overallStatus,
        IReadOnlyList<AlertSourceSnapshot> sources,
        AlertStateSnapshot state)
    {
        SetOverallStatus(overallStatus);

        _activeAlerts.Clear();
        foreach (var alert in state.ActiveAlerts)
            _activeAlerts.Add(alert);

        var prometheus = sources.FirstOrDefault(item => item.Name == "Prometheus");
        var grafana = sources.FirstOrDefault(item => item.Name == "Grafana");

        SetSourceStatus(
            PrometheusCard,
            PrometheusStatus,
            FormatSourceStatus(prometheus),
            prometheus?.IsAvailable == true ? "Healthy" : "Unknown");
        SetSourceStatus(
            GrafanaCard,
            GrafanaStatus,
            FormatSourceStatus(grafana),
            grafana?.IsAvailable == true ? "Healthy" : "Unknown");

        var critical = state.ActiveAlerts.Count(alert => alert.Severity == "Critical");
        var warning = state.ActiveAlerts.Count(alert => alert.Severity == "Warning");
        var unavailableSources = sources
            .Where(source => !source.IsAvailable)
            .Select(source => source.Name)
            .ToArray();

        ActiveAlertSummary.Text = state.ActiveAlerts.Count > 0
            ? state.ActiveAlerts.Count + " active alerts · " + critical + " critical · " + warning + " warning"
            : unavailableSources.Length > 0
                ? "Monitoring source unavailable: " + string.Join(", ", unavailableSources)
                : "All monitored sources connected · no active alerts";

        var summaryBrush = state.ActiveAlerts.Any(alert => alert.Severity == "Critical")
            ? "CriticalBrush"
            : state.ActiveAlerts.Any(alert => alert.Severity == "Warning") || unavailableSources.Length == 1
                ? "WarningBrush"
                : unavailableSources.Length > 1 || sources.Count == 0
                    ? "UnknownBrush"
                    : "HealthyBrush";
        AlertSummaryIndicator.SetResourceReference(Shape.FillProperty, summaryBrush);

        LastRefresh.Text = "Last refresh: " + DateTimeOffset.Now.ToString("dd/MM/yyyy HH:mm:ss");
        ReloadHistory();
    }

    public void SetError(string message)
    {
        SetOverallStatus("Unknown");
        LastRefresh.Text = "Refresh error: " + message;
        AlertSummaryIndicator.SetResourceReference(Shape.FillProperty, "UnknownBrush");
    }

    private void SetOverallStatus(string status)
    {
        OverallStatus.Text = status;
        var (foreground, background) = StatusResources(status);
        OverallGlyph.SetResourceReference(TextBlock.ForegroundProperty, foreground);
        OverallStatus.SetResourceReference(TextBlock.ForegroundProperty, foreground);
        OverallGlyph.Text = status switch
        {
            "Healthy" => "✓",
            "Warning" => "!",
            "Critical" => "×",
            _ => "?"
        };

        if (OverallGlyph.Parent is Border iconBorder)
            iconBorder.SetResourceReference(Border.BackgroundProperty, background);
    }

    private static void SetSourceStatus(Border card, TextBlock value, string text, string status)
    {
        value.Text = text;
        var (foreground, background) = StatusResources(status);
        value.SetResourceReference(TextBlock.ForegroundProperty, foreground);

        if (card.Child is Grid grid &&
            grid.Children.OfType<Border>().FirstOrDefault() is Border iconBorder)
        {
            iconBorder.SetResourceReference(Border.BackgroundProperty, background);
        }
    }

    private static (string Foreground, string Background) StatusResources(string status) =>
        status switch
        {
            "Healthy" => ("HealthyBrush", "HealthySoftBrush"),
            "Warning" => ("WarningBrush", "WarningSoftBrush"),
            "Critical" => ("CriticalBrush", "CriticalSoftBrush"),
            _ => ("UnknownBrush", "UnknownSoftBrush")
        };

    private static string FormatSourceStatus(AlertSourceSnapshot? source)
    {
        if (source is null || !source.IsAvailable)
            return "Unavailable";

        return "Connected · " + source.Alerts.Count + " active";
    }

    private void ReloadHistory()
    {
        _events.Clear();
        foreach (var alertEvent in _store.GetRecent(300))
            _events.Add(alertEvent);
    }

    private void OnThemeSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_initialising || ThemeSelector.SelectedValue is not string preference)
            return;

        ThemeManager.SetPreference(preference);
    }

    private void OnRefreshClick(object sender, RoutedEventArgs e) =>
        RefreshRequested?.Invoke(this, EventArgs.Empty);

    private void OnClosing(object? sender, CancelEventArgs e)
    {
        e.Cancel = true;
        Hide();
    }
}
