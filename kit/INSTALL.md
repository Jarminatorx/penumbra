# Installing this kit in a module

For the chat that maintains the module. You've been handed a new `kit/` folder (see `KIT_REVISION` in `kit.js` and the revision list in `README.md`).

## Always

1. Set the module's `panel-kit` dependency in `package.json` to the new tag, then run `npm install` and `npm run kit:sync`: it replaces the whole `kit/` folder (`kit.js` imports `preview.js` and `fx.js`, so zip all of it). Never edit anything inside `kit/`; it's maintained in a separate UI chat and copied into every module unchanged. If a change seems to need the kit, say so instead.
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

- [ ] `scripts/panel.js`: `export const kit = createKit({ prefix: "pn", storeKey: `${MODULE_ID}.lightConfig.collapsed`, i18n: { menuHint, menuError } })`, importing `createKit` from `../kit/kit.js`.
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

### Kit 1.7.0 (Penumbra): the gobo card and window

Build the Gobo tab's card and its pop-out window on `kit.preview` (README, *Preview card and window*), from the answers in `panel-kit/PREVIEW-SHELL.md` ("Penumbra's needs"). Don't copy Murals' window. What stays Penumbra's: the drawing per light kind, deltas → fields, the snap targets, the marks.

- [ ] **One definition**, at load (e.g. `scripts/gobo-preview.js`): `export const goboPreview = kit.preview.define({ … })` with `id: "pn-gobo-preview"`, `` storeKey: `${MODULE_ID}.goboPreview` ``, `title` / `label` (the light's name), `text` (lang keys under `PENUMBRA.Gobo.Preview.*`: `tip`, `cardTip`, `popOut`, `play`, `playHint`, `following`, `pinned`, `pin`, `unpin`, `empty`, `emptyHint`, `cardLabel`), `views: [{ id: "snap", label, icon: "fa-solid fa-magnet", default: true }]`, and:
  - `draw(canvas, ctx)`: where the light lands, per kind (spot: the pool with the penumbra edge dotted; point Omni: the circle and its copies; Flat: the circle and the repeat; directional: a patch a few images wide), from `placedFrame` / `movedFrame`, at `ctx.width` × `ctx.height`, Spin and Drift from `ctx.now` (null: still). No text in the canvas. Return `inner` (the pool / circle / patch box, canvas pixels), `scale` (canvas pixels per scene pixel, the unit `a`, `b` are in), `marks: ({ px }) => svg` (the pool's outline, the reach, a drift arrow when Drift is on), `size` ("30° · 18 ft pool", "6 sq per image"), `moving` (Spin or Drift set).
  - `handle`: `begin` → `{ ox, oy, rot, a, b, ux, uy }` from the light's current frame. `drag(ctl, e)`: spot, Flat, directional: `offsetX = ox + (e.tx·ux + e.ty·uy) / (2a)`, `offsetY = oy + (−e.tx·uy + e.ty·ux) / (2b)` (`e.tx`, `e.ty` are scene pixels since the start); Omni: `rotation = turn(rot, angle(e.point) − angle(e.start), false)`. With `e.snap`: offsets onto 0 (and the image's edges onto the pool's, spot without Repeat; whole and half images with Repeat) within `e.near.scene / (2a)`; return `{ snapText }`. `scale(ctl, e)`: `zoom` (spot) or `scale` (others) by `kit.preview.scaleStep(v, e.factor, e.snap)` (Size onto 1 for spot); `turn(ctl, e)`: `kit.preview.turn(rotation, e.by, e.snap)`; `nudge(ctl, e)`: Offset by a step (Shift: a whole image). Clamp to the fields' ranges.
  - `panel: ctl => …`: the Gobo rows (Image, Size, Offset X / Y, Rotation, then the rest), built as in the Gobo tab, with the same names (`flags.penumbra.gobo.<key>`).
- [ ] **The card in the Gobo tab:** `kit.ui.sub("pn:gobo:place", L(…), goboPreview.cardHtml({ side: <Image, Size, Offset X / Y, Rotation rows>, sideGrid: true }), { grid: false })`, the rest of the gobo rows below it. Narrow (the usual light panel) it stacks the card above them; wide, beside.
- [ ] **Bind on every render** of the light panel, after the Gobo tab is in the window: `` goboPreview.bind(app, { root: <the Gobo section>, name: k => `flags.penumbra.gobo.${k}`, defaults: <the gobo defaults>, live: () => <the gobo is on> }) ``. The card draws nothing while the Gobo tab is closed (the kit checks), and the controller finds fields in any tab by name. Call `ctl.changed()` when the light changes from outside the sheet (saved, moved on the canvas). `goboPreview.drop(app)` on the sheet's close (the kit also drops on `closeApplicationV2`).
- [ ] **Saving and Preview:** the kit sets fields as if typed: `input` while dragging, one `change` on release (300 ms after the last scroll or key). `watchLiveChanges` stays as it is (it shows the drag on this client, saves on change), and changed fields get their red mark as for typed ones. Check a drag saves once.
- [ ] Rows that don't apply (Offset on Omni, Drift without Repeat) carry `pn-na` in the tab as now: the window's panel copies it by itself.

### Kit 1.8.0 (Penumbra): the gobo's motions from `fx.js`

The shape agreed in `panel-kit/FX-LIBRARY.md` (your answers): moves on the CPU, warps in GLSL (README, *Image motion*). `import * as fx from "../kit/fx.js"`.

- [ ] **Tile:** the gobo's Tile becomes `off` / `repeat` / `mirror` (`fx.tileOf` reads the old `tile` true / false as repeat / off); directional and Flat point lights: repeat or mirror (off reads as repeat for them).
- [ ] **Moves:** each frame, `const map = fx.fxMove(look, t, size)` (`size`: one image in grid squares), composed with the gobo's own frame (`map.after(<the map placedFrame gives q from>)`) into what `projMap` sends (`pnGoboA` / `pnGoboB`). **Remove** the gobo's own Spin and Drift maths (`movedFrame`'s, `pnGoboMove`); Drift stays Tile-only, as now. `t = fx.fxTime({ epoch: <this client's start>, id: light.id })`: not `Date.now()` since 1970 (Swirl speed would lose precision).
- [ ] **Warp:** include `fx.FX_WARP_GLSL` once in each shader that reads the gobo, with `fx.fxUniformsGlsl("pnGoboFx")`; at the gobo's one read: `float k; vec2 q2 = fxTile(fxWarp(q, pnGoboFxA, pnGoboFxB, pnGoboFxC, k), pnGoboFxTile);`, the light × `k`. The Volumetrics tint's read the same way (the second call site; no more). Send `fx.fxUniforms(look, t, size, map)`'s `A`, `B`, `C` and `fx.tileIndex(look.tile)` with the gobo's other uniforms.
- [ ] **Omni** (angle across, distance up), with fx.js's parameters: Pulse scales the distance (`fx.pulseScale(look, t)`); Swirl turns the angle by the twist × `fx.swirlFalloff(distance, radius)` (no extra `atan`); Ripple wobbles both coordinates as in Frame mode.
- [ ] **Rows:** `` kit.rows.fx("flags.penumbra.gobo.", <the gobo's flags>, { only: [...], text: k => game.i18n.localize(`PENUMBRA.Gobo.Fx.${k}`) }) `` in the Gobo tab, in place of its Spin, Drift and Direction rows (the same flag names: `spin`, `drift`, `driftAngle`); new flags `pulse`, `pulseSpeed`, `pulseShape`, `swirl`, `swirlRadius`, `swirlSpeed`, `ripple`, `rippleSize`, `rippleSpeed`, `rippleAngle`, `tile`. Then `kit.followSelect(root, goboSection, '[name="flags.penumbra.gobo.tile"]')` dims Drift and Direction while Tile is off (**remove** your own Drift-without-Repeat dimming). Lang keys for every `fx.FX_TEXT` key under `PENUMBRA.Gobo.Fx.` (names, `…Hint`, `pulseShape_sine`, `pulseShape_beat`, `rippleAngle_none`, `tile_off`, `tile_repeat`, `tile_mirror`). The % rows keep 0–1 in their flags; Ripple direction blank = standing.
- [ ] **The preview card** (1.7.0): draw from `fx.fxMove` and `fx.fxWarp`, `moving: fx.fxMoving(look)`.
- [ ] Render test: the gobo shader's warp against `fx.fxWarpU` for a few looks (the kit's own test does this for the bare GLSL).

### Kit 1.9.0 (Penumbra): the user's notes on the gobo card and window (2026-11-30)

The kit's side (the window's divider and menu, the note over the card, the turning-point mark, sharp drags, plain numbers in the motion rows, the indented sub-settings) is done; these are Penumbra's.

- [ ] **Dragging the light on the canvas blanks the card** ("The light isn't on…"): while Foundry drags a light it draws a preview copy, and `goboGeometry` finds no `_pnGoboBase` on the original. While it's dragged, read the geometry from the drag's preview copy (or keep the last geometry and move it with the light), so the card keeps showing the gobo. The note itself now sits over the card (kit), so nothing below jumps.
- [ ] **The pop-out window shrinks and blurs while dragging:** `draw` halves its own picture on `ctx.draft` (on top of the kit's draft) and keeps a fixed 40-pixel `pad`. Remove `res` (draw the picture at the canvas's size: the kit drafts only when drawing is slow) and use `ctx.frame` for the margin.
- [ ] **Overscan like Murals:** leave `ctx.frame` round the light's area and draw the image faintly there (as outside the pool now), so the image past the light shows on every kind.
- [ ] **The turning point:** return `axis: { x, y }` (canvas pixels: the image's own middle, `X(frame.cx), Y(frame.cy)`; Omni: the light) from `draw`.
- [ ] **Blur, Brightness, Strength in the card:** apply them in `paint` as the shader does (Blur: the blurred copy the shader reads; Brightness and Strength: the light's colour × them).
- [ ] **Image and Placement as the mural's** (the user prefers Murals' layout, and plain numbers to %): the Gobo tab's Placement = Image row, then `` kit.rows.placement(`flags.${MODULE_ID}.gobo.`, gobo, { only: ["fit", "tile", "scale", "offset", "rotation"], fits: <yours>, text }) `` (add Fill and Opacity if the gobo should colour what's outside the image). That means: Size becomes **Scale X / Y** (×, linked; 1 = as Size 1 is now; the handle's scroll sets both), Offset X / Y plain shares (1 = one frame, was the % row), no % rows anywhere in the Gobo tab. Read old flags (`zoom` / `scale`, and offsets) into the new ones once.
- [ ] **Motion's sub-settings:** nothing to do (kit.rows.fx indents them). Any other row of yours that tunes the one above it: add `pn-row-sub` to its `cls`.
- [ ] **Point light, Flat, Tile Off:** one image, untiled (now it always repeats): with Tile off, outside the image's frame is nothing (Fill, if you take it).
- [ ] **Tile on the canvas:** Repeat and Mirror work in the card but not on the canvas, and Swirl brings in black: the gobo shader must take the warp's result through `fxTile` before reading the image (`read(fxTile(qA, uFxTile))`), for every light kind, as `paint` does.
- [ ] **Swirl speed** turns the vortex now (kit fx.js 1.9.0): send `fxUniforms(…).D` too and read the image twice while `D.w > 0.5` (`fxWarp2`, README); `paint` mixes `fxWarpU`'s `x2, y2` by `mix`. Omni: its twist + `swirlFlow(look, t).a` / `.b`, mixed the same way. The canvas must keep ticking while only Swirl speed is set (`fx.fxMoving` says so).
- [ ] **Reset to default** in the Gobo tab: Penumbra's own menu resets to its own table, which lacks the fx keys (Ripple, Ripple size…) and has wrong values for some (Offset X, Blur). Use `GOBO_DEFAULTS` + `fx.FX_DEFAULTS` there, or `kit.menu.basic` (blank = the placeholder's default). The window's panel has the kit's menu by itself.
- [ ] **The window's panel width:** the kit's divider sets it now (default 340 px, remembered); drop any `panelWidth` of your own.

### Kit 1.10.0 (Penumbra): the user's second round of gobo notes (2026-11-30)

The kit's side is done (the Update button, Tab, Drift's dead zone, Pulse to 2, Drift both ways, Swirl speed needing Swirl and crossfading less often, Ripple tint, the dimmed sub-settings). These are Penumbra's:

- [ ] **Update sometimes does nothing** (twice, after long play; the X then closes and the changes stick). The kit's number fields could hold values off their step, which stops the browser saving the form, silently from a closed tab: fixed in the kit (any value, 1.10.0). Check your own number inputs (built outside the kit, e.g. Copies) use `step="any"` too. If it happens again, the console has `panel kit … the form can't be saved: "<field>" …`; if it doesn't, look for an error thrown in your submit handler.
- [ ] **A dotted line along each tile's edge** (Repeat, on the canvas): the texture read jumps mip level where `fxTile` wraps. Read with the derivatives of the unwrapped coordinates: `textureGrad(tex, fxTile(q, uFxTile), dFdx(q), dFdy(q))` (WebGL2), or a texture without mipmaps; with Repeat the texture's own REPEAT wrap (MIRRORED_REPEAT for Mirror) and the unwrapped `q` also works.
- [ ] **Tile Off: blur the image's edge** with Blur, as its inside (a band as wide as the blur where the image fades out), in the shader and the card.
- [ ] **Omni, Drift negative:** let Drift's sign through on the Omni map (inwards for negative; the kit's Drift row now runs −10…10).
- [ ] **Omni: the blurred core turns the opposite way** to the tiled image, and doesn't follow Copies: turn it the same way, and scale it with Copies (roughly is fine).
- [ ] **Point light, Flat: Scale 1 = today's 8** (the default 1). Spotlight's Scale 1 stays as it is.
- [ ] **Spotlight Cone and Penumbra angle:** changing them should scale the gobo smoothly about a fixed point (the pool's middle / the light's axis), on the canvas and in the card; it now scales, slides, then scales again. And Penumbra angle below 1 has no effect on the gobo's size, above 1 it scales it up: make it act both ways (or not at all).
- [ ] **Snap more often:** quarter steps, sized to the image: `kit.preview.snapGrid(x, 0.25 / scaleX, thr)` (and Y), so a zoomed-in or -out image snaps in quarters of what you see.
- [ ] **Ripple tint:** add `"rippleTint"` to the Gobo tab's `kit.rows.fx` `only` list (a new flag `rippleTint`, default 1). The warp's `k` is now above 1 on the crests: don't clamp the light × `k` to 1 (shader and `paint`).
- [ ] Pulse up to 2 and the dimmed sub-settings: nothing to do (kit rows, `fx.pulseScale`).

