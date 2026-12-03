# Backend foundation

**Status:** initial project scaffolding. This is not yet a functional monitoring backend.

## Projects

- `ITNotifier.Domain`: platform-neutral alert contracts and normalisation.
- `ITNotifier.Application`: monitoring-source and incident-processing ports.
- `ITNotifier.Infrastructure`: reserved for external adapters and persistence.
- `ITNotifier.Api`: ASP.NET Core API shell with a liveness endpoint.
- `ITNotifier.Worker`: independent host shell; polling is not registered yet.

## Current parity boundary

The WPF application remains the operational product. Its polling, incident persistence, tray integration and notification dispatch have not been moved by this scaffold.

The first domain test locks the current WPF severity normalisation behaviour. Before extracting the incident processor, add parity tests for baseline establishment, cross-source deduplication, Pending-to-Firing, escalation, suppression, recovery and source-outage preservation.

## Local build

From the repository root, with the .NET 10 SDK installed:

```bash
dotnet build src/ITNotifier.Api/ITNotifier.Api.csproj --configuration Release
dotnet build src/ITNotifier.Worker/ITNotifier.Worker.csproj --configuration Release
dotnet test tests/ITNotifier.Domain.Tests/ITNotifier.Domain.Tests.csproj --configuration Release
```

No PostgreSQL, EF Core, SignalR or push-provider packages are introduced in this scaffold. Those dependencies will be selected when their integration contracts and deployment requirements are implemented.
