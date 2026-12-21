# Step 9 follow-up

Open questions from restructuring step 9, for Mark. `docs/architecture.md` holds what was done, under Progress.

## Blocking

1. **Panel kit 1.11.0 is unpushed.** The kit's commit `33a3567` and tag `1.11.0` are in the local `panel-kit` checkout, with one later README commit on `main`. Penumbra's `package.json` and lockfile name them, so a fresh `npm install` in Penumbra fails until the kit's `main` and tag are pushed. `node_modules/panel-kit` in this checkout was filled by hand from the local kit. May I push the kit?

## Checks owed by eye in a live browser

None is done. Each needs your leave to open the browser.

2. From step 8: zooming over the forty lamps, dragging a shadow slider on a light's sheet, dragging a spotlight (the first-frame radius circle), a moving gobo, the performance panel.
3. From step 9:
   - Done by Mark, 2026-12-21: the Volumetrics tab's sliders look right with their rows coming from the kit.
   - The Token sheet's Soft Shadows section, the Scene config rows, both Add tools, the Gobo preview card and window.
   - A light flagged as a spotlight in a world with Spot off: its gobo on the canvas, and its sheet.

## Measurement owed

4. **Frame cost.** `PENUMBRA_FRAME_COST=1 npx playwright test frame-cost` did not run: a test Foundry from another session held port 30005 and I left it alone. With no sheet open, a frame's code is what it was. With one open, `pollSheets` calls three closures where it read the page directly.

## Decisions

5. **Live preview.** Three routes run on the Ambient Light sheet for the same fields. My recommendation: one piece of work after step 9 that moves Soft Shadows and Volumetrics onto the sheet's live session, keeps Soft Shadows' overlay for the Token sheet alone, and removes the per-frame poll once a browser check shows core's pickers send their events. When should it run: before step 10, or after step 12?
6. **Bounce's hidden `override` field.** It clears a state lights saved before 0.24.0 may hold. With two users, has every world been saved since? If so the field and the code that reads it can go.
7. **The flagged kind in presets and "apply to selected lights".** Both read `lightKind`, since they write flags and convert a light. I left them. Say so if a preset captured from a flagged spotlight in a world with Spot off should be a point light's.
8. **`volumes.js` exports twelve look helpers for its tab** (`rawVolume`, `storedVolume`, `OWN_ONLY`, `lookOnly`, `hasLook`, `usesDefaults`, `defaultLook`, `sceneLookOf`, `volumeOf`, `scheduleSync`, `sheetOpened`, `previewLook`). The C2 audit's one major finding: the tab knows how a look is stored. My recommendation: when `volumes.js` is split, a `look.js` owns reading, defaulting and saving a look, and the tab calls three or four functions.
9. **`effectiveKind`** remains in `ui/light-config.js` as `kindInForce` plus the target rule. Should a target keep its target sheet with Spotlights off, as the effects still treat it as a target? Then the function goes.

## Proposals

12. **A Volumetrics guided test.** `test/scenes/volumetrics-check-macro.js` builds a third test, Penumbra – Volumetrics: a lamp and a spotlight in one scene and a directional light in another, each with rays, motes and mist on, and eight checks. I wrote the checks' wording from the code and one look at the lamp scene; nobody has stepped through them.
13. **Three navigators (Mark's idea, 2026-12-21).** A feature test bed, a design navigator and a test scenes navigator, so there are presets and stable configurations to work from. Today's pieces: the Penumbra Test Scenes compendium with the checks panel, and the light presets. Open: what each navigator lists, where it opens from (the performance panel has Open tests today), and whether the design navigator belongs in the kit.

14. **Behaviour notes for Jeremy.** `docs/behaviour-notes.md` lists the calls about how light behaves that Claude made or recommends, each with a plain account, the reason and the test or comparison that would confirm it. New ones go there as they arise.

## Notes

10. An untracked `img/` folder appeared in the checkout during the step. I did not create it.
11. The C2 audit's local findings are fixed in `86e67bf`. Its remaining findings are items 5, 6 and 8 above and the kit's Open list.
