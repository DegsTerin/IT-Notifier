# IT-Notifier Web

React + TypeScript Progressive Web App built with Vite and vite-plugin-pwa.

## Product role

This is the only planned user interface for IT-Notifier. The PWA is hosted on GitHub Pages and consumes a separately hosted API running on the local Linux server.

The PWA does not:
- poll Prometheus or Grafana directly;
- connect to PostgreSQL;
- own continuous monitoring or alert processing;
- contain server credentials or private keys.

The PWA checks API liveness independently of monitoring. The current project includes the UI shell, monitored-environment catalogue and monitoring snapshot contract. The local MVP adds GitHub sign-in and one authenticated snapshot. GitHub Device Flow has been validated in the lab. WebSocket updates and push delivery remain pending.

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

Use **Sign in with GitHub** and enter the displayed code only on the official GitHub device page. Only the approved GitHub account can receive a session. The client polls while visible, refreshes immediately after sign-in and on return, and cancels obsolete reads. Signing out clears private state. Offline support covers static assets only. No OAuth secrets belong in this project.

The [monitoring contract](docs/MONITORING_CONTRACT.md) covers 13 rows in four environments. Build the backend workspace first to provide the test fixtures. Run `node --test scripts/monitoring-client.test.mjs` with Node 26 for simulated REST and session tests. The normal build still runs the icon preparation script.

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
