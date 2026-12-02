# Tablet Deck

Turn an Android tablet into a personal computer control surface. Create buttons on the computer, arrange them in a grid, then tap them on the tablet to run commands, send keyboard shortcuts, or operate configurable toggles with actual-state feedback.

**First version:** browser-based, Wi-Fi-first, Linux Wayland or X11 host. No Android build, runtime npm dependencies, cloud account, or USB debugging required. Font Awesome is a pinned development-only asset source; the generated catalog ships with the app. Includes a custom illuminated control-pad icon.

## Quickstart

You need **Node.js 22+**, a tablet browser, and both devices on the same **trusted private network**. There are no runtime dependencies, so `npm install` is not required to run it.

```sh
git clone https://github.com/iachettifederico/tablet-deck.git
cd tablet-deck
npm start -- --lan
```

The service prints your private links (tokens shortened here; your address will differ):

```text
Tablet Deck

Computer editor (private):
  http://127.0.0.1:3210/editor#token=<secret>

Tablet — computer preview:
  http://127.0.0.1:3210/deck#token=<secret>
  http://192.168.1.20:3210/deck#token=<secret>

Trusted Wi-Fi only: HTTP is unencrypted. Do not expose this port to the internet.

Keep this process running. Ctrl+C stops the service.
```

| Link | Open it on | Purpose |
|---|---|---|
| `127.0.0.1:3210/editor` | The computer | Create, arrange and save buttons |
| `127.0.0.1:3210/deck` | The computer | Preview the deck the tablet sees |
| `<your-lan-address>:3210/deck` | The tablet | Tap buttons over Wi-Fi |

The `#token=` part pairs the browser; treat each link like a password. Lost them? Run `npm run links` to print the saved links again without starting a second server.

### Your first button

1. Keep the terminal running. Open the **private computer editor URL** printed there on the computer.
2. Click an empty cell. Set its label, icon, accent and position in **Appearance**; configure command-generated text in **Content** when needed, and its shortcut, command or toggle in **Action**.
3. Click **Add slot**, then **Save deck**.
4. On the tablet, open a **tablet link** printed by the service (also available under **Devices** in the editor header).
5. Tap a button. **Full screen** removes browser chrome where supported.

Use `npm start` without `--lan` for computer-only preview. Default port: **3210**. If the tablet cannot connect, check that the computer firewall permits inbound TCP on that port on your private network; the app does not change firewall settings. Guest networks often block device-to-device connections.

## Configure buttons with AI

This repository includes the [`deck-buttons` skill](.agents/skills/deck-buttons/SKILL.md). In Pi, run `/reload` after adding it to an existing session; project skills are discovered automatically on subsequent starts. Then describe the outcome, for example:

- “Add a calculator button to Main.”
- “Change Screenshot's icon to a camera without changing its command.”
- “Create a microphone toggle on Audio.”

To select the skill explicitly, use `/skill:deck-buttons` followed by your request. It inspects the saved deck, asks only necessary questions about ambiguous targets or behavior, and uses the authenticated editor API to save/read back authorized changes. It preserves unrelated controls and does not activate buttons to test them. The skill includes a [workflow and focused question prompts](.agents/skills/deck-buttons/references/workflow.md); no app installation, service restart, or configuration change occurs merely by loading it.

## Actions

### Send a keyboard shortcut

Keyboard actions require **wtype** on Wayland (used whenever `WAYLAND_DISPLAY` is set, for example under Hyprland) or **xdotool** with a valid `DISPLAY` on X11, on the service’s PATH. wtype holds modifiers with `-M`/`-m` and taps keys with `-k`, so `$mod+ret` becomes `wtype -M logo -k Return -m logo`; your compositor decides whether a virtual-keyboard combination triggers its own bindings. Input goes to the computer’s currently focused window—not to a particular application.

In the inspector’s **Action** tab, use the editor’s **modifier buttons** to add/remove modifiers, then type the key name. The **Will send** preview shows the actual key combination.

| Modifier         | Meaning                                                   |
|------------------|-----------------------------------------------------------|
| `super` / `$mod` | Super / Windows key; `$mod` is fixed to Super in this app |
| `ctrl`           | Control                                                   |
| `alt`            | Alt                                                       |
| `shift`          | Shift                                                     |

