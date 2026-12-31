# Penumbra architecture

Part 1 lists the constraints any design must meet. Part 2 describes the design the code has. Part 3 records the decisions behind it and the work that waits on others. Part 4 is the plan: the Code Health pass.

This document is the only plan in this repository. A decision made in another repository or session that changes Penumbra's work is recorded here the same day, and a finished plan or handoff note is deleted once its content is here. Git holds the history of the restructuring that produced this design (steps 0 to 12, `bfcb17b` to `0242ca5`, 2026-12-19 to 2026-12-22), and the review that closed it (`d92f78d`, `3c9b907`).

## Summary

Penumbra is 19,626 lines in 99 files under `scripts/`, in five layers with one-way dependencies: a pure core, a host layer of shared services, a light model, the effects, and the UI. Foundry's light pipeline is the backbone. A unit test holds ten dependency rules, and every breach list is empty.

`npm test` runs 2,003 unit and render tests. `npm run test:e2e` runs nine tests in a real Foundry v14.

Four files are red in CodeScene and 42 are yellow. The low scores come from four large files that mix responsibilities and from design points that Part 4 lists. Part 4 takes the design work first and the long functions last.

## Part 1: Constraints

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
14. **Stable external surface.** `api.handlesMovingEdges`, `api.lightAppears`, `api.filterLevel`, `api.qualityLevel`, `api.readLight`, `api.provideShade` with the texel layout `penumbra-mural-v1`, the `penumbraQuality` hook, the flag layout under `flags.penumbra`, the settings keys, and the two third-party hooks.
15. **Wall Profile owns heights and is a required module.** `module.json` requires Wall Profile and libWrapper, with no minimum version: the three modules ship against the latest Wall Profile. Penumbra reads heights through `host/walls/heights.js` alone, stores none, and carries no branch for an absent Wall Profile. An error inside Wall Profile's API surfaces.

## Part 2: Design

### Alternatives considered

Before the restructuring the code was one flat directory of 36 files in which Soft Shadows served every other feature, each feature repeated the same plumbing, and a light had no single description.

**A. Split the large files and keep the flat layout.** The cheapest option. It would have left the hub, the undeclared fields on Foundry's objects and the repeated plumbing in place.

**B. Layers with shared services and a declared light model.** Chosen. It removed those three causes and fits the constraints as they are.

**C. An owned render pipeline that replaces riding Foundry's light sources.** Constraints 1, 5 and 8 rule this out: vision, detection and other modules read Foundry's sources and shapes.

### Central idea

Soft Shadows, Spot, Directional, Volumetrics and Bounce look like five parallel features. They are two different things:

- **Light types** define a light: its source class, its shape, its projection, and how strongly it lights a point. Point, elevated, spot and directional are types. Gobo, motion and follow are attributes of a light.
- **Effects** render something for any light: Soft Shadows, Bounce, Volumetrics, Exposure.

Types produce a description of each light. Effects consume it. The services that both need (walls, heights, flags, shader patching, scheduling) sit below both. Under this split no effect needs to know a type by name.

### Layers

```
penumbra.js          composition root: the list of parts and their order
    │
   ui/               sheets, menus, previews
    │
effects/             soft-shadows, bounce, volumes, exposure
    │
 light/              types, attributes, the light descriptor
    │
 host/               Foundry and PIXI services
    │
 core/               pure code and GLSL sources
```

Each layer imports only from layers below it.

The layout is shared with Slow Doors and Wall Profile (decided 2026-12-20, under Decisions that shape the sequence).

