# Penumbra architecture

Written 2026-12-19 against commit `0ce6936` (module 0.54.0). Part 1 describes the system as it stands. Part 2 lists the constraints any design must meet. Part 3 sets the target design. Part 4 orders the work to reach it.

The measurements come from an AST census of `scripts/`, a reading of every rendering feature, the git history, CodeScene, and `NOTES.md` and `HANDOFF.md`. Line numbers refer to that commit.

This document is the only plan in this repository. A decision made in another repository or session that changes Penumbra's work is recorded here the same day, and a finished plan or handoff note is deleted once its content is here.

Part 1 is a snapshot of `0ce6936`. Parts 2 to 4 are current as of 2026-12-20 (`c1422c4`, module 0.55.0 with unreleased work); Part 4 records progress.

## Summary

Penumbra is 21,529 lines in 36 files in one flat directory. Six files (`soft-shadows`, `bounce`, `volumes`, `spot`, `gobo`, `directional`) hold 46% of the code, and each of them mixes Foundry integration, flag access, PIXI rendering and sheet UI.

The stated rule is that features meet only through `shared.js`. The import graph mostly obeys it. The real coupling runs through three undeclared channels: a mutable service registry (`softHooks`), 39 expando properties written onto Foundry objects, and the registration order of chained method wraps.

Three structural causes explain most of the low Code Health:

1. **Shared services live inside one feature.** Soft Shadows owns wall heights, occluder collection, the edge-motion clock and the hard shape, and every other renderer depends on them. It is the hub of the system and the most-changed file.
2. **Each feature reimplements the same plumbing.** Five shader injectors, eight wall collectors, six dirty-tracking schemes, seven tickers, ten teardown listeners.
3. **A light has no single description.** Each renderer assembles its own picture of a light from flags, expando fields and class-name matching.

The target design keeps Foundry's light pipeline as the backbone and arranges the code in five layers with one-way dependencies: a pure core, a host layer of shared services, a light model, the effects, and the UI. The largest gains come from moving the shared services below the features and declaring the contracts that are implicit today.

## Part 1: The system as it stands

### Size and health

| File | Lines | Code Health | Revisions | Concerns mixed |
|---|---|---|---|---|
| `soft-shadows.js` | 2,837 | 1.27 | 94 | Foundry, flags, PIXI, pure |
| `bounce.js` | 2,013 | 1.57 | 92 | Foundry, flags, PIXI, pure |
| `bounce-field.js` | 1,606 | 4.92 | 30 | PIXI, GLSL |
| `volumes.js` | 1,562 | 1.97 | 35 | Foundry, PIXI, UI, pure |
| `spot.js` | 1,382 | 3.60 | 33 | Foundry, flags, PIXI, pure |
| `light-config.js` | 1,310 | 2.22 | 55 | Foundry, UI |
| `gobo.js` | 1,143 | 2.54 | 24 | Foundry, flags, PIXI, UI, pure |
| `bounce-geometry.js` | 1,095 | 2.92 | 25 | pure |
| `soft-geometry.js` | 1,086 | 3.64 | 13 | pure, GLSL |
| `directional.js` | 953 | 4.58 | 31 | Foundry, flags, PIXI, UI, pure |
| `bounce-simple.js` | 725 | 4.87 | 15 | pure, GLSL |
| `shared.js` | 643 | 5.99 | 43 | Foundry, PIXI, pure |

Revisions cover 250 commits between 2026-10-04 and 2026-12-19. Scores below 4 are red.

Only two functions exceed 150 lines. The low scores come from file size and density: `soft-shadows.js` holds 142 functions by CodeScene's count, `updateMask` has a cyclomatic complexity of 68, and several hook callbacks carry many statements on one line.

### Host independence

| Group | Files | Lines | Share |
|---|---|---|---|
| Free of every host global | `bounce-geometry`, `soft-geometry`, `volume-geometry`, `spot-geometry`, `directional-geometry`, `light-keys`, `report` | 3,115 | 14% |
| PIXI only | `bounce-field`, `projection`, `volume-shader`, and `bounce-simple` (one defaulted argument) | 3,242 | 15% |
| Foundry-bound | the remaining 25 files | 15,172 | 70% |

The pure geometry files are the strongest part of the design. Unit tests import them directly, and they must stay free of host globals.

### Stated rule and actual coupling

The stated layout: five features, each a script plus a pure `*-geometry.js`; features meet only through `shared.js`; `light-config.js` may import all features; `compat/wall-profile.js` is the single contact with Wall Profile. Since `9b34f4b` the contact is `host/heights.js`, which calls Wall Profile's API directly since part 3e.

The import graph holds one cycle (`gobo.js` and `gobo-preview.js`) and a handful of feature-to-feature imports:

| Import | Purpose | Kind |
|---|---|---|
| `bounce` → `volumes` (`airColor`) | A three-line colour function | Helper in the wrong home |
| `bounce` → `gobo` (`goboTint`) | Emitted colour of a light | Real dependency; also loads the panel kit |
| `bounce-field` → `soft-geometry` (`buildWallGraph`) | Closed faces from walls | Helper in the wrong home |
| `soft-shadows`, `volumes` → `follow` (`tokenHeight`) | Token height | Helper in the wrong home; resolved in `9b34f4b`, `tokenHeight` lives in `host/heights.js` |
| `spot`, `directional` → `gobo`, `projection` | Gobo uniforms and frames | Real dependency |
| `volume-shader` → `projection` (`goboGlsl`) | Air takes the gobo's colours | Real dependency |
| `soft-shadows`, `volumes`, `spot` → `motion` | Animated bulb, lamp and aim | Real dependency |
| `field-menu` → five features | Their default tables | Schema held in renderer files |
| `scene-config` → `bounce`, `volumes` | Scene sheet rows | UI held in renderer files |

Four channels carry coupling that the import graph hides:

- **`softHooks`** (`shared.js:496`). Soft Shadows publishes eight functions into this object, Bounce sets one and Directional sets one. Two of the ten slots are missing from the declaration. The result is two-way calls between Soft Shadows and Bounce, and between Soft Shadows and Directional, with no import between them. A caller writes `softHooks.x?.()`, so an absent provider fails silently.
- **Expando properties.** 39 names (`_penumbra*`, `_pn*`) are written onto Foundry sources, placeables and shaders; 10 are read in other files. `_penumbraDir` crosses four files, `_penumbraSpot` three. The protocol is documented only in the header comment of `soft-shadows.js`.
- **Wrap order.** `wrapPath` chains handlers in registration order. `_getLightSourceData` carries five handlers from five files, and their order follows the init sequence in `penumbra.js:77–97`.
- **Custom hooks.** Nine `penumbra*` hooks form an event bus. `volumes.js:274` also calls Directional through `game.modules.get(...).api` to avoid an import.

