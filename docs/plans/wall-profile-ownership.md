# Plan: Wall Profile owns Default Wall Height (revised 2026-12-17)

Division: Wall Profile stores wall and token heights and applies them to sight, movement and light sweeps. Penumbra holds light information, reads every height through Wall Profile's api, and compares a light's height range with those heights in one helper.

Run this plan from start to finish without asking. Every decision below is final.

## Starting state
- Penumbra: branch `wall-profile-api`, with `panel-kit` merged (d83800c). Wall Profile (`../wall-profile`): branch `default-wall-height`, cut from `main`.
- Baseline, 2026-12-17: Wall Profile `npm test` passes 18 of 18. Penumbra `npm test` passes 26 of 42; the other 16 need Playwright, which is absent here.
- The 16 Playwright tests: soft-shader, sealed, spot-shader, projection, gobo, gobo-bulb, soft-pixi, light-config, live-colors, volume-render, volume-walls, volume-pixi, bounce-field, bounce-simple-look, exposure, light-blend. They stay unrun.
- "Audit M1, M2, m1–m3" are tags from an earlier review; each step states its whole task.

## Rules
- Wall Profile first (steps 1–2), then Penumbra (steps 3–8). One commit per step, in the repo the step names.
- Run the step's repo suite before each commit. Wall Profile stays at 18 passing plus the new tests; Penumbra's 26 stay passing and only the 16 Playwright tests may fail.
- Never edit `kit/`. Never push, tag or release. Never open a browser.
- Two people use these modules: no migrations, no GM notices, no hidden copies of old settings.
- Follow the comment rule in `~/.claude/CLAUDE.md`: comment only a WHY the code cannot show.
- Where a step cannot work as written, take the choice closest to the Division line, record it under Deviations at the end of this file, and continue.

## 1. Wall Profile: effective wall bounds
- `wallBounds(wall)` in `height-flags.js` stays the stored value. The wall sheet (`height-config.js:73`), the scroll wheel (`wall-scroll.js:114`), the labels (`sight-wrappers.js:245`, `wall-config.js:57`) and the door mesh (`sight-wrappers.js:234`, `239`) keep reading it.
- New world setting `defaultWallHeight` in `settings.js`: Number, default 0, refresh `"all"`. 0 means as tall as the sky. Add its Name and Hint strings in `lang/`.
- New `effectiveWallBounds(wall, context = {})`: the stored bounds, and for a wall with no top and a default above 0, top = bottom + default. A wall with no bottom counts from `floorAt({ wall, ...context })`.
- Give it a home that can import both `height-flags.js` and `floor.js` without a cycle; `floor.js` suits.
- Readers of effective bounds: `testEdgeInclusion` (context `{ poly: this }`), `doorVisible`, and both `wallBounds` calls in `shadow-strips.js` (`101`, `106`). `see-under.js:101` reads only the bottom and stays on stored bounds.
- Every one of those readers already sits behind `heightsOn`, so Advanced Vision off gives full height everywhere.

## 2. Wall Profile: api, hook, docs
- `api.getWallBounds(wall, context)` returns effective bounds. `context` is `{ level }` or `{ poly }`, passed to `floorAt`; without it the viewed level applies.
- New `api.defaultWallHeight()`.
- The setting's `onChange` also calls `Hooks.callAll("wallProfile.defaultWallHeightChanged", value)`.
- README (API section): the two api changes and the hook.
- CHANGELOG, under 0.8.0: Default Wall Height setting; a default above 0 lets a token flying above it see over walls with no top of their own; `getWallBounds` takes a context.
- Tests (new file in `test/`, added to the runner): the default applies in `testEdgeInclusion` and shadow strips; Advanced Vision off overrides it; a bottomless wall counts from the sweep's level floor; the wall sheet, the scroll wheel and `labelsShown` see stored bounds with a default set; the hook fires.

## 3. Penumbra: adapter cleanup (`scripts/compat/wall-profile.js`)
- Delete the "predates the switch" comment.
- `sceneOf` returns `undefined` for a wall with no parent, and `heightsApply` passes its argument on unchanged, so Wall Profile falls back to the viewed scene.
- `getWallBounds(wall, context)` passes `context` through and returns `{ bottom, top, from }`, `from` being `"wall-profile"` or `"full height"`. Delete `wallBoundsProvider`.
- `call` logs once per api name when Wall Profile throws, then returns `undefined` as now.
- New `onDefaultWallHeightChanged(fn)`: registers `fn` on Wall Profile's hook.
- Rename `levelBase` to `baseElevation`.
- Tests: heights off, a parentless wall, a throwing api logging once.

## 4. Penumbra: Default Wall Height leaves Penumbra
- Delete the `softShadows.wallHeight` setting (`soft-shadows.js:121`), its entries at `soft-shadows.js:410` and `438`, its slider (`light-config.js:908`), its text at `light-config.js:991`, and its `PENUMBRA.SoftShadows.DefaultWall.*` strings.
- Delete the default-height branch in `docWallBounds` and fold what remains into `rawWallBounds`.
- `wallBounds(edge, floor, level)` in soft-shadows.js gains a `level` and passes `{ level }` to the adapter. Callers with a light source pass `source.level`: `lightEdges`, `edgesToSegments`, the filter near `soft-shadows.js:2060`, `directional.js` (`411`, `460`), `volumes.js:332`, `bounce.js:689`. A caller without one omits it.
- Soft Shadows runs `reinit` and Bounce calls `markFieldDirty(true)` through `onDefaultWallHeightChanged`. Delete `wallHeightKey` and its two hooks in `bounce.js:1569–1576`.
- Behaviour change: an untopped, bottomless wall's height counts from its level's floor; before, it counted from the light's floor (a token light's elevation).
- Tests: rewrite the default-height cases in `soft-heights.test.mjs` to set the default through a stubbed Wall Profile api; drop the key from `entry.test.mjs:137`. Edit `soft-pixi.test.mjs:247–258` and `light-config.test.mjs:650–672`, `935` to match; they stay unrun.

