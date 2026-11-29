using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Windows;
using InfrastructureNotifier.Models;
using InfrastructureNotifier.Services;

namespace InfrastructureNotifier;

public partial class MainWindow : Window
{
    private readonly ObservableCollection<AlertEvent> _events = [];

    public MainWindow(AlertStore store)
    {
        InitializeComponent();
        EventsGrid.ItemsSource = _events;

        foreach (var alert in store.GetRecent())
            _events.Add(alert);

        UpdateCount();
    }

    public void SetReceiverStatus(string status) => ReceiverStatus.Text = status;

    public void AddAlert(AlertEvent alert)
    {
        _events.Insert(0, alert);
        while (_events.Count > 500)
            _events.RemoveAt(_events.Count - 1);
        UpdateCount();
    }

    private void UpdateCount() => EventCount.Text = $"{_events.Count} events";

    private void OnClosing(object? sender, CancelEventArgs e)
    {
        e.Cancel = true;
        Hide();
    }
}
