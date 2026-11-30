# Archived IT-Notifier prototype

**Status:** Archived on 30 November 2026. Retained for historical reference only.

This was an early, separate WPF/.NET 10 prototype built around an embedded ASP.NET Core webhook receiver for Grafana and Prometheus Alertmanager. It is not the maintained application and is not part of the current build or test workflow.

The maintained application is in `../../windows/IT-Notifier`, uses outbound polling of Prometheus and Grafana APIs, and is covered by the repository Windows CI workflow at `.github/workflows/infra-notifier.yml`.

The archived source remains a non-maintained prototype. Its folder, project, assembly and C# identifiers were normalised to the current IT-Notifier naming convention; its original webhook architecture and implementation are retained for historical reference. They are not validated for current dependencies, security, compatibility or production use. Do not configure webhook delivery to this prototype or treat it as supported software.
