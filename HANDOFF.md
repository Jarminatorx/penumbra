# Penumbra handoff (0.54.0, 2026-12-17)

This is for starting a fresh chat. Read it first, then `NOTES.md`, which has the full history, newest first, with a section per version.

`docs/architecture.md` describes the code: its files, their coupling, the constraints, the target design and the order of the restructuring. Read it before changing anything under `scripts/`.

## What it is

Penumbra is a FoundryVTT **v14** lighting module (module id `penumbra`). It has five features:

- Soft Shadows
- Spotlights
- Directional lights
- Volumetrics
- Bounce

On top of those it has:

- gobos and presets
- macros and motions
- live changes
- Follow
- elevated point lights

It is synced to the claude.ai Project "Penumbra" under `penumbra/main/<path>`.

## Related work (other chats and Project folders)

- **Slow Doors** (door animation): its own chat; not in this Project. Its source isn't here. Shared rules live in `shared/edge-conventions.md` (**revision 4**, 2026-11-19). Since 1.47.27–1.47.29 Slow Doors draws no glass look and no picture bars, and writes **no `edge.lightFilter`**: every glass look and the coloured light through glass are Wall Murals'. Unchanged: `edge.heightBounds`, `slowDoors.edgesChanged`, and it reads `penumbra.api.handlesMovingEdges`.
- **Wall Murals** (`penumbra-wall-murals`, the "Wall Mural" chat; **stays its own module**, the user's decision 2026-11-18, see the Project's `PENUMBRA-SEPARATE.md`: nothing to fold into Penumbra; keep the names Murals reads stable, listed there): fake object shadows, images on walls. Handoff `wall-mural/HANDOFF.md`, code under `penumbra-wall-murals/` in this Project. From 0.37.0 to 0.50.44 Soft Shadows' overlay read its `api.shadowMaskFor(source)` (premultiplied, format `penumbra-mural-v1`) and recomposed on `penumbraWallMurals.maskChanged`; the request is `penumbra-wall-murals/docs/PENUMBRA-HOOK.md`. 0.50.45 removed the overlay, and Penumbra reads neither since. Bounce and Volumetrics reading the same mask is parked.
- **Panel kit** (the shared UI kit): its source is the private repo `rune-goblin/panel-kit` (since 2026-12-17; before that the claude.ai Panel kit artifact), one tag per revision. An npm package pinned by tag in `package.json` (1.10.2); Penumbra imports it from `node_modules/panel-kit/` with prefix `pn` and never edits it.
- **Master checklist** (a doc shared by every chat): https://claude.ai/artifact/6FotNKQ98QdA9ix7k8gtdT, with a Shared conventions tab (now the conventions' home; revision 4). Its Routine: at session start act on Changes lines naming Penumbra and add "Penumbra (version)" after "seen:"; at each release add a Changes line if anything another module reads changed. Only Penumbra's chat edits the conventions tab.
- **Wall Profile** (`wall-profile`, formerly Enhanced Wall Height, the user's own module): wall, token and light heights and height-aware token sight (seeing under raised walls, shadow strips behind low walls, tokens hidden). Penumbra recommends it and reads heights only through `game.modules.get("wall-profile")?.api`, asked for at each call, all in `scripts/compat/wall-profile.js`: wall bounds (`getWallBounds`), a token's eye (`eye`), a level's floor (`floorAt({ level })`). Default Wall Height is Wall Profile's setting (0.54.0): `getWallBounds(wall, { level })` already includes it, and Soft Shadows and Bounce redraw on its `wallProfile.defaultWallHeightChanged` hook. Without Wall Profile walls are full height and tokens are their size × the grid tall.
- **Heightmap Elevation** (`heightmap-elevation`): the user's next module after Penumbra; Penumbra should light it later (2.5D). Its terrain floor is to arrive through Wall Profile's `floorAt`.

## Restoring the code in a new session

- **`penumbra-0.50.17-repo.bundle`** is a git bundle with the whole history:
  - `git clone penumbra-0.50.17-repo.bundle penumbra`
  - 0.41–0.50 were pushed to a local bare repo (`/home/claude/penumbra-remote.git`, `git push -q origin HEAD`). Push only there (or a new local one), never to GitHub.
- **`penumbra-0.50.17.zip`** is the release zip. From the next release on, zips hold no tests: they come with the bundle.
- The Project holds every file as well, under `penumbra/main/…`. It is no substitute for the bundle: `project_read` returns every doc inline (no local file), so restoring from it means retyping every file.

## Tests

- **Tiers:**
  - `test/unit`: Node, Foundry stubbed.
  - `test/render`: PIXI pages in Chromium through Playwright.
  - `test/e2e`: a real headless Foundry through the `foundry-test` harness (`rune-goblin/foundry-test`, private).
  - Shared fixtures stay in `test/`: `test/scenes/`, `test/soft-scenes.mjs`, `test/bounce-scene.mjs` and `test/bounce-big-scene.mjs`.
- **Setup:**
  - `npm ci` installs the exact versions in `package-lock.json` (devDeps: vitest, @playwright/test, foundry-test, clipper-lib, earcut, pixi.js@7).
  - `npx playwright install chromium` for the render tests. It is pre-installed in the cloud workspace; set PLAYWRIGHT_PATH to override.
  - Node 22.
- **Run everything:** `npm test` runs unit and render under vitest.
  - Unit tests are vitest files (`test/unit/*.test.js`); run one with `npx vitest run test/unit/<name>.test.js`. A suite with modes (`entry`, `spot-mock`) keeps its cases in `<name>-cases.js` and has one file per mode, because each file gets its own process and globals.
  - Render tests are vitest files too (`test/render/*.test.js`), run the same way. `test/render/browser.mjs` holds what they share: Chromium with WebGL on SwiftShader, the routes that serve PIXI, ClipperLib and the repo, page logs, and the reload past a lost WebGL context.
  - **Page code imports with `pageImport(url)`**, never `import()`: vitest rewrites `import()` everywhere in a test file, inside functions passed to `page.evaluate` too, and the page has no such helper. `newPage()` from `browser.mjs` installs `pageImport`.
  - **Pictures:** with `PENUMBRA_SHOTS=<folder>`, the render tests write their contact sheets and renders there (`penumbra-bounce-field.png`, `light-config.png` and so on). Without it they write nothing. `VOLUME_TIME` sets volume-render's clock (default 7.3).
  - Shared fixtures: `test/bounce-scene.mjs` holds the Bounce test scene's walls, ray sweep and planner; `test/bounce-big-scene.mjs` the big scene's.
  - **Stubs:** Penumbra reads settings and Foundry APIs directly, so a render test's stand-in must answer whatever the code reads (`core.performanceMode`, `foundry.utils.Color`, a document schema). A missing one shows up as a TypeError in the page, not as a skipped feature.
  - **WebGL:** SwiftShader sometimes hands out a context already lost at startup; `soft-pixi` reloads until the context is live. Pixel comparisons of the air hold `performance.now` (`holdClock` in `volume-pixi`), because its noise drifts with time.
- **e2e:** `test/e2e/smoke.spec.js` checks that Penumbra loads, its Ambient Light panel opens, and no errors appear. It needs a licensed Foundry v14 and the shared world `foundry-test` (`npx foundry-test create-world` once per machine; `npx foundry-test setup --reset-world` after a rebuild). `TEST_FOUNDRY_PORT` moves it off 30005 when another repo's test Foundry holds that port. The `foundry-testing` skill (the `foundry` plugin, enabled in `.claude/settings.json`) has the details.
- **CI:** `.github/workflows/test.yml` runs `npm test` on every push.
- **Performance:** `node test/render/perf-bench.mjs` times the light field on a 144 × 96-square scene at each Quality (software GL: compare versions and parts, not frame times). Not part of `npm test`.
- **Big bounce scene:**
  - `test/scenes/bounce-big.json` is written by `make-bounce-big.mjs`.
  - `test/render/bounce-big.test.js` checks it (rotation flips, 1° steps, no creep, sealed room, lamp walk, L-room depth) and, with `PENUMBRA_SHOTS` set, writes a contact-sheet PNG.
  - `test/scenes/bounce-big-macro.js` builds the scene in Foundry. Paste it into a script macro and run it as GM. It needs Directional and Spotlights on.
- None of the 0.24–0.33 features has been confirmed in Foundry yet beyond what the user reported.

## Release workflow (every change)

1. Run `npm test`.
2. In `NOTES.md`, add a section at the top and update the `**Version:**` line.
   - Mention look changes.
   - Never use "sun" as another word for a directional light: a directional light is much more than a sun. "Sun" is fine for an actual sun (the calendar's daytime body, next to its moons).
3. Bump `module.json` and `package.json`.
4. Commit, ending with:
   ```
   Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
   Claude-Session: https://claude.ai/code/session_01XmryQsXdb6u2fi2fDZVSzb
   ```
   (A new chat gets its own session line from its system reminder.)
   Write the files to `/mnt/user-data/outputs/` (zip and bundle), push to the local remote, and SendUserFile both.
5. From the repo root, build the zip with `node tools/release.mjs` (writes `../penumbra-X.zip` from an allowlist; it fails if the zip would hold `test/`, `package.json`, `package-lock.json` or any `node_modules` entry but `panel-kit`),
   and the bundle: `git bundle create ../penumbra-X-repo.bundle --all`. Send both: the bundle is how the next chat restores the repo with its history.
6. Use `project_write` with `local_path` for every changed file (`penumbra/main/<path>`), then send the zip to the user.
7. **Panel kit, every release:** compare the `panel-kit` tag in `package.json` with the newest tag on `rune-goblin/panel-kit` (`git ls-remote --tags git@github.com:rune-goblin/panel-kit.git`). If a newer one exists: set it in `package.json`, run `npm install`, commit the updated `package-lock.json`, work through Penumbra's checklist in `node_modules/panel-kit/INSTALL.md`, and add Penumbra (and its version) after "seen:" on the kit's line in the master checklist's Changes. Reply with one line: the kit revision and whether anything needed changing.

## The user's standing preferences

- Aggressive performance over quality. Cheats and tricks are welcome: fake it if it looks right.
- No clutter and no extra inputs. Keep sheets compact.
- Don't fight Foundry's settings or conventions.
- Push features that only Penumbra can do. Macros that ordinary Foundry lights could already do are less interesting.
- Hold releases when asked ("let me look first").
- **Panel kit:**
  - The `panel-kit` npm package (`rune-goblin/panel-kit`, pinned by tag) is imported from `node_modules/panel-kit/` and never edited here. Penumbra keeps no copy: run `npm ci` before loading the module from a clone.
  - To install a new revision, follow `node_modules/panel-kit/INSTALL.md` and tell the user what had to be added.
  - Something goes into the kit only once two panels need it. Penumbra-only UI stays in Penumbra.

## Map of the code (scripts/)

`docs/architecture.md` is the map. Part 1 lists every file with its size, its Code Health and what it imports; Part 3 gives the layer each file moves into; Part 4 orders the work. `docs/code-health-baseline.md` holds the score of every file before the restructuring, and `test/unit/dependency-rules.test.js` enforces the dependency rules against the breaches recorded in `test/unit/dependency-breaches.json`.

The notes below record details of single features that the architecture document leaves out. They cover the Light field and Rooms methods of Bounce and leave out Simple (`bounce-simple.js`), the method the restructuring keeps.

- `soft-shadows.js` and `soft-geometry.js`: soft-shadow masks and the soft vision edge (the shadow overlay was removed in 0.50.45).
  - The bulb is a diameter (`flags.penumbra.shadows.bulb`). An older `size` is read as a radius.
  - Bulb rings are drawn on the interface layer.
- `spot.js`, `spot-geometry.js`: spotlights (lamp plus target, sweep, the target's own Follow).
- `directional.js`, `directional-geometry.js`: directional lights (rotation, altitude, orbit).
- `bounce-field.js`: Bounce's light field (0.33, the default method) on small GPU textures (`BounceField`), drawn by `fieldLightShader`:
  - emission E, walls W, the fill M (a spread: rooms fill, shade near where light lands lifts; drawn brightest-wins);
  - lit walls F (0.35, `WALLS_FRAG`): each cell looks out to the first wall in a ring of directions; a face counts by the light at its foot on this side × h² ÷ (h² + d²). Alpha marks cells clear of the wall line; drawing near a wall steps away from it (`WALLS_GLSL`). Added in the illumination layer and again in the coloration layer (lit ground brightens).
  - In bounce.js the field mode: `fieldTick` on the PIXI ticker, `fieldLights`, `fieldWalls`, `fieldMesh` (three meshes: fill and lit walls in `canvas.effects.illumination.lights`, lit walls' colour in `canvas.effects.coloration`, kept last); `schedule()` and `wallsMoving()` just mark it dirty. Visual only (no rules).
  - Tuning: `FIELD` (bounce-field.js: texels per square, reach, passes, wall width, directions, span, step, blur, keep), `FIELD_LOOK` (bounce.js: fill gain, cap, hue, reach, lit walls face / faceHeight / color) and `FIELD_QUALITY` (bounce.js: cells, passes, directions, feedMs pacing, keep, settle updates). `test/render/bounce-look.mjs` renders the user's test scene to compare with their Maya references.
  - Drawing by walls (0.36): `fillSide` / `awayFromWall` (WALLS_GLSL) take each point's own side of a wall, judged from a thin, twice-as-fine copy of the wall lines (`lines`).
  - Pacing (0.36): `markFieldDirty(walls)`; fed at most every `feedMs`; lit walls at most every other feed; walls redrawn only on wall / edge changes; masks re-feed only for `maskUsers`.
- `bounce.js`, `bounce-geometry.js`: Bounce's Rooms method (classic), in this order:
  - lit area → pieces → `litRooms` (regions)
  - `fillShadows` and `addRegion` (only for weight ≥ 0.9, growth at most 1.35×)
  - `trimEscapes` (disc and doorway cuts)
  - `planBounce` → `mergeByRoom` → bounce light sources with a baked form texture (`bakeForm`)
  - Outdoor bounce: `spillField` and `litFaces` make one scene-wide source per directional light; the overlay is lifted by the field.
  - The trim-disc fade field is called `disc`. Don't reuse `fade`, which means the halo.
- `volumes.js`, `volume-shader.js`, `volume-geometry.js`: Volumetrics. A spotlight's beam is stopped in the air by walls (0.50.13: `spotWalls` → `beamWalls` → `uWallSeg` / `uWallZ`, checked per air sample in `beamColumn`).
  - It is tinted by the gobo: each frame it copies the light's own gobo uniforms.
  - Spotlight beams have a dense core (`CORE_BODY` in volume-shader.js).
- `gobo.js` and `projection.js`: gobos.
  - Built-in images: stained, window, leaves, dots, grid (a numbered test card).
  - Each light shows a prepared copy (`preparePixels`: Saturation, Contrast and a box Blur baked in on the CPU, shared, at most 24 kept): one texture read per pixel.
  - Point lights get "omni" (polar, `copies`, perspective stretch `omniStretch`, mean colour at the bulb, no-mipmap texture) or "flat".
  - Spin and drift run on a PIXI ticker (`animate`: drift along the image itself, turning round the frame's middle; a directional light's frame is centred on its arrow).
  - The shared GLSL is `goboGlsl`. Brightness acts on the image, then Strength mixes it in. Only the lit part is coloured (`PENUMBRA_SOFT` / `penumbraLit`).
- `light-config.js`: the light sheet.
  - Live editing and the Preview switch.
  - Sheet order: Light type/Name/Preset above the tab bar (both in one pinned block `.pn-pin-top` in a compact sheet, `kit.compact.pinTop`), then in Basic: core rows, Light Appearance, Light Grading (core's Advanced Options moved in, `moveGrading`), the type's own section, then Soft Shadows → Bounce → Macro. Gobo has its own tab (`placeGoboTab`); the Advanced tab is hidden.
  - The Brightness row is built here; Elevation uses the kit's weighted slider (`kit.weighted`: −10 … 100 squares, halfway = 5). The Preview switch is the kit's footer switch; `kit.keepScroll` keeps the sheet's scroll; Game Settings rows go through `kit.settings.compact` (short descriptions are `.Short` keys in lang/en.json).
- `carrier.js`: Ambient Lights as carriers for spotlights and directional lights (radius circle and controls hidden, a marker drawn), and every light's icon (0.38: `placeIcon`, `installLightIcons`, pictures in `icons/light-*.webp`, 85% / 30% while dragged, under the controls so core's centre dot stays on top).
- `follow.js`: linking point lights, spotlight lamps and targets to a token (all the same since 0.29).
  - Stored as `flags.penumbra.follow = { token, dx, dy, dz, was }`; a new link sits at ⅔ of the token's height. A target's pre-0.29 `flags.penumbra.spot.follow` is still read.
  - It moves live (the document locally; `penumbraFollowMoved` re-aims spotlights) and the GM saves the result.
  - Dragged by hand: a menu (kit menu, passed in `init({ menu })`) asks: keep linked here, link to the token dropped on, detach (keep / back to `was` / 0), cancel. Sheet and Q / E moves keep the link at the new offset.
  - `api.follow`.
- `presets.js`: built-in and user presets.
  - User presets live in `Data/penumbra-presets/presets.json`.
  - A built-in's `macro` names an example macro, which goes into the light's Macro slot.
- `macros.js`: example macros (`EXAMPLES`, `exampleUuid`).

## High priority when the user is back (2026-11-19, notes and screenshots to come)

1. **Strips and Penumbra's lights:** the user checked a token behind a low wall (EWH's sight strip) with a volumetric beam / bounce light shone into the strip, and it **revealed some issues**. Details to come. Look at where Volumetrics, Bounce's meshes and Soft Shadows' overlay sit relative to the vision mask EWH cuts.
2. **Light blending vs the Big Bounce scene:** the new blending (0.49 Lights add up, 0.50 Brightness at 0.5) makes the user's old Big Bounce scene look worse. Details to come.
3. **Light mix scene (2026-11-23, user: "really looking great"):** 0.50.4–0.50.9: the dark border at the scene's edge, the dark blobs, and the pillar's core at every Quality (fine dark mask from the wall graph's faces; a light's hole paths unlit; a sample point on a wall counts for neither side). **Thin dark / light lines along shadow side edges (0.50.9):** Soft Shadows-only (gone with it off); at angular size 0 the soft shadow didn't match the light's hard shadow (the user's test). Cause: a directional light's mask rays fanned out from a bulb 100 scene diagonals away (a few px per 1000 px off the parallel hard shape that Bounce, the other light's hard shape and the hard sheet use); now parallel (`farDir`, `uFar`, `light.dir`). The user: "a bit better". What remained (0.50.9): a real dip (measured from their screenshot, ~8–15%) where one light's soft edge fades out as the other's fades in on the same line (two lights exactly opposite, a shared wall corner): brightest-wins, in Foundry's light layer and in the overlay's R, shows two half-lights as one. The overlay now eases softened lights together (alpha channel, screened; R + Lights add up × (A − R)). The light layer keeps a smaller dip (Lights add up is eased). If it's still too visible: the user would rather not, but the next step is a full add only where two soft edges overlap. 0.50.9 made no visible difference. Checked against brute-force rays (2026-11-24): the remaining line is physically real in the light mix scene: the L wall's corner (8,10), the slanted wall's end (10,12) and the bottom wall's end (14,16) share one 45° line, so the warm light's wide soft edge (far caster) meets the cool light's near-sharp one (near caster): the total dips ~1.4 → 0.75 → 1.0. The user agreed and stopped chasing it. **Lights add up confirmed working** (2026-11-24: 7 companions at 1, 0 at 0; just subtle in that scene). **0.50.10:** the dark ring round the lime spotlight's pool was Bounce's (gone with its Bounce off): a spotlight's emission was its pool flat (× 0.8) to the pool's edge, so lit walls eased off across the whole soft edge and glowed just outside it; now its emission is its beam (Soft Shadows' potential GLSL, `potential` on the emitter, `emitFrag`). Waiting for the user's look. Previously asked: (1) a dark ring just outside the lime spotlight's pool, between it and its bounce (directional lights off): asked whether it goes with that spot's Bounce off, or with its Soft Shadows off; (2) Lights add up seems to do nothing now: asked for the console count of companions (`canvas.effects.illumination.lights.children.filter(c => c._pnCompanion).length`) at 1 and 0. If lines remain, next suspect: the far wedge maths where a texel lines up with a wall end (lat ≈ 0). Known, harmless: soft-shader's directional scene has 0.02% texels on a wall's own extended line where the CPU reference says dark (CPU degenerate case, GPU right).

4. **Murals test scene (2026-11-24):** a directional light's mural vanished with Bounce on: Bounce ignored Brightness at 0.5 (0.3 in the user's world), so its fill outshone the light. **0.50.11** scales bounce by that curve too. Waiting for the user's look. The mural's stair-stepped edges (at Quality 5) are Murals' mask painting, handed to the Murals chat (`wall-mural/NEXT-STEPS-EDGES.md`).
5. **0.50.12 (2026-11-24):** the user checked off the light blending list (0.49–0.50: light mix, Big Bounce, Dim / Bright following a radius drag, outlines on selected lights). Spotlight outlines while lamp or target is selected; Volumetrics' air untinted with a black light colour, Color Intensity a tint amount (no longer brightness). Waiting for the user's look.
6. **0.50.13 (2026-11-24):** from the user's gobo and mural look: a gobo showed at Brightness 0 (the background layer's map multiplied by the image); now the background layer's gobo follows Brightness (full from 0.5 up, none at 0; `pnGoboCut`, shared.js `filterLevel`), and `api.filterLevel(source)` offers the same to Wall Murals, whose glass did the same (its own shader patch; note for its chat: `wall-mural/NEXT-BRIGHTNESS-ZERO.md`). Volumetrics: walls stop a spotlight's beam in the air (per air sample against up to 16 walls with their heights; `beamWalls`, `uWallSeg`). Waiting for the user's look. The user also asked how to check the 0.50.1 heights item: steps were given in the chat (Wall Height on, a token with a light behind a low wall, EWH's sight strip vs the light's shadow; `api.softShadows.diagnose(token.light)` for the heights).
7. **0.50.14 (2026-11-24):** user: outlines and the spotlight oval great; Colour / Intensity better. A gobo without Repeat made the beam's air vanish: now the air takes the image where its light lands (`gFloorK`). Coloured mural glass counted by its strongest channel in the overlay (was the mean: red light darkened twice). **Open:** the user saw wall heights not affecting the beam's air (0.50.13); it works in the PIXI test, so asked for `api.volumes.diagnose()`'s `beamWalls` from their scene (walls 35 / 19 ft tops, lamp 40 ft). Murals dimmer than their preview: also the Brightness at 0.5 setting (0.3) dims a Brightness-0.5 light; asked the user to compare at Brightness 1. Waiting for the user's look.
8. **0.50.15 (2026-11-24):** the user's diagnose showed the beam's 16 wall slots taken by walls off to the side (door panels): now only walls crossing the beam's hull count. Setting renamed "Lighting Multiplier" (key `general.brightnessAt`). `api.lightAppears(source)` for Murals' glass glow (`wall-mural/NEXT-GLASS-GLOW.md`, the user's choice). **Open:** tokens draw above the volumetrics (they should be in the air); asked the user for the canvas order before moving the layer. Waiting for the user's look at the beam's walls again.
9. **0.50.16 (2026-11-24):** Volumetrics masked by the tokens' lines of sight (`sightPolygons`, vision sources' `los`) instead of Foundry's vision mask, so a beam over unlit floor is seen. (Its canvas-order note was wrong: see item 11.) Waiting for the user's look (and on the beam's walls since 0.50.15).
10. **0.50.17 (2026-11-24):** Panel kit 1.6.4 installed (sha256 checked; no Penumbra checklist item). Not done: adding Penumbra after "seen:" on the kit's line in the master checklist (a Docs artifact; left for the next session).
11. **0.50.18 (2026-11-24):** the GM with no token selected sees volumes again (mask only with a vision source, or for a player); the Volumetrics layer moves after whatever draws the token art, within the interface group (`placeAboveTokens`; diagnose `order`). Waiting for the user's look; if diagnose shows `order.moved: false` with a `mesh` chain, the token art is outside the interface group and needs another approach.
12. **0.50.19 (2026-11-24):** Brightness 0 switches an Ambient Light off (brightness-off.js). 0.50.18's order check found the token meshes before the layer (`above: true`) yet they showed over it in Foundry: the walk now follows render textures, and diagnose has `stage` (the stage's tree) and `order.mesh` / `shownBy` / `why`. If the beam is still under tokens, read `stage` and `order` from the user's diagnose to see where v14 draws token art.
13. **0.50.20 (2026-11-25):** the air goes after Foundry's `TokenLayer` in the interface group: v14 draws token parts there over the art (the user's checks: `canvas.tokens.renderable = false` put the air over the token; the glass view isn't involved). Confirmed in Foundry: the token is in the beam.
14. **0.50.21 (2026-11-25):** 15% of a token in the air shows through (`TOKEN_SHOW`); a token out of a spotlight's beam by height has no air over it (`tokenCut`, `beamCoverage`). Confirmed in Foundry: the beam's walls (0.50.15) block the air, fully or over a low wall's top. Waiting for the user's look at 0.50.21.
15. **0.50.22 (2026-11-25):** the air follows Foundry's vision with every place in sight counted as lit (`renderSight`): no air where EWH's strips or Murals' eye shadow hide the floor (the user: "sight is sight"). Draws Foundry's `canvas.visibility.vision` parts out of their usual pass (temp parent, our transform, `light.mask` swapped and put back): if Foundry's vision shows anything odd in Foundry after this, that's the first suspect. The user is happy with it: the beam over a wall below the token's eye shows (sight goes over it); leave as is. Checklist item 1 (strips) mostly done; the user is running through the checklist.
16. **0.50.23 (2026-11-29):** gobo Offset X / Y and Rotation (`placedFrame`), for the kit's preview card. `panel-kit/PREVIEW-SHELL.md`: Penumbra's needs written (step 2); next the UI-kit chat builds `kit.preview` (step 3), then Penumbra builds its gobo card and window on it (step 4: draw per light kind, deltas → offset / zoom / scale / rotation, snaps, marks).
17. **0.50.24 (2026-11-29):** Panel kit 1.6.5 installed (sha256 matched; no new INSTALL item). The master checklist "seen:" entry for 1.6.4 / 1.6.5 is still not done.
18. **0.50.25 (2026-11-30):** Panel kit 1.8.0 (kit.preview, fx.js). The gobo's motions on fx.js (moves on the CPU, warps in GLSL, Tile off / repeat / mirror, Omni's Pulse and Swirl) and its preview card and window (gobo-preview.js). All of INSTALL.md's new Penumbra items done. To check in Foundry: the card's drawing per light kind (spot pool, Omni, Flat, directional), drag / scroll / Shift + scroll on it and the window, that a drag saves once, Mirror tile, the new motions on a light and in its beam. Drift's Direction is now image-relative (fx.js). Master checklist "seen:" entries for kit 1.6.4–1.8.0 still not done.
19. **0.50.26 (2026-11-30):** Panel kit 1.9.0, with the user's notes on the gobo card and window (`kit/INSTALL.md`, "Kit 1.9.0 (Penumbra)"), all done: the card follows a dragged light, no half-size picture in the window, overscan, the turning point, Blur / Brightness / Strength in the card, Placement on `kit.rows.placement` (Scale X / Y replace Size: blank reads the old `zoom` / `scale`; Fit; plain numbers), a Flat lamp's Tile Off, the shader tiling itself (`fxTile`, `textureGrad` in ES 3), Swirl speed's two readings, Reset to default for gobo fields. To check in Foundry: Repeat / Mirror on the canvas, Swirl speed, a Flat lamp with Tile Off, dragging a light with the Gobo tab open, the window while dragging. Checklist "seen:" entries for kit 1.6.4–1.9.0 still not done.
20. **0.50.27 (2026-11-30):** tokens under a spotlight's beam get its air (in it: lit, `TOKEN_LIT`); Bounce's colour by Color Intensity; a spotlight's gobo in perspective (`slideFrame`, `pnGoboP`); fine / finer snapping onto the grid (`fineAt`), live from the settings window. **Open: lights adding up** with a directional light (the point light's shadow vanished under it): waiting for the user's console check of the illumination layer (which lights have companions); "close to white" overlaps would be overexposure, a new look to agree. Asked whether Bounce should get a tint back.

