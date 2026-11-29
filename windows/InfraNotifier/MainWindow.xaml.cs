using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Windows;
using InfraNotifier.Models;
using InfraNotifier.Services;

namespace InfraNotifier;

public partial class MainWindow : Window
{
    private readonly AlertStore _store;
    private readonly ObservableCollection<AlertEvent> _events = [];
    private readonly ObservableCollection<MonitorAlert> _activeAlerts = [];

    public MainWindow(AlertStore store)
    {
        InitializeComponent();
        _store = store;
        EventsGrid.ItemsSource = _events;
        ActiveAlertsGrid.ItemsSource = _activeAlerts;
        DatabaseStatus.Text = "Local history: " + _store.DatabasePath;
        ReloadHistory();
    }

    public void UpdateSnapshot(
        string overallStatus,
        IReadOnlyList<AlertSourceSnapshot> sources,
        AlertStateSnapshot state)
    {
        OverallStatus.Text = overallStatus;

        _activeAlerts.Clear();
        foreach (var alert in state.ActiveAlerts)
            _activeAlerts.Add(alert);

        var prometheus = sources.FirstOrDefault(item => item.Name == "Prometheus");
        var grafana = sources.FirstOrDefault(item => item.Name == "Grafana");

        PrometheusStatus.Text = FormatSourceStatus(prometheus);
        GrafanaStatus.Text = FormatSourceStatus(grafana);

        var critical = state.ActiveAlerts.Count(alert => alert.Severity == "Critical");
        var warning = state.ActiveAlerts.Count(alert => alert.Severity == "Warning");
        ActiveAlertSummary.Text = state.ActiveAlerts.Count == 0
            ? "No active alerts"
            : state.ActiveAlerts.Count + " active alerts · " +
              critical + " critical · " + warning + " warning";

        LastRefresh.Text = "Last refresh: " + DateTimeOffset.Now.ToString("dd/MM/yyyy HH:mm:ss");
        ReloadHistory();
    }

    public void SetError(string message)
    {
        OverallStatus.Text = "Unknown";
        LastRefresh.Text = "Refresh error: " + message;
    }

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

    private void OnClosing(object? sender, CancelEventArgs e)
    {
        e.Cancel = true;
        Hide();
    }
}
