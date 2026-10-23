# Panel kit (v1, revision 1.3)

The compact config-panel look and behaviour shared by Penumbra (lights), Slow Doors (walls) and Heightmaps (regions). It came out of Penumbra's light panel, which is now built on it with no visible change.

## How it ships: vendored

**Installing or updating it in a module: follow `INSTALL.md`** (a checklist per module, safe to run at any time).

- Each module keeps its own copy of this `kit/` folder, synced from one source. Users install nothing extra and every module still works on its own.
- **Never edit a copy in one module only.** Change the source, then copy it into every module. Drift between copies is the one real risk.
- Nothing is global. Every class, localStorage key and injected style sheet carries the module's own **prefix** (`pn` Penumbra, `sd` Slow Doors, `hm` Heightmaps). Two modules carrying different kit versions therefore never fight. That's why the CSS lives in `kit.js` (`kitCss(prefix)`) and is injected per prefix, instead of a static `.css` file.

## Setup in a module

```js
// scripts/panel.js
import { createKit } from "../kit/kit.js";
export const kit = createKit({
  prefix: "sd",
  storeKey: "slow-doors.panel.collapsed",          // remembered collapse state (per client)
  i18n: {                                          // getters: read once i18n is ready
    get menuHint() { return game.i18n.localize("SLOWDOORS.Menu.Hint"); },
    get menuError() { return game.i18n.localize("SLOWDOORS.Menu.Error"); }
  }
});
// at init (the kit's CSS for this prefix, and quicker (?) tooltips):
kit.installStyles();
```

`createKit` also takes `tooltipDelay` (ms before a (?) tooltip shows; default 150, Foundry's own is 500).

Remember to add `kit/` to the module's release zip.

## What's in it

| Part | Use |
|---|---|
| `kit.ui.row(label, hint, control, {cls})` | One grid row: label + (?) tooltip, then the control. |
| `kit.ui.select(name, current, [[value, label], …])` | A select. |
| `kit.ui.number(name, value, {min, max, step, placeholder, unit})` | A number box with its unit in a fixed column. |
| `kit.ui.range(name, value, min, max, step, unit, {placeholder, ends})` | Slider + number box, linked. The box carries the name and saves; blank means the default (its placeholder). `ends: ["Light", "Floor"]` puts words either side of the slider. |
| `kit.ui.button(cls, icon, label, hint)` | A button with a tooltip. |
| `kit.ui.finish(app, root, section)` | After a section is in the window: its legend collapses it (key from `data-<prefix>-key`), and its sliders are linked. |
| `kit.helpIcon(text)`, `kit.addHelp(label, text)` | (?) tooltips. They sit on the icon only, never the whole label. |
| `kit.makeCollapsible(app, head, getBoxes, key)` | Any heading collapses any boxes; the state is remembered. |
| `kit.compact.hintsToTooltips(content)` | Turns core hints into (?) tooltips. |
| `kit.compact.makeDialogCollapsibles(app, content, {skip})` | Makes every core legend and h2–h4 heading collapsible. A fieldset with one row of fields (Tagger) is left alone; `skip(fieldset)` overrides that. |
| `kit.compact.pinFooter(root)` | The window's footer (submit button and switches beside it) stays at the bottom while the rest scrolls under it. |
| `kit.compact.removeDuplicateSections(root)` | Removes copies of sections that other modules add on every render (Tagger). |
| `kit.menu.attach(root, {fields, fieldItems, sectionItems, enabled})` | Right-click menu per field row and per section heading. Shift + right-click opens the browser's own menu. Your module supplies the items. |
| `kit.menu.open(x, y, items)`, `kit.menu.close()` | The menu itself. Items are `{info, label}` or `{label, icon, disabled, action}`. |
| `kit.menu.copyItem(el, value, label)`, `kit.menu.pasteItem(el, {some, none}, show)` | Copy and paste between fields (this client). |
| `kit.setFieldValue(el, v)` | Sets a field as if the user typed it, firing input and change events. |

### Markup it styles

- A section: `<fieldset class="<p>-section" data-<p>-key="…"><legend>…</legend><div class="<p>-grid">rows…</div></fieldset>`.
- Rows that don't apply get `<p>-na` (dimmed, never hidden).
- `<p>-note` for a small note under the rows, `<p>-actions` for a right-aligned button row.
- Put `<p>-compact` on the application element to tighten a whole core sheet: spacing, the kit's box height, hidden hints, and Foundry's rows on the kit's control column (tick boxes at its start).

### The look, in one place

CSS variables per prefix (on `:root`), so a tweak is one line: `--<p>-ctl-h` (every box, select and button in a row, kit's and Foundry's alike: 22px), `--<p>-row-gap` (between rows: 3px), `--<p>-label-w` (the label column, kit rows and Foundry's alike: 45%; every box, slider and tick box starts after it), `--<p>-section-gap` (between sections: 4px), `--<p>-section-margin` (extra space above a section: 0), `--<p>-title-lh` (section title line height: 1.2), `--<p>-title-size` (section titles: a point above the rows), `--<p>-title-indent` (0.9em), `--<p>-unit-w`. Row labels take Foundry's own label colour from the same window (`--<p>-label-colour`, set by `ui.finish`) and capitalise every word.

## The rule that keeps it small

Something goes into the kit only once **two** panels need it. Anything about lights, walls or regions stays in its module.

These parts are still in Penumbra. They're candidates to move once a second panel needs them:

- **Live editing:** fields apply as you type; closing without saving puts them back; a Preview switch shows the saved state, with changed fields marked in red. In Penumbra this is tied to replacing Foundry's light preview.
- **Penumbra's menu items:** reset to default or preset, update preset, set as world default, apply to selected lights.

## Version

Revisions (`KIT_REVISION`, also on the injected style sheet as `data-kit-revision`):
- 1.3 (2026-10-20): sections about a third as far apart (4px, no extra margin, shorter titles); one control column at 45% for kit rows and Foundry's rows alike, Foundry's tick boxes moved from the far right into it.
- 1.2 (2026-10-18): one height for every box and select (22px; core's too, through --input-height) and one gap between rows (3px); 1.1's 19px number boxes were too small.
- 1.1 (2026-10-18): number boxes 19px (core's in compact sheets too); titles a point larger and indented; labels in core's label colour, every word capitalised; (?) tooltips after 150 ms; one-row fieldsets not collapsible; `compact.pinFooter`.

`KIT_VERSION` is 1. If a change ever breaks markup or class names, bump it. Each module keeps working with whichever version its own copy carries.
