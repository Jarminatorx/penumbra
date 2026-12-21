# Step 8 follow-up

Written 2026-12-21, after step 8 landed on main. `docs/architecture.md` stays the plan; delete this file once the items are settled.

## Differences between the listeners, for Mark's ruling

None is unified. Each ruled as drift gets its own commit with the test change that shows it. My recommendation follows each.

### Light updates

1. **A removed flag.** Ruled drift and unified on 2026-12-21: `flagChanged` has no `removal` option, and Volumetrics uses it. The finding was: Spot, Directional and the gobo react when their flag is removed (`flags.penumbra.-=spot`). Soft Shadows and Bounce pass `{ removal: false }` and ignore a removed shadows or Bounce flag, so a light whose shadow settings are cleared keeps its old shadows until something else rebuilds it. Volumetrics tests `readFlag !== undefined` and its legacy module id by hand. Recommendation: drift. Every feature reacts to a removal, through `flagChanged` alone.
2. **The rebuild after a flag-only update.** Foundry does not rebuild a light when only a flag changed, so each feature does its own: Spot and Directional call `initializeLightSource` and a perception update, Soft Shadows calls `refreshLights` for every light, the gobo writes uniforms, Motion waits a 0 ms timer. A light with two changed flags is rebuilt twice. Recommendation: drift, with a limit. `host/light-events.js` classifies the change (the flag keys in it; look-only or geometry) and hands the classification to subscribers. A geometry change rebuilds the light once, where two changed flags rebuild it twice today. A look-only change keeps its cheap path: the gobo writes uniforms and nothing calls `initializeLightSource` or a perception update for it. Foundry's rebuild is the slow path Penumbra exists to avoid, so the unification may remove rebuilds and never add one. `frame-cost.spec.js` gains a phase that changes flags on the hall lamps, measured before and after.
3. **Flattening the change.** Bounce, `light-config.js` and `live.js` each flatten `changes` their own way (`foundry.utils.flattenObject?.()` with a fallback, the same without the optional call, a local `flat`). Recommendation: drift. One flattened change from the classifier in item 2.
4. **The viewed scene.** Ruled drift by Mark on 2026-12-21 and unified: a subscriber that keeps documents right passes `everyScene` (seven do; `everySceneSubscribers()` lists them) and every other subscriber hears the viewed scene alone. The finding was: no listener checks that the light's scene is the one on the canvas. An update to a light in another scene runs every subscriber; most find no placeable and return, and Bounce plans again for nothing. Recommendation: drift. `light-events` drops an event for a document outside the viewed scene, with `live.js` excepted, since it keys its state by scene id.
5. **The `penumbraSheet` option.** Motion, `light-config.js` and Follow read it to tell a sheet's own preview update from a saved one. The others treat both alike. Recommendation: leave. The three that read it have a reason each.
6. **Spot's two update listeners and two delete listeners.** `spot.changed` and `spot.sweeps`, `spot.target` and `spot.sweeps`. Recommendation: drift of a harmless kind. Merge each pair in step 10's split of `spot.js`.
7. **Motion's 0 ms timer.** Moved on 2026-12-21: the three listeners ask for one `motion.recount` in the next frame, and a burst of updates asks once where it started a timer each. The finding was: create, update and delete each start or stop the motion rebuilds after `setTimeout(…, 0)`. No comment says why. Recommendation: move it to `nextFrame` and watch the motion traces. I left it since the plan named three timers and this was none of them.

### Tokens

8. **`refreshToken`.** Soft Shadows reacts to position, elevation and size; Bounce to position, elevation and state, or to any refresh when token lights bounce; Follow to every refresh. Recommendation: leave. Each reads what it needs.

### Teardown

9. **Resets repeated at `canvasReady`.** Spot clears `livePos`, Directional clears the orbit's last rotations, Exposure drops its pass and Volumetrics calls `tearDown()` again when the canvas is drawn. Foundry fires `canvasTearDown` only for a canvas that was ready, so a failed draw skips it; the repeats cover that case. Recommendation: leave, with a comment at each naming the failed draw.
10. **State that no teardown clears.** Motion's breathed values and storm watches, Follow's timers and pending sets, Soft Shadows' detection throttle timer, the interaction timer, `light-config.js`'s sessions and Bounce's `dirLitCache`. Each is keyed by a light id or source that the next scene does not have, so the entries are dead weight, and the timers fire once into nothing. Recommendation: drift. Each registers a disposer.
11. **Exposure's frame work runs through teardown.** Ruled drift and unified on 2026-12-21: the disposer stops it. The finding was: its `place()` stays on the draw slot between scenes and returns early with no canvas. Soft Shadows and Bounce stop theirs. Recommendation: drift. Stop it in the disposer.
12. **Two disposers each for Soft Shadows and Spot.** Recommendation: leave until steps 10 and 12 split those files.

### Tickers

13. **The gobo animation and the drag-copy guard run on PIXI's shared ticker.** Ruled drift and unified on 2026-12-21: `gobo.animate` is in the `update` slot, `lightIcons.dragCopies` in the `draw` slot, and the shared slots are deleted. Nobody has dragged a spotlight by eye since; the first-frame radius circle the guard hides is the thing to watch. The finding was: Foundry's canvas has its own ticker (`new PIXI.Application` with no `sharedTicker`), so their priorities (HIGH, LOW + 1) order nothing against Foundry's frame: the gobo comment says "before the canvas renders", and nothing guarantees it. Recommendation: drift. Move `gobo.animate` to the `update` slot and `lightIcons.dragCopies` to the `draw` slot, and delete the two shared slots.
14. **A feature's handle is assigned in `init`.** `everyFrame` returns the handle that starts and stops the work, and each feature keeps it in a variable its `init` fills. A call ahead of `init` throws. Step 12's feature list fixes the start order; I recommend leaving it until then.

## Open questions

15. **Texture memory of the masks.** Settled in part on 2026-12-21: density is set on screen, so memory follows what is in view (12 MB at 0.45×, 29 MB at 1×, 64 MB at 2× in the check scene). A budget now caps the lamps' masks (64 MB at Quality 3 and 4). Still open: a clean frame-cost run with the budget, since the machine was loaded when I measured; the static copy some lamps keep, which doubles their cost; a two-channel mask format, which would halve it; whether 32, 64 and 128 MB are the right figures on Jar's machine.
16. **Nobody has looked at the zoom-following mask by eye in a live browser.** The check is a screenshot of the headless Foundry at 2×. The step 6 check scene's "Forty lamps" check is the place to look while zooming.
17. **`later` and a hidden window.** Delayed work waits for a frame, and a hidden tab draws none. A Bounce plan asked for while the tab is hidden runs when it shows. A timer would have run it within a second. I see no case where that matters; say if a GM's hidden tab must keep planning.
18. **The test world has Soft Shadows switched off.** `softShadows.enabled` was false in `foundry-test`'s world before this session; a guided test's step leaves it so. `frame-cost.spec.js` switches every feature on and restores what it found. `smoke.spec.js` and `check-scene.spec.js` run with it off.
19. **Classifying a change in `light-events`.** Part 3's table says the service classifies by flag key and by look-only or geometry. The step moved the listeners unchanged, so the service relays. Items 1 to 3 above are the classifier; ruling on them decides whether it is built now or in step 10.