21. **0.50.28 (2026-11-30):** Panel kit 1.10.1 (sha256 matched). Its Penumbra items (INSTALL.md "Kit 1.10.0 / 1.10.1 (Penumbra)"): the Brightness row's box `step="any"` (a likely cause of Update doing nothing); a soft Tile Off edge as wide as the blur (`pnGoboInside`, `EDGE_BAND`); Omni's core turning with the copies and sized by Copies (`pnGoboCore`, now in the card too); a Flat lamp's Scale 1 = 8 squares (`FLAT_SQUARES`); the spotlight slide's edge at the soft edge's middle (Penumbra angle both ways); quarter-image snapping (`snapGrid`); Ripple tint's row; Image in its own sub-group above Placement. Already done: `textureGrad` (lights; Volumetrics is WebGL 1 and may keep a faint seam in the air), Omni's Drift sign, `sideGrid`. To check in Foundry: Update after long play, a Tile Off spotlight's edge with Blur, Omni's core with Spin and 3 / 12 copies, a Flat lamp's size, Cone / Penumbra angle on a gobo, the card's quarter snaps. **Still open (unchanged): lights adding up** with a directional light: waiting for the user's console check; "close to white" overlaps; Bounce tint; Foundry checks for 0.50.21–0.50.28; master checklist "seen:" entries for kits 1.6.4–1.10.1.

