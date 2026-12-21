# Step 11 follow-up

Open questions from restructuring steps 9 to 11, for Mark. `docs/architecture.md` holds what was done, under Progress.

## Checks owed by eye in a live browser

Step 11 changed no look on purpose. Its changes run in headless Chromium in the render tests and in the frame-cost run; no one has looked at them in a live world.

Each check needs your leave to open the browser.

1. From step 11: a scene with a light above Brightness 0.5 while the window is resized (Exposure now resizes its sum in place); a door swinging beside softened lamps (the mask's base texture); Volumetrics at Quality 3 with a token in a beam (the small textures and the token cut); the air drawn over tokens after a token is created (the layer's place after the token layer).
2. Penumbra – Bounce is done: you stepped through all 20 checks on 2026-12-21 and every one passed. Penumbra – Lights and shadows, Penumbra – Volumetrics and Penumbra – Judgment Calls have had no one step through them in their token-vision form. Twelve of the 20 rebuilt scenes are unseen in that form.
3. From step 8: zooming over the forty lamps, dragging a shadow slider on a light's sheet, dragging a spotlight, a moving gobo, the performance panel. From step 9: the Token sheet's Soft Shadows section, the Scene config rows, both Add tools, the Gobo preview card and window, and a light flagged as a spotlight in a world with Spot off.

## Decisions from step 11

4. **A home for the placement functions.** `keepFirst`, `keepLast`, `keepBefore` and `keepAfter` sit in `host/gpu.js`, where the plan put "re-attachment after refresh". They move display objects and touch no GPU resource. Recommendation: leave them until step 12, then move them to `host/placement.js` if the feature list gives placement a second user of that file.
5. **Volumetrics binds no target back.** `renderSoft`, `tokenCut` and `renderSight` draw into textures with `renderer.render` from the frame's `update` slot and leave the last texture bound. Foundry's render binds its own target at the start of the frame, and no fault has shown. Recommendation: leave them; wrap them in `restoreTargetAfter` only if a fault appears.
6. **The mask's two vertex shaders.** The wedge and fill shaders in `core/soft-geometry.js` share one line that maps a scene point to a mask texel. They are in one file, in two GLSL versions. Recommendation: leave them.
7. **Rule 10.** The dependency rules gained a tenth: a render texture is made only in `host/gpu.js`. Say so if you would sooner keep the list at nine.

## Decisions carried from step 9

Steps 10 and 11 acted on none of these.

8. **Live preview.** Three routes run on the Ambient Light sheet for the same fields. Recommendation: one piece of work that moves Soft Shadows and Volumetrics onto the sheet's live session, keeps Soft Shadows' overlay for the Token sheet alone, and removes the per-frame poll after a browser check. Step 11 is done, so the remaining choice is before or after step 12.
9. **Bounce's hidden `override` field** (in `effects/bounce/config.js`). It clears a state lights saved before 0.24.0 may hold. Has every world been saved since? If so the field and its reader can go.
10. **The flagged kind in presets and "apply to selected lights".** Both read `lightKind`. Say so if a preset captured from a flagged spotlight in a world with Spot off should be a point light's.
11. **`volumes.js` exports twelve look helpers for its tab.** Recommendation: when `volumes.js` is split, a `look.js` owns reading, defaulting and saving a look.
12. **`effectiveKind`** in `ui/light-config.js`. Should a target keep its target sheet with Spotlights off? Then the function goes.

## Behaviour notes

13. Notes 3, 9, 10 and 11 have scenes in Penumbra – Judgment Calls. Note 3 still owes a door module's shut door, which needs Slow Doors in the test world. Notes 4 to 8 owe scenes; step 11 touched none of them.
14. **Found while building note 10's scene, left alone.** With Soft Shadows on and a wide bulb (size 2), a token directly behind a one-square pillar counts as lit, though the floor there draws as shadow. Soft Shadows counts a point as lit when any part of the bulb reaches it. Is that the rule you want for a shadow that looks solid?

## Measurement

15. **Frame cost on a quiet machine.** Step 11's two sets of runs were taken under different loads and do not compare. Before, at a load average of 6, mean ms: rest 5.33 to 5.41, pan 5.96 to 6.13, zoom 6.98 to 7.02, flags 11.98 to 12.48. After, at a load average of 21 to 30: rest 5.61 to 6.30, pan 6.06 to 6.48, zoom 7.03 to 7.57, flags 13.89 to 14.53. The step adds a few comparisons a frame and no draw, so I expect no difference, and the runs do not show that. On a quiet machine, measure `e843c8d` and the step's last commit in turn with `PENUMBRA_FRAME_COST=1 npx playwright test frame-cost`. Step 10's measure is owed the same way.

## Proposals

16. **Three navigators (Mark's idea, 2026-12-21).** A feature test bed, a design navigator and a test scenes navigator. Left as a proposal.
