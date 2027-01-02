# IT-Notifier notification requirements

**[CREATED]** Local Web Push implementation for Windows and iPhone. The database path has passed isolated validation. Delivery to a physical device remains pending. The following requirements include future work. See [development and device checks](#7-development-and-device-checks) for the implemented subset.

**[APPLIED]** The [custom domain](CUSTOM-DOMAINS.md) uses a new browser origin. Open `https://it-notifier.degsterin.com/#notifications` over HTTPS. Existing installations, permissions, local preferences and subscriptions do not transfer. On iPhone, add the new address to the Home Screen and open that installation. Select **Test sound** and **Test local notification** to check permission and playback. Both public sites keep enrolment, remote tests and private incident history disabled. No account or login is required.

### Device setup on opening

**[VALIDATED]** On each load and back-forward cache restoration the local PWA checks for missing installation and notification settings. The reminder is dismissible for this visit. It leaves monitoring and navigation available. Opening the app never requests permission, subscribes a device or sends a test automatically.

- **Install app** uses the browser's [installation prompt](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/How_to/Trigger_install_prompt) on a click. **How to install** gives manual steps where that prompt is unavailable. An installed window, a successful install event or [matching installed app](https://developer.chrome.com/docs/capabilities/get-installed-related-apps) suppresses the installation step. Some browsers cannot confirm installations from a regular tab. Open the installed app from its icon in that case.
- On iPhone and iPad, use **Share → Add to Home Screen** and open the app there before [requesting permission](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/).
- **Enable notifications** shares the foreground switch in Preferences. It asks for [permission](https://developer.mozilla.org/en-US/docs/Web/API/Notification/requestPermission_static) on a click only when required. If blocked, change the permission in the browser or operating system and return. If the browser cannot support notifications, the reminder explains the requirements.
- On a private installation, **Set up Web Push** opens Preferences for a separate opt-in. Public installations support foreground alerts only.

The local checks exercised Chromium, Firefox and WebKit, with simulated permission and install responses. Physical device prompts and public publication remain **[PENDING]**.

### Foreground status changes

**[VALIDATED]** While the page is visible, an opted-in browser can request a separate notification with the Pulse badge for each confirmed service or source change. A click opens history. Custom audio plays at most once per cycle. Changes while closed can be missed. The public history lasts until the page reloads or closes. Private incident processing and the Outbox are separate.

First observations, repeats, expired evidence and gaps of 45 seconds or more are silent. Public tabs keep independent histories. Simultaneous changes have separate tags. Hyper-V alerts are enabled by default. Preferences can mute local Hyper-V changes for one hour. Only the dedicated loopback preview can coordinate its journal via Web Locks and shared storage. Automated checks simulate permission and display. Physical display and sound need device confirmation.

**[CREATED]** The private configuration response reports whether the registry uses the resource scope. A test registration does not transfer to that scope. The indicator cannot establish dispatcher health or delivery.

See the [cross-device delivery matrix](ALERT-DELIVERY.md) for the new private worker, receipts, isolated tests and outstanding operational work.

### Private authorisation and acceptance

**[CREATED]** The [private contract and acceptance record](NOTIFICATION-ACCEPTANCE.md) cover the separate, unmounted API, delivery checks and a disposable database fixture. A registered development device cannot authorise a private deployment. The private build requires the exact same HTTPS origin and a server authority. Do not mount this API or enable sending before approval.

### N03-A evaluation boundary

**[CREATED]** The [candidate rules](N03-RELIABLE-INCIDENT-COLLECTION.md) are pure functions tested with synthetic data. They distinguish source reachability, usable evidence and resource severity. They cannot create an incident, queue a notification or authorise delivery. The existing preview in section 8 retains its own thresholds and recovery behaviour. Public V2 still keeps history in page memory and requests service-specific notifications in the foreground.

## 1. Event types to preserve

- New firing incident.
- Severity escalation.
- Recovery/resolution.
- Monitoring source unavailable.
- Monitoring source recovered.
- Optional stale-data or backend-health warning, only where required by the existing behaviour.

A source outage must not be reported as a resource outage. Keep operational details inside the application.

### Notification icons

**[VALIDATED]** The local foreground client and Service Worker request Pulse as the small badge and a catalogue PNG as the large icon. The banner identifies the service, exporter, monitoring source or resource, with fixed wording for degradation, outage, escalation and recovery. For example, **Windows Exporter — Critical** shows **Service is unavailable.** Database exporters retain their own names. The browser and operating system determine display and placement. Service identity may be visible on the lock screen. Hosts, network addresses, measurements and diagnostics stay out of the banner.

Choose **Test service** in Preferences before **Test local notification** or **Simulate alert**. The choice affects only explicit tests. Real changes select the icon from the affected check. The highest-priority eligible change supplies one sound per foreground cycle. Each eligible change requests a separate system banner. Partial recovery is visual only. The in-app alert lasts ten seconds and opens alerts or history. Private clicks use the authorised lookup.

The worker uses the most recently resolved theme and falls back to light assets if cache access fails. A validated version 2 message carries an allow-listed presentation code in `icon`. Unknown codes and invalid fields cannot select an arbitrary URL. Legacy version 1 and unidentified events use Pulse. The isolated private dispatcher can obtain the code from the authorised claim lookup without applying experimental migration 013. The installed operational authority and real device acceptance remain **[PENDING]**.

## 2. Notification architecture

1. The Worker detects a valid state transition.
2. The transition is persisted in PostgreSQL.
3. A notification Outbox record is written in the same database transaction.
4. A dispatcher claims the Outbox record.
5. It checks the device state and subscription generation.
6. It sends through a supported push provider/channel.
7. It records the attempt and provider response.
8. When the private API is reachable, the PWA can resolve a delivery to catalogue details.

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

## 7. Development and device checks

### What can run

The existing monitoring poller writes observations. It does not assign N01 severity. N03 must bind trustworthy source results to the incident evaluation and supply severity policy. The delivery worker consumes only committed rows from the N02 Outbox. It does not poll monitoring endpoints, manufacture incidents or translate snapshot status into alerts.

The dispatch allow-list is `incident.warning`, `incident.critical`, `incident.escalated`, `incident.resolved`, `source.unavailable` and `source.recovered`. An explicit test targets one active device and creates a delivery with a distinct test UUID. It never inserts incident history or an Outbox row. This is the first device test to perform once the prerequisites are in place.

The PWA requires no account, login, cookies or session. Browser permission and an interaction to unlock sound remain necessary. **Disable Web Push** stops future deliveries to this installation. **Remove this device** erases its protected delivery material and requests browser unsubscription. Work already accepted by a provider or in flight may still arrive.

Each browser profile or Home Screen installation manages its own registration. The server uses a fixed local storage partition within the configured scope. Re-registration reuses the installation UUID or existing endpoint. Up to 20 devices may be registered per scope. **View registered devices** requests a read-only summary on the private installation. It shows the browser label, state, a six-character marker and which device is current. Markers may coincide. The summary never supplies a complete installation ID, endpoint or subscription key. Actions in the PWA apply to this installation only.

**[CAUTION]** Any client with network access to this API could enrol a device and receive future events. A device UUID selects a record and does not prove ownership. A client that learns another UUID could change that record. Host, Origin and CORS checks restrict browser requests but cannot authenticate callers. Keep this single-user service on loopback or behind a private network boundary accessible exclusively to trusted devices. Never forward its routes through the public edge.

### Development prerequisites

**[CAUTION]** The isolated PostgreSQL preparation was separately authorised. Device delivery, service keys and deployment remain separate decisions. No database creation, migration, credential generation or deployment is part of the local build. Never point this composition at the operational database. It refuses the persistent runtime profile.

1. Use the separately approved isolated N02 environment, including the identity and isolation checks in the [N02 runbook](N02-TRANSACTIONAL-PERSISTENCE.md). Verify checksums for 001–010. Leave 001–006 alone. Review 007–010 in order, with `n02_test` as the schema. The scope must exist and have the pinned inventory before enrolment.
2. Review grants separately. The API principal `n02_test_push_api` needs schema usage and execution only on `push_summary`, `push_device`, `push_register`, `push_change`, `push_test` and `push_detail`. The delivery principal `n02_test_push_worker` needs schema usage and execution only on `push_claim`, `push_open` and `push_finish`. Keep `push_require` private. Neither role needs table access, ownership, membership of the owner role or incident write privileges. Confirm negative tests for the existing API and monitoring Worker roles.
3. Supply the following settings separately to each process through a protected launcher. Keep secrets out of tracked files, frontend builds, logs and shell history. Use one approved scope per development composition. Never supply an operational database URL, real user credentials to automated tests, or PG environment overrides.

| Setting | Consumer and meaning |
|---|---|
| `RUNTIME_PROFILE` | Both processes require `isolated-test`. |
| `PUSH_DATABASE_URL` | Each process uses its dedicated synthetic role, loopback 127.0.0.1, a non-5432 port, an `it_notifier_test_n02_` database and an explicit sslmode accepted by the isolated connection policy. |
| `N02_TEST_SYSTEM_ID` | Both processes check the approved fixture's cluster name marker on every checkout. Independently establish the true system identifier before starting. |
| `PUSH_SCOPE_ID` | Same materialised scope on both processes. |
| `PUSH_ENCRYPTION_KEY`, `PUSH_INDEX_KEY` | Independent random 32-byte values encoded as unpadded base64url. Protect both. AES-256-GCM seals the endpoint and browser keys. HMAC-SHA-256 indexes the endpoint and material without logging them. |
| `PUSH_KEY_VERSION` | Shared key identifier of 1–24 lower-case letters, digits, underscores or hyphens. Rotation requires planned re-enrolment or a separately reviewed re-encryption procedure. |
| `PUSH_VAPID_PUBLIC_KEY` | Same uncompressed P-256 public key in unpadded base64url on both processes. The API returns the public key and the resource coverage flag. |
| `PUSH_VAPID_PRIVATE_KEY`, `PUSH_VAPID_SUBJECT` | Delivery process only. A matching 32-byte private key encoded as unpadded base64url and a monitored mailto address or public HTTPS contact page without credentials, query or fragment. Keep the pair stable for existing subscriptions. |
| `PUSH_API_ENABLED`, `PUSH_PREVIEW` | Set both to `yes` for the isolated Windows preview. The API rejects the private VAPID key. |
| `API_PORT`, `DATABASE_URL` | Use 41838 and the approved isolated API connection for the existing readiness probe. The preview origin must be exactly `http://127.0.0.1:4173`. |
| `PUSH_PRIVATE_ORIGIN` | For a separately approved private installation use one exact HTTPS origin under `.home.arpa` with one host label and the default port. Set `PUSH_API_ENABLED=yes` and leave `PUSH_PREVIEW` unset. |
| `PUSH_DISPATCH_ENABLED` | Set to `true` only for the authorised isolated delivery process. The existing `yes` value remains supported. |
| Runtime budgets | Both entry points require `DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`, `DB_QUERY_TIMEOUT_MS`, `DB_IDLE_TIMEOUT_MS` and `SHUTDOWN_TIMEOUT_MS`. Allow over 10 seconds for dispatch shutdown. The separate push pool uses four slots, 2 s acquisition, 3 s statement and 4 s query limits. |

### VAPID and message encryption

**[CREATED]** The [isolated delivery transport](../backend/packages/infrastructure/src/push-transport.ts) delegates signing and encryption to `web-push`. The [backend lockfile](../backend/package-lock.json) resolves `web-push` 4.0.0, which uses `jws` 4.0.1 and, through it, `jwa` 2.0.2.

[VAPID (RFC 8292)](https://www.rfc-editor.org/rfc/rfc8292.html#section-2) identifies the application server to the push service. The library signs a JWT using JWS with ES256. The audience (`aud`) is the push service origin. The expiry (`exp`) must fall within 24 hours of the request, independently of the message delivery TTL. The configured contact (`sub`) identifies how to reach the sender. Keep incident details out of these readable claims.

[Web Push encryption (RFC 8291)](https://www.rfc-editor.org/rfc/rfc8291.html#section-4) uses `aes128gcm` for the message body. The transport uses a separate AES-256-GCM key to protect stored subscriptions. Neither mechanism requires a JWE envelope.

For **foreground alerts**, the visible PWA compares V2 snapshots and requests local notifications with browser permission. This path requires no VAPID token, push subscription or user login. The application badge retains the Pulse identity.

The [offline transport test](../backend/packages/infrastructure/test/push.test.ts) exercises payload encryption without VAPID credentials. Signing with operational keys, provider acceptance and display on a physical device require separate evidence.

The delivery transport uses `web-push` for standards-based payload encryption and VAPID signing. The package was absent from the backend and avoids implementing these protocols manually. Its TypeScript declarations are a development dependency. The local transport accepts HTTPS on approved FCM, Apple Web Push and Windows notification hosts. It also accepts only version 1 or 2 token paths under `/wpush/` on `updates.push.services.mozilla.com` for [Mozilla Autopush](https://mozilla-services.github.io/autopush-rs/http.html). DNS results are filtered and the selected public address is pinned to the TLS connection. Redirects are never followed. Verify provider host compatibility on the target devices before broadening the allow-list.

### Entry points after authorisation

Build the backend with `npm run validate` in `backend/`. With the respective protected settings described above, start the isolated Fastify API from that directory.

```sh
node apps/api/dist/main.js
```

In a separate process with only the delivery settings, run the dedicated entry point.

```sh
node apps/worker/dist/push.js
```

The monitoring Worker entry point does not start the dispatcher. For the Windows preview, run `npm run build` in `web/ITNotifier.Web/`, followed by the command below. Use the built PWA because the development server does not normally generate the service worker.

```sh
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

Open `http://127.0.0.1:4173/IT-Notifier/`. The preview sends only notification requests to port 41838. The public monitoring path remains independent. Never expose this preview listener on the LAN.

In this build the Pages origin supports the public snapshot, sound preview and local notification test. Publishing this build remains pending. The public edge and bridge reject push management requests. For a future iPhone check, serve the PWA at `/IT-Notifier/` on the configured private HTTPS origin with a certificate trusted by the phone and private DNS. Restrict network access to trusted devices. A local reverse proxy on the API host must forward only the notification POST paths to `127.0.0.1:41838`, preserve the exact Origin and set Host to `127.0.0.1:41838`. Keep request bodies out of logs. Use the same private origin for both devices. The public site, loopback preview and private site each have separate permissions, storage, service worker and subscriptions. The private infrastructure has not been configured. No operational database, deployment or H01/H02 changes are authorised here.

### Windows preview without any backend

Use the build and preview commands above. The Fastify API, dispatcher, PostgreSQL and VAPID can all remain off for these checks. A private service status of **Offline** is expected in that case.

1. Open `http://127.0.0.1:4173/IT-Notifier/` in a normal Edge or Chrome window on the Windows host. If the page fails to load, run `curl.exe --noproxy "*" -I http://127.0.0.1:4173/IT-Notifier/` in Windows PowerShell. Check the preview process and WSL loopback forwarding before investigating audio. Keep port 4173 on loopback. A phone cannot access the PC through its own loopback address.
2. Open **Preferences → Sound alerts**. The initial volume is 70%. With **Enable sound** off, select each pattern and press **Test sound**. This exercises the same Web Audio patterns as foreground delivery. It does not send a notification, write a preference, create an incident or require notification permission.
3. Check the six patterns below. Move the volume to zero and confirm silence. Restore the volume and turn on **Enable sound** to unlock future foreground alerts. Reload and confirm the preferences persist without automatic playback. A suspended or newly opened window may require another press of **Test sound**.
4. Under **Notifications**, check for **Service worker · Ready**. Press **Test local notification** and allow notifications. Check the selected service icon and small Pulse badge where supported. Check the system banner or notification centre for **IT-Notifier · Local test**. Click it to open the settings. The service worker registration creates this notification on the device without subscribing or sending a Web Push.
5. If blocked, check the site's permission in [Edge](https://support.microsoft.com/en-gb/edge/manage-website-notifications-in-microsoft-edge) or [Chrome](https://support.google.com/chrome/answer/3220216?hl=en-uk). In [Windows notification settings](https://support.microsoft.com/en-gb/windows/experience/notifications-and-do-not-disturb-in-windows), check **Settings → System → Notifications**, the sender's banner and sound settings, and **Do not disturb**. Check the browser tab mute state and Windows volume mixer separately for foreground audio.

| Sound | Pattern in Hz | Duration per tone | Relative gain |
|---|---|---:|---:|
| Warning | 660, 660 | 150 ms | 75% |
| Critical | 880, 880, 880 | 180 ms | 100% |
| Escalation | 523, 659, 880 | 170 ms | 90% |
| Resolved | 659, 523 | 200 ms | 50% |
| Source unavailable | 294, 247 | 210 ms | 80% |
| Source recovered | 784 | 140 ms | 60% |

### iPhone installation

1. Use iOS 16.4 or later. On the trusted network, open the approved private HTTPS installation at `/IT-Notifier/` in Safari.
2. Select **Share → Add to Home Screen**. Enable **Open as Web App** where shown and select **Add**. Launch from the installed icon. A Safari tab alone cannot validate this flow. See [Apple's installation guidance](https://support.apple.com/en-gb/guide/iphone/iphea86e5236/ios).
3. Use **Test sound** in the visible app to unlock audio. Select **Enable Web Push** from the installed app and grant permission directly in response to the tap. Check the app's notification settings and Focus mode. [Apple's Web Push guidance](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) requires immediate visible presentation of incoming pushes.

### Real Web Push acceptance after separate authorisation

For a single Windows test, use one normal browser profile and select one scenario. Keep the window visible with sound unlocked for foreground playback, or minimise it straight after submission for background delivery. Use **Send test notification** once. Wait for the receipt and confirm actual display separately. Skip repeat submissions and additional device checks until separately authorised. The general acceptance procedure below covers multiple sends.

1. Complete the private setup above. Verify that **Private service** is connected. Use a separate registration for Edge, Chrome and the iPhone Home Screen app.
2. Select **Enable Web Push** and allow permission. Verify **Registered** and **Active**, then check **View registered devices**. Reopening the app must not duplicate the registration. If the subscription has gone stale, **Renew subscription** replaces it for this browser while retaining its installation ID. Renewal interrupts delivery until registration succeeds. If the server still lists the old registration as active, **Registration pending** blocks remote tests across reloads. Select **Retry registration** to confirm the replacement without unsubscribing again. Keep a working subscription when a test is merely delayed.
3. Select **Send test notification** once. The API allows three new tests per minute per scope. A queued receipt means the backend recorded the request. Provider acceptance does not establish that the device displayed it. Keep the window open to compare the local request and receipt times. Verify the system notification and open it to see the matching details. Check the custom test sound while the app is visible and unlocked.
4. Repeat with the PWA in the background, then closed. Submit a test and immediately minimise or close the window or lock the phone before dispatch. If it arrives too soon, repeat after the rate limit resets. Inspect the lock screen, notification centre and click behaviour. The operating system controls background delivery and sounds. It may also play its own notification sound in the foreground. There is no custom background audio on iPhone.
5. Select **Disable Web Push**. Confirm that the device is disabled and the remote test button is unavailable. Re-enable, then select **Remove this device**. Confirm removal from the private summary and local unsubscription. Check for duplicate registrations and distinguish in-flight deliveries from newly scheduled ones.
6. Record actual versions, foreground and background observations, and failures without endpoint material or secrets. Real incident acceptance also depends on N03 and committed N01 events. No collector status is converted directly to an incident severity.

### Validation boundary

**[VALIDATED]** Local automated checks exercise synthetic browser events and audio scheduling. Fastify and the dispatcher use their real adapters in an in-memory flow with simulated storage calls and transport. The production build includes the scoped Workbox handler.

**[VALIDATED]** On 27 December 2026 the isolated PostgreSQL 18.7 suite exercised the registry, encrypted synthetic subscriptions, concurrent duplicate tests, disabled and removed devices, retry, expiry, stale claims and recovery after a lost lease. Six N01 event types reached the queue from synthetic monitoring inputs. The first poll now includes newly inserted deliveries. Tests checked restricted function access and table denial for the synthetic roles. They supplied delivery outcomes locally without starting a sender or contacting a Push provider.

For an authorised repeat, follow the [N02 isolation checks](N02-TRANSACTIONAL-PERSISTENCE.md#required-gates-before-isolated-execution). Recheck the system identifier and current postmaster PID after restart. Provide the two additional protected URLs `N02_TEST_PUSH_API_URL` and `N02_TEST_PUSH_WORKER_URL` for the same fixture. Set `RUN_N02_PUSH_INTEGRATION=yes` alongside the N02 opt-in and run `node --test test/integration/incident-persistence.integration.test.mjs` from the built backend. No dispatcher flag or VAPID private key is needed. Keep the device trial scope separate from the random test scopes.

**[VALIDATED]** Windows loopback served the matching preview assets. An automated, muted Edge run in a temporary InPrivate profile opened Preferences, found the scoped service worker active and measured non-zero Web Audio output for all six selected patterns at 70%. The layout was checked at 1280 and 390 pixels. The private service was offline. The test did not grant notification permission or contact a push provider. Use a normal browser profile for real device checks.

**[VALIDATED]** In the Windows development preview, two separate manual tests each received HTTP 201 on one attempt. The second test initially showed only provider acceptance. A later check found the matching receipt in the Chrome window. Exact arrival time was unavailable. Windows displayed the separate local notification and the user confirmed the manual sound preview.

**[PENDING]** The user did not see or hear the second remote notification at the time of sending. A delayed receipt does not establish banner visibility or audible playback. Repeat the combined device test with the updated worker only when authorised. Operational deployment remains outside this exercise.

### Protocol and failure handling

The private API checks the peer address, exact Host and configured Origin. Registration, preference changes, removal and test requests also require `Sec-Fetch-Site: same-site` from the two-port loopback preview or `same-origin` from the private HTTPS installation. Preserve this browser header at the private proxy. The installation UUID selects a record within the isolated environment. It conveys no authority.

Manual tests allow a single network attempt. A timeout leaves an uncertain outcome and a reclaimed test cannot send again. Reconcile the attempt before considering another manual request. The retry schedule below applies only to incident and source events.

The Service Worker starts system display and foreground signalling independently. A rejected display is reported to the selected window separately. Only the matching Push message triggers the custom tone. A matching notification tag and opaque ID found via the browser notification API can confirm local presence after a visibility change without replaying audio. The page records request and window receipt times in memory. The provider response alone never generates a sound or a receipt.

The isolated prefix is `/api/v1/notifications/`. JSON POST requests use `config`, `device`, `device-summary`, `register`, `preferences`, `remove`, `test` and `details`. The last requires both the installation ID and matching delivery ID. Version 1 contains only the opaque UUID, format version, event type and applicable severity. Workbox imports the push handler into the existing service worker. Malformed input produces a generic fallback without a delivery link. The dispatcher remains isolated and remote operational delivery is pending.

Migration 010 stores encrypted subscriptions, per-device deliveries and separate attempts. Enrolment records the current committed cursor under the scope lock. Re-enabling starts at the current cursor. New eligible events are projected from the existing Outbox without rewriting it. A unique scope, event and device prevents duplicate logical deliveries. Delivery attempts carry independent claim UUIDs and a 90-second lease. The dispatcher polls every five seconds, claims up to 20 deliveries with SKIP LOCKED and uses four concurrent senders. Each operation uses its own bounded transaction. A fresh check of the subscription generation precedes the HTTPS request outside the transaction.

Transport timeout is ten seconds. Eligible events expire after 15 minutes. Retry up to five attempts with positive jitter on 15, 60, 240 and 480 seconds, respecting Retry-After within the remaining lifetime. A 404 or 410 invalidates only the matching subscription generation. A 401 or 403 pauses the dispatcher until configuration is corrected and it is restarted. Inspect sanitised attempt results before any restart. A timeout or crash can leave an uncertain attempt. Reclaim after lease expiry can duplicate a previously accepted external message. A stable topic and notification tag reduce duplicates. The operating system retains control over display and sound.

To stop the feature, stop the dedicated delivery process and disable its flag. Clear the API flag, preview flag and private origin together on the next API start. Preserve the Outbox and attempt history for reconciliation. No migration rollback, table removal or automatic retention job is included.

## 8. Resource incidents in the isolated preview

**[VALIDATED]** The Windows Chrome preview displayed committed readings, the active list and the incident timeline. A sustained Windows memory warning and its resolution produced two separate Outbox rows in the isolated database. Replaying these records in a muted browser test verified the two local notification titles, duplicate suppression and Web Audio scheduling. Physical sound, iPhone delivery and remote Web Push for this scope remain **[PENDING]**.

### Using the preview

1. Open [Active alerts](http://127.0.0.1:4173/IT-Notifier/#alerts) on the Windows host. Check **Incident API Online** and the check time. Search for a host, Memory, Disk, CPU or Mbps under **Latest checks**.
2. Open [Incident history](http://127.0.0.1:4173/IT-Notifier/#history). Expand a cycle under **Collection log** to see its recorded values. The view shows up to 100 transitions and 20 committed collection cycles. These are display limits. The fixture has no automatic retention policy. A baseline records an existing problem silently. Outbox means an event was committed. It does not confirm delivery.
3. Open [Preferences → Notifications](http://127.0.0.1:4173/IT-Notifier/#notifications). Enable **Incident notifications while open**, allow browser notifications, enable **Enable sound** and select **Test sound** to unlock audio. Leave the window visible. Adjust the Windows notification settings, Focus and volume if necessary. An initial load never replays old events. Subsequent visible polls request notifications for new Outbox events under 75 seconds old. Sound is opt-in, with one pattern per batch. A browser reload may require another audio gesture.
4. The separate device test controls still use the original Push test scope. No subscription is transferred between scopes. No private API is reachable through the public Worker. The separate [browser journal](#foreground-status-changes) uses the public projection. Its status notices never create incident or Outbox rows.

### Checks and evidence

| Check | Trigger | Scope |
|---|---|---|
| Memory used | Above 85% for 5 minutes | Linux and Windows |
| CPU utilisation | Above 85% for 5 minutes | Five-minute idle counter rate |
| Disk used | Above 80% for 5 minutes | Linux root, Hyper-V /data, Windows C: |
| Network traffic | Above 100 Mbps averaged over 5 minutes | Highest per-interface rate per host, inbound and outbound separately |
| Exporter availability | Three failed evaluations spanning one minute | Pinned exporter job, host and instance only |
| PostgreSQL connectivity | Three failed checks over one minute | Fresh `pg_up` from the same successful exporter scrape |
| API health | HTTP 503 or a Grafana HTTP 200 response reporting database failing | Prometheus readiness and Grafana health on loopback |

An explicit negative health result counts as a successful poll of the source and a critical failure of the checked API. An invalid response leaves the check inconclusive. A successful Prometheus probe alone cannot signal recovery if every range query fails. A valid empty matrix confirms a response and leaves the affected check unknown.

The private cards keep the last confirmed service status during a source outage. With migration 011, the last successful poll time is available within the 20-cycle log. [CREATED] Migration 012 extends this lookup across the committed history. Public snapshots can expire individual readings between Worker cycles without adding a duplicate change or a recovery to the local timeline.

The Worker uses read-only [Prometheus range queries](https://prometheus.io/docs/prometheus/latest/querying/api/#range-queries) and [counter rates](https://prometheus.io/docs/prometheus/latest/querying/functions/#rate) on loopback. The rate is converted from bytes per second to decimal megabits per second. Network traffic measures throughput, not a count of TCP connections. Set a positive integer in RESOURCE_TRAFFIC_MBPS before starting the Worker to change the limit. CPU, disk, memory and exporter rules follow the existing lab defaults. The Worker does not change Grafana or Prometheus configuration.

Resource checks are additional identities on the existing three sources. The original N02 inventory and public V2 schema remain unchanged. Records include the evaluation time and current reading when available. Absence, ambiguous series, missing results and invalid values cannot clear an existing incident. A failed scrape concerns the exporter endpoint. It cannot establish host failure or database failure. The private collector checks PostgreSQL through Prometheus. MySQL, MongoDB and Microsoft SQL Server remain indirect. The log includes inconclusive checks and source failures. It excludes raw Grafana and Loki logs. The history contains N01 changes and the collection log contains cycle outcomes and measurements.

### Isolated development composition

**[CAUTION]** Use only an approved N02 disposable cluster, a synthetic epoch and the pinned resource inventory in the dedicated resource-alerts-v1 scope. The original device scope cannot change inventory. See [the migration notes](../backend/migrations/README.md). The synthetic inventory administrator materialises the new inventory through the existing incident store. The synthetic authorisation administrator approves the dedicated writer. The reader needs only execution of resource_feed for this feature. The writer also needs execution of resource_observe. Keep owner, epoch and inventory credentials out of both running processes.

Build the backend with npm run build in backend. The entry points are node apps/worker/dist/resources.js and node apps/api/dist/resources.js from that directory. Each requires RESOURCE_ALERTS=yes and RUNTIME_PROFILE=isolated-test. Both verify N02_TEST_DATABASE, N02_TEST_UID, N02_TEST_DATA_DIRECTORY, N02_TEST_POSTMASTER_PID, N02_TEST_POSTGRES_EXE and N02_TEST_SYSTEM_ID. Do not set PG environment overrides.

- The Worker needs N02_TEST_WRITER_URL, MONITOR_WINDOWS_GATEWAY as a private selector label, RESOURCE_REVISION, RESOURCE_MANIFEST, RESOURCE_APPROVAL_ID, RESOURCE_GENERATION, RESOURCE_FROM and RESOURCE_UNTIL. Times are UTC milliseconds. Run one instance. Each successful cycle schedules another after 30 seconds. Source requests run outside transactions. A pending operation requires independent reconciliation before resuming writes.
- The private Fastify process uses N02_TEST_PUSH_API_URL for the synthetic reader. GET /api/v1/incidents binds to 127.0.0.1 port 41839 and accepts only the exact preview origin at port 4173. Loopback isolation is essential. It does not forward requests to Cloudflare. Do not publish or proxy this listener.
- Build and preview the PWA on 127.0.0.1 port 4173. The browser polls every 15 seconds while visible and marks old data as last known after 75 seconds. The incident feed also supplies the private environment cards.
- To stop, send SIGTERM to the dedicated resources processes. Existing records remain in the isolated database. A restart requires a valid authority and the current verified test process identity. Never extend a revoked generation. The preview is temporary. Production operation and access from other devices require a separately approved deployment and private network path.
