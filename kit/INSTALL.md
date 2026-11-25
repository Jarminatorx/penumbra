# Installing this kit in a module

For the chat that maintains the module. You've been handed a new `kit/` folder (see `KIT_REVISION` in `kit.js` and the revision list in `README.md`).

## Always

1. Replace the module's whole `kit/` folder with this one. Never edit anything inside `kit/`; it's maintained in a separate UI chat and copied into every module unchanged. If a change seems to need the kit, say so instead.
2. Go through your module's checklist below. Every item is a check: if it's already there, leave it; if it's missing, add it. Items marked **Remove** are the reverse: if it's still there, take it out. Don't undo or rewrite anything else in the module.
3. Bump `module.json`'s version, add a changelog line ("Panel kit <revision>: …", summarised from the revision list in `README.md`), and make sure `kit/` is in the release zip.
4. Tell the user which checklist items you had to add, if any.

## Slow Doors (prefix `sd`)

- [ ] `panel.js` (module root): `export const kit = createKit({ prefix: "sd", storeKey: "slow-doors.wallConfig.collapsed" })`, importing `createKit` from `./kit/kit.js`.
- [ ] `wall-config.js` imports `{ kit }` from `./panel.js`, and the `init` hook in `installWallConfigUI` calls `kit.installStyles();`.
- [ ] In the `renderWallConfig` hook's `if (compact) { … }` block, right after `kit.compact.makeDialogCollapsibles(app, content);`:
  ```js
  kit.compact.pinFooter(root);   // Loop and Update Wall always in view
  ```
- [ ] In wall-config.js's `CSS` string, the `.sd-section .sd-check { … }` rule includes `text-transform: capitalize;`.
- [ ] In the same `CSS` string, the reroll button uses the kit's box height:
  ```css
  .sd-section .sd-field > .sd-reroll { flex: 0 0 auto; width: auto; height: var(--sd-ctl-h); line-height: calc(var(--sd-ctl-h) - 2px); padding: 0 0.5rem; margin: 0; }
  ```

### Kit 1.4 (Slow Doors)

- [ ] **Weighted sliders on the kit.** Wall Height, Door Top and Door Bottom use the kit's weighted slider, with the same ranges and curves as now (Slow Doors' p² curve is `curve: { mid: lo + (hi − lo) / 4 }`):
  - In kit rows: `kit.ui.range(name, value, min, max, step, units, { curve: { mid }, end, snap })`; Wall Top's "blank = no top" far right is `end: { at: "max", value: null, label: <its "none" word, or ""> }`. `ui.finish` wires them.
  - On a Foundry row instead (if any of them sit in Foundry's own fields): `kit.weighted(input, { min, max, curve: { mid }, end, units })`.
  - Door Top's range following Door Bottom and the wall: `kit.weightedOf(topInput).setRange(lo, hi)` whenever they change.
  - The saved value is the named field (a hidden number input in kit rows). Read that, not the box beside the slider (the box is text: it may show the "none" label).
  - Saving at most every 120 ms while dragging stays in Slow Doors, on the field's `input` events (`change` comes once, on release or a typed value).
- [ ] **Remove** Slow Doors' own weighted slider: its scale and slider code, and its `.sd-wslider` CSS (the kit now owns that class name, so old rules for it would restyle the kit's).
- [ ] **Remove** the Piece Scale workaround that put its slider back at 100% after the box is cleared: give that row `rest: 100` in its `ui.range` options instead (or nothing: a word placeholder like "Auto" no longer moves the slider).
- [ ] **Pinned block on the kit.** In the `if (compact) { … }` block, after `pinFooter`, on every render:
  ```js
  kit.compact.pinTop(root, [nameRow, coordinatesRow, levelsRow]);   // Name, Wall Coordinates, Levels stay at the top
  ```
  (the current elements each time; `[]` unpins). **Remove** Slow Doors' own sticky block code and CSS, its box-shadow fix for the top padding, and any `scrollbar-gutter` rule: the kit does all three.
- [ ] **Loop on the kit's footer switch.** Replace `addLoopSwitch`'s label building with:
  ```js
  const sw = kit.footerSwitch(root, { key: "loop", label: game.i18n.localize("SLOWDOORS.WallConfig.Loop"),
    hint: game.i18n.localize("SLOWDOORS.WallConfig.LoopHint"), checked: !!app._sdLoop?.on,
    onChange: on => (on ? runLoop(app, sw.box) : stopLoop(app)) });
  ```
  Keep the GM-only check, `runLoop` / `stopLoop`, and the door-type sync (now `sw.label.hidden = !isDoor`, unticking `sw.box` and stopping the loop when it isn't a door). **Remove** the `.sd-loop` and `.sd-footer-row` CSS (the kit's `.sd-footer-switch` and `.sd-footer-row` replace them).

