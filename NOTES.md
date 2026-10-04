# Penumbra (merged module) — notes

**Module id:** `penumbra` · **Version:** 0.1.0 · **Target:** Foundry v14 only · **Status:** Soft Shadows (0.7.5), Spot (0.3.4) and Sun (0.3.2) merged into one module per the README's merge plan, plus a new compact Ambient Light panel. All tests pass in Node / headless Chromium / PIXI 7.4; **not yet run in Foundry.**

Terms (shared with heightmap-elevation and slow-doors): **Wall** = WallDocument (persisted). **Edge** = canvas.edges entry (client-local). **Segment** = plain `{ax, ay, bx, by}` geometry. **Sense** = move/sight/light/sound values.

Feature design and history stay in the standalone NOTES (`soft-shadows/NOTES.md`, `spot/NOTES.md`, `sun/NOTES.md`). This file covers the merge and what's new.

## Layout
```
penumbra/                      (the folder must be named "penumbra" in Foundry's modules dir)
  module.json                  id penumbra; one esmodule; styles; conflicts with the 3 standalone ids
  scripts/penumbra.js          entry: registers settings, starts features whose master toggle is on, builds the API, runs the migration
  scripts/shared.js            MODULE_ID, legacy ids, logger, readFlag (with legacy fallback), wrapPath, isPenumbraSource, pxPerUnit
  scripts/soft-shadows.js      + soft-geometry.js (pure, unchanged)
  scripts/spot.js              + spot-geometry.js (pure, unchanged)
  scripts/sun.js
  scripts/light-config.js      the compact Ambient Light panel and the settings-window headings
  scripts/migration.js         one-time copy of the standalone modules' flags and settings
  styles/penumbra.css
  lang/en.json                 the three lang files concatenated + new keys (shared PENUMBRA.* namespace)
  test/                        see Tests
```
Features don't import each other. `light-config.js` imports Soft Shadows and Spot only for their sheet-section builders and `isActive()`.

## Settings (all under `penumbra.`)
| Key | Scope | Was |
|---|---|---|
| `lightConfig.compact` | client | new |
| `softShadows.enabled` | world, master, reloads | new |
| `softShadows.thisClient` | client (Shift+Alt+S) | `penumbra-soft-shadows.enabled` |
| `softShadows.defaultOn` / `lightSize` / `shadowStrength` | world | same names in `penumbra-soft-shadows` |
| `softShadows.debug` | client | `penumbra-soft-shadows.debug` |
| `spot.enabled` | world, master, reloads | new |
| `spot.visualize` (hidden) / `spot.debug` | client | `penumbra-spot.*` |
| `sun.enabled` | world, master, reloads | new |
| `sun.updateStep` / `updateInterval` / `debug` | client | `penumbra-sun.*` |
| `sun.shadowShape` | world | `penumbra-sun.shadowShape` |
| `migration` (hidden) | world | new: migration version done |

A feature whose master toggle is off installs nothing: no patches, hooks, keys, controls, API, or sheet section. The scene-level "Sun enabled for this scene" (in the Sun dialog) is separate and unchanged.

Keybindings: `penumbra.softShadowsToggle`, `penumbra.spotRaise`, `penumbra.spotLower` (users who rebound the old ones need to rebind).

The core settings window gets one collapsible heading per feature (Penumbra / Soft Shadows / Spotlights / Sun). A settings window with a tab per feature (decided earlier) is still to do; the headings are the cheap version.

## Flags
| Where | Now | Was (still read as a fallback) |
|---|---|---|
| Scene | `flags.penumbra.sun` | `flags["penumbra-sun"].sun`, `.config` |
| Ambient Light, Token, prototype token | `flags.penumbra.shadows` | `flags["penumbra-soft-shadows"].shadows` |
| Ambient Light | `flags.penumbra.spot` | `flags["penumbra-spot"].spot` |

Reads go through the raw `doc.flags` object (`readFlag` in shared.js): `getFlag` throws for a scope whose module isn't active. `flags.penumbra.spot = null` means "not a spotlight" and wins over the old flag (how "Make ordinary light" clears it).

