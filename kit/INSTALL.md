# Installing this kit in a module

For the chat that maintains the module. You've been handed a new `kit/` folder (see `KIT_REVISION` in `kit.js` and the revision list in `README.md`).

## Always

1. Replace the module's whole `kit/` folder with this one. Never edit anything inside `kit/`; it's maintained in a separate UI chat and copied into every module unchanged. If a change seems to need the kit, say so instead.
2. Go through your module's checklist below. Every item is a check: if it's already there, leave it; if it's missing, add it. Don't undo or rewrite anything else in the module.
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
- [ ] Kit 1.3: nothing in Penumbra overrides Foundry's row widths inside the light sheet's sections. `addElevationSlider` copies its `.form-fields` flex from a core slider row (that's right: it picks up the kit's column); Brightness and Follow need nothing. The Volumetrics tab's own `.pv-row` 38% label width is separate and can stay.

## Heightmaps (prefix `hm`)

Not on the kit yet. When it is: `createKit({ prefix: "hm", storeKey: "heightmap-elevation.panel.collapsed" })`, `kit.installStyles()` at init, sections built with `kit.ui.*` and finished with `kit.ui.finish`, and in a compact sheet `hintsToTooltips`, `makeDialogCollapsibles` and `pinFooter`. See `README.md`.
