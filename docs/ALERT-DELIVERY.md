# Alert delivery across desktop and mobile

The P0 outcome is a timely, identifiable notification on each authorised installation, followed by the matching recovery. Count a delivery only at the stage for which evidence exists. A healthy dashboard alone cannot establish notification delivery.

## Evidence from 1 January 2027

| Environment | Checks observed live | Result |
| --- | --- | --- |
| Ubuntu WSL 2 | Node Exporter, PostgreSQL Exporter, PostgreSQL, Prometheus, Grafana and Loki | Six UP |
| Ubuntu Hyper-V | Node Exporter, MySQL Exporter and MySQL | Three UP |
| Windows | Windows Exporter and Microsoft SQL Server | Two UP |
| Docker Desktop | Docker Engine, MongoDB Exporter and MongoDB | Three UP |
| WSL 2, Hyper-V and Windows | CPU, RAM, inbound and outbound traffic on each, root volumes, Hyper-V data volume and Windows system volume | 16 rolling series with 11 readings each |
| Windows GPU | Local performance counters present, including engine samples. NVIDIA and Intel devices detected | No Prometheus GPU series. Mapping and thresholds pending |
| Docker resources | Two live containers reported CPU, memory and network counters via Docker | No container series in Prometheus. Per-container rules await a verified source |
| Environment availability | Independent host probe rules for four environments | Synthetic coverage. No host conclusion from an exporter failure |

Four live cycles from 18:50:08 to 18:51:24 UTC established all 30 service and resource conditions in disposable PostgreSQL. An earlier five-minute Windows memory window ranged from 88.2% to 97.3%. The initial observation was silent. A six-hour replay over 711 windows produced Windows memory warnings at 13:01 and 18:01 UTC and a recovery at 17:53 UTC. Two fixture recipients accounted for six intercepted sends. The replay preserved the observed values and timestamps. No production thresholds were changed.

The controlled test persisted 14 service failures and queued 42 deliveries for three fixture devices. It verified throttling, restart, preferences, revocation, access isolation, delayed retries and private incident lookup. Chromium 159 exercised 90 injected push events on the installed worker with intercepted display requests. The local headless browser denied physical notifications. No physical receipt, sound, lock-screen display or external provider delivery has been certified.

## Follow-up on 2 January 2027

**[VALIDATED]** A local Windows diagnostic collected 13 observations of two distinct adapters at 30-second intervals. Replay in disposable PostgreSQL yielded three complete five-minute windows across engine usage and dedicated memory on each adapter. The integrated adapter was active and the dedicated adapter idle. No threshold crossing occurred. High usage, escalation, missing samples and recovery were exercised with fixtures. No Windows Exporter or Prometheus setting changed.

**[CAUTION]** After a restart the live acceptance check confirmed 26 of 30 conditions, then 29 of 30 once CPU windows filled. Three services reported DOWN. MongoDB remained UNKNOWN without exporter evidence. The strict check correctly exited 1. The 30 conditions cover 14 service checks and 16 host series. GPU observations are evaluated separately.

**[VALIDATED]** The additional isolated PostgreSQL test exercised 25 resources and four environment probes. It intercepted 154 messages for three fixture devices with different preferences. A local Chromium 159 run injected those messages and 42 service messages into the installed worker with no PWA window open. It requested 196 displays and suppressed two repeats. Browser processes remained running. No provider, physical display, background sound or device registration was involved.

### Service recovery and historical replay

**[VALIDATED]** Later on 2 January the private bridge and public API reported all 14 services UP. A local replay of four live rounds against disposable PostgreSQL confirmed all 30 conditions, including 16 resource series. Windows RAM remained above the warning threshold. The initial service state and any initial usage warning are silent.

The evaluator uses each service's actual observation time for confirmation. A fresh snapshot may contain a repeated scrape. Counting that scrape again could open or close an incident prematurely. A database observation must belong to a successful exporter scrape. The SQL Server connectivity check also needs the original completion time and a successful textfile collector.

**[VALIDATED]** A 24-hour replay covered seven targets and four database connectivity checks using raw Prometheus timestamps. The replay found nine critical events and eleven recoveries. Two initial outages were already active when the history began. The queue produced 49 messages for fixture devices with different event preferences. An isolated Chromium 159 run injected the same 49 messages twice with no PWA windows and verified 49 display requests including title, body, product image and Pulse badge. The historical query excludes the three HTTP health endpoints for Prometheus, Grafana and Loki. Their current state was checked live. Historical events do not prove delivery at the time of the original failure.

### Private incident links

