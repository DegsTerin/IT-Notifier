# IT-Notifier visual direction

**Status:** Initial product-design specification  
**Version:** 0.1.0  
**Reference:** 29 November 2026

## Product character

IT-Notifier is an infrastructure operations companion, not a consumer notification utility. Its Windows client should feel calm, precise, modern and dependable during long-running use. Visual hierarchy should bring urgent incidents forward while keeping monitoring-source state and local history easy to inspect.

The direction shares broad design principles with the user's DB-Notifier project: restrained enterprise styling, semantic colours, clear typography, consistent Light/Dark palettes, accessible controls and compact operational information. IT-Notifier has its own independently drawn product mark and must not reuse the DB-Notifier icon or any MySQL vendor artwork.

## Product mark

The IT-Notifier mark depicts three open server units with a prominent notification bell in the foreground. The rack remains cyan-blue and the bell itself changes colour for Healthy, Warning, Critical or Unknown. The source SVG is `windows/IT-Notifier/Assets/IT-Notifier-Mark.svg`; the Windows header, window icon and tray icon share the geometry rendered by `TrayIconFactory`.

The symbol deliberately differs from DB-Notifier's database-cylinder mark:

- DB-Notifier remains associated with database operations and its database-shaped visual identity.
- IT-Notifier uses a server-rack silhouette to communicate infrastructure scope.
- The bell communicates notifications; the small state indicator changes with Healthy, Warning, Critical or Unknown.
- The blue identity remains constant. The semantic state colour must not recolour the whole product mark.

The same symbol is used in the WPF header, window icon and system tray. It should eventually be supplied in multi-resolution ICO form for packaged executable and notification surfaces. Status variants must retain a neutral/unknown fallback.

## Visual tokens

The palette follows the restrained blue and neutral language already used in DB-Notifier, with separate IT-Notifier resource dictionaries.

| Purpose | Light | Dark |
|---|---|---|
| Canvas | `#F4F7FA` | `#0B1218` |
| Main surface | `#FFFFFF` | `#111C24` |
| Subtle surface | `#F8FAFC` | `#17242E` |
| Primary text | `#17202A` | `#F2F6F8` |
| Secondary text | `#526273` | `#B8C5CF` |
| Border | `#D9E0E7` | `#334650` |
| Brand accent | `#0B5CAD` | `#63B3ED` |
| Application chrome | `#10283B` | `#0E1B25` |
| Healthy | `#17633A` | `#75D69C` |
| Warning | `#805300` | `#F3C66D` |
| Critical | `#982B2B` | `#FF9C9C` |
| Unknown | `#4E5C69` | `#C2CDD4` |

Status surfaces use matching muted backgrounds. Status text, glyphs and labels must remain visible without relying on colour alone.

Spacing uses a 4-DIP base scale. Main cards use 8-10 DIP corner radii, standard controls use 6 DIP radii, and borders establish hierarchy. Shadows are reserved for overlays rather than applied to every card.

## Monitoring brands and lab topology

The monitoring-source cards use the Prometheus and Grafana brand marks rather than letter placeholders. Their marks also appear in the sidebar, source details and alert-source cells so that source identity remains recognisable throughout the application.

The Overview page includes a compact infrastructure-footprint section for the configured lab:

- **Hyper-V:** Ubuntu Server 24.04.5 virtual machine, observed through Node Exporter.
- **WSL 2:** Ubuntu 24.04.5 monitoring control plane hosting Prometheus, Grafana, Loki and Node Exporter.
- **Windows 11 Enterprise:** physical host observed through Windows Exporter 0.32.1.

Ubuntu Server uses the Ubuntu product-family mark with the edition stated in text; it does not need a separate invented logo. Hyper-V is shown with the Windows symbol and explicit product label. WSL 2 uses the historical Microsoft Store mark as a compact platform identifier.

These topology cards are descriptive inventory, not independent health checks. The Windows client polls Prometheus and Grafana APIs; node reachability is evaluated through exporter metrics and alert rules. The cards must therefore not display a live Connected/Healthy state unless a future implementation adds a direct, measured source for it.

Use vendor colours only as brand accents on the identity marks and compact surfaces. Continue to use the semantic Healthy, Warning, Critical and Unknown palette for operational status. Brand orange or blue must never substitute for an alert severity.

Asset source notes and trademark considerations are recorded in [Brand assets](../../archive/wpf/windows/IT-Notifier/Assets/BrandAssets.md).

## Application shell

The Windows application should use a consistent shell with:

1. A navy product header containing the brand mark, product name, appearance selector and manual refresh.
2. A compact left navigation rail for Overview, Active alerts, Incident history, Monitoring sources and Preferences.
3. A main content region with a page title and a short factual description.
4. A minimal footer indicating local operation and the absence of inbound listeners.

The Overview page should display:

- A prominent overall-health panel with status text and a short explanation.
- Operational counts: connected monitoring sources, active alerts, critical alerts and events recorded today.
- Dedicated Prometheus and Grafana source cards with API endpoint, current availability and active-alert count.
- Compact active-alert and recent-activity tables with navigation to their full views.

The Active alerts page should prioritise severity, alert name, host, source and concise details. The Incident history page should display local timestamps, transition, severity, alert, host and source. The Sources page should make reachability and configured endpoint information explicit. Preferences should explain the theme modes and local history location without exposing credentials.

## Appearance behaviour

The user-selectable preferences are:

- **Follow Windows:** resolve the Windows app colour preference and react to system theme changes.
- **Light:** force the light resource dictionary.
- **Dark:** force the dark resource dictionary.

The existing local preference remains separate from monitoring configuration and credentials. Theme changes must not recreate the window, restart polling, interrupt notifications or alter history.

## Interaction and accessibility

- Use explicit text for status; a coloured dot or icon is supplementary.
- Provide visible keyboard focus, logical tab order and minimum practical target sizes.
- Maintain readable contrast in both themes and preserve the standard Windows caption/drag/minimise/maximise/close interactions.
- Avoid unnecessary animation, glass effects, large gradients, excessive shadows and ornamental charts.
- Empty states must explain what will appear there. Error states must identify the failed source without erasing last-known alerts.
- Tables must preserve useful column width and allow scroll rather than silently truncating critical fields.
- Incident timestamps must use the Windows local time zone consistently with the Last checked label.

## Acceptance gates

The visual update is not considered complete until:

- Light, Dark and Follow Windows are visually consistent.
- The header, sidebar, navigation, cards, tables, badges and dialogs have matching styles.
- Healthy, Warning, Critical and Unknown states are distinguishable through text, glyph and colour.
- The tray and window icon remain clear at common Windows icon sizes.
- The interface remains usable at the documented minimum window dimensions and at 100%, 125% and 150% display scaling.
- Keyboard navigation, focus visibility and Windows High Contrast behaviour are checked.
- Empty, single-source-down, critical-alert and multi-alert states are reviewed.
- A release build and the automated tests pass on Windows 11.