## 5. Penumbra: one span rule
- New exported helper in soft-shadows.js: `spanCover({ bottom, top }, floor, z)`, tolerance 1e-6.
  - `"none"`: bottom ≥ z, or top ≤ floor.
  - `"full"`: bottom ≤ floor and top ≥ z. `z` of `null` or `Infinity` asks for a top of `Infinity`.
  - `"partial"`: the rest.
- Replace the hand-written comparisons at `lightEdges` (`1809`), `edgesToSegments` (`1884–1886`, which still reads `top` and `bottom` for the geometry), `blocksHeightless`, the filter near `2060`, `reachPolygon` and `lowWallShadows` (`directional.js:412`, `463`), and `bounce.js:1782`.
- `blocksHeightless(own, floor)` becomes `spanCover(own, floor, Infinity) === "full"`, so Slow Doors' `heightBounds` edges work with Wall Profile off.
- Each site keeps its present behaviour; the tolerance is the only intended difference. Where an existing test disagrees with `"none"` for a wall wholly below the floor, keep the site's old behaviour and record it under Deviations.
- Penumbra keeps the shadow geometry (d·h / (H − h)), the bulb and the floor.
- Tests: `spanCover` cases for all three answers at the tolerance edge; a `heightBounds` edge with Wall Profile off.

## 6. Penumbra: one token-height rule
- `follow.tokenHeight` stays the single rule: Wall Profile's eye, else max(width, height) × grid distance.
- `volumes.tokenCut` (`volumes.js:661–662`) calls it; drop the `eyeOf` import there if nothing else uses it.
- `eyeAt` (`soft-shadows.js:733`) keeps `span = max(tall, size × dist)`, which matches the point Foundry tests (elevation + half the token's size). Its return becomes `base + tall`.
- Tests: a 2×1 token is 10 ft in `tokenHeight` and `tokenCut`; a token with a 2 ft Wall Profile height keeps its eye in `eyeAt` at elevation 2.5.

## 7. Penumbra: comments and notes
- Strip version notes ("0.52.3:", "0.52.8:", "0.35–0.44's") from comments in the functions this plan edited.
- NOTES.md: a new section at the top for this work; correct line 15, which says the setting key stays.
- HANDOFF.md: Default Wall Height lives in Wall Profile.

## 8. Penumbra: version and changelog
- Create `CHANGELOG.md` with a 0.54.0 section: "Default Wall Height moved to Wall Profile; set it again there." Add the floor change from step 4 and the 2×1 token change from step 6.
- Set 0.54.0 in `module.json` and `package.json`.

## Finish
- Run both suites once more and report: commits made in each repo, test counts against the baseline, and the Deviations list.
- Left for Mark: a look in Foundry (a default of 10 with a flying token; a directional light over an untopped wall), the push, and the releases.

## Later
- `kit/INSTALL.md` lines 108–109 and 139 still describe the `softShadows.wallHeight` slider. Fix them in `rune-goblin/panel-kit`, tag, then bump and sync here and in Slow Doors.
- Slow Doors' `blocksSpan` stays in its own repo.

## Deviations
- Step 2: Wall Profile's README also lists Default Wall Height under Settings.
- Step 4: `bounce.js:689` (`wallSegments`) has no light source: Bounce draws its field for the viewed level. It omits the level, so Wall Profile uses the viewed level, the one `levelBottom()` already gives.
- Step 4: Soft Shadows' hook handler bumps `wallEpoch` before `reinit`. Each light's static wall key holds no bounds, so without it a light could keep segments built with the old default.
- Step 4: `wallBounds(edge, floor, level)` keeps `floor` as the plan names it; nothing inside reads it now.
- Step 4: `styles/penumbra.css` lost the rule for the slider's row with the slider. `light-config.test.mjs` keeps its "rows made compact by the kit" check on the Bulb Size row (unrun).
- Step 5: `spanCover` lives in `shared.js`, and `soft-shadows.js` re-exports it. Directional and Bounce must not import another feature (`shared.js` softHooks, `bounce.js` header).
- Step 5: Bounce's doorway site (`bounce.js:1782`) asks whether a wall stands on the floor, and `spanCover` answers "partial" for a low wall and a raised one alike. The site drops "none" walls through `spanCover` and keeps its own bottom test, at 1e-6 (was 0.01).
- Step 5: no existing test disagreed with "none" for a wall wholly below the floor; `lightEdges` and `edgesToSegments` now drop such walls.
- Step 6: Volumetrics has no Node test file, and a new one would change `run-all.sh`. The `tokenCut` test runs in `follow.test.mjs` with PIXI stubs.
- Step 8: `module.json`'s download URL and the NOTES.md and HANDOFF.md headers also read 0.54.0.
