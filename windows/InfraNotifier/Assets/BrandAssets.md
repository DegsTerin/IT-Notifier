# Infrastructure Notifier brand assets

This directory contains the application's own mark and the vendor identity drawings used by the WPF interface.

## Asset inventory

| Resource key | Display name | Use |
|---|---|---|
| `BrandPrometheus` | Prometheus | Monitoring source and alert-source identity |
| `BrandGrafana` | Grafana | Alertmanager source and alert-source identity |
| `BrandUbuntu` | Ubuntu | Ubuntu 24.04.5 and Ubuntu Server 24.04.5 host labels |
| `BrandHyperV` | Hyper-V | Windows symbol paired with the explicit Hyper-V product label |
| `BrandWsl` | Windows Subsystem for Linux | Historical WSL mark from the 2021 Microsoft Store icon |
| `BrandWindows` | Windows | Four-pane Windows symbol used with the Windows 11 Enterprise label |

The brand drawings are packaged as WPF `DrawingImage` resources in `BrandIcons.xaml`, so they remain sharp at Windows display scaling factors without external image files or network access.

## Sources

- Prometheus mark: Simple Icons vector, cross-checked against the official [Prometheus project](https://github.com/prometheus/prometheus) and its logo in the project documentation. The logo artwork is available in [Simple Icons](https://github.com/simple-icons/simple-icons/blob/develop/icons/prometheus.svg).
- Grafana mark: Simple Icons vector, cross-checked against the official [Grafana source repository](https://github.com/grafana/grafana) and its `public/img/grafana_icon.svg`. The simplified brand glyph is available in [Simple Icons](https://github.com/simple-icons/simple-icons/blob/develop/icons/grafana.svg).
- Ubuntu mark: [Canonical's Ubuntu brand guidelines](https://design.ubuntu.com/brand) define the Ubuntu identity. The vector glyph used here is the Ubuntu mark from [Simple Icons](https://github.com/simple-icons/simple-icons/blob/develop/icons/ubuntu.svg).
- Hyper-V: The product name is paired with the Windows symbol, matching the identity shown in the [Microsoft Hyper-V logo reference](https://commons.wikimedia.org/wiki/File:Hyper-V_Logo.png), whose source is Microsoft's Hyper-V documentation.
- WSL: The compact face mark is a vector redrawing of the historical [Windows Subsystem for Linux logo](https://commons.wikimedia.org/wiki/File:Windows_Subsystem_for_Linux_logo.png), sourced there from Microsoft's Store listing dated 15 November 2021. It is a historical identifier, not a claim that Microsoft still uses it as the current WSL brand.
- Windows 11: The four-pane symbol follows the Windows symbol anatomy in Microsoft's [Windows trademark guidelines, January 2025](https://cdn-dynmedia-1.microsoft.com/is/content/microsoftcorp/microsoft/mscle/documents/presentations/Windows_trademark_guidelines_2025.pdf). The surrounding UI label identifies the installed edition as Windows 11 Enterprise.

## Rights and usage

Simple Icons distributes its icon collection under CC0, but explicitly states that its CC0 dedication does not waive any brand or trademark rights. Microsoft and Canonical also retain rights in their marks. The source notes above are not a trademark licence or legal opinion.

The Windows trademark guidelines state that a trademark-use licence is required to use Windows logos, symbols or icons in covered materials. Before distributing Infrastructure Notifier outside this private lab, review the applicable Microsoft, Canonical, Prometheus and Grafana brand requirements and obtain any permissions that are necessary.

Do not recolour, distort or combine vendor marks with the IT-Notifier server-and-bell product mark. Keep brand colours confined to vendor identity; use the application semantic palette for Healthy, Warning, Critical and Unknown.
