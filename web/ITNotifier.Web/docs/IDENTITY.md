# Pulse visual identity

**[CREATED]** Pulse was selected on 28 December 2026. The activity trace forms the rim of a notification bell. The navy field grades from `#10283B` to `#0A1929`. The bell is polar white (`#F8FAFC`) and the trace is cyan (`#22D3EE`). Reserve severity colours for operational states.

![Pulse identity and simulated device views](../../../docs/design/identity/pulse-identity.png)

## Source and outputs

Edit [it-notifier-mark.svg](../public/it-notifier-mark.svg) in its 128-unit square viewBox. The icon has a full, opaque background. The toolbar rounds its corners in CSS. Keep the trace, clapper and dome distinct at 16 CSS pixels.

| Resource in `public/` | Use |
| --- | --- |
| `it-notifier-mark.svg` | Editable master and toolbar mark |
| `favicon.svg` | Rounded browser icon |
| `favicon.ico` | Rounded 16, 32 and 48 px PNG frames |
| `apple-touch-icon.png` | Opaque 180 px RGB image for the Home Screen |
| `pwa-192x192.png` | Installation, small badge and fallback notification icon |
| `pwa-512x512.png` | General installation icon |
| `pwa-maskable-512x512.png` | Dedicated Android maskable entry |
| `it-notifier-1024.png` | Presentation artwork, excluded from precaching |

The two 512 px files use the same composition. The foreground fits the [W3C safe circle](https://www.w3.org/TR/appmanifest/#icon-masks) without extra padding. The [manifest](https://web.dev/learn/pwa/web-app-manifest) declares the two purposes separately so future revisions can adjust them independently.

The [Apple touch icon](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) takes precedence on iOS and iPadOS. Its versioned URL uses Vite’s deployment base. When changing the artwork, update the `icon-version` value in the HTML and visual audit together. Workbox ignores that parameter for offline lookup and revisions assets by content.

## Dashboard product icons

Service rows, active alerts and incident history use the icon of the monitored target. Database exporters share the database icon and retain **Exporter** in their names. Windows Exporter uses the Windows icon, and Prometheus Node Exporter uses the Ubuntu icon on the two Ubuntu hosts. Docker Engine Metrics uses the Docker icon. The status badge describes the individual check. Exporter availability alone cannot establish database or host health.

The WSL 2 details use the [Grafana Loki icon](https://grafana.com/static/img/logos/logo-loki.svg) from Grafana Labs, stored unchanged in [brands/loki.svg](../public/brands/loki.svg). It identifies the logging component only. Pulse remains the application icon and small notification badge. The foreground and background paths use [the service catalogue](../../../docs/NOTIFICATIONS.md#notification-icons) for the large icon. Run `node scripts/icons.mjs --notifications` to rebuild the light and dark PNGs. See the [Grafana Labs trademark policy](https://grafana.com/trademark-policy/).

## Rebuild and check

Run these commands from the web project after installing its locked npm dependencies. Only generation and visual testing require browser binaries.

```powershell
npx --no-install playwright install chromium webkit
npm run icons:generate
npm run icons:check
npm test
npm run build
```

Generation uses Playwright’s Chromium renderer offline. Keep the generated files with the master. Development and production builds run the checks without rewriting the files. They validate the favicon against the SVG source, the ICO directory, image dimensions, colour formats, PNG chunk checksums and decompressed scanlines.

For local browser checks, start the production preview.

```powershell
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

In a second PowerShell session from the same directory, run the audit.

```powershell
$env:PWA_URL = 'http://127.0.0.1:4173/IT-Notifier/'
node scripts/mobile-visual-audit.mjs
```

The audit distinguishes the white and cyan foreground from the navy field using the green channel. Revisit the threshold if the palette changes.

## Local evidence

**[VALIDATED]** All 88 PWA tests and the production build passed. Chromium and WebKit decoded all five opaque PNGs. The maskable foreground reached 185.58 px from the centre, within the 204.8 px limit. The comparison board was checked with square, circular and rounded masks in both themes. The browser audit passed on two simulated iPhones, a simulated Pixel, a compact 320 px viewport and a desktop viewport. Chromium served the manifest and seven application icon resources offline.

**[CAUTION]** The preview could not reach the external monitoring API. Visual checks covered the disconnected state. The browser profiles simulate devices.

**[PENDING]** Verify installation, icon refresh and notification appearance on physical iOS, Android and Windows devices. Check the Home Screen, launcher, taskbar and browser tabs on a fresh installation and after an update. The [Pages workflow](../../../.github/workflows/deploy-pwa.yml) publishes the production build after a successful push to main.
