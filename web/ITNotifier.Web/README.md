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

## Requirements

- Node.js supported LTS release.
- npm.

The GitHub Pages workflow currently uses Node.js 22. The backend pins its own versions in `backend/package.json`.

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

`https://degsterin.github.io/IT-Notifier/`

The workflow validates pull requests and deploys after changes reach `main`. **[CREATED]** The same build supports the [custom domain](../../docs/CUSTOM-DOMAINS.md) at `https://it-notifier.degsterin.com/`. Keep asset URLs, the manifest and the Service Worker scope relative. Preview defaults to `/IT-Notifier/`. Use `npm run preview -- --base /` to check the root.

## Local MVP-02

Open [Preferences → Notifications](https://degsterin.github.io/IT-Notifier/#notifications) in a normal browser window. On iPhone, add the PWA to the Home Screen from Safari and open it from its icon. Under **Sound alerts**, select a pattern and press **Simulate alert**. Allow notifications and keep the window visible. The browser requests a system notification labelled as a test and plays the selected tones at the chosen volume. **Test sound** and **Test local notification** check each part separately.

This simulation runs on the device. It creates no incident, sends no remote Push and leaves automatic sound preferences unchanged. The public site has no device management endpoint. Web Push enrolment and remote tests require the separate private service. Offline support covers static assets only.

The [monitoring contract](docs/MONITORING_CONTRACT.md) covers 13 rows in four environments. The test fixture is the [documented example](docs/monitoring-snapshot.example.json). Keep the repository structure intact because the client imports the shared validator from `ops/cloudflare/worker`. Run `npm test` for component and service tests. The development and production builds check the generated [Pulse icons](docs/IDENTITY.md). Run `npm run icons:generate` after editing the master SVG.

## Backend configuration

Set the repository Actions variable `VITE_API_BASE_URL` to `https://it-notifier-api.degsterin.workers.dev`. After the custom API passes its checks, switch to `https://it-notifier-api.degsterin.com` and rebuild Pages. The liveness check in `src/services/monitoring-client.ts` accepts either exact origin with an optional trailing slash. A connector restart keeps both settings unchanged. See the [runbook](../../docs/CLOUDFLARE-TUNNEL.md).

The PWA requests `GET /health/live` on opening, on returning to the page and every 15 seconds while visible. The refresh button repeats the check. Only HTTP 200 with a JSON status of `live` indicates availability. A five-second timeout, a redirect or an invalid response makes the API unavailable. A missing or invalid origin leaves the indicator unconfigured.

The snapshot client defaults to the Worker when the variable is empty. An explicit HTTPS base overrides the snapshot origin. Invalid URLs, embedded credentials and plain HTTP disable the snapshot request. Only use reviewed public origins. The production Worker restricts browser access to Pages, so local previews can show an unavailable snapshot. Use the test fixture for isolated validation.

The public route must contain no private data. CORS limits browser access and does not authenticate callers. Keep readiness, monitoring services and databases private. This check leaves target states unknown.

Vite embeds this value into the public frontend bundle. It must contain only the API base URL. Never place credentials, API tokens, private keys or other secrets in `VITE_*` variables.

The Cloudflare Worker alone emits public CORS for the exact Pages origin `https://degsterin.github.io` and, after activation, `https://it-notifier.degsterin.com` for the two public reads.

The PWA must present a clear disconnected or stale state when the API cannot be reached. Offline caching covers static application assets; it does not make live monitoring data available offline.

See:
- [Project README](../../README.md)
- [Architecture](../../docs/ARCHITECTURE.md)
- [Backend design](../../docs/BACKEND.md)
- [Cloudflare Tunnel setup](../../docs/CLOUDFLARE-TUNNEL.md)
- [Monitoring snapshot contract](docs/MONITORING_CONTRACT.md)

### Private resource alerts

On the Windows host, the [isolated preview](http://127.0.0.1:4173/IT-Notifier/#alerts) reads committed incident state, measurements and history from the private loopback API. Use **View history** and expand a collection cycle for its recorded readings. See [the notification runbook](../../docs/NOTIFICATIONS.md#8-resource-incidents-in-the-isolated-preview). GitHub Pages has no access to this API.
