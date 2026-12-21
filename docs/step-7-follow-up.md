# Step 7 follow-up

Written 2026-12-21, after step 7 landed on main. Each item gives what stands, what is open, and my recommendation. `docs/architecture.md` stays the plan; delete this file once the items are settled.

## Rulings needed

1. **The share of the bulb that counts as shadow for the rules.** A token in a short wall's shadow is unlit when its point sees under 2% of the bulb (`SHADOW_SHARE` in `effects/soft-shadows/detection.js`). The two tests this replaced cast one ray from the bulb's centre, which is a 50% rule: a token in the outer half of a wide penumbra was hidden and now counts as lit. I chose 2% because the detection shape beside it already counts any sight of the bulb as lit, so the two rules now agree. Recommendation: keep 2%. If Mark or Jar wants the old feel, set it to 0.5; it is one constant.
2. **Bounce's threshold.** A cell bounces a softened lamp's light when it sees half the bulb or more (`LIT_SHARE` in `bounce.js`). The old lit cells came from the hard shape, which is the centre-ray rule, so 0.5 keeps the bounce's reach where it was and adds the door panels. Recommendation: keep.
3. **Shadow Tint.** Bounce's Shadow Tint still takes a lamp's lit ground from the hard shape, so a tint ignores a moving door's panel and a short wall's shadow. Moving it onto `lampLitCells` is three lines and changes the tint's look behind panels. Recommendation: move it in step 10, when `bounce.js` splits, and look at it in the Bounce check scene.
4. **Vision and detection on the mask.** The plan lists the four pieces of work under "Services between effects". Piece 1 changes what the rules count as lit. Recommendation: decide after step 12; nothing in steps 8 to 12 depends on it.
5. **The floor lamp's stepped edge.** The cause is the mask's fixed density (2 scene px a texel below Quality 5), written up in Progress. A lamp's mask could follow the zoom as a directional light's does, capped by `softMask`. That redraws every lamp in view on a zoom change. Recommendation: try it for lamps whose bulb is small beside their range, measured in the hall of 40 lamps, as its own piece of work after step 8 gives the masks one scheduler.

## Wall Murals

6. **The seam is unread.** `provideShade` and `shadesOf` exist in `light/mask-service.js` with tests. Penumbra's API does not expose `provideShade`, and no effect calls `shadesOf`. When Jar publishes Wall Murals, three things need his answer: the texel layout its mask uses today (`NOTES.md` records `penumbra-mural-v1` from the 0.37.0 overlay), the hook or call that says a mural's mask was redrawn, and whether Murals keeps patching the light shader itself or hands that to Penumbra.

## Left as found

7. **Six files beyond the plan's seven.** `state.js`, `config.js`, `spec.js`, `walls.js`, `service.js` and `sheet.js`. The plan's list had no place for the settings and preview code (430 lines) or the wall caches. Part 3 now lists all thirteen.
8. **Exposure still starts inside Soft Shadows' `init`.** `effects/soft-shadows/index.js` is the one file that imports `exposure.js`, and the dependency test records it as a breach. Step 12's feature list gives Exposure its own start.
9. **Soft Shadows' record on a source.** `source[KEY]` keeps its thirty-odd fields; `mask.js`, `detection.js` and `vision.js` write it. Step 7 moved code line for line, so the record kept its shape. Recommendation: split it by writer (mask, shapes, vision) when detection moves onto the mask, since that removes a third of the fields.
10. **`mask.js` calls `overlays.js` and `vision.js` after a draw.** An event from the mask (`onMaskDrawn`, already named in the plan) turns those calls round. Step 8.
11. **The characterisation scene.** `test/unit/light-readers-cases.js` now has one door panel in one test and still no wall in the shared scene. Adding one changes every snapshot in the file. Recommendation: add it at the start of step 10, with the snapshot diff reviewed as its own commit.
12. **`NOTES.md` names `soft-shadows.js` on 26 lines.** Each is a dated entry that records where the code was. I left them. `HANDOFF.md`'s current-state line now names `effects/soft-shadows/`.

## Checks not made

13. **A pf2e scene with rules-based vision.** Exposure and Bounce should leave the global light out. The test world runs Simple Worldbuilding, so this needs the `pf2e-test` world.
14. **A look by eye.** I checked the directional light's mist, the hall of 40 lamps and the floor lamp's shadow edge from screenshots of a headless Foundry on Metal, driven by the foundry-test harness. Nobody has looked at them in a live browser. The step 6 check scene now carries a check for the directional mist: `npx foundry-test guide test/scenes/step-6-check-macro.js`.
15. **The measurement spec is not in the repository.** It built the step 6 check scene, gave the 40 hall lamps mist, and timed 300 frames drawn and read back, at rest and while panning, on the current code and on `f70b9fb`. Recommendation: if frame cost is to be tracked from step to step, add it as `test/e2e/frame-cost.spec.js` behind an environment variable, since it takes a minute and its numbers depend on the machine.

## The test Foundry

16. **The abandoned Foundry is stopped, and foundry-test now tears its Foundry down.** A Foundry from another session held this checkout's test data path on port 30007 from 2026-12-20 17:31, so `npx playwright test` could not start its own. Mark had it stopped on 2026-12-21. foundry-test 0.6.0 (`af373ca` in `../../foundry-test`, committed and not pushed) adds `npx foundry-test status` and `stop`, refuses a second boot on a held data path with the first one's pid and port, and quits a Foundry nobody has been in for 30 minutes. Penumbra gets it with `npm update foundry-test` once that commit is pushed. A Foundry for Slow Doors still runs on port 30011 from another session; I left it.
