# Review command-generated slot content

This isolated visual draft compares optional small icons with command-generated text. It does not run commands, read credentials, call the deck API, use persistent browser storage, or change your saved deck.

## Open the draft

```sh
node design/command-slot-content/server.mjs
```

Open **http://127.0.0.1:3211/** on the host computer. The allowlisted server binds only to loopback and serves this draft's assets, never runtime files.

## Try it

1. Compare 1×1, 2×1 and 2×2 slots.
2. Open **Tweaks** to compare icon-above, icon-beside and text-only layouts; adjust text scale.
3. Use **Appearance** to change the label, optional icon or accent.
4. Use **Content** to edit sample output and preview ready/loading/empty/error states. Command fields are illustrative, not executable.
5. Open **Action** to see how the existing Firefox calendar action stays independent. Clicking a preview slot never opens Firefox.

All output is explicitly sample text. Long output is height-bounded in compact slots; a capacity warning identifies samples that do not fit every size, and the full value remains in the accessible name and tooltip. The draft's layout alternatives and text-scale control are design exploration, not a promised final configuration format.

## Scope and next step

The existing production interface and backend are untouched by this draft. Design skill Checkpoint 1 is approved; Checkpoint 2 requires visual approval before integration. See [feature tasks](../../odd/tasks/command-slot-content.md) and [design tokens/assets](brand-spec.md).

Font Awesome artwork is copied from the existing local catalog; see [the project notices](../../THIRD_PARTY_NOTICES.md) and [license](../../public/fontawesome/LICENSE.txt). No fonts, scripts, icons or services are loaded from a CDN.
