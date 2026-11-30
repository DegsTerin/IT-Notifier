# IT-Notifier notification requirements

**Status:** current Windows behaviour documented; cross-platform delivery is planned and requires device validation.

## 1. Event types

The notification system must handle:
- New firing incident.
- Severity escalation.
- Recovery/resolution.
- Monitoring source unavailable.
- Monitoring source recovered.
- Optional stale-data or backend-health warning.

A source outage must not be reported as a resource outage. Notification wording must identify the affected host/service and the source when relevant, without exposing secrets.

## 2. Severity and sound mapping

| Event/severity | Current Windows MVP | Cross-platform requirement |
|---|---|---|
| Critical | Windows system sound: Hand | Configurable critical sound where OS permits |
| Warning | Windows system sound: Exclamation | Configurable warning sound where OS permits |
| Recovery | Optional Asterisk; disabled by default | Configurable recovery notification/sound |
| Healthy/no active alerts | No incident alert | No noisy notification by default |
| Source unavailable | Overall state changes to Warning/Unknown as applicable | Distinct source-health notification, configurable |

The current configuration supports global notification and sound toggles, separate critical and warning sound choices, and an optional recovery sound.

## 3. Delivery channels

### Windows
- Current application uses Windows App SDK `AppNotificationManager`.
- Current sound choices are Windows system sounds: Asterisk, Beep, Exclamation, Hand and Question.
- The tray icon reflects overall status.
- Closing the main window hides the application in the tray; the tray Exit command stops it.
- Future desktop shell must preserve native notifications, tray context menu, sound preferences and optional startup.
- Sound playback while the UI window is closed must be tested in the packaged application and normal signed-in user session. Do not run the app elevated.

### Android
- Push notifications are required when the app is not foregrounded.
- Sound is subject to Android notification-channel settings, user permissions, device vendor power management and Do Not Disturb.
- The app must explain denied permissions and provide a way to open OS notification settings.
- Test delivery after app swiping/closing, device restart, network changes and battery optimisation.

### iOS
- Web Push for a Home Screen web app is available only on supported iOS/iPadOS versions and requires user permission and installation from the Home Screen.
- Delivery and sound remain subject to OS notification settings, Focus and Do Not Disturb.
- Validate current Apple platform requirements before release; do not promise arbitrary background audio playback.
- Test subscription renewal, permission revocation, device restart and notification deep links.

### Browser
- Browser notifications require permission and are not a reliable substitute for native mobile push or the Windows tray.
- Audio autoplay restrictions mean custom sounds should not be assumed to work when the page is backgrounded or has never received user interaction.
- The backend must remain responsible for detection and persistence.

## 4. Reliability rules

1. Persist an incident transition before dispatching a notification.
2. Give each transition a stable idempotency key.
3. Retry transient delivery failures with bounded exponential backoff.
4. Record dispatch attempts and provider acceptance separately from confirmed user display.
5. Do not create duplicate notifications when the same alert is returned by Prometheus and Grafana.
6. Do not replay a source's initial baseline as new incidents.
7. Keep notification preferences separate from incident state.
8. Support per-event and global notification controls.
9. Never put credentials, tokens or sensitive configuration into notification text.
10. Push is best-effort; the central incident history is authoritative.

## 5. Acceptance tests

- [ ] Critical event produces one notification and the configured sound on Windows.
- [ ] Warning event produces one notification and the configured sound on Windows.
- [ ] Recovery event follows the recovery sound preference.
- [ ] Global notification and sound switches work independently.
- [ ] Same incident from Prometheus and Grafana is deduplicated.
- [ ] Severity escalation creates one escalation transition.
- [ ] Source outage does not falsely resolve active incidents.
- [ ] Notifications are delivered while the web page is closed, where platform push is supported.
- [ ] Android push works with screen locked and app not foregrounded.
- [ ] iOS Home Screen web app receives push on supported versions after permission is granted.
- [ ] Denied/revoked permission is clearly indicated.
- [ ] Deep link opens the correct incident.
- [ ] Backend restart does not lose persisted transitions or produce a notification storm.
- [ ] Provider outage is retried without duplicating incidents.
- [ ] Notification delivery limitations are documented per OS/version.

## 6. References

- Current implementation and settings: [Windows application README](../windows/InfraNotifier/README.md).
- Current manual acceptance plan: [Windows acceptance test plan](validation/windows-acceptance-test-plan.md).
- Cross-platform product requirements: [feature inventory](FEATURES.md).
- Target architecture: [architecture proposal](ARCHITECTURE.md).