### Kit 1.5 (Slow Doors)

Kit 1.5 now has the pieces Slow Doors 1.47.12 built for itself. Switch over and remove Slow Doors' own copies (until they're removed, the kit's and Slow Doors' rules both apply, and some things dim twice):

- [ ] **Sub-groups:** build them with `kit.ui.sub(key, t(title), rows, { hint: t(hint), note: typeNames(types), types })`, with the same keys (`sd:bars`, `sd:fragments`, …), so remembered open / closed state carries over. `ui.finish` makes them collapsible. **Remove** Slow Doors' own `group()` builder, the loop that made sub-heads collapsible, and the `.sd-sub`, `.sd-sub-head`, `.sd-types-note`, `.sd-sub.sd-collapsed` and `.sd-sub.sd-na .sd-row` rules (the kit's `.sd-sub-note` is the muted note on the right).
- [ ] **Door types:** `kit.followSelect(root, section, '[name="animation.type"]')` on every render, before Slow Doors' own relevance watch. **Remove** from `watchRelevance` the part that dims `[data-sd-types]` by the Animation Type. Keep the rest there (Door Height's `data-sd-needs="light"`, bar randomness, Foundry's Strength row, the echo placeholder): its listener comes after the kit's, so it has the last word.
- [ ] **Glass handed over:** `kit.handOver(glassSub, tintsLight(wallDoc) ? t("GlassFromMural") : null)` on render, on `penumbraWallMurals.glassChanged` and on `updateWall`. **Remove** the `.sd-handed` rules and Slow Doors' own note line.
- [ ] **The on/off box in the legend:** `kit.ui.legend(t("Legend"), { icon: "fas fa-hourglass-half", toggle: { name: name("enabled"), checked: <effective value: the door's own setting, else the world default> } })`. `ui.finish` dims the body while it's off (`.sd-off`). **Remove** Slow Doors' own `sd-off` toggling and its `.sd-section.sd-off …` opacity rule (otherwise it dims twice). What ticking it does (filling in door defaults) stays in the save handler.
- [ ] **Saving:** in the delegated save, `kit.fieldValue(el)` types the value: `<file-picker>` and `[data-sd-text]` fields save text, or null when empty. Keep Slow Doors' own clamps and its blank-is-default rules on top. **Percent rows** become `kit.ui.range(name(key), f[key], 0, 100, 5, "%", { scale: 100, placeholder: <default × 100> })`: the named field holds 0–1 itself, so **remove** those keys from Slow Doors' scale table and save the value as it is.
- [ ] **Scroll:** `kit.keepScroll(app, root)` at the end of the render (after the layout). **Remove** Slow Doors' own scroll keeper. It's one keeper per window, shared with Wall Murals in the same wall window.
- [ ] **Pinned block:** if Slow Doors added its own box-shadow over the top padding on top of `pinTop`, **remove** it (the kit's block has one now).
- [ ] The macro entry list stays in Slow Doors (it's still waiting for a second panel).

### Kit 1.6 (Slow Doors)

- [ ] **Game Settings:** in a `renderSettingsConfig` hook (or Slow Doors' existing one), `kit.settings.compact(root, { module: MODULE_ID })`. Its settings get one line of description under the title, the full text behind a (?).
- [ ] Kit 1.6.2: **Game Settings: one line of description under each title** (the `.Short` text, else the hint's first sentence). Nothing to change in code. Where a first sentence is too long for one line, add a `.Short` key for that setting in `lang/en.json` (about 60 characters).
- [ ] Kit 1.6.4: nothing to change. Its own right-click menu keeps working; its copied values now paste in Murals' section too (one clipboard for every module's kit), and a right-click in Murals' section opens only Murals' menu. If Slow Doors' menu items are just Copy / Paste / Reset to default, `kit.menu.basic(section, { enabled })` can replace them (optional).
- [ ] For each setting that deserves one, a short description in `lang/en.json` beside its name: `SLOWDOORS.Settings.<Setting>.Short` next to `…Name` / `…Hint` (a few words, shown after the title). Settings without one just get the (?).

## Penumbra (prefix `pn`)

- [ ] `scripts/panel.js`: `export const kit = createKit({ prefix: "pn", storeKey: \`${MODULE_ID}.lightConfig.collapsed\`, i18n: { menuHint, menuError } })`, importing `createKit` from `../kit/kit.js`.
- [ ] `light-config.js`'s `init()` calls `kit.installStyles();`.
- [ ] In `onRender`'s `if (compact) { … }` block, right after `makeDialogCollapsibles(app, content);`:
  ```js
  kit.compact.pinFooter(root);   // Preview and Update always in view
  ```
- [ ] Light sheet layout (Basic tab): Light type row → Name → Preset at the top; core's rows; the type's own section after Light Appearance; Soft Shadows; then the Macro row last (so it sits just above other modules' sections, e.g. Tagger).
  - The Macro row is not inside the Light type section: it's its own `div.pn-section.pn-plain.pn-macro-section` (`data-pn-key="pn:macro"`) holding `macros.buildRow(doc)`, built by `penumbraSections` (`keep(".pn-macro-section", kind !== "target", …)`) and placed by `placeSections` after Soft Shadows.
  - Name: after hints become tooltips, `nestNameRow(basic ?? form, typeSection)` moves core's Name `.form-group` into the Light type section right after `.pn-type-row`, adding class `pn-name-row`; any other Name row carrying `pn-name-row` (a stale copy) is removed, and a Name row without that class (core's newest render) is the one kept.
- [ ] `styles/penumbra.css`: `.pn-type-label` includes `text-transform: capitalize;`.
- [ ] `styles/penumbra.css` has these rules (top rows and Macro row at the kit's box height, a little tighter):
  ```css
  .pn-section.pn-type > .form-group.pn-name-row { display: flex; align-items: center; gap: 0.3rem; margin: 0; padding: 0; }
  .pn-type > .pn-name-row > label { flex: 0 0 auto; min-width: 4.2em; margin-right: 0.2rem; font-weight: 600; color: inherit; line-height: normal; white-space: nowrap; }
  .pn-type > .pn-name-row > .form-fields { flex: 1; min-width: 0; }
  .pn-section.pn-macro-section { margin-top: 0.15rem; }
  .pn-macro-section > .pn-macro-row { margin-top: 0; }
  .pn-section.pn-type { gap: 5px; }
  .pn-section.pn-type > .pn-preset-row { margin-top: 0; }
  .pn-preset-row > select, .pn-type > .pn-name-row input, .pn-macro-slot { height: var(--pn-ctl-h); }
  .pn-icon-btn { flex-basis: var(--pn-ctl-h); width: var(--pn-ctl-h); height: var(--pn-ctl-h); line-height: calc(var(--pn-ctl-h) - 2px); }
  ```
  (They go after the older `.pn-preset-row`, `.pn-icon-btn` and `.pn-macro-slot` rules, so they win.)
- [ ] Kit 1.3: `styles/penumbra.css`'s `.pn-section.pn-plain` rule has `margin: 0 0 0.1rem;` (was `0.1rem 0 0.2rem`), and `.pn-section.pn-macro-section` has `margin-top: 0.15rem;` (was `0.5rem`): the top rows and the Macro row sit as close to the sections as the sections now sit to each other.
- [ ] Kit 1.3: nothing in Penumbra overrides Foundry's row widths inside the light sheet's sections. Elevation's slider (kit 1.4: `kit.weighted`) takes the kit's column like Foundry's slider rows; Brightness and Follow need nothing. The Volumetrics tab's own `.pv-row` 38% label width is separate and can stay.

### Kit 1.4 (Penumbra)

- [ ] **Elevation on the kit's weighted slider.** In `onRender`, where `addElevationSlider(basic ?? form)` was:
  ```js
  const elevation = (basic ?? form).querySelector('input[name="elevation"]');
  const d = canvas?.dimensions?.distance || 5;
  if (elevation) kit.weighted(elevation, { min: -10 * d, max: 100 * d, curve: { mid: 5 * d }, zeroAt: 0.15, snap: "near0" });
  ```
  Same scale as before (checked against `weightedScale`: identical values and positions), same steps (`snapNear0` = `tidy`). Core's box stays the field that saves, hidden; the kit's box beside the slider takes any value and the slider pins past its ends. The kit removes `slim` from the row itself.
- [ ] **Default Wall Height on the kit's weighted slider.** In `groupSettings`, where `addWallHeightSlider(root)` was:
  ```js
  const wallHeight = root.querySelector(`input[name="${MODULE_ID}.softShadows.wallHeight"]`);
  if (wallHeight) kit.weighted(wallHeight, { min: 0, max: 200, curve: { mid: 15 }, snap: "near0",
    end: { at: "min", value: 0, label: game.i18n.localize("PENUMBRA.SoftShadows.WallHeight.Infinite") },
    units: canvas?.scene?.grid?.units || game.system?.grid?.units || "" });
  ```
  The box shows "Infinite" at 0 and reads blank, "inf", "∞" or the label back as 0, as before. One difference: a negative number typed in is kept as typed (the old box turned it into Infinite); Penumbra already treats ≤ 0 as infinite.
- [ ] **Remove** `weightedScale`, `tidy`, `addElevationSlider`, `addWallHeightSlider`, `WALL_HEIGHT_SCALE`, `wallHeightText` and `parseWallHeight` from `light-config.js`. Tests that import them: use `kit.weightedScale` / `kit.snapNear0`, and look for the slider as `.pn-wslider` and the box as `.pn-wbox` in the row (was `.pn-elev-slider`, `.pn-wallh-slider`, `.pn-wallh-box`).
- [ ] **Pinned head on the kit.** In `onRender`, where `pinHead(root, typeSection)` was (compact only):
  ```js
  const nav = [...content.querySelectorAll("nav.tabs, nav.sheet-tabs")].find(n => !n.closest(".tab"));
  if (compact) kit.compact.pinTop(root, typeSection && nav ? [typeSection, nav] : []);
  ```
  One sticky block (`.pn-pin-top`) holding the Light type section and the tab bar, over the scroller's padding in whole pixels; a target's sheet (no type section) unpins. **Remove** `pinHead`, and from `penumbra.css`: the `.pn-sheet-head` rules, the sticky tab-bar rule (`.application.pn-pinned-footer .window-content > :is(nav.tabs, nav.sheet-tabs) …`) and `.application.pn-compact .window-content { scrollbar-gutter: stable; }`. A rule that refers to `.pn-sheet-head` for other reasons (the first title under the tab bar) now refers to `.pn-pin-top`. Tests: `.window-content > .pn-pin-top` (was `.pn-sheet-head`).
- [ ] **Preview on the kit's footer switch.** `addPreviewSwitch` becomes:
  ```js
  function addPreviewSwitch(app, root, session) {
    kit.footerSwitch(root, { key: "preview", label: game.i18n.localize("PENUMBRA.LightConfig.Preview"),
      hint: game.i18n.localize("PENUMBRA.LightConfig.PreviewHint"), checked: session.preview,
      onChange: on => setPreview(session, on) });
  }
  ```
  What Preview does (setPreview, red marks) stays in Penumbra. **Remove** the `.pn-preview`, `.pn-preview input`, `.pn-footer-row` and `.pn-footer-row > button[type="submit"]` rules from `penumbra.css` (the kit's `.pn-footer-switch` and `.pn-footer-row` replace them). Tests: the switch is `.pn-footer-switch[data-pn-switch="preview"] input` (was `.pn-preview input`).
- [ ] Throttling saves while dragging stays in `watchLiveChanges` (unchanged): weighted sliders fire `input` on the field while dragging and `change` once on release, like the rows before.

### Kit 1.5 (Penumbra)

- [ ] `kit.keepScroll(app, root)` at the end of `onRender`'s layout (before `refit`): the light sheet keeps its scroll position when it re-renders (a type change, a preset).

### Kit 1.6 (Penumbra)

- [ ] **Game Settings:** in `groupSettings`, after the feature headings are added: `kit.settings.compact(root, { module: MODULE_ID });`. Penumbra's rows get one line of description under the title, the full text behind a (?); the feature headings and the Default Wall Height slider stay as they are.
- [ ] Kit 1.6.1: **Default Wall Height has no unit after its box.** In `groupSettings`, the `kit.weighted(wallHeight, { … })` call has no `units:` option (drop `units: canvas?.scene?.grid?.units || game.system?.grid?.units || ""`). Nothing else changes there: the slider now gives 0.5 right beside "Infinite" by itself.
- [ ] Kit 1.6.2: **Game Settings: one line of description under each title.** Nothing to change in code. Check each of Penumbra's settings: its line is its `.Short` text, else the first sentence of its hint. Where that first sentence is too long for one line, or doesn't read well alone, add a `.Short` key for it (`"PENUMBRA.<…>.Short"` beside its `.Name`). Keep `.Short` texts to about 60 characters.
- [ ] Kit 1.6.3: **Feature headings indented like the kit's sub-group titles.** `styles/penumbra.css`'s `.pn-settings-head` rule has `padding: 0 0 1px var(--pn-sub-indent);` (was `padding: 0 0 1px;`), so "Penumbra", "Soft Shadows" and the others sit in a little, the line under them full width.
- [ ] Kit 1.6.3: nothing in Penumbra sets a height, `display` or grid on its own settings rows (`.form-group` with `data-setting-id="penumbra.…"`) apart from the collapsed `display: none`: the kit lays those rows out. If the console shows `panel kit … a Game Settings row is shorter than its description line`, send that line to the UI chat.
- [ ] Short descriptions in `lang/en.json`, beside each setting's `.Name` / `.Hint` (a few words, shown after the title in the description's colour). For the Bounce page:
  ```json
  "PENUMBRA.Bounce.Feature.Short": "Light landing on the floor",
  ```
  and the same for the others that deserve one (e.g. Directional lights bounce, Spotlights bounce), keyed `<their name key without .Name>.Short`. Settings without one just get the (?).

## Penumbra – Wall Murals (prefix `pwm`)

Already on the kit (`createKit({ prefix: "pwm", storeKey: \`${MODULE_ID}.panel.collapsed\` })`, `kit.installStyles()` in `injectCSS`). Kit 1.5 has the pieces `wall-sheet.js` built for itself; switch over and remove the module's own copies (until they're removed, the kit's and the module's rules both apply, and some things dim twice):

- [ ] **Sub-heads:** `kit.ui.sub(key, L(title), rows, { hint })` for Image, Colour, Glass and Motion (their rows go in its grid), and `kit.ui.sub("pwm:placement", L("PlacementLegend"), placeHtml, { grid: false })` for Placement (the card and its own two columns go in as they are). The same keys (`pwm:image`, …), so remembered state carries over. `ui.finish` makes them collapsible. **Remove** the module's `sub()` builder, its sub-head collapsing loop, and the `.pwm-sub`, `.pwm-sub-head`, `.pwm-sub.pwm-collapsed` and `.pwm-sub-head.pwm-collapsed .pwm-chev` rules. The Glass sub-head's (?) is the `hint` option.
- [ ] **The on/off box in the legend:** `kit.ui.legend(L("Legend"), { toggle: { name: field("enabled"), checked: enabledOf(saved), hint: L("EnabledHint") } })` (the effective value, as now). `ui.finish` dims the body while it's off (`.pwm-off`). The box's class is now `.pwm-legend-toggle` (was `.pwm-enable`): update the code that finds it. Keep what it does (the Light restriction). **Remove** the legend's flex rules, the `.pwm-enable` rule and `.pwm-section.pwm-mural.pwm-off .pwm-sub, … .pwm-status { opacity }` (otherwise it dims twice).
- [ ] **Percent rows:** `kit.ui.range(field(key), f[key], 0, 100, 5, "%", { scale: 100, placeholder: Math.round(dflt * 100) })` for Strength, Frost and Ripple. The named field holds 0–1 itself, so `readValues` reads it as now. **Remove** `pctRange`, `wirePercent` and the `.pwm-pct` rule.
- [ ] **Handing over (optional, the reverse of Slow Doors'):** where the mural's Glass rows should show that Slow Doors has the door's glass, `kit.handOver(glassSub, note)` (rows dimmed but usable, an italic note); `null` hands them back.
- [ ] **Scroll:** `kit.keepScroll(app, root)` at the end of `addWallSection` (one keeper per window, shared with Slow Doors in the same wall window).
- [ ] (Optional) `readValues` can use `kit.fieldValue(el)`. Note it returns null for empty text, where `readValues` gives "".
- [ ] Kit 1.6.4: **Right-click menu (Copy, Paste, Reset to default), as Slow Doors has.** In `addWallSection`, right after `kit.ui.finish(app, root, section);`:
  ```js
  kit.menu.basic(section, { enabled: () => game.user?.isGM, rows: ".pwm-prow" });   // Placement's rows too
  ```
  Right-click a row: Copy, Paste, and Reset to default for fields that show their default as a placeholder. Right-click the Mural legend or a sub-group title: reset all of it. Values copied in Slow Doors paste here and back. If a field's default isn't blank-means-default (e.g. a colour), pass `defaultOf: el => …` (return undefined for no Reset item).

### Kit 1.6 (Wall Murals)

- [ ] **Game Settings:** in a `renderSettingsConfig` hook, `kit.settings.compact(root, { module: MODULE_ID })`.
- [ ] Kit 1.6.2: **Game Settings: one line of description under each title** (the `.Short` text, else the hint's first sentence). Nothing to change in code. Where a first sentence is too long for one line, add a `.Short` key for that setting in `lang/en.json` (about 60 characters).
- [ ] Short descriptions in `lang/en.json` as `<the setting's name key without .Name>.Short` (only for settings registered with a name key ending in `.Name`; otherwise pass `short: { key: text }`).

## Enhanced Wall Heights (prefix `ewh`)

New to the kit (2026-11-16). It works in the **Wall Config window**, which Slow Doors (`sd`) and Wall Murals (`pwm`) already share, so it adds its own section and leaves the window to them.

- [ ] `panel.js`: `export const kit = createKit({ prefix: "ewh", storeKey: \`${MODULE_ID}.panel.collapsed\` })`, importing `createKit` from `kit/kit.js` (the path from `panel.js`). Every class, stored key and style sheet then carries `ewh`.
- [ ] `kit.installStyles();` once, in the `init` hook.
- [ ] **Its section in the wall sheet** (`renderWallConfig`, GM only if it writes flags): a `fieldset.ewh-section` with `data-ewh-key="ewh:main"`, built with the kit: `kit.ui.legend(…)` (an on/off box via `toggle`, with the wall's *effective* value, if it has one), rows with `kit.ui.row` / `ui.select` / `ui.number` / `ui.range`, `kit.ui.sub(…)` for sub-groups. Heights that run from low to very high: the weighted slider (`ui.range(…, { curve: { mid }, end: { at: "max", value: null, label } })` for a top that can be "none"). Then `kit.ui.finish(app, root, section)`.
- [ ] **Don't run the whole-window helpers on the wall sheet:** no `kit.compact.hintsToTooltips`, `makeDialogCollapsibles`, `removeDuplicateSections`, `pinTop` or `pinFooter` there. Slow Doors already does them for that window; a second module doing them too would add a second (?) and a second arrow to Foundry's rows. Only `keepScroll` is shared: call `kit.keepScroll(app, root)` at the end of the render (one keeper per window, whichever module calls it).
- [ ] **Placement:** put the section after Foundry's own height or restriction rows, without moving anyone else's sections. Slow Doors orders its own (Door Configuration, its height section, Door Animation, Slow Doors) and Wall Murals keeps itself last; re-check on later renders (a `MutationObserver` on the form, as they do), only ever moving your own section.
- [ ] **If Slow Doors (or Wall Height) also shows a wall's heights:** settle which module owns them. The other dims its rows with `kit.handOver(subOrSection, "<who owns them now>")`, still usable, and gets control back when that's turned off. Ask the user before taking heights over.
- [ ] **Saving:** `kit.fieldValue(el)` types each field (checkbox → boolean, numbers → number or null, text → text or null). Throttle saves while dragging in the module, on the field's `input` events (`change` comes once, on release).
- [ ] **Game Settings:** in a `renderSettingsConfig` hook, `kit.settings.compact(root, { module: MODULE_ID })`, and a short description beside each setting's name in `lang/en.json` (`<name key without .Name>.Short`) where one helps.
- [ ] Kit 1.6.2: **Game Settings: one line of description under each title** (the `.Short` text, else the hint's first sentence). Nothing to change in code. Where a first sentence is too long for one line, add a `.Short` key for that setting in `lang/en.json` (about 60 characters).
- [ ] Anything Enhanced Wall Heights builds for its own panel that another module might want too (a control, a layout): build it under the `ewh` prefix in the module, and tell the user it's a kit candidate rather than editing `kit/`.

## Heightmaps (prefix `hm`)

Not on the kit yet. When it is: `createKit({ prefix: "hm", storeKey: "heightmap-elevation.panel.collapsed" })`, `kit.installStyles()` at init, sections built with `kit.ui.*` and finished with `kit.ui.finish`, and in a compact sheet `hintsToTooltips`, `makeDialogCollapsibles` and `pinFooter` (and `pinTop` for anything that should stay at the top), `keepScroll` on every render, `ui.sub` / `ui.legend` / `followSelect` / `fieldValue` as needed, and `settings.compact` for its Game Settings. Region elevation can use the weighted slider (`ui.range` with `curve` / `zeroAt`, or `kit.weighted` on a Foundry row). See `README.md`.
