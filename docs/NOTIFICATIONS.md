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
- The Tauri Windows shell maps Critical, Warning and optional Recovery transitions to the Windows system sound API. The user can select Asterisk, Beep, Exclamation, Hand or Question. The global sound switch is independent of toast permission. Sound choices are stored per Windows user and do not sync across devices.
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


## 7. Web Push implementation

The backend uses the Web Push protocol with VAPID. The API stores subscriptions per authenticated OIDC subject. The browser receives only the VAPID public key.

The current implementation includes:

- A public configuration endpoint that returns the VAPID public key.
- Authenticated endpoints to register, count and remove the current user's device subscriptions.
- HTTPS-only subscription endpoints restricted to recognised browser push-service hostnames.
- AES-256-GCM encryption for endpoint URLs, P-256 public keys and authentication secrets before database storage.
- A transactional notification outbox. Incident and source-health events are queued in the same PostgreSQL transaction that records their history.
- One delivery record per event and device. A successful device delivery is not retried when another device fails.
- Bounded exponential retry. Each delivery stops after 12 attempts.
- Automatic removal of expired subscriptions when the push service returns HTTP 404 or 410.
- A service-worker handler for background notifications and notification clicks.

The Worker is responsible for delivery. A connected browser is not required.

### Required server configuration

Configure these values for both API and Worker. Use the same values in both processes.

| Setting | Purpose | Secret |
|---|---|---|
| `WebPush:PublicKey` | VAPID public key returned to the browser | No |
| `WebPush:PrivateKey` | VAPID signing key | Yes |
| `WebPush:Subject` | Contact URI, preferably a `mailto:` address | No |
| `WebPush:SubscriptionEncryptionKey` | Base64-encoded 32-byte AES-256 key | Yes |

Example environment variables:

```dotenv
WebPush__PublicKey=REPLACE_WITH_VAPID_PUBLIC_KEY
WebPush__PrivateKey=REPLACE_WITH_VAPID_PRIVATE_KEY
WebPush__Subject=mailto:admin@example.com
WebPush__SubscriptionEncryptionKey=REPLACE_WITH_BASE64_32_BYTE_KEY
```

Generate the VAPID key pair once. Keep the private key stable. Generate the subscription encryption key with a cryptographically secure random generator. Store both private values in the deployment secret manager. Do not put them in GitHub Pages variables or in the PWA build.

The API and Worker must use the same subscription encryption key. Losing or rotating this key without decrypting and re-encrypting existing rows makes saved subscriptions unusable. Back up the key securely.

### Delivery behaviour and limitations

- A delivery is marked complete when the push service accepts the request. This does not prove that the operating system displayed the notification or that the user saw it.
- Transient failures are retried with bounded exponential backoff. The final failed attempt remains in the database for diagnosis.
- HTTP 404 and 410 remove the expired subscription.
- If no devices are registered when an event is expanded, the event is closed without replaying it to devices registered later.
- Events that remain unexpanded for more than 24 hours are expired. This prevents a notification storm after a long Worker or push-configuration outage.
- A Worker restart can cause an at-least-once retry if the process stops after provider acceptance but before the database records success. Notification tags reduce visible duplicates, but cannot guarantee exactly-once delivery.
- Push delivery requires valid VAPID configuration and outbound HTTPS access from the Worker to browser push services.
- iOS/iPadOS Web Push requires a supported Home Screen web app and explicit permission. Android and desktop delivery also depend on browser and operating-system settings.
- The current preferences page enables or disables push on the current device. Per-event severity preferences and Windows native notification dispatch remain separate work.


## 8. Per-account notification preferences

The Preferences pages expose account-wide notification filters. The settings apply to native desktop alerts and every Web Push device for the authenticated OIDC subject.

- Critical incidents
- Warning incidents
- Informational events
- Incident recovery events
- Monitoring source outages and recoveries

All filters are enabled by default. A missing preference row uses these defaults. The API stores explicit choices in `push_notification_preferences`.

The Worker applies the filters when it expands an outbox event into per-device delivery rows. A filtered event is marked as processed without sending a push notification. The Tauri desktop client applies the same filters before displaying native notifications. The incident and source-health history remains unchanged. Preferences do not suppress incident creation, database history or dashboard data.