## Migration (`migration.js`)
On `ready`, the active GM copies old flags (scenes, their lights and tokens, actors' prototype tokens) and the four world settings; every client copies its own client settings once (marker in localStorage). Copies only, nothing deleted; a value already under the new key is never overwritten. The world setting `migration` = "1" marks it done (not set if anything failed, so it retries next load). `api.migrate()` forces a re-run. The GM gets one notification with counts, and a permanent warning if any standalone module is still active (both patch the same classes).

Not migrated: compendium content; Sun's legacy `.config` removal on save (no longer needed).

## API
`game.modules.get("penumbra").api` → `{ softShadows, spot, sun, migrate }`, each feature's object as before (only present when the feature is on). Spot gains `makeSpotlight(light)` and `makeOrdinary(light)`; `setTarget` now writes the whole spot object so a light still on old flags keeps its role.

## Fixes that came with the merge
- **Spotlights were being softened.** Soft Shadows skipped "Penumbra's own" sources by `sourceId` prefix `penumbra-`, but a spotlight's sourceId is its Ambient Light's, so Soft Shadows patched spotlights too (mask shaders under the spot shaders, and its circle shape wrapped around the pool clip). Now `SunLightSource` and `SpotLightSource` carry `static penumbraOwn = true` and `isPenumbraSource` checks it. Matches what the README always said ("skipped for now").
- One libWrapper package id (`penumbra`) for all wrappers.

## Ambient Light panel (`light-config.js`) — new
Modelled on Slow Doors' `wall-config.js`, done to the rendered DOM (after every render hook, before paint) so core's fields, saving and preview stay core's and other modules' injected sections survive.
- **Compact layout** (client setting, on by default): core's tabs become stacked collapsible sections, each headed by the tab's own label and icon; the tab nav is hidden. Advanced starts collapsed. Fieldset legends and h2–h4 headers collapse too; hints become (?) tooltips; window refits on every open/close. Collapsed state per client in localStorage (`penumbra.lightConfig.collapsed`).
- **Penumbra sections** (GM only) right after Basic: **Soft Shadows** (mode, bulb size, darkness; size/darkness dim when off; whole section dims with a note for emission cones or lights walls don't block, following the form live) and **Spotlight** (beam settings on a source; a note on a target; **Make spotlight** / **Make ordinary light** buttons that create/delete the target at once).
- Spot sources hide the Soft Shadows section and dim the core fields a spotlight ignores (dim/bright radius, emission angle, attenuation, rotation) with a tooltip note; targets dim all their `config.*` fields. Window title and submit button say Spotlight / Spotlight target, restored when it's ordinary again.
- Re-renders: headers are re-found and re-placed (Foundry may replace a tab part's element), sections are kept (unsaved input survives) unless the spot role changed.
- Compact off: core's tabbed sheet, Penumbra's sections at the end of the Basic tab.
- Token sheet: the Soft Shadows section in the Light tab, same builder and style (the rest of the token sheet untouched).
- Fields are named after the flags (`flags.penumbra.shadows.*`, `flags.penumbra.spot.*`); the spot section also carries hidden `role` and `targetId` so a save never leaves a partial spot object.

Assumptions about v14's AmbientLightConfig markup (generic enough to tolerate differences, but unverified): tab links are `[data-tab]` inside a `nav` (`.tabs`, `.sheet-tabs` or `[data-group]`), tab parts are `.tab[data-tab]` (data-group matching), rows are `.form-group` with a `label`, emission angle is `config.angle`, walls is a `walls` checkbox, the Basic tab is `data-tab="basic"`.

## Tests (`test/`, run `sh test/run-all.sh` from the module folder)
Needs Node 22; browser tests need Playwright (`PLAYWRIGHT_PATH`), and `npm install` here for pixi.js@7, clipper-lib@6.4.2, earcut.
- `entry.test.mjs [off]`: settings keys and order, master toggles gate patches/keys/tools/API, one light-sheet hook, standalone-module warning, migration runs.
- `migration.test.mjs`: planners and migrateWorld/migrateClient on a mock world (copies, no overwrite, null stays ordinary, JSON-parsed settings, once only, players don't write).
- `soft-geometry`, `soft-shader`, `soft-pixi` (now also: Penumbra's own sources left alone, legacy flags read, new flag paths, sheet dims size/darkness when off), `spot-geometry`, `spot-shader`, `spot-mock [configure|layers|none]` (now also: make/unmake spotlight, legacy flags, setTarget keeps role).
- `light-config.test.mjs [shot.png]`: the panel on a v14-style sheet with the real CSS: order, tabs shown/collapsed, tooltips, collapse memory, part re-render, form data, soft relevance, spotlight conversion both ways, dimmed fields, target, compact off, players, settings headings.

## Test checklist (0.1.0, in Foundry)
Disable the three standalone modules, install the `penumbra` folder, return to Setup, enable Penumbra, launch the world. Test with slow-doors, heightmap-elevation, Wall Height and GALC active.
1. As GM: one notification with counts (if the world used the standalone modules), no "still active" warning. Settings: Penumbra rows grouped under four headings; values match what you had.
2. Existing soft-shadow lights, spotlights and the scene's sun look as before.
3. Open an Ambient Light sheet: one column (Basic, Soft Shadows, Spotlight, Light Animation, Advanced collapsed). Every heading collapses and the window refits; state is remembered on reopen. If tabs are still tabs or a section is missing, send a screenshot and the sheet's HTML (right-click → Inspect, copy the form element).
4. Soft Shadows edits preview live; Save keeps them; close without saving reverts. Set Emission Angle 90: section dims with the note.
5. Make spotlight: a target appears two squares east, the light rises, the sheet becomes "Spotlight" with beam settings and the radius/angle/rotation rows dimmed. Beam edits preview live (open question from Spot: does the sheet preview pick up flag fields?). Make ordinary light: target gone, sheet back to normal. (The buttons re-render the sheet themselves after the write.)
6. Token sheet, Light tab: Soft Shadows section at the end.
7. Turn Spotlights off (world setting, reloads): no Add spotlight / Visualize tools, no Spotlight section, spotlights render as ordinary lights.
8. `game.modules.get("penumbra").api` has softShadows, spot, sun, migrate.

## Open questions
- Settings window with a tab per feature (earlier decision) vs. the headings now in place.
- Retire the standalone folders once the merged module is confirmed in Foundry.