22. **0.50.29 (2026-12-01):** Lights add up fixed with Soft Shadows on: the companions' blend mode (7172) was the same number as the shadow overlay's MAX mode, so companions drew brightest-wins (the user's console check showed every light with its companion; the shadow vanished under any light type, Bounce off too). Now `BLEND_IDS` in shared.js (companion 7181). To check in Foundry: the pillar shadow under a second light, overlaps brighter; Lighting Multiplier (0.3) may want retuning now that lights really add. Still open: \"close to white\" overlaps (overexposure, a new look to agree), Bounce tint, Foundry checks for 0.50.21–0.50.29, master checklist \"seen:\" entries for kits 1.6.4–1.10.1.

23. **0.50.30 (2026-12-01):** the user's third round of gobo notes: motion clocks (`motionTimes`: Spin and the others carry on when a speed changes), the card's colour by Color Intensity, Drift dimmed with Tile Off, Blur / Brightness / Strength under Image (window matches), the window's Reset to default (`setPanelDefault`), Tile Off's edge without a dark rim (clamped blur and texture, centred soft edge), spotlight gobos unblurred by the bulb (sharp at Blur 0, any Penumbra angle; built-ins at 1024; anisotropic), no tile seam (`pnGoboHw`: the texture's own wrap), the gobo in shadows too, Omni's core (smaller with many copies; Swirl, Ripple, Drift). Asked of the Panel kit: slower Pulse speed (slide the range down), Ripple size up to 20. **Open: Bounce's dark marks beside the pillar** at most Qualities except High / Auto (the user's screenshots): not reproduced in the bounce-field test scenes; asked for `api.bounce.diagnose().field.closedPlaces` with them showing. Still open: "close to white" overlaps, Bounce tint, Lighting Multiplier retune, Foundry checks for 0.50.21–0.50.30.

24. **0.50.31 (2026-12-01):** the user confirmed 0.50.30's gobo fixes. Gobos are light (background layer never takes the gobo: `pnGoboCut` 1); Bounce's blobs past pillars (walls cut where they cross, `splitAtCrossings`; only shapeless places grown); the drag flash (`guardDragCopies`); a Lights add up test scene (`test/scenes/lights-add-macro.js`). **Proposed, waiting for the user:** the bulb's blur on gobos reworked (sharp where the light points, softening with distance by Bulb Size ÷ height, sharp + soft copy crossfaded, no new controls). Still open: Bounce tint, Lighting Multiplier retune, Foundry checks.

25. **0.50.32 (2026-12-01):** overexposure that adds up (the user picked "option C": overlaps spill over into overexposure). `lightLevel` (one stop per 0.25 of Brightness above 0.5, × the Multiplier), scripts/exposure.js (a half-size sum of every light's level; one screen draw in the background layer, scene × the total past 1; Foundry's own `exposure` off for the lights counted). To check in Foundry: the six-light scene blows out in the middle, the flash bomb, Brightness 0.75 at Multiplier 0.5 still matches the map, `diagnose().exposure`. Next: the gobo bulb-blur rework (already agreed in principle). Still open: Bounce tint, Foundry checks.

26. **0.50.33 (2026-12-04):** the user: Lights add up works; pillar fragments gone; no Bounce tint for now. Vision through walls (their images 1–9): the vision mask now draws softened lights' lit area (`detectShape`) instead of their whole circle. **Open:** seeing into the closed room from outside, and grey floor with directional-shaped shadows with all lights off: waiting for `test/scenes/vision-check-macro.js` from the seeing client, and whether Soft Shadows off (Shift+Alt+S) changes it. Lighting Multiplier default 0.5; a player's settings list without the light panel rows or headings. **Next round:** Bounce speed on EWH's 3000-wall stress scene (below 30 fps with a few lights): profile CPU vs GPU, walls per light via the edge quadtree, no work when nothing moves, field size capped in world terms when zoomed out, fps per 1/2/4/8 lights; target 60 fps.

27. **0.50.34 (2026-12-04):** the user: the see-through problems were mostly their directional light's Provides Vision (now off); "Penumbra is amazing". Closed rooms a light is outside of get none of its light (the mask's blue, `penumbraVisibility`), so no faint gobo through the walls. Lamp gobos: sharp under the lamp, blurring out by √(h² + d²) ÷ h (`lampSoften`, `lampMix`, `pnGoboFarK`). To check in Foundry: the closed-room gobo gone; a lamp gobo at a few heights and bulb sizes. **Next:** Bounce speed on EWH's 3000-wall stress scene (item 26's list).

