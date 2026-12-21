# Step 10 follow-up

Open questions from restructuring steps 9 and 10, for Mark. `docs/architecture.md` holds what was done, under Progress.

## Checks owed by eye in a live browser

Every check now runs through the Player POV token (2026-12-21, after Jeremy's point that Penumbra is made for token vision). I looked at eight of the 20 rebuilt scenes in a live world: mist, sun-mist, door, global, spot and directional of Lights and shadows, the lamp and spotlight of Volumetrics, the short wall of Judgment Calls and the lamps of Bounce. The other twelve are unseen in their new form.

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
