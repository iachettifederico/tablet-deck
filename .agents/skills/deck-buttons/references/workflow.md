# Button configuration workflow

Run tooling from the repository root: resolve `../../..` from the directory containing `SKILL.md`. Markdown links below resolve from this reference file, one level deeper. Source code is authoritative if a contract changes. This workflow configures controls; it does not test them by performing their real effects.

## 1. Resolve the request

Distinguish create, update, move, and proposal-only intent. Find existing buttons by label and tab, then use their stable IDs. Duplicate labels and duplicate tab names are legal: ask which one when ambiguous. Never infer a tablet's active tab from host configuration; active tabs belong to individual browsers.

For a new button, prefer a uniquely named Main tab and its first free cell in row-major order when no placement is requested. Report that choice. If no obvious tab exists, no free cell remains, or the requested position is occupied, ask rather than overwriting, resizing, or creating a tab silently. Display positions as one-based column/row; store zero-based `x`/`y`.

Ask only questions whose answers change the implementation. Batch related missing choices; omit anything already stated or safely inferable. Suggested prompts:

| Missing decision | Focused question |
| --- | --- |
| Several matching buttons | “Which Calculator button should I update: Main, column 1 / row 2, or Work, column 3 / row 1?” |
| No obvious placement | “Which tab should contain it?” Offer actual tab names and meaningful locations, not internal IDs. |
| Several plausible installed apps | “Which calculator/browser/player should this open?” Offer detected candidates; do not assume an executable name. |
| Ambiguous shortcut | “Should this launch the app directly, or send a shortcut to the focused window?” |
| Toggle semantics | “What should On mean, and which device or state should this control?” For microphones, distinguish live/unmuted from muted; for display power, distinguish display off from computer shutdown. |
| Potentially destructive scope | “Should this affect only this button/device, or all linked controls?” Confirm the consequential behavior before constructing a destructive command. |

Do not ask about every label, icon, color, or argument independently. Translate the user's intent into those fields. If prerequisites are missing, name them and stop; installing tools or changing system/session configuration requires separate authorization.

## 2. Read configuration without leaking credentials

- Use the known local service origin, normally `http://127.0.0.1:3210`. Honor an explicitly configured port. Do not discover or mutate unrelated services.
- Read the repository's `.tablet-deck/pairing.json` programmatically, keeping `adminToken` inside the process. Never print it, dump the full file/configuration, put it in a URL/command line, or include secret arguments in a transcript. Do not run `npm run links` and expose its secret output.
- Send `Authorization: Bearer <adminToken>` to `GET /api/config` on loopback. Device credentials and LAN hosts cannot edit configuration. If access or the service is unavailable, report the blocker instead of creating credentials, starting a second server, or bypassing the API with direct file writes.
- Obtain the full snapshot and its `revision`. There is no single-button PATCH endpoint: `PUT /api/config` replaces the complete configuration. Build a candidate from the snapshot, not a minimal replacement document.
- Before creating or changing a multi-cell footprint, require `button-spans` in the configuration response's `X-Tablet-Deck-Capabilities` header. If absent, stop and explain that the running host needs an update/restart; older hosts can discard unknown span fields. Never restart it without authorization. Ordinary one-cell configuration remains supported.
- Before adding or changing command-generated Slot content, require `slot-content` in that same comma-separated capability header. If absent, preserve existing content and explain that the older running host needs an authorized update/restart. Do not send unknown content fields to it.
- Before adding or changing content `fontSize`, require `slot-content-font-size`. It accepts only `default`, `large`, or `extra-large`; absence means the current default size and must remain absent on unchanged legacy content. Without this capability, ordinary default-sized content edits remain supported, but do not save an explicit font field where an older host could drop it.

## 3. Choose the action

