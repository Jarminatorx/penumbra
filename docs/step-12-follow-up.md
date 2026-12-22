# Step 12 follow-up

Open questions from restructuring steps 9 to 12, for Mark. `docs/architecture.md` holds what was done, under Progress.

## Checks owed by eye in a live browser

Step 12 changed no look on purpose. Its changes run in headless Chromium in the render tests, the six end-to-end tests and the frame-cost run; no one has looked at them in a live world.

Each check needs your leave to open the browser.

1. From step 12: the Configure Settings window lists Penumbra's settings in the order it did (general, the light sheet's, then each feature's); a world with one feature switched off starts the others and shows no notice; the console's start line reads as before with `exposure` added.
2. From step 11: a scene with a light above Brightness 0.5 while the window is resized (Exposure resizes its sum in place); a door swinging beside softened lamps (the mask's base texture); Volumetrics at Quality 3 with a token in a beam (the small textures and the token cut); the air drawn over tokens after a token is created (the layer's place after the token layer).
3. Penumbra – Bounce is done: you stepped through all 20 checks on 2026-12-21 and every one passed. Penumbra – Lights and shadows, Penumbra – Volumetrics and Penumbra – Judgment Calls have had no one step through them in their token-vision form. Twelve of the 20 rebuilt scenes are unseen in that form.
4. From step 8: zooming over the forty lamps, dragging a shadow slider on a light's sheet, dragging a spotlight, a moving gobo, the performance panel. From step 9: the Token sheet's Soft Shadows section, the Scene config rows, both Add tools, the Gobo preview card and window, and a light flagged as a spotlight in a world with Spot off.

## Decisions from step 12

5. **The contract has an eighth member, `api`.** The plan named seven. `handlesMovingEdges` must be at the top of the API from Foundry's init, before any part's `ready`, and six more names sit at the top beside it (`lightAppears`, `filterLevel`, `debugDrag`, `presets`, `macros`, `migrate`). A part states its names in `api`, and the runner places them at init; the six were set at ready before. Recommendation: keep it. Say so if `presets`, `macros`, `debugDrag` and `migrate` should move under their part's id (`api.lightConfig.presets`); that changes names other code may call.
6. **Every part has a status entry and a failure notice.** `api.status().features` held the five switchable features and now holds all 26 parts. The GM's notice named a failed feature and now names any failed part. Eight small parts each had a line that logged a failure and went on; the rest had none, so a throw in one stopped every part after it. Recommendation: keep it. `test/e2e/smoke.spec.js` is the one reader of the status in this repository, and it passes.
7. **A part's API is absent when the part failed.** `api.motion`, `api.live`, `api.follow` and `api.perf` were set whether or not the part had started. They are now set by the part's `ready`, which runs only for a running part. Say so if a caller of yours relies on the name being there.
8. **Spot, Directional, the kind base and the light sheet import the services.** Their `init` receives the host and their install code still calls the imported `wrapPath`, `onLightEvent` and `registerKind`. Their tests are the large mock suites, which stub Foundry whole and gain nothing from a fake host until the files are split. Recommendation: move each when its file is split.
9. **Eight test files start their parts one by one.** `light-readers-cases.js`, `spot-mock-cases.js`, `directional-mock.test.js`, `bounce-mock.test.js` and the render tests `light-config`, `sheet-markup`, `soft-pixi` and `volume-pixi` call `feature.init(host)` for the parts they need, in the list's order, by hand. A helper that read the order from `penumbra.js` was tried and dropped: these files load some parts through `?expose`, which makes a second copy of a module, and the list's own imports start the first copy. The eighth file, `sheet-markup`, came after the count of seven. Recommendation: leave them; `test/unit/entry-cases.js` holds the real order.
10. **Bounce resets two sliders from `registerSettings`.** It adds a `Hooks.once("ready")` listener there, which runs with Bounce switched off as well. `init` runs only when the part is on, so the listener stays where it is. Recommendation: leave it.
11. **The placement functions stay in `host/gpu.js`.** Step 11's item 4 asked whether the feature list would give `keepFirst`, `keepLast`, `keepBefore` and `keepAfter` a second kind of user. It did not: the list orders wraps, listeners and frame work, and no part places a display object through the host. Decided: they stay. `host/gpu.js` keeps two concerns.
12. **Soft Shadows reaches Exposure through the host.** The list starts Exposure as its own part, so `effects/soft-shadows/index.js` no longer imports it and the dependency rules' `parts` list is empty. Soft Shadows' diagnosis of a light still includes Exposure's, asked through `host.diagnose("exposure")`. That call is the one place a part names another. Say so if you would sooner have the performance panel join the two diagnoses.

