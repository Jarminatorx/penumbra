# Step 10 follow-up

Open questions from restructuring steps 9 and 10, for Mark. `docs/architecture.md` holds what was done, under Progress.

## Ruling needed: five differences in structure

Each is two pieces of code doing one job. None changes what shows on the canvas today. My recommendation follows each.

1. **Two lists of the lights on the canvas.** Bounce and Shadow Tint each walk the canvas's lights and let a light's dragged or previewed copy stand in for it. Shadow Tint's list was copied from Bounce's in 0.52.0 (`5d59fbf`) and the two loops are identical. Recommendation: one function both call.
2. **Two readers of a light's colour.** Bounce reads the colour number itself; Volumetrics uses Foundry's colour parser and also looks at an open sheet. Both then pass it through `airColor`, which lives in `volumes.js`, so Bounce imports Volumetrics for it (the one new entry on the breach list). Recommendation: move `airColor` to `core/` now, which clears the breach, and leave the two readers until the live-preview work (item 9), since the difference between them is the open sheet.
3. **Two readers of a light's Brightness.** `host/brightness.js` has `luminosityOf`; Bounce's `brightnessGain` reads the same fields itself. Recommendation: `brightnessGain` calls `luminosityOf`.
4. **Volumetrics learns a directional light's angle three ways.** It asks the descriptor, then Directional's public API, then the light's own rotation; for a spotlight's target it asks the descriptor, then the light's flag. Bounce asks the descriptor alone and leaves the light out when it has no answer. The API route dates from 0.4.0 (`f2b5648`), before the descriptor existed. Recommendation: Volumetrics asks the descriptor alone, after a test shows what the two fallbacks catch today.
5. **A dead switch in Bounce's mesh.** Each triangle carries a "players see this" value that has been 1 for every triangle since 0.51.10, when Dim light became a rules-only setting. Recommendation: remove it with step 11's shader work, since the shader reads it.

## Blocking

6. **Panel kit 1.11.0 is unpushed.** The kit's commit `33a3567` and tag `1.11.0` are in the local `panel-kit` checkout, with one later README commit on `main`. A fresh `npm install` in Penumbra fails until they are pushed. May I push the kit?

## Checks owed by eye in a live browser

None is done. Each needs your leave to open the browser.

7. Penumbra – Bounce, stepped through with you after the split. Penumbra – Volumetrics and Penumbra – Judgment Calls (now four scenes, nine checks) have had no one step through them either; I looked at the three Judgment Calls scenes step 10 built or changed in headless Foundry.
8. From step 8: zooming over the forty lamps, dragging a shadow slider on a light's sheet, dragging a spotlight, a moving gobo, the performance panel. From step 9: the Token sheet's Soft Shadows section, the Scene config rows, both Add tools, the Gobo preview card and window, and a light flagged as a spotlight in a world with Spot off.

## Decisions carried from step 9

Step 10 acted on none of these.

9. **Live preview.** Three routes run on the Ambient Light sheet for the same fields. Recommendation: one piece of work that moves Soft Shadows and Volumetrics onto the sheet's live session, keeps Soft Shadows' overlay for the Token sheet alone, and removes the per-frame poll after a browser check. When should it run: before step 11, or after step 12?
10. **Bounce's hidden `override` field** (now in `effects/bounce/config.js`). It clears a state lights saved before 0.24.0 may hold. Has every world been saved since? If so the field and its reader can go.
11. **The flagged kind in presets and "apply to selected lights".** Both read `lightKind`. Say so if a preset captured from a flagged spotlight in a world with Spot off should be a point light's.
12. **`volumes.js` exports twelve look helpers for its tab.** Recommendation: when `volumes.js` is split, a `look.js` owns reading, defaulting and saving a look.
13. **`effectiveKind`** in `ui/light-config.js`. Should a target keep its target sheet with Spotlights off? Then the function goes.

## Behaviour notes

14. Notes 3, 9, 10 and 11 have scenes in Penumbra – Judgment Calls. Note 3 still owes a door module's shut door, which needs Slow Doors in the test world. Notes 4 to 8 owe scenes; step 10 touched none of them.
15. **Found while building note 10's scene, left alone.** With Soft Shadows on and a wide bulb (size 2), a token directly behind a one-square pillar counts as lit, though the floor there draws as shadow. Soft Shadows counts a point as lit when any part of the bulb reaches it. Is that the rule you want for a shadow that looks solid?

## Measurement

16. **Frame cost on a quiet machine.** Both of step 10's measures ran with other sessions loading the machine. Rest and zoom are level with the start; pan reads 0.2 ms higher, inside the spread between runs.

## Proposals

17. **Three navigators (Mark's idea, 2026-12-21).** A feature test bed, a design navigator and a test scenes navigator. Left as a proposal.