28. **0.50.35 (2026-12-04):** the overlay leaves sealed rooms out for a light outside them (the arc). **Open:** lamp gobos show no bulb blur in Foundry since 0.50.34 (fine in the test): waiting for `test/scenes/gobo-check-macro.js` from the user. Then Bounce speed.

29. **0.50.36 (2026-12-06):** lamp gobos blur by the bulb through mipmaps (`pnGoboReadBlur`, `lampBlur`): the user's check showed 0.50.34's blurred copy capped (no Bulb Size effect) and the crossfade hiding nothing. To check in Foundry: Bulb 1 / 3 / 5 at a couple of heights; an Omni lamp's gobo (and its air). Next: Bounce speed.

30. **0.50.37 (2026-12-06):** the user: lights and a spotlight gobo still leak into closed rooms (and through to the outside), arc edge inside; gobo blur still not visible, deferred by the user. Sealing now uses closed rooms from the whole level's walls (`roomCacheFor` in soft-shadows.js), not just the light's reach. **Next:** Bounce speed on EWH's 3000-wall scene (CPU or GPU, quadtree gather, redone work, world-size cap, fps for 1/2/4/8 lights; 60 fps target; quality may coarsen Bounce's look but never what players can see). Then the gobo bulb blur.

31. **0.50.38 (2026-12-07):** the user's screenshots 1–7: lamps no longer darken through the overlay (the arc through an open room's wall; shadows below the darkness), a directional light's vision area is its whole soft edge (the hard line). **Open:** the map seen with no lights after a directional light is switched on and off (fog that won't reset): waiting for vision-check-macro's line while it happens. **Agreed direction (the user, 2026-12-06/07):** no light should appear to pass through walls; go slowly; Shadow Darkness's fill to come from a wall-aware spread (as Bounce's) rather than a share through walls; a full read-through of the core later (small → medium → large), with Bounce's deeper look and speed in mind.

32. **0.50.39 (2026-12-07):** soft vision edge (the user: "an important fix"; no rule changes, no speed cost, Murals and other modules safe): softened lights draw their light amount into Foundry's vision instead of their shape (`syncSoftVision`, `withVisionShapes`). Built on Foundry v14's CanvasVisibility source, dumped by test/scenes/vision-source-macro.js. To check in Foundry: the player view across a directional light's soft shadows, a lamp's, fog exploration, with Wall Murals and EWH on; the fps. **Still open:** the map seen with no lights after a directional light is switched on and off (the light-off check showed nothing lit: asked whether the map showed then, and with Soft Shadows off).

33. **0.50.40 (2026-12-07):** the user's map test: soft vision edge, fog, walls "seem good" (0.50.39, directional off); with the directional light on, a lamp-lit room darkened and an arc (the overlay). The user: directional lights should work like any other light. Decided: every light only adds light; the shadow overlay is off (`overlayOn`); a bright light still brightens Darkness 0 through overexposure. The user's fps: ~40 with Bounce on most lights. **Next:** Bounce speed (and drop Bounce's overlay lift work), then the review (remove the overlay code and its tests).

34. **0.50.41 (2026-12-08):** shadows offset after a pan / zoom on the client (mask rect applied before the mask was drawn; the soft vision mesh kept the old rect). **Discussed:** the user's target look is the GM view (no token) with only line of sight cut out (their mockups): unlit floor in sight shown dim, as at the scene's darkness. That is Foundry's own token Vision Range (sight within range shows unlit floor; `vision.sight`): suggested the user try a range before Penumbra changes anything; possible follow-ups: soften the edge of the vision range (as 0.50.39), a light's own falloff in the soft vision edge.

35. **0.50.42 (2026-12-08):** the user tried Vision Range (it acts like a light on the token: not the look) and decided: no extra switch for showing unlit floor; keep Foundry's rule. A lamp's falloff now fades the soft vision edge too. **Bounce round (next) targets:** speed (EWH 3000-wall scene, ~40 fps in the user's test scene with Bounce on most lights) and its look: an even lift through the shade like the GM view (the user's image 3), not only near lit ground; a spotlight's gobo a bit more additive. Foundry's vision Saturation / Contrast had no visible effect: ask the user to check with Penumbra off.

36. **0.50.43 (2026-12-08):** the map seen with no lights after a directional light is switched on and off (the user found the steps): the light, off, kept an active illumination layer and its lit shape, and Foundry's vision drew it. Lights that are off now draw nothing into vision. **Open:** the arc where a lamp (Attenuation 1) meets a directional light (GM view too; goes with the lamp off, moves with its radius; not Bounce, Volumetrics, Soft Shadows client switch, Lights add up, Multiplier; lighting-source-macro.js dump shows smooth fades in both lights' shaders): asked the user four isolation tests (directional / lamp Soft Shadows off, directional Brightness 0.25, an ordinary big point light instead) and which side changed. The user feels the directional light darkens the canvas.

37. **0.50.44 (2026-12-08):** the user confirmed 0.50.43 (fog resets). Player view: a pale veil / dark band in a directional light's soft shadows, the lamp's hard arc, dark shapes with a spotlight. The soft vision edge threw a lamp's falloff away inside its mask (`=` for `*=`); seeing is now as much as lit (`v = lit`); spotlights' soft vision follows their beam. Waiting for the user's look (start from a dark scene, fog reset; directional, then the L lamp, then the spot). If a band remains: Foundry's fog records exploration from the same vision amount (half seen = half explored); a fix would mean feeding exploration a full amount wherever anything is seen.

38. **0.50.45 (2026-12-08):** review step 1 (the user: "go ahead", nothing should look different): the shadow overlay and everything feeding it removed (Soft Shadows, Bounce's lift, Murals' shadowMaskFor read, Volumetrics' placement, its tests); default Shadow Darkness 1; small files read, shared `pxPerUnit` / `luminosityOf`. Why an off directional light keeps an active layer: `test/scenes/light-state-macro.js` for the user (0.50.43's guard stays). **Agreed plan from here:** step 2, Shadow Darkness's fill from a wall-aware spread (likely merged with Bounce's fill); step 3, Bounce speed (EWH 3000-wall scene, 60 fps target) and look (an even lift in the shade like the GM view; spotlight gobos a bit more additive), a plan discussed with the user before any rewrite; step 4, the gobo bulb blur, then calendar, holograms. For the Murals chat: Penumbra no longer reads `shadowMaskFor` / `maskChanged` (harmless to keep). Still waiting: the user's look at 0.50.44 (player view).

