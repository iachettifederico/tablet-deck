---
name: deck-buttons
description: "Trigger: create buttons or slots, update buttons or slots, add a button or slot, edit a deck button or slot, calculator button, shortcut button, toggle button. Configure Tablet Deck controls from natural-language requests."
license: Apache-2.0
metadata:
  author: tablet-deck
  version: "1.0"
---

## Activation Contract

Handle button/Slot creation, updates, icons, placement, command-generated content, and related tab changes. Read `references/workflow.md` first. Skill installation, explanation, and proposals do not authorize saving changes.

## Hard Rules

- Use the authenticated localhost API; never expose credentials or sensitive arguments, or edit runtime files directly.
- Preserve unrelated controls, stable IDs, legacy icons, existing `content`, actions, multi-cell footprints, and working environment wrappers/arguments (including Flameshot where present). Isolate shared-action changes.
- Require `slot-content` before adding or changing command-generated content; validate it with `normalizeSlotContent()` from `public/content.mjs`. An older host requires an authorized update/restart, never a compatibility-bypassing save.
- Do not execute actions/probes, install tools, or restart services without separate explicit authorization. Never use `GET /api/content` or `GET /api/state` as inspection: connected clients/content reads can execute saved sources. Require trusted read-only content sources.
- Never expose or log private command definitions or sensitive arguments. Never overwrite occupied cells, silently resize, force stale revisions, or blindly retry uncertain writes.

## Decision Gates

| Intent / uncertainty | Action |
| --- | --- |
| Open an app, URL, or script | Configure `command`; launched does not mean completed. |
| Send keys | Configure `keys`; check prerequisites without sending keys. |
| Binary state | Configure `toggle`; resolve state source and On/Off meaning. |
| Command-generated content | Resolve a trusted read-only source, refresh interval, icon layout, and separate Action; explain that authenticated reads can start periodic execution after save. |
| Missing `slot-content` capability | Leave content unchanged; explain that the running host needs an authorized update/restart. |
| Ambiguous target, behavior, or destructive scope | Ask only necessary questions; wait. Infer obvious appearance and free placement. |

## Execution Steps

1. Read the current snapshot privately; resolve target IDs, content, footprints, and action references.
2. Translate intent using the reference; inspect prerequisites without executing an action or content source.
3. Build and validate the smallest candidate with existing model helpers, `normalizeSlotContent()`, and local Font Awesome data. Check unrelated records remain unchanged.
4. Save only an authorized change with the fetched revision. Read back through `/api/config`; verify target and preservation without reading content/state endpoints. Report conflicts or uncertain outcomes without claiming success.

## Output Contract

Return label, tab, human-readable position, action summary, save/read-back result, and blockers. State whether the action was executed; saving alone is not an execution test. Redact secrets; never ask the user to write JSON or find IDs.

## References

- `references/workflow.md` — API workflow, questions, examples, and repository contracts.