The history confirms the hidden coupling. `soft-shadows.js` and `bounce.js` changed together in 31 commits, the strongest pair in the repository, and they share no import. `soft-shadows.js` and `shared.js` changed together in 29.

### Two pipeline shapes

Every rendering feature follows one of two shapes.

**Source-riding.** Soft Shadows, Spot, Directional, Gobo and Bounce's Rooms method ride Foundry's `PointLightSource`. They wrap or subclass the source, replace `source.shape`, subclass Foundry's layer shaders, rewrite the fragment string, and push uniforms from `_updateCommonUniforms` and `_drawMesh`.

**Owned pass.** Volumetrics, Bounce's Light field and Simple methods, and Exposure own their meshes and render textures, attach them to a Foundry container, and run on a ticker.

Neither shape has a shared implementation.

### Duplication

| Mechanism | Copies | Sites |
|---|---|---|
| Shader-class derivation and `main()` injection | 5 | `injectMask`, `injectLift`, `injectGobo`, `projectUvs`, `injectSpot` |
| Wall collection from edges | 8 after step 0b | `soft-shadows.js`: `lightEdges` with `edgesToSegments`, `roomSegments`, `heightBlockers`, `wallReport`; `directional.js`: `collectSegments`; `bounce.js`: `lightWalls`, `areaWalls`; `volumes.js`: `spotWalls` |
| Dirty tracking and scheduling | 6 | one per feature |
| Tickers | 7 | `motion`, `spot`, `directional`, `gobo`, `bounce`, `volumes`, `soft-shadows`/`exposure` |
| `canvasTearDown` listeners | 10 | no registry owns cache lifetime |
| `updateAmbientLight` listeners | 11 | in 10 files, each testing flag paths its own way |
| Quad vertex shader | 9 | five files |
| Render-texture create, resize, destroy | 6+ | inlined at each site |
| Unsaved-value overlay | 4 | `shared`, `soft-shadows`, `volumes`, `live` |
| Spot and Directional install code | 2 | six near-identical blocks, one byte-identical |

The wall collectors differ in their rules. Each uses its own edge-type pattern and its own treatment of one-way walls and open doors, and Bounce reads the viewed level where the others read the light's level. Some differences are deliberate and some are drift; the code does not say which.

### Data

All flags sit under `flags.penumbra`. At the start of step 2, 104 sites read or wrote them through raw property paths and about 30 through the helpers `readFlag` and `flagField`. Default tables are scattered across `directional.js`, `bounce-geometry.js`, `volume-geometry.js`, `spot.js`, `gobo.js` and `motion.js`. Bounce hard-codes Gobo's key names to detect changes (`bounce.js:1552–1556`), and `macros.js` holds flag paths as string literals.

The module keeps 117 top-level mutable bindings. `soft-shadows.js` has 32. The six largest state objects are mutated at 19 to 47 sites each.

### Contents of `soft-shadows.js`

| Responsibility | Approximate lines |
|---|---|
| Mask pipeline: occluders, caches, `updateMask`, draw queue, shader injection | 1,100 |
| Vision and detection: soft vision edge, detection shape, `testInsideLight` | 520 |
| Settings, sheet sections, settings preview | 430 |
| Overlays, debug sprites, diagnostics | 400 |
| Shared services used by other features: wall bounds, light heights, edge-motion clock, hard shape | 300 |

### Feature contract

The five named features export the same informal interface: `registerSettings`, `init`, `isActive`, `ready`, and a sheet-section builder. No definition of it exists. Gobo behaves as a sixth feature and sits outside it: it has no toggle and installs unconditionally (`penumbra.js:98`). `elevated`, `motion`, `live`, `follow` and `brightness-off` also install outside the contract.

No feature can be removed at runtime. Wraps, hooks and derived shader classes persist until reload.

### Tests

| Tier | Size | Seam |
|---|---|---|
| Unit (Node) | 28 files, about 900 tests | Pure files imported directly; everything else loaded after hand-built global stubs |
| Render (Chromium, software GL) | 17 files | PIXI-only files imported into a page |
| End to end (real Foundry v14) | 1 smoke test | Local only |

Host-bound code reads settings and Foundry APIs directly, so each stub must answer everything the code under test touches. Suites that need a different mode use one file per mode because the entry patches globals once per process. Vision, fog, layer order and drag behaviour are covered only by manual checks.

### Documentation drift

- The Layout, Settings, Flags, API and Tests sections of `NOTES.md` (lines 1964–2067) describe versions 0.2 to 0.3.
- `HANDOFF.md` names `muralMaskFor` and `wakeOverlay` in `soft-shadows.js`; neither exists.
- The header of `bounce.js` states that it imports no other feature; it imports three.
- `volume-geometry.js:395` keeps an unused quality table that differs from the one in `shared.js`.
- Seven exports of `shared.js` have no importer.

## Part 2: Constraints

A design must meet these. Each is recorded in the notes or enforced by the host.

1. **Foundry owns light sources, their shapes and their layer shaders, and recreates them.** Penumbra state attached to a source must tolerate replacement and prune by object identity.
2. **Integration is by wrapping.** libWrapper permits one wrapper per method per package, so all handlers for a method share one chain and its order matters.
3. **Shader changes are string surgery on Foundry's fragment source.** Patch order within one fragment is significant: projection first, then mask, then spot, then gobo.
4. **GLSL sits beside its CPU twin.** Loop bounds are interpolated into shader strings, and the CPU mirrors that tests use must match them.
5. **`source.shape` is shared with Foundry's meshes, vision and detection.** Features mutate it in place and restore it around wrapped calls.
6. **Render-to-texture cannot run inside `initialize()`.** Owned passes draw from a ticker at `LOW + 1`, just before Foundry renders.
7. **Foundry empties its light containers on every refresh.** Owned meshes are re-added, and their position in the container matters.
8. **A registered light source counts as light for vision.** The choice between a source and a mesh has rules consequences.
9. **Quality changes the look and leaves the rules alone.** What a player can make out never depends on the quality setting.
10. **Each feature switches off independently.** With Soft Shadows off, Spot, Directional, Volumetrics and Bounce still run.
11. **Explicit frame budgets.** Mask drawing has 6 ms per frame; quality drops for 350 ms after a drag step; the stated preference is speed over fidelity.
12. **No build step.** The module ships raw ES modules. `tools/release.mjs` ships the whole `scripts/` tree, so subdirectories are permitted.
13. **Pure files stay pure.** Unit and render tests import them directly.
14. **Stable external surface.** `api.handlesMovingEdges`, `api.lightAppears`, `api.filterLevel`, the flag layout under `flags.penumbra`, the settings keys, and the two third-party hooks.
15. **Wall Profile owns heights and is a required module.** `module.json` requires Wall Profile and libWrapper, with no minimum version: the three modules ship against the latest Wall Profile. Penumbra reads heights through `host/heights.js` alone, stores none, and carries no branch for an absent Wall Profile. An error inside Wall Profile's API surfaces.

