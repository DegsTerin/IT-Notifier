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

## Web Push

The Preferences page can enable or disable push notifications for the current browser/device. The API must be configured with VAPID keys and the subscription encryption key. The API returns only the VAPID public key. The browser registers its subscription after the user grants notification permission.

The generated Workbox service worker imports `public/push-handler.js` to display background notifications and open the application when the user selects one.

Push notifications require HTTPS, except for browser loopback development. On iOS/iPadOS, install the PWA on the Home Screen and grant notification permission. Delivery is controlled by browser and operating-system policies.


The Incident history page retrieves the complete PostgreSQL timeline in pages of 50 events. The API uses a stable timestamp/event-key ordering and bounded offsets.

The Preferences page also supports account-wide push filters for critical, warning and informational events, incident recoveries, and monitoring-source availability. Changes apply to every device registered to the signed-in account.