**[APPLIED]** The private adapter adds at most 100 delivery references to the authorised history through its latest confirmed cycle. It preserves the snapshot, active incidents and collection log from the original feed. A matching local entry receives an opaque notice ID. Both the local notice route and the remote delivery route resolve the same event through a checked grant. Existing authorised lookups remain available for other records. A cancelled delivery cannot be opened through either route. A missing transaction grant fails closed.

The [candidate installation](../backend/alerts/installation.sql) stores the event timestamp on each delivery and indexes the device history. This is a fresh installation definition. Existing operational databases were untouched. Review schema compatibility before activation. The application still needs a private installation authority, a current authorised feed, a session and a transaction callback that revalidates the grant for each read or receipt. Preserve the registered owner's existing device preferences. Roll back the private adapter and its associated reader and writer together if needed, retaining the historical records.

**[VALIDATED]** Local Fastify injection against disposable PostgreSQL compared 89 pairs of local and remote lookups across service failures, resource changes, environment probes, escalation and recovery. Tests checked separate devices, grant generation, category selection, denied access, receipts and session expiry. A temporary private build opened the Grafana Loki notification at 1440 × 900 and Microsoft SQL Server at 390 × 844 in Chromium 159. Dropping the fixture cookie and refreshing the feed cleared the visible details. The click handler ran with a simulated OS event. Playwright served the assets in memory and supplied same-origin fetch metadata for intercepted API requests after checking the frame and origin. No real session, network listener or provider was used.

## Optional Windows GPU reader