### Kit 1.10.1 (Penumbra)

- [ ] **An Image section above Placement** (the user, 2026-11-30): the Gobo tab's Image and Custom Image rows move out of Placement into their own sub-group above it, `kit.ui.sub("pn:gobo:image", L(…Image), <Image + Custom Image rows>)`, as the mural's Image sub-group; Placement then starts with Projection (and Copies). The same in the window's panel.
- [ ] The rows beside the card: nothing to do if they're in `cardHtml({ side, sideGrid: true })` (their label column now fits the labels, no wide gap); rows of your own grid there: put them in `sideGrid` instead.

## Penumbra – Wall Murals (prefix `pwm`)

Already on the kit (`createKit({ prefix: "pwm", storeKey: `${MODULE_ID}.panel.collapsed` })`, `kit.installStyles()` in `injectCSS`). Kit 1.5 has the pieces `wall-sheet.js` built for itself; switch over and remove the module's own copies (until they're removed, the kit's and the module's rules both apply, and some things dim twice):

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

### Kit 1.7.0 (Wall Murals): the Placement card and the preview window on the kit's shell

`kit.preview` is Murals 0.21.2's card, window and controller, made generic (README, *Preview card and window*). Move onto it with **no visible change**: same look, same window, same remembered place and view switches (the kit's keys are `${MODULE_ID}.preview.position` and `${MODULE_ID}.preview.view`, Murals' own). What stays Murals': `drawCard` and what it draws, the marks, the snap targets, how a gesture becomes Offset / Scale / Rotation, the panel's rows.