`$mod+ret` is accepted and saved as **`super+Return`**. `ret` means Return (Enter). This sends a key combination, not a terminal-launch command: it opens a terminal only if your window manager binds Super+Return to one. The app does not read your i3 configuration or change its bindings.

Examples: `ctrl+alt+t`, `$mod+ret`, `super+Return`, `ctrl+shift+s`, `XF86AudioPlay`. Other useful key names (XKB keysyms): `Escape`, `Tab`, `space`, `BackSpace`, and `F1`–`F12`. Existing combinations remain supported.

On a Nix-based system, an ephemeral environment can supply the keyboard tool without changing global configuration:

```sh
nix shell nixpkgs#nodejs_22 nixpkgs#wtype nixpkgs#xdotool --command npm start -- --lan
```

This command may download packages and requires flakes to be enabled. Alternatively, add wtype (Wayland) or xdotool (X11) through your existing system/package setup. Other host operating systems are not implemented.

### Run a command

Enter the **executable** and a **JSON array of string arguments** separately:

| Purpose         | Executable                 | Arguments                          |
|-----------------|----------------------------|------------------------------------|
| Open a website  | `xdg-open`                 | `["https://example.com"]`          |
| Run your script | `/absolute/path/to/script` | `["argument one", "argument two"]` |
| Harmless test   | `printf`                   | `["Hello from Tablet Deck\\n"]`    |

There is **no implicit shell**: `;`, `$()`, pipes, and redirection are literal argument characters.

For dynamic arguments such as **`notify-send $(date)`**, explicitly use a shell:

- **Executable:** `sh`
- **Arguments:** `["-c", "notify-send \"$(date)\""]`

The shell evaluates `date` each time you tap the button. Quoting `"$(date)"` passes its output as one notification message, including spaces. `sh`, `notify-send`, and `date` must be available on the computer; notifications require a working desktop notification session. This is an opt-in use of existing command execution, not automatic expansion for ordinary arguments.

If you explicitly configure a shell as the executable, you are granting that shell its full capabilities. Do not configure untrusted commands or interpolate untrusted input into the shell program. Actions run as your computer user, from the directory where the service was started.

**Run a command launches without waiting for the application to close.** The dashboard releases its activation slot once the operating system starts the process, so Calculator and other desktop apps can stay open while you use other buttons. A successful command response is `{ "ok": true, "launched": true }`, displayed as **launched**, not **done**. A missing executable still reports an error; a later exit code is not a completion result. Command input/output is discarded, with no implicit shell and no dashboard lifetime timeout. Use only trusted programs: this is an application launcher, not a bounded job runner. Applications remain subject to the operating system and may be closed by a user-service restart or logout.

**Keyboard shortcuts and toggle actions still wait for completion**, retain their **10-second / 64-KiB combined-output** limits, and keep the single in-flight activation lock. A plain command holds that same lock only during startup, never for its application's lifetime. Toggle state probes and post-write verification are unchanged. An interrupted connection never automatically repeats an action.

### Show command-generated Slot content

A Slot can show generic plain text from a command while retaining a separate tap **Action**. In the editor, select the Slot, choose **Content**, select command output, then set its executable, JSON string arguments, and refresh interval; configure its independent click behavior in **Action**. A date is only one command example, not a special date/time widget: `date` with `["+%H:%M"]` is a content source like any other. Do not run examples merely to configure them.

The refresh interval is an integer from 1 through 3600 seconds (the editor starts at 5). Content Slots keep the selected icon at 18px above or beside the text, or can be text-only; loading, empty output, and unavailable output are display states. Choose **Default**, **Large** (1.25×), or **Extra large** (1.5×) for output text only; icons and labels do not change, and larger text may need a larger Slot. Default is the existing size. A failed or empty content source does not disable or change the Slot's independent Action.

**Content reads execute saved commands.** Saving a source does not execute it, but after it is saved an authenticated editor or paired device reading content automatically runs it when its cache expires; visible clients poll it while active. Enabling dynamic content can therefore start periodic execution of already-saved data without a tap. Use only trusted, fast, read-only sources. Their trimmed stdout is visible to paired devices, so do not print secrets. Content sources run as the service user in the host environment: there is no implicit shell, but neither is there a hard read-only sandbox. Select a shell explicitly only when you intend to grant its full capabilities.