## Part 3: Target design

### Alternatives considered

**A. Split the large files and keep the flat layout.** This raises the per-file scores and is the cheapest option. The hub, the expando protocol and the duplicated plumbing remain, and the co-change between `soft-shadows` and `bounce` continues.

**B. Layers with shared services and a declared light model.** Recommended. It removes the three structural causes and fits the constraints as they are.

**C. An owned render pipeline that replaces riding Foundry's light sources.** Constraints 1, 5 and 8 rule this out: vision, detection and other modules read Foundry's sources and shapes.

### Central idea

The code treats Soft Shadows, Spot, Directional, Volumetrics and Bounce as five parallel features. They are two different kinds of thing:

- **Light kinds** define a light: its source class, its shape, its projection, and how strongly it lights a point. Point, elevated, spot and directional are kinds. Gobo, motion and follow are attributes of a light.
- **Effects** render something for any light: Soft Shadows, Bounce, Volumetrics, Exposure.

Kinds produce a description of each light. Effects consume it. The services that both need (walls, heights, flags, shader patching, scheduling) sit below both. Under this split no effect needs to know a kind by name, and Soft Shadows stops being the hub.

### Layers

```
penumbra.js          composition root: the list of parts and their order
    │
   ui/               sheets, menus, previews
    │
effects/             soft-shadows, bounce, volumes, exposure
    │
 light/              kinds, attributes, the light descriptor
    │
 host/               Foundry and PIXI services
    │
 core/               pure code and GLSL sources
```

Each layer imports only from layers below it.

The layout is shared with Slow Doors and Wall Profile (decided 2026-12-20, under Decisions that shape the sequence).

| Layer | Contents | Globals permitted |
|---|---|---|
| `core/` | The five `*-geometry.js` files, `light-keys`, colour and brightness maths, `spanCover`, the flag schema (defaults and normalisers for every key), GLSL source and shared snippets, `report` | none |
| `host/` | The services listed below | `game`, `canvas`, `CONFIG`, `foundry`, `Hooks`, `PIXI` |
| `light/` | `kinds/` (point and elevated, spot, directional, and their shared base), `control-icon` (today's `carrier.js`: what replaces Foundry's `controlIcon` for a spotlight or directional light), `projection`, `gobo`, `motion`, `follow`, `live`, the descriptor | as `host/` |
| `effects/` | `soft-shadows/`, `bounce/`, `volumes/`, `exposure` | as `host/` |
| `ui/` | `light-config`, `scene-config`, `field-menu`, `presets`, `macros`, `gobo-preview`, one sheet section per feature | as `host/`, plus `document` and the panel kit |

### Host services

