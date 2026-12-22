# Follow-up

Open questions for Mark, and the figures later work is held against. `docs/architecture.md` holds the design and the plan. Items keep their numbers; the settled ones (5 to 15, 23, 24, 26, 28, 29) are removed and git holds them.

## Checks owed by eye in a live browser

Step 12 changed no look on purpose. Its changes run in headless Chromium in the render tests, the six end-to-end tests and the frame-cost run; no one has looked at them in a live world.

Each check needs your leave to open the browser.

1. From step 12: the Configure Settings window lists Penumbra's settings in the order it did (general, the light sheet's, then each feature's); a world with one feature switched off starts the others and shows no notice; the console's start line reads as before with `exposure` added.
2. From step 11: a scene with a light above Brightness 0.5 while the window is resized (Exposure resizes its sum in place); a door swinging beside softened lamps (the mask's base texture); Volumetrics at Quality 3 with a token in a beam (the small textures and the token cut); the air drawn over tokens after a token is created (the layer's place after the token layer).
3. Penumbra – Bounce is done: you stepped through all 20 checks on 2026-12-21 and every one passed. Penumbra – Lights and shadows, Penumbra – Volumetrics and Penumbra – Judgment Calls have had no one step through them in their token-vision form. Twelve of the 20 rebuilt scenes are unseen in that form.
4. From step 8: zooming over the forty lamps, dragging a shadow slider on a light's sheet, dragging a spotlight, a moving gobo, the performance panel. From step 9: the Token sheet's Soft Shadows section, the Scene config rows, both Add tools, the Gobo preview card and window, and a light flagged as a spotlight in a world with Spot off.

## Behaviour notes

21. Notes 3, 9, 10 and 11 have scenes in Penumbra – Judgment Calls. Note 3 still owes a door module's shut door, which needs Slow Doors in the test world. Notes 4 to 8 owe scenes; step 12 touched none of them.
22. **Found while building note 10's scene, left alone.** With Soft Shadows on and a wide bulb (size 2), a token directly behind a one-square pillar counts as lit, though the floor there draws as shadow. Soft Shadows counts a point as lit when any part of the bulb reaches it. Is that the rule you want for a shadow that looks solid?

## Baselines: the quiet-machine runs of 2026-12-22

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

## Proposals

27. **Three navigators (Mark's idea, 2026-12-21).** A feature test bed, a design navigator and a test scenes navigator. Left as a proposal.

## From the review before the Code Health pass, 2026-12-22

The review's design findings are Part 4 of `docs/architecture.md`. These need your word. Each has my recommendation, and the pass goes on by it unless you say otherwise.

32. **A spotlight's icon ignores its motion.** The icon's turn and grab cone come from the document's position and sweep alone, so they stay still while a pendulum, scan or search moves the beam. Should the icon turn with the beam? Recommendation: yes. This is a behaviour note once ruled.
33. **A directional light's altitude is clamped four ways.** The light uses 45° where none is set; its tooltip shows 0. The clamps are 1 to 89, 1 to 90 and 0 to 90 at different readers. Recommendation: one normaliser, 1 to 89 with 45 as the default, used by every reader.
34. **Shadow Darkness is the constant 1.** `lightConfig().darkness` is always 1 and still travels through five files, two shaders and the mask service. Recommendation: remove it; the shaders' output is the same at 1, and the render tests check that.
37. **Changes to diagnosis you may notice.** `api.softShadows.diagnose(light)` reports the count of walls as `wallCount` and the wall report as `walls`; before, the report overwrote the count. It no longer redraws the light's mask as a side effect. Volumetrics' watch reports a failure once a session where it logged every second.
38. **A render test is gone.** "Near and far images" in `test/render/gobo.test.js` set the far uniforms by hand to drive a shader branch the module never reached since the 0.53.0 bulb blur. It went with the branch.

## Found by the audits of the hotspot pass, 2026-12-22

Each was in the code before the pass and is left as it was. Each changes behaviour, so each wants a spec in Foundry with its fix.

39. **Follow reads the viewed scene alone.** Its handlers for a moved token, a deleted token and a moved light run for every scene, and look lights and tokens up in `canvas.scene`. A token moved in an unviewed scene saves nothing for its lights, and a token deleted there leaves them linked. A linked light the GM moves there stays in `pending`, so it stops following its token until a reload; the same happens when the GM changes scene within 400 ms of dropping a linked light. Recommendation: resolve from the document's own scene, and clear `pending` where the menu finds nothing to ask.
40. **Follow sizes a token by a square grid.** `documentSpot` in `light/animate/follow.js` multiplies the token's width by the viewed scene's grid size, while the live path reads the placeable. On a hex scene the two centres differ by about 8 px at size 100, so a light shifts 150 ms after its token stops. Recommendation: `tokenDoc.getCenterPoint()`.
41. **The icon and its mark stack by history.** `underControls` in `light/marker/control-icon.js` inserts one child too low for an object above the controls and throws when the controls are child 0; Foundry 14 never reaches that branch. `keepMarkOver` does nothing when the mark already sits below the controls, so a fresh spotlight draws its icon over its arc and a converted one the other way. Recommendation: insert at the controls' index, and place the mark against the icon.
42. **A destroyed icon texture would be reused.** `iconTexture` tests `baseTexture?.destroyed`, which is undefined once the texture itself is destroyed. Nothing destroys it today. Recommendation: test `t.destroyed` first.
43. **`light.controlIcon` is null on a Foundry 14 light.** `hideAround(light.field, light.controlIcon)` always hides the whole field, and the loop that keeps the icon never runs. Recommendation: delete the loop and hide the field.
44. **A failed save goes unreported when no menu exists.** `askAfterMove` calls `keepHere` with no catch; the other call reports through `reportError`. `startFollowing` also returns with no report when the token id is absent from the light's scene, so `api.follow.link(light, "bad-id")` resolves as if it worked. Recommendation: report both.
45. **A far light's hull key leaves out its direction.** `hullKey` in `effects/soft-shadows/mask.js` holds x, y, radius and rect. A directional light that turns while those stay equal would keep a stale hull. No test shows it. Recommendation: add the direction, with a spec that turns a directional light in place.
46. **A spotlight's outline ignores the old flag.** `spotOutlines` reads the spot flag with `legacy: false`, while `typeInForce` accepts the standalone module's flag. A lamp carrying only the old flag counts as a spotlight and gets no outline to its target.
47. **Presets and the gobo card, small counts.** Import reports `Imported n` counting presets that share a built-in's name and are then skipped. The card's cache of prepared images holds nine where its limit reads eight.
48. **Tile has two defaults.** A blank Tile field resolves to `false` from the gobo defaults and to `"off"` from the kit's. `sheetGobo` reads the first, the field menu's reset the merged table. Which one is meant?