Each content run is bounded to 1.5 seconds and 16 KiB of combined output; at most eight run concurrently. Successful and failed results are cached for the Slot's refresh interval, and concurrent readers share an in-flight run. Private executable and argument definitions remain in the editor configuration; paired deck metadata exposes only the content type, refresh interval, and optional icon presentation fields. Do not treat `GET /api/content` as harmless inspection—it can execute configured sources. `GET /api/state` likewise continues to run configured toggle probes.

An older running host may not advertise `slot-content`; the editor keeps ordinary Slots usable and will not save command content to that host. Font choices additionally require `slot-content-font-size`: without it, default-sized content edits remain available, while an existing explicit font choice is protected from being erased. Update and restart that host before saving command-generated content or its font choice. User-facing documentation calls these controls Slots, while stored and API `buttons` keys and stable IDs remain unchanged.

### Create any command-based toggle

Choose **Action → Toggle**. Configure each command as an executable and a JSON array of string arguments:

| Field                       | Meaning                                                                                 |
|-----------------------------|-----------------------------------------------------------------------------------------|
| State-check command         | Exit **0** and print lowercase **`on`** or **`off`**; surrounding whitespace is ignored |
| First action command        | With no Off command: toggle. With an Off command: turn On                               |
| Turn off command (optional) | Adding this makes the first command On, and this second command Off                     |
| On label / Off label        | Display text only; default **On** / **Off**, for example Live/Muted or Enabled/Disabled |

There is no target restriction: control any host-accessible binary state. Tools/scripts must exist on the computer. Labels never change the state protocol: even if the On label is Live, the state command must print `on`, not `Live`. Failed commands, missing executables, timeouts and other output mean **Unavailable**, not Off. Unknown state prevents actions.

1. Enter the button name and choose a Font Awesome icon.
2. Fill the state-check and first-action executables/arguments.
3. Leave the Off executable empty for one-command toggle mode, or fill it for separate On/Off commands. The first heading updates automatically. Off arguments without an Off executable are rejected.
4. Optionally set the display labels. Blank labels default to On/Off; maximum60 characters. Long labels are ellipsized with full text in tooltips/accessible names.
5. **Add button / Apply changes → Save deck**. Refresh older editor/tablet pages once to load this UI. Unsaved drafts are not executed for preview.

**State checks run repeatedly. Use trusted, fast, read-only commands.** The app cannot make an arbitrary script read-only: a mutating probe can repeat side effects during polling. There is no implicit shell. For a shell program, explicitly select `sh` and arguments `["-c", "your trusted script"]`. Other executable/argument values are literal; commands run as your user. Device credentials can activate configured IDs but cannot read/edit command definitions.

Actual state normally refreshes about every two seconds on visible pages, independently per action. Probes are coalesced/cached for750ms; at most8 generic probes run concurrently. Each state subprocess is limited to1.5seconds/64KiB combined output; toggle-action subprocesses retain10seconds/64KiB. Many slow probes can lengthen a refresh cycle. Clients allow20seconds for state batches/activation, including pre/post checks. Graceful CLI shutdown allows35seconds for in-flight checks/actions. Dynamic state does not increment deck revisions; obsolete configurations/caches are invalidated.

A modern activation sends `{ "on": true }` or `{ "on": false }`. The host reads actual state, skips an action already satisfied, otherwise executes the single toggle command once or selects On/Off, then verifies the resulting state. Only an observed match confirms success. Concurrent actions remain excluded. Busy/offline/unknown controls do not pretend to be On or Off. Late polls cannot overwrite a newer action/configuration. Actions are never automatically retried, including after failed verification or lost connections.

**Older-page compatibility:** empty `{}` activation is now accepted: read actual state, infer its opposite, execute once and verify. This fixes the reproduced `Toggle activation requires only an on boolean.` failure path without accepting arbitrary payloads. Empty-body requests are inherently flips, not idempotent desired-state requests. Refresh old pages to get the new presentation.

#### Optional microphone example and existing presets

**Load microphone example** fills editable generic commands; it does not run them. It needs PipeWire/WirePlumber, `wpctl`, `sh` and `awk`. Its state script validates `wpctl get-volume @DEFAULT_AUDIO_SOURCE@` output and prints on/off. On uses `wpctl set-mute @DEFAULT_AUDIO_SOURCE@ 0`; Off uses1. System software mute is not an app's independent mute, physical privacy switch or proof of recording. This example does not change volume/select devices. Each custom invocation resolves the default independently: default changes between a probe/write are not atomic; failed verification causes an error, not a retry on another device.