## Decisions from step 11

13. **Volumetrics binds no target back.** `renderSoft`, `tokenCut` and `renderSight` draw into textures with `renderer.render` from the frame's `update` slot and leave the last texture bound. Foundry's render binds its own target at the start of the frame, and no fault has shown. Recommendation: leave them; wrap them in `restoreTargetAfter` only if a fault appears.
14. **The mask's two vertex shaders.** The wedge and fill shaders in `core/soft-geometry.js` share one line that maps a scene point to a mask texel. They are in one file, in two GLSL versions. Recommendation: leave them.
15. **Rule 10.** The dependency rules gained a tenth: a render texture is made only in `host/gpu.js`. Say so if you would sooner keep the list at nine.

## Decisions carried from step 9

Steps 10, 11 and 12 acted on none of these.

16. **Live preview.** Three routes run on the Ambient Light sheet for the same fields. Recommendation: one piece of work that moves Soft Shadows and Volumetrics onto the sheet's live session, keeps Soft Shadows' overlay for the Token sheet alone, and removes the per-frame poll after a browser check. Step 12 is done, so this can start.
17. **Bounce's hidden `override` field** (in `effects/bounce/config.js`). It clears a state lights saved before 0.24.0 may hold. Has every world been saved since? If so the field and its reader can go.
18. **The flagged kind in presets and "apply to selected lights".** Both read `lightKind`. Say so if a preset captured from a flagged spotlight in a world with Spot off should be a point light's.
19. **`volumes.js` exports twelve look helpers for its tab.** Recommendation: when `volumes.js` is split, a `look.js` owns reading, defaulting and saving a look.
20. **`effectiveKind`** in `ui/light-config.js`. Should a target keep its target sheet with Spotlights off? Then the function goes.

## Behaviour notes

21. Notes 3, 9, 10 and 11 have scenes in Penumbra – Judgment Calls. Note 3 still owes a door module's shut door, which needs Slow Doors in the test world. Notes 4 to 8 owe scenes; step 12 touched none of them.
22. **Found while building note 10's scene, left alone.** With Soft Shadows on and a wide bulb (size 2), a token directly behind a one-square pillar counts as lit, though the floor there draws as shadow. Soft Shadows counts a point as lit when any part of the bulb reaches it. Is that the rule you want for a shadow that looks solid?

## Measurement

23. **Settled by run A, 2026-12-22: step 12 did not slow the flags phase.** It takes 11.4 to 12.1 ms before and 11.3 to 11.4 after. The higher readings at the step's close came from the load of other sessions.
24. **Step 11 added no frame cost.** `e843c8d`, measured in the same hour as `a3d3a89` at a load of 9 to 16: rest 5.32 to 5.45, pan 6.01 to 6.07, zoom 6.93 to 6.99, flags 11.99 to 12.19. Step 11's item 15 is settled. Run B below shows the same for step 10.
28. **Fixed in Wall Profile, 2026-12-22: selecting a token rebuilt every light twice.** On the stress scene, 12 rebuilds of six lights became none. Jar's 0.53.9 and 0.53.10 fixed the same fault in Wall Height, and selecting a token on Jar's own scene and machine went from 869 ms of work to about 120. Ours went from 65 ms on lights to none, and the longest wait for a frame from 89 ms to 18 to 33 (run E).
29. **Fixed in Wall Profile, 2026-12-22: a token's new elevation was read too early.** Foundry slides a token to its new elevation, and Wall Profile read the eye when the slide started, so doors and the lights that follow the eye kept the old height until the next change. It now reads the eye again when the slide ends.

### Quiet-machine runs, 2026-12-22

An M4 Pro in headless Chromium on its GPU, no other session working, load average 1.5 to 3.0 at each start. The runs went one at a time, each before and after in turn, twice each. Every figure is in ms and shows both runs.

**Runs A to C, frame cost in the hall of 40 lamps** (`PENUMBRA_FRAME_COST=1 npx playwright test frame-cost`), mean of 300 frames:

