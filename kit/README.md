# Panel kit (v1, revision 1.6.5)

The compact config-panel look and behaviour shared by Penumbra (lights, `pn`), Slow Doors (walls, `sd`), Penumbra – Wall Murals (walls, `pwm`) and Heightmaps (regions, `hm`). It came out of Penumbra's light panel, which is now built on it with no visible change.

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
| `kit.ui.range(name, value, min, max, step, unit, {placeholder, ends, rest})` | Slider + number box, linked. The box carries the name and saves; blank means the default (its placeholder). `ends: ["Light", "Floor"]` puts words either side of the slider. `rest`: where the slider sits while the box is blank (for a default that isn't one number, e.g. "Auto"); without it a numeric placeholder, otherwise the slider stays put. |
| `kit.ui.range(…, {curve, zeroAt, end, snap})` | A **weighted** slider in a kit row (any of those options makes it one). See *Weighted slider* below. Wired by `ui.finish`. |
| `kit.ui.range(…, {scale: 100})` | A 0–1 field shown as 0–100 % (any scale): the box and slider work in shown units (min, max, step, placeholder, rest too), the named field keeps the value. |
| `kit.ui.legend(title, {icon, hint, toggle: {name, checked, hint}})` | A section's legend; `toggle` puts an on/off box in it instead of an "Enabled" row. Off dims the section's body (`<p>-off`). See *Sections* below. |
| `kit.ui.sub(key, title, rows, {hint, note, types, cls, grid})` | A sub-group inside a section: a title line (title, (?) hint, muted note on the right) and its own rows. Collapses from its title, remembered under `key`. `grid: false`: the body goes in as it is (not grid rows). |
| `kit.followSelect(root, scope, select, {hide})` | Dims (or hides) every `[data-<p>-types="a,b"]` sub-group or row in `scope` unless the select's value is one of them, and follows the select. Returns its update function. |
| `kit.handOver(subOrSection, note)` | Another module has taken these settings over: rows dimmed but usable, an italic note under the title ("Glass from the Mural section"). `null` hands them back. |
| `kit.fieldValue(el)` | A field's value typed for saving: checkbox → boolean; select → value or null; text, `<file-picker>`, colour, textarea, `[data-<p>-text]` → text or null when empty; number, range → number or null; a multiple select → its values. |
| `kit.keepScroll(app, root)` | Keeps the sheet's scroll position through re-renders. Call on every render. See *Sections* below. |
| `kit.settings.compact(root, {module, short, skip})` | This module's rows in Foundry's Game Settings: a title line with one line of description under it, the full description behind a (?). See *Game Settings* below. |
| `kit.ui.button(cls, icon, label, hint)` | A button with a tooltip. |
| `kit.ui.finish(app, root, section)` | After a section is in the window: its legend collapses it (key from `data-<prefix>-key`), and its sliders are linked. |
| `kit.helpIcon(text)`, `kit.addHelp(label, text)` | (?) tooltips. They sit on the icon only, never the whole label. |
| `kit.makeCollapsible(app, head, getBoxes, key)` | Any heading collapses any boxes; the state is remembered. |
| `kit.compact.hintsToTooltips(content)` | Turns core hints into (?) tooltips. |
| `kit.compact.makeDialogCollapsibles(app, content, {skip})` | Makes every core legend and h2–h4 heading collapsible. A fieldset with one row of fields (Tagger) is left alone; `skip(fieldset)` overrides that. |
| `kit.compact.pinFooter(root)` | The window's footer (submit button and switches beside it) stays at the bottom while the rest scrolls under it. |
| `kit.compact.pinTop(root, elements)` | The counterpart: `elements` (in that order) go into one sticky block first in the form, which stays at the top. Call it on every render with the current elements; anything else in the block (a stale copy) is removed; `[]` unpins. The tab bar can go in. |
| `kit.footerSwitch(root, {key, label, hint, checked, onChange})` | A labelled checkbox beside the submit button (Preview, Loop). Same switch per `key` on every render; `onChange(checked, event)` is the module's; its change event doesn't reach the sheet. Returns `{label, box}`. |
| `kit.weighted(input, options)` | A weighted slider on a field the kit doesn't own (a Foundry row, the settings window). Returns a handle. |
| `kit.weightedOf(input)` | The handle of a weighted field (`{slider, box, input, setRange(min, max), refresh()}`). |
| `kit.weightedScale({min, max, mid, zeroAt, below})`, `kit.snapNear0` | The curve and the near-0 steps on their own (also exported from `kit.js`). |
| `kit.wireWeighted(root)` | Wires weighted rows built with `ui.range` (`ui.finish` already does). |
| `kit.compact.removeDuplicateSections(root)` | Removes copies of sections that other modules add on every render (Tagger). |
| `kit.menu.basic(root, {enabled, fields, defaultOf, rows, labels})` | The ready-made right-click menu, one line per render: Copy, Paste and Reset to default on a row; Reset all on a section's legend or a sub-group's title. A field's default is blank when it shows its default as a placeholder (weighted and % rows too); `defaultOf(el)` overrides. `rows`: extra row selectors (`".pwm-prow"`). |
| `kit.menu.attach(root, {fields, fieldItems, sectionItems, enabled, rows})` | Right-click menu per field row and per section heading (and sub-group title), items supplied by the module. Shift + right-click opens the browser's own menu. One menu per click: the innermost module's wins. |
| `kit.menu.open(x, y, items)`, `kit.menu.close()` | The menu itself. Items are `{info, label}` or `{label, icon, disabled, action}`. |
| `kit.menu.copyItem(el, value, label)`, `kit.menu.pasteItem(el, {some, none}, show)` | Copy and paste between fields (this client). One clipboard for every module's kit (1.6.4): copy in Slow Doors, paste in Murals. |
| `kit.setFieldValue(el, v)` | Sets a field as if the user typed it, firing input and change events. |

### Weighted slider

For open-ended values where most of the travel should go on the useful low range (heights, elevations). Two ways in, the same options:

```js
// A kit row: the named field is a hidden number input beside the slider and box.
kit.ui.row(L("Top"), L("TopHint"), kit.ui.range(name("top"), f.top ?? "", 0, maxTop, 0.5, units,
  { curve: { mid: maxTop / 4 }, end: { at: "max", value: null, label: L("NoTop") } }))
// A Foundry row (or the settings window): its own input stays, hidden, and still saves.
const h = kit.weighted(root.querySelector('input[name="elevation"]'),
  { min: -10 * d, max: 100 * d, curve: { mid: 5 * d }, zeroAt: 0.15, snap: "near0" });
h.setRange(lo, hi);   // a live range (Door Top follows Door Bottom)
```

- `min`, `max` (ui.range's own arguments): the slider's ends. The box takes any value; past either end the slider pins there.
- `curve: { mid }`: the value at halfway. Exponent k = log((mid − min) ÷ (max − min)) ÷ log 0.5, value = min + (max − min) · p^k. A p² curve is `mid` at a quarter of the range. No curve: linear.
- `zeroAt` (a range below 0): 0 sits at that part of the travel (0.15); above it the curve runs 0 → max with `mid` still at halfway, below it a gentler one (`curve.below`, 1.5) down to min.
- `end: { at: "min" | "max", value, label }`: that end means "none". The slider there gives `value` (null = blank); the box shows `label` for it and reads blank or any word ("inf", "∞", "none", the label) back as it. Wall Top: `{ at: "max", value: null, label }`; Default Wall Height: `{ at: "min", value: 0, label: "Infinite" }`.
- `snap`: a function, `"near0"` (0.5 under 10, 1 under 50, 5 above), or a step; else `step`. Typed values aren't snapped.
- `placeholder`, `rest` (no `end`): shown / where the slider sits while the field is blank.
- `units` (kit.weighted): text after the box, in the unit column.

Every change is set on the field with **input** while dragging and **change** on release or a typed value, as if typed there, so the module's own saving and previewing see it. Throttling saves while dragging stays in the module (it belongs with live editing). `linkSliders` leaves weighted rows alone (classes `<p>-wslide`, `<p>-wslider`, `<p>-wbox`, `<p>-wvalue`). `kit.weighted` removes `slim` from its Foundry row, so the slider spans like Foundry's slider rows.

### Sections: sub-groups, an on/off legend, handing over, scroll

```js
section.innerHTML = kit.ui.legend(L("Legend"), { icon: "fas fa-hourglass-half", toggle: { name: name("enabled"), checked: effective.enabled } })
  + kit.ui.sub("sd:bars", L("Bars"), rows, { hint: L("BarsHint"), note: L("BarsTypes"), types: "swing,slide" })
  + kit.ui.sub("sd:glass", L("Glass"), glassRows, { hint: L("GlassHint") });
kit.ui.finish(app, root, section);                                   // legend + sub-groups collapse, the box dims, sliders wired
kit.followSelect(root, section, 'select[name="animation.type"]');   // types: dim what doesn't apply
kit.handOver(section.querySelector('[data-sd-key="sd:glass"]'), muralHasGlass ? L("GlassFromMural") : null);
kit.keepScroll(app, root);                                           // last, on every render
```

- **The legend's box is a named field.** Foundry's sheets submit every named field, so give it the *effective* value (the item's own setting, else the world default): a wrong default shown there gets saved.
- **A sub-group that doesn't apply is dimmed once** (`<p>-na` on the sub-group; rows inside it aren't dimmed again). Its title stays a little brighter than its rows (0.75 against 0.4), and so do sub-group titles in a section whose on/off box is off, so the titles still read at a glance.
- **Another module's kit section** (a `<x>-section` with its `data-<x>-key`, any prefix or kit version) is left alone by `compact.makeDialogCollapsibles`: it collapses itself (1.6.4; before, its legend got a second arrow).
- **Sub-group titles are indented** (`--<p>-sub-indent`, 0.9em; the line under them stays full width).
- **Handed over, not hidden:** when the other module hands control back (its box unticked), the rows are right there.
- **keepScroll** remembers each scroller in the window (by a stable key: its path of tag, first class and `data-tab`) when the *user* scrolls it (a scroll within 600 ms of a wheel, key, pointer or touch), puts back any scroll the user didn't make, and restores the positions after each render. One keeper per window, shared by every module (and kit version) working in it, so Slow Doors and Wall Murals in the same wall window don't fight.
- A pinned top block (`compact.pinTop`) also carries a shadow in the window colour over the scroller's top padding, for a scroller whose padding the kit didn't measure.

### Game Settings

Foundry's Game Settings window is shared by every module, so the kit touches only this module's rows (fields named `<module>.<key>`), never the window or another module's page.

```js
Hooks.on("renderSettingsConfig", (app, element) => {
  const root = element instanceof HTMLElement ? element : element?.[0];
  kit.settings.compact(root, { module: MODULE_ID });
});
```

- **Title line, then one line of description:** title, (?) and control on the first line; one line of description under it, in the description's own colour and font (it is a `p.hint` too), cut with "…" if the window is too narrow.
- **That line** is the setting's name key with `.Short` for `.Name`: `PENUMBRA.Bounce.Feature.Name` → `PENUMBRA.Bounce.Feature.Short` ("Light landing on the floor"). Or pass `short` (a map by key, or `(id, row) => text`). Neither: the description's first sentence.
- **The (?)** holds the full description, and is there only when the line doesn't already show all of it (a `.Short` text, a first sentence of several, or a line cut short by the window).
- **Spacing:** `--<p>-setting-line-gap` (title to its line: 7px), `--<p>-setting-gap` (between settings on a page holding only this module's rows: 16px). Boxes and selects at the kit's height.
- **The kit owns the row's layout** (a grid, its first line the kit's control height, not Foundry's 32px: title and control on the first line, the description line across both columns under them, the row as tall as its content), so Foundry's own rules can't squeeze it onto one line. If a row still comes out shorter than its line, the console says so once (`panel kit … a Game Settings row is shorter than its description line`) with what Foundry set: send that to the UI chat. The rows' spacing is `!important` (1.6.5), so nothing restyling the window later (after a click) changes it; if it still changes, the console says so once (`… Game Settings rows changed spacing after a click`), with what changed.
- `skip(id, row)` leaves a row as Foundry has it. Safe on every render.

### Markup it styles

- A section: `<fieldset class="<p>-section" data-<p>-key="…"><legend>…</legend><div class="<p>-grid">rows…</div></fieldset>`.
- Rows that don't apply get `<p>-na` (dimmed, never hidden).
- A sub-group: `<div class="<p>-sub" data-<p>-key="…" data-<p>-types="…"><div class="<p>-sub-head">title (?) <span class="<p>-sub-note">…</span></div><div class="<p>-grid">rows…</div></div>` (`ui.sub` builds it).
- `<p>-note` for a small note under the rows, `<p>-actions` for a right-aligned button row.
- Put `<p>-compact` on the application element to tighten a whole core sheet: spacing, the kit's box height, hidden hints, and Foundry's rows on the kit's control column (tick boxes at its start).

### The look, in one place

CSS variables per prefix (on `:root`), so a tweak is one line: `--<p>-ctl-h` (every box, select and button in a row, kit's and Foundry's alike: 22px), `--<p>-row-gap` (between rows: 2px), `--<p>-label-w` (the label column, kit rows and Foundry's alike: 45%; every box, slider and tick box starts after it), `--<p>-section-gap` (between sections: 4px), `--<p>-section-margin` (extra space above a section: 0), `--<p>-title-lh` (section title line height: 1.2), `--<p>-title-size` (section titles: a point above the rows), `--<p>-title-indent` (0.9em), `--<p>-unit-w`, `--<p>-setting-line-gap` and `--<p>-setting-gap` (Game Settings: 7px, 16px), `--<p>-sub-indent` (sub-group titles: 0.9em). Row labels take Foundry's own label colour from the same window (`--<p>-label-colour`, set by `ui.finish`) and capitalise every word.

## The rule that keeps it small

Something goes into the kit only once **two** panels need it. Anything about lights, walls or regions stays in its module.

These parts are still in Penumbra. They're candidates to move once a second panel needs them:

- **Live editing:** fields apply as you type (saves throttled while dragging); closing without saving puts them back; Preview shows the saved state, with changed fields marked in red. In Penumbra this is tied to replacing Foundry's light preview. (The Preview *switch* itself is the kit's `footerSwitch`; what it does stays here.)
- **Penumbra's menu items:** reset to default or preset, update preset, set as world default, apply to selected lights.

And in Slow Doors, waiting for a second panel: the macro entry list (rows of select + checkboxes + remove, and an add button). Penumbra has one macro slot per light; it could become the one-slot case of a list.

## Version

Revisions (`KIT_REVISION`, also on the injected style sheet as `data-kit-revision`):
- 1.6.5 (2026-11-27): Game Settings spacing holds: it no longer jumps wider after the first click (Foundry's or another module's rules took the rows back once the window was touched). Halfway between the two: title to its line 7px, settings 16px apart. A console note if a click still changes it.
- 1.6.4 (2026-11-24): Game Settings rows tighter: their first line at the kit's control height (Foundry's 32px held it taller), title to its line 4px, settings 10px apart. `menu.basic`: a ready-made Copy / Paste / Reset menu; one clipboard for every module's kit; a sub-group's title opens the section menu; one menu per right-click. `makeDialogCollapsibles` leaves other modules' kit sections alone (the Mural legend's doubled arrow).
- 1.6.3 (2026-11-23): Game Settings rows can no longer spill into the next row (Foundry v14 held them to one line's height): the kit lays the row out itself, as a grid as tall as its content, with a console note if a row still comes out short. A pixel tighter: rows 2px apart (was 3), settings 12px (was 14). Sub-group titles indented (`--<p>-sub-indent`); a dimmed sub-group keeps its title brighter than its rows.
- 1.6.2 (2026-11-18): Game Settings rows go back to Foundry's shape, roomier: a title line, then one line of description under it (the `.Short` text, else the description's first sentence), the gap between them about two thirds of Foundry's. The (?) after the title keeps the full description, only when the line doesn't show all of it. New look vars `--<p>-setting-line-gap`, `--<p>-setting-gap`.
- 1.6.1 (2026-11-16): weighted slider with a numeric "none" end (Default Wall Height: 0 = Infinite): the curve starts one step from that end, so the first real value sits right beside it (0.5 ft at 2% of the travel, was 20%, with "Infinite" held for the first fifth), and `mid` stays exactly at halfway. `weightedScale` takes `midAt`.
- 1.6 (2026-11-11): `settings.compact`: a module's Game Settings rows as compact lines (description behind a (?), a short `.Short` description after it, rows closer together), its own rows only.
- 1.5 (2026-11-11): from Slow Doors 1.47.12 and Wall Murals: `ui.sub` sub-groups (collapsible, a muted note), `followSelect` (data-<p>-types, dimmed once as a whole), `handOver`, `ui.legend` with an on/off box (`<p>-off`), `fieldValue` (text and `<file-picker>` fields save text or null), `ui.range`'s `scale` (0–1 shown as %), `keepScroll`; `pinTop` adds a window-coloured shadow over the scroller's top padding.
- 1.4 (2026-10-31): weighted slider (`ui.range` with `curve` / `zeroAt` / `end` / `snap`, `kit.weighted`, `setRange`); `ui.range`'s `rest`, and a word as placeholder no longer moves the slider; `compact.pinTop`; `footerSwitch`; pinned parts reach over the scroller's padding in whole pixels (pinFooter too: content no longer shows below the footer) and keep the scroll bar's room.
- 1.3 (2026-10-20): sections about a third as far apart (4px, no extra margin, shorter titles); one control column at 45% for kit rows and Foundry's rows alike, Foundry's tick boxes moved from the far right into it.
- 1.2 (2026-10-18): one height for every box and select (22px; core's too, through --input-height) and one gap between rows (3px); 1.1's 19px number boxes were too small.
- 1.1 (2026-10-18): number boxes 19px (core's in compact sheets too); titles a point larger and indented; labels in core's label colour, every word capitalised; (?) tooltips after 150 ms; one-row fieldsets not collapsible; `compact.pinFooter`.

`KIT_VERSION` is 1. If a change ever breaks markup or class names, bump it. Each module keeps working with whichever version its own copy carries.
