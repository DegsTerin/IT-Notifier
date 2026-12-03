using ITNotifier.Domain.Alerts;

namespace ITNotifier.Application.Monitoring;

/// <summary>
/// Result of one complete monitoring cycle.
/// Source health and incident state remain separate concepts.
/// </summary>
public sealed record MonitoringPollResult(
    IReadOnlyList<AlertSourceSnapshot> Sources,
    AlertStateSnapshot Alerts,
    MonitoringInventorySnapshot? Inventory = null,
    string? InventoryPersistenceError = null);
