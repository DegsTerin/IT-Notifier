namespace InfrastructureNotifier.Models;

public sealed record AlertEvent(
    string EventKey,
    string Source,
    string Fingerprint,
    string Title,
    string Severity,
    string State,
    string Host,
    string Summary,
    DateTimeOffset StartsAt,
    DateTimeOffset ReceivedAt);