Existing saved microphone actions keep their original provider/source-pinning checks; upgrading does not rewrite or migrate them. The editor displays equivalent editable commands and a legacy notice. Label-only edits retain the original action. Editing a command or explicitly loading the example converts the applied/saved draft into a generic toggle. Other saved buttons, icons, layout and pairing remain unchanged.

## Button icons: Font Awesome

The editor offers **Font Awesome only**: custom SVG uploads and emoji input are no longer shown.

In **Button details → Appearance**, expand **Choose a Font Awesome icon** to browse all **2,163 canonical Font Awesome Free 7.3.1 icon/style choices**: **1,422 Solid**, **169 Regular**, and **572 Brands**. Pro-only icons require a separate license and are not included.

Search names, aliases or keywords (for example `music`, `terminal`, `home`, or `GitHub`) across the entire catalog, optionally filter by style, and use **Previous / Next** to browse **60 results per page**. The result count shows the full match count; 60 is a display limit, not the catalog size. Click an icon to preview it, then **Add button / Apply changes → Save deck**. New buttons require an icon choice. Selecting an icon alone does not change the saved deck or its actions.

For **Toggle** actions, choose the **On** or **Off** preview before selecting a Font Awesome icon. The existing icon is the On/default image; the optional Off image is shown only for a confirmed Off state. **Use On icon for Off** clears the Off selection in the draft. Without a separate Off choice, existing buttons keep the same icon for both states. Unknown, busy or offline state uses the original/default image with the status/disabled presentation, not a guessed state. Both choices use the same local catalog and persist only after Apply/Add and Save; each retains the16KiB SVG limit and the deck retains its2MiB request limit. Images switch with verified/polled state; their selection does not change commands or labels.

The catalog loads from this computer only when you open the picker, once per editor page. Tablets do not download the full catalog. If loading fails, use **Retry loading icons**; your current icon remains unchanged. No CDN, webfont or internet connection is needed during use.

**Existing buttons are preserved.** Previously saved custom SVG and emoji icons still render; editing their label, position, accent or action does not silently replace their icon. Choose a Font Awesome icon when you want to replace one. No automatic migration or deletion occurs.

Font Awesome artwork is by Fonticons, Inc., licensed CC BY 4.0. Per-SVG attribution is retained; only the root color is set to light gray for the dark interface. See [third-party notices](THIRD_PARTY_NOTICES.md) and the [bundled upstream license](public/fontawesome/LICENSE.txt). Brand marks identify their respective products/services and do not imply endorsement.

Icons remain SVG image data internally, rendered through image elements rather than inserted as page markup. Existing byte/encoding validation remains in place. The complete configuration request is limited to **2 MiB**; other API request bodies retain their **64 KiB** limit. Invalid or oversized saves do not modify the stored deck.

## Tablet deck-only view

Open **`/deck`** on the same computer address and port for the dedicated control surface. It shows only the grid, fitted to the browser viewport—no branding bar, introduction, editor controls, or footer. Action/error messages appear as temporary overlays rather than moving the grid.

New tablet and preview links open this view by default. If you are already paired, change only the URL path to `/deck`, or choose **Deck view** on the original `/` page; the saved device pairing is reused on the same origin. `/editor` remains the desktop editor, and the original `/` page remains available with its fullscreen/pairing controls. Tap the small floating icon in the top-right corner to enter or exit fullscreen. Its icon and accessible label follow the actual fullscreen state, including exits through browser controls or Escape. It floats above the deck without moving the grid. If the browser does not support or allow fullscreen, the app shows a message instead. Browser address/navigation bars are separate from app UI and their fullscreen behavior depends on the browser.

## Arrange your deck

The desktop editor uses a compact header, a centered preview with approximately104px square keys for a standard four-column layout, and a420–520px inspector. Larger grids scale within the preview and scroll when needed rather than stretching keys across the window. At960px and below, the inspector stacks below the deck. The tablet views keep their existing layout.

