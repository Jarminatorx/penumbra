# Penumbra's test scenes

Penumbra ships five guided tests as the Penumbra Test Scenes compendium, with a panel that walks a GM through them. A release holds `index.js`, `open-tests.js`, `stress.js`, `panel/` and the compendium; the rest of this folder builds them.

- `scenes/`: the five guided tests in `test/scenes/`, as compendium source. Generated: change the macros instead.
- `panel/`: a copy of the checks panel from foundry-test. Generated too.
- `index.js`: starts the panel. Slow Doors ships the panel too, and the newest copy in the world runs for both. foundry-test's `guided-test` skill has the whole setup, in `references/shipping.md`.
- `stress.js`: the timed runs behind the Stress test's buttons.
- `open-tests.js`: the performance panel's **Tests** list, speed tests first and then every module's test scenes. `index.js` adds it through the `penumbraPerfButtons` hook, so it goes when this folder does.

## Use

1. In a copy of the repo, run `npm install`, then `npm run checks`, with Foundry closed. That compiles `packs/check-scenes`, which git ignores. A release comes with it; `tools/release.mjs` compiles its own.
2. Start Foundry.
3. In Penumbra's settings, press **Open test scenes** and choose a test. The performance panel's **Tests** list opens them too. A test that is not in the world yet is imported, and the checks panel opens with its first scene. To get a newer copy of a test, delete its scene folder first.

## Speed test

**Stress** opens a scene of 3000 walls. Its first check runs every timed test from one button and shows each figure beside the last run's: a frame at rest and panning, each kind of light rebuilt, a token's slide, and a token selected. Above the figures it says what passed and what failed. Close other programs first and leave Foundry's window in front. `npx playwright test stress` runs the same button in a headless Foundry, prints the figures and saves a picture of the panel in `test/e2e-results/`.

## Rebuild

After a change to a macro in `test/scenes/`, or a new foundry-test, run `npm run checks -- --scenes`. It builds the scenes in a test Foundry of its own, so stop the shared one first (`npx foundry-test stop`).

## Remove

1. Delete `checks/`, `packs/check-scenes/` and `test/unit/checks.test.js`, `test/e2e/stress.spec.js` and the compendium and list tests in `test/e2e/check-scene.spec.js`.
2. In `module.json`, delete `checks/index.js`, the `checks/panel/` style and language entries, and the `check-scenes` pack.
3. In `package.json`, delete the `checks` script, `node checks/build.mjs --if-stale &&` in `test:e2e`, and the `@foundryvtt/foundryvtt-cli` devDependency; run `npm install`.
4. In `tools/release.mjs`, delete the `checks/` paths, `TEST_SCENES`, `zipTestScenes` and the import of `compileScenes`, and their part of `test/unit/release.test.js`.
