using Xunit;
using ITNotifier.Domain.Alerts;

namespace ITNotifier.Domain.Tests.Alerts;

public sealed class AlertLifecycleProcessorTests
{
    private static readonly DateTimeOffset Now =
        new(2026, 12, 3, 4, 0, 0, TimeSpan.Zero);

    private readonly AlertLifecycleProcessor _processor = new();

    [Fact]
    public void First_successful_snapshot_establishes_baseline_without_replaying_existing_alerts()
    {
        var result = _processor.Apply(
            AlertProcessingState.Empty,
            [Available("Prometheus", Alert("existing", AlertSeverity.Warning))],
            Now);

        Assert.Single(result.Snapshot.ActiveAlerts);
        Assert.Empty(result.Snapshot.Changes);
        Assert.Contains("Prometheus", result.State.BaselinedSources);
    }

    [Fact]
    public void New_alert_from_two_sources_creates_one_firing_transition()
    {
        var baseline = _processor.Apply(
            AlertProcessingState.Empty,
            [Available("Prometheus"), Available("Grafana")],
            Now);

        var result = _processor.Apply(
            baseline.State,
            [
                Available("Prometheus", Alert("same-alert", AlertSeverity.Warning, source: "Prometheus")),
                Available("Grafana", Alert("same-alert", AlertSeverity.Warning, source: "Grafana"))
            ],
            Now.AddSeconds(15));

        Assert.Single(result.Snapshot.ActiveAlerts);
        var change = Assert.Single(result.Snapshot.Changes);
        Assert.Equal("Firing", change.Transition);
        Assert.Equal("Grafana + Prometheus", change.Source);
    }

    [Fact]
    public void Severity_escalation_and_recovery_create_one_transition_each()
    {
        var baseline = _processor.Apply(
            AlertProcessingState.Empty,
            [Available("Prometheus"), Available("Grafana")],
            Now);

        var firing = _processor.Apply(
            baseline.State,
            [
                Available("Prometheus", Alert("same-alert", AlertSeverity.Warning)),
                Available("Grafana", Alert("same-alert", AlertSeverity.Warning))
            ],
            Now.AddSeconds(15));

        var escalation = _processor.Apply(
            firing.State,
            [
                Available("Prometheus", Alert("same-alert", AlertSeverity.Critical)),
                Available("Grafana", Alert("same-alert", AlertSeverity.Critical))
            ],
            Now.AddSeconds(30));

        Assert.Equal("Escalated", Assert.Single(escalation.Snapshot.Changes).Transition);

        var recovery = _processor.Apply(
            escalation.State,
            [Available("Prometheus"), Available("Grafana")],
            Now.AddSeconds(45));

        Assert.Empty(recovery.Snapshot.ActiveAlerts);
        Assert.Equal("Resolved", Assert.Single(recovery.Snapshot.Changes).Transition);
    }

    [Fact]
    public void Unavailable_source_preserves_its_last_known_alert_until_successful_recovery_poll()
    {
        var baseline = _processor.Apply(
            AlertProcessingState.Empty,
            [Available("Prometheus"), Available("Grafana")],
            Now);

        var firing = _processor.Apply(
            baseline.State,
            [
                Available("Prometheus", Alert("grafana-alert", AlertSeverity.Critical)),
                Available("Grafana", Alert("grafana-alert", AlertSeverity.Critical))
            ],
            Now.AddSeconds(15));

        var outage = _processor.Apply(
            firing.State,
            [Available("Prometheus"), Unavailable("Grafana")],
            Now.AddSeconds(30));

        Assert.Single(outage.Snapshot.ActiveAlerts);
        Assert.Empty(outage.Snapshot.Changes);

        var recovered = _processor.Apply(
            outage.State,
            [Available("Prometheus"), Available("Grafana")],
            Now.AddSeconds(45));

        Assert.Empty(recovered.Snapshot.ActiveAlerts);
        Assert.Equal("Resolved", Assert.Single(recovered.Snapshot.Changes).Transition);
    }

