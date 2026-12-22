# Penumbra architecture

Written 2026-12-19 against commit `0ce6936` (module 0.54.0). Part 1 describes the system as it stands. Part 2 lists the constraints any design must meet. Part 3 sets the target design. Part 4 orders the work to reach it. Part 5 holds the design work the Code Health pass carries.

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
| `host/wrap.js` | `wrapPath` in `shared.js`. One real wrapper for each method, whichever parts wrap it; the first handler added is the outermost. The order of the list in `penumbra.js` is the order of each chain. |
| `host/feature.js`, `host/start.js`, `host/index.js` | The start-up code in `penumbra.js`. `defineFeature` checks a part's feature object, `start` runs the list, and `host` is the object a part's `init` receives. See "Feature contract". |
| `host/flags.js` | Done. The 104 raw flag sites. Every function takes an entry of `FLAGS` in `core/flag-schema.js`: `readFlag` with the legacy fallback, `ownFlags`, `flagField` and `flagPrefix` for update paths and field names, `flagData`, `writeFlag`, `clearFlag`, `flagChanged`, `incomingFlag` and `setIncomingFlag` for a pending update, and `flagSource` for the text of a world macro. Raw `flags[MODULE_ID]` appears in this file only. |
| `host/settings.js` | `getSetting`, the settings-preview overlay, and Soft Shadows' private copy of it. |
| `host/occluders.js` | Done. The eight wall collectors. One function with named options returns one segment shape. Each option corresponds to a rule that differs today, so every difference becomes a visible choice at the call site. Edges are told apart by Wall Profile's `edgeRole`: `light` (a light-only copy with its own heights, kept out of Foundry's sweeps), `piece` and `lintel` (door edges with no Wall behind them), `other` (an edge its owner handles whole, with its wall's bounds), and null for a wall's own edge. |
| `host/heights.js` | Done. Exports `wallBounds`, `edgeBounds`, `lightEdgeBounds`, `lightHeights`, `tokenHeight`, `floorOf`, `floorElevation` and `onDefaultWallHeightChanged`. The one file that names Wall Profile: it asks `game.modules.get("wall-profile").api` at each call and has no adapter. |
| `host/edge-clock.js` | Done. `wallEpoch` and `edgeMotion` from Soft Shadows and the wall hooks behind `wallsMoving` in Bounce. One change signal for walls. It holds the module's one listener for `slowDoors.edgesChanged` until Wall Profile publishes its own edge-change signal. |
| `host/light-events.js` | One listener for each Foundry hook of a light, token or wall change. A feature subscribes with `onLightEvent(hook, id, fn)`; subscribers run in the order they registered, and one that throws is reported while the rest run. `flatChange` flattens an update once for all of them and `rebuildLight` rebuilds a light once in an event. The service builds no classification of a change: each subscriber asks `flagChanged` for its own flag (decided 2026-12-21). |
| `host/shader-patch.js` | Done. The four injectors that remained after step 0b. One function derives the shader class, handles both fragment paths and both GLSL versions, and applies registered patches in a fixed order. |
| `host/lifetime.js` | The one `canvasTearDown` listener. A feature registers a disposer with `onTearDown(id, dispose)`; disposers run in the order they registered. |
| `host/schedule.js` | Every ticker callback. Named slots at fixed priorities: `update` and `draw` on the canvas ticker, and `early` for delayed work come due. `everyFrame`, `nextFrame` and `later` register work; `frameBudget` holds the mask budget. The interaction state stays in `host/interaction.js`. |
| `host/gpu.js` | Done. Inlined render-texture handling (`sizedTarget`, `targetFits`, `dropTarget`), half-float detection (`halfFloatTargets`), render-target save and restore (`restoreTargetAfter`), re-attachment after refresh (`keepFirst`, `keepLast`, `keepBefore`, `keepAfter`). PIXI only. |

### Light descriptor and source protocol

One function, `describeLight(source)` in `light/descriptor.js`, returns what the effects read of a light: its kind, the unit of its bulb size, the kind's state for its placeable, its hard shape, the count of door panels that cut it, its floor, its reach, its short-wall shadows, its segments, its gobo frame, and the kind's `softSpec`, `clipShape`, `pool` and `potential`. Position and radius are Foundry's own accessors on the source, with `sourceRadius` in `host/lights.js`.

Each kind registers one definition with `registerKind` and fills one declared object on the source, `source.penumbra`, with a fixed set of fields. This replaced the expando names and the class-name pattern match in `soft-shadows.js`. A kind that omits a required field fails at registration with a message naming the field.

### Services between effects

The shadow mask is a real product that the light layer, Bounce, Volumetrics and the gobos consume. Soft Shadows provides it as a service with a declared interface in `light/mask-service.js`: `isSoft`, `bulbOf`, `shadowTintOf`, `litTest` and `maskOf`. A consumer calls `maskService()` and receives either the provider or the declared fallback, which states the behaviour with Soft Shadows off.

The service answers in two forms, both from the data the mask is drawn from:

- `maskOf(source)` hands out the texture (`{ texture, rect, darkness }`) as the light's own layers read it. A shader decodes a texel with `MASK_DECODE_GLSL` (`core/soft-geometry.js`). Volumetrics shades a lamp's and a directional light's air by it.
- `litTest(source)` returns `(x, y[, z]) → 0 to 1`, the share of the bulb a point sees, or null for a light with no mask. It runs on the CPU from `litShare` (`core/soft-geometry.js`), over the wall graphs and the light's place in them that `updateMask` keeps as `maskParts`. On the floor it equals `maskVisibility`, the mask's CPU reference. Bounce takes a lamp's lit cells from it, and Soft Shadows' own rules take a light's short-wall shadows from it.

`onMaskDrawn(listener)` calls `listener(source)` after each draw of a mask and returns a function that ends the subscription. No effect outside Soft Shadows uses it yet; inside, `mask.js` raises `updated`, `drawn` and `released`, and `index.js` subscribes the debug sprite and the soft vision mesh to them.

**Vision and detection** stay on their own shapes. Three shapes serve them today: the lit shape Foundry draws and sees over (the whole circle), the detection shape (`detectShape`: the union of nine of Foundry's sweeps, from the centre and eight points on the bulb's rim), and the soft vision mesh (the detection shape pulled in off walls, drawn into Foundry's vision with the mask's amount). Moving them onto the mask takes four pieces of work:

1. Detection asks `litTest` alone. `testInsideLight` stops swapping in `detectShape` and asks whether the share at the point passes the threshold. The nine sweeps, their throttle and `detectCache` go. Today's rule counts any sight of the bulb as lit, and `litTest` gives a share, so the threshold needs a ruling (see `SHADOW_SHARE`, 2% today for short walls).
2. Soft vision draws the mask over the light's whole rect. The mesh then needs no polygon, no inset (`visionInset`) and no nudge (`visionNudge`); both exist because the polygon and the mask disagree by a texel at walls. The check: a token must see nothing through a wall that the mask shades to zero, at the mask's coarsest texel (2 scene px at Quality 1 to 4).
3. Limited walls. The mask halves the light past one Limited wall, and Foundry's sweep passes the first one whole. Detection through the mask needs the rule stated for a Limited wall.
4. Lights that provide vision keep Foundry's cut-out, which is a hard shape by Foundry's design. They stay as they are.

Piece 1 is a change to what the rules count as lit and needs the two users' agreement. Pieces 2 and 3 need a check scene in Foundry. None is scheduled.

**Another module's shade of a light.** Wall Murals darkens a light by its own texture, and its source is not at hand. The seam is `provideShade(id, shadeOf)` and `shadesOf(source)` in `light/mask-service.js`: a module registers a function that answers null or `{ texture, rect, format }` for a source, with `rect` in scene px as `maskOf`'s and `format` a name the module sets for its texel layout. `shadesOf` lists every registered module's answer under its id. No effect reads a shade yet, and Penumbra's API does not offer `provideShade` yet. Two things wait for Wall Murals' source: the format an effect decodes, and a name to hear its redraws by. `NOTES.md` (0.37.0) records the old overlay's reading of `shadowMaskFor`; that reading went with the overlay in 0.50.45.

Shape finishing is a step of the light layer (`light/shape-finish.js`), and the wall and edge services live in `host/`. `softHooks` is gone.

### Feature contract

Every part that installs itself exports one object, made by `defineFeature` (`host/feature.js`):

```js
export const feature = defineFeature({
  id: "softShadows",
  toggle: "softShadows.enabled",   // omitted for parts that always run
  api: {},                         // names for the top of the API, there from init
  registerSettings() {},
  init(host) {},
  ready() {},                      // an object answered here is the part's API, under its id
  isActive() {},
  diagnose() {},
});
```

`defineFeature` throws for a member the contract lacks or one of the wrong type, and fills the members a part leaves out: a part with no `isActive` counts as active once its `init` has returned.

`penumbra.js` holds the ordered list of these objects and nothing else: 26 parts. `host/start.js` runs the list. At Foundry's init every part registers its settings, then every part whose switch is on installs itself, both in the list's order. At ready each running part gives its API. A part that throws is reported, named in `api.status()`, and shown to the GM; the parts after it start.

The list's order is the order of every chain, because wraps, listeners, disposers and frame work all run in the order they were added. The first part to wrap a method is that method's outermost handler. `test/unit/entry-cases.js` snapshots each chain, so a change of the list's order shows as a changed snapshot.

`init` receives the host services (`host/index.js`): `wrap`, `on`, `once`, `onLightEvent`, `onTearDown`, `everyFrame`, `nextFrame`, `onWallsChanged`, `onDefaultWallHeightChanged`, `setting`, `debugOn`, `liveSwitch`, and `diagnose(id)`, which asks a listed part for its diagnosis. A part installs through this argument. What it asks while it runs (a setting, a flag, a frame for one piece of work) stays an import.

### Internal shape of the large effects

```
effects/soft-shadows/
  index.js        settings, init, hooks, the API's functions
  state.js        the feature's key, switches and counters
  config.js       a light's settings, the live preview, whether a light is softened
  spec.js         softSpec, view fitting, the mask's size
  walls.js        the wall readers, the wall, room and moving-wall caches
  mask.js         updateMask, draw queue, handover
  mask-shader.js  the mask patch and its uniforms
  detection.js    lit shape, detection shape, the lit test, testInsideLight
  vision.js       soft vision edge, revealEyes
  overlays.js     bulb rings, visualize, debug sprites
  diagnose.js
  service.js      what the mask service answers

effects/bounce/
  index.js        the feature object, settings, the events that ask for a plan
  state.js        the running flag, the log, the plan's state
  config.js       a light's and a scene's Bounce settings
  scheduling.js   the wait before a plan, walls settling
  emitters.js     the lights that bounce and what each emits
  areas.js        the walls areas are cut at, the reach texture
  plan.js         one plan: areas, lit ground, lifts, tints, door glows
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
6. The panel kit is imported only under `ui/`, apart from `fx.js`, which holds its image maths and GLSL and no UI.
7. Wall Profile's id appears only in `host/heights.js`.
8. No import cycles.
9. A ticker is reached only in `host/schedule.js`.
10. A render texture is made only in `host/gpu.js`.

The test starts with a list of the current breaches and fails when the list grows. Each step in Part 4 shortens it.

### Testing under the target design

Effects receive the host services as an argument to `init`. A test passes a small fake host (`test/unit/fake-host.js`) in place of the global stubs; it records what a part installs, and the test runs those pieces by hand. The pure core and the render tier keep their present form.

## Part 4: Gap and sequence

Each step leaves the module releasable with all tests passing. The order puts the shared services first, because splitting the large files before moving their services out would spread the hub across more files.

### Progress

Recorded 2026-12-20 at `c1422c4`; part 3e added at `836a7a1`; step 7 added 2026-12-21.

- Steps 0, 0a, 0b and 1 are done (`bfcb17b`, `85c3370`, `77c2d08`, `d6f42e2`).
- Step 3 is done but for part 3c. Part 3e landed: `host/heights.js` calls Wall Profile's API directly and `scripts/compat/` is gone. `host/heights.js` landed in `9b34f4b` with the edge-bounds contract (`../wall-profile/docs/plans/edge-bounds-contract.md`), ahead of step 2. `host/edge-clock.js` followed, and the `softHooks` slots `wallBounds` and `edgesMovedAt` are gone. Dependency rule 7 counts the id as a string in each file and has no breaches. The checks panel moved to foundry-test's guided-test module on 2026-12-20; a check scene's report reads Wall Profile's version itself.
- Step 4 has its first characterisation tests: the doorway edges a directional light keeps and drops, in `test/unit/soft-heights.test.js` (`3041aa0`).
- Step 4's first half is done: `test/unit/occluders.test.js` pins the eight wall readers that remain on one scene, `test/unit/occluders-scene.js`. They are `lightEdges` with `edgesToSegments`, `roomSegments`, `heightBlockers` and `wallReport` in `soft-shadows.js`, `collectSegments` in `directional.js`, `lightWalls` and `areaWalls` in `bounce.js`, and `spotWalls` in `volumes.js`. - Step 4 is done. `host/occluders.js` exports `occluders(edges, options)`, `isOpenDoor`, `isSceneBound` and `shinesThrough`, and the eight readers call it. The segment is `{ id, ax, ay, bx, by, bottom, top, limited, oneWay, role, edge }`: ends in px, bounds in scene units. The options, one per rule on which the readers differ: `level`, `floor`, `chosenBy` (`sweep` or `level`), `bounds` (`inner`), `senses` (`light`, `any`, `normal`, `every`), `oneWay` (`mark`, `drop`, `{ from }`, `{ toward }`), `lightEdges` (`all`, `standing`, `tall`, `none`), `lightEdgesOnly`, `heights`, `cover` (`{ z, keep }`), `within`, `onHeightError`. Eight differences were ruled drift on 2026-12-20 and unified, one commit each (`26bbf3b` to `ec75d16`): an open door stops no beam and casts nothing on the fallback paths; Bounce tests a one-way wall's side for a directional light; a piece or lintel has Wall Profile's bounds (`edgeBounds` in `host/heights.js`); a darkness edge counts only from a sweep; glass passes everywhere; one floor tolerance, `HEIGHT_EPS`; one open-door test. Kept as deliberate, each now an option at its call site: the mask's inner bounds, each reader's one-way handling, Bounce on the level in view, the range tests, the sense rules, and each reader's handling of light-only edges. Three things stay at the call sites: the mask's test for a wall in line with the bulb, the rooms' moving edges and sweep omissions, and Bounce's doorway rules in `areaWalls`. One rule found during the work and kept: Bounce counts a Limited wall as solid for a directional light's landing area. Ruled deliberate on 2026-12-20: Bounce estimates spill light, and Directional's own shape still lets light past the first Limited wall. `test/unit/occluders.test.js` pins it.
- Step 5's first half is done: `test/unit/shader-patch.test.js` pins the four injectors that remain after step 0b (`injectMask` in `core/soft-geometry.js`, `injectSpot` in `spot.js`, `projectUvs` and `injectGobo` in `projection.js`, with `projectSource` composing the last two), the four derivers (`maskShaderFor`, `spotShaderFor`, `projectedShaderFor`, `goboShaderFor`), the three draw-time swaps (Soft Shadows, the point lights' gobo, Spot) and the stack each kind of light draws with. `injectLift` went with the Rooms method. `test/render/shader-stacks.test.js` compiles and draws each kind's stack in WebGL.
- Step 5 is done. `host/shader-patch.js` exports `registerPatch`, `patchSource`, `patchedShader`, `ensurePatched`, `patchReport`, `rootShader` and `shaderSource`. A patch is `{ id, uniforms, declare, rewrite, leave }`, or `{ id, uniforms, transform }` for one that rewrites the whole source. The order is one list in that file: projection, gobo, spot, mask. A class is built from Foundry's own with every patch it carries, so the source is the same whichever feature asked first. The four patches stay with their features: the mask's text in `core/soft-geometry.js`, registered by `soft-shadows.js`; projection and gobo in `projection.js`; spot in `spot.js`. Nine differences were ruled drift on 2026-12-20 and unified, one commit each (`329a189` to `a75b50b`): one order on every route; Directional swaps at draw; the spot's patch reads the GLSL version; every patch needs the `vUvs` declaration; every refusal is recorded and warned; swaps are counted for every patch; a class records what it carries, so no patch guards on text; projection keeps no place for `bounce…` calls; the spot's default uniforms are a factory. Kept as deliberate: Spot and Directional override static `_layers` where the mask and the point lights' gobo wrap `_configureShaders`, and each patch's own content. Four things stay at the call sites for step 6: the `_configureShaders` loop (four copies), the `_layers` override (two), each feature's uniform writer, and the two `diagnose()` layer reports.
- Step 2 is done. `core/flag-schema.js` holds each key, its legacy source and its defaults, frozen; `host/flags.js` is the accessor; rule 4 has no breaches. Two options keep today's behaviour at the sites that differ: `{ legacy: false }` where a read skips the standalone module's flag (`soft-shadows.js` and `follow.js` reading `spot`, the migration's own check), and `{ removal: false }` where a change test ignores a deleted flag (four tests in `bounce.js`, one in `soft-shadows.js`). Each is a candidate to unify later. The normalisers stay in the geometry files, and the field menu keeps its own reset values for keys with no table (`shadows.mode`, `bounce.mode`, `volumes.useDefaults`).
- Step 6 is done. A light kind is one definition registered with `registerKind` (`light/kinds/base.js`): `id`, `isKind`, `patches`, `sizeUnit`, `sourceData`, `writeUniforms` and `log` are required; `shape`, `stopsAtLightEdges`, `floor`, `afterInitialize`, `softSpec`, `clipShape`, `pool` and `potential` with `potentialUniforms` are optional. A definition that lacks a required field, or holds an unknown one, throws with the kind's id and the field's name. The base builds the source class and installs the two `AmbientLight` wraps. `light/descriptor.js` keeps a kind's state per placeable in a `WeakMap` (`kindState`), one object on a source (`source.penumbra`: `kind`, `hardShape`, `cutBy`, `reach`, `segments`, `goboBase`; `lowShadows` went in step 7), and `describeLight(source)`, which every effect reads. `light/mask-service.js` declares what the light layer and the effects ask of Soft Shadows (`isSoft`, `bulbOf`, `shadowTintOf`, `lowShadowTest`) with the fallback for Soft Shadows off. `light/shape-finish.js` is the last step of every light source's `_createShapes`: the hard cut by door panels (`light/hard-cut.js`), then the finishers registered with `onShapesFinished`. `host/lights.js` gains `kindInForce`, `isGlobalLight`, `emits` and `sourceRadius`; `host/shader-patch.js` gains `layerReport`. `carrier.js` is `light/control-icon.js`. The 25 expando names on lights, the class-name match and `host/soft-hooks.js` with its eight slots are gone; Soft Shadows keeps its own record on a source under its symbol. Eight differences were ruled drift on 2026-12-20 and unified, each in its own commit with its test: a spotlight's failed uniform write reports once; a directional light writes the shader Foundry passed; a spotlight writes gobo uniforms through `setGoboUniforms`; four members with no reader are deleted; a spotlight or directional light whose feature is off is a point light to every effect; one radius, one global-light test and one emitting test; Volumetrics takes the hard shape; the hard cut runs with Soft Shadows off. Kept: Spot alone writes its uniforms and schedules its overlay after `initializeLightSource`; with Soft Shadows never started, Directional is hard, gobos stay sharp, Bounce draws no Shadow Tint and counts short-wall shadows as lit, and Exposure does not run; `maskOf` and `onMaskDrawn` wait for an effect that reads them. `describeLight` leaves out position, radius, colour, level, bulb and the gobo's tint: position and radius are Foundry's own accessors with `sourceRadius`, and no effect reads the rest from a source. Three blocks Spot and Directional duplicate stay for later steps: the feature scaffold (step 12), the conversion functions and scene-control buttons (step 9), and each kind's list of its placeables. `test/unit/light-readers-cases.js` pins what Soft Shadows, Bounce, Volumetrics and Exposure take from a point light, an elevated light, a spotlight and a directional light, with Soft Shadows started and never started.

- Step 7 is done (`d00e85b` to this commit). `scripts/soft-shadows.js` is thirteen files under `effects/soft-shadows/`, moved line for line with no change in behaviour; the plan listed seven, and `state.js`, `config.js`, `spec.js`, `walls.js`, `service.js` and `sheet.js` hold what fitted none of them. The files import one another in one direction: `state` under `config`, then `spec`, `detection`, `vision`, `mask`, `diagnose`, `index`. No difference was named as drift, so none was unified. The mask service gained `litTest` (see "Services between effects"), and four things went with it: `inPointShadow` in Soft Shadows, `inLowWallShadow` and `lowWallShadows` in Directional, the descriptor's `lowShadows` field, and Bounce's `unlitShadows` with the service's `lowShadowTest`. Two changes in behaviour follow. Bounce's light from a softened lamp stops at a moving door's panel (`test/unit/light-readers-cases.js` showed it passing first, `c1b8dff`); a cell counts as lit from half the bulb (`LIT_SHARE`). A point is in a light's short-wall shadow for the rules under 2% of the bulb (`SHADOW_SHARE`); the old tests cast one ray from the bulb's centre. Two defects that predate the step were found and fixed (`7072fe2`): a lamp rebuilt on the same walls stacked one more short-wall test on its kept detection shape each time, and a detection shape built late by the throttle carried none. Kept: Bounce's Shadow Tint reads the hard shape; Exposure still starts inside Soft Shadows' `init`, and `index.js` alone imports it; Soft Shadows' record on a source (`source[KEY]`) keeps its fields, with `maskParts` in place of `lowWalls`.

  The step 6 items, settled 2026-12-21:
  - Frame cost of the masked air, measured in headless Chromium on Metal (Apple M4 Pro, 1600 × 1000, Quality auto) in the hall of 40 lamps, each given mist. One frame, drawn and read back, took 8.9 ms at rest and 8.6 ms while panning with the air, against 9.2 and 8.2 ms without it. At `f70b9fb` the same frames took 10.6 and 10.5 ms with the air, 10.5 and 10.3 ms without. The air over the whole circle costs under the run-to-run spread of half a millisecond, so the air shader has no early exit. Bounce's plan for the same hall takes 8.1 ms, of which the lit cells take 1.6 ms (0.4 ms at `f70b9fb`).
  - A directional light's masked air was looked at in the same headless Foundry: the mist fills the lit ground, thins across each soft edge and leaves the two pillars' shadows clear. The Lights and shadows test has a check for it.
  - The floor lamp's stepped shadow edge. A lamp's mask is drawn at `maskTexel` scene px a texel (2 at Quality 1 to 4, 1 at Quality 5) whatever the zoom; only a directional light's mask follows the view. The lamp north of the door has a 640 × 640 mask over 1,200 px, so at 2× zoom a texel covers 3.75 screen px. Beside the panel the penumbra is narrower than a texel, and the stored edge shows its steps. No fix is made; a fix is a mask density that follows the zoom for lamps, at the cost of redraws on zoom.
  - `test/e2e/check-scene.spec.js` passes.

  Still open from step 6: a pf2e scene with rules-based vision should leave the global light out of Exposure and Bounce (no check scene covers it); `spotIntensity` in `spot.js` has its one caller in `test/render/spot-shader.test.js` and can move there; seven test files repeat `penumbra.js`'s startup by hand until step 12; the characterisation scene in `test/unit/light-readers-cases.js` has one door panel and no wall. A missing `ClipperLib` produces one report (`light.hardCut`) where the cut returned the shape uncut; the release notes for 0.56.0 say so.

  The C2 audit of `git diff 8e0a49a HEAD -- scripts` found no critical point. Three local points are fixed: `addEdge` and `addOcclusion` with six arguments each, `litShare` and `sealedOut` with ten and eleven branches, and `provideShade` with nine. Deferred, each to the step that owns it: `mask.js` calls into `overlays.js` and `vision.js` after a draw (step 8's events); `state.js` holds two switches every file reads (step 12); thirty-odd fields of `source[KEY]` are written by three files; `litTest` sits in `detection.js` and belongs with the mask once detection asks it alone.

  | File | Before step 7 | Now |
  |---|---|---|
  | `soft-shadows.js` | 1.38 | split |
  | `effects/soft-shadows/mask.js` | — | 4.47 |
  | `effects/soft-shadows/vision.js` | — | 5.52 |
  | `effects/soft-shadows/overlays.js` | — | 6.13 |
  | `effects/soft-shadows/walls.js` | — | 6.88 |
  | `effects/soft-shadows/detection.js` | — | 6.98 |
  | `effects/soft-shadows/mask-shader.js` | — | 7.58 |
  | `effects/soft-shadows/diagnose.js` | — | 7.72 |
  | `effects/soft-shadows/index.js` | — | 7.84 |
  | `effects/soft-shadows/config.js` | — | 8.55 |
  | `effects/soft-shadows/spec.js` | — | 8.79 |
  | `effects/soft-shadows/sheet.js` | — | 8.82 |
  | `effects/soft-shadows/service.js` | — | 9.38 |
  | `effects/soft-shadows/state.js` | — | 10 |
  | `bounce.js` | 2.80 | 2.82 |
  | `directional.js` | 5.08 | 5.55 |
  | `core/soft-geometry.js` | 3.77 | 3.92 |
  | `volumes.js` | 2.04 | 2.04 |
  | `light-config.js` | 2.22 | 2.22 |
  | `penumbra.js` | 9.10 | 9.10 |
  | `light/mask-service.js` | 10 | 10 |
  | `light/descriptor.js` | 10 | 10 |

- Step 8 is done (`b38684e` onward; the drift ruling and what followed it are at the end of this list). Three host services hold what 57 hook listeners, 11 teardown listeners and 12 ticker sites did, and each move kept the calling order. The differences found were listed for Mark's ruling and unified after it, as the later entry records.

  What the step found, in the order Foundry called it (the plan counted 11, 10 and 7):

  | `updateAmbientLight` subscriber | File | What it does |
  |---|---|---|
  | `softShadows.settings` | `effects/soft-shadows/index.js` | Rebuilds the lights when the shadows flag changed (also on `updateToken`). |
  | `spot.changed` | `spot.js` | Renames the target after its spotlight, rebuilds the spotlight when its flag changed, re-aims when a spotlight or target moved. |
  | `spot.sweeps` | `spot.js` | Starts or stops the sweep. |
  | `directional.changed` | `directional.js` | Rebuilds the light when its flag changed and starts or stops the orbit. |
  | `volumes.changed` | `volumes.js` | Looks its lights over next frame and rebuilds a light's air by what changed. |
  | `bounce.changed` | `bounce.js` | Plans again, unless only a gobo's look changed. |
  | `motion.lights` | `motion.js` | Starts or stops the rebuilds of moving lights (after a 0 ms timer) and watches a storm. |
  | `live.saved` | `live.js` | Drops the live values the update has now saved. |
  | `follow.moved` | `follow.js` | Keeps or asks about a linked light's offset after a move by hand. |
  | `gobo.settings` | `gobo.js` | Refreshes the gobo when its flag changed. |
  | `lightConfig.saved` | `light-config.js` | Copies the change into an open sheet's snapshot. |

  The other 16 hooks (`preUpdate`, `create`, `delete`, `draw`, `refresh`, `destroy` and `control` of lights; `create`, `update`, `delete`, `draw`, `refresh` and `destroy` of tokens; `create`, `update` and `delete` of walls) carry 46 more subscribers. `lightEventSubscribers()` lists them all, and `test/unit/__snapshots__/entry.test.js.snap` holds the list.

  | Teardown disposer | File | What it lets go |
  |---|---|---|
  | `edgeClock` | `host/edge-clock.js` | The wall epoch moves on; the moving-edge record empties. |
  | `exposure` | `exposure.js` | The exposure pass. |
  | `softShadows.rings` | `effects/soft-shadows/index.js` | Bulb rings and masks in handover. |
  | `softShadows.caches` | `effects/soft-shadows/index.js` | Visualize, the view refit, queued mask draws, wall caches, debug sprites, soft vision. |
  | `spot.aim` | `spot.js` | Live target positions, drag state, the overlay, the sweep. |
  | `spot.placement` | `spot.js` | A placement in progress. |
  | `directional.orbit` | `directional.js` | The orbit and its last rotations. |
  | `volumes` | `volumes.js` | Every light's air, the root container, live overrides. |
  | `bounce` | `bounce.js` | The lifts, a pending plan, the simple plan's state. |
  | `live` | `live.js` | Live values and their timers. |
  | `gobo` | `gobo.js` | Animated gobos and their clocks. |

  | Slot (ticker, priority) | Work, in order | Before the step |
  |---|---|---|
  | `sharedFirst` (PIXI shared, 25) | `gobo.animate` | `gobo.js`, permanent |
  | `sharedLast` (PIXI shared, −24) | `lightIcons.dragCopies` | `light/control-icon.js`, permanent |
  | `early` (canvas, 25) | Delayed work come due: `softShadows.viewRefit` (100 ms), `bounce.plan`, `bounce.wallsSettled` | Three `setTimeout`s |
  | `update` (canvas, 0) | `spot.sweep`, `directional.orbit`, `volumes.air`, `motion.lights`, then work asked for once: `spot.reaim`, `spot.overlay`, `softShadows.visualize` | Four callbacks added and removed as needed; three `addOnce` sites |
  | `draw` (canvas, −24) | `softShadows.masks`, `exposure.place`, `bounce.lifts` | Three callbacks; Exposure's stayed on through teardown and still does |

  Four things differ from before, each a consequence of a move:
  - Delayed work runs at the start of the first frame after its delay; a timer ran it between two frames. A hidden window draws no frames, so a Bounce plan waits until it shows.
  - Work that throws in a frame is reported once (`api.status().failures`) and the frame goes on. Before, the throw stopped PIXI's ticker.
  - The draw slot's order is fixed: masks, Exposure, Bounce. Before, it turned on whether a mask was queued ahead of `canvasReady`.
  - A released mask's debug sprite is destroyed ahead of the mask's texture.

  The step 7 items:
  - Item 10: `mask.js` imports neither `overlays.js` nor `vision.js`. The mask service has `onMaskDrawn`.
  - Item 15: `test/e2e/frame-cost.spec.js` runs with `PENUMBRA_FRAME_COST=1`. It switches every feature on, builds the Lights and shadows test's hall scene, gives its 40 lamps mist and times 300 frames drawn and read back at rest, panning and zooming. `PENUMBRA_FRAME_COST_ZOOM` sets the zoom. It feeds the ticker a clock of 20 ms a frame, since Foundry's frame cap drops a faster update, and launches Chromium on Metal; without that flag a frame takes 0.7 s in software.
  - Item 5: a lamp's or spotlight's mask follows the zoom, and it stays. The texel is a screen pixel at the zoom the mask was drawn for, between 0.25 scene px and `maskTexel`, with the side capped by `softMask`. A mask in view is redrawn once the zoom has moved 1.3× from its own. Mean ms a frame, before to after (Apple M4 Pro, 1600 × 1000, Quality auto):

    | Zoom | At rest | Panning | Zooming | Mask draws while zooming |
    |---|---|---|---|---|
    | 0.7× | 5.23 → 5.28 | 5.61 → 5.72 | 6.29 → 6.94 | 0 → 341 in 300 frames |
    | 2× | 7.91 → 7.90 | 8.18 → 8.32 | 8.17 → 8.87 | 0 → 265 |

    The lamp north of the door goes from a 640 × 640 mask (2 px a texel, 4 screen px at 2×) to 1920 × 1920 (0.625 px), and the steps on the jamb's shadow edge are gone in a screenshot of the headless Foundry. That mask takes nine times the texture memory while the view is zoomed in. Run-to-run spread is 0.2 ms.

  Open from step 7, each waiting for Mark's ruling: the share of the bulb that counts as shadow for the rules (`SHADOW_SHARE`, 2%; recommendation: keep); Bounce's threshold (`LIT_SHARE`, 0.5; keep); Shadow Tint's lit ground on `lampLitCells` (move it in step 10); vision and detection on the mask (decide after step 12). Still standing: the Wall Murals seam is unread and needs Jar's answers on the texel layout, the redraw signal and who patches the light shader; Exposure starts inside Soft Shadows' `init` until step 12; Soft Shadows' record on a source keeps its shape until detection moves onto the mask; the characterisation scene gets its wall at the start of step 10; `NOTES.md` keeps its dated mentions of `soft-shadows.js`; a pf2e scene with rules-based vision and a look by eye in a live browser are not made.

  The C2 audit of `git diff b38684e^ HEAD -- scripts tools` found no critical or major point. Three local points are fixed: `runSlot` tested which slot it ran, `mask.js` chose a texel by `followView`, and the three new files carried header comments. Left for later steps: the handle a feature gets from `everyFrame` is assigned in its `init`, so a call ahead of `init` throws (step 12's feature list sets the order); the draw slot's order follows registration order across three files; `later` takes an id as a label only, where `nextFrame` drops a second request under one id; names such as `syncOrbitTicker`, `state.timer` and the report keys `orbitTicker` and `tickerRunning` outlive the ticker.

  Code Health, regression check only:

  | File | Before step 8 | Now |
  |---|---|---|
  | `host/light-events.js`, `host/lifetime.js`, `host/schedule.js` | — | 10 |
  | `effects/soft-shadows/mask.js` | 4.47 | 4.52 |
  | `effects/soft-shadows/index.js` | 7.84 | 7.84 |
  | `effects/soft-shadows/overlays.js` | 6.13 | 6.13 |
  | `effects/soft-shadows/vision.js` | 5.52 | 5.52 |
  | `effects/soft-shadows/spec.js` | 8.79 | 8.79 |
  | `effects/soft-shadows/service.js` | 9.38 | 9.38 |
  | `bounce.js` | 2.82 | 3.04 |
  | `spot.js` | 4.46 | 4.46 |
  | `directional.js` | 5.55 | 5.71 |
  | `volumes.js` | 2.04 | 2.04 |
  | `motion.js` | 9.09 | 9.09 |
  | `exposure.js` | 6.48 | 6.64 |
  | `gobo.js` | 2.58 | 2.61 |
  | `follow.js` | 5.27 | 5.27 |
  | `light/control-icon.js` | 6.30 | 6.54 |

- The performance panel (2026-12-21, after step 8). `host/schedule.js` times each frame and each piece of work while `measureFrames(true)` holds, and `frameReading()` hands out the figures. `ui/perf-panel.js` is the first file under `ui/`: `perfView` turns a reading into the panel's figures, labels and tooltips, and `openPerfPanel` shows them in an `ApplicationV2` window from `api.perf.open()` or the button under Debug mode. Soft Shadows adds `perfReading()` (mask draws, texture bytes, wall caches). `test/e2e/perf-panel.spec.js` opens it in the test Foundry. `smoke.spec.js` now waits for the first canvas before it switches scenes; it failed whenever the test world's first scene was still loading.

- Mask density on screen (2026-12-21, after Mark asked about texture memory). Item 5's first rule only made a mask finer on zoom-in: the check scene's masks grew from 29 MB to 76 MB at 1× and 258 MB at 2×, since at 1× a texel had become a screen pixel where Quality asks for two. The rule is now `maskTexel` in screen px (CSS px, so a dense display costs no more) at every zoom, between 0.25 and 8 scene px, with a lamp out of view never finer than at zoom 1. Measured as before, with mask memory from `perfReading()`:

  | Zoom | Mask memory: fixed 2 px, first rule, now | At rest, ms: first rule → now | Zooming, ms |
  |---|---|---|---|
  | 0.45× | 29 MB, 29 MB, 12 MB | 6.09 → 5.24 | 6.44 → 6.34 |
  | 0.7× | 29 MB, 40 MB, 17 MB | 5.79 → 5.72 | 7.40 → 7.55 |
  | 1× | 29 MB, 76 MB, 29 MB | 6.68 → 6.65 | 8.11 → 8.12 |
  | 2× | 29 MB, 258 MB, 64 MB | 7.35 → 8.21 | 8.66 → 8.79 |

  At 2× the door lamp's mask is 1216 × 1216 at 1 px a texel, two screen px, which is the look zoom 1 always had; the steps on the jamb's edge are gone in the screenshot. Panning at 2× now redraws the lamps that come into view (60 draws in 300 frames, 7.97 → 8.60 ms). While the zoom swings up to 4× the masks reach 89 MB.

- The mask budget (2026-12-21). `quality().maskBudgetMB` is 32, 32, 64, 64 and 128 MB for Quality 1 to 5. `maskBudget()` in `effects/soft-shadows/spec.js` sums what the lamps' masks would take at the density the view asks (4 bytes a texel, 8 for a lamp that keeps a static copy) and `texelFactor` (`core/soft-geometry.js`) grows every texel by the root of the excess. A mask is redrawn once its texel is 1.3× off, so the masks can stand over the budget by that slack. In the check scene at Quality 4: 64 MB at 2× with the factor at 1; 64 MB while the zoom swings to 4×, where it reached 89 MB; 70 MB at 4× with the factor at 1.19. Frame cost with the budget at 2×, measured later the same day: 8.34 ms at rest, 8.74 ms panning, 9.38 ms while the zoom changes, against 8.21, 8.60 and 8.79 ms without it; at 1× the three are as before. Open: the static copy for lamps that need none, and a two-channel mask format; each would halve a lamp's cost.

- Drift unified after Mark's ruling (2026-12-21), a commit each: a removed flag counts as a changed one in every feature (item 1); Exposure's frame work stops at teardown (item 11); `gobo.animate` runs in the `update` slot and `lightIcons.dragCopies` in the `draw` slot, and the two slots on PIXI's shared ticker are gone, so the table above has three slots (item 13). Motion's 0 ms timers became one `motion.recount` in the next frame (item 7). Disposers `interaction`, `motion` and `follow` joined the teardown order, and Bounce's clears `dirLitCache` (item 10); Follow's timers, the storm warning's once-a-session marks and the sheet sessions stay, since clearing them would lose a document write, a once-a-session warning or an open sheet's revert. `flatChange` flattens an update once for every subscriber (item 3). `rebuildLight` rebuilds a light once in an event, and Soft Shadows' `rebuildSourcesOf` rebuilds the changed light's own sources in the next frame's `early` slot, ahead of Foundry's perception, where it had Foundry rebuild every light (item 2): `frame-cost.spec.js` gained a phase that changes one hall lamp's bulb each frame, 99 ms a frame before and 33 ms after. Item 6 (Spot's paired listeners) waits for step 10's split of `spot.js`. Code Health after the drift commits, against the table above: no file lower except `effects/soft-shadows/mask.js`, 4.52 to 4.51 (one line that clears a timer); `volumes.js` 2.04 to 2.08.

- Step 8 closed (2026-12-21). Mark took every remaining recommendation; `docs/step-8-follow-up.md` is deleted and what stands of it is here.
  - Done: Spot's two update listeners are one (the delete pair stays apart: `spot.target` hears every scene, `spot.sweeps` the viewed one). The four resets repeated at `canvasReady` (Spot, Directional, Exposure, Volumetrics) carry a comment naming the failed draw that skips `canvasTearDown`.
  - Left as they are, by decision: the `penumbraSheet` option read by Motion, the light sheet and Follow; each feature's own reading of `refreshToken`; two disposers each for Soft Shadows and Spot; delayed work waiting for a frame in a hidden window.
  - For step 12: a feature's schedule handle is assigned in its `init`, so a call ahead of `init` throws; the ordered feature list fixes the start order.
  - Known and accepted: a light whose spot and shadow flags change in one update is rebuilt by Spot at once and by Soft Shadows in the next frame.
  - A lamp keeps a static copy of its mask only while it has moving walls (a door swinging); `mask.js` already destroyed it otherwise, so there was nothing to save there. A two-channel mask format would halve mask memory and touches every mask shader and the decoder: a future performance enhancement, outside this sequence. The budget's figures (32, 64, 128 MB) are untested on Jar's machine.
  - Owed by eye in a live browser, none done: zooming over the forty lamps, dragging a shadow slider on a light's sheet, dragging a spotlight (the first-frame radius circle), a moving gobo, and the performance panel.
  - The step 6 check's test world switch for Soft Shadows is on again; `frame-cost.spec.js` still switches every feature on and restores what it found.

- Step 9 is done (2026-12-21, `4132431` onward). The UI is under `scripts/ui/`.
  - Moved, markup and field names unchanged: `panel`, `light-config`, `scene-config`, `field-menu`, `presets`, `macros`, `live-colors` and `gobo-preview` into `ui/`; each feature's sheet section into `ui/sections/` (`soft-shadows`, `spot`, `directional`, `bounce`, `volumes`, `follow`, `gobo`); the two Add tools into `ui/scene-controls.js`. `effects/soft-shadows/sheet.js` is `ui/sections/soft-shadows.js`, so Soft Shadows has twelve files. `test/render/sheet-markup.test.js` pins every sheet, token sheet, scene row, gobo row set and tool in 47 snapshot files; `test/render/light-sheet-page.mjs` holds the page both sheet tests open.
  - `volumes.js` keeps the frame's reading of open sheets with no DOM: the tab hands each sheet to `sheetOpened` as `{ open, look, core }` and `pollSheets` calls those in its old order. `follow.js` keeps the menu a moved light opens, since it lists choices and takes the kit's menu by injection.
  - The light sheet's `init` installs what the sections need while their feature runs: the Token sheet's section, the Volumetrics tab, the Gobo preview panel's rows. `penumbra.js` installs the Add tools after the features start, one hook for each kind that is active.
  - Breach lists: `layers`, `cycles` and `panelKit` are empty. `gobo.js` imports neither the kit nor `gobo-preview`. Rule 6 exempts the kit's `fx.js` and names the file a breach imports.
  - Behaviour changed, a commit and a test each: gobos take a light's kind from `kindInForce` at four sites in `gobo.js` (the plan named two; Tile and Scale in `goboConfig` are the others); the UI reads `kindInForce` too (the Gobo preview panel and card, two field defaults, the Volumetrics tab), which also stops the tab being rebuilt on each render for a flagged light whose feature is off. `effectiveKind` in `light-config.js` is `kindInForce` plus one rule: with Spotlights off a target's sheet is an ordinary light's. Presets and "apply to selected lights" keep the flagged kind, since they write flags.
  - Mark's ruling on the differences between the sections (2026-12-21). Unified: the kind read; the nav entry of the Volumetrics and Gobo tabs (`ui/tab-nav.js`); `esc` (the kit's `escapeHtml`) and Bounce's `given`. Moved to the kit as 1.11.0: the Volumetrics tab's row, slider and colour field (`kit.form`), with the task of reconciling them with `ui.row`, and Soft Shadows' tint field with `form.color`, in the kit's README under Open. Left as they are: the two Add tools' gestures (both report a failed create; the list said only Directional's did, which was wrong), the conversions between kinds, each section's hidden fields.
  - The three live previews are drift and stay for now: the sheet's live session (0.3.3) handles every named field, Soft Shadows' overlay (0.1.0) and Volumetrics' per-frame poll (0.4.0) predate or arrived beside it and run as well. The overlay is the Token sheet's only preview. Unifying them is its own piece of work, with a frame-cost measure and a browser check.
  - Code Health, regression check only, none found: `volumes.js` 2.04 to 2.47, `gobo.js` 2.61 to 2.80, `follow.js` 5.27 to 5.54, `ui/light-config.js` 2.22 to 2.27; `spot.js` 4.46, `directional.js` 5.71, `bounce.js` 3.04 and `penumbra.js` 9.10 unchanged. New files: `ui/sections/volumes.js` 7.32, `gobo.js` 8.50, `soft-shadows.js` 8.87 (8.82 as `sheet.js`), `follow.js` 9.38, `bounce.js`, `spot.js`, `directional.js` and `ui/scene-controls.js` 10; `ui/gobo-preview.js` 5.62 and `ui/field-menu.js` 7.37, first scored here.
  - Open questions moved to a follow-up document when step 10 closed; `docs/step-12-follow-up.md` holds them now.
- Step 10 is done (2026-12-21, `b43c50f` onward).
  - `bounce.js` (885 lines) is `effects/bounce/`: `index.js`, `state.js`, `config.js`, `scheduling.js`, `emitters.js`, `areas.js`, `plan.js`, `draw.js`, `rules.js`. The plan named five files; `state`, `config`, `scheduling` and `plan` hold what would otherwise make the five import each other in a ring. `bounce-simple.js` (768 lines) is `core/bounce-simple.js` (areas, grid, reach, plans, curves, tint, doors) and `core/bounce-mesh.js` (triangles, easing, the three shader sources). Both are pure: Clipper and earcut are passed in.
  - The move is line for line. A multiset comparison of the old and new lines differs in imports, two banner comments and three seams: `setPlanner(rebuild)`, since the scheduler sits below the plan it runs; `setActive` and `setDebug`, since an imported binding cannot be assigned; `simpleBuffers` and `grownPolys` take Clipper as an argument. A dead constant `L` went.
  - Shared variables and their owners. `state.js`: `active`, `debug`, `simpleState` (written by `plan.js` and `draw.js`, read by `rules.js`, `areas.js`, `scheduling.js`). `scheduling.js`: `state` (`timer`, `timerGap`, `last`, `movingUntil`, `settleTimer`), written there alone since the close-out. `emitters.js`: `dirLitCache`, cleared by `index.js` at teardown.
  - `describeLight` has `direction` (`{ rotation, toLight, altitude }`) and `beam` (`{ target, lamp, frameHeight, inner, outer, dropoff }`), each from an optional function of the same name on the kind's definition. `aimOf(light)` gives the two for a placeable with no source, and `borrowKindStates` hands a drag's stand-in its light's states. No file under `effects/`, `volumes.js` or `exposure.js` calls `kindState`; `test/unit/descriptor.test.js` holds that. Bounce took a directional light's state at three sites and Volumetrics a spotlight's or directional light's at five.
  - Pinned before the move: the characterisation scene has a wall (`wall.long`, slanted so a directional light's share changes), `test/unit/bounce-mock.test.js` has eight tests of when Bounce plans, and `test/unit/light-readers-cases.js` snapshots where each light points.
  - Behaviour changed, a commit and a test each. Shadow Tint takes a lamp's lit ground from `lampLitCells` (note 3; forty tinted lamps plan in 3.5 ms where they took 3.2). `refresh` cancels the waiting plan: since step 8 it called `clearTimeout` on a `host/schedule.js` handle, which did nothing. A light dimmed below Brightness 0.5 dims its air by `filterLevel` (note 11). Notes 9 and 10 record two behaviours found and kept: the ring a strong tint draws at the edge of a lamp's reach, and a tinted shadow whose floor shows while a token on it stays hidden.
  - Differences found, with the history that settles each. Reason: Bounce plans on a timer and Volumetrics compares a key each frame (a plan costs milliseconds, a key a string compare); Bounce reads `describeLight(source)` and Volumetrics `aimOf(light)` (its drag stand-ins have no source); the seeing mesh draws every entry while the lit rule honours Dim light (0.51.10, `7ed944e`, changed `see` to `dim` on purpose; two comments still said otherwise and are corrected). Drift, fixed: the `clearTimeout` above (`07bf30a`); Volumetrics never read Brightness (no commit ever added it, while Bounce gained it in 0.50.11 and gobos in 0.50.13). Drift, unified after Mark's ruling (2026-12-21: duplication is consolidated wherever it is found): Bounce and Shadow Tint share one list of the canvas's lights (`lightsByKey`; Shadow Tint's was a copy from 0.52.0); `airColor` is in `core/light-color.js`; `brightnessGain` reads Brightness through `luminosityOf`; Volumetrics takes a directional light's angle and a spotlight's target from the descriptor alone, dropping the routes through Directional's API (0.4.0) and the spot flag, and a light the descriptor cannot aim draws no air; the mesh's unused "players see this" value is gone. The two colour readers remain, since they differ in reading an open sheet, which is the live-preview work. `SIMPLE_FRAG` and `SIMPLE_SEE_FRAG` share about 75 lines, which is step 11's GLSL library.
  - Breach lists: `layers`, `cycles`, `coreGlobals` and `panelKit` are empty. `parts` holds `effects/soft-shadows/index.js -> exposure.js` alone. `bounce.js` and `bounce-simple.js` are out of `PLANNED`.
  - Frame cost, hall of 40 lamps, mean ms, before and after (three runs, the machine under load from other sessions both times): rest 5.27 and 5.19 to 5.26; pan 5.80 and 5.98 to 6.03; zoom 6.85 and 6.83 to 7.17; flags 11.6 and 11.7 to 13.8. Rest and zoom are level. Pan reads 0.2 ms higher, within what the load moved between runs. Measured again on a quiet machine on 2026-12-22: 6.0 before and after.
  - Code Health. `bounce.js` 3.04 became `index.js` 7.78, `plan.js` 7.86, `emitters.js` 7.10, `draw.js` 6.49, `areas.js` 8.83, `rules.js` 8.67, `config.js` 9.09, `scheduling.js` and `state.js` 10. `bounce-simple.js` 4.87 became `core/bounce-simple.js` 5.20 and `core/bounce-mesh.js` 9.28. The 1.57 hotspot the plan names is gone: Bounce's lowest file scores 5.20, and the 127-line `rebuildSimple` in `plan.js` is what remains of it. Regression check, none found: `volumes.js` 2.47 to 2.52, `spot.js` 4.46, `directional.js` 5.71, `light/descriptor.js` 10, `penumbra.js` 9.10.
  - One C2 audit of the step's diff: no critical or major finding in the new seams. Fixed: teardown reached into the scheduler's state (now `cancelPending` resets it), an unused `ppu` in `plan.js`. Its duplication findings are the five unified above. Noted: `aimOf` builds two small objects on each call, and `changeKey` calls it for each light each frame; the frame cost shows no sign of it.
  - Step 9's questions: step 10 acted on none. Bounce's hidden `override` field moved untouched into `config.js`. The two colour readers touch the live-preview question, so `airColor` alone moved.
  - Open questions moved to a follow-up document when step 11 closed; `docs/step-12-follow-up.md` holds them now.
  - After step 10 (2026-12-21, `f70421b` to `ff82f5b`). The guided tests run under token vision: every scene has a Player POV token that each check selects, since a GM with no token selected skips Foundry's vision layer, where Soft Shadows' vision edge, Bounce's seen shade and Volumetrics' sight cut draw. Test scenes set fog exploration by `fog.mode`. The scene sheet's Bounce Strength and Spread are the light sheet's sliders and preview through `previewScene` in `effects/bounce/config.js`. foundry-test is 0.8.1: a check can carry `press` buttons for changes to the scene. Mark stepped through Penumbra – Bounce; all 20 checks passed.

- Step 11 is done (2026-12-21, `1675c82` to `9c0020a`).
  - `host/gpu.js` holds render textures (`sizedTarget`, `targetFits`, `dropTarget`), the half-float check (`halfFloatTargets`), the save and restore of the render target (`restoreTargetAfter`) and the placing of a part in a Foundry container (`keepFirst`, `keepLast`, `keepBefore`, `keepAfter`), beside `destroyOnce`. `core/glsl.js` holds `meshVert`, the vertex shader of a mesh PIXI draws in its container's coordinates. Dependency rule 10 keeps `PIXI.RenderTexture` in `host/gpu.js`; its breach list is empty.
  - Inventory before the move. Render textures, six: the mask and its base copy for moving walls (`mask.js`), a light's small air texture, the token cut and the sight texture (`volumes.js`), Exposure's sum. Creates 6, resizes 5, destroys 10. Half-float checks 1 (Exposure). Target save and restore 2 (the mask's draw queue, Exposure's pass). Hand-written placements 9 in five files. Mesh vertex shaders 5 of Part 1's nine; the other four went with `bounce-field.js` in step 0b.
  - Identical copies, unified. The five create-or-resize blocks: `resize(w, h)` and Volumetrics' `resize(w, h, true)` are one call, since true is PIXI's default. The ten destroys. Four vertex shaders (Bounce's lift and seeing meshes, Volumetrics' air, the soft vision mesh, the revealed tokens), which differed in the attributes they pass on and in the order of two uniform lines.
  - Differences kept, each with its reason. Exposure's sum has its own pixel density (half the screen's) and type (half-float where the renderer can), both fixed by PIXI when a texture is made, so `sizedTarget` takes them as options and makes a new texture when either changes. The mask's first texture can be one handed over from the light's destroyed copy (0.53.2), so `mask.js` asks `takeOverMask` before `sizedTarget`. The token cut is sized only when its key changes; the key holds the size. Exposure's vertex shader takes its varying between the two matrices (the vertex's place on the screen), which `meshVert` cannot give; a comment at the site says so. The mask's wedge and fill shaders project mask texels with one matrix and stay in `core/soft-geometry.js`. Volumetrics' sight mask is placed only when it has another parent: its parent sorts its children, and placing it each refresh would dirty the sort.
  - Differences unified, each drift. Exposure destroyed and remade its sum on every change of the screen's size (`dbe8175`, the only version of that code); it now resizes in place. The mask restored the texture bound before it with default frames, and Exposure restored texture and frames (`dbe8175`) with no check for a destroyed texture, which the mask has had since 0.1.0; `restoreTargetAfter` restores a live texture with its frames and binds the screen otherwise. Exposure asked for the float extension through three optional chains that PIXI 7 never leaves empty; `halfFloatTargets` reads them plainly. Volumetrics moved its layer and sight mask with an unconditional remove and add, and the others checked first; all check first now. A sibling missing from the container is an error in `keepBefore` and `keepAfter`, where `indexOf` gave −1 and PIXI was handed that index.
  - Pinned before the move (`1675c82`): Exposure's sum follows the screen's size at half its density, stays one texture while the screen keeps its size, and turns to a byte texture kept ÷ 8 with float off; the masks bind the screen when the texture bound before them was destroyed; Volumetrics' small textures step by 16 px and every one goes with the canvas; `test/unit/vertex-shaders.test.js` snapshots what each of the five vertex shaders declares and assigns, whatever the order. The pin of float-off caught a fault in the first draft of `sizedTarget`, which compared no type. `test/unit/gpu.test.js` (23 tests) and `test/unit/glsl.test.js` cover the two new files. `npm test` passes: 1,944 tests in 70 files.
  - Frame cost, hall of 40 lamps, mean ms. Before, three runs at a load average of 6: rest 5.33 to 5.41, pan 5.96 to 6.13, zoom 6.98 to 7.02, flags 11.98 to 12.48. After, six runs at a load average of 21 to 30 (Spotlight indexing and other sessions): rest 5.61 to 6.30, pan 6.06 to 6.48, zoom 7.03 to 7.57, flags 13.89 to 14.53. The two sets were taken under different loads and do not compare. Per frame the step adds a liveness check on each air texture and on Exposure's sum, and a second `indexOf` for a companion; it removes nothing. Measure both commits on a quiet machine (done at step 12: no cost).
  - Code Health, regression check only, none found: `exposure.js` 6.64 to 7.16, `effects/soft-shadows/mask.js` 4.63 to 4.77, `volumes.js` 2.56 to 2.59, `effects/bounce/draw.js` 6.49 to 6.53; `volume-shader.js` 7.31, `effects/soft-shadows/vision.js` 5.28, `host/companion.js` 8.41 and `core/bounce-mesh.js` 8.74 unchanged. `host/gpu.js` went from 10 at 4 lines to 9.53 at 79; `core/glsl.js` scores 10.
  - One C2 audit of `git diff e843c8d HEAD -- scripts tools`: no critical or major finding. Fixed (`9c0020a`): `keepTarget` shared a prefix with the placement functions and meant something else, so it is `restoreTargetAfter`; a light's sprite is set to the texture `sizedTarget` answers, so a replaced texture cannot leave the sprite on a destroyed one. Noted: `host/gpu.js` holds two concerns, GPU resources and the place of a display object (step 12 follow-up item 11); `meshVert` takes one flag, `world`, for its one caller with no world place; Exposure tests its sum's fit before `sizedTarget` tests it again, to skip the float query on every frame.
  - Found at the close: `test/e2e/check-scene.spec.js` had failed since the token-vision work after step 10. It expected 14 scenes, two spotlights and no token selected, where the compendium holds 20 scenes and four spotlights and each check selects the Player POV token. Its expectations are corrected and the six end-to-end tests pass. `npm test` does not run them; run `npm run test:e2e` at each step's close.
  - Left alone: Volumetrics' three draws into textures bind no target back (step 12 follow-up item 13); Bounce's reach atlas is a buffer texture and stays in `areas.js`; `gobo.js` destroys image textures of its own.
  - Step 11 acted on none of step 10's open items; `docs/step-12-follow-up.md` holds them now.

- Step 12 is done (2026-12-21, `91a5cd4` to `0242ca5`).
  - Every part that installs itself exports one `feature` object made by `defineFeature` (`host/feature.js`). `penumbra.js` is the list of 26 and one call, `start([...])`. `host/start.js` runs it and `host/index.js` is the object a part's `init` receives. See "Feature contract" in Part 3.
  - Inventory before the move. `penumbra.js` held 148 lines: at init it registered the general settings, the light sheet's, migration's two and the five features', built `api` with `status` and `handlesMovingEdges`, then installed the edge clock, the interaction clock, shape finishing and the dark targets, the five features in a loop that recorded each one's state, eight small parts each in its own `try`, then the scene controls, the settings preview, the performance button and the two sheets; at ready it showed the failure notice, filled the rest of `api` and ran three migrations. Exposure started inside Soft Shadows' `init`.
  - Orders that matter, each pinned in `test/unit/entry-cases.js` (`91a5cd4`). The chain on `_getLightSourceData`: the kinds (spot, directional) outermost, then elevated (`fa07dc0`, 0.16.0), brightness 0 (`c77e2ab`, 0.50.19) and motion innermost, since each reads what the one inside it answers. `PointLightSource`'s wraps: Soft Shadows before gobos (`3b264dc`); the shader patches themselves take a fixed order from `host/shader-patch.js`. The draw slot of a frame: the masks before Exposure (`07bf30a`), then Bounce's lifts and the light icons' drag copies. `testInsideLight`: Soft Shadows outside Bounce. Shape finishing (`49d78f7`) and the dark targets (`d741607`) before any feature. The scene controls and the light sheet after the features, since they ask `isActive`. Settings: Foundry lists them in the order they are registered. Orders that hold no meaning: the listeners of one hook in different parts act on different state, with the exceptions named here.
  - Pins added before the move: each wrapped method's chain by file, each frame slot's work by name, every other hook's listeners by file, and the names in `api`. The start line of the console and the order of settings were pinned already.
  - Two new parts carry what had no home in the list. `light/dark-targets.js` holds the wrap that keeps a spotlight's target dark with Spotlights off; it sat in `spot.js` and was called from `penumbra.js` ahead of the features. `ui/light-settings.js` registers the light sheet's settings, which must sit above the features' in Foundry's list while the sheet's listeners come after the features'. One part has one place in the list, so the sheet is two parts.
  - Unified. Eight `try` lines and the features' loop are one loop in `host/start.js`: every part has a status entry and a failed part is logged, named in `api.status()` and shown to the GM, where a throw in any of the uncaught parts had stopped every part after it. Seven names at the top of `api` are stated by their parts (`api` in the contract) and are there from init; six were set at ready. Each of `motion`, `live`, `follow` and `perf` gives its API from `ready`, as the five features did.
  - Differences kept, each with its reason. Brightness 0 has its own `isActive`: its wrap target may be missing in a Foundry that renames it, and it reports whether the wrap took. Migration's `ready` answers a promise and the runner awaits it apart, so every part's API is in place before the first `await`. Bounce's reset of two sliders listens for ready from `registerSettings`, since it runs with Bounce off. The light sheet hands its menu to `follow` from its own `init`, since `follow` starts first and needs the menu only when a sheet opens.
  - Behaviour changed on purpose. Exposure's `canvasReady`, `lightingRefresh` and teardown listeners run after Soft Shadows', where they ran in the middle of them; the draw slot's order is the same. Migration's two hidden settings register last. The console's start line names `exposure`. A failure's log line reads `<id> failed to start`. A `ready` that throws is logged and the rest go on.
  - The host argument. The effects (Soft Shadows and its `detection`, `vision`, `overlays` and `mask` files, Exposure, Bounce and its `rules`, Volumetrics), the small light parts and the host's own parts install through it. Spot, Directional, `light/kinds/base.js` and the light sheet receive it and still import the services (follow-up item 8). `test/unit/fake-host.js` records what a part installs; the tests of brightness 0, the dark targets, motion's storm watch, live, follow, interaction and the edge clock use it in place of stubs of `Hooks` and `foundry`. `test/unit/host.test.js` holds the fake to the real host's names.
  - Left from earlier steps, settled. A frame handle is still assigned in a part's `init` (`frames = host.everyFrame(...)`), and a call ahead of `init` still throws; the runner is the one caller of `init` and nothing reaches a part before it. The tests that repeat start-up by hand number eight, and they still do, in the list's order (follow-up item 9). The placement functions stay in `host/gpu.js`: the list gave them no second user (item 11). The `parts` breach `effects/soft-shadows/index.js -> exposure.js` is gone, and every breach list is empty.
  - The feature objects and the list landed in one commit (`c369384`): a part's `init` could not be unexported while `penumbra.js` still called it by name. The contract's three files came first (`f781da5`) and the host argument after (`43abd28`).
  - Frame cost, hall of 40 lamps, mean ms, three runs each. Before, `a3d3a89` at a load average of 1 to 11: rest 5.29 to 5.33, pan 5.96 to 6.02, zoom 6.96 to 7.00, flags 11.75 to 11.80. Step 11's start, `e843c8d`, measured in the same hour at a load of 9 to 16: rest 5.32 to 5.45, pan 6.01 to 6.07, zoom 6.93 to 6.99, flags 11.99 to 12.19. Step 11 added no frame cost, which settles its follow-up item 15. After step 12, six runs at a load of 5 to 14: rest 5.25 to 5.53, pan 5.93 to 6.16, zoom 6.97 to 6.99, flags 12.40 to 13.96. Rest, pan and zoom are level. Flags reads 0.6 to 2.2 ms higher and its runs spread by 1.5 ms, where the runs before spread by 0.05. Each run drew 300 masks, as before. The step moved no code that runs in a frame: the chains, the frame slots and the listeners of a light's update are the snapshots of `91a5cd4` but for Exposure's three listeners, and its `lightingRefresh` listener places one object in a container no other part orders. Measured in turn on a quiet machine on 2026-12-22, flags reads 11.4 to 12.1 before and 11.3 to 11.4 after: the step cost nothing (follow-up item 23).
  - Code Health, regression check only. Of 36 changed files one fell: `host/settings.js` 9.09 to 8.54, from one more import under a function that was complex already. Its input handler is now three named functions and the file scores 10. The others are level; the new files score 9.58 (`host/feature.js`), 9.68 (`host/start.js`) and 10 (`host/index.js`, `light/dark-targets.js`, `ui/light-settings.js`). `penumbra.js` and `shared.js` hold no function and get no score.
  - One C2 audit of `git diff a3d3a89 HEAD -- scripts tools`: no critical or major finding. Fixed: `host.diagnose` of a part the list lacks threw a `TypeError` on `undefined` and now names the part; `openPerfPanel` took a `sources` argument no caller gave; `spot.js` and `directional.js` each kept a `missing` function and `spot.js` a path with no user. Noted: Soft Shadows keeps the host in a module variable to ask for Exposure's diagnosis long after `init` (item 12); what runs is recorded twice, in `running` (`host/settings.js`) for the parts and in the status for the API; `start` takes the services as a second argument for its test alone.
  - `npm test` passes: 1,977 tests in 73 files. `npm run test:e2e` passes: six tests. One failed at first on every run: the test of the Open tests button met the checks panel of the test before it, which closes over a few frames, and read its title. The clean-up waits for the panel to go (`0242ca5`). The test had passed by timing since it was written.
  - Step 11's open items moved to `docs/step-12-follow-up.md` with step 12's; step 11's item 15 (frame cost on a quiet machine) is settled above and its item 4 (the placement functions) is decided.

- Review before the Code Health pass (2026-12-22, `d92f78d` and the commit after it). One C2 audit of the whole of `scripts/`, read in four parts (Volumetrics and Exposure; the light kinds, gobos and `light/`; Soft Shadows and Bounce; `host/`, `ui/` and the tools). No critical finding.
  - Layout. The 13 files that stood outside the layers are in the homes this document gave them: `light/brightness-off.js`, `follow.js`, `gobo.js`, `live.js`, `motion.js` and `projection.js`; `light/kinds/spot/index.js`, `light/kinds/directional/index.js` and `light/kinds/point/elevated.js`; `effects/exposure.js`, `effects/volumes/index.js` and `effects/volumes/shader.js`; `host/migration.js`. `shared.js` is deleted and each of its 28 importers names the real module. The dependency rules lose `PLANNED`, their table of planned homes. The snapshots changed by paths alone.
  - Failures that printed only with Debug on, or nowhere, reach `errorOnce` and `api.status().failures`: a Foundry method missing under five wraps (Soft Shadows' detection, vision and outline, Directional's tooltip), a light left hard for want of edges, layer shaders left unpatched, a failed class swap, a failed create with levels (Spot and Directional), a missing ClipperLib (Bounce, Directional's reach), Follow with no menu, Live with no socket, and Volumetrics' failed sheet read and failed build. Volumetrics clears its failure mark at teardown, so its notice shows again on a later canvas. `liveSwitch` throws for a setting that is not registered. Three test fakes gained the methods Foundry has, and the fakes of `game.settings` hold one object for each setting, as Foundry does.
  - Dead code. The gobo's far image: `pnGoboFar`, `pnGoboFarOn`, `pnGoboFarK`, their GLSL branch, `goboTexture`, the two-slot bookkeeping, and the test that drove the branch by hand. `pnGoboMean`, which no shader read. Volumetrics' `QUALITY` table. Soft Shadows' `wantReport` and `wallReport` on a light's state: `diagnose()` builds the wall report itself and no longer redraws the mask to get it. `logOnce`. `FEATURES`, `isCollapsed`, the `.pn-target` queries, `draggingTargets`. The `export` keyword on about 60 names with no importer. Parameters no caller gives (`makeShader`'s `q`, `sceneAlpha`'s `strength`, `recordTiming`'s `source`, the mask wraps' `owner`, `addPreviewSwitch`'s `app`).
  - Defects found and fixed. `diagnose()` in Soft Shadows named the key `walls` twice in one object, so the wall count was lost; the count is `wallCount`. The dependency rules could not see a flag path inside a regular expression, and the light sheet held two; both go through `host/flags.js` and the rule reads regular expressions.
  - One definition for a fact held twice: `MAX_WALLS` and `KIND` in Volumetrics, `SEE_GAIN` between Bounce's shader and its lit rule, `ALTITUDE_STEP`, `FULL_HEIGHT`, the built-in presets' base. Module state is declared where it lives: Volumetrics' `state`, Bounce's `simpleState`, Soft Shadows' counters and `softVision`. `lightState(source)` makes Soft Shadows' record on a light at its four sites. The Gobo preview takes its rows from one `installGoboPreview` call in the light sheet's `init`.
  - Comments that described earlier designs are corrected in 30-odd places, and `HANDOFF.md`'s map of the code names the present paths.
  - `npm test` passes: 2,003 tests in 75 files. `npm run test:e2e` passes: eight tests, one skipped by its flag. Every breach list is empty.
  - Code Health, regression check over the 23 files most changed. Up: `light/projection.js` 8.13 to 8.79, `effects/bounce/index.js` 7.78 to 8.28, `host/lights.js` 8.02 to 8.48, `light/control-icon.js` 6.54 to 6.93, `ui/light-config.js` 2.39 to 2.48, `light/gobo.js` 2.86 to 2.90, `effects/soft-shadows/mask.js` 4.77 to 4.81, `effects/volumes/index.js` 2.59 to 2.61. Down: `effects/soft-shadows/diagnose.js` 7.55 to 6.93, though `diagnose`'s cyclomatic complexity fell from 64 to 62; the file gained a helper and CodeScene now also marks its overall complexity. `effects/bounce/plan.js` 7.90 to 7.88. The rest are level. Neither drop is acted on: `diagnose` is a target of the pass.
  - Open questions are in `docs/step-12-follow-up.md`, items 30 to 38. The design findings the audit left standing are Part 5.

The steps of the table are done. Part 3c lands when Wall Profile offers the name it needs. Penumbra, Wall Profile and Slow Doors release together as 2.0.0.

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
| 7 | Split `soft-shadows.js` into the files listed above. The mask service answers how lit a point is. | The 1.27 hotspot, the two short-wall tests, Bounce's short-wall patch | medium |
| 8 | `host/light-events.js`, `host/lifetime.js`, `host/schedule.js`. | 11 update listeners, 10 teardown listeners, 7 tickers | medium |
| 9 | Move sheet sections and scene rows into `ui/`. Break the `gobo` cycle by moving `gobo-preview` to `ui/`. Gobos take a light's kind from `kindInForce` (four `lightKind` sites in `gobo.js`), so a spot-flagged light with Spot off gets a point light's gobo. | UI in renderer files, the cycle, panel-kit imports below `ui/` | low |
| 10 | Split `bounce.js` by responsibility into the files listed above. `describeLight` gains named fields for what Bounce and Volumetrics now take from a kind's state by the kind's name (`kindState(light, "spot").geom.frame.h`, the directional state's `toLight`). | The 1.57 hotspot | medium |
| 11 | `host/gpu.js` and the GLSL snippet library. | Inlined render-texture code, nine vertex-shader copies | low |
| 12 | Feature contract objects and the ordered list in `penumbra.js`. Pass the host to `init`. | Init-order coupling, global stubs for migrated code | low |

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

## Part 5: The Code Health pass

The restructuring is done and every file sits in its layer. Four files are red: `ui/light-config.js` (2.48), `effects/volumes/index.js` (2.61), `light/gobo.js` (2.90) and `core/soft-geometry.js` (3.54). The lowest yellow files are `light/kinds/spot/index.js` (4.61), `effects/soft-shadows/mask.js` (4.81), `effects/soft-shadows/vision.js` (5.28) and `core/bounce-simple.js` (5.35). The review of 2026-12-22 found that their low scores come from size and from design points a function-by-function tidy would leave standing. The pass takes the design work first, then the long functions that remain.

### Shared helpers first

Each is written once and adopted at every site, so the splits below move less code.

| Helper | Home | Replaces |
|---|---|---|
| `pointInPolygon`, `convexHull`, `segDistance`, `circle`, `polygonArea`, Clipper paths (`toPath`, `fromPath`, `offset`) | `core/polygon.js` | Two to five copies each across `core/soft-geometry.js`, `core/bounce-geometry.js`, `core/volume-geometry.js`, `core/spot-geometry.js`, `effects/volumes/index.js`, `light/control-icon.js`, `effects/soft-shadows/detection.js` and `vision.js`, `light/hard-cut.js`, Directional. `segDistance` keeps `core/soft-geometry.js`'s epsilon, which mirrors the GLSL. |
| `lightSources()` | `host/lights.js` | `canvas?.effects?.lightSources?.values?.() ?? []` at 17 sites in 11 files |
| `layerShaders(source)` | `host/shader-patch.js` | The walk over a source's layer shaders, written nine times |
| `gridSize()` | `host/canvas.js` | `dimensions?.size ?? 100` at 18 sites, and `pxPerUnit` rebuilt by hand at three |
| `rebuildLights(lights, label)` | `host/light-events.js` | Four loops that rebuild lights at a pace (Spot's sweep and re-aim, Motion, Directional's orbit) |
| `copySortKeys` | `host/gpu.js` | The sort-key list at five sites |
| One reporter with a once-per-key form and an every-time form | `core/report.js` | About 70 `console.error` and `console.warn` sites that `api.status().failures` cannot see |
| A missing path reported by `wrapPath` itself, with the caller's sentence on the consequence | `host/wrap.js` | Five ways of reporting a missing method, and six callers that report nothing |
| `isRunning(id)` | `host/start.js` | The running state held three times: `running` in `host/settings.js`, the status, each part's own `active` |
| Limits and normalisers beside the defaults | `core/flag-schema.js` | Volumetrics' limits typed in the normaliser and again in the sliders; a directional light's altitude clamped four ways; Motion's defaults repeated |

### Splits

Each file's `index.js` keeps the feature object and the install order, so the snapshots in `test/unit/entry-cases.js` hold. A part takes `host` in `init` and installs through it when its file is split (Spot, Directional, `light/kinds/base.js` and the light sheet still import the services).

**`effects/volumes/`** from `index.js` (1,300 lines). Imports point down this list.

| File | Holds |
|---|---|
| `index.js` | The feature, settings, keybinding, `init`, `ready` |
| `diagnose.js` | `lightReport`, `snapshot`, `diagnose`, the watch |
| `root.js` | `drawRoot`, `tearDown`, calling a `dispose()` of each file below |
| `draw.js` | `sync`, `tick`, `renderSoft`, the view rectangle |
| `build.js` | `lightData`, `spotWalls`, `airStrength`, `changeKey`, `build` |
| `entries.js` | `makeShader`, `makeEntry`, `destroyEntry`, `setUniforms` |
| `lights.js` | The lights and their drag stand-ins |
| `tokens.js` | `tokenCut` and its state; the beam maths moves to `core/volume-geometry.js` |
| `sight.js` | `sightPolygons`, `renderSight`, the sight mask and its state |
| `order.js` | `renderOrder`, `stageTree`, `placeAboveTokens` |
| `sheets.js` | One record for an open sheet (`{ sheet, look, core, previewOff }`) in place of four maps keyed by id; `pollSheets`, `onLightChange` |
| `config.js` | `volumeOf`, `defaultLook`, the world look with its writers (two UI files write the setting by its key today), the colour readers |
| `state.js` | The key, `setting`, the log, `state` |

**`light/kinds/spot/`** from `index.js` (1,120 lines): `flags.js` (the flag readers, the beam's settings), `aim.js` (`computeSpot`, the live positions), `shader.js` (the patch, `beamUniforms` as a pure function), `kind.js` (the definition), `reaim.js` (re-aim and sweep), `marker.js`, `placement.js`, `create.js` (create, convert, revert, names), `overlay.js`, `diagnose.js`, `index.js`. `spotUniformValues` is a query that writes the descriptor and the gobo's clocks; the split parts the beam's values from that one writer.

**`light/kinds/`** shared by Spot and Directional: `kindFeature` for the scaffold both repeat (key, logger, `enabled` setting, `active`, the debug hook, the marker hooks), `convertKind` and `revertKind`, `createLights` with its retry without levels, and `lightsWhere` for a kind's placeables. Seventeen blocks are written twice today.

**`light/gobo/`** from `gobo.js` (1,000 lines) and the gobo's two thirds of `projection.js`: `core/gobo-image.js` and `core/gobo-frame.js` (pure), then `config.js`, `textures.js`, `glsl.js`, `motion.js`, `values.js`, `index.js`. `light/projection.js` keeps the projection patch.

**`ui/`** from `light-config.js` (1,280 lines): `form-values.js` (the path and field helpers that three files each define), `sheet-session.js` (live editing), `sheet-layout.js`, `light-type.js`, `light-snap.js`, `light-nudge.js`, `settings-window.js`; `light-config.js` keeps `onRender`, `init` and the feature. `tab-nav.js` gains one `ensureTab` for the Volumetrics and Gobo tabs, which inject themselves with the same code today.

**`host/lights.js`** holds six concerns. Light names, the Visualize set and the radius stash move to `light/`; the file keeps what it says of a source.

### Soft Shadows and Bounce

Both are split already, and their imports run one way. What stands:

- Soft Shadows keeps its own copy of the settings-window preview (`config.js`) beside `host/settings.js`, and the light sheet's snapping keeps a third. One preview serves all three; this joins the live-preview work (follow-up item 16).
- Four raw timers in Soft Shadows (`detection.js`, `mask.js`, `config.js`, `overlays.js`) run outside `host/schedule.js`, so a throw in one is not reported and its time is not measured.
- A light's record (`source[KEY]`) has 33 fields written by six files. `lightState` now makes it; its fields want declaring by owner (mask, shapes, timing) once detection moves onto the mask.
- `ui/sections/soft-shadows.js` writes the effect's `sheetPreview` map; the effect should offer one `previewSheet(doc, values)`.
- Bounce: `simpleState.instant` carries an argument through the plan's state, and a plan that bails leaves it set for the next one; `setPlanner` exists because `emitters.js` schedules, which a return value removes; both features keep an `active` flag that `defineFeature` already tracks. The name Simple survives in every Bounce name though it is the only method.
- An effect names a kind in three places in Soft Shadows (`overlays.js` reads the spot flag's target, `config.js`); a descriptor field would carry it.