- New empty cells default to **Run a command**. Editing a saved keyboard shortcut, command or toggle retains its existing action type.
- **Appearance / Action** separate visual settings from command and shortcut configuration. Keyboard arrows and Home/End navigate these inspector tabs without changing deck tabs.
- **Add button / Apply changes** and **Delete** stay below the independently scrolling inspector. Required fields automatically reveal their pane and any folded command group before showing a validation error.
- The **grid dimensions** control beside the deck tabs opens the grid-size settings; **Devices** in the header contains pairing links, device management and **Forget pairing**. Escape closes these popovers.
- Toggle state/action/optional-Off commands have expandable groups; the existing verification rules and independent On/Off icons are unchanged.

- Click a populated cell to edit its button, then **Apply changes**.
- Set **Columns wide** and **Rows tall** from1 through8 to make one button cover a rectangle. A missing span remains a legacy one-cell button; the editor does not add default span fields merely by loading it.
- Every covered cell belongs to its anchor button, so it is neither an empty add target nor a second action target. New buttons must fit wholly inside unused cells.
- Dropping near the right or bottom edge aligns the full button inside the grid. Occupied cells still require a valid swap; edge alignment never bypasses overlap checks.
- Dragging one-cell buttons to an occupied cell still swaps them. Larger buttons swap only when both full rectangles fit without overlapping any other button; otherwise the draft is unchanged.
- Column/row fields provide an alternative to dragging.
- Set grid dimensions from **1×1 through 8×8**. Move or delete any button whose full footprint would be out of bounds before shrinking.
- Click **Save deck** to persist edits and update the tablet. Tablet changes appear within approximately two seconds while the page is visible.
- **Reload saved** discards local edits after confirmation. Stale saves are rejected rather than silently overwriting another editor’s changes.

An applied button draft is separate from unsaved text in the inspector: click **Add button / Apply changes** before **Save deck**. Closing a page warns about applied-but-unsaved deck changes. A current host advertises multi-cell support to the editor; if an older running host does not advertise it, span controls are disabled and one-cell saves still work. Update or restart that host before saving a multi-cell button.

## Manage paired devices

In the computer editor header, open **Devices**:

- The initial **Tablet** device has its own saved connection links.
- Enter a name and click **Add device** to issue a separate credential (up to 16 devices).
- Open that device’s link on the intended tablet; use its **Preview** link to test on the computer.
- **Revoke device** invalidates that device’s copied links and saved browser credentials, including after a restart. Other devices and button configuration are unaffected. A revoked client returns to the pairing screen.

Device changes are saved immediately and are independent of **Save deck**. Adding or revoking devices does not discard your unsaved button edits. A device link is a bearer credential: devices sharing the same link are indistinguishable, so create separate entries when you need independent revocation.

## Icon and home-screen shortcut

The app includes original SVG artwork plus 192px and 512px PNG launcher icons. In the tablet browser, try **Add to Home screen** to create a shortcut; behavior varies by browser. Pairing is remembered in browser local storage when available.

**This HTTP LAN version is not a fully installable/offline Android PWA or native APK.** A manifest and icon alone do not establish installability: Android generally requires a secure HTTPS context for a full PWA. HTTPS/native packaging and reliable standalone installation are future work, not claimed features.

## Security and pairing

- **Trusted LAN only. HTTP is unencrypted.** Anyone able to observe or modify that traffic may steal pairing credentials and trigger configured actions. Do not use public Wi-Fi, port forwarding, internet exposure, or untrusted shared networks.
- The editor requires a separate secret **and** a loopback connection using `127.0.0.1` or `localhost`. Tablet credentials cannot read command definitions or change configuration.
- The tablet sends a button ID and, for toggles only, a desired `on` boolean—never an executable, audio target ID or arbitrary command payload. Paired devices may read the current configured microphone's name/mute state and explicitly mute/unmute it.
- Pairing links are bearer secrets. They are stripped from the address bar after loading and stored in browser local storage. Anyone with access to that browser profile may recover them.
- Pairing survives service restarts. Each named device has a separate token; revoke it from **Devices** in the computer editor to deny subsequent requests. Revoking does not undo an action already running. **Forget pairing** clears only that browser’s saved token and does not revoke a copied link.
- Run `npm run links` in this project to recover the saved editor and device links without starting another server. Add `-- --port 1234` or `-- --data-dir path` if using nondefault settings.
- The app stores button configuration in `.tablet-deck/config.json` and private credentials in `.tablet-deck/pairing.json`. Credentials must remain owner-only (mode 600); malformed or public credential files fail closed rather than resetting tokens. Back up the directory privately: it contains command arguments and bearer secrets.
- Upgrading from the original runtime-only credentials requires one final re-pair. Existing buttons/actions are unchanged. Afterward, restarting no longer requires new links.
- Concurrent pairing updates use an exclusive `pairing.lock` and atomic replacement. If a process crashes mid-update, stop all instances and inspect the lock before manually removing it. Never delete pairing data as routine troubleshooting: that would invalidate every saved credential.

