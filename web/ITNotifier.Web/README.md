# IT-Notifier Web

React + TypeScript Progressive Web App built with Vite and vite-plugin-pwa.

## Product role

This is the only planned user interface for IT-Notifier. The PWA is hosted on GitHub Pages and consumes a separately hosted API running on the local Linux server.

The PWA does not:
- poll Prometheus or Grafana directly;
- connect to PostgreSQL;
- own continuous monitoring or alert processing;
- contain server credentials or private keys.

The PWA checks API liveness independently of monitoring. The public snapshot and notification settings require no login. WebSocket updates and real device delivery checks remain pending.

## Device setup

**[VALIDATED]** The local build shows a [setup reminder](../../docs/NOTIFICATIONS.md#device-setup-on-opening) on each opening until installation and foreground notifications are enabled. Closing the reminder postpones it for the current visit. Browser support determines whether the install button or instructions appear. On iPhone and iPad, open the Home Screen app to enable alerts.

## Dashboard

**[VALIDATED]** Choose **Preferences → Dashboard layout** in the local preview. Changes take effect immediately. The browser stores the choice in `it-notifier-layout` independently of the colour theme, notification settings and status history. If storage is unavailable, the choice lasts for the current visit.

- **Modern** is the default for a new browser or an unknown saved layout. It shows navigation across the top on wide screens. Select an environment heading to reveal host details. Each ring uses the total number of services in the snapshot.
- **Classic** shares the navigation, environment grid and activity panels with Modern. Numeric totals replace the rings. Host details start expanded and can be collapsed independently.
- **Focus** puts active alerts and recent activity above the environments. Unavailable sources appear first, followed by critical or down entries, then warnings or degraded entries. Within each group the oldest alerts appear first.

In Focus, expand an alert or check to inspect its evidence and up to three changes for that check on the same host. **First seen** measures the interval from the recorded observation to the latest collection. A fault may have started earlier. If updates stop or evidence expires, the alert shows the last known state. **Unconfirmed** includes unknown, stale and indirect checks. A failed exporter alone cannot confirm a database outage.

Use **All services**, **Down or degraded** and **Unknown** to filter the Focus environment cards. The totals at the top, alert lists and per-host availability counts still cover their full inventories. The filter resets when you leave the overview.

All three layouts use the same monitoring data, palette and Pulse icon. The toolbar sits in a card aligned with the indicators. The menu, appearance and refresh buttons have individual outlines and 44 px touch targets. Below 360 px the API status sits under the product name. The PWA requests the page background colour for the window in Light, Dark and Follow Windows modes. The manifest uses the light background at launch.

Direct coverage describes the monitoring method and can overlap any status. A missing snapshot displays a dash. Select **View alerts** or **View history** for details, dates and search.

**[VALIDATED]** The dashboard displays up to four complete rows per list. Scroll within the panel for older records. Use **Latest checks** for current observations and **Incidents**, **Notifications** or **Logs** for recent activity. Expand a log entry for its individual checks. The public notification list links accepted foreground display requests to the current page history. Reloading or closing the page clears the history, collection log and notification list. Theme, layout, sound and notification preferences are independent. The private list uses Outbox events. Neither proves that a person saw the banner.

The build bundles Inter locally with its [licence](public/Inter-LICENSE.txt). The visual audit in `scripts/mobile-visual-audit.mjs` accepts `PWA_URL` and `AUDIT_OUTPUT_DIR` for local Chromium and WebKit checks.

## Requirements

- Node.js supported LTS release.
- npm.

The GitHub Pages workflow currently uses Node.js 22. The backend pins its own versions in `backend/package.json`.

## Live status preview

**[VALIDATED]** On the lab host, build the PWA from this directory with `npm run build`. Start the preview with `npm run preview:status`. It binds only to 127.0.0.1 on port 4175 and uses the existing local Fastify listener on port 41828. Stop it with Ctrl+C. The private resource preview remains on port 4173.

1. Open [Active alerts](http://127.0.0.1:4175/IT-Notifier/#alerts). Check the evaluation time and the individual service and source rows.
2. Open [Incident history](http://127.0.0.1:4175/IT-Notifier/#history). Filter by service or host and expand a collection cycle. This experimental preview alone persists the V2 journal across reloads on this origin. It records observations while the dashboard is visible. Blocked storage limits it to the current page.
3. In [Preferences](http://127.0.0.1:4175/IT-Notifier/#notifications), enable **Status notifications while open** and grant browser permission. For audible alerts, enable **Enable sound** and press **Test sound** after reloading. Permission, storage and audio activation are specific to this browser and origin.

Only the fixed liveness and V2 reads are available through this preview. It uses the same public projection as the edge. Keep this development server local. No public origin, firewall or tunnel change is needed.

### Grafana Loki readiness

Every layout shows **Grafana Loki** as the sixth WSL 2 service and includes it in the 14-service total. The public PWA reads an optional observation from the existing snapshot. Until the [bridge and edge](../../docs/CLOUDFLARE-TUNNEL.md#optional-loki-readiness) supply a valid observation, Loki shows UNKNOWN and adds no direct coverage.

After building, run `npm run preview:loki` on the lab host and open the [loopback dashboard](http://127.0.0.1:4176/IT-Notifier/) for a local check. The preview on port 4175 does not probe Loki.

While the page is visible, the local Node.js preview checks [Loki readiness](https://grafana.com/docs/loki/latest/reference/loki-http-api/#readiness-probe) once per fresh snapshot cycle. The browser never contacts Loki directly. The initial reading is silent. Confirmed changes appear in alerts and history and use the existing foreground notification and sound preferences for this origin. History lasts until reload. Close the preview with Ctrl+C.

**[CAUTION]** This check depends on fresh V2 cycles and the visible page. It does not run in the persistent Worker. A successful readiness check does not verify log ingestion or retention. The lab returned live readiness results. Outage and recovery notifications were tested with synthetic responses only.

## Local development

From the repository root:

```powershell
Set-Location .\web\ITNotifier.Web
npm ci
npm run dev
```

## Validation and production build

```powershell
npm test
npm run build
npm run preview
```

## GitHub Pages

The Pages workflow builds this project and deploys the `dist/` directory. The current published address is

`https://it-notifier.degsterin.com/`

The workflow validates pull requests and deploys after changes reach `main`. **[VALIDATED]** The same build supports the [custom domain](../../docs/CUSTOM-DOMAINS.md) at `https://it-notifier.degsterin.com/`. Keep asset URLs, the manifest and the Service Worker scope relative. Preview defaults to `/IT-Notifier/`. Use `npm run preview -- --base /` to check the root.

## Local MVP-02

Open [Preferences → Notifications](https://it-notifier.degsterin.com/#notifications) in a normal browser window. On iPhone, add the PWA to the Home Screen from Safari and open it from its icon. In the consolidated build, select **Test service** to check a service icon alongside the small Pulse badge. A real alert uses the affected service and state. The name may appear on the lock screen. Under **Sound alerts**, select a pattern and press **Simulate alert**. Allow notifications and keep the window visible. The browser requests a system notification labelled as a test and plays the selected tones at the chosen volume. **Test sound** and **Test local notification** check each part separately.

This simulation runs on the device. It creates no incident, sends no remote Push and leaves automatic sound preferences unchanged. The public site has no device management endpoint. Web Push enrolment and remote tests require the separate private service. Offline support covers static assets only.

The [monitoring contract](docs/MONITORING_CONTRACT.md) covers 13 persistent rows and a separate Loki observation in four environments. The test fixture is the [documented example](docs/monitoring-snapshot.example.json). Keep the repository structure intact because the client imports the shared validator from `ops/cloudflare/worker`. Run `npm test` for component and service tests. The development and production builds check the generated [Pulse icons](docs/IDENTITY.md). Run `npm run icons:generate` after editing the master SVG.

## Backend configuration

Set the repository Actions variable `VITE_API_BASE_URL` to `https://it-notifier-api.degsterin.com`. The liveness check also accepts the previous workers.dev origin. Rebuild Pages after a change. See the [runbook](../../docs/CUSTOM-DOMAINS.md).

The PWA requests `GET /health/live` on opening, on returning to the page and every 15 seconds while visible. The refresh button repeats the check. Only HTTP 200 with a JSON status of `live` indicates availability. A five-second timeout, a redirect or an invalid response makes the API unavailable. A missing or invalid origin leaves the indicator unconfigured.

The snapshot client defaults to the Worker when the variable is empty. An explicit HTTPS base overrides the snapshot origin. Invalid URLs, embedded credentials and plain HTTP disable the snapshot request. Only use reviewed public origins. The production Worker restricts browser access to Pages, so local previews can show an unavailable snapshot. Use the test fixture for isolated validation.

The public route must contain no private data. CORS limits browser access and does not authenticate callers. Keep readiness, monitoring services and databases private. This check leaves target states unknown.

Vite embeds this value into the public frontend bundle. It must contain only the API base URL. Never place credentials, API tokens, private keys or other secrets in `VITE_*` variables.

The Cloudflare Worker alone emits public CORS for the exact Pages origin `https://degsterin.github.io` and `https://it-notifier.degsterin.com` for the two public reads.

The PWA must present a clear disconnected or stale state when the API cannot be reached. Offline caching covers static application assets; it does not make live monitoring data available offline.

See:
- [Project README](../../README.md)
- [Architecture](../../docs/ARCHITECTURE.md)
- [Backend design](../../docs/BACKEND.md)
- [Cloudflare Tunnel setup](../../docs/CLOUDFLARE-TUNNEL.md)
- [Monitoring snapshot contract](docs/MONITORING_CONTRACT.md)

### Private resource alerts

**[CREATED]** The [private build](../../docs/NOTIFICATION-ACCEPTANCE.md) selects the protected API only when `VITE_PRIVATE_NOTIFICATIONS_ORIGIN` matches the exact HTTPS origin on a single host under `home.arpa`. This public build setting confers no access. The private server authority remains pending. Keep it unset for Pages and the separate development preview. Private incident links require authorisation on each read. The local browser tests used simulated replies.

On the Windows host, the [isolated preview](http://127.0.0.1:4173/IT-Notifier/#alerts) reads committed incident state, measurements and history from the private loopback API. Use **View history** and expand a collection cycle for its recorded readings. See [the notification runbook](../../docs/NOTIFICATIONS.md#8-resource-incidents-in-the-isolated-preview). GitHub Pages has no access to this API.
