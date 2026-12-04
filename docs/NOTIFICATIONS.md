# IT-Notifier notification requirements

**Status:** PWA/backend notification delivery is planned. The former native WPF notification implementation is archived and is not a target for new development.

## 1. Event types to preserve

- New firing incident.
- Severity escalation.
- Recovery/resolution.
- Monitoring source unavailable.
- Monitoring source recovered.
- Optional stale-data or backend-health warning, only where required by the existing behaviour.

A source outage must not be reported as a resource outage. Notification text must identify the affected environment/service and source where relevant, without exposing credentials or internal secrets.

## 2. Notification architecture

1. The Worker detects a valid state transition.
2. The transition is persisted in PostgreSQL.
3. A notification Outbox record is written in the same database transaction.
4. A dispatcher claims the Outbox record.
5. It evaluates user/device preferences.
6. It sends through a supported push provider/channel.
7. It records the attempt and provider response.
8. The PWA can always retrieve the authoritative incident from the API.

Push delivery is best-effort. Provider acceptance does not prove that the operating system displayed the notification.

## 3. Platform behaviour

### Windows browsers and installed PWA

- Browser notifications require permission.
- Browser notification behaviour is not equivalent to a native Windows system-tray application.
- Do not promise tray icons, hide-to-tray, persistent background processes or arbitrary local sound playback.
- Sound and notification display are subject to browser and operating-system controls.

### Android

- Push delivery depends on browser support, notification permission, notification-channel settings, battery optimisation and vendor-specific power management.
- Test after the PWA is closed, the device restarts and the network changes.
- Provide a clear message when permission is denied or revoked.

### iOS and iPadOS

- Web Push requires a supported iOS/iPadOS release.
- The web app must be added to the Home Screen.
- The user must explicitly grant notification permission.
- Focus, Do Not Disturb and notification settings control delivery and sound.
- Do not promise arbitrary background audio playback.
- Test subscription renewal, permission revocation, device restart and deep links.

## 4. Reliability rules

1. Persist an incident transition before dispatching a notification.
2. Give each transition a stable idempotency key.
3. Retry transient delivery failures with bounded exponential backoff.
4. Record dispatch attempts separately from confirmed user display.
5. Deduplicate the same logical alert from Prometheus and Grafana.
6. Do not replay a source's initial baseline as new incidents.
7. Keep notification preferences separate from incident state.
8. Support global and event-specific notification preferences where the current feature baseline requires them.
9. Never include credentials, tokens or private configuration in notification text.
10. Reconcile missed events from the central incident history after reconnecting.

## 5. Acceptance tests

- [ ] One new critical incident creates one logical notification event.
- [ ] Warning and critical preferences are applied correctly.
- [ ] Recovery follows the user's configured preference.
- [ ] Global notification preference is respected.
- [ ] Equivalent Prometheus/Grafana alerts are deduplicated.
- [ ] Severity escalation creates one transition and one eligible notification.
- [ ] Source outage does not falsely resolve active incidents.
- [ ] Backend restart does not lose queued notifications.
- [ ] Retries do not duplicate incident transitions.
- [ ] Android push is tested on a real supported device.
- [ ] iOS Home Screen Web Push is tested on a real supported device.
- [ ] Permission denial/revocation is clearly indicated.
- [ ] Notification deep links open the correct incident.
- [ ] PWA reconnect retrieves the current snapshot and incident history.
- [ ] Platform limitations are documented with OS/browser versions.

## 6. References

- [Feature inventory](FEATURES.md)
- [Backend design](BACKEND.md)
- [Architecture](ARCHITECTURE.md)
- [Apple Web Push for web apps](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps)
- [Web Push API](https://developer.mozilla.org/en-US/docs/Web/API/Push_API)