The [Windows reader](../ops/windows/read-gpu.ps1) pairs the [DXGI adapter description](https://learn.microsoft.com/en-us/windows/win32/api/dxgi/ns-dxgi-dxgi_adapter_desc1) with current Windows performance counters using the adapter LUID. It measures about 1.1 seconds of activity per poll. It adds distinct process contributions within each physical engine and selects the [busiest engine](https://devblogs.microsoft.com/directx/gpus-in-the-task-manager/). These short samples can miss bursts between polls. The script rejects incomplete engine pairs, reset counters and impossible totals. Shared memory is diagnostic only. A dedicated allocation on an integrated adapter may be very small.

- Keep the reader disabled by default. For a separately approved private installation, check the adapter roles against the Windows inventory, then supply uppercase vendor and device pairs in the form `AAAA:0001`. Only distinct models are supported. A missing or ambiguous model leaves its readings unknown. Verify the mapping after driver or hardware changes.
- Use a trusted PowerShell executable and an administrator-controlled script on a local drive. Construct `config.localGraphics = windowsGraphics({dedicated, integrated}, script)` once using [graphics.mjs](../backend/alerts/graphics.mjs). Use only one GPU source per installation. Preserve the host execution policy. The worker never accepts script paths over HTTP. Verify process overhead before activation.
- A restart or a gap requires a new window of 11 consecutive samples for each affected measurement. An unavailable native reader has a separate source from Prometheus. Source recovery cannot close an incident without sufficient measurements. Only the role, measurement and status enter incident evaluation. No hardware identifiers are added to public responses, the database or notification content.
- To repeat the diagnostic, record one compact JSON line from the script every 30 seconds for at least 11 samples. From `backend`, supply the verified models through `GPU_DEDICATED` and `GPU_INTEGRATED` and run `node alerts/acceptance.mjs --graphics < samples.jsonl`. Keep the local recording outside Git. This mode replays the recorded timestamps in a temporary database without dispatch. It requires a complete final window.
- To roll back, stop the private worker, remove the optional reader configuration and restore the previous settings. Retain history and reconcile open incidents before changing GPU sources. The public PWA does not require a change.

## Implementation and activation

The public PWA uses the read-only snapshot while visible. It requests distinct banners for simultaneous changes, plays the highest priority sound once and supports a timed Hyper-V maintenance preference. The installed worker coalesces repeated delivery requests in a bounded in-memory map and uses a stable notification tag. The OS controls actual presentation. A worker restart can clear the in-memory map.

The [private composition](../backend/alerts/runtime.mjs) is separate from the public dashboard and all isolated development entry points. It reuses the N01 evaluator, existing Prometheus expressions, protected dispatcher, VAPID transport and private Fastify surface. It does not start at import. The [candidate schema](../backend/alerts/installation.sql) requires a separately reviewed installation. No change to the frozen inventories, installed migrations, public V2 response or anonymous registration routes is needed.

- Supply a dedicated PostgreSQL pool, the approved device authority, protected VAPID settings and an error reporter to `startAlerts`. Run the returned shutdown function before closing the pool. Every 30 seconds the collector checks the fixed local bridge and Prometheus. An independent dispatch loop runs every five seconds. Keep any previous sender for the same recipients disabled before cutover.
- Set `config.gateway` to the approved Windows gateway label. Optional `config.adapters` maps `dedicated` and `integrated` to distinct verified Windows Exporter device IDs. Verify the [GPU collector](https://github.com/prometheus-community/windows_exporter/blob/v0.32.2/docs/collector.gpu.md) before enabling GPU policy. Validate engine aggregation, dedicated capacity and identity across restarts. Missing capacity is unknown. Shared memory stays separate.
- Optional `config.containers` lists selected names under the [cAdvisor](https://github.com/google/cadvisor/blob/master/docs/storage/prometheus.md) job `cadvisor`. Require a verified CPU quota and period, memory limit and filesystem capacity. Missing, ambiguous or invalid readings cannot clear an incident. Do not give the worker access to the Docker socket.
- Optional `config.probes` lists approved environment IDs with independent `probe_success` series from job `it-notifier-hosts`, labelled by `environment`. Set `policy.maintenanceUntil` per environment in Unix milliseconds for planned downtime. A separate installation with `independent: true`, its own database and delivery path checks the public snapshot for unavailability or staleness. It cannot detect its own failure.
- Defaults retain CPU and memory above 85%, disk above 80% for five minutes and directional five-minute traffic above 100 Mbps. Percentage alerts recover after two minutes at least five points below the threshold. Availability needs three distinct samples spanning at least a minute. GPU and critical thresholds require explicit opt-in through `policy.enableGpu` and `policy.enableCritical`. Previously approved rules remain in place.
- The authority supplies `recipients(tx,scope)`, `lookup(tx,scope,claim)` returning a checked grant and unsealed subscription, and `expire(tx,scope,claim)` bound to the same generation. Provision the organisation-approved authority before use. Commit revocation with `cancelPending` in the same transaction. No fallback to fixture grants or development profiles is permitted.
- Wrap private access with `privateAlertAccess(access,authorise)`. Each authorisation callback must recheck the session, owner, scope, active device and generation inside its transaction. The private receipt POST records `received`, `requested` and `clicked` separately. Missing receipts are inconclusive, including after expiry of the interactive session. A notification click requires a valid session to read private incident details.
- Obtain approval before modifying collectors, installing components, migrating an operational database, granting roles, enrolling real devices or sending external notifications. Verify existing scrapes, CPU cost, delivery and rollback in isolation first. For rollback, stop dispatch, withdraw the new private composition, restore previous collector settings and retain history for reconciliation. Keep all credentials outside Git.

## Reproducible checks

From `backend`, run `npm run validate`, then `npm run test:delivery` as a non-root user with local PostgreSQL tools. The latter initialises a temporary Unix-socket-only cluster and removes it after the test. The following modes read the approved local monitoring endpoints and never contact a push provider.

- `npm run test:delivery -- --browser` also uses the existing web dependencies and local Playwright Chromium to build a disposable private PWA, exercise both incident links and check session loss. Run it from `backend` after building the backend.
- `node alerts/acceptance.mjs --live` reads four to eight rounds with `MONITOR_WINDOWS_GATEWAY` supplied as a label. The extra rounds allow for repeated timestamps and clock jitter. Missing coverage still fails acceptance.
- `node alerts/acceptance.mjs --services` uses the same gateway label to read up to 24 hours of service observations. It rejects ambiguous series, omits windows with no measurements and evaluates every 30 seconds. The isolated dispatcher checks grant ownership, message counts, severity and presentation codes. No operational database or provider is involved.
- `node alerts/acceptance.mjs --replay` evaluates six hours of existing Prometheus samples in disposable storage. Results depend on the observation window.
- In `web/ITNotifier.Web`, after the backend build, run `npm test`, `npm run build` and `node scripts/audit-alerts.mjs` with a local Playwright Chromium installation. The browser audit injects messages via DevTools and checks icon responses. It sends nothing externally.

## Physical acceptance still required

Record OS and browser versions, permissions, timestamp, category, severity, incident, per-device delivery, provider outcome, browser receipt, display request, physical display, sound, click and recovery. Test every applicable category with the PWA visible, minimised, closed, browser terminated, screen locked, battery saving and connectivity lost then restored. Include simultaneous devices, opt-out, revocation, stale evidence and duplicate retries. Report unsupported combinations separately.

| Platform | Required clients | Physical acceptance |
| --- | --- | --- |
| Windows | Edge, Chrome, Firefox | Pending |
| Linux | Chrome, Chromium, Firefox | Pending |
| macOS | Safari, Chrome, Firefox | Pending |
| Android | Chrome tab and installed PWA | Pending |
| iPhone | Home Screen PWA | Pending |
| iPad | Home Screen PWA | Pending |

Use the [device test record](NOTIFICATION-ACCEPTANCE.md) for individual runs. Hold final acceptance until each applicable combination has device evidence or a confirmed platform limitation.
