# IT-Notifier PWA icon studies

**[CREATED]** Pulse was selected on 28 December 2026. See the [approved artwork](pulse-identity.png) and [production assets](../../../web/ITNotifier.Web/docs/IDENTITY.md).

Open [the comparison board](index.html) in a browser. It works
offline with the three SVG files in this directory. The designs are separate
from the application assets in `web/ITNotifier.Web/public`.

| Concept | Visual idea | What to check at 16 px |
| --- | --- | --- |
| [01 · Pulse](pulse.svg) | An activity trace forms the lower edge of a notification bell. | Can you still see the peak and the clapper separately? |
| [02 · Sentinel](sentinel.svg) | Two server bays form a bell beneath a solid dome. | Do the gaps between the bays remain clear? |
| [03 · Signal](signal.svg) | A line traces the letter N and ends in a detached sample point. | Does the point remain distinct from the stem? |

Use **Safe zone** to display the central 80% diameter. Use the mask controls to compare the main icons and the samples at 16, 24,
32 and 48 CSS pixels. The simulated phone and taskbar views retain their
platform shapes. The appearance controls switch the canvas, taskbar and
browser between light and dark themes. View the board at 100% zoom to
compare the small icons.

The marks use polar white (`#F8FAFC`) and cyan (`#22D3EE`) on a gradient
from navy (`#10283B`) to deep blue (`#0A1929`). Operational severity colours
remain separate. Each SVG has an opaque square background. The preview
applies the masks without changing the source geometry.

**[VALIDATED]** In local Chromium and WebKit renders at 512 × 512 pixels,
all three designs were opaque and their foregrounds fitted within the
[W3C safe zone](https://www.w3.org/TR/appmanifest/#icon-masks), a centred
circle with a radius of 204.8 pixels. These are browser simulations.
