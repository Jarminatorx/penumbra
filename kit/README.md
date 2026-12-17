# Panel kit (v1, revision 1.10.1)

The compact config-panel look and behaviour shared by Penumbra (lights, `pn`), Slow Doors (walls, `sd`), Penumbra – Wall Murals (walls, `pwm`) and Heightmaps (regions, `hm`). It came out of Penumbra's light panel, which is now built on it with no visible change.

## How it ships: vendored

**Installing or updating it in a module: follow `INSTALL.md`** (a checklist per module, safe to run at any time).

- Each module keeps its own copy of this `kit/` folder, committed in the module's repo. Users install nothing extra and every module still works on its own.
- The source is the private repo `rune-goblin/panel-kit`, one tag per revision. A module pins a tag in its `package.json` (`"panel-kit": "github:rune-goblin/panel-kit#1.10.1"`); `npm run kit:sync` copies the kit into `kit/`, and `panel-kit-sync kit --check` (in the module's tests) fails when `kit/` differs from the pinned tag.
- **Never edit a copy in one module only.** Change the source, tag it, then sync every module.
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

Remember to add `kit/` to the module's release zip: all of it (`kit.js`, `preview.js` since 1.7.0, `fx.js` since 1.8.0; `kit.js` imports the other two).

## What's in it

| Part | Use |
|---|---|
| `kit.ui.row(label, hint, control, {cls})` | One grid row: label + (?) tooltip, then the control. |
| `kit.ui.select(name, current, [[value, label], …])` | A select. |
| `kit.ui.number(name, value, {min, max, step, placeholder, unit})` | A number box with its unit in a fixed column. 1.10.0: `step="any"` (the arrows step by `step`), a typed value past min / max is put back inside. |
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
| `kit.preview.define({ draw, handle, … })` | A preview card in a sheet section and its pop-out window, two views of one controller per open sheet (1.7.0). See *Preview card and window* below. |
| `kit.rows.placement(name, values, { only, fits, defaults, text })` | An image's Fit, Tile, Scale X / Y (linked), Offset X / Y, Rotation, Fill, Opacity: the same rows for a mural and a gobo (1.9.0). See *Placement rows* below. |
| `kit.ui.pair(nameX, nameY, x, y, { placeholder, step, link })` | Two number boxes on a row (X, Y), with a link button that keeps them the same size while pressed (1.9.0). `kit.linked(name)`: whether it's pressed. |
| `kit.rows.fx(name, values, { only, text, hints, follow })` | The image-motion rows (Spin, Drift, Direction, Pulse, Swirl, Ripple, Tile), the same ranges and labels in every panel (1.8.0). See *Image motion* below. |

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
- `curve: { mid }`: the value at halfway. 1.10.0: a curved slider whose first step would sit more than 4% along keeps a sliver of travel (2%) for its low end and starts the curve at the first step, so there's no dead zone (Drift 0 → 0.05 took a fifth of the travel). `curve: { mid, symmetric: true }` with min = −max: 0 in the middle, the same curve each way. Exponent k = log((mid − min) ÷ (max − min)) ÷ log 0.5, value = min + (max − min) · p^k. A p² curve is `mid` at a quarter of the range. No curve: linear.
- `zeroAt` (a range below 0): 0 sits at that part of the travel (0.15); above it the curve runs 0 → max with `mid` still at halfway, below it a gentler one (`curve.below`, 1.5) down to min.
- `end: { at: "min" | "max", value, label }`: that end means "none". The slider there gives `value` (null = blank); the box shows `label` for it and reads blank or any word ("inf", "∞", "none", the label) back as it. Wall Top: `{ at: "max", value: null, label }`; Default Wall Height: `{ at: "min", value: 0, label: "Infinite" }`.
- `snap`: a function, `"near0"` (0.5 under 10, 1 under 50, 5 above), or a step; else `step`. Typed values aren't snapped.
- `placeholder`, `rest` (no `end`): shown / where the slider sits while the field is blank.
- `units` (kit.weighted): text after the box, in the unit column.

The slider is out of the tab order (1.10.0): Tab goes box to box, and the arrow keys on a box step it (Shift: ten steps). The field behind it takes any value (`step="any"`, no min / max: a value off its step would stop the form saving). Every change is set on the field with **input** while dragging and **change** on release or a typed value, as if typed there, so the module's own saving and previewing see it. Throttling saves while dragging stays in the module (it belongs with live editing). `linkSliders` leaves weighted rows alone (classes `<p>-wslide`, `<p>-wslider`, `<p>-wbox`, `<p>-wvalue`). `kit.weighted` removes `slim` from its Foundry row, so the slider spans like Foundry's slider rows.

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

### Preview card and window (1.7.0, `preview.js`)

A card in a sheet section (a canvas the module draws, beside the module's rows) that is also a handle, and a pop-out window with a big card, a toolbar and a side panel. Both are views of one **controller** per open sheet, and the sheet stays the one source of truth: the card and the window keep no values, every change goes into the sheet's own fields by name, as if typed there. From Wall Murals 0.21.2's Placement card and preview window; Penumbra's gobos are the second user. The kit knows nothing about walls or lights.

```js
// Once, at load: what the card draws and how a gesture becomes fields.
export const pv = kit.preview.define({
  id: "pwm-preview", storeKey: `${MODULE_ID}.preview`,           // the window's id; per client: .position, .view
  title: ctl => L("PreviewTitle"), label: ctl => wallName(ctl),   // window title; "Following · <label>"
  text: { tip: L("PreviewTip"), cardTip: L("CardTip"), popOut: L("PopOut"), … },
  views: [{ id: "mode", options: [{ value: "lit", label: L("ViewLit") }, { value: "image", label: L("ViewImage") }] },
          { id: "eye", label: L("EyeLine"), icon: "fa-solid fa-eye", default: true },
          { id: "snap", label: L("Snap"), icon: "fa-solid fa-magnet", default: true }],
  toolbar: [{ id: "reset", label: L("Reset"), icon: "fa-solid fa-arrow-rotate-left", run: ctl => ctl.reset() }],
  cardButtons: [{ id: "reset", icon: "fa-solid fa-arrow-rotate-left", hint: L("ResetPlacement"), run: ctl => ctl.reset() }],
  panel: ctl => /* kit rows carrying the sheet's field names */,
  draw: (canvas, ctx) => ({ inner, scale, marks, size, readout, note, moving }),
  handle: { begin, drag, end, scale, turn, nudge }
});
// In the section's markup: the card column, the module's rows beside it.
kit.ui.sub("pwm:placement", L("PlacementLegend"), pv.cardHtml({ side: placementRowsHtml }), { grid: false })
// After the section is in the window, on every render:
const ctl = pv.bind(app, { root: section, name: k => `flags.${MODULE_ID}.mural.${k}`, reset: ctl => resetPlacement() });
```

**The draw contract.** `draw(canvas, ctx)` sizes and draws the canvas (no text in it: text goes in marks or the readout) and returns what the kit needs:
- `ctx`: `where` (`"card"` or `"window"`), `width` and `height` (the pixels to draw at; the kit sizes the canvas to them before the call: the window's are capped at 640 a side; while something moves, 320 only if a full draw takes longer than 14 ms (1.9.0: otherwise drags stay sharp), then the full card 150 ms after; the card's are its column's width and `card.height`, 320), `draft`, `now` (ms, while playing; else null), `playing`, `view` (the switches; the card's come from each view's `cardDefault`, else `default`, and Snap is off unless `card: { snap: true }`), `ctl`, `guides` (what the handle last returned), `px` (display pixels per canvas pixel), `display` (the area's size in display pixels) and `frame` (1.9.0: the margin to leave round the subject, in canvas pixels: at least 40 display pixels in the window, `card.frame` (12) on the card; the overscan where the image shows faintly past the subject). Lay the drawing out from `width`, `height` and `frame` only (no fixed pixel sizes, no resolution of your own on top of `draft`), and it looks the same at every resolution.
- returns `inner: { x, y, w, h }` (the subject's box, canvas pixels: drags are measured against it); `scale` (canvas pixels per scene unit, so deltas come in scene units too); `marks` (SVG over the canvas: a function `({ px, W, H }) => svg` in display pixels, crisp at any size, or a string in canvas pixels); `size` (the readout on the card's bar and the window, "20 × 12 ft"), `readout` (the window's line), `note` (a warning over the bottom of the card and the window's area, 1.9.0: nothing moves when it shows), `moving` (it has motion: Play shows, and while playing the card redraws about 15 times a second), `axis` (1.9.0: `{ x, y }`, canvas pixels: the image's own middle, where Spin and Rotation turn it; the kit marks it with a small cross, or an arrow on the card's edge pointing to it when it's out of view).

**The handle.** Drag, scroll, Shift + scroll and keys on either card. Each pointer move is measured in the pointer's own space: the canvas's box on screen at that move (it includes Foundry's interface scale, a CSS zoom, a scaled window) and the latest drawing (a draft redraw mid-drag changes its pixels), so the subject follows the pointer 1 : 1. The module turns the gesture into its own fields:
- `begin(ctl, { point })` → a state (e.g. the starting offsets); `drag(ctl, e)`; `end(ctl, { state })`. `e`: `state`; this move `dx`, `dy` (scene units) and `px`, `py` (canvas pixels); since the start `tx`, `ty` (scene units) and `sx`, `sy` (shares of the subject's box); `point` and `start` (the pointer from the box's middle: `x`, `y` scene units, `sx`, `sy` shares; for turning round a centre); `scale`, `inner`, `draw` (the latest draw's result); `near` (6 screen pixels as `px`, `scene`, `x` / `y` shares: how near counts for snapping); `snap` (the Snap switch, Alt held = off), `alt`, `shift`. Return `{ snapText, guides }` to show the snap chip and pass guides to the next draw.
- `scale(ctl, { dir, factor, snap, source })` (scroll, + / −), `turn(ctl, { dir, by, snap, source })` (Shift + scroll: 15° with Snap, 5° without, 1° with Alt; [ / ]: 1°, Shift 15°), `nudge(ctl, { x, y, shift })` (arrow keys). Leave one out and that gesture does nothing.
- Helpers: `kit.preview.snapAxis(v, half, rotated, thr, labels)`, `snapTo(v, targets, thr)`, `snapGrid(v, step, thr, origin)` (1.10.0: the nearest multiple of `step`; for shares of an image, `0.25 / Scale` snaps in quarters of what you see), `turn(r, by, snap)`, `scaleStep(s, f, snap)`.
- **Saving:** during a gesture `ctl.set` fires `input` only; `change` fires once per field when it ends (release; 300 ms after the last scroll or key). A module that saves on change saves once.

**The controller** (`pv.bind` returns it; one per sheet, kept across re-renders): `field(key)` (the sheet's field, found by name anywhere in the window, another tab too), `value(key)` (`kit.fieldValue`), `num(key, dflt)` (blank: `dflt`, the bind's `defaults[key]`, the placeholder, 0), `values()`, `set(patch)` (keys → `name(key)`), `setRaw(name, value, type)`, `commit()`, `reset()`, `playing`, `changed()` (call it when something outside the fields changes the card: the document saved, a token selected), `subscribe(fn)` (`"values"`, `"bind"`, `"play"`, `"close"`), `doc`, `alive`.
- `bind(app, impl)`: `root` (the section; the card is found in it; while it's on the page the sheet counts as open), `name(key)`, `defaults`, optional `field`, `value`, `num`, `values`, `reset(ctl)`, `live()` (false: edits outside `root` don't redraw, e.g. while the section's on box is off), `doc`, `scope`.
- Any input or change in the sheet redraws the card (once a frame) and refreshes the window. Clicking or focusing a sheet makes it the one the window follows.
- `pv.drop(app)` when the sheet closes (the kit also does it on Foundry's `closeApplicationV2` hook); `pv.control(app)`, `pv.active()`, `pv.onActive(fn)`, `pv.touch(ctl)`.

**No drawing while hidden:** a card in a closed tab, a collapsed section or a minimised window draws nothing (it checks before each draw) and draws once when shown again (resize and intersection observers). The sheet's card doesn't play while the window shows its sheet: one animated card at a time.

**The window** (`pv.open(ctl)`): an ApplicationV2 window, resizable, its place and size remembered per client; one per `define`. It follows the sheet used last unless pinned; when its sheet closes it moves to the one used before, else says no sheet is open. Toolbar: the module's buttons, Play (when the drawing moves), the view switches (on / off, or `options` as a two-way toggle; remembered per client), "Following · <label>" and the pin. Between the card and the side panel a divider (1.9.0): drag it (or arrow keys on it) to share the width; remembered per client (`<storeKey>.panel`); double-click puts it back. The side panel (`panelWidth`, 340) is `panel(ctl)`'s kit rows (rows straight in it line up as a kit grid; `kit.ui.sub` groups collapse), wired by `kit.ui.finish`; it mirrors the sheet by field name: a change in it sets the sheet's field with the same event, the sheet's changes come back (not into a field being typed in), and a field dimmed in the sheet (`<p>-na` on its row or sub-group) or disabled there is dimmed or disabled here. It has the sheet's right-click menu (1.9.0: `kit.menu.basic`: Copy, Paste, Reset to default, through the mirror; `menu: { defaultOf, rows, labels, enabled }` to set it, `menu: false` for none), and a `kit.ui.pair` link button in it works the sheet's. `panelWired(panel, ctl)` and `panelRefresh(panel, ctl)` for the module's own extras (a note in a sub-group's title). `size: { width, height }` (820 × 520).

**The card's layout** (`cardHtml({ side, sideGrid, tip })`): the card column (canvas, a bar with pop-out, the module's `cardButtons`, Play and the size readout, the tip, the note line) and `side` beside it (as it is; `sideGrid: true` puts kit rows in a kit grid whose label column is as wide as its longest label, 1.10.1). Below `card.stackBelow` (380) px it stacks, the card on top: since 1.9.0 the kit measures that itself (class `<p>-pv-narrow`) instead of a container query, which Chromium sometimes left with no width, so the card never drew (Murals 0.22.0).

Classes: `<p>-pv-place`, `<p>-pv-card`, `<p>-pv-card-canvas`, `<p>-pv-card-bar`, `<p>-pv-card-size`, `<p>-pv-card-tip`, `<p>-pv-card-note`, `<p>-pv-side`; the window's `<p>-preview-app`, `<p>-pv-bar`, `<p>-pv-area`, `<p>-pv-canvas`, `<p>-pv-dims` (the marks; `<p>-pv-axis` the turning point), `<p>-pv-chip` (the snap chip; `<p>-pv-snap` before 1.9.0, which clashed with a module's own Snap button), `<p>-pv-note`, `<p>-pv-split`, `<p>-pv-panel`, `<p>-pv-follow`. Buttons carry `data-<p>-pv="<id>"`.

Not built yet (Murals' list): zoom and pan of the window's view (Ctrl + scroll, middle-drag).

### Image motion (1.8.0, `fx.js`)

The motions Penumbra's gobos and Wall Murals share, as pure maths (no Foundry, DOM or PIXI): `import * as fx from "../kit/fx.js"`. Where an image is read, and its placement (Offset, Scale, Rotation, Fit), stay each module's. Agreed in `panel-kit/FX-LIBRARY.md` (Penumbra's answers). Two halves:

1. **`fxMove(look, t, size)`** (CPU, once a frame): Pulse, Spin and Drift as one affine map in image space, for the module to compose with its own placement (`map.after(ownMap)`) and send as its uniforms: nothing per pixel. `map.apply(q)`; the parts too (`scale`, `angle`, `shift`) for a module that moves its placement instead.
2. **`FX_WARP_GLSL`** (per pixel): Swirl, then Ripple, then Tile. One uniform test skips the warp when both are 0.
   ```glsl
   // once in the shader: FX_WARP_GLSL, and fxUniformsGlsl("uFx") (or your own names)
   float k; vec2 q2 = fxTile(fxWarp(q, uFxA, uFxB, uFxC, k), uFxTile);   // then read the image at q2; light × k
   ```
   Each frame send `fxUniforms(look, t, size, map)`'s `A`, `B`, `C`, `D` (vec4s) and `tileIndex(look.tile)`.
   **Swirl speed (1.9.0)** turns the vortex: the image inside it goes round, faster towards its middle, for ever, without winding up. It takes two readings crossfaded (a flow map), so while it's on the image is read twice:
   ```glsl
   vec2 qB; float k; vec2 qA = fxWarp2(q, uFxA, uFxB, uFxC, uFxD, qB, k);
   vec4 c = read(fxTile(qA, uFxTile));
   if (uFxD.w > 0.5) c = mix(c, read(fxTile(qB, uFxTile)), uFxD.z);   // only while Swirl speed is on
   ```
   (`fxWarp` is the one-reading form: the swirl still.) On the CPU `fxWarpU` gives `{ x, y, k }` and, while `flow`, `{ x2, y2, mix }`; `swirlFlow(look, t)` gives the two turns for an Omni map of your own. **`fxWarpU(q, uniforms)`** is the same step for step on the CPU (tests and the preview card), and **`fxWarp(q, look, t, size)`** from a look; `fxFrame(look, t, size)` gives the map, the uniforms and `moving` at once.

- **Image space** `q`: 0–1 across one copy of the image, its middle (0.5, 0.5), before tiling. `size = { w, h }`: one copy in grid squares, so speeds and Ripple's wavelength read the same on a 5 ft gobo and a 40 ft wall, and turns keep their shape on an image that isn't square. Directions as Rotation's: positive turns clockwise on screen.
- **The order:** the module's placement, Pulse (about the middle), Spin (about it), Drift (along the image's own axes as Rotation sets them: Spin doesn't steer it; only while it tiles, wrapped to one copy, two with mirror) → Swirl → Ripple → Tile.
- **Swirl** twists towards the *whole* image's middle, the frame's (it stays there while Drift slides the pattern through it), never each copy's. Its reach: `swirlRadius` × half the image (0.05–10: 1 is half the image across, 2 the whole image, more for a pattern of many small copies). **Swirl speed** turns the vortex (°/s at its middle; nothing while Swirl is 0; each reading turns ±90° before the crossfade). **Pulse** 0–2 as a ratio: (1 + pulse)^wave, so 1 swings between twice and half the size. **Drift** −10…10 (negative: the other way).
- **Ripple:** `ripple` 0–1, `rippleSize` (one wave, squares), `rippleSpeed` (waves a second; 0 still), `rippleAngle` (blank: standing waves both ways; an angle: one travelling wave that way), `rippleTint` (1.10.0, 0–2, default 1: the crests up to `RIPPLE_TINT` (0.12) × tint lighter and the troughs as much darker; `k` can be above 1). It pushes at most `RIPPLE_AMP` (0.06) × the wavelength.
- **Tile:** `"off"` (outside 0–1 is the module's Fill), `"repeat"`, `"mirror"` (every other copy flipped: no seams). `tileOf(v, repeat)` reads old booleans (`true` → repeat).
- **Clock:** `fxTime({ now, epoch, id })`: seconds on this client's clock (default since the page loaded) plus `phaseOf(id)` so neighbours don't move in step. Every motion is wrapped on the CPU (1.9.0: Swirl speed too, tested at a day of t), so any t works.
- **Helpers** for Penumbra's Omni map: `pulseScale(look, t)`, `swirlFalloff(r, radius)`. Also `fxLook(o)` (every key, clamped to `FX_RANGES`, `FX_DEFAULTS` filled), `fxMoving(o)`, `FX_KEYS`, `FX_TEXT` (English labels, hints, option names).
- **Motion never changes what a player can make out:** sight, token tests and fog read the still image (shared rule 1).

**The rows:** `kit.rows.fx(name, values, opts)` builds kit rows for every key (or `only: [...]`, in that order): sliders with `FX_RANGES`' ranges, the defaults as placeholders, plain numbers throughout (1.9.0: Pulse 0–0.5, Ripple 0–1, Swirl size 0.05–10; no %), Ripple direction's far right “Standing” (blank), Pulse shape and Tile as selects. The settings that tune the one above them (Direction, Pulse speed and shape, Swirl size and speed, Ripple size, speed, direction and tint) sit in a little (`<p>-row-sub`, also for a module's own rows), and are dimmed while that one is 0 (1.10.0: `data-<p>-needs="<its field>"` on the row, wired by `ui.finish`; class `<p>-idle`; still usable). Spin, Drift, Swirl and Swirl speed are symmetric sliders, 0 in the middle. `name`: a field-name prefix (`"flags.penumbra.gobo."`) or `k => name`. `text: k => …` for your own (localized) labels, hints and options by `FX_TEXT`'s keys (`"spin"`, `"spinHint"`, `"tile_mirror"`). Drift and Direction carry `data-<p>-types="repeat,mirror"`: `kit.followSelect(root, section, '[name="<Tile's field>"]')` dims them while Tile is off. `kit.ui.row` takes `attrs` for this (1.8.0). Wired by `ui.finish`. Rows have classes `<p>-fx-<key>`.

### Placement rows (1.9.0)

`kit.rows.placement(name, values, opts)`: an image's placement, the same rows for a mural and a gobo, all plain numbers: **Fit** (`fits`: the choices, default stretch / fit / cover; Murals adds "height"), **Tile** (off / repeat / mirror, as fx.js), **Scale** (X / Y, `ui.pair` with its link: 1 as placed, negative flips), **Offset** (X / Y: 1 is one whole frame across), **Rotation** (−180 to 180°), **Fill** and **Opacity** (outside the image while it doesn't tile; rows `<p>-place-fill`, dim them while Tile is on). `name`, `values`, `only`, `text` (`PLACEMENT_TEXT`'s keys), `hints` as `rows.fx`; `defaults` for the placeholders. Rows have classes `<p>-place-<key>`. What each field does to the image stays the module's.

`kit.ui.pair(nameX, nameY, x, y, { placeholder, step, link, linkHint })`: two number boxes, `step="any"` (a drag sets any value; the arrows step by `step`). With `link`, a link button: pressed (at first when both are equal), typing in one sets the other to the same size, keeping its sign. A preview handle sets both itself. `kit.linked(name)` reads it.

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
- 1.10.1 (2026-11-30): the rows beside a preview card (`cardHtml({ sideGrid: true })`) take their labels' own width instead of the 45% label column, so there's no wide gap between a label and its control there; the controls still line up.
- 1.10.0 (2026-11-30): forms always save: the kit's number boxes (and the hidden field behind each weighted slider, which counted in steps of 1) take any value (`step="any"`; arrows step by the row's step, typed values past min / max are put back inside), and a form the browser still won't save says why in the console and a notification. Tab goes box to box (sliders out of the tab order; arrow keys on the boxes). Weighted sliders: no dead zone at a curved low end (the first step within 2–3% of the travel), and `curve.symmetric` for a −max…max slider with 0 in the middle (Spin, Drift, Swirl, Swirl speed). Rows that only matter while another is on are dimmed while it's 0 (`data-<p>-needs`, `<p>-idle`: Swirl size and speed without Swirl…). fx.js: Ripple tint (0–2, default 1: crests lighter, troughs darker; replaces the grid-like darkening), Pulse up to 2 (as a ratio: 3× to a third), Drift both ways (−10…10; round a lantern, inwards), Swirl speed needs Swirl and turns ±90° per crossfade (was ±30°). `kit.preview.snapGrid`.
- 1.9.0 (2026-11-30): from the user's first look at the gobo and mural windows. The preview: a divider between the window's card and panel (drag to share the width, remembered); the sheet's right-click menu in the window's panel; the image's turning point marked (an arrow at the edge when it's out of view); a note shows over the card (nothing below moves); drags stay sharp unless drawing is slow; `ctx.frame` and `ctx.display` for a steady layout and overscan; the snap chip is `<p>-pv-chip`; the card stacks by its measured width (no container query: Murals 0.22.0 saw it collapse) and redraws when its width changes. fx.js: Swirl speed turns the vortex for ever without winding up (`fxWarp2`, two readings while it's on); Swirl size up to 10; Pulse and Ripple plain numbers. `kit.rows.placement` and `kit.ui.pair` (linked Scale): the same Image placement for a mural and a gobo. Motion rows' sub-settings indented.
- 1.8.0 (2026-11-30): `fx.js` (new file): the image motions Penumbra's gobos and Wall Murals share. `fxMove` (Pulse, Spin, Drift as one map a frame, on the CPU), `FX_WARP_GLSL` (Swirl, then Ripple, then Tile off / repeat / mirror, per pixel; skipped when both are 0) and its CPU twin `fxWarp` (the GPU matches it: tested). Ripple has Size, Speed and Direction; Swirl and Pulse are new; Mirror tile. `kit.rows.fx`: the same motion rows in every panel. `ui.row` takes `attrs`.
- 1.7.0 (2026-11-30): `kit.preview` (new file `preview.js`): the in-sheet preview card and its pop-out window, from Wall Murals 0.21.2, for Murals and Penumbra's gobos. One controller per sheet; fields set by name anywhere in the sheet (another tab too); the drag measured in the pointer's own space (follows 1 : 1 at any interface scale); `input` while moving, one `change` at the end; nothing drawn while hidden; the window's panel mirrors the sheet's dimming.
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