| Service | Replaces |
|---|---|
| `host/wrap.js` | `wrapPath` in `shared.js`. Handlers declare a named position in the chain, so order is stated in one place. |
| `host/flags.js` | Done. The 104 raw flag sites. Every function takes an entry of `FLAGS` in `core/flag-schema.js`: `readFlag` with the legacy fallback, `ownFlags`, `flagField` and `flagPrefix` for update paths and field names, `flagData`, `writeFlag`, `clearFlag`, `flagChanged`, `incomingFlag` and `setIncomingFlag` for a pending update, and `flagSource` for the text of a world macro. Raw `flags[MODULE_ID]` appears in this file only. |
| `host/settings.js` | `getSetting`, the settings-preview overlay, and Soft Shadows' private copy of it. |
| `host/occluders.js` | Done. The eight wall collectors. One function with named options returns one segment shape. Each option corresponds to a rule that differs today, so every difference becomes a visible choice at the call site. Edges are told apart by Wall Profile's `edgeRole`: `light` (a light-only copy with its own heights, kept out of Foundry's sweeps), `piece` and `lintel` (door edges with no Wall behind them), `other` (an edge its owner handles whole, with its wall's bounds), and null for a wall's own edge. |
| `host/heights.js` | Done. Exports `wallBounds`, `edgeBounds`, `lightEdgeBounds`, `lightHeights`, `tokenHeight`, `floorOf`, `floorElevation`, `onDefaultWallHeightChanged` and `wallProfileVersion`. The one file that names Wall Profile: it asks `game.modules.get("wall-profile").api` at each call and has no adapter. |
| `host/edge-clock.js` | Done. `wallEpoch` and `edgeMotion` from Soft Shadows and the wall hooks behind `wallsMoving` in Bounce. One change signal for walls. It holds the module's one listener for `slowDoors.edgesChanged` until Wall Profile publishes its own edge-change signal. |
| `host/light-events.js` | The 11 `updateAmbientLight` listeners. One listener classifies a change by flag key and by look-only or geometry, then notifies subscribers. |
| `host/shader-patch.js` | Done. The four injectors that remained after step 0b. One function derives the shader class, handles both fragment paths and both GLSL versions, and applies registered patches in a fixed order. |
| `host/lifetime.js` | The ten `canvasTearDown` listeners. Caches and display objects register for disposal at scene teardown. |
| `host/schedule.js` | The seven tickers. Named slots at fixed priorities, with the frame budget and the interaction state in one place. |
| `host/gpu.js` | Inlined render-texture handling, half-float detection, render-target save and restore, re-attachment after refresh. PIXI only. |

### Light descriptor and source protocol

One function, `describe(source)`, returns the description every effect needs: kind, position, height, floor, radius, bulb, colour, level, lit shape, hard shape, projection frame, potential, and the gobo's tint.

Each kind fills in its part through one declared object on the source, `source.penumbra`, with a fixed set of fields. This replaces the 39 expando names and the class-name pattern match in `soft-shadows.js:2311`. A kind that omits a required field fails at registration with a message naming the field.

### Services between effects

The shadow mask is a real product that Bounce and Volumetrics consume. Soft Shadows registers it as a named service with a declared interface (`maskOf`, `isSoft`, `bulbOf`, `shadowTintOf`, `onMaskDrawn`). A consumer asks for the service and receives either the provider or a declared fallback that states the behaviour with Soft Shadows off. `onMaskDrawn` accepts many subscribers.

`finishShapes`, `wallBounds`, `hardShapeOf` and `edgesMovedAt` leave the registry: the first becomes a step in the kind base, and the other three move into host services. `softHooks` then disappears. `wallBounds` and `edgesMovedAt` left in step 3.

### Feature contract

Every part that installs itself exports one object:

```js
export const feature = {
  id: "softShadows",
  toggle: "softShadows.enabled",   // omitted for parts that always run
  registerSettings() {},
  init(host) {},
  ready() {},
  isActive() {},
  diagnose() {},
};
```

`penumbra.js` holds the ordered list of these objects and nothing else. Gobo, elevated, motion, live, follow and brightness-off join the list. Wrap order becomes a property of that list.

### Internal shape of the large effects

```
effects/soft-shadows/
  index.js        the feature object
  mask.js         updateMask, caches, draw queue
  mask-shader.js  the mask patch and its uniforms
  vision.js       soft vision edge, revealEyes
  detection.js    lit shape, testInsideLight
  overlays.js     bulb rings, visualize, debug sprites
  diagnose.js

effects/bounce/
  index.js        the feature object, settings, scheduling
  emitters.js     the lights that bounce and what each emits
  areas.js        wall-bounded areas, reach maps, door glows
  draw.js         the lift mesh and the seeing mesh
  rules.js        tokens in lifted shade count as lit
```

Bounce has one method, Simple, so it carries no method interface. If a second method returns, Bounce takes an engine-and-providers shape: `index.js`, `emitters.js` and the scheduling become the engine, and each method becomes an object with `start`, `invalidate`, `tick`, `litAt` and `stop`, plus declared capabilities that features such as Shadow Tint query.

### Dependency rules

A unit test parses the imports of every file in `scripts/` and fails on a breach. The rules:

1. A file imports only from its own layer or a lower one.
2. Effects never import each other. Kinds never import each other.
3. `core/` references no host global.
4. Raw `flags[MODULE_ID]` access appears only in `host/flags.js`.
5. `libWrapper` and direct prototype assignment appear only in `host/wrap.js`.
6. The panel kit is imported only under `ui/`.
7. Wall Profile's id appears only in `host/heights.js`.
8. No import cycles.

The test starts with a list of the current breaches and fails when the list grows. Each step in Part 4 shortens it.

### Testing under the target design

Effects receive the host services as an argument to `init`. A test passes a small fake host in place of the global stubs, which removes the one-file-per-mode pattern for the code that adopts it. The pure core and the render tier keep their present form.

## Part 4: Gap and sequence

Each step leaves the module releasable with all tests passing. The order puts the shared services first, because splitting the large files before moving their services out would spread the hub across more files.

### Progress

Recorded 2026-12-20 at `c1422c4`; part 3e added at `836a7a1`.

- Steps 0, 0a, 0b and 1 are done (`bfcb17b`, `85c3370`, `77c2d08`, `d6f42e2`).
- Step 3 is done but for part 3c. Part 3e landed: `host/heights.js` calls Wall Profile's API directly and `scripts/compat/` is gone. `host/heights.js` landed in `9b34f4b` with the edge-bounds contract (`../wall-profile/docs/plans/edge-bounds-contract.md`), ahead of step 2. `host/edge-clock.js` followed, and the `softHooks` slots `wallBounds` and `edgesMovedAt` are gone. Dependency rule 7 counts the id as a string in each file and has no breaches: `ui/check-panel.js` takes Wall Profile's version from `wallProfileVersion`.
- Step 4 has its first characterisation tests: the doorway edges a directional light keeps and drops, in `test/unit/soft-heights.test.js` (`3041aa0`).
- Step 4's first half is done: `test/unit/occluders.test.js` pins the eight wall readers that remain on one scene, `test/unit/occluders-scene.js`. They are `lightEdges` with `edgesToSegments`, `roomSegments`, `heightBlockers` and `wallReport` in `soft-shadows.js`, `collectSegments` in `directional.js`, `lightWalls` and `areaWalls` in `bounce.js`, and `spotWalls` in `volumes.js`. - Step 4 is done. `host/occluders.js` exports `occluders(edges, options)`, `isOpenDoor`, `isSceneBound` and `shinesThrough`, and the eight readers call it. The segment is `{ id, ax, ay, bx, by, bottom, top, limited, oneWay, role, edge }`: ends in px, bounds in scene units. The options, one per rule on which the readers differ: `level`, `floor`, `chosenBy` (`sweep` or `level`), `bounds` (`inner`), `senses` (`light`, `any`, `normal`, `every`), `oneWay` (`mark`, `drop`, `{ from }`, `{ toward }`), `lightEdges` (`all`, `standing`, `tall`, `none`), `lightEdgesOnly`, `heights`, `cover` (`{ z, keep }`), `within`, `onHeightError`. Eight differences were ruled drift on 2026-12-20 and unified, one commit each (`26bbf3b` to `ec75d16`): an open door stops no beam and casts nothing on the fallback paths; Bounce tests a one-way wall's side for a directional light; a piece or lintel has Wall Profile's bounds (`edgeBounds` in `host/heights.js`); a darkness edge counts only from a sweep; glass passes everywhere; one floor tolerance, `HEIGHT_EPS`; one open-door test. Kept as deliberate, each now an option at its call site: the mask's inner bounds, each reader's one-way handling, Bounce on the level in view, the range tests, the sense rules, and each reader's handling of light-only edges. Three things stay at the call sites: the mask's test for a wall in line with the bulb, the rooms' moving edges and sweep omissions, and Bounce's doorway rules in `areaWalls`. One rule found during the work and kept: Bounce counts a Limited wall as solid for a directional light's landing area. Ruled deliberate on 2026-12-20: Bounce estimates spill light, and Directional's own shape still lets light past the first Limited wall. `test/unit/occluders.test.js` pins it.
- Step 5's first half is done: `test/unit/shader-patch.test.js` pins the four injectors that remain after step 0b (`injectMask` in `core/soft-geometry.js`, `injectSpot` in `spot.js`, `projectUvs` and `injectGobo` in `projection.js`, with `projectSource` composing the last two), the four derivers (`maskShaderFor`, `spotShaderFor`, `projectedShaderFor`, `goboShaderFor`), the three draw-time swaps (Soft Shadows, the point lights' gobo, Spot) and the stack each kind of light draws with. `injectLift` went with the Rooms method. `test/render/shader-stacks.test.js` compiles and draws each kind's stack in WebGL.
- Step 5 is done. `host/shader-patch.js` exports `registerPatch`, `patchSource`, `patchedShader`, `ensurePatched`, `patchReport`, `rootShader` and `shaderSource`. A patch is `{ id, uniforms, declare, rewrite, leave }`, or `{ id, uniforms, transform }` for one that rewrites the whole source. The order is one list in that file: projection, gobo, spot, mask. A class is built from Foundry's own with every patch it carries, so the source is the same whichever feature asked first. The four patches stay with their features: the mask's text in `core/soft-geometry.js`, registered by `soft-shadows.js`; projection and gobo in `projection.js`; spot in `spot.js`. Nine differences were ruled drift on 2026-12-20 and unified, one commit each (`329a189` to `a75b50b`): one order on every route; Directional swaps at draw; the spot's patch reads the GLSL version; every patch needs the `vUvs` declaration; every refusal is recorded and warned; swaps are counted for every patch; a class records what it carries, so no patch guards on text; projection keeps no place for `bounce…` calls; the spot's default uniforms are a factory. Kept as deliberate: Spot and Directional override static `_layers` where the mask and the point lights' gobo wrap `_configureShaders`, and each patch's own content. Four things stay at the call sites for step 6: the `_configureShaders` loop (four copies), the `_layers` override (two), each feature's uniform writer, and the two `diagnose()` layer reports.
- Step 2 is done. `core/flag-schema.js` holds each key, its legacy source and its defaults, frozen; `host/flags.js` is the accessor; rule 4 has no breaches. Two options keep today's behaviour at the sites that differ: `{ legacy: false }` where a read skips the standalone module's flag (`soft-shadows.js` and `follow.js` reading `spot`, the migration's own check), and `{ removal: false }` where a change test ignores a deleted flag (four tests in `bounce.js`, one in `soft-shadows.js`). Each is a candidate to unify later. The normalisers stay in the geometry files, and the field menu keeps its own reset values for keys with no table (`shadows.mode`, `bounce.mode`, `volumes.useDefaults`).
- Step 6's first stage is done: the inventory under "Step 6 inventory" below, and `test/unit/light-readers-cases.js`, which builds a point light, an elevated light, a spotlight and a directional light from the real kind files on a scene with no walls and pins what Soft Shadows, Bounce, Volumetrics and Exposure take from each. It runs with Soft Shadows started (`light-readers.test.js`) and never started (`light-readers-soft-off.test.js`). Nothing in `scripts/` changed.
- Step 6's second stage is done: the design and the commit sequence under "Step 6 design" below.

The order from here: step 6 onward as tabled. Part 3c lands when Wall Profile offers the name it needs.

| Part | Work | State |
|---|---|---|
| 3a | `host/edge-clock.js` holds the wall epoch, the moving-edge record and the wall-change listeners. `test/unit/edge-clock.test.js` pins them. | Done. One change in behaviour: Bounce plans again when Default Wall Height changes |
| 3b | Directional, Bounce and Volumetrics read edge heights from `host/heights.js`. | Done; Bounce and Volumetrics change with Soft Shadows off |
| 3c | The edge clock hears Wall Profile's edge changes and drops `slowDoors.edgesChanged`. | Waits for a public edge-change name in Wall Profile's API, added in that repository |
| 3d | `HANDOFF.md` names Wall Profile as the holder of Slow Doors' edge heights. The release that carries this work is 0.56.0, the minimum Slow Doors names. | `HANDOFF.md` done; the version is set at release |
| 3e | The shared layout: `host/heights.js` calls Wall Profile's API directly. `scripts/compat/wall-profile-adapter.js` and `test/unit/wall-profile-adapter.test.js` go. Rule 7 and its check in `tools/dependency-rules.mjs` become: Wall Profile's id appears only in `host/heights.js`. | Done; see "Shared layout" under Decisions. |

### Steps

| Step | Work | Removes | Risk |
|---|---|---|---|
| 0 | Add the dependency-rule test with the current breach list. Record Code Health per file as a baseline. Correct the stale sections of `NOTES.md` and `HANDOFF.md` to point here. | — | none |
| 0a | Merge Jar's upstream 0.53.2 to 0.53.8 (pull request 10). Agree with Jar that his later work lands on this fork. | Drift between the two repositories | low: done on a branch, all tests pass |
| 0b | Remove the Light field and Rooms bounce methods. Tag the last commit that holds them. Delete `bounce-field.js`, the Rooms planner in `bounce-geometry.js`, their paths in `bounce.js`, their settings, language strings and tests. Move worlds set to either method to Simple. | About a sixth of the codebase, nine temporary settings, one shader injector, one custom light-source class, at least one wall collector | medium: Bounce's look changes for worlds on the old default |
| 1 | Create the layer directories. Move the pure files into `core/`. Split `shared.js` by theme into `host/` modules; `shared.js` re-exports them until its importers migrate. Delete the seven unused exports. | The grab-bag module | low: moves only |
| 2 | Flag schema in `core/`, accessor in `host/flags.js`. Route every raw site through it. | 104 raw sites, scattered defaults, hard-coded key names | low |
| 3 | `host/heights.js` (done) and `host/edge-clock.js`, extracted from `soft-shadows.js`, `follow.js`, `elevated.js` and `bounce.js`. Parts 3a to 3d above. | The `softHooks` slots `wallBounds` and `edgesMovedAt`; Soft Shadows as the height provider | medium |
| 4 | `host/occluders.js`. First add characterisation tests that pin what each of the collectors returns on shared scenes, including one edge of each `edgeRole`; the directional collector's are in `test/unit/soft-heights.test.js`. Then replace each collector with a call that reproduces its rules through options. Review the differences with the tests in hand and unify the accidental ones. | The collectors that remain after step 0b | high: shadows, bounce and beams all depend on it |
| 5 | `host/shader-patch.js`, with the four injectors that remain as registered patches. | Four injectors, four derivers, three draw-time swaps | medium: render tests cover it |
| 6 | Light descriptor and `source.penumbra`. Kind base shared by Spot and Directional. Mask service with declared fallback. `carrier.js` moves to `light/control-icon.js`. | 39 expando names, `softHooks`, class-name matching, six duplicated blocks | high: touches every feature |
| 7 | Split `soft-shadows.js` into the files listed above. | The 1.27 hotspot | medium |
| 8 | `host/light-events.js`, `host/lifetime.js`, `host/schedule.js`. | 11 update listeners, 10 teardown listeners, 7 tickers | medium |
| 9 | Move sheet sections and scene rows into `ui/`. Break the `gobo` cycle by moving `gobo-preview` to `ui/`. | UI in renderer files, the cycle, panel-kit imports below `ui/` | low |
| 10 | Split `bounce.js` by responsibility into the files listed above. | The 1.57 hotspot | medium |
| 11 | `host/gpu.js` and the GLSL snippet library. | Inlined render-texture code, nine vertex-shader copies | low |
| 12 | Feature contract objects and the ordered list in `penumbra.js`. Pass the host to `init`. | Init-order coupling, global stubs for migrated code | low |

### Step 6 inventory

Taken 2026-12-20 at `dca9b00`. Line numbers refer to that commit.

**Expando names.** 40 prefixed names and one symbol-keyed record are written onto objects Penumbra does not own. 25 names and the record belong to a light and are step 6's subject.

| Name | On | Written by | Read by | Holds |
|---|---|---|---|---|
| `_penumbraSpot` | light placeable | `spot.js:552,556`, in the `_getLightSourceData` wrap | `spot.js` (uniforms 271, clip 376 and 423, soft spec 391, overlay 1109, diagnose 1216, `api.getSpot` 1275); `volumes.js:277,365,397,402,445` | `{ cfg, target, lamp, geom, reason }`, or null for a light that is no spotlight |
| `_penumbraDir` | light placeable | `directional.js:527,533`, in the `_getLightSourceData` wrap | `directional.js:269,300,347,617,661,895`; `soft-shadows.js:1206`; `bounce.js:272,298,332`; `volumes.js:271,366,401` | `{ rotation, toLight, altitude }`, or null |
| `_penumbraRadius` | light placeable | `spot.js:516` | `spot.js:512` | The last radius given to Foundry, kept while it still covers the pool |
| `_penumbraIcon`, `_penumbraMark` | light placeable | `carrier.js:69,280` | `carrier.js` | The kind's icon sprite and its marker graphics |
| `_penumbraKind` | icon sprite | `carrier.js:72` | `carrier.js:347` | The kind the icon shows |
| `_penumbraHidden`, `_penumbraWas` | a light's child display objects | `carrier.js:199,203` | `carrier.js:129,180,207,370`; `spot.js:1231` | A child hidden by the peel, and its state before |
| `_penumbraHitArea` | resize handle | `carrier.js:298` | `carrier.js:301` | The handle's own hit area |
| `_penumbraLit` | source | `directional.js:310` | no reader | The parallel lit polygon, kept for the Rooms method that step 0b removed |
| `_penumbraReach` | source | `directional.js:313` | `soft-shadows.js:1163,1189` | The lit area widened by the bulb's angle, or null when the light is hard |
| `_penumbraHoles` | source | `directional.js:315` | `soft-shadows.js:760,1166` | Low walls' shadow quads, or null |
| `_penumbraSegments` | source | `directional.js:316` | `directional.js:624,898` | The segments of the last shape, for the visualiser and `diagnose()` |
| `_penumbraReachKey`, `_penumbraReachCached` | source | `directional.js:413,414` | `directional.js:396` | The reach polygon's cache |
| `_pnGoboBase` | source | `spot.js:285`, `directional.js:274`, inside the uniform writers | `gobo-preview.js:81` | The frame the gobo is thrown on, before Size |
| `source[KEY]`, `Symbol("penumbra.softShadows")` | source | `soft-shadows.js`, 33 fields | `soft-shadows.js`; other files through `softHooks` and `api.softShadows` | The mask texture and rect, the spec, the hard and detection shapes, the wall caches, the companion, timings |
| `_penumbraSoftSpec(base, cfg)` | source class method | `spot.js:390`, `directional.js:346` | `soft-shadows.js:1297` | The kind's changes to Soft Shadows' spec |
| `_penumbraClipShape(points)` | source class method | `spot.js:375` | `soft-shadows.js:1182,1507` | Points clipped to the pool |
| `_penumbraPotentialUniforms()` | source class method | `spot.js:405`, `directional.js:330` | `soft-shadows.js:940`, for a spotlight only | Uniforms of the potential's GLSL |
| `_penumbraIntensityAt(x, y)` | source class method | `spot.js:408` | no reader | The beam's strength at a floor point |
| `_penumbraPool()` | source class method | `spot.js:415` | `bounce.js:676,722` | The pool as a function of a floor point |
| `_penumbraProjection()` | source class method | `directional.js:268` | `directional.js:283,291` | Projection and gobo uniforms |
| `penumbraFinishesShapes` | source class static | `spot.js:342`, `directional.js:242` | `soft-shadows.js:663` | True when the class calls `finishShapes` itself |
| `penumbraSizeUnit` | source class static | `directional.js:244` | `soft-shadows.js:472` | `"deg"` when the bulb size is an angle |
| `penumbraPotential` | source class static | `spot.js:344`, `directional.js:246` | `soft-shadows.js:903`, for a spotlight only | `{ key, glsl, uniforms }` |

Soft Shadows also tells the kinds apart by class name: `sourceKind` (`soft-shadows.js:2170`) tests `/Spot/` and `/Directional/` against `constructor.name`, and its answer picks the soft vision edge's potential and falloff (903, 935) and the timing bucket. Five sites test `/global/i` against the class name to skip the global light: `bounce.js:259,284`, `exposure.js:166`, `soft-shadows.js:2384,2410`.

The other 15 names sit outside the light model: `penumbraRoot` and `penumbraPatches` on shader classes (`host/shader-patch.js`, step 5's record); `_pn` on two blend-mode arrays, `_pnExposure`, `_pnCompanion`, `_pnLight` and `penumbraClip` on PIXI objects; `_penumbraOrigSnap` and `_penumbraSnapping` on `canvas.grid`; `_pnRotWatch`, `_pnSoftWatch`, `_pnLiveWatch`, `_pnSettingsMenu`, `_pnSnapWatch` and `_pnGrading` on sheet elements. Volumetrics keeps `_pvProxy`, `_pvShift`, `_pvPreview` and `_pvOriginal` on proxies of its own, and copies `_penumbraSpot` and `_penumbraDir` onto them by name (`volumes.js:365`).

**`softHooks` slots.** Eight remain. `host/soft-hooks.js` declares five; `lowShadowTest`, `shadowTintOf` and `inLowWallShadow` are undeclared.

| Slot | Filled by | Called by | With the slot empty |
|---|---|---|---|
| `finishShapes` | Soft Shadows (`soft-shadows.js:165`) | `spot.js:371`, `directional.js:326`; Soft Shadows calls its own function for every other source | The shape stays hard. The hard cut by light-only edges (`cutForHeightEdges`) lives in the same function, so it stops too |
| `hardShapeOf` | Soft Shadows (167) | `bounce.js:623,673` | Bounce takes `source.shape.points`, which is the hard shape then |
| `lowShadowTest` | Soft Shadows (169) | `bounce.js:637` | Bounce counts a lamp's short-wall shadows as lit ground |
| `isSoft` | Soft Shadows (171) | `directional.js:305` | False: Directional counts light-only edges itself and builds no reach or low-wall shadows |
| `bulbOf` | Soft Shadows (177) | `gobo.js:596`, `directional.js:381`, `api.softShadows.bulb` | A gobo stays sharp; the reach has no width |
| `maskOf` | Soft Shadows (188) | no caller since step 0b | — |
| `shadowTintOf` | Soft Shadows (193) | `bounce.js:255,269,464,496` | Bounce draws no Shadow Tint |
| `inLowWallShadow` | Directional (`directional.js:499`) | `soft-shadows.js:761,1167` | A directional light's low-wall shadows count as lit |

`onMaskDrawn` does not exist today; it went with the Light field method.

**Blocks Spot and Directional duplicate.** Twelve, one byte-identical.

| Block | `spot.js` | `directional.js` | Also in |
|---|---|---|---|
| `replaceShapePoints`, byte-identical | 476–481 | 475–480 | |
| Source class scaffold: the lazy class, its base, `penumbraFinishesShapes`, `_couldShapesChange` | 335–344, 447–450 | 235–242, 337–340 | |
| `static get _layers` | 350–358 | 249–255 | |
| The `_configureShaders` loop | 361–365 | 257–261 | `soft-shadows.js:668`, `gobo.js:965` |
| `_updateCommonUniforms` and `_drawMesh`: `ensurePatched`, then the feature's uniform writer | 451–470 | 281–295 | `soft-shadows.js:687–697`, `gobo.js:971–986` |
| `_createShapes`: the sweep, the kind's shape, `softHooks.finishShapes` | 368–372 | 298–327 | |
| The `initializeLightSource` wrap | 529–545 | 506–519 | |
| The head of the `_getLightSourceData` wrap | 548–554 | 523–528 | |
| Feature scaffold: `FEATURE`, `S`, the logger, the `enabled` setting, `active`, the head and tail of `init` | 62–64, 93–98, 488–502, 520–527, 582–586 | 52–54, 62–66, 487–504, 546–550 | |
| Saved lights and previews of the kind | 590–595 | 595–599 | |
| Conversion: `makeSpotlight` or `makeDirectional`, `makeOrdinary`, the scene-control button | 802–808, 991–1038 | 743–750, 812–833 | |
| `diagnose()` | 1206–1261 | 889–904 | The layer report at `spot.js:1240–1257` repeats `soft-shadows.js:2596–2611` |

The four uniform writers are `applyMaskUniforms` (`soft-shadows.js:2363`), `setGoboUniforms` with `pointGoboValues` (`gobo.js:971–981`), `applySpotUniforms` (`spot.js:300`) and `applyProjection` with `_penumbraProjection` (`projection.js:310`).

**Test coverage of the readers.**

| Reader | Covered before this stage | Added by `light-readers` |
|---|---|---|
| Soft Shadows' spec and the kinds' changes to it | `directional-mock.test.js`, `spot-mock-cases.js`, each calling `_penumbraSoftSpec` alone; `render/soft-pixi.test.js` with stand-in source classes | `softSpec` for all four lights from the real classes |
| Soft Shadows' config, softening, kind by class name | none for `sourceKind`; `soft-heights.test.js` reads `lightConfig` | All four lights |
| Shapes: hard, drawn, detection | `render/soft-pixi.test.js` | Counts and bounds for all four lights, both modes |
| `softHooks` answers | `isSoft` and `bulbOf` stubbed in `directional-mock.test.js`; `shadowTintOf` stubbed in `bounce-mock.test.js`; `maskFor` and `maskRect` in `render/soft-pixi.test.js` and `render/sealed.test.js` | Every slot's answer for every light, both modes |
| Bounce's emitters and plan inputs | `bounce-mock.test.js` with a stand-in source and a hand-set `_penumbraDir`; none for `hardShapeOf` or `_penumbraPool` | Emitters by kind, the Shadow Tint emitters, the slots the plan asks, each light's zones and share |
| Volumetrics' `lightData` and `changeKey` | `render/volume-pixi.test.js` with hand-set `_penumbraSpot` and `_penumbraDir`; `volume-geometry.test.js` from `volumeFrame` down | Both functions for all four lights from the real placeables |
| Exposure's `foundryLights` | `render/exposure.test.js` drives the pass with its own light list | The lights counted, both modes |
| The elevated rewrite | `elevated.test.js` | The data Foundry gets, beside the other kinds |
| `carrier.js` | `directional-mock.test.js`, `spot-mock-cases.js` | — |

The scene has no walls, so `lowShadowTest`, `_penumbraHoles` and the difference between a hard and a drawn shape behind a wall are pinned only by `soft-heights.test.js`, `directional-mock.test.js` and `render/soft-pixi.test.js`.

### Step 6 design

Decided 2026-12-20. Mark approved every recommendation of stage 1 and asked that open questions go into one follow-up document at the end of the step.

**Differences ruled drift, one commit each with its test:**

1. A failed uniform write reports once through `errorOnce` for both kinds.
2. Directional writes the shader Foundry passed to `_updateCommonUniforms`.
3. Spot writes gobo uniforms through `setGoboUniforms`.
5. A light flagged for a kind whose feature is off is a point light to every effect.
6. `_penumbraLit`, `_penumbraIntensityAt`, and Directional's potential with its uniforms are deleted.
8. Volumetrics takes a light's hard shape. To check in Foundry: the look of a lamp's air behind a wall with Soft Shadows on.
9. The hard cut of a light by light-only edges runs with the Soft Shadows feature off.
12. One radius, one position, one global-light test and one emitting test.

**Kept:** Spot alone writes its uniforms and schedules its overlay after `initializeLightSource` (row 4). With Soft Shadows never started, Directional is hard, gobos stay sharp, Bounce draws no Shadow Tint and counts short-wall shadows as lit, and Exposure does not run (row 11). `maskOf` and `onMaskDrawn` stay out of the mask service until an effect reads them (row 10).

**Kind base, `light/kinds/base.js`.** `registerKind(definition)` checks the definition, builds the source class on first use and installs the two `AmbientLight` wraps. A definition holds:

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | `"spot"`, `"directional"` |
| `isKind(doc)` | yes | The documents this kind takes |
| `patches` | yes | The shader patches its layers carry |
| `sizeUnit` | yes | `"px"` or `"deg"`: the unit of the bulb size |
| `sourceData(light, data)` | yes | Returns `{ state, data }`: the kind's state for this placeable and the data Foundry gets |
| `writeUniforms(source, shaders)` | yes | Writes the kind's uniforms into the shaders given |
| `shape(source, state)` | no | Replaces the swept shape |
| `softSpec(source, base, cfg)`, `clipShape(source, points)`, `pool(source)`, `potential` | no | What Soft Shadows and Bounce ask of the kind |
| `afterInitialize(light, source)` | no | Spot's extra uniform write and overlay |

A definition that lacks a required field throws at registration with the kind's id and the field's name. The base owns the lazy class, `_layers`, the `_configureShaders` loop, `ensurePatched` at draw, `_couldShapesChange`, `replaceShapePoints`, the class swap in `initializeLightSource`, the head of `_getLightSourceData`, and `layerReport(source)` for the `diagnose()` functions.

**Descriptor, `light/descriptor.js`.** A kind's state is kept per placeable in a `WeakMap`, read with `kindState(light)`, because Volumetrics draws a dragged preview whose source Foundry has switched off. `source.penumbra` is the one object on a source: `{ kind, state, hardShape, reach, lowShadows, segments, goboBase }`, each field always present. `describe(source)` returns what the effects read: `kind`, `x`, `y`, `radius`, `sizeUnit`, `state`, `shape`, `hardShape`, `reach`, `lowShadows`, `softSpec`, `clipShape`, `pool`, `potential`. Part 3 also lists colour, level, bulb and the gobo's tint; no effect reads them from a source today, so they wait for a reader. `host/lights.js` gains `isGlobalLight(source)` and `emits(source)`.

**Shape finishing.** `finishShapes(source)` moves to the kind base as its last step: it records the hard shape on `source.penumbra` and runs the finishers registered with `onShapesFinished`. Soft Shadows registers its widening. The base wraps `PointLightSource#_createShapes` for ordinary sources; a kind class calls it after its own shape.

**Mask service, `light/mask-service.js`.** `provideMaskService(provider)` and `maskService()`. The interface is `isSoft(source)`, `bulbOf(source)`, `shadowTintOf(source)` and `lowShadowTest(source)`. A provider that lacks one throws at registration. With no provider, `maskService()` returns the fallback: `isSoft` false, `bulbOf` null, `shadowTintOf` `""`, `lowShadowTest` null. A directional light's low-wall shadows reach Soft Shadows as `source.penumbra.lowShadows` with the kind's own test, which removes the `inLowWallShadow` slot.

**Commit sequence.** Each part leaves the module releasable.

| Part | Work | Removes |
|---|---|---|
| A | `carrier.js` moves to `light/control-icon.js`; its marks move into `WeakMap`s | `_penumbraIcon`, `_penumbraMark`, `_penumbraKind`, `_penumbraHidden`, `_penumbraWas`, `_penumbraHitArea` |
| B | The kind base; Spot and Directional register definitions. Then drift 6, 1, 2, 3 | Nine of the twelve duplicated blocks; `penumbraFinishesShapes`, `_penumbraProjection`, `_penumbraLit`, `_penumbraIntensityAt` |
| C | The descriptor. Then drift 5, 12, 8 | `_penumbraSpot`, `_penumbraDir`, `_penumbraRadius`, `_penumbraReach`, `_penumbraHoles`, `_penumbraSegments`, `_penumbraReachKey`, `_penumbraReachCached`, `_pnGoboBase`, `_penumbraSoftSpec`, `_penumbraClipShape`, `_penumbraPotentialUniforms`, `_penumbraPool`, `penumbraSizeUnit`, `penumbraPotential`, the class-name match |
| D | The mask service and shape finishing. Then drift 9 | Every `softHooks` slot and `host/soft-hooks.js` |

Three duplicated blocks stay for later steps: the feature scaffold (step 12), the conversion functions and scene-control buttons (step 9), and each kind's list of its placeables.

### Review cadence

Commits are grouped into logical units: one service extracted, one set of files restructured, or one step of the table where the step is small. Each unit gets a C2 audit of its diff and a Code Health comparison with the step 0 baseline before it lands. Individual edits inside a unit carry no gate.

### Decisions that shape the sequence

**Bounce methods.** Decided 2026-12-20: Simple is the method. All of Jar's Bounce work in 0.53.2 to 0.53.8 went into Simple, with one line for Light field and none for Rooms. Light field and Rooms are removed in step 0b, before the restructuring, so that steps 4, 5, 6 and 10 serve one method.

The fallbacks, in order: restore Light field first; restore Rooms only if both others fail. Both stay in git history under a tag, and a restored method brings the engine-and-providers shape with it.

Three consequences follow:

- Light field is the registered default today, so worlds that never changed the setting move to Simple and their bounce looks different.
- Rooms was the only method that fed stealth and light-level automation. Simple counts for token visibility only.
- Outdoor bounce was a Rooms setting. The notes suggest Simple may already cover the case; step 0b checks it.

**Wall heights with Soft Shadows off.** Decided 2026-12-20. Heights are a host fact under constraint 15, and Wall Profile applies them to Foundry's sweeps whether or not Soft Shadows runs. Volumetrics and Bounce call `edgeBounds` directly: with Soft Shadows off, Volumetrics gains the bounds of door panels and lintels, and Bounce counts a wall's bottom and top where it counted every wall as full height. Directional needed no gate of its own: its two readers of heights, `reachPolygon` and `lowWallShadows`, run only for a light Soft Shadows softens, so they call `edgeBounds` with no change in behaviour.

**Edge changes from Wall Profile.** Wall Profile advances an edge epoch on every `registerEdge` and `unregisterEdge` and exposes no way to hear it. Part 3c waits for that name. Until then `host/edge-clock.js` keeps the `slowDoors.edgesChanged` listener, the one thing Penumbra knows about Slow Doors.

To consider later (raised 2026-12-20): Wall Profile as the owner of edge motion for every module that moves edges. It would then say which edges are moving, and `isDynamicEdge` would ask it. Two things stay in Penumbra either way: the comparison that catches an edge changed in place by a module that tells nobody, and the 500 ms window after which a still edge folds back into the cached walls, which is a drawing policy.

**Shared layout.** Decided 2026-12-20: Slow Doors, Wall Profile and Penumbra share one layout. All source sits under `scripts/`: `core/`, `host/`, `ui/`, and the entry file with the API at the top. The layers between `host/` and `ui/` are each module's own. `host/` is everything the module can rely on being there: Foundry, PIXI and the required modules. An optional module is outside it. No module has a `compat/` directory or an adapter file. A required module is called through its API from the one `host/` file that needs it; an optional module is asked from the one file that uses the answer. The files ship as written, and `src/` would promise a build step. Penumbra already has this layout. `light/` and `effects/` are its own layers. For Penumbra this means one change: `host/heights.js` calls Wall Profile's API directly, asked for at each call, and `scripts/compat/wall-profile-adapter.js`, its comparison test and dependency rule 7 go. Rule 7 becomes: Wall Profile's id appears only in `host/heights.js`.

**Planned features.** Heightmap integration lands in `host/heights.js`, which exists, and the mask pipeline. Torch links land in `light/follow`. Video gobos land in `light/gobo`. Each is cheaper after steps 3, 6 and 7, so they wait for those steps where the schedule allows.

**Runtime toggling.** Only Volumetrics and Bounce switch without a reload. The feature contract makes live switching possible for the others, and this design does not require it.
