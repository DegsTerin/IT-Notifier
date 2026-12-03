# IT-Notifier Tauri desktop shell

**Status:** Windows desktop shell and NSIS packaging are in draft PR #35. The WPF application remains unchanged.

The desktop app reuses the React + TypeScript frontend from `web/ITNotifier.Web`. It does not maintain a second UI implementation.

## Desktop capabilities

- Tauri 2 Windows host.
- Native system tray with Open, Hide and Exit actions.
- Closing the main window hides the application to the tray.
- Single-instance enforcement. A second launch focuses the existing window.
- Optional Windows startup registration.
- Native Windows notifications for new incident and source-health events while the desktop app is running.
- OIDC Authorization Code + PKCE callback through `it-notifier://auth/callback`.
- Shared dashboard, incident history, source status and account settings from the PWA.

The app polls the monitoring API through the shared frontend. Native notifications are generated when new incident transitions appear in the dashboard response.

## Build prerequisites

- Windows 10/11.
- Node.js 22.
- Rust 1.94.0 with the MSVC target.
- Visual Studio C++ Build Tools.
- WebView2 Runtime.
- NSIS for the installer bundle.

Tauri plugins used by this shell require Rust 1.94. Keep the toolchain pinned until the plugin requirements change.

## Local development

Run these commands from the repository root:

```powershell
cd web/ITNotifier.Web
npm install
cd ..\..\desktop\ITNotifier.Tauri
npm install
npm run icons
npm run dev
```

The Tauri development command starts the shared Vite frontend on port 1420.

## Build the Windows installer

Configure these environment variables before building:

| Variable | Purpose |
|---|---|
| `VITE_API_BASE_URL` | HTTPS backend URL |
| `VITE_OIDC_AUTHORITY` | OIDC issuer |
| `VITE_OIDC_CLIENT_ID` | Public OIDC client ID |
| `VITE_OIDC_SCOPE` | OIDC scopes |

The desktop build sets these callback URIs:

```text
it-notifier://auth/callback
```

Register that URI as both the sign-in redirect URI and post-logout redirect URI in the identity provider.

Build the per-user NSIS installer:

```powershell
cd desktop/ITNotifier.Tauri
npm run build:windows
```

The installer is written to:

```text
desktop/ITNotifier.Tauri/src-tauri/target/release/bundle/nsis/
```

The GitHub Actions workflow builds the installer and uploads it as an artifact. It does not publish or sign the installer.

## Runtime requirements and limitations

- The backend API must be reachable over HTTPS.
- The OIDC issuer must accept the custom callback URI.
- Build-time API and OIDC variables are defaults. The desktop Preferences page also includes a runtime editor for the API origin, OIDC issuer, public client ID and scopes, plus account-wide event filters shared with Web Push. Runtime values are stored in the local WebView profile and override build-time defaults. These values are public configuration, not secrets. Do not enter an OIDC client secret. The runtime settings are stored in WebView local storage and are not encrypted.
- Windows native notifications are supported by the Tauri notification plugin for installed applications. Development mode can show the PowerShell host identity instead of the final app name/icon.
- Windows alert sounds use the operating system's `MessageBeep` system sound API. The Preferences page supports a global sound switch, separate Critical and Warning sounds, and an optional Recovery sound. Supported choices are Asterisk, Beep, Exclamation, Hand and Question. Sound preferences are stored locally for the current Windows user and do not sync through the account-wide Web Push filters.
- Native sound playback is independent of Windows toast permission. Playback still depends on the Windows sound scheme, volume and user/system settings.
- Native notifications are generated while the desktop process is running. Closing the window hides the app to the tray. Selecting Exit stops the process.
- Native notification delivery after the process exits is not implemented. The WSL2 Worker continues monitoring, but it does not yet wake or notify a stopped Tauri app.
- The desktop shell does not replace the WPF application yet. SQLite history import and configurable Windows system sounds are being delivered in separate draft PRs. Full WPF audio parity still requires packaged-app acceptance, especially while the window is hidden in the tray. Updater, code signing, complete tray behaviour parity and end-to-end acceptance also remain outstanding.

Follow the [Tauri Windows acceptance plan](../../docs/validation/tauri-windows-acceptance.md) before considering WPF retirement.

Do not uninstall WPF until the Tauri application passes the migration acceptance checklist.