## Options

```sh
npm start -- --help
npm start -- --lan --port 3210 --data-dir .tablet-deck
```

| Option              | Default        | Meaning                                                                  |
|---------------------|----------------|--------------------------------------------------------------------------|
| `--lan`             | Off            | Listen on all IPv4 interfaces rather than loopback only                  |
| `--port <number>`   | `3210`         | TCP port, 1–65535                                                        |
| `--data-dir <path>` | `.tablet-deck` | Configuration location, relative to the starting directory               |
| `--links`           | Off            | Print saved connection links and exit; never creates missing credentials |
| `--quiet`           | Off            | Suppress secret startup links, for service/journal use                   |
| `--help`            | —              | Print help and exit                                                      |

Stop a manually started process with **Ctrl+C**. Startup is manual unless you explicitly install the user service below. No command changes firewall/network configuration.

## Start automatically at graphical login

On this Linux Wayland or X11 systemd setup, the optional user service starts with your graphical session and stops with it. It runs as your own user, not root. Moving this project or changing the installed Node location requires updating the unit.

1. Stop any manually running Tablet Deck server to free port 3210.
2. On Nix, root Node and the keyboard tools locally so garbage collection cannot remove them:
   ```sh
   nix build nixpkgs#nodejs_22 --out-link .tablet-deck/node
   nix build nixpkgs#wtype --out-link .tablet-deck/wtype
   nix build nixpkgs#xdotool --out-link .tablet-deck/xdotool
   ```
   3. Inspect the proposed unit (no installation):
   ```sh
   npm run service:preview
   ```
   4. Explicitly install, enable and start it:
   ```sh
   npm run service:install
   ```
   5. Recover your saved links with `npm run links` and pair once after upgrading from the original runtime-only version.

The installer writes `$XDG_CONFIG_HOME/systemd/user/tablet-deck.service` (normally `~/.config/systemd/user/tablet-deck.service`) and enables it under `graphical-session.target.wants`. It never overwrites a different existing unit. It captures the current executable search path, adds the project-rooted wtype and xdotool, and uses the managed Node location found on PATH. Keep the project and `.tablet-deck/xdotool` link in place. No package fetch occurs during login.

When the user-service manager lacks both `WAYLAND_DISPLAY` and `DISPLAY`, the launcher asks logind for your primary X11 session instead of hard-coding a display number. `XAUTHORITY` is inherited from the manager or defaults to `~/.Xauthority`; custom authentication locations must be supplied by your session environment. Hosts without an X11 session or a graphical-session systemd target need a different startup integration. Current local IP addresses are checked per request, so obtaining Wi-Fi after startup does not require a restart; an actual IP-address change can still require opening a new address/link or configuring a stable local address.

```sh
systemctl --user status tablet-deck.service
systemctl --user restart tablet-deck.service
systemctl --user stop tablet-deck.service
systemctl --user disable --now tablet-deck.service  # Turn off autostart; preserves buttons and pairing
journalctl --user -u tablet-deck.service --no-pager -n 30
```

The unit uses `--quiet` and discards normal output so private links do not enter the journal. Error diagnostics remain available there. Restarts retain pairing; use **Revoke device**, not a restart, to invalidate a tablet’s credential.

## Development and verification

```sh
npm ci --ignore-scripts        # Install the pinned development asset package
npm run icons:check           # Check shipped catalog/license against that package
npm test
npm run check
node scripts/browser-smoke.mjs  # Requires Firefox on PATH; uses an isolated profile
python3 scripts/generate-icons.py  # Optional: regenerate launcher PNGs; Python standard library only
```

To intentionally regenerate the shipped Font Awesome catalog after updating its exact dependency pin and the expected version/style counts in `public/icons.mjs` and the coverage tests, run `npm run icons:build`, then `npm run icons:check` and the tests. Keep `public/fontawesome/catalog.json` and `LICENSE.txt` with the app: normal startup needs neither npm installation nor the upstream package. Generation preserves original SVG attribution and paths and sets the root presentation color; it never fetches assets at runtime.

