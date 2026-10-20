---
name: deck-buttons
description: "Trigger: create buttons, update buttons, add a button, edit a deck button, calculator button, shortcut button, toggle button. Configure Tablet Deck controls from natural-language requests."
license: Apache-2.0
metadata:
  author: tablet-deck
  version: "1.0"
---

## Activation Contract

Handle button creation, updates, icons, placement, and related tab changes. Read `references/workflow.md` first. Skill installation, explanation, and proposals do not authorize saving changes.

## Hard Rules

- Use the authenticated localhost API; never expose credentials or sensitive arguments, or edit runtime files directly.
- Preserve unrelated controls, stable IDs, legacy icons, and working environment arguments. Isolate shared-action changes.
- Do not execute actions/probes, install tools, or restart services without separate explicit authorization. Connected clients may run saved toggle probes; require trusted read-only checks.
- Never overwrite occupied cells, silently resize, force stale revisions, or blindly retry uncertain writes.

## Decision Gates

| Intent / uncertainty | Action |
| --- | --- |
| Open an app, URL, or script | Configure `command`; launched does not mean completed. |
| Send keys | Configure `keys`; check prerequisites without sending keys. |
| Binary state | Configure `toggle`; resolve state source and On/Off meaning. |
| Ambiguous target, behavior, or destructive scope | Ask only necessary questions; wait. Infer obvious appearance and free placement. |

## Execution Steps

1. Read the current snapshot privately; resolve target IDs and action references.
2. Translate intent using the reference; inspect prerequisites without executing the action.
3. Build and validate the smallest candidate with existing model helpers and local Font Awesome data. Check unrelated records remain unchanged.
4. Save only an authorized change with the fetched revision. Read back through the API; verify target and preservation. Report conflicts or uncertain outcomes without claiming success.

## Output Contract

Return label, tab, human-readable position, action summary, save/read-back result, and blockers. State whether the action was executed; saving alone is not an execution test. Redact secrets; never ask the user to write JSON or find IDs.

## References

- `references/workflow.md` — API workflow, questions, examples, and repository contracts.