| Layer | Contents | Globals permitted |
|---|---|---|
| `core/` | `bounce/`, `gobo/` and `soft-shadows/` (each feature's maths), the spot, directional and volume geometry files, `polygon`, `frame-map`, `light-keys`, colour and brightness maths, `spanCover`, the flag schema (defaults and normalisers for every key), GLSL source and shared snippets, `report` | none |
| `host/` | The services listed below, in `lifecycle/`, `settings/`, `frame/`, `render/`, `scene/` and `walls/` | `game`, `canvas`, `CONFIG`, `foundry`, `Hooks`, `PIXI` |
| `light/` | `types/` (point and elevated, spot, directional, and what they share), `gobo/` (settings, textures, the shader patch, motion, uniform values), `shape/` (the shape's polygon, hard cut and finish, the mask service), `animate/` (motions, follow, live changes), `marker/` (what replaces Foundry's `controlIcon` for a spotlight or directional light, Visualize), `look/` (projection, Brightness 0, dark targets, another module's shade), the descriptor, the reading other modules get of a light, light names | as `host/` |
| `effects/` | `soft-shadows/`, `bounce/`, `volumes/`, `exposure`, `dim-status` | as `host/` |
| `ui/` | `light-sheet/` (the Ambient Light window: its feature, sheet class, drawing of live edits, layout, type buttons, field menu, presets, macros, Gobo preview; the panel kit's session holds the edits), `canvas/` (snapping, Q / E, keybindings, the Lighting tools), `settings/` (the settings window, the performance panel), `sections/` (one sheet section per feature), `scene-config`, `panel` | as `host/`, plus `document` and the panel kit |

### Host services

The table lists the services a part installs through or asks. `host/` also holds `brightness.js` (the Brightness curve and Lights add up), `canvas.js`, `companion.js` (a light's added copy), `general-settings.js`, `interaction.js`, `lights.js` (what a source and a light document say of themselves), `log.js`, `quality.js`, `sight-pace.js` and `migration.js`.

| Service | What it holds |
|---|---|
| `host/lifecycle/wrap.js` | `wrapPath`. One real wrapper for each method, whichever parts wrap it; the first handler added is the outermost. The order of the list in `penumbra.js` is the order of each chain. |
| `host/lifecycle/feature.js`, `host/lifecycle/start.js`, `host/index.js` | Start-up. `defineFeature` checks a part's feature object, `start` runs the list, and `host` is the object a part's `init` receives. See "Feature contract". |
| `host/scene/flags.js` | Flag access. Every function takes an entry of `FLAGS` in `core/flag-schema.js`: `readFlag` with the legacy fallback, `ownFlags`, `flagField` and `flagPrefix` for update paths and field names, `flagData`, `writeFlag`, `clearFlag`, `flagChanged`, `incomingFlag` and `setIncomingFlag` for a pending update, and `flagSource` for the text of a world macro. Raw `flags[MODULE_ID]` appears in this file only. |
| `host/settings/values.js` | `getSetting`, `liveSwitch`, and the settings window's preview of unsaved values. Soft Shadows and the light sheet's snapping still keep their own copies (Part 4, item 15). |
| `host/walls/occluders.js` | The one wall reader. `occluders(edges, options)` returns one segment shape, and each option is a rule on which its eight callers differ, so every difference is a visible choice at the call site. Edges are told apart by Wall Profile's `edgeRole`: `light` (a light-only copy with its own heights, kept out of Foundry's sweeps), `piece` and `lintel` (door edges with no Wall behind them), `other` (an edge its owner handles whole, with its wall's bounds), and null for a wall's own edge. |
| `host/walls/heights.js` | Exports `wallBounds`, `edgeBounds`, `lightEdgeBounds`, `lightHeights`, `tokenHeight`, `floorOf`, `floorElevation`, `onDefaultWallHeightChanged`, `onEdgesChanged` and `registerLightEdgeReader`. The one file that names Wall Profile: it asks `game.modules.get("wall-profile").api` at each call and has no adapter. |
| `host/walls/edge-clock.js` | `wallEpoch`, `edgeMotion` and the wall hooks. One change signal for walls. It hears edge changes from Wall Profile through `host.onEdgesChanged`, and at `ready` it registers Penumbra with Wall Profile as a reader of `light` edges. |
| `host/scene/light-events.js` | One listener for each Foundry hook of a light, token or wall change. A feature subscribes with `onLightEvent(hook, id, fn)`; subscribers run in the order they registered, and one that throws is reported while the rest run. `flatChange` flattens an update once for all of them and `rebuildLight` rebuilds a light once in an event. The service builds no classification of a change: each subscriber asks `flagChanged` for its own flag (decided 2026-12-21). |
| `host/render/shader-patch.js` | Shader patching. One function derives the shader class, handles both fragment paths and both GLSL versions, and applies registered patches in a fixed order. |
| `host/lifecycle/lifetime.js` | The one `canvasTearDown` listener. A feature registers a disposer with `onTearDown(id, dispose)`; disposers run in the order they registered. |
| `host/frame/schedule.js` | Every ticker callback. Named slots at fixed priorities: `update` and `draw` on the canvas ticker, and `early` for delayed work come due. `everyFrame`, `nextFrame` and `later` register work; `frameBudget` holds the mask budget. The interaction state stays in `host/frame/interaction.js`. |
| `host/render/gpu.js` | Render textures (`sizedTarget`, `targetFits`, `dropTarget`), half-float detection (`halfFloatTargets`), render-target save and restore (`restoreTargetAfter`), re-attachment after refresh (`keepFirst`, `keepLast`, `keepBefore`, `keepAfter`). PIXI only. |

### Light descriptor and source protocol

One function, `describeLight(source)` in `light/descriptor.js`, returns what the effects read of a light: its type, the unit of its bulb size, the type's state for its placeable, its hard shape, the count of door panels that cut it, its floor, its reach, its short-wall shadows, its segments, its gobo frame, and the type's `softSpec`, `clipShape`, `pool` and `potential`. Position and radius are Foundry's own accessors on the source, with `sourceRadius` in `host/scene/lights.js`.

Each type registers one definition with `registerLightType` and fills one declared object on the source, `source.penumbra`, with a fixed set of fields. This replaced the expando names and the class-name pattern match in `soft-shadows.js`. A type that omits a required field fails at registration with a message naming the field.

### Services between effects

The shadow mask is a real product that the light layer, Bounce, Volumetrics and the gobos consume. Soft Shadows provides it as a service with a declared interface in `light/shape/mask-service.js`: `isSoft`, `bulbOf`, `shadowTintOf`, `tintIsDim`, `litTest`, `groundShade` and `maskOf`. A consumer calls `maskService()` and receives either the provider or the declared fallback, which states the behaviour with Soft Shadows off.

The service answers in two forms, both from the data the mask is drawn from:

- `maskOf(source)` hands out the texture (`{ texture, rect, darkness }`) as the light's own layers read it. A shader decodes a texel with `MASK_DECODE_GLSL` (`core/soft-shadows/mask-meshes.js`). Volumetrics shades a lamp's and a directional light's air by it.
- `litTest(source)` returns `(x, y[, z]) → 0 to 1`, the share of the bulb a point sees, or null for a light with no mask. It runs on the CPU from `litShare` (`core/soft-shadows/geometry.js`), over the wall graphs and the light's place in them that `updateMask` keeps as `maskParts`. On the floor it equals `maskVisibility`, the mask's CPU reference. Bounce takes a lamp's lit cells from it, and Soft Shadows' own rules take a light's short-wall shadows from it.

`onMaskDrawn(listener)` calls `listener(source)` after each draw of a mask and returns a function that ends the subscription. No effect outside Soft Shadows uses it yet; inside, `mask.js` raises `updated`, `drawn` and `released`, and `index.js` subscribes the debug sprite and the soft vision mesh to them.

**Vision and detection** stay on their own shapes. Three shapes serve them today: the lit shape Foundry draws and sees over (the whole circle), the detection shape (`detectShape`: the union of nine of Foundry's sweeps, from the centre and eight points on the bulb's rim), and the soft vision mesh (the detection shape pulled in off walls, drawn into Foundry's vision with the mask's amount). Moving them onto the mask takes four pieces of work:

1. Detection asks `litTest` alone. `testInsideLight` stops swapping in `detectShape` and asks whether the share at the point passes the threshold. The nine sweeps, their throttle and `detectCache` go. Today's rule counts any sight of the bulb as lit, and `litTest` gives a share, so the threshold needs a ruling (see `SHADOW_SHARE`, 2% today for short walls).
2. Soft vision draws the mask over the light's whole rect. The mesh then needs no polygon, no inset (`visionInset`) and no nudge (`visionNudge`); both exist because the polygon and the mask disagree by a texel at walls. The check: a token must see nothing through a wall that the mask shades to zero, at the mask's coarsest texel (2 scene px at Quality 1 to 4).
3. Limited walls. The mask halves the light past one Limited wall, and Foundry's sweep passes the first one whole. Detection through the mask needs the rule stated for a Limited wall.
4. Lights that provide vision keep Foundry's cut-out, which is a hard shape by Foundry's design. They stay as they are.

Piece 1 is a change to what the rules count as lit and needs the two users' agreement. Pieces 2 and 3 need a check scene in Foundry. None is scheduled.

**Roofs.** `host/scene/surfaces.js` reads the surfaces that stop light from Foundry's `Scene#getSurfaces`. That list holds saved regions, so while one is dragged or its sheet is open its surfaces take the shape and height of Foundry's preview copy. A lamp or spotlight takes those between its bulb and its floor (`softSpec`); a type may give its own as `surfaces`, as the directional type does. `core/soft-shadows/roofs.js` works out where they fall, `core/soft-shadows/roof-edge.js` how much of the bulb a roof hides at its soft edge, `effects/soft-shadows/roofs.js` draws them over the finished walls of a mask, and `litShare` reads the same parts, so picture and rules agree (behaviour note 25). Bounce reads a lamp's lit floor from `litTest`, and works out a directional light's in `core/bounce/roof-landing.js`.

**The ground.** `host/scene/terrain.js` is the one file that names Heightmaps, an optional module: it asks `api.ground({ level, maxCells })` for the level's heights as one grid and hears `heightmaps.terrainChanged`. `effects/soft-shadows/terrain.js` works the ground's shade out for a light with parallel rays, once for the scene when the light or the ground changes, and lays it over each mask drawn; `core/terrain/plan.js` says how. The shade is in the picture alone: `litShare` doesn't know of it yet, so a token in a hill's shadow counts as lit. Bounce reads the drawn shade back from the card, a value for each cell of its grid (`effects/soft-shadows/ground-shade.js`, `groundShade` in the mask service), and counts only the ground the light reaches; for a light that moves it plans from the last values until the new ones arrive. A wall's shadow is as long as the ground just behind the wall makes it (`core/terrain/wall-spans.js`): the wall gets the top that casts a shadow as long over the light's own floor, so the mask's shaders know one floor. Ground further off is not asked: a shadow doesn't bend as it runs over a hill or into a pit. For a lamp or a spotlight, each point of its reach looks along the ground to the bulb instead (`LAMP` in `core/terrain/shaders.js`). A lamp stands on the ground: `lightHeights` raises its elevation by the ground under it, for hills, walls and roofs alike. A token's light is where the token is. A shadow's edge is out by up to one cell of the grid: a thirty-second of a square, more on a map too large for the Quality's `terrainCells`.

**Another module's shade of a light.** Wall Murals shades a light by a texture it draws. `light/look/shade.js` offers `provideShade(id, shadeOf)` in Penumbra's API from init on. `shadeOf(source)` answers null or `{ texture, rect, format, glow }`: `rect` in scene px, `format` always `"penumbra-mural-v1"`, `glow` 1 by default. A texel is premultiplied: rgb is what passes × a, and a is 1 − solid / 2, where solid is the share stopped as by a wall. The call returns `changed(source)`, for a light whose answer is new, and `withdraw()`. A light that moves or refreshes asks again by itself. One module provides at a time, and a second is refused by name.

The `shade` patch comes last in `PATCH_ORDER` and runs with Soft Shadows on or off. A light's shaders take it only while a module provides shades. `core/shade-patch.js` holds its rules: Glow raises the coloured part of what passes; the background layer shows the shade by the light's Brightness; and with no shadow mask the illumination layer fades towards the scene's darkness. Bounce and Volumetrics do not read the shade yet; they can ask `shadeOf`.

**A light as other modules read it.** `api.readLight(source)` (`light/reading.js`) answers `{ type, x, y, z, floor, radius, direction, bulb }`, or null for the scene-wide light. `x`, `y`, `radius` and `bulb.px` are scene px; `z` and `floor` are elevations. `z` is null for a bulb at or below its floor, where walls count as full height, and for a directional light, which has `direction` (`toLight`, `altitude`) in its place. `bulb` is `{ px }` or `{ deg }` as the mask draws it, Breathe included, and null while the light's shadows are hard.

Shape finishing is a step of the light layer (`light/shape/finish.js`), and the wall and edge services live in `host/`. `softHooks` is gone.

### Feature contract

Every part that installs itself exports one object, made by `defineFeature` (`host/lifecycle/feature.js`):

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

`penumbra.js` holds the ordered list of these objects and nothing else: 30 parts. `host/lifecycle/start.js` runs the list. At Foundry's init every part registers its settings, then every part whose switch is on installs itself, both in the list's order. At ready each running part gives its API. A part that throws is reported, named in `api.status()`, and shown to the GM; the parts after it start.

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
  token-light.js  how much of the bulbs a token sees, and whether shade hides it
  vision.js       soft vision edge, revealEyes
  overlays.js     bulb rings, visualize, debug sprites
  diagnose.js
  service.js      what the mask service answers

effects/bounce/
  index.js        the feature object, settings, the events that ask for a plan
  state.js        the log, the plan's state
  config.js       a light's and a scene's Bounce settings
  scheduling.js   the wait before a plan, walls settling
  emitters.js     the lights that bounce and what each emits
  areas.js        the walls areas are cut at, the reach texture
  plan.js         one plan: areas, lit ground, lifts, tints, door glows
  draw.js         the lift mesh and the seeing mesh
  rules.js        tokens in lifted shade count as lit

effects/volumes/    imports point down this list
  index.js        the feature object, settings, the keybinding, the events, the API
  diagnose.js     what the renderer sees of each light, the watch
  root.js         the layer's container, tear-down
  draw.js         sync, the frame's work, the reduced-resolution pass
  build.js        one light's frame, clip, walls and uniforms
  entries.js      a light's display objects
  lights.js       the lights to draw and their drag stand-ins
  tokens.js       tokens' silhouettes in the air
  sight.js        the viewer's vision as a texture, or the sight lines as a mask
  config.js       a light's look, the scene's and the world's, the air's colour
  sheets.js       one record for each open light sheet
  state.js        the key, the settings reader, the log, the renderer's state
  shader.js       the fragment shader
```

Bounce has one method, Simple, so it carries no method interface. If a second method returns, Bounce takes an engine-and-providers shape: `index.js`, `emitters.js` and the scheduling become the engine, and each method becomes an object with `start`, `invalidate`, `tick`, `litAt` and `stop`, plus declared capabilities that features such as Shadow Tint query.

### Dependency rules

A unit test parses the imports of every file in `scripts/` and fails on a breach. The rules:

1. A file imports only from its own layer or a lower one.
2. Effects never import each other. Types never import each other.
3. `core/` references no host global.
4. Raw `flags[MODULE_ID]` access appears only in `host/scene/flags.js`.
5. `libWrapper` and direct prototype assignment appear only in `host/lifecycle/wrap.js`.
6. The panel kit's `components/` and its window host are imported only under `ui/`, and its `foundry/` only under `host/`. Its `lib/` is pure, and any layer may import it.
7. Wall Profile's id appears only in `host/walls/heights.js`.
8. No import cycles.
9. A ticker is reached only in `host/frame/schedule.js`.
10. A render texture is made only in `host/render/gpu.js`.

The test compares the breaches it finds with `test/unit/dependency-breaches.json` and fails when a list grows. Every list is empty.

### Testing

Effects receive the host services as an argument to `init`. A test passes a small fake host (`test/unit/fake-host.js`) in place of the global stubs; it records what a part installs, and the test runs those pieces by hand. The pure core and the render tier keep their present form.

## Part 3: Decisions and work that waits

**Bounce methods.** Decided 2026-12-20: Simple is the method. All of Jar's Bounce work in 0.53.2 to 0.53.8 went into Simple, with one line for Light field and none for Rooms. Light field and Rooms were removed before the restructuring (0.55.0), so the design serves one method.

The fallbacks, in order: restore Light field first; restore Rooms only if both others fail. Both stay in git history under a tag, and a restored method brings the engine-and-providers shape with it.

Three consequences follow:

- Light field was the registered default, so worlds that never changed the setting moved to Simple and their bounce looks different.
- Rooms was the only method that fed stealth and light-level automation. Simple counts for token visibility only.
- Outdoor bounce was a Rooms setting.

**Wall heights with Soft Shadows off.** Decided 2026-12-20. Heights are a host fact under constraint 15, and Wall Profile applies them to Foundry's sweeps whether or not Soft Shadows runs. Volumetrics and Bounce call `edgeBounds` directly: with Soft Shadows off, Volumetrics gains the bounds of door panels and lintels, and Bounce counts a wall's bottom and top where it counted every wall as full height. Directional needed no gate of its own: its two readers of heights, `reachPolygon` and `lowWallShadows`, run only for a light Soft Shadows softens, so they call `edgeBounds` with no change in behaviour.

**Edge changes from Wall Profile.** Settled 2026-12-22. Wall Profile fires `wallProfile.edgesChanged` once a tick after a registered edge is added, moved or removed, or after a module calls its `edgesChanged()`. `host/walls/heights.js` listens (`onEdgesChanged`), and `host/walls/edge-clock.js` tells its listeners. Penumbra knows nothing of Slow Doors. `registerLightEdgeReader` answers Wall Profile's `readsLightEdges`, which Slow Doors asks before it places light-only door edges.

To consider later (raised 2026-12-20): Wall Profile as the owner of edge motion for every module that moves edges. It would then say which edges are moving, and `isDynamicEdge` would ask it. Two things stay in Penumbra either way: the comparison that catches an edge changed in place by a module that tells nobody, and the 500 ms window after which a still edge folds back into the cached walls, which is a drawing policy.

**Shared layout.** Decided 2026-12-20: Slow Doors, Wall Profile and Penumbra share one layout. All source sits under `scripts/`: `core/`, `host/`, `ui/`, and the entry file with the API at the top. The layers between `host/` and `ui/` are each module's own. `host/` is everything the module can rely on being there: Foundry, PIXI and the required modules. An optional module is outside it. No module has a `compat/` directory or an adapter file. A required module is called through its API from the one `host/` file that needs it; an optional module is asked from the one file that uses the answer. The files ship as written, and `src/` would promise a build step. Penumbra already has this layout. `light/` and `effects/` are its own layers. For Penumbra this means one change: `host/walls/heights.js` calls Wall Profile's API directly, asked for at each call, and `scripts/compat/wall-profile-adapter.js`, its comparison test and dependency rule 7 go. Rule 7 becomes: Wall Profile's id appears only in `host/walls/heights.js`.

**Planned features.** Heightmap integration lands in `host/walls/heights.js`, which exists, and the mask pipeline. Torch links land in `light/follow`. Video gobos land in `light/gobo`. They wait for the Code Health pass.

**Runtime toggling.** Only Volumetrics and Bounce switch without a reload. The feature contract makes live switching possible for the others, and this design does not require it.

**Wall Murals.** Decided 2026-12-24 (Mark): Murals requires Penumbra, and Penumbra applies Murals' texture to the light shaders. Both sides are in place ("Another module's shade of a light"), and Murals' `lights.spec.js` tests the two modules together. Bounce and Volumetrics reading the shade waits.

**Vision and detection on the mask.** The four pieces under "Services between effects" are unscheduled. Piece 1 changes what the rules count as lit and needs both users' agreement.

**Release.** Penumbra, Wall Profile and Slow Doors release together as 2.0.0 when the Code Health pass is complete.

**Open questions and baselines.** `docs/follow-up.md` holds the checks owed by eye in a browser, the open decisions, and the frame-cost and stress figures of 2026-12-22 that later work is held against.

## Part 4: The Code Health pass

Each stage is one or more commits to `main`. Before a stage lands: `npm test` and `npm run test:e2e` pass, one C2 audit covers the stage's diff, and each touched file's Code Health is compared with the baseline below. Individual edits inside a stage carry no gate. A stage that moves code a frame runs is measured with `PENUMBRA_FRAME_COST=1 npx playwright test frame-cost` against the figures in `docs/follow-up.md`.

The pass takes the design work first, since a function-by-function tidy would leave it standing, and the long functions last.

### Baseline

CodeScene Code Health at `a0645fa` with `cs` 1.0.63 (`cs review scripts/<file> --output-format json`, field `score`). A score below 4 is red, 4 to 8.9 yellow, 9 and above green. Of 97 scored files 4 are red, 42 yellow and 51 green; the table lists those below 9. `penumbra.js` and `core/ids.js` hold no function and get no score.

| File | Lines | Code Health |
|---|---|---|
| `effects/soft-shadows/mask.js` | 484 | 6.29 |
| `effects/soft-shadows/vision.js` | 381 | 6.32 |
| `core/bounce/simple.js` | 483 | 6.73 |
| `light/animate/follow.js` | 321 | 5.54 |
| `ui/light-sheet/gobo-preview.js` | 479 | 5.95 |
| `core/soft-shadows/geometry.js` | 486 | 6.08 |
| `core/gobo/image.js` | 249 | 6.76 |
| `core/soft-shadows/wall-graph.js` | 215 | 7.02 |
| `core/soft-shadows/mask-meshes.js` | 437 | 7.03 |
| `core/gobo/frame.js` | 98 | 7.55 |
| `light/gobo/textures.js` | 195 | 7.80 |
| `light/gobo/values.js` | 144 | 7.82 |
| `light/gobo/motion.js` | 135 | 8.41 |
| `light/gobo/config.js` | 80 | 8.50 |
| `ui/light-sheet/layout.js` | 448 | 7.12 |
| `ui/light-sheet/session.js` | 279 | 7.29 |
| `ui/canvas/snap.js` | 88 | 8.41 |
| `ui/light-sheet/index.js` | 237 | 8.08 |
| `ui/settings/window.js` | 133 | 8.21 |
| `ui/light-sheet/form-values.js` | 39 | 8.67 |
| `core/volume-geometry.js` | 445 | 6.00 |
| `effects/soft-shadows/overlays.js` | 295 | 6.13 |
| `light/types/directional/index.js` | 139 | 9.31 |
| `effects/bounce/draw.js` | 153 | 6.53 |
| `effects/soft-shadows/walls.js` | 328 | 6.88 |
| `ui/light-sheet/presets.js` | 386 | 6.91 |
| `effects/soft-shadows/diagnose.js` | 154 | 7.84 |
| `light/marker/control-icon.js` | 392 | 6.93 |
| `core/directional-geometry.js` | 169 | 6.99 |
| `effects/soft-shadows/detection.js` | 283 | 7.12 |
| `host/settings/migration.js` | 339 | 7.13 |
| `effects/exposure.js` | 220 | 7.16 |
| `effects/volumes/shader.js` | 476 | 7.31 |
| `effects/volumes/build.js` | 235 | 7.17 |
| `effects/volumes/draw.js` | 167 | 8.59 |
| `effects/volumes/sight.js` | 121 | 8.04 |
| `effects/volumes/lights.js` | 77 | 8.15 |
| `effects/volumes/tokens.js` | 84 | 8.15 |
| `effects/volumes/diagnose.js` | 119 | 8.48 |
| `ui/light-sheet/field-menu.js` | 194 | 7.39 |
| `effects/bounce/emitters.js` | 155 | 7.66 |
| `ui/sections/volumes.js` | 264 | 7.56 |
| `effects/soft-shadows/index.js` | 337 | 7.91 |
| `effects/bounce/plan.js` | 153 | 7.88 |
| `core/bounce/geometry.js` | 209 | 8.24 |
| `core/spot-geometry.js` | 199 | 8.28 |
| `effects/bounce/index.js` | 190 | 8.28 |
| `host/render/brightness.js` | 91 | 8.28 |
| `effects/soft-shadows/mask-shader.js` | 101 | 8.36 |
| `host/walls/heights.js` | 99 | 8.36 |
| `host/render/companion.js` | 55 | 8.41 |
| `core/bounce/mesh.js` | 227 | 8.47 |
| `host/scene/lights.js` | 74 | 8.77 |
| `ui/sections/gobo.js` | 125 | 8.57 |
| `effects/bounce/rules.js` | 40 | 8.67 |
| `effects/soft-shadows/config.js` | 152 | 9.07 |
| `effects/soft-shadows/spec.js` | 151 | 8.79 |
| `light/look/projection.js` | 91 | 9.68 |
| `ui/scene-config.js` | 89 | 8.81 |
| `effects/bounce/areas.js` | 88 | 8.83 |
| `ui/light-sheet/macros.js` | 222 | 8.89 |
| `ui/sections/soft-shadows.js` | 104 | 8.92 |

### Stages

**Stage 1: shared helpers.** Done on 2026-12-22, items 1 to 7. The table under "Shared helpers" gives each helper's home and what it replaced. "Kind" became "type", the word the sheet uses: the function is `lightType`, and a local that holds its answer takes a qualified name (`sheetType`, `iconType`, `flagged`), never a bare `type`, which Foundry and PIXI use for animations, edges and textures. A preset keeps `kind` as its stored field in `presets.json`, as the flag layout keeps its names.

**Stage 2: the four red files.** Done. Each split keeps `index.js` as the feature and its install order. The parts of a split go in one folder named for the subject; `ui/` and `core/` are grouped the same way.

8. Done: `effects/volumes/` is fourteen files, listed in Part 2. One record holds what an open sheet says of a light, in place of four maps; the beam maths a token is tested against is in `core/volume-geometry.js`; the world look has one reader and one writer in `config.js`.
9. Done: `ui/light-sheet/index.js` keeps `onRender`, `init` and the feature. Beside it in `ui/light-sheet/`: `form-values.js` (reading a form's fields and paths, which the field menu shares), `session.js` (live editing, Preview, core's preview replaced), `layout.js` (what goes where on the sheet), `type.js`, and `tab-nav.js` with `animationTab` and `ensureTab`, which the Volumetrics and Gobo tabs both use. Snapping and Q / E are `ui/canvas/snap.js` and `nudge.js`; the settings window is `ui/settings/window.js`.
10. Done: `light/gobo/` has `config.js` (the settings as read), `textures.js` (images loaded, prepared and freed), `glsl.js` (the gobo patch and its uniform writer, from `projection.js`), `motion.js` (clocks and the per-frame move), `values.js` (a light's uniform values and frames) and `index.js` (the feature, point lights' wraps). The image maths is `core/gobo/image.js` and the frame maths `core/gobo/frame.js`, both pure. `light/look/projection.js` keeps the projection patch.
11. Done: `core/soft-shadows/geometry.js` keeps the mask's maths on the CPU (texel sizing, `segmentOcclusion`, `maskVisibility`, `litShare`). `core/soft-shadows/wall-graph.js` builds the graph and finds a light in it. `core/soft-shadows/mask-meshes.js` holds the shaders and the vertex buffers they read.

**Stage 3: the light types.** Done.

12. Done: `light/types/spot/` is twelve files: `flags.js` (the flag readers, the beam's settings), `aim.js` (`computeSpot`, a dragged target's live position behind `moveLive` and `dropLive`), `shader.js` (the patch; `beamUniforms` is pure, apart from the writer), `type.js` (the definition), `reaim.js` (re-aim and sweep), `marker.js`, `placement.js`, `create.js` (create, convert, revert, names), `overlay.js`, `diagnose.js`, `setup.js` (its keys, labels and log) and `index.js`. Each scores 8.5 or more.
13. Done: `light/types/scaffold.js` holds what Spot and Directional both wrote: `typeScaffold` (setting keys, labels, the debug log, the on / off setting), `lightsWhere` and `createLights` with its retry without levels. `light/types/conversion.js` holds `convertType`, `revertType` and the radius stash. Dependency rule 2 reads a light type as a folder: a file directly under `light/types/` is shared by the types and imports none of them.
14. Done: `host/scene/lights.js` keeps what it says of a source and a document's type. Light names are `light/names.js`, the Visualize set `light/marker/visualize.js`, and the radius stash sits with `convertType` and `revertType` in `light/types/conversion.js`, its one user.

**Stage 4: Soft Shadows and Bounce.** Done.

15. Done: `host/settings/values.js` holds the one settings-window preview. Soft Shadows' three previewed settings and the light sheet's snapping read `previewedSetting`; their own copies are deleted. The light sheet has one live route since: its session changes the light, Soft Shadows and Volumetrics read the light, and the Token sheet alone keeps `previewSheet`.
16. Done: the late detection shape and the mask handover sweep run through `later`, the bulb rings and the settings-preview rebuild through `nextFrame`. The sheet section calls `previewSheet(doc, values)`; the effect's two preview maps are private to `config.js`.
17. Done: `schedule(gap, { instant })` carries a sheet's instant change to the plan that runs, and `rebuildSimple({ instant, wallsBusy, onKept })` calls `onKept` where a directional light keeps its last landing area, and the scheduler passes `waitForWalls`. `scheduling.js` owns the plan and imports it; `setPlanner` is gone. The `active` flags went in stage 1.

**Stage 5: long functions.** Done.

18. Done: `markIgnored`, `placeSections` and five more functions of `ui/light-sheet/layout.js` (4.32 to 7.12); `updateMask`, `drawMask` and `releaseMask` (`effects/soft-shadows/mask.js`, 4.83 to 6.29); `syncSoftVision` and `revealEyes` (`vision.js`, 5.37 to 6.32); `simpleGrid`, `planByCells`, `withinMap` and the door functions (`core/bounce/simple.js`, 5.35 to 6.73); `rebuildSimple` (`effects/bounce/plan.js`, 7.88 to 9.09); `build` and `lightData` (`effects/volumes/build.js`, 7.17 to 7.99); Soft Shadows' `diagnose` (7.67 to 7.84); the gobo preview's `draw` (5.79 to 5.95). Each calls small functions named for what they do. The stage's audit found a spotlight's target left behind when a hook refuses the save; `applyType` now treats a refused save as a failure, and `test/e2e/light-types.spec.js` checks it in Foundry. Frame cost at the gate: at rest 4.79 / 4.60 ms, panning 4.74 / 4.72, zooming 5.43 / 5.54, a flag changed each frame 12.59 / 11.51, measured on a loaded machine; the last figure is owed a run on a quiet one.
19. From the stage 2 audit:
    - Done: Volumetrics has no shared `state` bag. `root.js` owns the root, its age and the tick's frames; `entries.js` the entries, behind `entryOf`, `entriesById`, `addEntry`, `keepOnly` and `clearEntries`; `sync.js` (new, with `sync` out of `draw.js`) the dirty and check flags, the quality built for and the failure notice; `build.js` the rebuild counts; `draw.js` the frame count and its statistics. `makeEntry` declares the whole record, grouped by the file that writes each part.
    - Done: `effects/volumes/state.js` is `setup.js` and holds the feature's id, keys, labels, log and quality. `S`, `L` and `Qof` are `settingKey`, `label` and `volumeQuality`; `roundUp` is in `core/volume-geometry.js`.
    - Done: the one test that used them imports `ui/canvas/snap.js` and `ui/light-sheet/session.js` itself. `ui/light-sheet/index.js` has no `_test`, and `sessions` is private.
    - Done: `isSheetOpen` beside `sheetOpened`; the air's copy of a light's gobo uniforms is `copyGoboUniforms`; `light/gobo/shader.js` (was `glsl.js`) and `core/soft-shadows/mask-meshes.js` (was `mask-glsl.js`) are named for all they hold.
    - Done: `conversion.js` offers the two steps `convertType` is made of, `convertible` and `applyType`. `makeSpotlight` creates its target between them and deletes it when the light's save fails.
    - Done: `light/types/directional/` is ten files: `flags.js` (the flag readers, the rotation on this client's clock, altitude), `edges.js` (`collectSegments`), `shape.js` (the parallel lit area and its reach), `type.js` (the source's data, uniforms and soft-shadow bulb), `marker.js` (the arrow), `orbit.js` (the orbit's frames and clock), `controls.js` (Q / E and the wheel), `create.js`, `setup.js` and `index.js`. Each scores 9 or more.
    - Done: `host/` and `light/` are grouped by subject. `host/`: `lifecycle/` (features, start-up, teardown, wraps), `settings/` (values and their preview, the general settings, Quality, migration), `frame/` (the schedule, interaction, sight pace), `render/` (GPU helpers, shader patching, companions, brightness), `scene/` (canvas, lights, light events, flags), `walls/` (heights, occluders, the edge clock); `index.js` and `log.js` stay at its root. `light/`: `shape/` (polygon, hard cut, shape finish, the mask service), `animate/` (motions, follow, live changes), `marker/` (the control icon, Visualize), `look/` (projection, Brightness 0, dark targets), beside `gobo/` and `types/`; `descriptor.js` and `names.js` stay at its root.

**Stage 6: the hotspots of the cloud scan.** Done on 2026-12-22. CodeScene's scan of `b3b2319` named 15 hotspots below 9. Each scores 10 since, as does every file split from one:

20. `core/soft-shadows/geometry.js` (6.08): `segmentOcclusion(px, py, light, seg)`, `maskVisibility({ graph, loc }, light, px, py)` and `bruteVisibility(segments, light, p, n)` take records in place of eleven, five and five positional arguments. 400,000 random calls give the results of the old file bit for bit.
21. `effects/soft-shadows/mask.js` (6.12), `overlays.js` (6.13) and `index.js` (7.91): `updateMask` builds one job record that the keys, the draw and `maskParts` read. `lightState` gives every record `shapeInfo` and `sweeps`. The fakes of `test/render/soft-pixi.test.js` carry what Foundry's lighting layer does, so three guards written for them are gone.
22. `core/bounce/simple.js` (6.73) and `geometry.js` (8.52): the walk over cells is `reach-walk.js` and the cell helpers `grid-cells.js`. `nearness(grid, start, reach, options)` takes its start cells and a function from distance to strength; `halving(grid, half)` is the usual one. `withinMap(grid, { x, y, r }, ids, options)`. `cutAway` is the difference `simpleAreas` asks of Clipper.
23. `ui/light-sheet/`: `gobo-preview.js` (5.90) keeps the definition and its binding; beside it are `gobo-geometry.js` (where a light's image lies), `gobo-picture.js` (the picture painted on the CPU, byte for byte the old one), `gobo-card.js` (the card and its marks) and `gobo-handle.js` (drag, scroll and nudge). `presets.js` (6.91) keeps the data, capture, apply and storage, and `preset-row.js` the row and its dialogs. `field-menu.js` (7.39) finds a field's default through one function per feature. `index.js` (8.08) lays the sheet out through named steps in the order it had.
24. `light/animate/follow.js` (5.55), `light/marker/control-icon.js` (6.93) and `light/types/spot/index.js` (8.75): each hook handler is a named function, registered in the order it had. In Follow a "link" is the stored flag and a "pairing" the link with its token.
25. `effects/exposure.js` (7.24) and `test/render/volume-pixi.test.js` (8.04): the page's code is `test/render/volume-pixi-page.js`, an ES module the page imports, with one function per step. Four steps that asserted nothing went; the specs in Foundry cover them.

Shared since: `dragCopies()` and `documentOf` in `host/scene/lights.js` (five and seven copies), `hundredths` in `core/flag-schema.js` (four). The `?.` and `??` reads these files held on values Foundry always supplies went, each checked against Foundry 14.371's source. A state that does occur (no layer between scenes, no mesh before a first draw) has one named reader. The stage's three audits found one change of behaviour, the field menu reading a field after its preset lookup, which was put back. The bugs they confirmed in the code as it stood were follow-up items 39 to 48; all are fixed, each with a spec. Frame cost at the gate: 2.1 ms at rest and 2.4 ms panning, against 2.3 and 2.5.

The scan lists hotspots alone. The files of the baseline table that are neither listed here nor in an earlier stage keep their scores until a later stage takes them.

**Rulings.** Follow-up items 30 to 36 change behaviour or delete something another module might use. Each has a recommendation, and the pass goes on by it unless Mark says otherwise. Items 30 and 31 each need a render check and a look in Foundry before they land.

### Shared helpers

Each is written once and adopted at every site.

| Helper | Home | Replaces |
|---|---|---|
| `pointInPolygon`, `convexHull`, `segDistance`, `circle`, `polygonArea`, Clipper paths (`toPath`, `fromPath`, `offset`) | `core/polygon.js` | Two to five copies each across `core/soft-shadows/geometry.js`, `core/bounce/geometry.js`, `core/volume-geometry.js`, `core/spot-geometry.js`, `effects/volumes/index.js`, `light/marker/control-icon.js`, `effects/soft-shadows/detection.js` and `vision.js`, `light/shape/hard-cut.js`, Directional. `segDistance` keeps `core/soft-shadows/geometry.js`'s epsilon, which mirrors the GLSL. |
| `lightSources()` | `host/scene/lights.js` | `canvas?.effects?.lightSources?.values?.() ?? []` at 17 sites in 11 files |
| `layerShaders(source)` | `host/render/shader-patch.js` | The walk over a source's layer shaders, written nine times |
| `gridSize()` | `host/scene/canvas.js` | `dimensions?.size ?? 100` at 18 sites, and `pxPerUnit` rebuilt by hand at three |
| `rebuildLights(lights, label)` | `host/scene/light-events.js` | Four loops that rebuild lights at a pace (Spot's sweep and re-aim, Motion, Directional's orbit) |
| `copySortKeys` | `host/render/gpu.js` | The sort-key list at five sites |
| One reporter with a once-per-key form and an every-time form | `core/report.js` | About 70 `console.error` and `console.warn` sites that `api.status().failures` cannot see |
| A missing path reported by `wrapPath` itself, with the caller's sentence on the consequence | `host/lifecycle/wrap.js` | Five ways of reporting a missing method, and six callers that report nothing |
| `isRunning(id)` | `host/lifecycle/feature.js`, which keeps each part `defineFeature` made | The running state held three times: `running` in `host/settings/values.js`, the status, each part's own `active` |
| Limits and normalisers beside the defaults | `core/flag-schema.js` | Volumetrics' limits typed in the normaliser and again in the sliders; a directional light's altitude clamped four ways; Motion's defaults repeated |

### Splits

Each file's `index.js` keeps the feature object and the install order, so the snapshots in `test/unit/entry-cases.js` hold. A part takes `host` in `init` and installs through it when its file is split (Spot, Directional, `light/types/base.js` and the light sheet still import the services).

### Soft Shadows and Bounce

Both are split already, and their imports run one way. What stands:

- A light's record (`source[KEY]`) has 33 fields written by six files. `lightState` now makes it; its fields want declaring by owner (mask, shapes, timing) once detection moves onto the mask.
- Bounce: the name Simple survives in every Bounce name though it is the only method.
- An effect names a type in three places in Soft Shadows (`overlays.js` reads the spot flag's target, `config.js`); a descriptor field would carry it.

## Part 5: Tests against the real application

A test that runs against a hand-written stand-in for Foundry proves how the stand-in behaves. The stage 5 audit showed the cost: a fix that leaned on what Foundry does with a refused save passed only after three stand-ins were edited to agree with it. The first two specs written against Foundry itself found three places where the stand-ins and Foundry differ: a directional light's shape is the whole scene while Soft Shadows is on, its placeholder radius follows the scene's units, and altitude nudges sent faster than a save returns do not add up.

**Rule.** Anything that touches documents, hooks, light sources, sheets, settings or the canvas is tested in Foundry with a spec in `test/e2e/` (`npm run test:e2e`). A spec imports Penumbra's own files by URL where it needs a value the API does not give. A stand-in stays only for a behaviour listed under "Stand-ins that stay".

**Tests that need no change.** 23 files (231 tests) run Penumbra's own maths and shaders on plain data or raw WebGL with nothing standing in for Foundry: the `core/` geometry suites, `bounce-simple`, `soft-shader`, `volume-render`, `volume-walls`, `gobo-bulb`. Three more test the repository's tooling.

**Stand-ins that stay.** Each covers something Foundry cannot be made to do on demand:

1. A part that throws while it starts, and the GM's notice for it (`start`, the `broken` variant of `entry-cases`).
2. A failure inside a call Foundry owns: a uniform write, a hard cut, Wall Profile throwing, a draw that throws.
3. A controlled clock: frame budgets, slot order, delayed work, the state before `canvasInit` (`schedule`, the timed rows of `edge-clock` and `sight-pace`).
4. GPU capability branches: WebGL 1, no half-float targets, a shader source the patch cannot take (`gpu`, `host-shader-patch`).
5. Exact pixels: the GPU mask against the CPU reference, and shader values at chosen points (`exposure`, `gobo`, `light-blend`, `projection`, `sealed`, `shader-stacks`, `spot-shader`, and the pixel rows of `soft-pixi` and `volume-pixi`). These run the real shaders; the stand-in is a setting or a cut-down copy of Foundry's fragment, and one spec per patch confirms Foundry's own shader takes it.

**Replacement order.** One suite at a time: write the spec, run it in Foundry, delete the stand-in suite, list what the spec leaves out.

| Stand-in suite | Tests | State |
|---|---|---|
| `directional-mock` | 55 | Done: `test/e2e/directional.spec.js` (7 tests) and `light-types.spec.js`. Left out: a drag copy's first frame, the wheel over a hovered light, the animated projection's figures. |
| `spot-mock-cases` (3 variants; two modelled shader sourcing Foundry 14 does not use) | 90 × 3 | Done: `test/e2e/spot.spec.js` (10 tests, with the real mouse for placement and a target drag) and `light-types.spec.js`. Left out: a drag copy's first frame, the Visualize overlay, a uniform write that fails (an injected failure, reason 2), and motions and token follow, which go with their own suites. |
| `follow`, `live` | 33 | Done: `test/e2e/follow.spec.js` (5 tests, with a real token drag and the real menu) and `live.spec.js` (4 tests, a GM's page and a player's). The follow spec found the panel kit's menu losing every second choice (fixed in panel kit 1.11.1). Left out: a token drag that is cancelled, and a token's height read from Wall Profile's eye. |
| `bounce-mock` | 60 | Done: `test/e2e/bounce.spec.js` (8 tests on two rooms with a door, a lamp and a token). It found an open door's glow counting as dim light when its lamp's Dim light is off (fixed). Left out: Slow Doors' panels and a raised wall over a doorway, a spotlight's reach, a dragged light's copy, the scene sheet's unsaved values, and the report of a failed lit test. |
| `light-config`, `sheet-markup` (a hand-written light sheet) | 89 | Done: `test/e2e/light-sheet.spec.js` (10 tests on Foundry's own sheets: the light sheet's layout, live saves, the Preview switch, the Light type buttons, Brightness, the right-click menus, presets, the settings window, the scene sheet and the token sheet). It found the radius boxes losing an edit with Preview off (fixed). Left out: the gobo preview card, a dropped macro, Light snapping, the weighted Elevation slider, the sheet with Compact off, and a player's sheet. The whole-markup snapshots go: they guarded the file moves of the restructuring. |
| `light-readers-cases` (2 variants) | 71 × 2 | Done: `test/e2e/light-readers.spec.js` (3 tests on a point light, a raised light, a spotlight and a directional light: each one's source, descriptor, mask, bulb, shader patches, Bounce emitter and air; then the same with Soft Shadows off, and with Spotlights and Directional lights off, after a reload). The call trace and the expando snapshots go: they guarded the restructuring. Left out: the figures of each light's Soft Shadows spec and volume data, which the render tests pin. |
| `entry-cases` (4 variants) | 45 × 4 | Done: `test/e2e/startup.spec.js` (4 tests: every feature started with its settings, keys, tools and API; Spotlights, Directional lights and Bounce switched off and the page reloaded; a light dragged with the mouse under each Light snapping choice; W A S D). The world runs the real libWrapper, so that variant is the application itself. `broken` stays as `entry-broken.test.js`: a feature that throws while starting cannot be staged in Foundry (reason 2). Left out: the warning for a standalone module still active (none is installed), and the call-order pins, which guarded the restructuring. |
| `presets`, `presets-read`, `migration` (world run) | 40 | Done: `test/e2e/migration.spec.js` (3 tests: old flags and settings planted in the real world and copied, each sun made a directional light, Volumetrics' own step, and a player's page that writes nothing) and `presets.spec.js` (3 tests; the import test writes a presets file through the sheet's Import button, and the spec deletes the folder from the test data path after each test). The planners and the built-in presets' data stay as unit tests on plain data. Left out: old client settings copied from the browser's storage (they would switch Soft Shadows off for the test browser). |
| The interplay rows of `soft-pixi` and `volume-pixi` | about 170 | `soft-pixi` done: `test/e2e/soft-shadows.spec.js` (13 tests) covers, in Foundry, the drawn mask against the worked-out one, low and hanging walls for the picture and the rules, Default Wall Height, a token's light, the soft edge counting as lit, deferred drawing and the kept mask, a moving door, the bulb rings, a directional light's mask following the view, the vision edge with a tall token shown over a low wall's shadow, the settings preview, Visualize, old flags, and the Soft Shadows fields of the light sheet and the Token sheet. 21 of its 48 rows went. The 27 left are exact values (the vision edge's inset and shares, a copied mask beside one drawn whole, a pool's clip, texel density by Quality, a ring on a drag copy) and a draw that bypasses `_configureShaders`, which Foundry cannot stage. `volume-pixi` done: `test/e2e/volumes.spec.js` (7 tests) covers, in Foundry, one drawing per light of each kind, a wall and a window across a beam, the cut to a token's sight, this client's switch with Shift+Alt+V and daylight, the Volumetrics tab (fields, live edits, Preview, re-render, closing unsaved, no tab on a target), the world and scene looks with both save buttons and the Scene sheet's Clear, and a dragged light. 43 of its rows went. The 40 left read drawn pixels and shader values (a wall's cut, a token's share of the air, sight strips, texture sizes by Quality) and the drag with no preview light. |
| The seam stubs that a real scene serves as well: `brightness-off`, `drop-source`, `field-defaults`, `host-lights`, `host-occluders`, `occluders`, `soft-heights`, `light-events`, `motion`, `interaction`, `lifetime`, `spot-target-dark` | about 180 | Done: `test/e2e/walls.spec.js` (4 tests on a scene with one wall of each kind, Wall Profile's heights and Slow Doors' door edges: the wall reader option by option, each effect's reading, Default Wall Height, token eyes, Advanced Vision off) and `seams.spec.js` (4 tests: Brightness 0, a light made darkness and back, what the host reads from the canvas, an interaction settling, the motion API and its save warning). Kept on plain data: `shape-maths` (span cover, a wall in line, the hard cut's wedge), the maths rows of `brightness-off`, `host-lights` and `motion`. Kept with a reason: `occluders-failures` (a failing Wall Profile or shape cannot be staged), `lifetime` and `light-events` (a registry's order and refusals, and a thrower reported). Left out: glass door pieces, a second level in view, a spotlight's beam walls and Soft Shadows' rooms (both private and built on the reader the spec covers). |