Tests use isolated directories inside the project and harmless executables. Generic-toggle and legacy microphone API/Firefox checks use fake commands, a fake `wpctl` and isolated state; they never mutate your real controls/microphone. They cover one/two-command modes, default/custom labels, independent state, empty-body compatibility, desired-state idempotency, external changes, unavailable/time-bounded probes, write failures, concurrent taps, focus and stale-poll protection. Real-hardware microphone switching remains a manual check. Keyboard integration tests use a fake xdotool to verify exact dispatch without typing into your desktop. The Firefox smoke test exercises creating, positioning, dragging, saving, tablet activation, live updates, and a narrow viewport; screenshots are written to ignored `artifacts/`. These checks do not prove real hardware keyboard injection or on-tablet browser behavior.

## Tabs and independent grids

Use the tab strip above the deck to choose a named tab. In the desktop editor, **Add tab**, **Rename**, and **Delete** manage up to16 tabs; names are trimmed and limited to60 characters. A tab has its own 1×1–8×8 grid, button positions, and dimensions, while configured actions remain shared. Deleting the final tab is disabled, and deleting a populated tab asks for confirmation before changing the unsaved draft.

On tablet views, swipe left across the deck to advance and right to go back. Swipes stop at the first and last tab rather than wrapping; short or vertical gestures continue to behave as ordinary scrolling/tapping. Tabs are local to each browser: choosing Audio on a tablet never switches the editor or another device. The tab strip scrolls horizontally for long names, while `/deck` keeps it in a small viewport-fitted row above the grid.

Click **Save deck** to persist tab and grid changes. Reloading the page keeps the browser's selected tab when it still exists, otherwise it safely selects the first tab. Applied but unsaved edits remain in the browser while you navigate between tabs.

### Migration

Saved single-grid decks remain schema version 1 until an editor explicitly saves the schema version 2 tabbed form. The browser adapts a legacy deck in memory as a Main tab without rewriting configuration files at startup; the first explicit **Save deck** writes schema version2 with `tabs` and shared `actions`. Schema2 decks require an older editor/tablet page to refresh before saving, preventing a stale one-grid client from erasing tabs. Existing buttons, actions, icons, pairing, and generic toggle behavior are retained.

## Architecture and next steps

| Boundary          | Location                                                                 | Responsibility                                                                 |
|-------------------|--------------------------------------------------------------------------|--------------------------------------------------------------------------------|
| Host service      | `src/server.mjs`                                                         | Authentication, validation, persistence, action execution                      |
| Toggle state      | `src/command-toggles.mjs`, `public/toggles.mjs`                          | Bounded per-action probes, one/two commands, verified state and display labels |
| Legacy microphone | `src/microphone.mjs`                                                     | Compatibility for original saved presets without automatic migration           |
| Command line      | `src/cli.mjs`                                                            | Local/LAN binding, quiet startup and saved connection links                    |
| Pairing authority | `src/pairing.mjs`                                                        | Private persistent per-device credentials, atomic updates and revocation       |
| Login startup     | `src/user-service.mjs`, `src/service.mjs`, `scripts/install-service.mjs` | Session discovery and explicit user-service installation                       |
| Grid model        | `public/model.mjs`                                                       | Placement, swaps, resize, button/action relationships                          |
| Browser client    | `public/app.mjs`                                                         | Desktop editor and tablet controls                                             |
| Visual identity   | `public/icon.svg`, `public/icon-*.png`                                   | Custom control-pad artwork                                                     |

Actions and button identities are independent of placement. The renderer dispatches by layout type; only `grid` is accepted today. A future freeform or panel layout can reuse execution and pairing. USB transport, native Android packaging, and HTTPS are deferred. A connected USB cable alone does not provide an application data channel.

Generic one/two-command toggles and display labels are implemented; reported state is separate from persisted layout/action configuration. Later roadmap (not implemented): sliders and richer computer-to-tablet state such as currently playing music and recent notifications. Keep control interactions separate from reported state so future widgets can both send input and display updates.

## License

MIT. See [LICENSE](LICENSE). Bundled Font Awesome Free icons are licensed CC BY 4.0; see [third-party notices](THIRD_PARTY_NOTICES.md).
