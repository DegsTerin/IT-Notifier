# IT-Notifier Web

React + TypeScript PWA built with Vite and vite-plugin-pwa.

## Requirements
- Node.js 22
- npm

## Local development
From the repository root:

```powershell
cd .\web\ITNotifier.Web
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
The Pages workflow builds this project and deploys the `dist/` directory. The production base path is configured for the repository project site:

`https://degsterin.github.io/IT-Notifier/`

The first deployment requires GitHub Pages to use **GitHub Actions** as its build and deployment source. The workflow validates pull requests and deploys after changes reach `main`.

## Backend configuration

For local development, copy `.env.example` to `.env.local` and keep the API URL pointed at the local backend:

```powershell
Copy-Item .env.example .env.local
```

The PWA reads `VITE_API_BASE_URL` and requests `GET /api/v1/monitoring/snapshot`. It refreshes the dashboard every 15 seconds. If a request fails, it retains the last successful snapshot and marks the backend as offline.

Configure the API to allow the local Vite origin:

```text
Api__AllowedOrigins=http://localhost:5173;http://127.0.0.1:5173
```

The API remains bound to loopback by default. It has no authentication yet. Do not expose it through a public address or configure the GitHub Pages build with a remote API URL until a secure HTTPS access path and authentication are implemented.

For a future HTTPS deployment, set `VITE_API_BASE_URL` as a repository Actions variable. Vite embeds this value into the public frontend bundle, so it must never contain credentials, private keys, or other secrets. The current GitHub Pages build intentionally leaves this value unset.