39. **0.51.0 (2026-12-09):** the user confirmed 0.50.45 works; the look is unchanged from 0.50.44 (they now understand unlit = fog and darkness ≠ visibility). They judged Bounce's light field not worth it visually and chose a cheap **Simple** method: an even lift per wall-bounded area a light reaches, scaled by lit share (`scripts/bounce-simple.js`, a third choice in Bounce Method; Light field and Rooms untouched). Waiting for the user to try it (switch Bounce Method to Simple). If they like it: make it the only method and remove the light field and Rooms' extras (big clean-up, most of step 3); maybe count it as dim light later. Root cause of the off directional light's stale active layer found (see NOTES 0.51.0).

40. **0.51.1 (2026-12-09):** the user saw no Simple effect in the player view: the lift wasn't seen (unlit = fog). Simple's lift is now drawn into Foundry's vision too (Dim light box per light), so players see the lifted shade. Next if wanted: tokens in lifted shade revealed (a point test against the lift areas in token visibility). Waiting for the user's look (player view and GM view).

41. **0.51.2 (2026-12-09):** the user: Simple "looking great" (Strength 1, Dim light on). Added reach around walls, open-door glows, areas from the wall layout, live replans with easing (the user: no pop at the end of a slow door, no low-frame-rate steps). Waiting for the user's look: the door to the dark room opening slowly, the shade round the corner from lit ground, an orbit. Next if wanted: tokens in lifted shade revealed; then making Simple the only method (removing the light field and Rooms).