| Type | Configure | Verify without activation |
| --- | --- | --- |
| `command` | `executable` and `args: string[]`, without an implicit shell. Use an explicit trusted shell only when expansion, pipes, or scripting are actually required. | Check executable availability read-only. Prefer the correct absolute executable path if the service PATH is uncertain. Never launch a GUI as a discovery test. |
| `keys` | Normalize with `normalizeShortcut()`; `$mod+ret` becomes `super+Return`. | Explain that keys go to the currently focused window. Check known prerequisites (wtype on Wayland, xdotool on X11); do not send keys or claim a desktop binding exists. |
| `toggle` | Read-only `stateCommand`, plus one toggling command or two commands ordered On then Off. Optional display labels and Off icon. | Review that the probe exits 0 and prints lowercase `on` or `off`, and does not mutate anything. Do not call `/api/state` as a harmless inspection: it executes configured probes. |
| command-generated Slot content | Button `content` is `{ type: "command", executable, args: string[], refreshSeconds, showIcon?, iconPosition?, fontSize? }`; use generic plain-text output, not a date-specific type. `refreshSeconds` is 1–3600; `showIcon` defaults true, `iconPosition` defaults above (or beside), and optional `fontSize` is `default`, `large` (1.25×), or `extra-large` (1.5×). | Use only a trusted, fast, read-only source. Validate the candidate with `normalizeSlotContent()` from `public/content.mjs`; do not call `GET /api/content` as inspection because it executes configured sources. |

Keep Content separate from the Slot's Action. Content source failures and empty output change only the displayed readout; they do not change or disable the click action. The content icon is 18px above/beside the readout, or text-only when `showIcon` is false. A date command is only an ordinary content-source example, never a special widget.

Saving content does not execute it. However, authenticated editor or paired-device reads of `/api/content` do; active clients poll it, so enabling dynamic content can start periodic execution of saved data. Explain this before saving. Content runs as the service user without an implicit shell, under the host environment rather than a hard read-only sandbox. It has a 1.5-second limit, 16-KiB combined-output limit, at most eight concurrent runs, and per-Slot refresh-interval caching/coalescing. Its trimmed stdout is visible to paired devices: do not use secrets or log private executable/argument definitions. The paired `/api/deck` projection carries only `type`, `refreshSeconds`, and optional `showIcon`/`iconPosition`/`fontSize`; executable and args remain private in admin configuration.

A plain command returns `{ "ok": true, "launched": true }` after successful spawn, not successful completion. It does not retain the dashboard lock for the application's lifetime. Output is discarded; there is no application-lifetime timeout. Shortcuts and toggle actions retain their completion/timeout/output bounds and toggles retain pre/post verification.

Saving a toggle definition does not itself execute it, but already-connected clients poll `/api/state` and may immediately start repeated probes. Explain this when adding a toggle; never put writes or a toggle operation in its state command. Keep legacy `target: "default-microphone"` records unchanged unless behavior conversion is requested. The existing `MICROPHONE_EXAMPLE` is an optional editable example, not a reason to mutate the microphone or replace a working provider.

## 4. Construct the smallest candidate

Use [the grid model](../../../../public/model.mjs), [tab helpers](../../../../public/tabs.mjs), [shortcut normalization](../../../../public/shortcuts.mjs), and [configuration validation](../../../../src/server.mjs).

