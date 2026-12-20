# Changelog

## Unreleased
- **Wall Profile and libWrapper are required.** `module.json` moves both from `recommends` to `requires`, with Wall Profile 0.8.0 as the minimum. Wall Profile conflicts with the Wall Height module, so a world that runs Wall Height can no longer run Penumbra. A wall with no height set, and every wall in a scene with Advanced Vision off, stays full height.
- **Edge heights come from Wall Profile.** A light-only edge with its own heights (a moving door's panel, the wall over an open doorway) is one Wall Profile gives the role `light` (`edgeRole`), with the bounds it holds for it (`edgeBounds`). Penumbra no longer reads `edge.heightBounds`. Slow Doors releases that still write the marker keep working: Wall Profile 0.8 reads it.
- `scripts/host/heights.js` holds every height Penumbra reads (`wallBounds`, `edgeBounds`, `lightEdgeBounds`, `lightHeights`, `tokenHeight`, `floorOf`, `floorElevation`) and is the one file that names Wall Profile: it calls Wall Profile's API directly, asked for at each call. `scripts/compat/` is gone, with its copy of the level-base rule.
- **Wall heights with Soft Shadows off.** Volumetrics and Bounce read every edge's heights from `host/heights.js` themselves; before, they got them from Soft Shadows while it ran. With Soft Shadows off, a beam's air now stops at a moving door's panel and the wall over an open doorway by their own heights, and Bounce counts a wall's bottom and top where it counted every wall as full height. Nothing changes with Soft Shadows on.
- `scripts/host/edge-clock.js` holds the one record of wall changes: `wallEpoch`, `isDynamicEdge`, `edgesMovedAt` and `onWallsChanged`. Soft Shadows and Bounce read it, Bounce now plans again when Default Wall Height changes, and it holds the module's one listener for `slowDoors.edgesChanged`. The `softHooks` slots `wallBounds` and `edgesMovedAt` are gone.
- Restructuring part 3e, with no change in behaviour: the vendored `scripts/compat/wall-profile-adapter.js` and its comparison test are gone. Dependency rule 7 is now: Wall Profile's id appears only in `host/heights.js`. `test/unit/dependency-breaches.json` records one breach, the version `ui/check-panel.js` reads for its report.
- A level's floor is Wall Profile's `floorAt` alone. A level whose `elevation` is a bare number, which the copied rule accepted, now has its floor at 0.
- An error inside Wall Profile's API reaches the console from Soft Shadows and Directional as it is thrown. Bounce and Volumetrics log it once and treat that wall as full height.
- **`api.status()` lists what failed while running.** Its `failures` holds the first failure of each kind this session (`key`, `message`, `error` with its stack, `at`), so a report needs no open console.
- **Penumbra Check Scenes compendium.** The module carries a Scene compendium with the Bounce check scene. Import it and view it; its checks panel opens. `npm run build` compiles the compendium from `packs/_source/`.
- **`npm run dev`** opens a dev server on port 30001 in front of Foundry on 30000 and reloads the page when a file in `scripts/`, `styles/` or `lang/` is saved.
- **Checks panel.** A scene that carries checks (`flags.penumbra.checks`) opens a panel for the GM. Each check's button sets the scene up for it (view, doors, lights, settings, the viewing token) and says what to expect; pass and fail buttons, notes and Copy report record the result. `test/scenes/bounce-check-macro.js` builds the first such scene, for Bounce.
- Restructuring step 1, with no change in behaviour: `scripts/core/` holds the seven pure files, and `shared.js` is split into `scripts/core/` and `scripts/host/` modules that it re-exports.

## 0.55.0
- **Bounce has one method.** The Light field and Rooms methods are gone, and what was the Simple method is Bounce. A world set to Light field (the old default) or Rooms now shows Simple's bounce, so its bounce looks different. The tag `bounce-light-field-and-rooms` marks the last commit that holds both.
- Gone with them: the Bounce Method setting, the nine Light Field tuning settings, Outdoor bounce, and Bounce lift and Bounce colour (world defaults, the scene's rows and a light's Lift and Colour rows). Values saved for them stay in the world and are ignored.
- Every light's Bounce section shows Dim light, Strength and Spread.
- Bounce counts for token visibility only. Rooms also fed stealth and light-level automation; nothing does now.
- Open ground needs no setting: it is one area, so a directional light lifts the shade of a free-standing wall from the lit ground round it.
- `api.bounce.diagnose()` returns `updateMs` and `simple`. Its `method`, `field`, `lights`, `areas`, `sources`, `regions`, `floor` and `shaderFailures` are gone.
- Restructuring step 0, with no change in play. A unit test (`test/unit/dependency-rules.test.js`) checks every file in `scripts/` against the eight dependency rules of `docs/architecture.md` and fails when a breach appears that `test/unit/dependency-breaches.json` does not record. `docs/code-health-baseline.md` records the CodeScene Code Health of every file. The Layout, Settings, Flags, API and Tests sections of `NOTES.md` and the code map in `HANDOFF.md` point to `docs/architecture.md`. Run `npm ci` after pulling: the test adds `acorn` and `eslint-scope` as dev dependencies.
- Jar's 0.53.2 to 0.53.7 are merged. Bounce Strength and Spread run 0 to 1 on a curve with 0.5 as the default, Simple bounce is never brighter than its light, and the Bounce sliders apply at once. Lamps and spotlights leave their short-wall shadows out of what counts as lit. A rebuilt light keeps its old shadow mask until its own is drawn. Light Radius resets to Dim 50, Bright 20. A darkness source that is switched off leaves no circle of darkness.
- Jar's 0.53.8 (Default wall height redraws the shadows) needed no code here: Wall Profile's setting already redraws them since 0.54.0.
- The unit tests are vitest tests: each check of the old Node scripts is a test or an expect, so a failure names the check and shows its diff, and one test can run alone. `npm test` runs 900 unit tests in about 13 s.
- The render tests are vitest tests as well; the legacy runner (`test/legacy.js`) is gone. They write their pictures only when `PENUMBRA_SHOTS` names a folder. `npm test` runs 1341 tests in about 2 minutes.
- e2e runs on foundry-test 0.2.1, which can log in to Foundry 14, against the shared world `foundry-test` (`npx foundry-test create-world`).
- A world with no `penumbra-presets` folder yet no longer reports that your presets can't be read. Penumbra checks for the folder before browsing it.
- The release zip no longer carries `test/`, `package.json` or `package-lock.json`. `node tools/release.mjs` builds it from an allowlist and fails if any of those, or any `node_modules` entry but `panel-kit`, gets in.
- Tests sit in `test/unit`, `test/render` and `test/e2e`. `npm test` runs unit and render under vitest; `npm run test:e2e` runs a smoke test against a real Foundry through `foundry-test`. `package-lock.json` is committed; run `npm ci` after pulling.
- The panel kit is the `panel-kit` npm package, loaded from `node_modules/panel-kit/`; the `kit/` folder is gone. Run `npm ci` after pulling. The release zip carries `node_modules/panel-kit/`.

## 0.54.0
- Default Wall Height moved to Wall Profile; set it again there.
- A wall with no top and no bottom now counts Default Wall Height from its level's floor. Before, it counted from the light's floor (a token light's elevation).
- Volumetrics reads a token's height as Follow and Soft Shadows do: Wall Profile's height, else the larger of its width and height × the grid distance. A 2×1 token is now 10 ft tall against a spotlight's beam (was 5).
- A failure is reported in the console once, with what Penumbra does instead, whether or not Debug is on. Before, most were dropped, and some showed only with Debug on.
- Players without the File Browser permission see the world's own presets. Before, the folder check failed for them and the list came up empty.
- A gobo image from another site without CORS is reported once; it shows as it is, as before.