    [Fact]
    public void Pending_to_firing_creates_expected_transition()
    {
        var baseline = _processor.Apply(
            AlertProcessingState.Empty,
            [Available("Prometheus")],
            Now);

        var pending = _processor.Apply(
            baseline.State,
            [Available("Prometheus", Alert("pending-alert", AlertSeverity.Warning, state: "Pending"))],
            Now.AddSeconds(15));

        Assert.Equal("Pending", Assert.Single(pending.Snapshot.Changes).Transition);

        var firing = _processor.Apply(
            pending.State,
            [Available("Prometheus", Alert("pending-alert", AlertSeverity.Warning, state: "Firing"))],
            Now.AddSeconds(30));

        Assert.Equal("Firing", Assert.Single(firing.Snapshot.Changes).Transition);
    }

    [Fact]
    public void Suppressed_new_alert_is_active_but_does_not_emit_a_transition()
    {
        var baseline = _processor.Apply(
            AlertProcessingState.Empty,
            [Available("Prometheus")],
            Now);

        var suppressed = _processor.Apply(
            baseline.State,
            [Available("Prometheus", Alert("silenced-alert", AlertSeverity.Critical, suppressed: true))],
            Now.AddSeconds(15));

        Assert.Single(suppressed.Snapshot.ActiveAlerts);
        Assert.Empty(suppressed.Snapshot.Changes);
    }

    [Fact]
    public void A_new_source_baselines_without_replaying_an_incident_already_seen_from_another_source()
    {
        var baseline = _processor.Apply(
            AlertProcessingState.Empty,
            [Available("Prometheus")],
            Now);

        var firstSourceAlert = _processor.Apply(
            baseline.State,
            [Available("Prometheus", Alert("shared-alert", AlertSeverity.Warning))],
            Now.AddSeconds(15));

        Assert.Equal("Firing", Assert.Single(firstSourceAlert.Snapshot.Changes).Transition);

        var secondSourceAppears = _processor.Apply(
            firstSourceAlert.State,
            [
                Available("Prometheus", Alert("shared-alert", AlertSeverity.Warning)),
                Available("Grafana", Alert("shared-alert", AlertSeverity.Warning))
            ],
            Now.AddSeconds(30));

        Assert.Empty(secondSourceAppears.Snapshot.Changes);
        Assert.Single(secondSourceAppears.Snapshot.ActiveAlerts);
        Assert.Contains("Grafana", secondSourceAppears.State.BaselinedSources);
    }

    [Fact]
    public void Reprocessing_the_same_transition_at_the_same_instant_produces_the_same_idempotency_key()
    {
        var baseline = _processor.Apply(
            AlertProcessingState.Empty,
            [Available("Prometheus")],
            Now);
        var snapshot = new[]
        {
            Available("Prometheus", Alert("stable-event", AlertSeverity.Critical))
        };
        var occurredAt = Now.AddSeconds(15);

        var first = _processor.Apply(baseline.State, snapshot, occurredAt);
        var retry = _processor.Apply(baseline.State, snapshot, occurredAt);

        var firstEvent = Assert.Single(first.Snapshot.Changes);
        var retryEvent = Assert.Single(retry.Snapshot.Changes);
        Assert.Equal(firstEvent.EventKey, retryEvent.EventKey);
        Assert.Equal(64, firstEvent.EventKey.Length);
    }

    [Fact]
    public void Source_identity_is_case_insensitive_when_replacing_a_successful_snapshot()
    {
        var baseline = _processor.Apply(
            AlertProcessingState.Empty,
            [Available("Prometheus", Alert("case-test", AlertSeverity.Warning))],
            Now);

        var updated = _processor.Apply(
            baseline.State,
            [Available("prometheus", Alert("case-test", AlertSeverity.Critical))],
            Now.AddSeconds(15));

        var sourceAlert = Assert.Single(updated.State.SourceAlerts);
        Assert.Equal("prometheus", sourceAlert.Source);
        Assert.Equal(AlertSeverity.Critical, Assert.Single(updated.Snapshot.ActiveAlerts).Severity);
    }

    private static AlertSourceSnapshot Available(string source, params MonitorAlert[] alerts) =>
        new(source, true, alerts, null);

    private static AlertSourceSnapshot Unavailable(string source) =>
        new(source, false, [], "Simulated source outage");

    private static MonitorAlert Alert(
        string fingerprint,
        AlertSeverity severity,
        string state = "Firing",
        string source = "test",
        bool suppressed = false) =>
        new(
            fingerprint,
            "TestAlert",
            severity,
            state,
            "test-host",
            "A test alert",
            Now,
            source,
            suppressed);
}