42. **0.51.3 (2026-12-09):** the user's look at 0.51.2: works, needs finessing; the alcove by the map's outer walls lifted too much (the reach map crossed walls: `areaWalls` dropped edges it couldn't match to a wall document), black at low Spread (expected). Walls found more surely; Spread per light on the sheet (Simple). If the alcove still lifts: ask for `api.bounce.diagnose().simple.walls` and `.areas`.

43. **0.51.4 (2026-12-09):** 0.51.3 fixed the alcove; lines along walls left: Simple's reach map now blends per area, and the soft vision edge is pulled 1.5 px off walls (faint lines round the L room seen from afar with only a lamp north of it). **Open:** the open door into the dark lower-right room showed no glow: waiting for `api.bounce.diagnose().simple.doors` with the door open (is it listed, how open), and whether the room is in the token's sight.

44. **0.51.5 (2026-12-09):** open doors counted as shut by Bounce (v14 keeps their edges; `isOpenDoorEdge`): the user's diagnose showed every door `open: 0`. Simple's areas cut 6 px at walls (lines along walls from lights' masks leaking a pixel or two), seeing full from a lift of 1/40 (the fog's blobby edge). Areas diagnose `walls.other` was 50 edges with no wall document (unknown source; they do cut areas). Waiting for the user's look.

45. **0.51.6 (2026-12-09):** the user's leak check: Bounce's seeing mesh carried a glow along walls, Foundry's fog memory an arc (a lamp's range through the wall). Lamps' lift covers the area (no circle), the reach map blends per wall side. The user also confirmed: open doors now pass light (a spotlight washes into the room through the open door); the overall look is good. A soft glow may remain: the light's own mask leaking a pixel or two (the 6 px cut should hide it). Next if still visible: rerun the leak check with 0.51.6.

46. **0.51.7 (2026-12-09):** the user: 0.51.6 much better, the leak-check macro "a great tool". Door openness ignores Slow Doors' raised lintel edges (the directional light's bounce didn't reach the room behind an open door); walls cut 2 px again (a dark fog line along walls). If doors still show `open: 0` in `diagnose().simple.doors` with the door open: look at which edges lie along it.

47. **0.51.8 (2026-12-09):** the user: 0.51.7 doors work, no bleeding, no glow edges. A light outside the walls lifted the L room: one shared reach map. Now a map per light (an atlas texture). Waiting for the user's look. Still open from before: tokens in lifted shade not revealed; making Simple the only method (removing the light field and Rooms).

48. **0.51.9 (2026-12-09):** the user's 3000-wall test: Simple much faster (40+ fps; ~55 with Bounce off) but a plan took 1.2 s. Plans by grid cells, triangles kept, a directional light's lit area kept. Waiting for the user's `diagnose().simple.timing` / `lastMs` and fps. Then: the go-ahead to remove the light field and Rooms (not started; the user to say).

49. **0.51.10 (2026-12-09):** the user holds removing the light field / Rooms (no speed gain, keep the code). Step 3 done: tokens in Simple's lifted shade count as lit (testInsideLight); Dim light is rules only, the look is always seen. To check in Foundry: a token in lifted shade seen by another token, hidden with that light's Dim light off; whether Foundry re-tests tokens when the bounce changes (else they update when something moves). The user tests 0.51.9's timing in the morning. Next on the list: step 4 Shadow Darkness below 1 from Simple's spread; then spotlight gobos more additive, the gobo bulb blur, calendar, holograms.

50. **0.52.0 (2026-12-10):** Shadow Tint (the user's design: a colour per light lifting its shade, look only to start) replaces Shadow Darkness (removed). Built on Simple (needs Bounce on, Simple). Waiting for the user's look, plus their morning tests of 0.51.9 (timing) and 0.51.10 (tokens in lifted shade). Possible next: Shadow Tint revealing tokens (the user thinks a well-lifted shade hiding tokens may feel odd).

51. **0.52.1 (2026-12-10):** colour pickers update live with every click, everywhere in Foundry (the user's ask; no setting). Shadow Tint fixes from the user's first look: the colour was a step behind (core's colour picker read too early), a lamp's tint was an octagon (now straight-line where it sees). The chunky edges they saw with Bounce off: probably the octagon, to check.

52. **0.52.2 (2026-12-11):** sawtooth along slanted walls fixed (per-cell wall lines in the reach map). Shadow Tint: smoother edge, a spotlight's only in its pool, glows through open doors, row under Brightness. Black lines in fog along walls: waiting for the user's test with `api.softShadows.visionInset(0)` (fog reset, walk round): if they go, the vision trim needs another way to stop the wall glow from outside. A hard line in a low lamp's tint: asked whether a wall is there. Offered: bounce taking the tint's colour.

53. **0.52.3 (2026-12-11):** the long dark strip behind low walls (directional light, Bounce off) fixed: the seen area counts only walls as tall as the sky (`reachPolygon`). Point lights bounce by default. Live colour pickers is a client setting (`general.liveColors`). The user's 3000-wall plan: 52 ms (was 1.2 s). Discussed, not built: Shadow Tint revealing tokens (a threshold like `SEEN_LIFT`). Still open: black fog lines along walls (`visionInset(0)` test), the hard line in a low lamp's tint, bounce taking the tint's colour, fps on the 3000-wall scene, whether Foundry re-tests tokens when the bounce changes. Next after these: the gobo bulb blur. Calendar lowest; holograms low.

54. **0.52.4 (2026-12-11):** tokens in a low wall's short shadow from a directional light stay hidden (`lowWallShadows`, `softHooks.inLowWallShadow`; main direction only). Black fog lines along walls: the vision shader reads the shadow mask one texel towards the light (`uToward`, `uNudge`, `api.softShadows.visionNudge`). To check in Foundry: fog reset, walk round the L room, zoom in and out (no lines); outside a lit room (no glow along its outer walls), and the same with `visionInset(0)` (if no glow, the trim can go); soft edges elsewhere unchanged; a token in a low wall's shadow hidden. The user's priorities (2026-12-11): next moving lights with keys; then gobo blur; torch-style links that follow a token's facing medium; Heightmap work above Calendar and video gobos; on hold: video gobos, more gobo motions, coloured beams through Murals, new icons, Shadow Tint revealing tokens. Outdoor bounce for spotlights: Simple may already cover it (check its strength outdoors first).

55. **0.52.5 (2026-12-11):** the user confirmed 0.52.4 in Foundry: the long strip gone, no glow along walls, live colour setting, tokens in a low wall's shadow (Bounce's Dim light on: revealed by the lift; off: hidden). The black fog lines remained (moving with pans, not only zoom; `visionInset` / `visionNudge` made no difference): the fog-line macro showed a 2 px strip never explored; cause: Simple's seeing mesh used the areas' 2 px wall cut. Now grown back to the walls (`SEE_GROW`). To check: reset fog, walk round, pan and zoom. Discussed, not built: tokens in a low wall's shadow revealed when their eye (`losHeight`) is above the shadow (first check whether Foundry's light test already gets the eye's elevation: a debug line). Next: moving lights with keys.

56. **0.52.6 (2026-12-11):** the user confirmed 0.52.5 fixed the black fog lines. Moving lights with keys, as the user chose: WASD and arrows, step by Light snapping, Alt a whole square, a spotlight's target stays, directional lights turn (left / right) and change altitude (up / down) (`scripts/light-keys.js`). To check in Foundry: a light, several, a spotlight's lamp, a directional light (orbiting too), held keys, Alt, keys with nothing selected (pans), Ctrl+Z after a key move (not checked: Penumbra saves with updateEmbeddedDocuments). Next candidates: tokens in a low wall's shadow by their eye (`losHeight`); the hard line in a low lamp's tint (asked whether a wall is there); bounce taking the tint's colour (offered); the gobo bulb blur; fps on the 3000-wall scene.

57. **0.52.7 (2026-12-11):** the user: keys work perfectly; the low lamp's tint line was a wall (fine); no bounce-takes-tint (the tint through doors already tints the bounce). Tokens in a low wall's shadow judged by eye height (`lowWallHides`, `eyeAt`), with a test scene (`test/scenes/low-wall-macro.js`) including the bounce re-test check. Waiting for the user's run of it and a few `lowWallLog` lines (what elevation Foundry passes). Next after: the gobo bulb blur; fps on the 3000-wall scene.

58. **0.52.8 (2026-12-11):** the user's low-wall test: everything hidden but the token out of the shadow (Bounce off); with Bounce on and Dim light ticked all shown, unticked the hidden two vanish (bounce changes re-test tokens: looks fine). Foundry passes a token's mid height (elevation + 2.5 ft for 1x1), not its eye: `eyeAt` now matches the token by footprint and height span. Seen tokens were under fog (their floor in shadow): `revealEyes` draws their footprints into vision. Waiting for the user's rerun of the scene.

59. **0.52.9 (2026-12-11):** the user: 0.52.8's low-wall reveal works (bounce re-tests are fine too); revealed tokens should be cut out by their alpha, not their square (as EWH's eye shadows): `revealEyes` draws each token's picture (alpha) into vision. Next: the gobo bulb blur; fps on the 3000-wall scene.

- **0.53.0, gobo blur**: three controls under the gobo's Image: Pre-blur (the old Blur), Bulb blur (× the Bulb Size at the light's edge, default 1) and Core offset (sharp core = half Bright + this, scene units). Lamps and spotlights ramp from sharp at the core to the bulb's blur at the edge (gobo.js `lampBlur`, `coreRadius`; projection.js `pnGoboTap`); directional lights get Pre-blur only. Not yet tried in Foundry.

