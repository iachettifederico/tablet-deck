# Compact editor · visual draft

Isolated v0 for the approved editor-only redesign. No production files, real deck configuration, credentials, API calls, command execution, or browser storage are used. Sample controls are explicitly illustrative, not the user's saved buttons.

## Review

From the project root:

```sh
python3 -m http.server 3211 --bind 127.0.0.1 --directory design/editor-proportions
```

Open http://127.0.0.1:3211/. Select keys, switch Appearance/Action (including keyboard arrows/Home/End), inspect the sample toggle's folded command groups, and try Apply to preview. Changes exist only until reload. Save, Delete, Devices and tab management show preview explanations; they do not operate on the real deck. Example tab names demonstrate styling, not independent sample layouts.

## Approved direction and assumptions

- Mode: redesign-preserve; quiet desktop editing workbench, not a marketing page.
- Compact header with save controls; no large promotional headline.
- Centered four-column preview, approximately 104px square keys at desktop sizes. Larger layouts will adapt during integration; tablet keys remain unchanged.
- Inspector: 440–520px on desktop (420px at narrower desktop), Appearance/Action tabs, independently scrollable content, stable Apply/Delete footer. Stacks below the preview on narrow screens.
- Existing identity: charcoal #101719 / #172124, off-white #edf2ed, mint #59e1c5. The existing warm warning/pink states remain available; sample key accents are illustrative.
- Local system fonts, 13–14px controls, 22px inspector title, 4/8/12/16/24px rhythm, 8px controls / 12px panels. One restrained preview shadow; 120ms state feedback, reduced-motion support.
- Dials: variance3 (stable two-pane layout), motion2 (state feedback only), density7 (grouped operational controls), assets2 (existing iconography only), fidelity9 (preserve brand and workflows).
- Brand asset: assets/brand.svg copied unchanged from public/icon.svg. Icons: assets/icons.json, six unchanged passive data-image glyphs extracted from the existing public/fontawesome/catalog.json. License: assets/LICENSE-fontawesome.txt.

## Approval boundary

The user approved this visual draft. It remains an isolated design reference; the real `/editor` uses the approved proportions with real forms, the full icon catalog, drag/drop, tabs, validation, independent On/Off icons, pairing and save flow. Do not remove those capabilities during integration. Calculator launch behavior and the new-button default are separate from the approved visual design. This historical sample retains its Keyboard shortcut default; the real editor now defaults new buttons to Run a command.
