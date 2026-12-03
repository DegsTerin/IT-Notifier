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
Set `VITE_API_BASE_URL` as a repository Actions variable before building when the API has a stable HTTPS address. Vite embeds this value into the public frontend bundle, so it must never contain credentials, private keys, or other secrets.

The initial scaffold does not call the API yet. Offline support currently covers the static application shell; monitoring and live alert data still require an available backend connection.