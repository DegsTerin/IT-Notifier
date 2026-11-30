# Infrastructure Notifier acceptance test plan

**Scope:** Windows 11 desktop application, alert-state engine and local incident history.  
**Status:** Automated tests and visual smoke checks are added to the feature branch; execution results must be recorded after the Windows build and CI run.

## 1. Automated unit tests

Run from the repository root in PowerShell:

```powershell
dotnet restore .\windows\InfraNotifier.Tests\InfraNotifier.Tests.csproj
dotnet test .\windows\InfraNotifier.Tests\InfraNotifier.Tests.csproj --configuration Release
dotnet build .\windows\InfraNotifier\InfraNotifier.csproj --configuration Release
```

The test project uses a temporary SQLite database per test. It does not open or modify the user's production history database.

Current coverage:

- First successful source snapshot establishes a baseline without replaying old incidents.
- Equivalent Prometheus/Grafana alerts are shown once.
- Severity escalation creates one event.
- Recovery removes the active alert and records one Resolved event.
- An unavailable source retains its last known alert state until the source recovers.
- A new alert after the initial baseline produces one Firing event.

## 2. UI and appearance smoke tests

Run Infrastructure Notifier as the normal signed-in Windows user, not as Administrator.

1. Start the application and confirm both Prometheus and Grafana show Connected.
2. Select **System**, **Light** and **Dark** in the Appearance selector. Confirm text, cards, tables, tabs and status colours remain legible.
3. Select **System**, then change Windows **Settings → Personalisation → Colours → Choose your mode**. Confirm the app follows the Windows app theme.
4. Close the main window. Confirm the application remains in the notification area.
5. Reopen it from the tray icon and confirm the selected appearance is retained.
6. Use **Refresh** and confirm the last-refresh timestamp updates.
7. Confirm the tray icon has the server emblem and its status indicator changes with Healthy, Warning, Critical and Unknown states when those states are presented.

## 3. Controlled exporter alert and recovery

This test briefly stops only the Windows Exporter service. Do not stop Prometheus or Grafana for this test.

Keep Infrastructure Notifier running as the normal signed-in user. Open a separate PowerShell window **as Administrator** only for the service stop/start commands.

### Before the test

Confirm the exporter is running:

```powershell
Get-Service windows_exporter
```

Confirm Prometheus and Grafana are reachable from Windows:

```powershell
Invoke-WebRequest http://127.0.0.1:9090/-/ready
Invoke-WebRequest http://127.0.0.1:3000/api/health
```

The application should show both sources Connected and overall status Healthy, assuming there are no other active alerts.

### Trigger the alert

In the Administrator PowerShell window:

```powershell
Stop-Service -Name windows_exporter
Get-Service windows_exporter
```

Wait up to 120 seconds. Prometheus scrapes every 30 seconds, Grafana evaluates the exporter rule every 30 seconds and the rule has a one-minute pending period. The desktop app polls every 15 seconds by default.

Expected result:

- Grafana reports **Infrastructure exporter unavailable** for the Windows host.
- Infrastructure Notifier changes to **Critical**.
- The alert appears once in **Active alerts**.
- One new event appears in **Incident history**.
- A native Windows notification and the configured critical sound are delivered, subject to Windows notification settings.

### Restore the exporter

Immediately after observing the alert, run in the Administrator PowerShell window:

```powershell
Start-Service -Name windows_exporter
Get-Service windows_exporter
```

Wait up to 90 seconds for the next scrape, Grafana evaluation and application poll.

Expected result:

- The Grafana alert returns to Normal.
- The active alert disappears from Infrastructure Notifier.
- Incident history contains a **Resolved** event for the same alert.
- The overall status returns to Healthy if no other alerts or source failures exist.

### Restore-first rule

If an unexpected result occurs, start the exporter before investigating:

```powershell
Start-Service -Name windows_exporter
```

Do not leave the exporter stopped while debugging the desktop application.

## 4. Evidence to record

For each run, record:

- Date and time.
- Unit-test command result and test count.
- GitHub Actions result.
- Theme mode selected and whether automatic Windows theme switching worked.
- Time at which the exporter was stopped and restarted.
- Whether the alert appeared once, was stored in history, and was resolved.
- Whether toast and sound were delivered.
- Any error text shown by the application.

Do not include Grafana tokens, passwords, private IP addresses or other secrets in screenshots or logs.

## 5. Deferred tests

Run these after the controlled alert lifecycle is successful:

- Prometheus unavailable while Grafana API remains reachable.
- Grafana API unavailable while Prometheus remains reachable.
- Both monitoring sources unavailable, then automatic recovery.
- Duplicate alert delivery and repeated polling without duplicate incident records.
- Notification preferences, suppression and recovery-sound behaviour.
- Long-running history retention and SQLite recovery after application restart.

These tests are deliberately separate from the exporter-outage test so a monitoring-service outage does not interfere with the initial incident-lifecycle validation.