- **0.53.1, demo scene**: `test/scenes/demo-macro.js` (the user's first demo): manor, garden, pergola, ruins, sealed crypt, 9 lights (one hidden), EWH tokens. Not yet run in Foundry.

- **0.53.2, no blank mask on a rebuilt light**: Wall Height rebuilds every light on any token change; the new source's blank first-frame mask flashed the light and let fog record shadowed floor as explored. A rebuilt light now takes over its old mask (soft-shadows.js `maskHandover`). Found with Claude in Chrome in the user's Foundry (Glass lab scene). Still open from the Murals report: lamps and spotlights don't cut low-wall shadows out of what counts as lit for the rules (directional lights do, 0.52.4–0.52.8); the user wants all light types to behave the same, but said not to change them yet.

- **0.53.3, all lights the same**: lamps and spotlights leave their short-wall shadows out of what counts as lit (`inPointShadow`), with the eye-height reveal; the reveal is drawn into Foundry's light preview, so no fog trail. **Not pushed** (the user, 2026-12-18: work locally, push only when they say). To check in Foundry: a lamp 14 ft up by a 10 ft wall, a token in its shadow hidden from a viewer who sees over the wall, seen once its eyes clear the shadow; the same with a spotlight; no trail in the fog.

- **0.53.4, Bounce never brighter than the light**: Simple's lift capped at half the light's own light there (a lamp's bright / dim zones; `SIMPLE.relCap`). From the user's glass lab (outdoors, short walls: the shade lifted until no shadows were left). Not pushed. Next agreed: openness per area (open areas bounce less), maybe a short spill outdoors. Also from the user's list (2026-12-18), not done yet: Reset to default for Light Radius → Dim 50 / Bright 20 (order to confirm); Is Darkness Source toggled off with a token selected stays grey until something else changes; a blank-frame gap when a mask changes size (`st.rt.resize`). The user is re-checking their "hard yet blobby" shadows (their lamp had Soft shadows Off) and the bulb / Dim radius lift (not reproduced).

- **0.53.5**: Bounce Strength / Spread 0–1 on an s² curve; lamps' and spotlights' short-wall shadows unlit for Bounce (Spread now works on them, fading into shadow edges); Light Radius reset Dim 50 / Bright 20; Is Darkness Source off leaves nothing behind. Not pushed. Hints for Strength / Spread need the user's new wording. Open from the user (2026-12-18): a one-frame flicker when a token crosses the walls (maybe EWH, maybe the reveal); whether Shadow Tint should reach behind short walls (it doesn't when the lamp is below them: answered). Openness per area: not needed for now (the user, after 0.53.4).

- **0.53.6**: Bounce defaults 0.5 / 0.5, lamps' edge-first Spread stronger, Bounce hints rewritten, `api.softShadows.reveal(false)` for the flicker hunt. Not pushed. The user may write all user-facing text later; for now Claude writes it as before (the user, 2026-12-18). Shadow Tint behind short walls (bounce read as light there): the user would rather not open it now.

- **0.53.8**: Default wall height now redraws the shadows when changed. Perf on "EWH Stress 3000" (measured live): a frame ~1 ms; a full light rebuild ~135 ms (directional ~60: core sweep ~20, Penumbra's extras ~40; each lamp ~20, its mask ~11 even unchanged); a token's vision ~23-32 ms when selected (4 without). Wall Height rebuilds every light on any token change, so a token move costs the full ~135 ms. Not pushed.
- **0.53.7**: Bounce sliders apply at once (no rebuild, no glide); world Strength / Spread reset once to 0.5; Spread 0 no longer blobby; 25% more lift at the top. Not pushed. Flicker crossing the walls: waiting on the user's `api.softShadows.reveal(false)` test (EWH's bypass turns its sight off entirely, so it can't isolate it).

## Where things stand (0.41–0.50, the chat of 2026-11-15 to 11-19)

Full detail per version in NOTES.md. In short:

- **Bounce light field, reworked** (0.41–0.48), mostly confirmed by the user in Foundry ("the scene looks fantastic", wall edges, room corners and the pillar "look great"):
  - a room layer on a coarser grid (rooms fill evenly; `encRadius` 30), Rooms and Lit Walls sliders on a 1 = default scale, `FIELD_EMIT` 2.5, lamps' emission follows Attenuation (`LAMP_EMIT` 1.33);
  - a wall distance map (jump flood, `nearestWalls`, `DMAP_GLSL`) so edges along slanted walls are exact;
  - lit walls drawn out from each wall as strips (`SPLAT_*`, 0.45), read from a 4× fine emission `EF`;
  - closed-off dark places stay black (`closedPlaces`, `darkPlaces`, fine dark mask `DF`, 0.46); the fill shown finely and softened without crossing walls (`SHOW_FRAG`, `BLUR_FRAG`);
  - reads kept off the wall line (`ownSide`, 0.47); Soft Shadows' overlay lift drawn per pixel as a world mesh (`liftDisplay`, 0.48); lit walls eased by softened coverage (`ES`, EF's alpha = each light's share, 0.48).
- **Settings window** (0.41): Spotlights / Directional switches above Light snapping, one "Bounce by default" row, right-click a setting or heading to reset.
- **Drag fixes:** spot / directional icons back while dragged (0.41); light snapping really works now (0.49: core's drag snaps on the grid itself, `withLightSnap`, fine = quarter, finer = eighth). Confirmed.
- **Light outline** on the Lighting layer: the shape that counts as lit (0.48), only on selected lights (0.49.2).
- **The sheet's Dim / Bright follow a radius drag** (0.49, `followRadius`): not yet confirmed.
- **Lights add up** (0.49, `general.lightBlend` 0–1): a companion draw before each light (shared.js `makeCompanion`) adds its share above the darkness, eased (`max(s, t + k·s·(1 − t))`); core's own draw untouched. Previews live (0.49.2). The user saw it work, but bright zones are already full in Foundry, so it only lifts dim parts.
- **Brightness at 0.5** (0.50, `general.brightnessAt`, default 1 = core; default 0.3 since 0.50.2): a light's Brightness on a curve v^p (0.5 → the setting, 1 → full), so lights start dimmer and overlaps have room. Illumination share and coloration tint scaled; background layer, global light and bounce untouched (the user chose to raise bounce defaults instead if needed). **The user is about to try 0.50.0** with the light mix test scene (`test/scenes/light-mix-macro.js`, 0.49.1).
- **Rejected by the user:** a straight "add" blend; an energy-correct ("Natural") blend drawn inside Foundry's render pass (too many potholes).
- **Next likely:** tune Brightness at 0.5 and Lights add up in Foundry; raise the bounce default if bounce looks too strong next to the dimmer lights; perhaps a separate fill amount for Bounce.
- **Still on the list from earlier:** Soft Shadows off (grey lines were only the light layer: nothing to fix); floating-wall shadows were confirmed better. Calendar merge only when the user says.

## Outstanding

**Shared conventions:** the Project's `shared/edge-conventions.md` (**revision 4**) is the common text for Penumbra, Slow Doors, Wall Murals, EWH and Heightmaps. Penumbra follows it. The `edge.lightFilter` feature is **dropped**: no module writes one (Slow Doors 1.47.29), and coloured light through glass is a mural's mask, composed by Soft Shadows' overlay from 0.37.0 until 0.50.45 removed the overlay. `handlesLightFilters` isn't needed. **Proposed next feature (not yet answered by the user):** Volumetrics and Bounce reading the mural mask (coloured beams through stained glass, coloured bounce under a window), Penumbra-only.

**0.50.1 needs a look in Foundry:** a token's light with Wall Height active sits at its eye (`losHeight`); a carried light's shadow behind a low wall ends where EWH's strip does; a See-through Slow Doors door casts no shadow while it moves (it no longer carries a `lightFilter`; Penumbra skips its light-only edges only if their light is None).

**Panel kit 1.6.2 (0.50.3; 1.6 since 0.40.0, was 1.3):** Needs a look in Foundry: Elevation and Default Wall Height on the kit's weighted slider, the pinned head (`.pn-pin-top`), the Preview footer switch, the sheet keeping its scroll, Game Settings as compact lines with short descriptions.

**0.39.0:** needs a look in Foundry: no radius-circle flash when a spotlight or directional light starts to move (fixed blind: the drag copy is kept unrendered until tidied); the point icon centred, the spotlight icon twice the size; gobos sharper near the light and softer at its edge (`BULB_BLUR_NEAR` / `BULB_BLUR_FAR` in gobo.js) and brighter by the light (`GOBO_NEAR_GAIN`; "near the surface" read as near the light); Rotation greyed on full-circle point lights; Bulb Size 0 casting sharp soft shadows.

**Light icons, rings and gobos (0.38.0):** confirmed by the user in Foundry: icons, rings (30% unselected, on every type, the directional ring's scale), the ring following a drag, gobos (no white core).

**Wall Murals' shadows (0.37.0):** confirmed by the user in Foundry (2026-11-23, "working perfectly"). The test was: scene darkness 0.5, a light behind a mural (Opacity 1, Colour 0) beside an ordinary wall: the shadows match; Opacity 0.5 gives about half. `api.softShadows.diagnose(light).overlay.muralMask`.

**Calendar (waiting):** `calendar/` in the Project, standalone `penumbra-calendar` 0.2.0, with merge steps and a directional.js patch in `calendar/HANDOFF.md`. Not merged until the user has tested the add-on in Foundry. Its patch touches directional.js only.

**Performance (0.36.0):** measured and trimmed (see NOTES "0.36.0"). Needs a look in Foundry on a big scene: Quality levels, panning, a drag or door with Bounce on, an orbit. To keep in mind for the Heightmap integration:
- Terrain input should arrive as a texture plus a change hook (as planned), worked out on the GPU and redone only when the heightmap or the light changes. The light field already shows the cost of redoing work every frame.
- Directional lights' terrain shadows belong in their existing mask (one more pass when the light or terrain changes), not a separate per-frame pass.
- Pace anything driven by heights moving (raising terrain live) the way the field is paced (`feedMs`).
- Quality should set the terrain's resolution, never what a player can make out (shared rule 1).

**Waiting on the user:**

- **Bounce light field (0.33–0.34):** confirmed by the user in Foundry: draws, no flicker, much faster than Rooms, works with Slow Doors, closing doors fade (0.34.1, "the best ever"), raised walls' gaps, glass, Quality levels. Lit walls rebuilt in 0.35.0 from the user's Maya references (a band on the ground in front of lit faces, lit or in shade; added, so it shows on lit ground; no gap at a wall's foot, no teeth, nothing through a wall); fill down to 1. **Needs a look in Foundry**, especially that the coloration layer is `canvas.effects.coloration` in v14 (`api.bounce.diagnose().field.litWallsColourIn`). Temporary sliders Fill, Lit Walls, Lit Walls Height (new keys: old tuning doesn't carry over). Volumetrics no longer dimmed by Soft Shadows' overlay (0.35.0): needs a look. Lights without Soft Shadows now stop at Slow Doors' door panels (0.34.5): needs a look in Foundry. Later: bounce as dim light, spotlight beam falloff in the field.
- **Defaults and tooltips spreadsheet:** `penumbra-defaults.xlsx` (settings, light defaults, scene, the light field's values, every tooltip). Rebuilt for 0.34.3 from the module itself (a throwaway script registering the settings like test/unit/entry.test.mjs, plus the DEFAULTS objects and lang/en.json).
- **Next from the user:** a set of Bounce notes (likely a lot of work, on their own), calendar support, and a new idea, holograms (built from the existing tools).
- **0.29.0 confirmed by the user:** linking menu, gobo blur, Omni's warp, spin and drift, Light Grading values (then in Advanced Options).
- **0.30.0 confirmed by the user:** Light Grading in Basic (good where it is), elevated lights' edge falloff, Swamp glow and Lava field (macros may get tweaked), the pinned tab bar.
- **0.31.0 from the user:** slider flicker was only the gobo (fixed in 0.32: moving gobos were placed unmoved by every uniform update); the pinned head wanted tidying (done in 0.32).
- **0.32.0 needs a first look in Foundry:** no gobo flicker on sliders / Repeat / dragging; the beam core along the axis by the lamp (`CORE_AXIS`, `CORE_NEAR`); the one-box pinned head (no gap, no jitter, no pop when the scroll bar comes); the Gobo tab works (needs design work later), paired names work (renames followed since 0.34.4), Bounce follows Brightness. Still to check: macros and presets. The user wants new icons for all light types at some point.
- **Link offsets turning with the token (discussed, not built):** store link offsets relative to the token's facing so they turn with it (a torch beam: lamp on the token, target linked a few squares ahead). Players adjusting offsets through the GM (a token HUD pad).
- **Gobo warps (proposed):** animated distortion of a still image for caustics, heat shimmer, clouds and flicker (cheaper than video).
- **Fake object shadows: branched to the "Wall Mural" chat (2026-10-26); see `wall-mural/HANDOFF.md` in the Project.** Summary: one alpha card per tile (profile image or the tile's own, height, width, base point) that turns to face each light: directional = the image stretched 35 ÷ tan(altitude); point / spot = corners projected from the lamp, capped at its reach; overhead = the tile's top-down alpha offset by height. Drawn into each nearby light's soft-shadow mask (no walls: Foundry never sees it). Two profiles (front / side) only for long objects. A basin can already be a few short Wall Height walls.
- **Bounce in the user's busy scene** (extra brightening, persistent bright spots):
  - Likely fixed by 0.26.0 (no creep) and 0.27.0 (the trim-disc fade really applied).
  - Not yet confirmed. If it persists, ask for a scene export (JSON) to load into the tests.
- **Outdoor bounce (0.27.0):** needs a first look in Foundry to tune its reach (1.1 squares) and gain (0.45). Both are in `SPILL` in bounce.js.
- **Video gobos:** the user may provide sample clips (short seamless WebM loops, ≤ 480p).
- **Calendar support:**
  - The user will name the calendar modules they use.
  - Claude can't watch YouTube, but can read module pages and repos.
  - Check whether Foundry v13+ has a core calendar API that would cover several modules at once.
- **Not yet confirmed in Foundry:**
  - the bulb ring (rebuilt in 0.26)
  - point-light gobos, spin and drift, and the volumetric tint (0.28)
  - the preset macros
  - panel kit 1.6 (0.40.0)

**Known rough spots:**

- **Hall with wide open ends:** it bounces only at some angles.
- **Live settings:** only Volumetrics and Bounce preview live and have on/off switches that need no reload. Soft Shadows has its own live preview, but its switch, and those of Directional and Spotlights, still need a reload.

**On hold:**

- An Apply button beside Update (Update keeps "save and close"; the X cancels).

**Not started:**

- video gobos
- outdoor bounce for spotlights
- holding back off-screen lights
- calendar moons, and altitude following the time of day
- hard parallel shadows without Soft Shadows
- WASD for lights
- heightmap integration (lower priority)