- Preserve `schemaVersion`. Schema 1 has root `layout/buttons`; schema 2 has `tabs` and shared `actions`. Use `tabsOf()`/`getTab()` for inspection. Convert with `toTabbed()` only when a requested tab operation requires it; never downgrade schema 2.
- Use `upsertButton(snapshot, button, action, tabId)` for a button candidate. Preserve an edited button's ID and unmentioned fields, including `iconSvg`, `offIconSvg`, labels, color, placement, `colSpan`, `rowSpan`, and `content`.
- A button's optional `colSpan`/`rowSpan` are integers1–8; absent means one cell. Pick a new anchor only when its entire rectangle is free and within the grid. Covered cells are occupied, not free placement targets.
- For a content edit, call `normalizeSlotContent()` from `public/content.mjs` before `validateConfig()`. Preserve the content definition unchanged when the request changes only appearance, placement, or Action. Preserve the Action when the request changes only content.
- Retain legacy records, spans, existing pairing, shared-action isolation, and environment wrappers/arguments (including Flameshot where present). Do not reconstruct a button from a partial guess.
- New buttons/actions need distinct safe IDs, e.g. `b-` / `a-` plus `crypto.randomUUID()`. A button's `actionId` must equal the intended action's `id`.
- Before editing behavior, count references to its action across all tabs. If other buttons share that action, clone it under a new action ID for a button-only change; modify the shared action only when the user explicitly wants all linked controls changed. Appearance-only edits must retain the original action untouched.
- Choose a canonical icon from [the local Font Awesome catalog](../../../../public/fontawesome/catalog.json), using its `data` for `iconSvg`; validate with `validateSvgDataUrl()` from [icon helpers](../../../../public/icons.mjs). Parse the catalog programmatically and show only candidate IDs/labels, not the entire catalog or large image payloads. Keep the app's required legacy fallback `icon` metadata (`✦` for new records); it is not a substitute for selecting a Font Awesome image. Do not replace existing custom/emoji records unless requested. Off icons are optional and otherwise inherit the original image.
- Respect existing limits: 1–16 tabs, 1–8 rows/columns, 64 total buttons/actions, labels/tab names up to 60 characters, globally unique button IDs, and unique occupied cells per tab. Rectangle footprints may not overlap or extend outside their tab. Validate the entire candidate with `validateConfig()`; preserve unknown/unrelated data rather than rebuilding it from a guessed schema. If validation would discard unrelated data, stop and investigate.

## 5. Save and verify

Only save when the user's request authorizes creation/update, not merely investigation or a proposal. Keep the fetched revision; `PUT /api/config` with JSON and admin authorization. Expect the saved revision to increment once. Do not touch pairing, runtime files, services, or source code to configure a button.

On `409`, read the latest configuration and reassess the intended edit; ask if the target or requested fields conflict. Never force an old snapshot over newer changes. If a write's response is lost or uncertain, read back before considering another write; do not blindly retry.

After a confirmed save, `GET /api/config` again. Compare the intended button/content/action and every unmentioned tab, button, action, layout, footprint, and icon against the planned snapshot, allowing only the expected revision change. For creation, check exactly the intended records were added. For updates, preserve the original IDs except an intentionally isolated shared-action clone. Keep private command definitions out of reports/logs. Do not use `GET /api/content` for read-back—it executes content sources—and retain the existing prohibition on using `GET /api/state` as harmless inspection. If read-back differs, report it; do not overwrite another editor's work to force a pass.

Report a concise result: label, tab, column/row, command/shortcut/toggle summary, saved revision and preservation checks. Do not claim the real action works without separately authorized execution. Existing clients usually refresh within about two seconds; refresh an old page to pick up newer UI behavior.

## Examples of applying the gates

- **“Add a calculator button.”** Inspect existing buttons and available executables. If one app is clear, use a command, the calculator Font Awesome icon, and an available Main cell. Ask only if the app or target is ambiguous. Save/read back; do not open Calculator.
- **“Change Screenshot's icon to a camera.”** Locate the unique saved button, change its icon only, and retain executable, arguments, environment wrapper, action ID, and position exactly. Do not launch a screenshot to verify the artwork.
- **“Put a microphone toggle on Audio.”** Resolve the tab and what On means. Use a trustworthy read-only probe and explicit state-changing action(s); explain automatic polling. Preserve existing microphone presets. Do not test by muting/unmuting.
- **“Move this button to an occupied cell.”** Ask whether to swap or choose another cell; use `moveButton()` for an authorized swap. Never delete the destination button.

See [the project README](../../../../README.md) for current capabilities and [toggle helpers](../../../../public/toggles.mjs) for the optional microphone example.