| Commit | At rest | Panning | Zooming | Flags |
|---|---|---|---|---|
| `a3d3a89`, before step 12 | 5.28, 5.25 | 6.00, 6.05 | 6.95, 6.98 | 12.09, 11.36 |
| `563bb2b`, after step 12 | 5.26, 5.35 | 6.01, 5.97 | 6.94, 6.91 | 11.30, 11.38 |
| `2c63cfa`, Jar's speed work ported | 4.65, 4.58 | 4.49, 4.56 | 5.27, 5.33 | 10.60, 10.61 |
| `b43c50f`, before step 10 | 5.28, 5.17 | 6.06, 5.99 | 7.00, 6.98 | 11.31, 11.21 |
| `e142488`, after step 10 | 5.27, 5.20 | 6.04, 6.03 | 6.88, 7.00 | 11.26, 11.28 |

- **A:** step 12 cost nothing.
- **B:** step 10 cost nothing. The 0.2 ms on panning was load.
- **C:** the port of Jar's 0.53.9 to 0.53.17 takes 13% off a frame at rest, 24% off panning and zooming, and 7% off a light's changes.

**Runs C to F, the stress scene** (`npx playwright test stress`):

| Figure | Before the port, `563bb2b` | After it, `2c63cfa` | Baseline, `3955b0a`, three runs |
|---|---|---|---|
| A frame at rest | 2.4, 2.4 | 2.3, 2.3 | 2.3, 2.2, 2.3 |
| A frame while panning | 2.7, 2.7 | 2.6, 2.6 | 2.5, 2.5, 2.6 |
| A frame with Bounce off | 3.0, 3.1 | 3.2, 3.5 | 3.2, 3.0, 3.1 |
| Directional light rebuilt | 35.3, 34.2 | 31.8, 31.7 | 31.0, 31.2, 31.5 |
| Lamp rebuilt | 13.1, 12.9 | 9.1, 9.0 | 8.8, 8.9, 9.2 |
| Spotlight rebuilt | 12.7, 13.3 | 10.6, 10.5 | 10.4, 10.3, 10.7 |
| All 6 lights rebuilt | 87.4, 85.8 | 70.5, 69.9 | 68.9, 70.0, 70.5 |
| Bounce planned again | 22.0, 21.9 | 20.8, 21.2 | 19.8, 20.7, 20.7 |
| Frames a second in a slide | 42.9, 44.0 | 58.7, 58.4 | 58.5, 58.3, 58.4 |
| Longest wait for a frame in a slide | 39.2, 40.8 | 42.9, 36.6 | 45.0, 58.8, 62.0 |
| Sight worked out, a second | 42.6, 43.7 | 29.5, 29.6 | 29.9, 29.7, 29.2 |
| Each time takes | 7.9, 7.4 | 7.3, 7.1 | 7.1, 7.1, 7.2 |
| Saved, a frame (estimate) | 0.1, 0.1 | 3.7, 3.5 | 3.5, 3.5, 3.6 |
| Selected: lights rebuilt | 0, 0 | 0, 0 | 0, 0, 0 |
| Selected: time on lights | 0, 0 | 0, 0 | 0, 0, 0 |
| Selected: time on its sight | 10.9, 13.7 | 8.6, 11.4 | 12.0, 8.1, 7.3 |
| Selected: longest frame wait | 33.4, 33.3 | 33.5, 33.6 | 33.5, 32.9, 32.9 |
| Raised: lights rebuilt | 0, 0 | 0, 0 | 0, 0, 0 |
| Raised: time on lights | 0, 0 | 0, 0 | 0, 0, 0 |
| Raised: time on its sight | 222.9, 215.5 | 155.0, 150.5 | 147.4, 147.4, 150.4 |
| Raised: longest frame wait | 57.2, 32.6 | 20.9, 33.3 | 29.0, 32.8, 32.8 |

- **C:** the port rebuilds all six lights 19% faster and a lamp 30% faster. All these runs had Wall Profile's fix in place, so selecting shows no change.
- **D:** pacing a sliding token's sight saves about 3.5 ms a frame. The whole port takes a slide from 43 to 58 frames a second.
- **E:** with Wall Profile at `a3866c2`, selecting a token rebuilt 12 lights in 65.1 and 64.8 ms, and the longest wait for a frame was 89.9 and 87.9 ms. At `9f042e2` it rebuilt none, and the longest wait was 18.0 and 33.1 ms.
- **F:** hold later work against the last column. The longest waits move by 15 ms or more between runs, so judge by the others.

