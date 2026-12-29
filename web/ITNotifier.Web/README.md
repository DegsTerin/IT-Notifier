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

The GitHub Pages workflow currently uses Node.js 22. The backend runtime will be pinned separately to a supported Active LTS version.

## Local development

From the repository root:

```powershell
Set-Location .\web\ITNotifier.Web
npm install
npm run dev
```

## Validation and production build

```powershell
npm run typecheck
npm run build
npm run preview
```

## GitHub Pages

The Pages workflow builds this project and deploys the `dist/` directory. The production base path is:

`https://degsterin.github.io/IT-Notifier/`

The workflow validates pull requests and deploys after changes reach `main`.

## Local MVP-02

Open [Preferences → Notifications](https://degsterin.github.io/IT-Notifier/#notifications) in a normal browser window. On iPhone, add the PWA to the Home Screen from Safari and open it from its icon. Under **Sound alerts**, select a pattern and press **Simulate alert**. Allow notifications and keep the window visible. The browser requests a system notification labelled as a test and plays the selected tones at the chosen volume. **Test sound** and **Test local notification** check each part separately.

This simulation runs on the device. It creates no incident, sends no remote Push and leaves automatic sound preferences unchanged. The public site has no device management endpoint. Web Push enrolment and remote tests require the separate private service. Offline support covers static assets only.

The [monitoring contract](docs/MONITORING_CONTRACT.md) covers 13 rows in four environments. Build the backend workspace first to provide the test fixtures. Run `npm test` for component and service tests. The normal build still runs the icon preparation script.

## Backend configuration

Set the repository Actions variable `VITE_API_BASE_URL` to `https://it-notifier-api.degsterin.workers.dev`. The PWA accepts that exact origin with an optional trailing slash. A change of origin requires a matching change to `src/services/use-api-liveness.ts` and a new Pages build. Restarting the Cloudflare Tunnel connector requires neither. See the [runbook](../../docs/CLOUDFLARE-TUNNEL.md).

The PWA requests `GET /health/live` on opening, on returning to the page and every 15 seconds while visible. The refresh button repeats the check. Only HTTP 200 with a JSON status of `live` indicates availability. A five-second timeout, a redirect or an invalid response makes the API unavailable. A missing or invalid origin leaves the indicator unconfigured.

The public route must contain no private data. CORS limits browser access and does not authenticate callers. Keep readiness, monitoring services and databases private. This check leaves target states unknown.

Vite embeds this value into the public frontend bundle. It must contain only the API base URL. Never place credentials, API tokens, private keys or other secrets in `VITE_*` variables.

The Cloudflare Worker alone emits public CORS for the exact origin below.

`https://degsterin.github.io`

The PWA must present a clear disconnected or stale state when the API cannot be reached. Offline caching covers static application assets; it does not make live monitoring data available offline.

See:
- [Project README](../../README.md)
- [Architecture](../../docs/ARCHITECTURE.md)
- [Backend design](../../docs/BACKEND.md)
- [Cloudflare Tunnel setup](../../docs/CLOUDFLARE-TUNNEL.md)
- [Monitoring snapshot contract](docs/MONITORING_CONTRACT.md)

### Private resource alerts

On the Windows host, the [isolated preview](http://127.0.0.1:4173/IT-Notifier/#alerts) reads committed incident state, measurements and history from the private loopback API. Use **View history** and expand a collection cycle for its recorded readings. See [the notification runbook](../../docs/NOTIFICATIONS.md#8-resource-incidents-in-the-isolated-preview). GitHub Pages has no access to this API.
