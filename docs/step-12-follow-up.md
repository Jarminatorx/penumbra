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

23. **The flags phase of the frame cost reads higher after step 12.** Mean ms, three runs each. Before (`a3d3a89`, load average 1 to 11): rest 5.29 to 5.33, pan 5.96 to 6.02, zoom 6.96 to 7.00, flags 11.75 to 11.80. After, six runs (load 5 to 14): rest 5.25 to 5.53, pan 5.93 to 6.16, zoom 6.97 to 6.99, flags 12.40 to 13.96. Rest, pan and zoom are level. Flags is 0.6 to 2.2 ms higher, and its runs spread by 1.5 ms where the runs before spread by 0.05. I found no changed code that runs in a frame, and other sessions were loading the machine, so I cannot say whether the step costs anything there. Run A below settles it. If flags still reads higher, the suspects are Exposure's listeners, which now run after Soft Shadows', and the order of the parts' `canvasReady` listeners.
24. **Step 11 added no frame cost.** `e843c8d`, measured in the same hour as `a3d3a89` at a load of 9 to 16: rest 5.32 to 5.45, pan 6.01 to 6.07, zoom 6.93 to 6.99, flags 11.99 to 12.19. Step 11's item 15 is settled. Step 10's measure is run B below.
28. **Fixed in Wall Profile, 2026-12-22: selecting a token rebuilt every light twice.** On the stress scene, 12 rebuilds of six lights became none. Jar's 0.53.9 and 0.53.10 fixed the same fault in Wall Height, and selecting a token on Jar's own scene and machine went from 869 ms of work to about 120. Run E times ours.
29. **Wall Profile reads a token's new elevation too early.** Foundry slides a token to its new elevation, and Wall Profile reads the eye when the slide starts, so doors and the lights that follow the eye keep the old height until the next change. Found while counting rebuilds for item 28: after a token went from 0 to 20 ft, nothing followed. Recommendation: read the eye again when the slide ends. The change belongs in Wall Profile.

### Runs waiting for a quiet machine

Do these in one sitting, with no other session working and the load average under 3. Take each before and after in turn, twice each, so a change in load shows. Runs A to C check out an old `scripts/` folder here for a few minutes, which needs your leave.

| Run | Question | Before | After | How |
|---|---|---|---|---|
| A | Did step 12 slow the flags phase? (item 23) | `a3d3a89` | `563bb2b` | `PENUMBRA_FRAME_COST=1 npx playwright test frame-cost` |
| B | Did step 10 slow panning by 0.2 ms? | `b43c50f` | `e142488` | the same |
| C | What do Jar's 0.53.9 to 0.53.17, as ported, save on a whole frame? | `563bb2b` | `2c63cfa` | the same, then `npx playwright test stress` |
| D | What does pacing a sliding token's sight save at 60 frames a second? | | | `npx playwright test stress`: "Saved, a frame" |
| E | What does Wall Profile's fix save when a token is selected? (item 28) | Wall Profile at `a3866c2` | Wall Profile at `9f042e2` | `npx playwright test stress`: the "Selected" figures |
| F | What are the Stress test's true figures? They become the ones later work is held against. | | HEAD | `npx playwright test stress`, three times; record all 21 figures here |

Every run is ready. For C's before, `checks/` and `test/` stay as they are and only `scripts/` goes back. On those older scripts the stress run prints its figures and then fails: they have no list of tests and no sight pacing. The figures count. The same figures show in Foundry from the performance panel: choose Stress and press Open.

**The stress scene** (`test/scenes/stress-check-macro.js`) follows Jar's "EWH Stress 3000" macro from a fixed seed, so every copy is the same. Jar's notes mention a directional light and at least three lamps, added by hand, and give no positions; ours has a directional light, three lamps and a spotlight with its target. Our figures compare with one another and only roughly with Jar's.

**First figures**, 2026-12-22, on a loaded machine, so only a rough guide: all six lights rebuilt 94 ms; a sliding token's sight 9.5 ms each time, 29 times a second at 58 frames a second, which saves about 4.7 ms a frame; a token selected rebuilt each light twice, 68 ms, before Wall Profile's fix, and none after it. Run F replaces these.

## Tests

25. **`soft-geometry.test.js`, "bulb next to wall", failed once.** It failed in one full run of the unit tests while the machine was loaded, passed alone in 10.8 s, and passed in every later full run. It may share `spot-mock-none.test.js`'s weakness to load. Watch it.

26. **An end-to-end test passed by timing.** The test of the performance panel's Open tests button read the title of the checks panel left by the test before it, which was still closing. It failed on every run at this step's close and had passed until then. The clean-up now waits for the panel to go. The cause of the change in timing is unknown; it may be the same thing item 23 shows.

## Proposals

27. **Three navigators (Mark's idea, 2026-12-21).** A feature test bed, a design navigator and a test scenes navigator. Left as a proposal.