The second baseline run is a repeat: its first try could not start Foundry and measured nothing. On the older scripts the stress run printed its figures and then failed, as expected: they have no list of tests.

**Open question:** a frame at rest reads 0.8 to 0.9 ms slower with Bounce off than with it on, in every baseline run. The cause is unknown, so do not read the difference as Bounce's cost.

**The stress scene** (`test/scenes/stress-check-macro.js`) follows Jar's "EWH Stress 3000" macro from a fixed seed, so every copy is the same. Jar's notes mention a directional light and at least three lamps, added by hand, and give no positions; ours has a directional light, three lamps and a spotlight with its target. Our figures compare with one another and only roughly with Jar's.

## Tests

25. **`soft-geometry.test.js`, "bulb next to wall", failed once.** It failed in one full run of the unit tests while the machine was loaded, passed alone in 10.8 s, and passed in every later full run. It may share `spot-mock-none.test.js`'s weakness to load. Watch it.

26. **An end-to-end test passed by timing.** The test of the performance panel's Open tests button read the title of the checks panel left by the test before it, which was still closing. It failed on every run at this step's close and had passed until then. The clean-up now waits for the panel to go. The cause of the change in timing is unknown; it may be the same thing item 23 shows.

## Proposals

27. **Three navigators (Mark's idea, 2026-12-21).** A feature test bed, a design navigator and a test scenes navigator. Left as a proposal.

## From the review before the Code Health pass, 2026-12-22

`docs/architecture.md` holds what the review changed, under Progress, and the design work it leaves, as Part 5. These need your word. Each has my recommendation, and the pass goes on by it unless you say otherwise.

30. **Lights add up and the Brightness curve ride Soft Shadows' shader patch.** `general.lightBlend`, `general.brightnessAt` and Exposure's hook are written into the mask patch, which only Soft Shadows applies. By my reading of the code, both general settings do nothing in a world with Soft Shadows switched off; I have not run it. Recommendation: a patch of their own, so the two settings work whatever Soft Shadows does. It changes shader text, so it needs a render check and a look in Foundry.
31. **The elevation a lit test uses is a module variable.** `testInsideLight` and `revealEyes` set `lightTest.elevation` and nothing resets it, so a later `contains` on a detection shape reads the elevation of whichever test ran last. Recommendation: pass the elevation to the shape's test and drop the variable. It could change what a stale caller sees, so it wants the Judgment Calls scene.
32. **A spotlight's icon ignores its motion.** The icon's turn and grab cone come from the document's position and sweep alone, so they stay still while a pendulum, scan or search moves the beam. Should the icon turn with the beam? Recommendation: yes. This is a behaviour note once ruled.
33. **A directional light's altitude is clamped four ways.** The light uses 45° where none is set; its tooltip shows 0. The clamps are 1 to 89, 1 to 90 and 0 to 90 at different readers. Recommendation: one normaliser, 1 to 89 with 45 as the default, used by every reader.
34. **Shadow Darkness is the constant 1.** `lightConfig().darkness` is always 1 and still travels through five files, two shaders and the mask service. Recommendation: remove it; the shaders' output is the same at 1, and the render tests check that.
35. **`simplePlan` and five helpers serve tests alone.** `planByCells` replaced it in 0.51.9. About 90 lines in `core/bounce-simple.js` and `core/bounce-geometry.js`, with nine tests. Recommendation: delete them with their tests.
36. **Two things with no reader in this repository.** The `spot.visualize` setting (registered, read by nothing; the migration still writes it) and the hook `penumbraInteractionEnd` (called, with no listener here). Does Wall Murals or another of Jar's modules hear the hook? Recommendation: delete both if not.
37. **Changes to diagnosis you may notice.** `api.softShadows.diagnose(light)` reports the count of walls as `wallCount` and the wall report as `walls`; before, the report overwrote the count. It no longer redraws the light's mask as a side effect. Volumetrics' watch reports a failure once a session where it logged every second.
38. **A render test is gone.** "Near and far images" in `test/render/gobo.test.js` set the far uniforms by hand to drive a shader branch the module never reached since the 0.53.0 bulb blur. It went with the branch.
