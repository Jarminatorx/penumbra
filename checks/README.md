# Penumbra's test scenes

Penumbra ships three guided tests as the Penumbra Test Scenes compendium, with a panel that walks a GM through them. A release holds `index.js`, `open-tests.js`, `panel/` and the compendium; the rest of this folder builds them.

- `scenes/`: the three guided tests in `test/scenes/`, as compendium source. Generated: change the macros instead.
- `panel/`: a copy of the checks panel from foundry-test. Generated too.
- `index.js`: shows the panel when a GM views a check scene. In a test world foundry-test's own Guided Test module does that, and this copy stays off.
- `open-tests.js`: the performance panel's **Open tests** button. `index.js` adds it through the `penumbraPerfButtons` hook, so it goes when this folder does.

## Use

1. In a copy of the repo, run `npm install`, then `npm run checks`, with Foundry closed. That compiles `packs/check-scenes`, which git ignores. A release comes with it; `tools/release.mjs` compiles its own.
2. Start Foundry.
3. In Penumbra's settings, press **Open the performance panel**, then **Open tests**, and choose a test. A test that is not in the world yet is imported, and the checks panel opens with its first scene. To get a newer copy of a test, delete its scene folder first.

## Rebuild

After a change to a macro in `test/scenes/`, or a new foundry-test, run `npm run checks -- --scenes`. It builds the scenes in a test Foundry of its own, so stop the shared one first (`npx foundry-test stop`).

## Remove

1. Delete `checks/`, `packs/check-scenes/` and `test/unit/checks.test.js`, and the compendium and Open tests tests in `test/e2e/check-scene.spec.js`.
2. In `module.json`, delete `checks/index.js`, the `checks/panel/` style and language entries, and the `check-scenes` pack.
3. In `package.json`, delete the `checks` script, `node checks/build.mjs --if-stale &&` in `test:e2e`, and the `@foundryvtt/foundryvtt-cli` devDependency; run `npm install`.
4. In `tools/release.mjs`, delete the `checks/` paths, `TEST_SCENES`, `zipTestScenes` and the import of `compileScenes`, and their part of `test/unit/release.test.js`.
