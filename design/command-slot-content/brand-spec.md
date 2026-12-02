# Existing Tablet Deck design system

Mode: **Extension**, not a redesign. Reuse existing identity, routes and application behavior.

## Assets

- App mark: `assets/icon.svg`, copied unchanged from `public/icon.svg`.
- Slot artwork: `assets/icons.json`, selected from the existing local Font Awesome Free catalog (`calendar-days`, `terminal`, `hard-drive`). Passive image data only; existing attribution retained.
- Product UI reference: `../../design/editor-proportions/` and current `../../public/style.css`; this draft does not represent real saved slot data.

## Tokens

| Role | Existing value |
| --- | --- |
| Background / panel | `#101719` / `#172124` |
| Accent | `#59e1c5` |
| Text / muted | `#edf2ed` / `#94a7a9` |
| Caution | `#f4bb75` |
| Typography | Existing Inter, ui-sans-serif, system fallback stack; no remote font |
| Spacing | 8px base, existing 12/24px supporting intervals |
| Corners | 8px controls, 12px preview panels/slots |
| Feedback | Existing 150ms transitions; disabled under reduced motion |
| Depth | Existing understated slot shadows; no new visual language |

## Design read

Quiet, glanceable operational content for desktop editing and arm-length tablet viewing. Command text is primary; the optional 18px icon supplies recognition; the existing label is secondary. Check capacity in one-cell and spanned slots before integration. Dials: variance3, motion2, density7, assets2, fidelity10. Layout variants stay within the same vocabulary; no decorative animation or invented production data.