- [ ] **One definition**, at load (`preview-window.js` can become it): `export const pv = kit.preview.define({ … })` with
  - `id: "pwm-preview"`, `` storeKey: `${MODULE_ID}.preview` ``, `icon: "fa-solid fa-image"`, `size: { width: 820, height: 520 }`, `panelWidth: 260`, `title` / `label` (the wall's label, as now), `text` (your lang keys: `tip`, `cardTip`, `popOut`, `play`, `playHint`, `following`, `pinned`, `pin`, `unpin`, `empty`, `emptyHint`, `cardLabel`; `{name}` stands for the label);
  - `views`: `{ id: "mode", options: [{ value: "lit", … }, { value: "image", … }] }`, `eye`, `outside`, `snap` (defaults as `VIEW_DEFAULTS`);
  - `toolbar: [{ id: "reset", … run: ctl => ctl.reset() }]`, `cardButtons: [{ id: "reset", icon: "fa-solid fa-arrow-rotate-left", hint: L("ResetPlacement"), run: ctl => ctl.reset() }]` (pop-out and Play are the kit's);
  - `panel: ctl => …` the rows `contentFor` builds today (Image, the Placement / Colour / Alpha sub-groups, the note), with the sheet's field names; `panelWired` for the link and door buttons and Scale's link mirror; `panelRefresh` for the Colour / Alpha title notes;
  - `draw(canvas, ctx)`: `drawCard` with `ctx.where === "card"` as the sheet's card (`box: { length, height: CARD_BOX_HEIGHT }`, width 260, maxHeight 320, frame 6) and otherwise as the window's (`width: ctx.width`, `maxHeight: ctx.height`, frame `Math.round(margin / ctx.px)`, `mode` / `outside` / `sight` from `ctx.view`, `guides: ctx.guides`). Return `{ ...r, inner: r.inner, scale: r.inner.w / size.length, marks: ({ px }) => <_overlay's SVG with q = px>, size: "20 × 12 ft", readout, note: <the endless-height warning>, moving }`. Keep what `draw` needs from the sheet (`cardOpts`, `isDoor`, the link) on the controller under your own key after `bind` (e.g. `ctl.pwm = { opts: cardOpts, isDoor: isDoorWall, link }`).
  - `handle`: `begin: ctl => ({ ox: ctl.num("offsetX"), oy: ctl.num("offsetY") })`; `drag: (ctl, e)`: `bh = e.draw.b1 - e.draw.b0`, `ox = e.state.ox + e.sx`, `oy = e.state.oy + e.sy / bh`, with Snap `snapAxis(ox, …, e.near.x, …)` / `snapAxis(oy, …, e.near.y / bh, …)` as now, then `ctl.set({ offsetX, offsetY })` and return `{ snapText, guides }`; `scale: (ctl, e) => ctl.set(scaled(ctl, e.factor, e.snap))`; `turn: (ctl, e) => ctl.set({ rotation: kit.preview.turn(ctl.num("rotation"), e.by, e.snap) })`; `nudge` as the window's arrow keys (0.5 scene units, Shift a grid square).
- [ ] **The sheet's card** in the Placement sub-group: `` kit.ui.sub("pwm:placement", L("PlacementLegend"), pv.cardHtml({ side: `<div class="pwm-pgrid">…</div>` }), { grid: false }) `` in place of the `.pwm-place` / `.pwm-card` markup (the Placement rows unchanged beside it).
- [ ] **Bind on every render**, where `ctl.bind({ … })` was: `const ctl = pv.bind(app, { root: section, name: field, defaults: LOOK_DEFAULTS, values: () => readValues(form), reset: () => resetPlacement(), live: muralOn })`. Murals' `updateWall` and `controlToken` hooks call `ctl.changed()` instead of `drawCards()`; the sheet's own edits redraw by themselves. `closeWallConfig`: `pv.drop(app)` (the kit also drops on `closeApplicationV2`). `previewTarget()` → `pv.target()`; the pop-out is the kit's (`pv.open(ctl)`).
- [ ] **Remove** `card-control.js`; the window class, `snapAxis` / `turn` copies and the CSS in `preview-window.js` (the kit's `snapAxis`, `turn`, `scaleStep` replace them); from `wall-sheet.js` `wireCard`, `drawCards`' own animation (`tick`, `anim`, the Play button state: `ctl.playing` is the kit's) and the CSS rules `.pwm-place`, `.pwm-card`, `.pwm-card-canvas`, `.pwm-card-bar`, `.pwm-card-size`, `.pwm-card-tip`, `.pwm-height-warning` and the 380 px container query (the kit's `.pwm-pv-*` rules replace them; `.pwm-pgrid`, `.pwm-prow`, `.pwm-pfields`, `.pwm-axis`, `.pwm-link` stay).
- [ ] **Tests:** the card is `.pwm-pv-card-canvas` (was `.pwm-card-canvas`), its buttons `[data-pwm-pv="popout"]`, `[data-pwm-pv="reset"]`, `[data-pwm-pv="play"]`, the size `.pwm-pv-card-size`, the warning `.pwm-pv-card-note`; the window's buttons `[data-pwm-pv="pin"]`, `[data-pwm-pv="view:snap"]`, `[data-pwm-pv="view:mode:image"]`. The window's own classes (`.pwm-pv-canvas`, `.pwm-pv-area`, `.pwm-pv-dims`, `.pwm-pv-snap`, `.pwm-pv-panel`, `.pwm-pv-follow`) are as before.
- [ ] **What changes, and is meant to:** a drag fires `input` while moving and one `change` on release (was both on every move); a scroll or key fires `change` 300 ms after the last step; the sheet's card takes the window's keys too (arrows, + / −, [ / ]); the drag is measured in the pointer's own space at each move (the "drag feels low" note: ask the user to try it at their interface scale). Nothing else should look or act differently: compare the sheet and the window with 0.21.2 side by side.

### Kit 1.8.0 (Wall Murals): the mural's motions from `fx.js`

`import * as fx from "../kit/fx.js"` (README, *Image motion*). Sway, Frost and Glow stay Murals'.

- [ ] **The look:** `lookFrom` takes `fx.fxLook(o)`'s keys (Spin, Drift, Direction as now; Ripple's new `rippleSize`, `rippleSpeed`, `rippleAngle`; new `swirl`, `swirlRadius`, `swirlSpeed`, `pulse`, `pulseSpeed`, `pulseShape`); Tile becomes `tile` off / repeat / mirror (`fx.tileOf(o.tile, o.repeat)` reads the old Repeat box).
- [ ] **Moves:** `animatedLook`'s Spin and Drift → `fx.fxMove(look, t, size)` with `size` one copy of the image in squares (`|scaleX| × length / grid`, `|scaleY| × height / grid`), applied after `imageQ` (`map.apply(imageQ(…))`) or folded into the look from `map.angle` / `map.shift`; **remove** Murals' own Spin / Drift maths. `t` from `fx.fxTime({ id: wall.id })` (keep it small: Swirl speed).
- [ ] **Warp:** the mask painter's one image read takes `fxTile(fxWarp(q, …, k), …)` from `fx.FX_WARP_GLSL` (one call site: 0.21.2's compile lesson), the light × `k`; the CPU side (card, tests) `fx.fxWarpU` / `fx.fxTile`. **Remove** `rippleAt`, `RIPPLE_AMP`, `RIPPLE_SPEED`, `RIPPLE_SHIMMER` and the shader's ripple copy. Tell the user: Ripple's waves are now a size in squares (default 1) instead of 3–4 across the image, so a ripple set before looks different on a big wall.
- [ ] **Tile mirror** wherever the image tiles (CPU `fx.fxTile`, GPU `fxTile`).
- [ ] **Rows:** the Motion sub-group's Spin, Drift, Direction and the Effects' Ripple become `` kit.rows.fx(`flags.${MODULE_ID}.mural.`, f, { only: [...], text: k => L(`Fx_${k}`) }) `` (add Swirl, Pulse, Ripple's new rows where they fit); Placement's Repeat box becomes a Tile select named `tile` with `fx.TILE_MODES` (it stays in your Placement grid; `kit.followSelect` on it dims Drift and Direction). Lang keys for the `fx.FX_TEXT` keys you show.
- [ ] Sight, the token test and fog keep reading the still image (shared rule 1).
- [ ] Murals' GPU-against-CPU render tests: add looks with Swirl, travelling Ripple and Mirror.

### Kit 1.9.0 (Wall Murals): the user's notes on the mural window (2026-11-30)

- [ ] **Placement as the gobo's:** the Placement grid's rows become `` kit.rows.placement(`flags.${MODULE_ID}.mural.`, f, { fits: ["stretch", "fit", "cover", "height"], defaults: { fillOpacity: door ? 1 : 0 }, text: k => L(`Place_${k}`) }) `` beside the card (`cardHtml({ side, sideGrid: true })`), in the sheet and the window's panel alike. **Remove** your `prow` / `.pwm-pgrid` rows, `pair()`, and the Scale link code (the kit's link does it; the handle's scroll still sets both). This brings **Mirror** (Tile: off / repeat / mirror: the 1.8.0 item).
- [ ] **Motion in the window's panel:** a Motion sub-group (`kit.ui.sub("pwm:pv:motion", …)`) with `kit.rows.fx` (Spin, Drift, Direction, Pulse, Swirl, Ripple…), the same as the sheet's.
- [ ] **Plain numbers, no %:** the sheet's % rows (Vivid, Frost, Ripple; `ui.range`'s `scale: 100`) become 0–1 numbers (the flags already hold 0–1: only the row changes).
- [ ] **The pop-out window's drag:** lay `draw` out from `ctx.width`, `ctx.height` and `ctx.frame` (the margin: `frame: ctx.frame` for `drawCard`), nothing in fixed pixels, so a draft looks like the full card. The snap chip is `.pwm-pv-chip` now (it was `.pwm-pv-snap`, the same class as your Snap button: the "Snapped" text landed on the toolbar). **Remove** any `.pwm-pv-*` CSS left from 0.21.2.
- [ ] **The turning point:** return `axis: { x, y }` from `draw` (canvas pixels: the image's own middle after Offset, where Spin and Rotation turn it).
- [ ] Your rows that tune the one above them (Sway's Speed and Gust): `pwm-row-sub` in their `cls`.
- [ ] **Remove** 0.22.0's `container-type: normal` on the kit card's wrapper: the kit no longer uses a container query there (it measures the card's width and stacks it below 380 px), so the card can't collapse, and with the override gone it stacks again when narrow.

### Kit 1.10.0 (Wall Murals)

- [ ] **Ripple tint:** add `"rippleTint"` to your `kit.rows.fx` `only` list (a new flag `rippleTint`, default 1). It replaces 1.9.0's trough dimming (a grid-like pattern): the crests are up to 12% lighter, the troughs 12% darker at 1, so a mural with Ripple looks a little different. `k` can be above 1 now: don't clamp the light × `k` to 1 in the mask painter.
- [ ] Your own number inputs (outside the kit): `step="any"` (a value off its step stops the wall sheet saving; the kit's own are fixed in 1.10.0).
- [ ] Nothing else: Pulse up to 2, Drift both ways (negative: the other way), Swirl speed needing Swirl, the dimmed sub-settings, Tab and the sliders' dead zone come with the kit.

### Kit 1.10.1 (Wall Murals)

- [ ] The Placement rows beside the card: nothing to do if they're in `cardHtml({ side, sideGrid: true })` (the gap between labels and controls is gone); if they're in a grid of your own, use `sideGrid: true` instead.

## Enhanced Wall Heights (prefix `ewh`)

New to the kit (2026-11-16). It works in the **Wall Config window**, which Slow Doors (`sd`) and Wall Murals (`pwm`) already share, so it adds its own section and leaves the window to them.

- [ ] `panel.js`: `export const kit = createKit({ prefix: "ewh", storeKey: `${MODULE_ID}.panel.collapsed` })`, importing `createKit` from `kit/kit.js` (the path from `panel.js`). Every class, stored key and style sheet then carries `ewh`.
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
