# Tauri Windows migration acceptance plan

## Purpose

Validate the Tauri Windows application against the maintained WPF application before considering WPF retirement.

The Tauri installer build in GitHub Actions is a packaging check. It is not proof that Windows tray behaviour, OIDC, notifications, sounds or the WSL2 connection work on the target computer.

## Preconditions

- Windows 10 or Windows 11, using the normal signed-in user.
- Do not run IT-Notifier as Administrator.
- WSL2 backend deployed and reachable from Windows.
- API exposed over HTTPS with a trusted certificate.
- OIDC issuer configured with the public desktop client.
- Register `it-notifier://auth/callback` as the sign-in and post-logout redirect URI.
- Confirm the OIDC audience matches the API configuration.
- Keep the original WPF application installed during acceptance.
- Back up the WPF SQLite database before migration.
- Enable Windows notifications for IT-Notifier in Windows Settings.

## 1. Installer

- [ ] Download the Windows NSIS installer artifact from the matching GitHub Actions run.
- [ ] Record the PR, commit SHA and artifact name.
- [ ] Install for the current user.
- [ ] Confirm IT-Notifier appears in the Start menu.
- [ ] Launch the application from the Start menu.
- [ ] Confirm the application name and icon are correct.
- [ ] Confirm the installer does not require administrator elevation.
- [ ] Uninstall from Windows Settings.
- [ ] Reinstall and confirm user configuration is retained only where intended.

The current workflow does not sign the installer. Windows SmartScreen or publisher warnings may appear. Do not treat an unsigned installer as a production release.

## 2. Window and system tray

- [ ] Confirm the main window opens.
- [ ] Close the window and confirm the process remains in the system tray.
- [ ] Select Open IT-Notifier and confirm the window is restored and focused.
- [ ] Select Hide window and confirm the window is hidden.
- [ ] Launch a second instance and confirm the existing instance is focused.
- [ ] Select Exit and confirm the process stops.
- [ ] Start the application again and confirm normal operation.
- [ ] Enable Start with Windows, sign out and sign in, then confirm the application starts.
- [ ] Disable Start with Windows and confirm the startup entry is removed.

## 3. Backend and authentication

- [ ] Configure the API origin. Use HTTPS for remote endpoints.
- [ ] Configure the OIDC issuer, public client ID and scopes.
- [ ] Sign in through the system browser.
- [ ] Confirm the custom URI returns to the existing application instance.
- [ ] Confirm the dashboard loads the authenticated monitoring snapshot.
- [ ] Confirm an expired or missing token does not expose protected data.
- [ ] Confirm an incorrect issuer or audience is rejected.
- [ ] Confirm an invalid or untrusted TLS certificate causes a visible connection failure.
- [ ] Stop the backend and confirm the UI reports the API as unavailable.
- [ ] Restore the backend and confirm the UI reconnects without duplicate incident events.

Do not enter an OIDC client secret in the desktop application. The client is a public client and uses Authorization Code with PKCE.

## 4. Monitoring and incident history

- [ ] Confirm Prometheus and Grafana source health is displayed independently.
- [ ] Confirm a successful empty alert response is treated as healthy.
- [ ] Confirm an unavailable source does not resolve its last known incidents.
- [ ] Confirm a source outage creates one source-health event.
- [ ] Confirm source recovery creates one recovery event.
- [ ] Confirm initial source baselines do not create false outage or recovery events.
- [ ] Confirm a firing alert appears once when returned by multiple sources.
- [ ] Confirm severity escalation and incident recovery appear in the timeline.
- [ ] Confirm the Incident history page loads the first 50 records.
- [ ] Select Load more and confirm older records appear in stable order.
- [ ] Refresh history and confirm there are no duplicate rows.

## 5. Native notifications and sound

- [ ] Grant Windows notification permission.
- [ ] Send a test notification and confirm it appears.
- [ ] Trigger a Critical incident and confirm the selected Critical sound.
- [ ] Trigger a Warning incident and confirm the selected Warning sound.
- [ ] Disable alert sounds and confirm notifications still appear without a sound.
- [ ] Deny Windows toast permission and confirm configured sounds can still play.
- [ ] Enable Recovery sound and confirm a recovery plays the selected sound.
- [ ] Disable Recovery sound and confirm a recovery remains silent.
- [ ] Test Asterisk, Beep, Exclamation, Hand and Question from Preferences.
- [ ] Confirm changing a sound preference affects only the current Windows user profile.
- [ ] Confirm account-wide event filters still apply to native notifications.
- [ ] Hide the main window to the system tray, trigger a new event and confirm notification and sound delivery continue.
- [ ] Select Exit and confirm the Tauri process stops. Do not expect native Tauri notifications after process exit.
- [ ] Confirm notification text contains no credentials, tokens or private configuration.

Sound delivery depends on the Windows sound scheme, volume, notification policy and user settings. Record the Windows version and active sound scheme with the test evidence.

## 6. SQLite history migration

- [ ] Close the WPF application.
- [ ] Create a separate backup of `%LOCALAPPDATA%\IT-Notifier\events.db`.
- [ ] Run the history importer without `--apply`.
- [ ] Confirm the source path and row count.
- [ ] Review the PostgreSQL backup before importing.
- [ ] Run the importer with `--apply`.
- [ ] Confirm imported and already-present counts.
- [ ] Run the import again and confirm no duplicate rows are inserted.
- [ ] Confirm historical events appear in the Tauri Incident history page.
- [ ] Confirm the import did not create notification outbox entries.
- [ ] Confirm the original SQLite file remains unchanged.
- [ ] Keep the original SQLite database until the owner accepts the migrated history.

The importer copies historical `alert_events` rows only. The Worker rebuilds current active-alert state from live monitoring sources.

## 7. Restart and failure scenarios

- [ ] Restart the Tauri application while the backend is online.
- [ ] Restart the backend while Tauri is running.
- [ ] Restart PostgreSQL and confirm the API and Worker recover.
- [ ] Temporarily block the monitoring source and confirm source health changes.
- [ ] Restore the monitoring source and confirm recovery.
- [ ] Confirm a Worker restart does not replay historical notifications.
- [ ] Confirm a temporary push provider failure is retried without duplicate incident events.

## 8. Evidence and sign-off

Record:

- Windows edition, version and build.
- Tauri installer version and SHA-256.
- Repository commit SHA.
- API and Worker versions.
- OIDC provider and client registration identifier. Do not record secrets.
- Test date and local time zone.
- Pass/fail result for each section.
- Screenshots of the tray, preferences, notifications and incident history.
- Relevant redacted application and backend logs.

Do not include access tokens, VAPID private keys, subscription encryption keys, database passwords or private endpoint credentials in evidence.

## Release decision

Do not uninstall or retire WPF until all required checks pass on the target Windows computer. A successful GitHub Actions build alone is not sufficient.
