# IT-Notifier Web

React + TypeScript Progressive Web App built with Vite and vite-plugin-pwa.

## Product role

This is the only planned user interface for IT-Notifier. The PWA is hosted on GitHub Pages and consumes a separately hosted API running on the local Linux server.

The PWA does not:
- poll Prometheus or Grafana directly;
- connect to PostgreSQL;
- own continuous monitoring or alert processing;
- contain server credentials or private keys.

The backend is not implemented yet. The current project includes the UI shell, monitored-environment catalogue and monitoring snapshot contract. Live API data, authentication, WebSocket updates and push delivery remain pending.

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

## Backend configuration

Set `VITE_API_BASE_URL` as a repository Actions variable when the Node.js API has a stable HTTPS hostname.

Example:

`https://api.example.com`

Vite embeds this value into the public frontend bundle. It must contain only the API base URL. Never place credentials, API tokens, private keys or other secrets in `VITE_*` variables.

The backend must allow the exact CORS origin:

`https://degsterin.github.io`

The PWA must present a clear disconnected or stale state when the API cannot be reached. Offline caching covers static application assets; it does not make live monitoring data available offline.

See:
- [Project README](../../README.md)
- [Architecture](../../docs/ARCHITECTURE.md)
- [Backend design](../../docs/BACKEND.md)
- [Cloudflare Tunnel setup](../../docs/CLOUDFLARE-TUNNEL.md)
- [Monitoring snapshot contract](docs/MONITORING_CONTRACT.md)
