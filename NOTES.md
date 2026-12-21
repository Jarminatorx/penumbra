# Penumbra (merged module) — notes

**Module id:** `penumbra` · **Version:** 0.53.17 · **Target:** Foundry v14 only · **Status:** 0.11.4: Bounce waits for moving walls to settle (doors smooth with Bounce on) (see "0.11.4"). 0.11.3: bounce colour no longer shares with the sun's (the last dark border, directional lights only) (see "0.11.3"). 0.11.2: the dark border round the sun patch, second cause (see "0.11.2"). 0.11.1: no dark line between a sun patch and its bounce; a halo round the patch (see "0.11.1"). 0.11.0: Soft Shadows copes with moving edges (door animations) cheaply; masks kept when nothing changed; timing in diagnose (see "0.11.0"). 0.10.3: bounce much less bright, never brighter than its light (see "0.10.3"). 0.10.2: no more Scene#background deprecation warning from Bounce. 0.10.1: fixes open scenes counting as one enclosed room for Bounce (whole map lit white) (see "0.10.1"). 0.10.0: a right-click menu on every light sheet field (see "0.10.0"). 0.9.0: settings decluttered (one Quality, one Debug), light presets, a macro slot per light, spotlight sweep (see "0.9.0"). 0.8.0: Bounce gets wall occlusion and a glow near where light lands, no new inputs (see "0.8.0"). 0.7.1: Bounce colour faked stronger, Light ↔ Floor slider, Toe renamed Lift, Volumetrics errors surfaced (see "0.7.1"). 0.7.0: world → scene → light defaults for Bounce and Volumetrics, a Penumbra section in the Scene config, notices on Shift+Alt+S / V (see "0.7.0"). 0.6.0: Bounce from every light type (spotlights, point lights, token lights), merged per area, cheap while lights move (see "0.6.0"). 0.5.6: Bounce ranges recentred, courtyards lift less, tint in the brightness (see "0.5.6"). 0.5.5: Bounce: no dark line in the penumbra, stronger tint (see "0.5.5"). 0.5.4: Bounce: no more dark circles, soft edges where it meets the sun (see "0.5.4"). 0.5.3: Slow Doors' doorway edges (light only where a moving door is open) supported (see "0.5.3"). 0.5.2: Bounce reworked from testing: only the shade is lifted, courtyards count, new controls (see "0.5.2"). 0.5.1: Bounce no longer reads the deprecated CONST.WALL_SENSE_TYPES. 0.5.0: first Bounce prototype (experimental, off by default; see "0.5.0"). 0.4.4: a Bounce test scene to build bounce light against (see "0.4.4"). 0.4.3: spotlights follow a token while it's dragged, drag circle gone, directional tooltip shows altitude, number boxes aligned, All levels box removed (see "0.4.3"). 0.4.2: another go at spotlights flickering while a target is dragged (see "0.4.2"). 0.4.1: fixes the light sheet error (libWrapper) and spotlight shadows shimmering while a target is dragged (see "0.4.1"). 0.4.0: Volumetrics merged in as a fourth feature, directional lights on all levels (see "0.4.0"). 0.3.5: shadow darkness really controls the shadow, spotlights / directional lights remember their settings across type switches, tighter sheet rows (see "0.3.5"). 0.3.4 let you move a light (and its target) with its sheet open, links sliders to number boxes, and fixes Levels showing as changed (see "0.3.4"). 0.3.3 reordered the light sheet like a core light, hides fields a type ignores, and adds a Preview switch with cancel-on-close (see "0.3.3"). 0.3.2 added a default wall height (all shadows respond to light height), finer drag snapping and own toolbar icons (see "0.3.2"). 0.3.1 tidied spotlight / directional controls and fixes token following (see "0.3.1"). 0.3.0 worked through the first round of notes from testing in v14 (see "0.3.0"). 0.2.2 added startup diagnostics (Directional still reported missing in 0.2.1). 0.2.1 fixes Directional not starting with libWrapper active and makes soft shadows sharper (see "0.2.1"). 0.2.0 replaced the Sun with **directional lights** (placeables, any number, rotation = direction, altitude, optional orbit) and gives **spotlights and directional lights the same soft shadows** as ordinary lights (finite Wall Height shadows included). The light panel gets a **Light type** switch. All tests pass in Node / headless Chromium / PIXI 7.4; **not yet run in Foundry** (0.1.0 neither).

Terms (shared with heightmap-elevation and slow-doors): **Wall** = WallDocument (persisted). **Edge** = canvas.edges entry (client-local). **Segment** = plain `{ax, ay, bx, by}` geometry. **Sense** = move/sight/light/sound values.

Feature design and history before the merge stay in the standalone NOTES (`soft-shadows/NOTES.md`, `spot/NOTES.md`, `sun/NOTES.md`). This file covers the merged module.

## 0.53.17 (fog pace: wrap type MIXED)

- The user hit a libWrapper error on the first token move after 0.53.16: the fog commit wrapper was registered as
  "WRAPPER" (chain required on every call), but throttled calls skip the chain. libWrapper unregistered it and
  Wall Murals' own commit wrapper then failed to re-register. Now "MIXED" (may or may not chain).

## 0.53.16 (fog of war speed-ups)

- The user watched live (4K monitor, "EWH Stress 3000"): a long token slide dropped frame rate the further it
  travelled; fog exploration off kept it at ~50 fps. Found in Foundry's FogManager: a 4096 fog texture restamped
  ~10 times a second as the token moves. Penumbra's share of a frame is under 1 ms.
- fog-pace.js (the user acknowledged this is outside Penumbra, so one setting turns it off):
  - commits throttled during a slide — 10 a second at Quality 5 (as Foundry: no change), down to 2 at Quality 1;
    one more the moment every slide ends, so the explored area is always exact when the token stops;
  - FogManager's textureConfiguration capped — Quality 5 is unchanged (the user), 3072 / 2048 / 1536 / 1024 below.
    Vision's own texture is not touched (the getter on FogManager changes, not on CanvasVisibility).
  - Setting "general.fogThrottle" (client, default on): off → Foundry's default behaviour; the resolution cap
    takes effect on the next canvas load.
- Tests: fog-pace (new); entry (new setting in the list).

## 0.53.15 (sight pace: 10 a second at the slowest)

- The user: 6 sight updates a second (Quality 1) is too slow to watch. Now 100 / 83 / 66 / 50 / 33 ms: 10, 12, 15,
  20, 30 a second for Quality 1–5.
- Found while measuring on the user's 4K screen: my Foundry window and theirs share one graphics card, so each
  roughly halves the other's frame rate (mine: 16 ms of GPU and 1.4 ms of CPU a frame at rest, yet 46 fps). Close the
  extra window when timing.

## 0.53.14 (sight pace while a token slides)

- Watched live with the user ("EWH Stress 3000", Sequencer off): at rest 60 fps (the cap); each token move dipped to
  ~35–46 for about a second. Per frame of a slide, Foundry works out the token's sight again
  (Token#_onAnimationUpdate → initializeSources): 5–18 ms a frame on average with 3000 walls and unlimited sight
  (EWH's share is small now; Penumbra's under 1 ms).
- sight-pace.js: during a slide, a token's sight (and its own light) at most every Quality's `sightMs` (33 ms at
  Quality 5 = 30 a second; 50 / 66 / 100 / 166 below: the user, "as low as 6 times a second"), and once more at once
  when the slide ends. Nothing else changes (doors, walls, a token placed: as Foundry).
- Quality help text mentions it.
- Tests: sight-pace (new).

## 0.53.13 (Bounce replanning: lit cells by row)

- Measured live on 0.53.12 + EWH 0.6.9 ("EWH Stress 3000"): a frame ~10 ms of graphics card (was ~30); Bounce ~6 of
  it (was ~11); Sequencer's empty layer still ~13; token sight with EWH ~18 ms, the same as with its bypass (EWH
  fixed its share); all lights 33 ms; selecting a token 60–250 ms busy.
- A Bounce replan was ~200 ms, ~150 of it "lit": the directional light's lit area (1169 pieces, ~15 000 corners) put
  into grid cells by testing every edge on every row (~120 ms). `litCells` now files each edge under the rows it
  crosses: the same cells (tested against the old way), ~130 → ~7 ms (benched).
- Tests: bounce-simple (litCells by rows = every edge on every row).

## 0.53.12 (Bounce: cheaper drawing and replanning)

- 0.53.11's cut of each lamp's areas to its reach replaced: cutting a big open area (10 000 corners) took 90–170 ms per
  lamp position (benched), redone as a lamp moves. Instead the shader stops at once (no texture reads) past a lamp's
  dim radius (its cap is its own light there: 0, so nothing is lost) and past a fade's end.
- The user: a spotlight's bounce ends by twice its radius (fading from 1.5×). A lamp's already ends at its radius.
- Replanning: a lamp's short-wall shadow test (`inPointShadow`, run for each of its lit cells) looks only at walls
  in that direction (512 angle bins, built once per light): ~20 → ~8.5 ms a lamp (benched, 430 walls). Measured live
  before: a replan ~92 ms (lit 48, build 27, near 11, areas 6).
- Tests: bounce-mock (lamp cap, spotlight fade), soft-heights (bins give the same answers as all walls).

## 0.53.11 (Bounce: a lamp draws only where it reaches)

- Measured live with the GPU timer ("EWH Stress 3000", Quality 5): Bounce on/off ~11 ms of graphics card a frame
  (Soft Shadows ~1, Volumetrics ~1). Three lamps' bounce each covered the scene's whole open area (one area of ~9500
  squares: random walls connect everything).
- A lamp's or spotlight's bounce is cut to a square of its radius plus its reach (8 halvings of its Spread): beyond
  it the lift is already nothing. Cut areas kept per area and box (`clippedPolys`), so their triangles are reused.
  (Replaced in 0.53.12: too slow for a moving lamp.)
- Also measured, not changed yet: Bounce's planning "lit" step ~95 ms on that scene (on a light or door change);
  EWH adds ~6–17 ms to each token sight rebuild (15 ms with its bypass).
- Tests: bounce-mock (a lamp's lifts stay within its reach).

## 0.53.10 (selecting a token: no full light rebuild)

- The user's timing macro on "EWH Stress 3000": 0.53.8 → 0.53.9 all lights 208 → 40 ms, selecting a token 869 → 209 ms busy.
- Measured live what was left: every light was still rebuilt (~137 ms). Wall Height's `schedulePerceptionUpdate` asks
  Foundry for `initializeLightSources`, which v14 reads as a full light rebuild, right after its own (now selective)
  rebuild. compat/wall-height.js replaces it with the same update without that flag. Selecting a token: ~250 → ~120 ms
  busy (A/B live); what's left is the token's own sight (Foundry's sweep over 3000 walls, ~20 ms, done twice) and drawing.
- Found while measuring (not Penumbra): Sequencer's interface layer costs ~6–15 ms of GPU a frame on that scene with no
  effects playing (empty containers with an alpha filter); the lighting meshes ~9 ms.
- Tests: wall-height-rebuild (the perception update).

## 0.53.9 (speed: big scenes)

Measured live on "EWH Stress 3000" (0.53.8): a full light rebuild ~135 ms (directional ~60, each lamp ~20, ~11 of it the
mask's "nothing changed" check), and Wall Height rebuilds every light whenever the viewer's height changes (a token
selected or released, a selected token's elevation).
- Wall Height's rebuild (compat/wall-height.js `rebuildOnlyWhatFollows`): only lights that follow the viewer's height
  are rebuilt (no Advanced Lighting: Wall Height's own rule), and tokens that shine. With Advanced Lighting on for the
  world (as in the user's), selecting a token no longer rebuilds any ambient light. The world switch changing rebuilds
  everything once; any error falls back to Wall Height's own.
- Directional lights keep their shapes (sweep, parallel lit area, reach, low-wall shadows) while the walls, the light
  and the viewer's height are the same (`_penumbraShapeKey`, `softHooks.wallsKey`: the level's edges' signature, the
  walls' epoch, the default wall height, edges moving).
- Soft Shadows, per light: wall bounds kept until a wall changes; a light's rooms found by what decides them (no walk
  over every wall); a rebuilt light finds its walls' cache by its key (no sorted string per wall); lightEdges' three
  passes over the level merged into one with a box test first; edge motion and the static key compared as numbers.
  Bench (test/bench-lights.mjs, 3000 walls, headless): a lamp's rebuild 21 → 4 ms, a light seeing every wall 16 → 4 ms.
- Quality re-tuned: Bounce waits less (bounceMs 250/160/110/80/50), its reach grid coarser below Quality 4
  (reachCells), a directional light's view-following mask has more zoom slack below Quality 4 (zoomSlack 2/1.8/1.5/1.3/1.3).
- Tests: wall-height-rebuild (new), directional-mock (kept shapes), soft-pixi (a wall update fires the hook).

## 0.53.8 (Default wall height redraws the shadows)

- Changing Soft Shadows' Default wall height seemed to do nothing: each light's wall shadows are cached by its walls, and the cache key didn't include the default height, so lights kept their old (endless) shadows until a light or a wall changed. Found live on the 3000-wall scene (a directional light at 89°: the screen 26 → 64 brightness once it was nudged). The key now includes it; the setting's change (and its live preview in the settings window) also bumps the walls' epoch.
- Still drawing only: what tokens see comes from Wall Height / EWH (walls with no top are endless for sight). To cap them for everything, give the walls a real top (Wall Height).
- Tests: soft-pixi (the same light, the setting changed).

## 0.53.7 (Bounce sliders at once; Spread without blobs; 25% more at the top)

- Reset to default on Strength / Spread gave 0.6 / 1: the world's saved values from before the sliders went 0–1. Set once to the new defaults (0.5 / 0.5) by the GM (`bounce.sliders`, a hidden world setting).
- Almost a second's lag on the Strength / Spread sliders: Bounce's own work is 2–5 ms; the rest was waiting (Quality's 70–400 ms throttle, the light rebuilt for nothing, the 300 ms glide). A light's Bounce look on its sheet now plans at once and shows at once (`lookChanged`, `simpleState.instant`); lights and doors moving still glide.
- Low Spread made blobs: the reach map's cells are half a square, and a fade shorter than a cell jumped cell to cell. Spread 0 now halves over 0.8 squares (`SIMPLE.spreadMin` 0.2; 1 still × 1).
- 25% more lift at the top (the user: Strength 1, Spread 1): `strengthMax` 0.625, `relCap` 0.625 (never more than 62.5% of the light itself there).
- Tests: bounce-mock (sheet sliders at once), bounce-simple (the Spread curve), entry (the new hidden setting).

## 0.53.6 (Bounce defaults 0.5, edges first; a reveal switch)

- The user: Bounce sliders great; defaults 0.5 for Strength and Spread on every light type (`geo.DEFAULTS.strength`, `DEFAULT_SPREAD`); lamps' and spotlights' edge-first Spread accentuated: their lift fades into their short-wall shadows twice as fast as a directional light's (`SIMPLE.edgeFirst`, the reach map's exponent).
- Hints rewritten for Strength, Spread and their world defaults (the user: write text as before for now; they'll rewrite it all later).
- `api.softShadows.reveal(false)` turns off the token reveal over low-wall shadows (this client), to tell it apart from Enhanced Wall Height's sight (`api.setBypass(true)` there) when chasing the one-frame flicker as a token crosses the walls (the user's report; not seen here: a background tab draws only a few frames a second).
- Tests: bounce-mock, bounce-simple (the new defaults).

## 0.53.5 (Bounce sliders 0–1, lamps' Spread; Light Radius default; darkness sources switched off)

- The user: Strength and Spread did nearly everything between 0 and 0.3 and little past 1. Both are now 0–1 (sheet, world defaults), read on a curve s² (`strengthCurve`: × SIMPLE.strengthMax 0.5; `spreadCurve`: × SIMPLE.spreadMax 1, never 0), so 0.04 or 0.17 are easy to reach and 1 sits a little past where the lift tops out. Defaults: Strength 0.7 (0.245 inside), Spread 0.6 (halves every 1.4 squares). Saved values keep their numbers, so lights set before look different (no migration: the user's rule). The light field keeps its own scale (Spread's default reads as its 1).
- Spread did nothing on lamps: a lamp's lit ground was its hard shape, which goes over short walls, so all its reach was "near lit ground". Its short-wall shadows (inPointShadow) are now unlit ground for Bounce (`unlitShadows`, `softHooks.lowShadowTest`): the lift fades into them from their edges by Spread (the user wanted edges softened more than cores lifted), and the lit share counts them out. Spotlights too.
- Right-click Reset to default on Light Radius: Dim 50, Bright 20 (`RADIUS_DEFAULTS`; core's 0 left no light).
- Is Darkness Source on then off: on a directional light (or a spotlight) a circle of darkness stayed where it was; on any light the token's vision stayed grey until something else changed. Spot and Directional destroyed the darkness source but left it in canvas.effects' collections (`dropLightSource` in shared.js now takes it out); the sheet's preview of Is Darkness Source now sets lighting and vision up again.
- Hints to check (the user writes them; Foundry's AI policy): Bounce Strength, Spread and their world defaults still describe the old ranges (0.5 half, 2 twice; Spread halving every 4 squares at 1).
- Tests: bounce-simple (the curves; short-wall shadows unlit), bounce-mock (Spread on its curve; the light field's scale), field-defaults (new), drop-source (new).

## 0.53.4 (Bounce: never brighter than the light)

- The user's glass lab (outdoors, three short walls: one big area): a lamp's Simple bounce lifted the whole area evenly, the shade behind the walls as much as anywhere, and even at Strength 0.4 as bright as the lamp's dim light (no shadows left). Simple's cap was a fixed brightness (0.6), whatever the light was doing there.
- Now a light's lift is capped at a share of its own light at each point (`SIMPLE.relCap` 0.5 × its Brightness gain): a lamp's bright zone, half that in its dim zone, fading out at its edge (`ownLight` in Simple's shaders, per-vertex `aOwn` = middle, bright and dim radius, and `aCap`). Spotlights and directional lights: an even cap (0.5 × gain), so a room lit through windows looks as before. The seeing mesh follows the same cap (what players see stays in step).
- Next (agreed): open areas bounce less (an openness per area), maybe a short spill outdoors.
- Tests: bounce-simple-look (the cap: near the lamp, its dim zone, past it; no cap as before; an even cap).

## 0.53.3 (lamps and spotlights: short-wall shadows for the rules; no fog trail)

- The user: all lights should work the same way. A lamp's or spotlight's short-wall shadows (walls below its bulb, or hanging) now leave what counts as lit, as a directional light's have since 0.52.4: a token in one is hidden unless its eyes are above the shadow there, then seen by its picture (revealEyes). The test is exact from the bulb's place and height: the line from the bulb to the point crosses a wall a share u of the way; the shadow's top there is H + (top − H) ÷ u (its bottom under a hanging wall H + (bottom − H) ÷ u) (`inPointShadow`, `st.lowWalls` from the mask's own wall segments, `lowShadowTest` for every kind of light). The look is unchanged (the masks already drew these shadows).
- The user's report (a blobby trail through shade): revealEyes drew the token's picture into Foundry's vision where fog records it, so a token walking through shade was stamped into the explored fog. Now drawn into `vision.light.preview`, which Foundry hides while it records fog.
- Tests: soft-heights (the lamp shadow maths, an eye above it, a hanging wall), soft-pixi (a lamp's rules shadow over a 10 ft wall).

## 0.53.2 (no blank mask when a light is rebuilt)

- Found live in the user's "Murals – Glass lab" scene (directional light, Bounce off): after a fog reset, raising a token showed the floor in a low wall's shadow as explored (dim), and a one-frame flash on each elevation change. Cause: Wall Height's `reinitializeLightSources` rebuilds every light on any token change (v14 destroys the old source, then builds a new one), and the new source's mask texture was blank for its first frame: read as lit everywhere, so the light flashed and Foundry's vision (and fog exploration) took the shadowed floor as seen.
- Now a destroyed light leaves its mask for its rebuilt copy (by source id, up to a second; never a drag preview's), shown until the copy's own mask is drawn (`maskHandover`, `takeOverMask`, `handMaskOver` in soft-shadows.js). Unclaimed masks are freed after a second or on canvas teardown.
- Tests: soft-pixi (a rebuilt light keeps its old mask, no blank frame; a preview never takes it; the mask freed once none takes it).

## 0.53.1 (a demo scene)

- The user's first demo: `test/scenes/demo-macro.js` builds "Penumbra – Demo" (40 × 30 squares, dusk): a roofed manor (great hall with pillars, windows as a 2 ft sill plus a header from 9 ft, a study with a candle, a gallery with a stained-glass spotlight and rays), a walled garden (4 ft) with a campfire, a pergola (beams 10–12 ft up), ruins (3–15 ft), a sealed crypt with a breathing glow, a street lamp, a low evening directional light (Shadow Tint) and a hidden moonlight. Tokens for Enhanced Wall Height (Hero with a linked lantern, a halfling and goblin behind walls, a giant over one, a butler inside, a crypt keeper). No code changes.

## 0.53.0 (gobo blur: Pre-blur, Bulb blur, Core offset)

- The user: a gobo's blur should roughly follow the soft shadows, with a sharp core, a multiplier, and an adjustable core. Three controls under Image: **Pre-blur** (the old Blur, renamed: the picture blurred evenly before it's thrown), **Bulb blur** (× 0–4, default 1) and **Core offset** (scene units, default 0). Lamps and spotlights: sharp out to the core (half the Bright radius + Core offset, never below 0), then blurred linearly to the light's edge, where the blur is Bulb blur × the Bulb Size (`lampBlur` → `pnGoboBulb` = [edge blur in image widths, core 0–1]; the shader reads a coarser mipmap, as since 0.50.36: no extra cost). No soft shadows on the light: no bulb blur. Spotlights now blur by their bulb as lamps do (0.50.30 kept them focused). Directional lights: Pre-blur only (their bulb no longer softens the gobo; Bulb blur and Core offset hidden). Removed: the height-based curve (0.50.36), `bulbSoften`, `BULB_BLUR*`, `DIRECTIONAL_DEPTH`. Tests: gobo (ramp, core, defaults and clamps), gobo-bulb (shader: a wide core stays sharp; blurred past the core).

## 0.52.9 (tokens revealed over a low wall's shadow: cut out by their picture)

- The user: 0.52.8 works, but the revealed tokens showed as their square. Now each is drawn into vision as its own picture (its mesh's texture, anchor, scale, rotation and mirroring), seen as much as the picture is solid (its alpha): the token is cut out by its shape (`revealEyes`, `tokenPictureCorners`, a small shader writing the texture's alpha). A token without a picture to read: its square, as before. Test: soft-pixi (a round token: seen inside its circle, not in its square's corners; mirrored; gone once its eyes are under the shadow).

## 0.52.8 (low-wall shadows by eye height, fixed after the user's test scene)

- The user's run of `low-wall-macro.js`: only the token out of the shadow showed (Bounce off). Their log: Foundry v14 tests a token's points at its elevation + half its own height (2.5 ft for any 1x1 token on a 5 ft grid; 12.5 for one flying at 10 ft), never at its feet, and knows nothing of Wall Height's token heights. 0.52.7's lookup wanted a token whose feet were at that elevation, found none, and used 2.5 ft as every eye (the 12 ft giant hidden). Now the token whose footprint holds the point and whose height span holds the elevation gives its eye (`eyeAt`: its elevation + Wall Height's height, else its size).
- Tokens counted as seen were still drawn as black (their names showing over fog): the floor under them is in shadow, so not seen, and Foundry's fog covers anything there. Tokens whose eyes clear a low wall's shadow now have their footprints drawn into vision (`revealEyes`, in the soft vision container, under Foundry's sight mask; drawn again when a token moves while a directional light has low-wall shadows).
- Test: soft-heights (eye from the token tested at its middle: giant, flyer, short, none).

## 0.52.7 (a token whose eyes clear a low wall's shadow is seen)

- **Tokens in a directional light's low-wall shadow, by eye height** (the user: as EWH's eye shadows): the shadow behind a wall with a top slopes from the wall's top down to nothing (height − distance × tan(altitude)); a token is hidden there only while its eyes are below that (a raised wall's shadow: also above its bottom, where light passes under). Foundry's "is this point lit?" test passes a point and an elevation: the token whose footprint holds the point at that elevation gives its eye (its elevation + its height as Follow reads it: Wall Height's losHeight, its tokenHeight flag, else its size); none: the elevation as given (`lowWallHides`, `eyeAt` in soft-shadows.js; `inLowWallShadow(holes, x, y, z)` in directional.js). `api.softShadows.lowWallLog(true)` logs each test that lands in a low-wall shadow (elevation passed, eye used, result). Test: directional-mock.
- `test/scenes/low-wall-macro.js`: a scene with a 12 ft wall, a directional light at 30° and tokens named for what they should be (seen / hidden), a Viewer to select; also the check that a token appears / vanishes at once when Bounce lifts its spot (no token moved).

## 0.52.6 (moving lights with keys)

- **WASD and the arrows move the selected lights** on the Lighting layer (core only pans the canvas with them there). One step per press, held: repeats; the step follows Light snapping (as core: half a square; fine: a quarter; finer and free: an eighth), snapped as a drag would be; **Alt**: a whole square. A spotlight's target stays put unless it's selected too (the beam re-aims). **Directional lights** turn instead: left / right 5° (Alt 15°), up / down altitude 5° (Alt 15°), as Q / E; an orbiting one from where it is now. Presses are gathered and saved together at most every 80 ms (one update for every selected light). Nothing selected, or another layer: the key passes on (the canvas pans). Shift + WASD stays core's. Four keybindings ("Move selected lights up / down / left / right"), rebindable in Configure Controls. `scripts/light-keys.js`; registered in light-config.js. Tests: light-keys (new), entry.

## 0.52.5 (black fog lines along walls: what tokens see of Bounce reaches the walls)

- **Black lines in remembered fog along walls, moving as the view pans** (the user's check with the new `test/scenes/fog-line-macro.js`: the explored fog itself held a 2 px strip never explored, gone at another pan): Simple's areas are cut 2 px at every wall (`SIMPLE.cutWidth`), and the seeing mesh (what tokens see of the lifted shade) used the same triangles, so a strip along every wall in the shade was never seen. Thinner than a screen pixel when zoomed out, it was caught or missed by the screen's pixels as the view panned, so the line came and went. The seeing mesh now has its own geometry: the same areas grown back by `SEE_GROW` (1.5 px: to half a pixel past the wall line; `grownPolys`, Clipper offset, cached per area). The drawn look keeps its cut. Foundry's line of sight still stops at the wall. 0.52.4's `visionNudge` (soft vision reading the mask a texel towards the light) stays: harmless, and right in itself. Tests: bounce-simple (a room cut at a wall: seeing reaches the wall line, a pillar stays a hole), bounce-mock.
- `test/scenes/fog-line-macro.js`: reads Foundry's explored fog and current vision across a spot under the mouse.

## 0.52.4 (tokens in a low wall's shadow stay hidden; no black fog lines along walls)

- **Tokens in a low wall's shadow from a directional light** (the user, on 0.52.3's rules change: EWH decides sight, not light): 0.52.3 counted a low wall's whole shadow as lit, so a token standing in it could be seen though it's drawn dark. Now each wall that doesn't reach the sky has its own short shadow (height ÷ tan(altitude); a raised wall's from where light passes under it) left out of what counts as lit (`lowWallShadows` in directional.js, `_penumbraHoles`, the detection shape's `contains`; Soft Shadows reads it through `softHooks.inLowWallShadow`). A cheat: only along the light's own direction, so a point in a short shadow's soft edge counts as unlit. Rules only: the look and what's seen are as in 0.52.3. Test: directional-mock.
- **Black lines in remembered fog along walls, changing with zoom** (the user's tests: Soft Shadows only, fog memory only, not the vision trim): the soft vision edge read the light's shadow mask where its texels straddle each wall line, so a thin strip on the lit side read part shadow, was only partly seen and explored, and the fog kept it as a dark line (resampled at each zoom). The vision shader now reads the mask one texel towards the light (`uToward`: a lamp's bulb, a directional light's direction; `uNudge`, `VISION_NUDGE` = 1, `api.softShadows.visionNudge(n)` to try others): the lit side reads fully lit. Real shadows start up to a texel later in what's seen (the drawn light is unchanged). Test: soft-pixi (a fifth of a texel past the line: 0.73 seen before, 1 now; deep shadow 0). The 1.5 px vision trim (0.51.4) is kept for now: if `visionInset(0)` shows no glow along a lit room's outer walls, it can go.

## 0.52.3 (no long shadow strip behind low walls; point lights bounce by default; live colour pickers a setting)

- **A long dark strip behind a low wall, out to the scene's edge** (the user: two 12 ft walls, a directional light, a token selected; Bounce off, or Strength under 0.05; it thinned as Angular Size grew and went past ~7°): what tokens see of a directional light is its lit area widened by its angular size (0.50.38, `reachPolygon`), and that area counted every wall as infinitely tall. Behind a low wall a strip stayed unseen out to the scene's edge (the light's disc turned by ± its size narrows the strip, so a wide enough size pushed its tip past the edge); Bounce's lift, once seen, hid it. Now only walls as tall as the sky (no top, standing on the floor) stop it; a low wall's own short soft shadow is still drawn and seen from the mask. Also with Angular Size 0 (was the hard area). As Wall Height's rule: tokens in a low wall's shadow from a directional light are lit for the rules (a light above a wall's top isn't stopped by it). Test: directional-mock (12 ft wall vs a full one, size 0 and 1).
- **Point lights bounce by default** (world setting "Point lights bounce" now on by default). A world that already saved it off keeps it off.
- **Live colour pickers is a setting** ("Live colour pickers (this client)", on by default; off is Foundry's own way), switching at once without a reload. Test: live-colors (off and on again).
- The user's 3000-wall test of 0.51.9: a plan now takes ~52 ms (was 1231 ms).

## 0.52.2 (no sawtooth along slanted walls; Shadow Tint: smoother, spotlights' pool, through open doors, under Brightness)

From the user's tests of 0.52.1:
- **Sawtooth along a slanted wall (Bounce on, one lamp):** where one area wraps round a wall's end, the shader took the nearest cell's side of the wall as the point's own, so a strip up to about a third of a cell past a slanted wall got the other side's lift, in steps. The grid now keeps, per cell, the nearest wall's line within 2 cells (`simpleGrid`: `lineAng` 0–62 / 63 none, `lineOff`, measured from the wall's nearest point so the 63-step angle stays accurate), stored in the reach map's spare bits (G's low 6 bits, A). The shader (`onSide`) leaves out cells across their line from the point, picks the own cell among those left, and when none of the 4 is left looks one step further out (4 × 4, by distance). The texture is uploaded as is (`alphaMode` NPM), or the browser would scale R, G, B by A. Test: a slanted wall in `bounce-simple-look.mjs` (fails without the fix: a leak of 181 / 255).
- **Shadow Tint chunky at a small lamp's edge:** the edge fades over at least 2 cells (was 15% of the radius only, less than a cell for a lamp low below the floor).
- **Shadow Tint on a spotlight covered the map:** its radius is its range. Now only its beam's pool: `_penumbraPool()` on a spotlight's source (spot.js `spotPool`: the cone's edge and range, no dropoff), per cell, times the fill.
- **Shadow Tint through open doors:** a tint glows through open doorways as bounce does (`doorGlows` with the tint fills; look only).
- **Shadow Tint row moved** to Light Appearance under Brightness (light-config `placeTintRow`; Soft Shadows builds it and still watches its field).
- **Black lines in remembered fog along walls, changing with zoom:** not fixed yet. Suspect: what tokens see of a softened light is pulled 1.5 px in off walls (0.51.4), so a strip along each wall is never seen lit. For testing, `api.softShadows.visionInset(px)` sets that (this client, until reload).
- Live colour pickers (0.52.1): why Foundry doesn't by default: each change is a save on sheets that save as you go, and a picker sends many while dragged; we send at most one every 80 ms.

## 0.52.1 (live colour pickers everywhere; Shadow Tint: colour no longer a step behind, round edge)

- **Live colour pickers, all of Foundry** (the user: colours only updated once you clicked outside the picker, irritating, core's behaviour): `scripts/live-colors.js` listens (capture, on the document) for a swatch's `input` (sent while its picker is open) and sends a `change` on it, at most every 80 ms while dragging, the last always sent. Foundry's `<color-picker>`, sheets' previews and submit-on-change then update with each click. No setting. Test: `test/live-colors.test.mjs`.

From the user's first look at 0.52.0 (it works):
- **A step behind:** the canvas showed the previous colour. The sheet read core's colour picker's text box during the swatch's event, before the picker updated it. Now the picker's own value is read (then its text box, then its swatch), and again once the event is done (`setTimeout 0`); the live save of a `<color-picker>` (light-config.js) waits the same way.
- **Not round:** a lamp's tint used an 8-way walk on the half-square grid from the lamp's cell, which gives an octagon. Now the cells the lamp sees (its hard shape's cells) start at their straight-line distance (`nearness(..., seed)`, `withinMap(..., litC)`), and the walk goes on round walls from there. Edge within one cell all round (test).
- The chunky edges the user saw (green, Bounce off) were most likely the octagon's facets; to look at again.

## 0.52.0 (Shadow Tint replaces Shadow Darkness)

The user's idea for step 4: not shadows below full darkness (shadows are a lack of light, and right as they are) but a deliberate grading fake: **Shadow Tint**, a colour per light lifting its shade, simple and light, for rare special cases, mixing with bounce. Shadow Darkness removed (the user: "let's get rid of it").
- **Shadow Darkness gone:** the world setting is hidden (kept registered for the standalone module's migration) and the sheet row removed; a light's darkness is always 1 (`lightConfig`), an old saved value ignored. Below 1 it let a light's light through walls.
- **Shadow Tint** (`flags.penumbra.shadows.tint`, "#rrggbb"; black or blank none): a colour field in the Soft Shadows section (core's <color-picker>, previewed live; `softHooks.shadowTintOf`). Its brightest channel is how much it lifts, the rest its hue (`tintLift`). Drawn by Simple (Bounce on, Simple method), any light whether it bounces or not (`tintEmitters`):
  - a directional light: one flat lift in every area it lands in (`planByCells`, no reach fade);
  - a lamp, spotlight or token light: within its radius measured round walls from the light (`withinMap`: the reach-map machinery from the light's own cell, `valueOf` a soft last 15%), never through them;
  - eases like bounce, adds like a light (brightest wins; Lights add up), seen by players; look only (not lit for the rules: `dim` false), no door glows. Tokens may come later (the user: tokens fully hidden in a well-lifted shade may feel odd).
- Test updates: soft-pixi (the sheet: tint previewed, black none, no Darkness), light-config (field names), bounce-simple (withinMap, tintLift), bounce-mock (tint entries per kind, cleared).

## 0.51.10 (Simple bounce: tokens in lifted shade are seen; Dim light is rules only)

The user chose step 3 (tokens in bounce light revealed), with: Bounce on means the bounce is always seen on the canvas; the Dim light box is only the rules (seeing other tokens in it), never the look. Step 2 (removing the light field and Rooms) is held: no speed gain (an unused method doesn't run).
- **Foundry's light test** (`EffectsCanvasGroup#testInsideLight`, wrapped in bounce.js): a point not lit by any light is lit if Simple's lift there (lights with Dim light on: their lift × their reach map at the point, a door glow's fade) reaches `SEEN_LIFT` (1/80, where the seeing mesh shows it half). The point's area from the grid's cell (`simpleLitAt`). So tokens standing in lifted shade are seen.
- **The seeing mesh draws every lift** (aFlags.y always 1): Dim light off no longer hides that light's lifted floor.
- Dim light's hint rewritten (rules only).

## 0.51.9 (Simple bounce: fast with thousands of walls)

The user's EWH 3000-wall scene: much faster than before (over 40 fps most of the time with a few lights; ~55 with Bounce off), but `diagnose().simple.lastMs` was 1231: each plan (any light moved, a door) took 1.2 s.
- **Plans by grid cells** (`planByCells`): a light's lit cells (`litCells`, scanlines) counted per area (`areaCells`, kept with the grid) over the area's cells (a lamp: those in its range). No cutting the lit area at every wall and no search for each piece's area (636 areas, one with thousands of holes). Shares match the exact plan within a cell's worth (test).
- **Triangles kept** per area (`trianglesOf`, a WeakMap on the area's polygons): an area with thousands of holes was cut into triangles again for every light, every plan.
- **A directional light's lit area kept** while it and the walls stay the same (`fieldDirectionalLit`, shared with the light field): with 3000 walls it takes ~200 ms. While walls move and it took over 40 ms, the last one is kept until they settle.
- The reach map reuses the lit cells. `diagnose().simple.timing` splits the plan (areas, lit, near, plan, other, build).
- Test: three lights over the 2500-wall grid planned in ~11 ms, built in ~4 ms.

## 0.51.8 (Simple bounce: a reach map per light)

The user (0.51.7): doors work, no bleeding, no glow edges, "much much better". But a light outside the map's walls brightened the whole L room (and beyond) with bounce. Since 0.51.6 a lamp's lift covers its whole area and fades only by the reach map; that map was one for every light, and the directional light lands all over the room, so the lamp's lift showed there at full.
- **Each light its own reach map** (`nearness` per light in `rebuildSimple`, at its own Spread, cut off past 8 halvings: lamps stay local and cheap), packed side by side in one texture (`nearAtlas`, rows when a row would pass the GPU's largest texture); each lift reads its light's tile (`aFlags.w`, `uNearAtlas`). Lights no longer shown drop their maps; door glows have none (no reach fade).
- Spread is now in each light's map (no `pow` by 1 ÷ Spread in the shader).

## 0.51.7 (Simple bounce: doors open for Slow Doors; no fog line along walls)

The user (0.51.6 "much better"): a dark line along walls in the fog after moving the token; and the directional light's bounce still not reaching the room behind an open door (deleting that wall let it in).
- **Door openness ignores raised edges** (`rebuildSimple`): Slow Doors keeps a wall over an open doorway (its lintel, edge.heightBounds, bottom above the floor; light passes under it) along the doorway, and it counted as covering the whole doorway: every door `open: 0`. Only edges standing on the floor count now.
- **Walls cut 2 px** (`SIMPLE.cutWidth`, 6 since 0.51.5): the 3 px strip along each wall was never seen, so never explored: a dark line in the fog once the token moved. The lines 0.51.5 hid were Bounce's own (fixed in 0.51.6).

## 0.51.6 (Simple bounce never reaches through a wall)

The user's leak check (`test/scenes/leak-check-macro.js`, a panel hiding one suspect at a time, token selected): a point light outside the L room's wall, a spotlight on. Hiding Bounce's seeing mesh removed the glow along the walls, hiding Foundry's fog memory removed an arc (the lamp's range) inside the room. The L room joins the outside round its open end, so it's one area with it:
- **Lamps' lift no longer cut to a circle** (`simplePlan`): the circle round the lamp ignored walls, so within the one area it reached through the wall; seen there, the fog remembered its edge as an arc. A lamp's share is still of the area within its range, but its lift covers the whole area and fades only by the reach map (round walls).
- **The reach map is blended per side of a wall** (`nearAt`): each cell carries its walls (G: 64 right, 128 below) and its area (B, 1–255); the four cells round a point count only if the point's own cell reaches them round the 2 × 2 block without crossing a wall (same area too). 0.51.4 checked only the area, so a wall with the same area on both sides was blended across (a glow strip along it). GPU check in `test/bounce-simple-look.mjs`.

## 0.51.5 (Bounce: open doors are open; Simple's lines and fog edge)

The user's diagnose (Strength 2, Spread 1): every door `open: 0`, no bounce into the open-door room at any setting. v14 keeps an open door's own edge with its senses (its sweeps skip it by the door's state), and Bounce's `wallSegments` counted it as shut: no light through open doors for any Bounce method, no door glows. Now `isOpenDoorEdge` (the edge's Wall by `object` or its id "wall.<id>"; Slow Doors' heightBounds edges never skipped, as Soft Shadows' isOpenDoor) leaves them out.
- **Lines along walls** (the alcove's walls; a room's walls with a light outside): a light's own mask lets a pixel or two of its light past the wall it stops at, which the lifted (and seen) shade beside the wall now showed. Simple's areas are cut 6 px wide at walls (was 1.5): a 3 px dark seam on each side instead.
- **Hard, blobby edge of the black** in the far corner: Foundry's fog ends where seeing does; seeing was full only from a lift of 1/8. Now from 1/40, so the shade has faded to black where the fog takes over.

## 0.51.4 (no lit lines along walls: Simple's reach, the soft vision edge)

The user's look at 0.51.3: the alcove's lift fixed; thin brighter lines left along its outer walls (lit ground outside the map beyond them), and the open door to the dark room showing nothing (asked for `diagnose().simple.doors`). Also, a point light north of the L room alone (directional off, fog reset): faint lines round the room's walls seen from far away.
- **Simple's reach map** read per area: each cell carries its area (G + 256 B, `areaCells`, scanlines), the texture is NEAREST, and the shader (`nearAt`) blends the four cells round a point only where they're in the point's own area (`aFlags.z`). No blending across a wall from the next area.
- **Soft vision edge pulled in 1.5 px** (`insetPieces`, `VISION_INSET`): a light's shape ends on the walls it stops at, so the wall line itself counted as lit and a token seeing that wall from the far side saw a faint line. Each lit shape is now offset inward before it's drawn into Foundry's vision (all pieces kept, if a narrow neck splits it).

## 0.51.3 (Simple bounce: walls found more surely, Spread per light)

The user's screenshots (Strength 2 at Spread 0.1 / 0.5 / 1, Strength 0.15): the alcove beside the map's outside edge lifted strongly along its outer walls even at tiny Spread, and a darker rounded patch inside: the reach map spreading from the lit ground outside the map straight through its walls, so the walls weren't in the reach grid (nor, likely, the areas). 0.51.2's `areaWalls` kept only edges whose wall document it could find (`edge.object.document`, `scene.walls.get(edge.id)`) and dropped the rest. Now it also tries the id's last part, and keeps an edge no document claims unless it's a door's panel (lying along a doorway, or hinged at one of its ends and no longer than it). `diagnose().simple.walls` counts them (documents, other, doorPanels, doors). Black at low Spread is expected: shade the lift doesn't reach stays unseen (Foundry's rule).
- **Spread per light** (the user: the settings window's Spread didn't update live; wanted it under Strength): the Bounce section shows Spread with Simple (blank: scene / world). The reach map is worked out once at Spread 1; each lift reads it ^ (1 ÷ its light's Spread) (`aFlags.x`). A door's glow reaches × the Spread of the lights lifting its lit side.

## 0.51.2 (Simple bounce: reach, door glows, easing)

The user loved Simple (Strength 1, Dim light on) and asked for: light through an open door into the room behind; less (or none) in shade far round a corner from lit ground; and no pop when a slow door (5 s) finishes, nor low-frame-rate steps.
- **Reach** (`simpleGrid`, `nearness`): a coarse grid (half a square, at most 65 536 cells) with the area walls between cells; Dijkstra from the cells lights land on (8 neighbours, never across a wall); lift × 0.5 ^ (distance ÷ 4 squares × Spread). A texture over the scene (`uNear`), read per pixel by both meshes. ~10 ms on the 2500-wall grid.
- **Doors** (`doorOpenness`, `doorGlows`): how open = the share of the doorway not covered by light-blocking edges along it (the door's own edge, Slow Doors' panels). An open doorway passes 40% × open × the lift at the doorway on one side into the area behind, as a glow from its middle reaching 3 door widths (2–8 squares, × Spread), fading from the door. One step only.
- **Areas from the wall layout** (`areaWalls`): plain walls' edges and every doorway from the scene's door walls; door edges and other modules' extra edges don't cut, so areas stay put while a door moves. Recomputed when that layout changes (a signature, no hooks needed).
- **Live while walls move:** Simple no longer waits for walls to settle or drags to end; it replans at the Quality pace (`bounceMs`), and every lift **eases** to its new value (`easeLifts`, 300 ms for a full change; new ones in from 0, gone ones out to 0), the lift buffer updated per frame, Foundry's vision marked dirty while easing and refreshed when settled.
- The seeing mesh shares the drawing mesh's triangles (aFlags: near, seen).

## 0.51.1 (Simple bounce: players see the lifted shade)

The user tried Simple in the player view (Strength 2) and saw no effect: the lift was drawn, but the shade a light doesn't reach directly is unseen (Foundry: unlit = fog), so players never saw it. Now Simple's triangles are drawn a second time into Foundry's vision (`vision.light`, brightest wins, under the sight mask so walls still hide; `SIMPLE_SEE_FRAG`: fully seen from a lift of 1/8 up, a lamp's fading out with it). Players see and explore the lifted shade within their line of sight. Only lights with their Dim light box on (on by default; the box shows for Simple). Not yet: tokens standing in lifted shade aren't revealed by it (Foundry tests tokens against light sources). Back into a rebuilt vision on `sightRefresh`; vision refreshed only when the plan changes. The sheet hides Colour and Lift for Simple (unused).

## 0.51.0 (Bounce: a Simple method, an even lift per area)

The user found Bounce's light field not worth its cost for the look it gives, and asked for a cheap bounce: just a lift by rooms/walls, blending with the other lights. A third Bounce method, **Simple** (`scripts/bounce-simple.js`), to try beside Light field and Rooms (both untouched; the default stays Light field):
- **Areas:** the scene rect cut apart at every wall that stops light or movement and every doorway (open or shut), one Clipper difference (`simpleAreas`; walls cut 1.5 px wide and 2 px past their ends, closing joints). No sightline sweeps. Kept until walls change (Rooms' settle wait).
- **Per light** (the lights that bounce, as before): where it lands, cut at the same walls, each piece credited to the area holding it (`simplePlan`). Each area it lands in gets one flat lift, `Strength × Brightness gain × 0.5 × share^0.5`, capped 0.6, in the light's colour × its gobo's. Lamps, spotlights, token lights: the area cut to their range, fading over its outer half.
- **Drawn** as one mesh (earcut) in the illumination layer, brightest wins like a light, a companion when Lights add up; back in after each lighting refresh, darkness colours each frame. Drawing only: not light for the game's rules. Rooms' lights are cleared when switching to it.
- Cost: the 2500-wall grid in `test/bounce-simple.test.mjs` cuts into 577 areas in ~60 ms and plans a light over half of them in ~30 ms, only when walls, doors or lights change.
- Root cause found (light-state.txt from the user): Foundry updates a source's active-layer flag only in `_configure` / `_refresh`, which don't run while it's disabled, so the flag freezes. An ordinary light also gets an empty shape then; a directional light keeps its 12-point shape, so it kept drawing into vision. 0.50.43's guard is the right fix.
- Tests: `test/bounce-simple.test.mjs` (areas, shares, lamps, buffers, speed), `test/bounce-simple-look.mjs` (the big scene drawn with the shader in Chromium: sealed room dark, shade lifted), `bounce-mock` (wiring).

## 0.50.45 (clean-up, step 1: the shadow overlay removed; Shadow Darkness 1)

Step 1 of the review the user agreed (small files first, nothing should look different):
- **Shadow overlay removed** (off since 0.50.40): its compose / draw code, blend modes, quality share and API (`api.softShadows.overlay`, `overlayDirty`), Soft Shadows' reading of Wall Murals' `shadowMaskFor` (only the overlay used it; Murals' API is untouched and nothing Murals reads from Penumbra changed), Bounce's lift for it (the field's `lum` texture and `liftDisplay` mesh, `softHooks.extraLifts` / `liftsChanged`, bounce lights' `_penumbraLift` / `_penumbraOverlay` / `_penumbraFeeds`, the outdoor bounce's overlay texture), and Volumetrics' placement after it. `BounceField.resolve(room)` now takes only the room share. About 600 lines gone. The potential protocol stays (Bounce's emission, spotlights' soft vision edge).
- **Default Shadow Darkness 1** (the user's call, until a wall-aware fill exists): a light's shadows let none of its light in, so nothing passes walls by default. Worlds that saved their own value keep it. The hint no longer mentions global illumination (that was the overlay).
- **Small files read** (panel, brightness-off, compat/*, scene-config, elevated, penumbra.js, live, exposure, motion, and a scan of the rest): copies of "pixels per foot" (elevated, motion, bounce) and "a light's Brightness" (penumbra.js, exposure, soft-shadows, shared) now one helper each in shared.js (`pxPerUnit`, `luminosityOf`); penumbra.js's header brought up to date. Nothing else found.
- **A switched-off directional light still counting as on:** not found here (Foundry's light source code isn't visible from this side). `test/scenes/light-state-macro.js` saves that code and each light's state (light-state.txt) for the user to run. Note: Brightness 0 (brightness-off.js) and elevated lights out of reach switch lights off the same way (`disabled` in the data), so the 0.50.43 guard covers them too.
- Tests: the overlay's checks dropped (soft-pixi, light-blend, bounce-field, bounce-mock, volume-pixi); the Shadow Darkness default checks at 1.

## 0.50.44 (seeing follows the light; a lamp's falloff really counts)

**Look change (player view).** The user's player-view screenshots after 0.50.43: a directional light's soft shadows had a pale veil and a dark band in them, a lamp's dim radius showed as a hard arc against the directional light's shade, and a spotlight added dark shapes.
- The soft vision edge (0.50.39) wrote the mask's light with `=` after the lamp's falloff (0.50.42), so the falloff was thrown away inside the mask: a lamp was fully seen out to its radius. Now multiplied.
- Seen as much as lit (was fully seen from half lit, `smoothstep(0, 0.5, lit)`): dim floor that was "seen" came out darker than the explored fog beside it, and half-seen floor recorded half-explored fog (a pale veil). Now `v = lit`: dim light gives way to the fog evenly.
- Spotlights' soft vision follows their beam (their potential GLSL, one program per potential key), not their whole pool.
No game rules change: tokens are still detected by the lit area (testInsideLight), and nothing is seen that wasn't before.

## 0.50.43 (a switched-off light no longer lets tokens see)

The user tracked it down: switch a directional light on and off, and a token with no light went on seeing and exploring the map (fog reset had no effect) until the scene was drawn again. Their earlier check showed why: the light, off (`active` false, `disabled`), still had its illumination layer marked active (`hasActiveLayer` true) and kept its lit shape (the scene's lit area), and Foundry's vision drawing (`refreshVisibility`) draws every light whose layers are active. Penumbra's vision wrapper (`withVisionShapes`) now gives a light that's off an empty shape while Foundry draws vision. Nothing else changes (detection already skips lights that are off). Why the directional light's layer stays marked active is still to find (it may matter elsewhere).

## 0.50.42 (a lamp's light fades into the fog)

The user's player view: a lamp's light ended at a circle (Attenuation 1 and 0 alike), where spotlights faded well. The soft vision edge (0.50.39) took only the light's shadows into account; a plain point light's (an Ambient Light's or a token's) own falloff now counts too (`uFall`, `uCenter`, `uRadii`, `uAtten` on the soft vision mesh: 1 − smoothstep(1 − a, 1, d / dim radius), as Bounce's emission reads Attenuation), so seeing fades out as its light does. Attenuation 0 keeps a hard edge. Spotlights (their beam) and directional lights (even light) as before. **Look change:** the player's view of a lamp's light fades into the fog. Discussed with the user: Bounce's lift reaches only near lit ground (strength washes that out more, the darkest shade stays black); the target is the GM view's even lift in shade (their image 3): for the Bounce round. Foundry's vision Saturation / Contrast showing no change: to check with Penumbra off.

## 0.50.41 (shadows no longer jump on a pan or zoom)

The user's client: now and then on a pan or zoom the shadows came out offset. A view-following mask (a directional light's) is refit to the view on a pan: the light's layers and its soft vision edge (0.50.39) were pointed at the new rect before the mask was drawn there (a frame for the layers; until Foundry next redrew its vision for the soft vision edge, which could be a while). Both now move when the mask is drawn (`job.uvRect` applied in drawMask; the soft vision mesh's `uRect` / `uMask` set there too). No look change otherwise.

## 0.50.40 (no light darkens the scene: the shadow overlay is off)

The user's map test (a picture under the lights): with a directional light on, a lamp-lit room went darker where the directional light was blocked, and an arc showed where the lamp faded. The overlay darkened everything in a directional light's shadow, other lights' light included. The user: a directional light is a light like any other (fill light, lava field, a craft overhead), and a big spotlight could be a sun. So every light now works the same: it only adds light, its shadow is its own light missing (its own layers, the mask), and the scene's darkness is the ambient shadows fall back to. A bright light still brightens a scene at Darkness 0 (overexposure, exposure.js), and its shadows show there as that extra missing. The overlay is neither composed nor drawn (`overlayOn` false; the tests switch it on to keep its code checked until the review removes it, with Bounce's lift for it). **Look change:** directional lights cast no shadows on a fully bright scene (Darkness 0) unless they brighten it past normal; for sunlit scenes with strong shadows, raise the scene's darkness (about 0.6–0.8) and let the directional light light it. A little less work per frame (no overlay composed on light changes, no full-screen overlay drawn). Bounce still works out its lift for the overlay (`resolve`'s lum): wasted now, to remove in the Bounce speed round.

## 0.50.39 (soft vision edge: a token's view fades out across a soft shadow)

The user's player view (0.50.38): a hard line inside a directional light's soft shadows, a darker band past it. That line was the edge of what the token sees (fog beyond it). Foundry's fog shader (VisibilityFilter) reads how much of a point is seen as an amount (`mix(fog, scene, v)`, v the vision texture's red), but every light drew its shape into it at full strength. Now a softened light draws its lit area (detectShape: the same area as before) with its own light amount from its mask (`syncSoftVision`, a mesh per light in `vision.light`, MAX like Foundry's, after its cached lights, still under Foundry's sight mask; v = smoothstep(0, 0.5, lit): fully seen once half the bulb shows), and Foundry draws an empty shape for it (`withVisionShapes` around refreshVisibility / refresh). Nothing is seen that wasn't before, tokens are detected as before (testInsideLight keeps the detection shape), explored fog follows what was seen. Not for lights that provide vision (Foundry's cut-out mask) or drag copies. Cost: a mesh per softened light, drawn only when Foundry's vision is (and when a light's mask is redrawn). **Look change:** the view fades into the fog across soft shadows (player side). Wall Murals' eye shadow and EWH's strips draw into the same vision: to check with them on. From Foundry v14's CanvasVisibility source (the user's vision-source-macro.js dump).

## 0.50.38 (no lamp shadow through walls in the overlay; a directional light's whole soft edge counts as seen)

From the user's screenshots (Bounce big test, a wall of the L room deleted):
- **The arc in a room from a lamp outside it, through an open room's wall (Shadow Darkness 1):** the shadow overlay. It darkened the whole canvas by each light's "missing light" (its potential with no walls, less the brightest light there), so a lamp outside a room took the room's own lights away as far as it reached, and pushed every lamp's shadow below the scene's darkness. Only directional lights (the daylight, which the scene's own brightness stands for) now darken through the overlay (`overlayDarkness` 0 for any other light); lamps and spotlights still count as light there (they lift a directional light's shadows). A lamp's own shadow was already left out by its own layers (the mask). **Look change:** lamp and spotlight shadows are never darker than the scene's darkness, and darken nothing at darkness below 1 beyond their own missing light; Bounce areas fed by lamps no longer carry the lamp's shade. Shadow Darkness below 1 still lets that share of a lamp through its walls where a room isn't closed (only Shadow Darkness 1 stops it there for now; the fill rework is the next step).
- **A hard line in the middle of a directional light's soft shadows, where a token sees:** the vision mask (0.50.33) used a directional light's hard lit area. Now its reach: the union of its parallel lit areas from its direction ± its angular size (`reachPolygon` in directional.js, `_penumbraReach`, used by finishShapes as the detection shape). Kept while the direction, size and hard area stay the same.
- **The map seen with no lights on after a directional light is switched on and off:** not found yet. test/scenes/vision-check-macro.js now also lists, per light source, whether its light is still on the canvas (`objectGone`, `onLayer`, `docInScene`), its layers, and each viewer's range and vision mode: asked the user for its line while it happens.

## 0.50.37 (closed rooms from the whole level: no light or gobo through walls)

The user's images: lights outside a closed room still lit inside it (faintly), an arc edge inside, and a spotlight's gobo through the room's wall and on through the next wall outside. Cause: a light's wall graph holds only the walls in its reach, so a room that runs past the reach had no far side and never counted as closed; the light's shadow darkness share (15% at 0.85) then went in, carrying the gobo and the overlay's edge. Now the sealed fill (the mask's blue) comes from closed rooms built from every wall on the light's level that stops it completely (full height for it, not a window, not open, not moving), cut where walls cross or meet mid-span (`splitAtCrossings`, now in soft-geometry.js). Built once per set of walls and light height (an LRU of 8) and shared by all lights; shadows themselves still come from the light's own walls. Diagnose shows `rooms: { faces, inside }`. Look change: closed rooms a light is outside of are now black for it wherever they are, not only when small. Still by design: walls lower than the light (a directional light high above 1000 ft walls) don't seal; behind a single wall the shadow darkness share still passes (Shadow Darkness 1 stops it). Test: test/rooms.test.mjs.

## 0.50.36 (the bulb really blurs a lamp's gobo)

The user's gobo check (a Flat stained glass lamp, 13 ft, Bulb 5): the light got the blurred copy and the curve, yet showed no blur, and Bulb Size changed nothing. Two causes: the blurred copy was at its cap (30% of the image) for any bulb, so the bulb never mattered; and crossfading a blurred copy over a sharp one leaves the sharp lines showing until the blurred one has all but taken over.

- **Blur by mipmaps** (projection.js `pnGoboReadBlur`, `pnGoboBulb`; gobo.js `lampBlur`, `lampBlurAt`): each point reads the image's own mipmaps, its footprint widened to the bulb's blur there: B × (√(1 + (k·d)²) − 1), B the bulb's diameter over one image's width (× 0.7), k the light's radius ÷ its height, capped at half an image. Sharp under the lamp; blurrier outwards; a bigger bulb or a lower lamp blurs more. No second image (less memory, no crossfade). Omni gets mipmaps when its bulb blurs (its footprint from the blur alone: no seam). ES 3 only (Foundry's light shaders); WebGL 1 keeps the old two-image path unused.
- **Look changes:** a lamp's gobo is sharp around the lamp and really blurs outwards, by Bulb Size (Bulb 5 at 13 ft: mush halfway out; Bulb 1: a soft edge).
- **Known:** Volumetrics' air reads an Omni lamp's gobo with mipmaps now; a faint line may show where its copies meet, in the air only.
- **Tests:** gobo-bulb.test.mjs (WebGL 2: sharp in the middle, blurred outwards, more with a bigger bulb); gobo: the blur's numbers.

## 0.50.35 (no shadow arc in sealed rooms; gobo check)

From the user: a light outside a closed room still drew an arc inside it (darker within its reach); and Bulb Size no longer blurs a lamp's gobo at all (any size, any height).

- **The arc:** Soft Shadows' overlay counted a closed room the light is outside of as that light's shadow, so it darkened the room's own lights out to that light's reach. The overlay now leaves sealed places (the mask's blue) out for that light (`composeFrag`: discard). Inside a pillar is sealed too (soft-pixi samples just behind it now).
- **Gobo blur:** in a browser test the blurred image is made and sent (far image on, R ÷ h); in Foundry it doesn't show. `api.softShadows.bulb(light)` and test/scenes/gobo-check-macro.js report what a selected light's bulb gives its gobo and what its shaders got, to find out where it's lost.
- **Look changes:** no darker arc inside a closed room from a light outside it.

## 0.50.34 (sealed rooms get no light; lamp gobos sharp under the lamp)

From the user: the vision problems were mostly a directional light with Foundry's Provides Vision ticked (theirs, now off); 0.50.33's vision fix holds. Left: a faint gobo pattern inside a closed room from a spotlight outside it. Then the agreed gobo blur rework.

- **Sealed rooms** (soft-geometry.js `FILL_FRAG`, `penumbraVisibility`; soft-shadows.js `setClearColor`): a light's Shadow Darkness lets that share of its light into its shadows (0.85: 15%), and that 15% carried the gobo into a closed room the light is outside of. The fill for closed rooms (and, for a light inside a closed room, everything outside it) now also marks the mask's blue; the light layers give none of the light there, whatever the shadow darkness. Behind an ordinary wall the share still comes through. Only walls the light can't pass over close a room (a directional light above 1000 ft walls doesn't seal them).
- **Lamp gobos and the bulb** (gobo.js `lampSoften`, `lampMix`; projection.js `pnGoboFarK`): sharp under the lamp, softening outwards by how much further the light travels than straight down: blur width = bulb diameter × (√(h² + d²) ÷ h − 1), h the lamp's height (at least one square). Two images, sharp (only the gobo's own Blur) and blurred as at the light's edge (× `GOBO_BULB_SHARE` 0.7), crossfaded along that curve. Omni and Flat. Spotlights stay focused (0.50.30); directional lights keep their even blur. `softHooks.bulbOf` gives the light's height too.
- **Look changes:** a spotlight or lamp outside a closed room no longer lights it at all (no faint gobo); a lamp's gobo is sharp around the lamp (0.39–0.50.33 blurred the middle too), blurrier at the edge, more for a big bulb or a low lamp.
- **Tests:** sealed.test.mjs (open 1, behind a wall 0.15, sealed 0); gobo: the blur curve and its numbers, the far image a quarter in halfway.

## 0.50.33 (what a token sees lit; settings tidy)

From the user's look at 0.50.32: Lights add up "working the way I think it should for the first time"; the pillar fragments gone. New: a token sees lit floor through walls (a spotlight outside a closed room lighting its floor, a gobo through the wall, an omni's circle seen from outside, a directional light's patches; and grey floor with directional-shaped shadows with every light off).

- **Vision uses the area the bulb really reaches** (soft-shadows.js `patchDetection`): Foundry draws each light's shape into what a viewer sees as lit. A softened light's shape is its whole circle (the mask does its shadowing when drawn), so everything behind its walls counted as lit. `CanvasVisibility#refreshVisibility` and `#refresh` now see the lit area (`detectShape`), as `testInsideLight` already did. `diagnose().visionPatched` says whether it took. Fixes the spotlight through the room's wall (image 4) for sure; images 6–9 (seeing into the room from outside, a light that's off still showing) not explained yet.
- **Vision check macro** (test/scenes/vision-check-macro.js): every light source Foundry holds (even ones that look off), its drawn shape and lit area, the vision sources' sight, and how Foundry's vision is built. For the user to run on the client that sees too much.
- **Lighting Multiplier default 0.5** (was 0.3). Worlds that set their own keep it.
- **A player's settings:** Compact light panel and Light snapping gone (they edit no lights); their four rows (Quality, Debug, Soft shadows, Volumetrics) one plain list, no headings.
- **Look changes:** a token no longer sees a softened light's floor where walls stop that light; new worlds' lights brighter (Multiplier 0.5).
- **Noted for the next round:** Bounce on EWH's 3000-wall stress scene drops below 30 fps with a few lights (the user's list: CPU or GPU, walls gathered per light, work when nothing moves, field size zoomed out, cost per light).

## 0.50.32 (overexposure that adds up)

From the user's six-light test and a flash bomb on a dark map: overlapping lights only ever reached the map's own colours, while one light above Brightness 0.5 blew the map out through Foundry's background layer, and the Lighting Multiplier didn't touch that. Agreed: a third way, overlaps spill over into overexposure (not "no overexposure", not replacing how Foundry blends lights).

- **A light's level** (shared.js `lightLevel`): 1 shows the map at its own colours, above 1 overexposes it. Up to Brightness 0.5 as before (0.5 gives the Multiplier). Above 0.5 each 0.25 doubles it: Multiplier × 4^(2v − 1). At Multiplier 0.5: Brightness 0.75 shows the map as it is (the user's own match), Brightness 1 twice as bright (about what Foundry showed). The Multiplier now scales the brightest lights too (0.25: Brightness 1 is just the map). `brightnessScale` / `lightAppears` follow it, never past full.
- **Overexposure** (new scripts/exposure.js): each frame, each light's illumination mesh is drawn again at half the screen's size into a sum (its shape, shadows and flicker × its level; hook `penumbraExpo` in soft-geometry.js), colours added, alpha the brightest. One screen-sized draw, first in Foundry's background layer (brightest wins, like the lights' own backgrounds), shows the scene × the total where it's past 1: the brightest light plus the others × Lights add up. Foundry's own background `exposure` is set to 0 for the lights counted (negative values left). Nothing is drawn while no light can pass full. A float sum where the GPU has one, else ÷ 8 in bytes.
- **Speed:** one small extra draw per light and one screen draw, only while some light or overlap can pass full.
- **Look changes:** overlaps brighten past the map's colours and blow out to white where enough light piles up (six half lights at Multiplier 0.5: white). Brightness 1 follows the Multiplier. Tokens under it are overexposed too, as with Foundry's own. Spotlights and directional lights join in when their illumination has the hook; any that don't keep Foundry's own overexposure.
- **Help texts:** Lights add up and Lighting Multiplier say how it works now.
- **Not tested in Foundry:** that the background layer draws our pass (diagnose: `api.softShadows.diagnose().exposure`: `placed`, `drawn`, `float`).
- **Tests:** exposure.test.mjs (the curve; one light at 2 doubles the scene; two at 0.75 add to 1.5; Lights add up 0 keeps the brightest; six half lights blow out; falloff counts; only where the light is; the byte sum).

## 0.50.31 (gobos as light, the pillar's dark blobs, the drag flash)

From the user's look at 0.50.30 (Spin, preview tint, Drift, layout, Reset, the dark lines and the dotted line, Omni's core, the motions: all good).

- **A gobo is light** (shared.js `applyFilterLevel`): the light's background layer no longer takes the gobo (`pnGoboCut` 1 there always). It painted the image over the scene, other lights included: the image's dark parts darkened them (and tokens), its colours lay on top. Now only the light's own layers carry it: a gobo blends with other lights (Lights add up, Lighting Multiplier), and its dark parts only take away this light. A little cheaper, if anything.
- **Bounce's dark blobs beside pillars** (bounce-field.js `splitAtCrossings`, `darkPlaces`): the user's diagnose showed one closed place with no shape of its own (walls crossing, not meeting at their ends). Then every dark place's mask was grown on the GPU from its cells (which steps round corners on some GPUs: the blobs), not drawn as its shape. Now walls are cut where they cross or one ends on another, so such places have a shape too, and any place still without one is grown on its own.
- **No radius circle for a frame when a spotlight or directional light starts to move** (carrier.js `guardDragCopies`): a drag copy's stray children (and its original's) hidden just before every frame is drawn while a light is dragged; core added the circle between our tidies.
- **Lights add up test scene** (test/scenes/lights-add-macro.js): six white lights at Brightness 0.5 in a ring, all six over the middle; sets Lighting Multiplier 0.5 and Lights add up 1. One light 0.5, two 0.75, three 0.88, six 0.98: close to white, never past it.
- **Not changed yet (asked the user):** the bulb's blur on lamps (a sudden blurry, blobby step as Scale crosses a size; too blurry with a big bulb). Proposed: sharp where the light points (under a lamp, a spotlight's pool middle), softening with distance by Bulb Size over the light's height, one sharp and one soft copy crossfaded (no steps), no new controls.
- **Look changes:** gobos blend with other lights instead of lying over them (dark parts no longer darken the scene or tokens); no dark blobs past pillars from Bounce.
- **Tests:** bounce-field (a "#" of crossing walls has a shape; the pillar's mask stays inside), gobo (the background layer never takes the gobo).

## 0.50.30 (the user's third round of gobo notes)

From the user's look at 0.50.29 in Foundry (spotlight and lantern gobos, the card and its window).

- **Spin no longer jumps** (gobo.js `motionTimes`, `moveMap`, `warpUniforms`): every motion was speed × one clock since the page loaded, so a new speed put the image somewhere else entirely (Spin 0 → 1°/s turned it about half a turn; scrubbing threw it about). Each light now keeps a time per motion (Spin, Drift, Pulse, Ripple, Swirl speed), rescaled when that speed changes so the image carries on from where it is (from its placed spot when it starts from or stops at 0). The card keeps its own clocks (`card:<id>`).
- **The card's colour follows Color Intensity** (gobo-preview.js `lightColour`): 0 is white, as on the canvas; the sheet's fields as typed.
- **Drift greys out with Tile Off**, in the sheet and the window: the Gobo tab's own dimming undid the kit's (`follow()` after it).
- **Gobo tab layout:** Blur, Brightness and Strength under Image; then Placement, then Motion. The window's panel matches (Image, Placement, Motion).
- **The window's Reset to default works** (on selects too: Image, Fit, Tile…): the sheet's own defaults (`setPanelDefault`, field-menu.js `defaultFor`).
- **Tile Off's soft edge without a dark rim** (gobo.js `preparePixels`, `repeat`; projection.js `pnGoboInside`): the image is blurred with its own edge colours carried on (was into black), its texture clamps at the edge (it wrapped, blending the far side in), and the shader's soft edge is centred on the image's edge, as wide as the blur each way (`EDGE_BAND` 1, `pnGoboFx.x` now a half width).
- **A spotlight's gobo is sharp at Blur 0, whatever the Penumbra angle:** a spotlight's slide no longer gets the bulb's blur (it was a share of the bulb over the pool's size, so a smaller pool blurred more); no 0.15% blur at Blur 0 any more (`blurFraction(0)` = 0); the built-ins drawn at 1024 (leaves 256; stained glass 0.1 s once); anisotropic filtering for a slide thrown at a slant.
- **No dotted line where copies join** (projection.js `pnGoboHw`): when the texture's own wrap already does what Tile says (Repeat, Mirror, or clamped for Off), the shader reads it as it is: no `fract`, so no mipmap seam, in the lights and Volumetrics' air (WebGL 1 shaders had the seam).
- **A gobo applies in shadow too** (projection.js `penumbraGobo`): what a shadow lets through stayed plain light, so where the image was dark a shadow showed as light (the pillar under the window panes' black).
- **Omni's core:** finer with many copies (as before up to 5, half the size at 24: `pnGoboCore`, `coreScale`); turned by Swirl and Swirl speed, rippled, and zooming out with Drift (two zooms crossfaded, `pnGoboCoreZ`), as the copies round it move. In the card too.
- **Not changed:** Pulse speed's range and Ripple size's top (20) are the Panel kit's (`fx.js` `FX_RANGES` and its clamps): asked of the kit. The window's overscan: no speed cost (the card draws per pixel, not per copy). **Bounce's dark marks by the pillar at low Quality:** not found in the test scenes yet; asked the user for `api.bounce.diagnose().field.closedPlaces`.
- **Look changes:** motions carry on smoothly when their speed changes; the card is tinted as the light at its Color Intensity; a Tile Off image's edge is evenly soft (no dark lines, a little wider past the edge); spotlight gobos sharper (Penumbra angle doesn't change it; Blur 0 is crisp); repeating gobos have no seam line; shadows under a gobo show the image dimly instead of plain light; Omni's core finer past 5 copies and moving with Drift, Swirl and Ripple.
- **Tests:** gobo (motion clocks: Spin 0 → 1 → 2°/s carries on, Drift's new speed starts where it is; the core's size by Copies, its zoom with Drift; a slide's blur keeps its edge colour; the soft edge centred on the image's edge; a shadow through the image; Blur 0 is none).

## 0.50.29 (Lights add up works with Soft Shadows on)

The user's console check of the illumination layer: every light had its companion, every one hooked; the pillar shadow vanished under any second light (point, spot or directional), with Bounce off too.

- **Cause: a blend mode number used twice.** The companions' blend (shared.js `companionBlendMode`: dst + src × (1 − dst)) was registered as 7172, and Soft Shadows' overlay (soft-shadows.js `maxBlendMode`) registers its own MAX mode under 7172 too, unconditionally. Once the overlay had drawn, every companion drew brightest-wins, so Lights add up did nothing whenever Soft Shadows was on: a light's shadow was filled by any other light there, and overlaps barely brightened (also why 0.50.9 "made no visible difference", and why 2026-11-24's check "just subtle").
- **Fix:** Penumbra's blend mode numbers in one place (shared.js `BLEND_IDS`: overlay 7171 / 7172, companion 7181), and the companion's mode re-registered if anything else took its number.
- **Look change:** with Soft Shadows on, Lights add up (default 1) now really adds: overlapping lights are brighter, and one light's shadow shows under another light (as a partial shadow, not gone). Scenes with many overlapping lights get brighter than they've looked so far: Lighting Multiplier (0.3) was tuned while this was broken, so it may want another look.
- **Tests:** light-blend (the overlay's modes registered first, as in Foundry: two half lights still three quarters, a shadowed light's area shows only the other light; all blend numbers different). Fails on 0.50.28's numbering.

## 0.50.28 (Panel kit 1.10.1: the user's second round of gobo notes)

- **Panel kit 1.10.1** installed unchanged (kit.js dc579c00…, preview.js feff9407…, fx.js b92ae08a…, README.md 82c68384…, INSTALL.md 4b45e79d…; all five matched the artifact). The kit's side: number boxes take any value (forms always save), Tab goes box to box, no dead zone at a curved slider's low end, Spin / Drift / Swirl / Swirl speed with 0 in the middle, sub-settings dimmed while their main one is 0, Pulse up to 2 (a ratio), Drift both ways, Swirl speed needs Swirl (±90° per crossfade), Ripple tint (replaces the troughs' grid-like dimming), `kit.preview.snapGrid`, the rows beside a card as wide as their labels.
- INSTALL.md's Penumbra items, checked against the code first:
  - **Update sometimes does nothing:** the Brightness row's own number box (built outside the kit, light-config.js `addBrightnessRow`) had `step="0.05"`: a value from core's slider such as 0.33 is off that step, and an unnamed box still stops the browser saving the form. Now `step="any"`. Every other number box is the kit's.
  - **Dotted line along a tile's edge:** already done for the lights (0.50.26: `textureGrad` from the untiled coordinates, ES 3). Not changed: Volumetrics' shader is WebGL 1 (`texture2D`), so the beam's air may still show a faint seam where a repeating gobo tiles.
  - **Tile Off: a soft edge** (projection.js `pnGoboInside`, `pnGoboAt`; gobo.js `EDGE_BAND`): the image was blurred into black inside its edge, then cut hard at half brightness. Now it also fades out past the edge over a band as wide as the blur (× 1.2, in `pnGoboFx.x`, which was unused), read just inside the edge. In the shader, Volumetrics' tint and the card (which now blurs a Tile Off image into black too).
  - **Omni, Drift negative:** works with the kit's −10…10 (our Omni map already passed the sign: inwards). Hint updated.
  - **Omni's core** (projection.js `pnGoboCore`): turns the same way as the copies round it (it turned the other way), and its images are about the size of a copy where the two blend (√(copies ÷ 1.26 × the radial stretch), ÷ Pulse), so it follows Copies and Pulse. The card draws the core too (it had none).
  - **Flat point light: Scale 1 = 8 squares** (`FLAT_SQUARES`), default 1. An older Flat light's Size (`scale`, squares) is read as ÷ 8, so it looks the same. Its Scale snaps onto 1 on the card, as a spotlight's.
  - **Spotlight Cone and Penumbra angle** (gobo.js `slideFrame`): the slide's edge is now the middle of the beam's soft edge (the cone's edge + half the Penumbra angle), so Penumbra angle scales the image both ways (below 0 it did nothing, above 0 it grew it). With 0.50.27's perspective slide, Cone and Penumbra angle scale it smoothly about the beam's axis.
  - **Snap more often:** a drag on the card snaps Offset to quarter images (`snapGrid`, 0.25: our Offset is already in shares of the image as shown, so no ÷ Scale).
  - **Ripple tint:** its row in the Motion group (`rippleTint`, default 1). Nothing clamps the light × `k` (shader, Volumetrics, card).
  - Pulse to 2 and the dimmed sub-settings: nothing to do.
  - **An Image section above Placement (1.10.1):** Image and Custom image in their own sub-group (`pn:gobo:image`), above the Placement card; Placement starts with Projection (and Copies). The same in the window's panel.
  - **The rows beside the card:** already in `cardHtml({ side, sideGrid: true })`: nothing to do.
- **Look changes:** a spotlight's gobo with Tile Off (and a Flat lamp's) has a soft edge as wide as its blur instead of a hard cut; Omni's core turns with the copies and its pattern is finer (it follows Copies); a Flat point light at default Scale shows 8-square images (were 6), and a Flat light whose Scale X / Y was set in 0.50.26 now reads it × 8 squares; a spotlight's image is a little smaller with the default Penumbra angle (6°: the slide's edge is 3° in from the pool's edge) and shrinks with a negative one; Ripple's waves light and darken (kit) instead of the grid-like dimming; Pulse 0.5 now swings to 1.5× and two thirds (was 1.5× and half).
- **Tests:** gobo (Flat Scale in 8 squares and older Sizes; Omni's Drift sign; Penumbra angle scaling the slide both ways; Tile Off fading past the edge on the GPU; kit 1.10.0's Ripple tint and Swirl speed rules), light-config (kit 1.10.1; the Image sub-group above Placement; the Ripple tint row; a Flat lamp's old Size 4 shown as 0.5).

## 0.50.27 (Tokens under a beam; Bounce colour by Color Intensity; a spotlight's gobo in perspective; snapping onto the grid, live)

From the user's look at 0.50.26.

- **Tokens and a spotlight's beam** (volumes.js `tokenCut`, `beamAt`, `beamOver`; volume-shader.js `TOKEN_LIT` = 0.35): above the beam, no air over the token (as before, confirmed); **under it** (the beam passes over its head) the air is over it as when it's in it (15% of the token shows), where 0.50.21 gave none; **in it**, the token is also lit by the beam: its own colours × the light's × `TOKEN_LIT`, added over it where the air is. Cheap: the cut texture's colour carries the token's colour (and tint) × how much of it is in the beam (a grey sprite tint), read back unpremultiplied.
- **Bounce's colour follows Color Intensity** (bounce.js `colorOf` through volumes.js `airColor`): as the light shows it, 0 white light, 0.5 and up the full colour (as Volumetrics). A bright green light at intensity 0 no longer bounces green. (The user wondered about a Bounce tint again: asked.)
- **A spotlight's gobo is thrown in perspective** (gobo.js `slideFrame`, `slideToFloor`; spot.js; projection.js `pnGoboP`): the image sits on a slide square to the beam and lands on the floor as a projector's does: smaller on the near side of the pool, bigger on the far side. A projective map, light square → slide: σ = (D·U, D·V) / (D·A) / tan(outer) for D the floor point from the lamp; the image's frame on the slide is the cone's circle (radius 1), so Fit, Scale, Offset, Rotation and the motions all work on the slide. The shader divides by w (`pnGoboP` holds w − 1, so 0 is the old flat map: Volumetrics and raw tests unchanged); Volumetrics' beam tint takes it too (it copies `pnGoboP`). The card: the same division; its drags through the slide's px per unit at the pool's middle (`k`) and its axis's floor direction (`fdir`); the turning point and the drift arrow thrown onto the floor.
- **Light snapping (fine, finer) onto the grid** (light-config.js `fineAt`): on a square grid, steps of a quarter (an eighth) square counted from the middle of the square the point is in (core's CENTER snap), so the grid's lines and centres are always among them. 0.49's VERTEX mode at resolution 4 includes token-corner modes, which a light has no size for: lights landed between the lines. Other grids: as before.
- **Light snapping applies as soon as it's picked** in the settings window (this client; `pendingSnap`): kept by Save Changes, back to the saved one when the window closes without saving.
- **Not changed yet: lights adding up.** The user's three pictures: with a directional light added, the point light's pillar shadow vanished under it and the overlap didn't brighten much; their Photoshop "screen" of the three lights kept every shadow (but washed out). At Lights add up 1 the companions already blend as a screen in shares of the room above the darkness, so a lost shadow points to a light without its companion (the directional light suspected). Asked for a console check (the illumination layer's order, which lights have companions and the hook) before changing anything. Getting "close to white" where lights overlap is a separate step: Foundry's lighting tops out at the map's own colours, so it would be overexposure, a new look to agree first.
- **Look changes:** a token under a beam has the beam's air over it; a token in a beam is a little brighter; a spotlight's gobo is in perspective (copies smaller near the lamp, bigger far off; a single slide's middle is where the beam's axis lands, not the pool's middle); a light at Color Intensity below 0.5 bounces a paler colour; fine / finer snapping lands on the grid.
- **Tests:** volume-pixi (a white token in the air brighter than a black one; `beamOver`), bounce-mock (bounce colour by Color Intensity), gobo (the slide's map: the axis at the image's middle, the cone's edges at its edges, the pool's middle past the image's), entry (fine / finer from core's centre), light-config (snapping live from the settings window, put back on close).

## 0.50.26 (Panel kit 1.9.0: the user's notes on the gobo card and window)

- **Panel kit 1.9.0** installed unchanged (kit.js 5f1b0683…, preview.js 586199b7…, fx.js 18b5e8c8…, README.md 54be9956…, INSTALL.md fefd32ac…). Its change: from the user's first look at the gobo and mural windows (the window's divider and right-click menu, the turning-point mark, the note over the card, sharp drags, `ctx.frame`, `kit.rows.placement` and `kit.ui.pair`, fx.js's Swirl speed turning the vortex, plain numbers, indented sub-settings). INSTALL.md's Penumbra items, all done:
  - **Dragging a light kept the card:** `goboGeometry` reads the drag copy (`canvas.lighting.preview`) while Foundry drags the light, and keeps the last geometry through a step with none.
  - **The window's drag:** no picture of its own at half size (`res` gone), the margin from `ctx.frame`; the picture is drawn at the canvas's size, over the whole canvas.
  - **Overscan:** the image shows faintly past the light on every kind (a directional light's patch is marked too).
  - **The turning point:** `draw` returns `axis` (the image's middle; Omni: the light).
  - **Blur, Brightness, Strength and the light's colour in the card**, as the shader does (the blurred copy from `preparePixels`, cached).
  - **Placement as the mural's:** the Gobo tab's Placement is Image, Path, Projection, Copies, then `kit.rows.placement` (Fit, Tile, Scale X / Y linked, Offset X / Y, Rotation): plain numbers, no % rows. New flags `scaleX`, `scaleY` (blank: the old Size, `zoom` for a spotlight, `scale` in squares for the others, so older lights and presets look the same; negative flips) and `fit` (stretch / fit / cover: only a custom image that isn't square looks different; custom images keep their shape, `aspect`). The handle's scroll sets both. No Fill / Opacity (outside a spotlight's slide stays dark).
  - **Sub-settings:** Path and Copies indented (`pn-row-sub`).
  - **A Flat point light can have Tile Off** (one image). A Flat light never set to Off (no string saved) still repeats (`tileFor`).
  - **Tile on the canvas:** the gobo shader tiles the image itself (`fxTile`) before every read, on every kind and in Volumetrics; in ES 3 with `textureGrad` from the untiled coordinates (no mipmap seam). Swirl's black came from the same cause.
  - **Swirl speed turns the vortex:** two readings mixed (`fxWarp2`, `pnGoboFxD`); Omni's two turns of its twist (`fx.swirlFlow`, `pnGoboFlow`); Volumetrics copies both. The card mixes the same two.
  - **Reset to default in the Gobo tab:** the field menu knows the gobo's table and fx.js's (`case "gobo"`).
  - **Panel width:** Penumbra never set one (nothing to drop).
- **Look changes:** a Flat point light set to Tile Off shows one image; Repeat and Mirror now tile on the canvas (they may not have before); Swirl speed turns the image round instead of winding the twist up; the card shows the gobo blurred, brightened and tinted as the light is. Lang: the Gobo's old Size / Offset / Rotation / Spin / Drift keys removed; `Gobo.Place.*`, `Gobo.ScaleHintSpot`, `Gobo.ScaleHintSquares` added.
- **Tests:** gobo (Scale X / Y and Fit, `tileFor`, Swirl speed's uniforms, the shader tiling a clamped texture with Repeat and Mirror, Swirl speed GPU vs CPU, the ES 3 shader compiling with `textureGrad`); light-config (kit 1.9.0, the Placement rows with no %, scroll setting Scale X and Y, the turning point, the card following a dragged light).

## 0.50.25 (Panel kit 1.8.0: the gobo's preview card and window; its motions from kit fx.js)

- **Panel kit 1.8.0** installed unchanged (kit.js 7f009ec7…, preview.js bbc89180…, fx.js 2707ed4e…, README.md 07b43abe…, INSTALL.md a731f733…). 1.7.0: `kit.preview` (the in-sheet card and pop-out window, from Wall Murals 0.21.2, panel-kit/PREVIEW-SHELL.md). 1.8.0: `fx.js` (the image motions shared with Murals, panel-kit/FX-LIBRARY.md with Penumbra's answers), `kit.rows.fx`, `ui.row` `attrs`. INSTALL.md's new Penumbra items: all added (below).
- **The gobo's motions on kit fx.js** (gobo.js, projection.js):
  - **Moves on the CPU:** Pulse, Spin and Drift as one map a frame (`fx.fxMove`), composed with the gobo's frame (`placedFrame`) into `pnGoboA` / `pnGoboB` (`motionAt`). The gobo's own Spin and Drift maths are gone (`movedFrame`, `polarMove`). Clock: `fx.fxTime({ id })` (this client's, since the page loaded, plus a phase per light), not `Date.now()`.
  - **Warps per pixel:** `fx.FX_WARP_GLSL` once in the gobo GLSL (light shaders and Volumetrics), called in one place each (`pnGoboWarp`): Swirl then Ripple, the light × Ripple's shimmer. Uniforms `pnGoboFxA` / `B` / `C` (`fx.fxUniforms`), skipped when both are 0. Volumetrics copies them, so the beam's tint moves with its pool.
  - **Tile:** off / repeat / mirror (`fx.tileOf` reads the old true / false). Directional and point lights: Off reads as Repeat. Mirror uses the texture's own mirrored wrap (no `fract` in the shader: it leaves a mipmap seam line between copies); the prepared image's key includes it.
  - **Omni**, with fx.js's parameters: Pulse scales the distance from the bulb (`fx.pulseScale`), Swirl turns the angle by the twist × its falloff (no extra `atan`), Ripple wobbles both coordinates (the warp, its Swirl off). Uniform `pnGoboOmni` (pulse, twist, reach).
  - **Rows:** Tile beside Size; a collapsible **Motion** sub-group (`kit.rows.fx`): Spin, Drift, Direction, Pulse (and speed, shape), Swirl (and size, speed), Ripple (and size, speed, direction). `kit.followSelect` dims Drift and Direction while Tile is off (our old Drift-without-Repeat dimming removed); Omni dims Direction (it drifts outwards). Lang keys `PENUMBRA.Gobo.Fx.*` (fx.js's texts, a few made for gobos).
- **The gobo's preview card and window** (new gobo-preview.js on `kit.preview`): in the Gobo tab, a **Placement** card beside Image, Size, Tile, Offset X / Y and Rotation (stacked above them in the usual narrow panel), with a pop-out window (snap switch, Play, the Gobo rows as its side panel).
  - **Drawn** where the light lands, on the CPU from the same maths as the shader and from the sheet's values: a spotlight's pool (its edge dotted), a point light's circle (Omni's copies round it, or Flat's repeat), a directional light's patch round its arrow; the pattern faint outside the light. Built-in images from their pixels; a custom image once loaded (one from another site can't be read: outline only, with a note). Marks: the outline, a drift arrow. Readout: the pool's size, copies round, or squares per image.
  - **Handle:** drag moves Offset X / Y (shares of the image along its frame); Omni: a drag round the light turns Rotation. Scroll: Size (spot `zoom`, others `scale`); Shift + scroll: Rotation; arrow keys: Offset (Shift: a whole image). Snap: offsets onto the middle (half images on a repeating pattern), Size onto 1 (spot), turns in steps.
  - Spotlights and directional lights keep their last gobo frame on their source (`_pnGoboBase`) for the card. Bound on every render of the light panel (GM only); a light refreshing on the canvas redraws its card.
- **Look change:** Drift's Direction now runs along the image's own axes as Rotation turns them (fx.js's rule), not the scene's compass: a gobo drifting at an angle may drift another way. Spin's range is ±360 °/s, Drift's 0–10 sq/s.
- **Tests:** gobo (motion: drift, spin, pulse, the warp's uniforms, Omni; the gobo shader's warp against fx.js's CPU twin, GPU vs CPU); light-config (kit 1.8.0; Tile and the Motion rows; the preview card in the Gobo tab, drawn, a drag / snap / scroll setting the fields, Omni turning).

## 0.50.24 (Panel kit 1.6.5)

- **Panel kit 1.6.5** installed unchanged from the artifact (sha256: kit.js a536c286…, README.md 266ec006…, INSTALL.md 8c22362c…, unchanged). Its change: Game Settings spacing holds after the first click (title to its line 7px, settings 16px apart), with a console note if a click still changes it. INSTALL.md has no new Penumbra item.
- **Look change:** Penumbra's Game Settings rows a little roomier, and they no longer widen after a click.
- **Tests:** light-config (kit revision 1.6.5).

## 0.50.23 (Gobo: Offset X / Y and Rotation)

For the kit's preview card (panel-kit/PREVIEW-SHELL.md, step 2: "Penumbra's needs" written there): the user chose to add the gobo's offset and rotation, so the card can drag and turn the image as Murals' card moves its picture.

- **Fields** (`flags.penumbra.gobo.offsetX`, `offsetY`, `rotation`; GOBO_DEFAULTS 0): Offset in shares of one image (rows in %, −100 … 100, `ui.range` `scale: 100`; read clamped to ±4), along the image's frame (X along its axis, Y across it); Rotation in degrees (−180 … 180, wrapped), round the moved middle. New rows in the Gobo tab, after Size: Offset X, Offset Y, Rotation. Omni: Offset dimmed (no place to move to); Rotation turns the image round the light.
- **Applied** (gobo.js `placedFrame`, in `goboValues` before Spin and Drift; Omni: `polarMove` adds Rotation to the spin's turn): spotlights, Flat point lights and directional lights; the beam's air takes it with the light's uniforms (Volumetrics copies them).
- **Also noted:** the user is happy with how the beam shows over a low wall once it's below the token's eye (0.50.22): it follows the eye. Not to be "fixed".
- **Look change:** none until a light uses the new rows.
- **Tests:** gobo (placement read and clamped; `placedFrame` moved and turned; unplaced: the frame unchanged).

## 0.50.22 (Volumetrics: sight is sight: no air where a wall's height hides the floor)

From the user (testing EWH's strips): a spotlight's beam passing over a 3 ft wall lifted the strip behind it that the token can't see (EWH's strip): "sight is sight", what a token can't see should be black or fog. The beam fading over and behind walls stays. Cause: since 0.50.16 the air was masked by the vision sources' flat lines of sight, which know nothing of wall heights; EWH cuts its strips (and Murals its eye shadow) into Foundry's vision, which the air no longer followed. The user's console dump of `canvas.visibility.vision` (v14): `light` (masked by the lines of sight; Foundry's light shapes, a black part where the strip is cut), `sight`, `darkness` (erase), all in `CanvasVisionMask`, with Murals' `eyeShadow` beside them.

- **Foundry's vision with every place in sight counted as lit** (volumes.js `renderSight`, volume-shader.js `uSightTex` / `uSightRect` / `uSightOn`): on each sight refresh (and the frame after, for modules that redraw their part late), the vision mask's parts are drawn into a small texture of the whole scene (at most 1024 px a side) with one change: a white fill of the lines of sight first in `light`, and `light` masked by those lines (our own, in scene coordinates) while drawn. Foundry's parts are left as they were (the fill removed, its mask put back). The air's shader reads it once per pixel (max of r, g, b). So the air shows over unlit floor within sight (as 0.50.16), and is gone wherever the vision is cut: EWH's strips, Murals' eye shadow, darkness.
- Without those parts (or no lines of sight), the 0.50.16 stencil mask of the lines of sight, as before.
- PIXI 7 has no MAX blend of its own (`BLEND_MODES.MAX` is undefined: it broke the batch in the test); the fill is drawn NORMAL, first in `light`.
- **Diagnose:** `sightTexture` (its size when used).
- **Look change:** with token vision, the air is gone where a wall's height hides the floor from the token (behind a low wall, behind a mural), as the floor is.
- **Tests:** volume-pixi (air over unlit floor in sight, none in a cut strip or outside sight; Foundry's parts left as they were).

## 0.50.21 (Tokens in the air: 15% of a token shows through; out of a beam by height, no air over it)

From the user (0.50.20 in Foundry): the token sits in the beam now, but a little too opaque to play with ("mix back 15% of the character"), and a token flying up out of the beam should leave it. Also confirmed in Foundry: the beam's walls (0.50.15) block the air: fully behind an infinite wall, partly behind a 10.5 ft one (the light passes over it).

- **Token silhouettes** (volumes.js `tokenCut`, volume-shader.js `uTokenCut` / `uTokenRect` / `uTokenOn`): each frame the tokens in view are drawn, as silhouettes, into one small texture (half the screen's density, at most 1024 px; redrawn only when the view or a token changes). Its alpha is how much of the air over a token goes: the air's shader multiplies by 1 − that, one texture read per pixel. A token in the air keeps 15% of itself (`TOKEN_SHOW`: the air over it at 85%); a token out of the air keeps all of itself.
- **In or out of a spotlight's beam by height** (`beamCoverage`): the token's height (its elevation to `losHeight`, else elevation + its height in grid units) sampled at its centre against the beam's cone (the lamp's height over the pool's floor, the cone's inner / outer angles, softened): a token flying above the beam (or under one that passes overhead) has none of the air over it, and leaves it gradually as it rises. Point and directional lights' air covers any token in their lit shape (`insidePolygon` on the light's mask; the quad's rect is too big for a directional light).
- **Look change:** tokens in the air read through it (15% of the token over the air); a token above a spotlight's beam shows clear of it.
- **Tests:** volume-pixi (a token in the air: the air over it at ~85%; a token flying above a spotlight: no air over it; tokens gone: the air back).

## 0.50.20 (Volumetrics over tokens: after Foundry's token layer)

From the user's console checks: the token's art is drawn once, in `PrimaryCanvasGroup`, before the air; but Foundry v14's `TokenLayer`, in the interface group after the air, draws the token's own parts (a child of the token object, a minified class) over the art's opaque pixels. With `canvas.tokens.renderable = false` the air showed over the token. Wall Murals' glass view was ruled out (hiding it changed nothing).

- **The air after the token layer** (volumes.js `placeAboveTokens`): when `canvas.tokens` is in the Volumetrics layer's parent, the layer (and its sight mask) moves to just after it, with its sort keys; checked once per scene and when tokens are drawn. 0.50.18 / 0.50.19's search for the token mesh stays as the fallback when the token layer is elsewhere.
- **Look change:** the air is over tokens, and over their borders, bars and names too (added light: they stay readable). Templates, walls, notes and controls stay over the air.
- **Tests:** volume-pixi (a token layer in the interface: the air goes after it).

## 0.50.19 (Brightness 0 is no light; token art found through render textures)

From the user (0.50.18 in Foundry): beams back for the GM, but still under the token; diagnose said `order: { tokens: 5, above: true }`: the token meshes came before the Volumetrics layer in the stage's tree, yet showed over it. And with darkness 1 and a spotlight at Brightness 0, its pool and a Wall Murals mural in it still showed.

- **Brightness 0 is no light** (new brightness-off.js, wrapping AmbientLight `_getLightSourceData`): an Ambient Light at Brightness (core Luminosity) 0 or below, not a darkness source, has `disabled` set, as elevated.js does for a light out of the floor's reach. Core still lit a light's area at Luminosity 0 (its dim / bright levels, the map in its background layer, other modules' shaders such as Wall Murals' glass); Penumbra cut only its illumination and coloration. Now nothing: no pool, gobo, mural, bounce or air.
- **Token art through render textures** (volumes.js `renderOrder`, `shownAt`): the walk now skips what isn't rendered in place (`renderable` false, hidden) and follows a group that draws into a render texture to the object that shows that texture. 0.50.18 counted the meshes where they sit in the tree; if Foundry draws them into a texture shown later, that's where they show. Where the token art can't be found, or is shown outside the interface group, diagnose says why.
- **Diagnose:** `order` (`mesh`: the token mesh's ancestors with what isn't drawn, `shownBy`, `why`), `stage`: the stage's tree three levels down, with the Volumetrics layer marked.
- **Look change:** a light at Brightness 0 shows nothing at all (its air too).
- **Tests:** new brightness-off.test.mjs; volume-pixi (token art shown through a render texture: the layer goes after what shows it).

## 0.50.18 (Volumetrics: the GM sees beams with no token selected; the air drawn over tokens)

From the user (0.50.16 in Foundry): with a token selected the beam showed, but the GM with no token selected saw none; and the beam was drawn under the token, not over it.

- **GM with no token selected** (volumes.js `applyVisionFilter`): masked only when token vision is on and there's a vision source, or for a player. 0.50.16 masked whenever token vision was on, and with no vision source the mask was empty: the GM saw nothing. A player with no vision source still sees none.
- **Air over tokens** (`placeAboveTokens`, `renderOrder`): the "canvas order" in 0.50.16's notes was wrong; in the user's v14 scene the token art draws after the bottom of the interface group. Once per scene (and when tokens are created), the stage is walked in render order; if a token mesh comes after the Volumetrics layer, the layer moves to just after the part of its parent (the interface group) holding that mesh, with the same sort keys. A mesh outside the interface group isn't followed (a move elsewhere could put the air under the lighting's darkening); diagnose reports it.
- **Diagnose:** `order` (`moved`, `after`: what the layer now follows, `mesh`: the token mesh's ancestors).
- **Look change:** the air is over token art. If what it follows is the token layer, it is also over token borders and bars.
- **Tests:** volume-pixi (GM with no vision source: everything, a player: nothing; a token mesh after the layer: the layer moves after it).

## 0.50.17 (Panel kit 1.6.4)

- **Kit 1.6.4** installed unchanged from the Panel kit artifact; sha256 checked against its table (kit.js 6f056308…, README.md fd5b6345…, INSTALL.md 8c22362c…). Penumbra's checklist has no item for 1.6.4: its own right-click menu keeps working and now shares one clipboard with the other modules' kits.
- **Look change:** Game Settings rows a little tighter (their first line at the kit's control height, 4 px title to line, 10 px between settings).
- **Tests:** light-config (kit revision 1.6.4).

## 0.50.16 (Volumetrics seen anywhere in a token's line of sight)

From the user (token vision on): a token saw a spotlight's beam only where the floor below it was lit or within its own vision range; walking round showed the beam's source, but the air between was cut. Lit air should be seen wherever the token has a line of sight to it.

- **Masked by lines of sight** (volumes.js `applyVisionFilter`, `sightPolygons`): the Volumetrics layer is masked by the union of the vision sources' line-of-sight polygons (`los`: not limited by vision range; `shape` if there's none), redrawn on every sight refresh. It was Foundry's vision mask, which also needs the floor lit or in vision range. GM without token vision: everything, as before; token vision with no vision source: nothing.
- **Canvas order:** (wrong, see 0.50.18: the beam was under the token in the user's scene.)
- **Diagnose:** `visionFilter` (masked or not) and `sightPolygons` (how many).
- **Look change:** with token vision, a beam is seen along its whole length wherever the token can see, lit floor below or not.
- **Tests:** volume-pixi (within the line of sight but past the vision range: drawn; outside it: not; no vision source: nothing).

## 0.50.15 (Volumetrics: the beam's walls are the ones crossing it; "Brightness at 0.5" renamed Lighting Multiplier; api.lightAppears)

From the user's diagnose: the spotlight's `beamWalls` listed 16 walls, mostly full-height walls and door panels (0–8 ft, and 8 ft up), and none with the 35 ft or 19 ft tops of the walls at its target. The 16 slots were taken by walls in the beam's bounding rect nearest the lamp, many of them off to the side (the airlock and revolving doors are many edges each).

- **Only walls that cross the beam** (volume-geometry.js `beamWalls`, `segmentMeetsConvex`): a wall counts only if it touches the beam's hull (lamp and pool), and the same edge twice counts once; then the nearest 16 as before.
- **Diagnose:** `beamWalls` entries are now `[edge id, bottom, top]`.
- **The setting "Brightness at 0.5" is now "Lighting Multiplier"** (the user; key `general.brightnessAt` unchanged). Its hint says bounce follows it (since 0.50.11).
- **`api.lightAppears(source)`** (new, 0–1): how bright a light shows, for Wall Murals' glass glow (the user chose a glow in Murals over a Penumbra setting; note for its chat: `wall-mural/NEXT-GLASS-GLOW.md`).
- **Look change:** spotlight beams stop at the walls they actually cross, near walls off to the side no longer crowd them out.
- **Asked the user:** tokens show above the volumetrics; they should be in the volume. Where tokens are drawn in v14 is to be checked before moving the layer.
- **Tests:** volume-walls (walls off the hull left out; a wall twice counts once).

## 0.50.14 (A gobo colours a spotlight's whole beam, no Repeat needed; coloured mural glass no longer darkened twice)

From the user's look at 0.50.13: the grey outlines and the spotlight's oval work great; Light Colour and Color Intensity better. With a gobo the beam's air mostly vanished unless Repeat was on. Wall heights didn't seem to affect the air (to check: see below). Murals look dimmer than their preview, dimmer than before.

- **The beam takes the image where its light lands** (volume-shader.js `gFloorK`): the air was coloured by the image at the air's own place on the floor plan. A single slide (no Repeat) covers only the pool, so everything between the lamp and the pool read as outside the slide: dark. Now each column of air is coloured by the image where its light lands on the floor: the light-weighted mean depth of its samples gives the ray, `lamp + d ÷ depth`. One texture read as before. With Repeat on it's more right too (the pattern fans out from the lamp instead of lying flat).
- **Coloured mural glass counts by its strongest channel in the overlay** (soft-shadows.js `composeFrag`; was the mean, from the 0.37 hook doc). Wall Murals' own light-shader patch already takes out what the glass stops, channel by channel; the overlay then counted red glass as two thirds missing and darkened its red light again. Grey (smoked) glass and solid parts as before.
- **Walls in the beam: checked through the real Volumetrics code** (volume-pixi: a wall across the beam darkens the air past it, keeps it before; a wall that lets light through doesn't). `api.volumes.diagnose()` lists a spotlight's `beamWalls` ([bottom, top] in the beam's height units: 0 the lamp, −1 the floor), for the user's scene.
- **Look change:** gobos colour spotlight beams from the lamp on, with or without Repeat; light through coloured mural glass is brighter in the overlay (more so for saturated colours).
- **Tests:** volume-walls (a single slide keeps the beam's air; moved off the pool, the air goes dark); volume-pixi (walls in the beam); soft-pixi (red glass isn't darkened in the overlay).

## 0.50.13 (A gobo shows only with light; Volumetrics: walls stop a spotlight's beam in the air)

From the user's look at gobos and murals: with a gobo on and the light's Brightness at 0, the gobo still showed (the same with a mural's glass). With Volumetrics on a spotlight whose beam hits a wall as tall as the sky, the air past the wall was as bright as before it.

- **Gobo at low Brightness** (projection.js `pnGoboCut`; shared.js `filterLevel`, `applyFilterLevel`; written on every light uniform update in gobo.js and with the Brightness curve in soft-shadows.js `applyBrightness`). A light's background layer draws the map itself under the light, and the gobo was multiplied into it, so the map took the image's colours even with no light to filter. There the gobo now shows by how bright the light shows: full from Brightness 0.5 up (as before), fading to nothing at 0 (`lightAppears(v) ÷ lightAppears(0.5)`). The illumination and coloration layers keep the whole image (they already fade with Brightness). A shader without the uniform set shows the gobo whole (0 = as before).
- **`api.filterLevel(source)`** (new, for Wall Murals): that same 0–1 level for a light, so a mural's glass can fade the same way in the background layer. The mural colour at Brightness 0 is Wall Murals' own light-shader patch; the note for its chat is in the Project at `wall-mural/NEXT-BRIGHTNESS-ZERO.md`.
- **Walls in a spotlight's beam** (volume-shader.js `uWallSeg`, `uWallZ`, `MAX_WALLS` 16, `WALL_SOFT`; volume-geometry.js `beamWalls`; volumes.js `spotWalls`). The beam's mask is the hull of the lamp and its pool, drawn over walls because the beam is in the air above them, so no wall stopped any of it. Now each of the beam's air samples the lamp can't see (the line from the lamp to it crosses a wall between the wall's bottom and top) counts for nothing. The 16 walls nearest the lamp within the beam's rect are fed; heights as Soft Shadows reads them (Wall Height, Slow Doors' moving parts, Default Wall Height), else full height. Open doors, proximity walls and one-way walls the lamp shines through don't stop it; nor do any walls for a light not stopped by walls. At most three walls per column count.
- **What it looks like:** a wall as tall as the lamp (or taller) cuts the air off at its line. A low wall shades only the low air behind it: just past it the air is dimmer, and it brightens again further on where light passes over the wall. A raised wall lets the air through under it close by. Rebuilt when the light's shape changes (walls and doors moving do that).
- **Look change:** gobos fade out below Brightness 0.5 instead of tinting the map; spotlight beams stop at walls.
- **Tests:** gobo (`pnGoboCut` 1 and 0.5 in the shader; `filterLevel`; the background layer cut, the others kept); new volume-walls (beamWalls; the beam with a full, low, raised and far wall, against no wall; writes `/tmp/penumbra-volume-walls.png`).

## 0.50.12 (Spotlight outlines when its lamp or target is selected; Volumetrics: a black light colour no longer hides the air)

From the user (checklist items 0.49–0.50 all confirmed): a spotlight could show its outline like a point light does, also when only its target is selected. Volumetrics on a spotlight: Light Color #000000 made the air vanish (clearing the field brought it back), and Color Intensity changed the air's look a lot.

- **Spotlight outlines** (soft-shadows.js `spotOutlines`, drawn with the bulb rings on the interface layer): while a spotlight's lamp or its target is selected, or either is being dragged, the spotlight's shape is drawn as core draws a selected light's outline: the pool's oval with its walls' shadows cut in (the shape that counts as lit). Core's own outline on a spotlight stays hidden (it's the carrier's placeholder circle).
- **The air's colour, as Foundry treats a light's colour** (volumes.js `airColor`): no colour or black is untinted (white air), as the light itself is. Color Intensity now sets how strongly the colour tints (full colour at 0.5 and above, mixed towards white below), not how bright the air is. It used to scale brightness from 0.35 to 1.5×.
- **Look change:** the air no longer goes black with a black light colour. Lights at Color Intensity 0.5 (the default) look as before; at other values their air is now as bright as at 0.5, and paler below 0.5.
- **Tests:** soft-pixi (outline only while lamp or target is selected or the target dragged); volume-pixi (`airColor`).

## 0.50.11 (Bounce follows Brightness at 0.5)

From the user's look at the Murals test scene: a directional light's stained glass mural on the floor vanished with that light's Bounce on (Strength above about 0.25), and the floor got brighter. Their checks: Bounce off brings it back; Lights add up and Soft Shadows make no difference; **Brightness at 0.5 at 1 brings it back** (it was 0.3).

- Cause: Bounce scaled a light's bounce by its Brightness in a straight line (`brightnessGain`: Brightness ÷ 0.5) but not by Brightness at 0.5's curve (0.50). With that setting at 0.3, the light showed at 0.3 while its fill and the overlay's lift were worked out as if full, so the fill (brightest wins) outshone the light it came from, and everything the glass let through sat under it.
- Now `brightnessGain` × `brightnessScale(Brightness)`: at Brightness at 0.5 = 1 nothing changes; at 0.3 a Brightness-0.5 light bounces 0.3 as much. Bounce is fed again when the setting changes (saved, client or previewed).
- Test: bounce-mock, Brightness at 0.5 = 0.3 → 0.3 of every lift.
- Not Penumbra's: the mural's stair-stepped edges (Quality is already 5 – Highest). Sent to the Murals chat.

## 0.50.10 (Bounce: a spotlight's bounce follows its beam; no dark ring round its pool)

From the user's look at the light mix scene (directional lights off): a dark ring just outside the lime spotlight's pool, between it and its bounce; gone with that spotlight's Bounce off. Lights add up checked from the console: working (its extra pass is there at 1, gone at 0), only subtle in that scene. The dark line along the shadow edge (0.50.8–0.50.9) was checked against brute-force rays: real light would show it too (three wall ends on one 45° line); the user stopped chasing it.

- **A spotlight lands as its beam** (bounce.js `fieldLights`; bounce-field.js `emitFrag`, `setEmission`): its emission is drawn with Soft Shadows' potential for it (the beam: penumbra angle, dropoff, distance falloff), over its bounding square. It was its pool flat at 0.8 out to the pool's edge, so the bounce counted full light where the beam had already faded: lit walls eased off across the whole soft edge and glowed just past it (the ring), and the fill was fed from the pool's edge. A light without a potential lands as before.
- **Look change:** a spotlight's bounce is brighter in its centre (its beam there is 1, was 0.8) and fades with its soft edge and its distance falloff instead of stopping at the pool's edge; no dark ring round the pool.
- **Tests:** bounce-field 6i (a beam lit on one half of its square lands only there).

## 0.50.9 (Soft Shadows: no dark line where one light's soft edge meets another's)

From the user's look at 0.50.8: a bit better; with one light at angular size 1 and the other at 0.1, a dark line along a shadow edge, softer but wider as the size grows. Measured from the screenshot: both sides equally bright (~101), the line ~93 (at 1.6°: ~86, climbing back over the penumbra). It's where light 1's shadow begins and light 2's ends on the same line (two lights exactly opposite, a wall corner both edges start from): across it one light fades in as the other fades out, and brightest-wins counts two half-lights as one.

- **The overlay eases softened lights together** (soft-shadows.js `maxBlendMode`, `composeFrag`, `OVERLAY_FRAG`): its alpha channel screens each softened light's light (1 − Π(1 − lit), the blend Lights add up uses); R stays the brightest (MAX), as before for everything else (unsoftened lights, Bounce's lifts leave alpha alone). The overlay counts a point's light as R + Lights add up × (A − R): two half-lights count as three quarters. Lights add up 0: as before. The overlay texture is a plain data texture now (never unpremultiplied).
- **Look change:** where two softened lights both partly reach a point (overlapping soft edges, dim outer parts), their shadows are a little lighter; the dark line where opposite lights' soft edges meet is mostly gone. The light layer itself still dips a little there (Lights add up is eased, not a straight add).
- **Tests:** soft-pixi (two softened lights on one point: R the brightest, alpha 1 − (1 − lit)², nothing in their shadow; the overlay reads Lights add up).

## 0.50.8 (Soft Shadows: a directional light's soft shadows line up with its hard ones; kit 1.6.3)

From the user's test on the light mix scene: the thin lines go with Soft Shadows off; with it on at angular size 0 (which should look like Off) a light already showed dark edges and a light line along its shadows' sides; a bigger size spreads the dark line.

- **Parallel rays for directional lights in the mask** (soft-geometry.js `segmentOcclusion`, `wallHull`, `WEDGE_FRAG` `uFar`; soft-shadows.js `farDir`; directional.js `_penumbraSoftSpec`): the mask took the light as a bulb 100 scene diagonals away, so each point's ray pointed at that one spot: away from the scene's centre the rays fanned out a few px per 1000 px (and a shadow's length drifted by a similar share), while the light's hard shape (`parallelLitPolygon`, which Bounce and other lights' hard shapes line up with) runs truly parallel. Where the two met: a thin dark sliver on one side of a shadow edge, a light one on the other. Now every point sees the bulb in the same direction at the same distance: the soft edge is the hard edge, softened.
- **Kit 1.6.3** installed (from the UI chat's artifact, sha256 checked); the settings window's feature headings are indented like the kit's sub-group titles (`.pn-settings-head`).
- **Look change:** directional shadows' edges sit exactly where Off puts them; no dark / light hairline beside them (to be confirmed on a real GPU).
- **Tests:** soft-geometry: a directional light at a tiny angular size matches the hard shape away from its edges (at 225°, 45° and 200°; failed on the old code at 200°, up to 1.9 px). soft-scenes' directional lights carry `dir`; soft-shader passes it as `uFar`.

## 0.50.7 (Bounce: the pillar black at Quality 5 too; the overlay's lean-lit at sharp edges taken back)

From the user's look at 0.50.6: Quality 1–4 and Auto now clean; at 5 the pillar's core still grey (`closedPlaces` showed it lit by a directional light at a point on the pillar's wall). The dark line along shadow edges no better, with a light line beside it now; seen at every wall's shadow side edges when zoomed in.

- **A sample point on a wall counts for neither side** (bounce-field.js `darkPlaces`, `nearLine`): at 3 cells a square the pillar's walls fall exactly 0.85 of a cell into its edge cells, where a sample point sits; a lit area's edge runs along the wall a hair inside it (Clipper rounds to 0.01 px), so the point counted as lit, on the core's own side.
- **Taken back: 0.50.6's lean-lit overlay** (soft-shadows.js `composeFrag`): it didn't help, and drew a light line beside the dark one. The dark line's cause is still open (see HANDOFF).
- **Look change:** the pillar black at Quality 5; the faint light line beside shadow edges gone.
- **Tests:** bounce-field 6h (the pillar at 3 cells a square, lit right up to each wall in turn: dark inside).

## 0.50.6 (Bounce: the pillar right at every Quality; a light's holes aren't lit; Soft Shadows: no dark line along sharp shadow edges)

From the user's look at 0.50.5 at each Quality: 1–3 fine; at 4 (and Auto) dark squares outside the pillar's corner and a grey square in its core; at 5 the pillar lost its black core. The dark line along a wall's shadow edges (two directional lights) barely changes with Quality; the user chose the cheaper fix.

- **The fine dark mask drawn from the walls' own shapes** (bounce-field.js `closedPlaces`, `darkPlaces`): the closed shapes the fully blocking walls make (Soft Shadows' `buildWallGraph` faces) are worked out when walls change; a dark place is drawn as the smallest shape round one of its cells (if it's about the place's size) straight into the fine mask. The mask grown on the GPU from the cells stepped round corners on some GPUs (fine cells on a wall line, read a hair off on a real GPU's interpolation): the dark squares and the grey one. It's still grown for a dark place whose walls cross without meeting (no shape of their own).
- **A light's lit area is even-odd** (`outlinesWithHoles`): Clipper gives a finite wall's shadow out in the open (from a directional light's lit area) as a hole path of its own. The emission drew each path on its own, so a hole was lit a second time (light landing in finite walls' shadows), and the dark-places test took a point in a hole as lit: a pillar in such a shadow lost its black core. Now each outline is drawn with its holes (earcut), and a point counts as lit by a light by the parity over all its paths.
- **No dark line along a sharp shadow edge** (soft-shadows.js `composeFrag`): the overlay (missing light) is coarser than a light's own mask, so across a sharp edge it counted the light as missing a texel early on the lit side; where another, brighter light was shadowed too, nothing clamped it away: a thin dark line. The overlay now takes the most light within about half an overlay texel (5 mask reads). The cheap fix the user chose; a faint bright line on the shadow side is possible instead.
- **Diagnose:** `api.bounce.diagnose().field.closedPlaces`: each closed place up to 64 cells (its cells, dark or not, its shape's area in squares, and which light lit it and where).
- **Look change:** finite walls' shadows out in the open get a little less bounce (they were lit twice in the emission); the pillar is black at every Quality; no dark hairline along shadow edges where two lights meet.
- **Tests:** bounce-field 6g (a light's hole gets no light; a pillar in it stays dark).

## 0.50.5 (Bounce: a pillar's core pure black again)

From the user's look at 0.50.4: blobs and the border fixed; the pillar's black core less pure and clean than before. Asked whether the faint dark lines along a wall's shadow edges, with two directional lights, can be improved (not changed yet: see HANDOFF).

- **Nothing shown in a closed-off dark place** (bounce-field.js):
  - The fill's softening blur (`BLUR_FRAG`) ends × (1 − the fine dark mask). Its taps could bring the light round a pillar into its core across a wall (0.50.4 made it worse: a fine cell centred on a wall line, no longer counted dark, carried the outside light in). Taps centred on a wall line are left out too.
  - Lit walls (`litWalls` in `WALLS_GLSL`) × (1 − the fine dark mask): they glowed faintly inside a pillar. The mask goes to the drawing shaders with `wallReading` (`uDarkFine`).
- **Look change:** a pillar's (or any closed, unlit place's) inside is pure black at every Quality; it wasn't quite at 2.5 cells a square (Quality 4) before 0.50.4 either.
- **Tests:** bounce-field (the light mix pillar at 2.5 cells a square: nothing inside, fill or lit walls).

## 0.50.4 (Bounce: light right up to the scene's edge; no dark blobs by a pillar or by slanted walls)

From the user's look at the light mix scene (fresh build): blending, bounce and speed look good. A soft dark border round the whole scene; dark, blobby smudges beside the pillar and by the long slanted wall, which move round the wall as a directional light turns and went away when a wall's end was moved a little; faint dark lines from a wall lit from both sides (lesser, not changed).

- **No dark border** (bounce-field.js `STEP_FRAG`, and the room layer's spread built from it): a cell's neighbour past the scene's edge is left out, as a wall is. It counted as dark, so light drained out of the scene at its edges: a dark band a few squares wide, which on a small scene reached well in.
- **No blobs from closed places:**
  - **Fine dark mask kept inside its place** (`DARK_SEED_FRAG`, `DARK_GROW_FRAG`, `crosses`). A pillar's dark core leaked out round its corners: a fine cell centred on a wall line belonged to both sides, a step through a wall's very end crossed nothing, and by a corner the nearest wall a step was tested against could be the other one. Now a point on a wall's line counts as its + side, a way through a wall's end crosses it, the seed tests the way's middle too, and growth skips fine cells centred on a wall line. Growth also stays within a field cell of the dark place, so a leak could never grow into a blob again.
  - **No one-cell closed places** (`closedPlaces`): a wall through a cell's centre (a 45° wall at 2 cells a square, others at 2.5 or 3) blocked every way out of that cell, making it a place of its own; with no light found in it, it showed as a dark blob. A centre on a wall's line now counts as on one side.
- **Look change:** bounce reaches the scene's edges, so scenes are brighter near their edges and a little brighter overall (more so on small scenes); no dark smudges round the pillar.
- **Tests:** bounce-field 6c'' (the pillar's fine dark mask stays inside its walls), 6e (light fills right up to the scene's edge), 6f (a wall through a cell's centre closes off nothing).

## 0.50.3 (Bounce keeps a closed pillar black; the sheet's Dim / Bright no longer flash during a radius drag; panel kit 1.6.2)

From the user's look at 0.50.2: the 1-square pillar in the light mix scene (full-height walls, Default Wall Height inf) was lifted inside, by Bounce; while dragging a light's radius the sheet's Dim / Bright flashed between two values. Wall Murals' shadows in the overlay (0.37.0) confirmed in Foundry ("working perfectly").

- **Closed places kept dark when walls change after the lights** (bounce-field.js `setWalls`, `lastLights`): each update feeds the lights first and the walls second (`fieldTick`), but which closed places light reaches (`darkPlaces`) was only worked out when lights were fed. So on load, and after any wall change, the new places got no dark mask until some light changed: a still scene's pillar was never kept black. `setWalls` now works it out again with the last lights fed.
- **A point near a cell's corner counts only from the cell's side of a wall** (`darkPlaces` `ownSide`, `closedPlaces` keeps its walls): a cell a wall cuts through could take light from just past the wall as its own. A safeguard; not what lit the user's pillar.
- **The sheet follows a radius drag without flashing** (light-config.js `followRadius`): while a light has a drag copy, only the copy's radii are shown. The original light refreshes too, with its old radii, and following both flipped the boxes on every mouse move.
- **Panel kit 1.6.2** (from its home, the Panel kit artifact; sha256 checked: kit.js e6ed403e…, README.md 84717c62…, INSTALL.md 5d260035…). Checklist: Default Wall Height's weighted slider has no `units` option (1.6.1); every shown setting has a one-line description (1.6.2): `.Short` keys added for Bounce's Fill, Rooms, Lit Walls, Lit Walls Height, and the default Strength, Lift, Colour and Spread. Penumbra added after "seen:" on both kit lines of the master checklist's Changes.
- **Look change:** a closed loop of walls that no light reaches stays black inside in Bounce; Game Settings rows as kit 1.6.2 draws them (a title line, one line of description under it).
- **Tests:** bounce-field 6c' (the light mix scene's pillar, walls drawn after the lights were fed, as Foundry does: nothing inside, the light round it kept; fails on 0.50.2); light-config (a radius drag: Dim follows the drag copy, never flips back; kit revision 1.6.2); volume-pixi: its `tick()` now moves one frame on from the ticker's latest time (`performance.now() + 16` could land behind an earlier tick's time and run as no frame: three checks failed depending on machine speed), and the daylight check renders after two frames (the soft part is redrawn every other frame).

## 0.50.2 (A light at Brightness 0 casts no shadow; Lights add up 1 and Brightness at 0.5 = 0.3 by default)

From the user's look at 0.50 in the light mix scene: a lamp at Brightness 0 still cast shadows and brightened other lights' shadows. Lights add up looks good ("I really like the way the lights are adding"), could just be 1; Brightness at 0.5 should default to 0.3. Also: the 1-square pillar (full-height walls) should be fully black inside (not changed here: see HANDOFF, waiting on the user).

- **Brightness scales a light's part in Soft Shadows' overlay** (soft-shadows.js `appearsOf`, shared.js `lightAppears`): how bright a light shows, core's min(1, 2v) on Penumbra's curve. What it takes away in its shadows (G: shadow darkness × potential) and the light it counts as giving (R, new compose uniform `uLit`; an unsoftened light's fill) are × that. A light at Brightness 0 is skipped (no shadow, lifts nothing; no overlay at all if it's the only one). Bounce lights already scale their own lift; the global light counts in full.
- **Defaults:** `general.lightBlend` 0 → 1, `general.brightnessAt` 1 → 0.3. Worlds that saved their own values keep them.
- **Look change:** with the new defaults, lights at Brightness 0.5 show at 0.3 and overlapping lights add up. Their shadows in the overlay are in proportion: a light showing at 0.3 darkens its shadows (beyond the light's own unlit floor) 0.3 as much, so other lights and the scene's ambient light show through them more. A light at Brightness 0 no longer leaves shadows or lifts other lights' shadows.
- **Tests:** soft-pixi (Brightness 0: no shadow, no lift, no overlay; Brightness at 0.5 = 0.25: a quarter of the shadow and of the light).

## 0.50.1 (Heights read as Enhanced Wall Height reads them: the token's eye, the level's floor, Wall Height's bounds)

From reading Enhanced Wall Height 0.5.2 (the user: use what EWH does where it helps). Wall Height's source was checked too (2025-11). A token's own light now sits where its sight is, so a carried light's shadow behind a low wall ends where EWH's sight strip does.

- **Token height** (follow.js `tokenHeight`, now shared by Soft Shadows' `lightHeights`): Wall Height's eye (`Token#losHeight` − elevation) while Wall Height runs. That's where Wall Height already puts a token's light for its walls test (`light.shape.origin.b / t`), and EWH's eye. Without Wall Height (or a placeable): its token-height flag, else size × grid, as before. Wall Height's default eye is 0.89 × size × grid × scale (auto) or its fixed default, so a token with no flag gets about 4.45 ft instead of 5 on a 5 ft grid. New Follow links use it (⅔ of it); existing links keep their offsets.
- **Floor** (compat/enhanced-wall-height.js `floorOf(level)`): EWH's `api.floorAt({ level })` while EWH runs (Heightmaps' terrain will answer through it later), else EWH's rule copied: the level's `elevation.base`, else `elevation.bottom`; 0 without a level. Used by Soft Shadows (a light's floor), Directional (its level's floor), elevated point lights (the lowest of a light's levels) and Bounce (the viewed level). It always passes the light's own level (`floorAt({ source })` is for vision sources).
- **Wall bounds** (compat/wall-bounds.js, compat/wall-height.js): EWH's shared adapter, with own flag scope `penumbra`. While Wall Height is active: its `getWallBounds` (its `flags["wall-height"].top / bottom`). Without Wall Height: walls are full height, as Foundry's own sweep has them. No longer read: Levels' `rangeTop / rangeBottom`, Wall Height's old `flags.wallHeight`, and `WallHeight.getSourceElevationBounds`, which is meant for tokens and Levels ranges and returned nulls for walls (that was the "API returns nulls" seen on v14). Default Wall Height still applies on top.
- **Look change:** token lights with Wall Height active and no token-height flag sit at Wall Height's eye (a little lower: shadows of low walls a little longer). Levels whose `base` differs from `bottom` shade from `base`. Wall heights on a world without Wall Height active are no longer used for shadows (Foundry treats those walls as full height anyway).
- **Glass light filters dropped from the plan:** Slow Doors 1.47.29 writes no `edge.lightFilter`; coloured light through glass is Wall Murals' (its `shadowMaskFor`, which Soft Shadows' overlay already reads, 0.37.0). The small `passesLight` check stays (harmless). Shared conventions: revision 4.
- **Tests:** soft-pixi and soft-heights (Wall Height active, its `getWallBounds`; a hanging wall through it); follow (the eye while Wall Height runs, the flag / size without); elevated (a level's `base` before `bottom`, EWH's `floorAt({ level })` when it runs).

## 0.50.0 (Brightness on a curve: lights start dimmer, 1 is still full)

From the user, after seeing that overlaps can't get brighter than a light's bright zone (already full in Foundry): make Brightness 0.5 (the default) about a quarter as bright, with 1 still full, so lights start dimmer and have room to add up. Bounce stays as it is (keyed to the Brightness value, as before): raise the bounce default if needed.

- **Brightness at 0.5** (world setting `general.brightnessAt`, 0.1–1, default 1 = core; previews live; shared.js `brightnessScale`): a light's Brightness v shows the map at v^p, p chosen so that 0.5 gives the setting (0.25: v², so 0.25 → 0.06, 0.5 → 0.25, 0.75 → 0.56, 1 → full). Core already gives 2v up to 0.5 and full above (overexposing the map past that): the factor applied is v^p ÷ min(1, 2v), never past 1.
- **Where it applies** (soft-geometry.js `penumbraMix`, `penumbraTintCut`; soft-shadows.js `applyBrightness`):
  - Illumination: the light's own part above the darkness × the factor (in the 0.49 hook), so the darkness stays and Lights add up adds from the dimmer level.
  - Coloration: the tint × the factor.
  - Background layer (the map brightened past 0.5) and the global light: as core. An illumination shader without the hook gets the plain multiply (brightest-wins keeps the darkness under it).
  - Uniforms are cuts (0 = core), so a shader built without them is left as it was.
- **Bounce:** unchanged (its brightness gain still reads the Brightness value).
- **Look change:** none at the default (1). At 0.25, lights at their default Brightness are a quarter as bright, directional lights included; Brightness 1 is full.
- **Tests:** light-blend (a light at level 0.25 shows a quarter; with Lights add up two give 0.44, two at half three quarters); soft-pixi (per-layer uniforms from the setting, background as core, back to core at 1); entry (the setting).

## 0.49.2 (Lights add up previews live; light outlines only on selected lights)

From the user's look at 0.49.0 in the big test scene: the slider didn't apply live; the lights don't get brighter where they overlap, the light just spreads further as the value nears 1; the grey outlines on the Lighting layer shouldn't always show.

- **Lights add up previews live** (shared.js `PREVIEW_PREFIXES`): the settings window previewed only `volumes.` and `bounce.` keys, and this is `general.lightBlend`.
- **Light outlines only on selected lights** (soft-shadows.js `patchFieldOutline`): core draws every light's outline on the Lighting layer; now only a selected light's (and a drag copy's). Selecting or releasing a light redraws it (`controlAmbientLight`).
- **Why overlaps don't get brighter (found, not changed):** in Foundry a light's bright zone is already full in the illumination layer (the map as it is), so adding up can only lift what's below full: dim rings, falloff tails, shadows. That is the "spread" seen. Brighter than full needs the map itself brightened (overexposure); proposed to the user as a next step.
- **Tests:** bounce-mock (the slider previews live); soft-pixi (an unselected light's outline is cleared, a selected one's kept).

## 0.49.1 (A light mix test scene)

From the user: a test scene to see how lights add up.

- **test/scenes/light-mix-macro.js** (paste into a Script macro, run as GM; self-contained, no files): 24 × 18 squares, darkness 0.85. Six lights, two of each kind, in different colours and brightnesses, overlapping: a warm directional light high from the north-west and a cool one low from the south-east; a bright magenta and a dimmer lime spotlight whose pools overlap; a bright orange lamp on the floor and a dimmer teal one 10 ft up. Fifteen walls of all sorts plus a 1-square pillar: full height, 3 / 5 / 10 / 15 / 20 ft, slanted, a stub, an L, and two hanging off the ground (6–15 ft, 8–25 ft). Every light bounces.
- No code changes; no look change.

## 0.49.0 (Lights add up: one slider; light snapping fixed; the sheet's Dim / Bright follow a radius drag)

From the user's look at 0.48.0: wall edges, the scene and light outlines all good. Snapping still half squares (fixed in this version and confirmed by the user before release). The sheet's Dim / Bright didn't follow a radius drag. And: lights never influence each other in core (only the brightest counts at each point). They wanted to try lights adding up, with realistic blending, not a straight add; agreed on an eased blend with a slider, not an energy-correct pass (it would mean drawing inside Foundry's own render pass).

- **Lights add up** (world setting `general.lightBlend`, 0–1, default 0 = core; shared.js `makeCompanion`, `placeCompanion`, `companionBlendMode`; soft-geometry.js `penumbraMix`; soft-shadows.js `syncCompanions`):
  - Foundry's illumination shader ends with `mix(computedBackgroundColor, finalColor, depth)` and every light is drawn brightest-wins (MAX) into one container (`canvas.effects.illumination.lights`, 8-bit, through a filter). The hook replaces that mix with `penumbraMix`, which gives the same unless `penumbraAdd` > 0.
  - Each hooked light gets a **companion** drawn just before it in that container: the light's own mesh drawn again through its own draw (`_render`), with `penumbraAdd` = the slider and a blend of dst + src × (1 − dst), so it adds its share above the darkness (as a share of the room left above it) × the slider. The light itself then draws as in core (MAX), untouched.
  - In shares of the room above the darkness: out = max(s, t + k·s·(1 − t)). A light on its own looks as in core at any value; 0 is core exactly; 1 is eased (two half-bright lights give three quarters); never darker than core; colours add per channel.
  - Lights the hook didn't go into, the global light, vision and darkness sources are left as core. Companions are placed again on every lighting refresh (Foundry empties and refills the container).
  - Bounce's fill gets a companion too (LIGHT_FRAG `uAdd`).
  - Cost: hooked lights' illumination drawn twice while the slider is above 0; nothing at 0.
  - Known: inside Wall Murals' shadows its floor mix adds a little of the darkness colour in a companion (a slight lift there).
- **Light snapping while dragging:** v14's resolution 2 is half squares (0.48's "fine" was the same as core). Fine is now the vertices of a grid 4 times as fine (a quarter square), finer 8 times (an eighth) (light-config.js `fineSnap`).
- **The sheet's Dim and Bright follow a radius drag** (light-config.js `followRadius`, on `refreshAmbientLight`): the open sheet's boxes show the light's radii as it's dragged, as values only (the drop saves, as core does). Not yet seen in Foundry.
- **Look change:** none at the default (0). Above 0, overlapping lights and Bounce's fill brighten each other.
- **Tests:** light-blend.test.mjs (new, WebGL: the hook; 0 as core; a lone light as core at any value; 1 three quarters; 0.5 half way; a dim light never darkens a bright one, either order; colours per channel; companions placed before their lights, the lights left as core); entry (the setting; snapping a quarter / an eighth square).

## 0.48.0 (Bounce: no teeth in the shadow overlay or along shadow edges; light outlines show the shadows; light snapping while dragging works)

From the user's look at 0.47.0 in Foundry: the jagged edge along the turned room's slanted wall was still there; a jagged, slightly dark border where a directional light's shadow edge crosses a lamp-lit room; faint jagged lines elsewhere along shadow edges. The grey light outline on the Lighting layer shows the shadow shape with Soft Shadows off but a plain circle with it on. Floating walls' shadows look much better; the smaller bounce items are fine. Light snapping while dragging: every option still snapped like core.

- **The slanted wall's teeth were in Soft Shadows' overlay, not the bounce's own drawing** (the look harness doesn't draw the overlay, so 0.47's check missed it). The overlay was lifted by the `lum` texture, read plainly: its texels straddling a wall line showed as a staircase (an eighth of a square, the fine texture's size). Now the lift is drawn into the overlay as a mesh in world coordinates (bounce-field.js `liftDisplay`; soft-shadows.js: an extra lift may give a `display`), so it's worked out per overlay pixel and reads stay off the wall line (`ownSide`), as in the bounce's own drawing. `lum` is still made (fallback, tests).
- **Lit walls ease off by how much of a light lands, softened** (EMIT_FRAG alpha = each light's share landing, added up; `softEmission`: a 7-tap blur that never crosses a wall, across then down, taps 1.5 fine cells apart, into `ES`; LIGHT_FRAG: × (1 − 0.7 × smoothstep(0.25, 0.75, share))). 0.43–0.47 eased them off by the light's brightness from the fine emission, drawn without antialiasing (a staircase along every shadow edge) and saturated half-way into the penumbra: teeth along shadow edges, and a dark line just inside the light where the glow dropped before the light came in. The lit walls' foot light stays the unsoftened copy (the blur's taps could reach into a pillar's core).
- **The light's outline on the Lighting layer** (soft-shadows.js `patchFieldOutline`, wrapping `AmbientLight#_refreshField`): drawn from the shape that counts as lit (its detection shape) instead of the wide circle soft shadows are drawn into, so it shows the shadows as with Soft Shadows off.
- **Light snapping while dragging** (light-config.js `withLightSnap`): core's drag (`AmbientLight#_onDragLeftMove`, `_onDragLeftDrop`) snaps on the grid itself and never asks the layer, so 0.3.2's `LightingLayer#getSnappedPoint` wrapper never ran while dragging. While a light is dragged or dropped, the grid's `getSnappedPoint` is the setting's (fine: a quarter square, finer: an eighth, free: whole pixels), put back right after. Shift still drags freely.
- **Look change:** smoother shadow edges and slanted walls in the overlay; lit walls fade gently across a shadow's edge (no dark line); a lamp's dim ring keeps a little more of its walls' glow; light outlines follow the shadows.
- **Tests:** bounce-field 6d (the overlay's lift per pixel matches its texture); entry (a dragged light snaps by the setting through the grid, put back after); soft-pixi (the outline is the shape that counts as lit); bounce-look draws lit walls' easing (`uEmit`).

## 0.47.0 (Bounce: no sawtooth along a slanted wall's line)

From the user's look at 0.46.0: the room corner and the pillar look great; a little jagged edge left right on the diagonal wall's line.

- **Reads kept off the wall line** (bounce-field.js `ownSide`): a point within a fine cell and a half of a wall is read from that distance out on its own side (0.45–0.46: one fine cell, which still let the smooth read take some of the texel straddling the wall: a fine sawtooth of light along a slanted wall). The fill as shown, lit walls and Soft Shadows' overlay lift all read this way.
- **Lit walls kept mostly on the shade by the fine copy of where light lands** (`emissionFine`; 0.43–0.46 used the field's coarse one, which stepped along a wall the light grazes).
- **Tests:** bounce-look `SCALE=…` renders closer (e.g. 0.8).

## 0.46.0 (Bounce: closed-off places no light reaches stay black (a pillar's core); the fill shown finely and softened without crossing walls)

From the user's look at 0.45.0: looking good; a little gunk in a room corner, the teensiest ropiness along a slanted wall. Asked whether a small blur before masking by the wall would help, and to go ahead with keeping a fully enclosed pillar black.

- **Closed-off dark places** (bounce-field.js `closedPlaces`, `darkPlaces`, `DARK_SEED_FRAG`, `DARK_GROW_FRAG`):
  - When walls change, the field's cells are joined (union-find) wherever the way between neighbours crosses no fully blocking wall: the places walls close off (on the CPU; walls bucketed by the cells they cover).
  - When light changes, a place is dark unless some light's lit shape covers one of its cells (centre or near a corner; cells tried spread out over the place, so a big lit place is found after a few tests).
  - Dark places show no bounce: the fill and the room layer × (1 − dark) (DISP_FRAG, UPS_FRAG), and as fine as the wall lines (seeded from the cells where the way to the cell's centre crosses no wall, grown a fine cell at a time where none is crossed) for the fill as shown. Before, the spread (a cell or two wide at walls) leaked light into a pillar's core, and wall-aware reading could reach past a tiny place's walls.
  - A sealed room with no light in it is dark too (it was, near enough). A room with a lamp in it isn't.
- **The fill shown finely, softened** (`SHOW_FRAG`, `BLUR_FRAG`, `shown`): near + room × far, read wall-aware once per update into a texture as fine as the wall lines (was: per screen pixel, every frame), then a 7-tap blur across and down that never crosses a wall (a tap is left out if this point's nearest wall or the tap's own stands between them). Smooths what wall-aware reading leaves (ropes along a grazed wall, specks in corners) with wall edges kept sharp; the drawing reads it in one look (cheaper per frame). Soft Shadows' overlay lift reads it too.
- **Look change:** a pillar's core and other closed-off unlit places are black; bounce a touch smoother along walls and in corners.
- **Tests:** bounce-field 6c (a closed-off pillar: nothing inside, the light round it kept); 6b's far corner moved (the sealed room's north-west corner is cut off by a slanted wall outside, a closed place of its own, now correctly dark).

## 0.45.0 (Bounce: lit walls drawn out from each wall; light at a wall's foot read 4× as fine; clean corners)

From the user's look at 0.44.0: garbage in room corners; still some jagged edge where light grazes a slanted wall. Their idea: instead of sampling from the floor, draw out from each wall's lit edge and blur. Agreed, with a finer copy of where light lands and a corner fallback.

- **Lit walls drawn out from each wall** (bounce-field.js `SPLAT_VERT`, `SPLAT_FRAG`, `buildSplat`, `litWalls()`): each fully blocking wall draws a strip on each side (its reach out, past its ends) into a fine texture (as fine as the wall lines), added up. Each point in a strip looks back at that face over exactly the span it covers (as angles off its normal, evenly spread: Quality's directions × 2, 16–32), each sample counting the light landing at the foot there × h² ÷ (h² + r²), weighed as if seen from half a wall-height further (a soft plateau at the foot, as 0.35–0.44's blurred glow was; walls count 1.35× as tall, its look). Past a wall's end, seen end-on, the span closes to nothing (no seam along its line). Nothing through the point's nearest other wall (the distance map). Replaces 0.35–0.44's every-cell ring of 8–16 directions and its blur (blobs from the few directions; teeth where light landed on the coarse grid). `WALLS_FRAG` and `SOFT_FRAG` are no longer run.
- **Where light lands, 4× as fine** (`EF`, drawn with the emission): the lit walls read the light at a wall's foot from it, so a sliver of light along a wall the light grazes stays a sliver (the sawtooth along the turned room in Foundry).
- **Drawn without bleeding across a wall** (WALLS_GLSL `litWalls`): within a fine cell of a wall, read a fine cell out on this side.
- **Corners** (`seenCells(…, strict)`): in an inside corner every cell near enough lies by one wall or the other; 0.44 then fell back to the old stepping read (garbage). Now it takes the cells it can see anyway.
- **No seam where wall reading stops** (2.6 cells out): eased into the plain read from 2 cells.
- **Look change:** lit-wall glow smooth along walls (no blobs, no teeth), soft at the foot, about as strong and far-reaching as before (profile out from a lit wall at 0.15 / 0.5 / 1 / 2 squares: 0.45 / 0.35 / 0.22 / 0.09; 0.44: 0.32 / 0.31 / 0.22 / 0.07); clean room corners; corners where two lit faces meet are a little brighter (both faces glow).
- **Tests:** bounce-field lit walls (even along a slanted wall ± 1.3%, was ± 2.7%; nothing on the dark side).

## 0.44.0 (Bounce: a wall distance map for exact edges; lamps' bounce follows Attenuation; smoother room layer)

From the user's look at 0.43.0: much better. A point light's bounce showed faint blobs, a reddish ring round its Bright zone and a hard line where it met the Dim edge; Attenuation 0 and 1 showed the bounce ignoring it. Edges along slanted walls still a little jagged. Asked whether there was a more accurate or efficient way; agreed: a wall distance map, with the falloff fix.

- **The wall distance map** (bounce-field.js `nearestWalls`, `SEED_*`, `JUMP_FRAG`, `wallReading`): when walls change, every wall's ends go into a float texture (field cells), each wall is seeded as a thin strip of its number, and a jump flood (steps 16, 8, 4, 2, 1, 1 fine cells) gives every fine cell within three field cells of a wall the nearest one. Drawing near a wall (`nearWall`, `seenCells`) reads it and tests the real walls: a nearby cell counts only if the way to it crosses neither this point's nearest wall, nor the cell's, nor the one nearest the way's middle (round a corner). Cells a wall runs within 0.55–0.95 cells of fade out (they hold some of the other side). Exact, straight edges along slanted walls at any zoom and sharp corners, for a handful of reads (0.42–0.43 sampled a picture of the walls up to 100 times a pixel). Soft Shadows' overlay lift uses it too. The fine wall lines stay for finding which way is away from a wall (fallbacks).
- **Lamps' bounce follows Attenuation** (EMIT_FRAG `uAtten`): Bright eases into Dim and Dim into nothing over a span set by Attenuation (0 hard, 1 the whole radius), as Foundry draws the light. Before: full to Bright, a flat half to Dim, a short fade, whatever the Attenuation: a ring just outside Bright (reddish, lamp-coloured) and a hard line at Dim. `LAMP_EMIT` 1.33 keeps the same amount of bounce at Attenuation 0.5.
- **Smoother room layer** (UPS_FRAG): a wider, cubic tent (2.4 cells; was 1.6, linear): its coarse cells showed as faint blobs.
- **Look change:** straight bounce edges and sharp corners along walls; a lamp's bounce starts where its light really fades (no ring, no hard Dim line), less of it at high Attenuation, more at 0; fewer blobs.
- **Not yet:** the sheet's Dim / Bright following a radius drag live; light snapping; Soft Shadows off; a floating wall's hard umbra edge; the pillar black inside. A tiny notch can remain at a sharp wall corner.

## 0.43.0 (Bounce: Rooms and Lit Walls on a 1 = default scale; lamps reach further in big rooms; lit walls mostly on the shade; clean edges along slanted walls, for real)

From the user's look at 0.42.0: the directional light's default bounce looks great; the room with the low wall fixed (corners too). Asked for Rooms 4 to read 1, and the same for Lit Walls. Point lights don't bounce far enough into a big room (even at Strength 2); with a broad falloff they fill well but brighten the ground near walls too much (it should lift the darker areas more). The jagged edge along the slanted wall was still there in Foundry.

- **Rooms and Lit Walls sliders: 1 = the tuned default** (bounce.js `SLIDER_SCALE`): Rooms 1 = 4 (0 to 3), Lit Walls 1 = 1.25 (0 to 5). New keys (`bounce.roomFill`, `bounce.litWalls`; were `fieldRoom`, `wallGlow`), so values saved on the old scale don't carry over.
- **Lamps reach further in big rooms** (bounce-field.js `encRadius` 14 → 30 squares): how enclosed a place is was judged from looks 14 squares long, so a big room counted as half open and the room layer let a lamp's light fade before its far end.
- **Lit walls mostly on the shade** (LIGHT_FRAG `uEmit`, `uLitShade` 0.7): the lit walls' glow × (1 − 0.7 × the light landing there), so a lamp's walls no longer brighten its own lit floor as much; the darker parts get it.
- **Clean edges along slanted walls** (0.42's wall-aware reading was right, but read sides off lines drawn plainly):
  - The fine wall lines are antialiased (`LINE_VERT`, `LINE_FRAG`: a quad per wall, coverage from the distance across it). Drawn plainly a slanted line was a staircase of fine cells, and the bounce's edge followed it (0.42's test render at 2 cells a square hid it; at 2.5, Quality 4, it showed).
  - Soft Shadows' overlay lift (`lum`) is worked out as finely as the lines (it was at the field's own grid: a staircase in the overlay, whatever the bounce's own drawing did).
- **Look change:** Rooms and Lit Walls read 1 at their defaults (no look change at the defaults); lamps' bounce reaches further in big rooms; lit walls lift the shade more than lit ground; straight bounce edges along slanted walls.
- **Tests:** bounce-mock (sliders on their scale, old keys gone), entry (new keys). bounce-look `CELLS=2.5` shows the edges.

## 0.42.0 (Bounce: stronger by default, Rooms 4; clean edges along slanted walls)

From the user's look at 0.41.0 in the big test scene: the bounce looked right with the directional light's Strength at 1.5 and Rooms at 4 (the pillar kept its shadow), and that should be the starting point. Turned up, jagged lines showed along the slanted wall. A point light in the L room hardly bounced, even at Strength 2. Dragging and the settings window confirmed working.

- **Stronger by default** (bounce.js `FIELD_EMIT` 2.5): the light field's emission × 2.5, so the world's default Strength (0.6) gives what Strength 1.5 gave. Every light kind, the point light in the L room too.
- **Rooms 4 by default** (`FIELD_LOOK.room`; the tuning slider now 0 to 12).
- **Clean edges along slanted walls** (bounce-field.js `WALLS_GLSL`: `nearWall`, `seenCells`): near a wall, the fill, the room layer and lit walls are read from the cells round each point that it can see (3 × 3, a tent 1.5 cells wide; 5 × 5 if none), the way to each clear of the fine wall lines, cells mostly under a wall line left out. Before, they were read plainly (bilinear) and stepped once away from the wall, which followed the wall's staircase of cells: teeth, specks and rounded corners. Away from walls nothing changes (one read).
- **Fine wall lines up to 4× as fine** (`lineScale`, was 2×, at most 2048 a side): a slanted line 2× as fine still showed its own staircase along the bounce's edge.
- **Look change:** more bounce everywhere (as the old Strength 1.5 and Rooms 4); straight, clean bounce edges along slanted walls.
- **Not yet:** light snapping while dragging (never worked in Foundry: a diagnostic asked for), Soft Shadows off (grey lines, missing finite-wall shadows), a floating wall's hard umbra edge, the pillar kept black inside.
- **Tests:** bounce-look panels at Strength 0.6 (default) and 1.5.

## 0.41.0 (Bounce: a room layer, rooms fill evenly; a softer cap; Game Settings tidied, reset by right-click; spot / directional icons back while dragged)

From the user's notes on 0.40.0 (Foundry screenshots of the directional test scene, light field vs Rooms (classic)).

- **Bounce, the room layer (bounce-field.js):** the light field faded a fixed share at every step it spread (`reach`, 3 squares), walls or not, so a closed room behaved like open ground: bright by the sun patch, dark at its far end (the "deeper room bounce" Rooms (classic) had). Turning Fill up only brightened that band. Now a second spread on a grid `farScale` (2) times coarser:
  - How enclosed each far cell is (`ENC_FRAG`: 16 looks up to `encRadius` 14 squares, the share that meet a wall, nearer walls a little more), worked out when walls change.
  - The spread's weight per cell by that (`FAR_STEP_FRAG`): enclosed cells pass light on almost without loss (`roomReach` 14 squares), open ones fade it fast (`openReach` 2.5). `farPasses` 4 passes per fill pass (a quarter as many cells: about as cheap as the fill again).
  - Drawn × how enclosed (`DISP_FRAG` with `uEnc`), then brought to the fill's grid wall-aware (`UPS_FRAG`): each near cell takes the far cells round it that it can see (the way clear of the near walls), so it never bleeds through a wall (no halo outside a lit room, no blocks inside a dark one).
  - Added to the fill × Room (`FIELD_LOOK.room` 1; tuning setting "Light Field: Rooms", shown; "Rooms Reach" hidden; Spread scales the reach). Soft Shadows' overlay lift gets it too.
  - Far walls are a far cell wide: a one-square doorway closes at that scale (only keeps a room's own fill in it).
- **A soft knee instead of the cap's hard stop** (LIGHT_FRAG, LUM_FRAG): `cap × knee(x ÷ cap)`, knee(x) = x ÷ (1 + x⁴)^¼. Turning the fill up eases toward the cap, so the shade keeps its shape (a pillar's shadow) instead of going flat.
- **Game Settings window:**
  - The Spotlights and Directional lights switches sit in General, just above Light snapping while dragging (their own headings gone).
  - Default wall height: no unit (the box lines up with the others); 0 reads "inf".
  - Directional / Spot / Point lights bounce: one row, "Bounce by default", three tick boxes (the real ones, moved: saved as before).
  - Right-click a Penumbra setting: "Reset to default (value)"; right-click a Penumbra heading: the whole section. Nothing kept until Save Changes (as Foundry's own Reset Defaults, which resets every option on the page).
- **Spot and directional icons vanished while dragged** (with their numbers and dots; the dotted lines fine): 0.39's `AmbientLight#clone` wrapper (the copy unrendered until tidied) is gone. peelLight now shows again any part of a light it kept but hid on an earlier pass (a drag copy's first frame, before its controls or tooltip could be told apart). Watch for the one-frame radius circle flash 0.39 closed coming back.
- **Look changes:** interiors with light coming in are lifted evenly to their far walls; shade near buildings outdoors lifted a little further out; strong Fill no longer flattens shade at the cap.
- **Still to do (agreed order):** wall-aware drawing of the fill (corners too dark or too lifted, the jaggy slanted wall), a closed loop of tall walls (a pillar) kept black inside, the blobby lift.
- **Tests:** bounce-field 6b (a closed room fills evenly, open ground hardly, nothing through the walls); bounce-look `OPEN=1` (roofs off, openings in two rooms; `ROOM=`, `ROOMREACH=`); entry (fieldRoom, fieldRoomReach registered); light-config (settings window: headings General / Soft Shadows / Bounce, the switches above Light snapping, the bounce row, right-click resets); directional-mock (a drag copy rendered from the start).

## 0.40.0 (Panel kit 1.6)

Panel kit 1.6 from the UI chat (1.4, 1.5 and 1.6 at once: Penumbra was on 1.3). `kit/` replaced unchanged. No fingerprints were given with it; as received: kit.js `a4c62076…`, README.md `4b4788cb…`, INSTALL.md `6af49d8d…` (sha256).

- **Panel kit 1.4:** a weighted slider (`ui.range` with a curve, `kit.weighted` on a Foundry row), `compact.pinTop`, `footerSwitch`; pinned parts over the scroller's padding in whole pixels.
- **Panel kit 1.5:** sub-groups, an on/off legend, handing over, typed field values, `keepScroll`.
- **Panel kit 1.6:** `settings.compact`: a module's Game Settings rows as compact lines, the description behind a (?), a short description after the title.
- **Checklist items added (kit/INSTALL.md, Penumbra):**
  - Elevation on `kit.weighted` (-10 to 100 squares, 5 at halfway, 0 at 15%, `snap: "near0"`): the same scale as before. Core's box stays as the field that saves, hidden; the kit's box beside the slider takes any value.
  - Default Wall Height on `kit.weighted` (0 to 200, 15 at halfway, "Infinite" at 0). A negative number typed in is now kept as typed (Penumbra treats ≤ 0 as infinite anyway).
  - Removed from light-config.js: `weightedScale`, `tidy`, `addElevationSlider`, `addWallHeightSlider`, `WALL_HEIGHT_SCALE`, `wallHeightText`, `parseWallHeight`.
  - The pinned head on `kit.compact.pinTop` (the Light type section and the tab bar, one block `.pn-pin-top`; a target's sheet unpins). Removed `pinHead`, and from penumbra.css the `.pn-sheet-head` rules, the sticky tab-bar rule and `scrollbar-gutter`.
  - Preview on `kit.footerSwitch` (what Preview does stays in Penumbra). Removed the `.pn-preview` and `.pn-footer-row` rules.
  - `kit.keepScroll(app, root)` at the end of the light sheet's layout: it keeps its scroll position when it re-renders (a type change, a preset).
  - Game Settings: `kit.settings.compact(root, { module })` in `groupSettings`, after the feature headings. Short descriptions (`.Short` beside `.Name` / `.Hint`) for 23 settings, e.g. Bounce light: "Light landing on the floor".
  - Already in place: `createKit`, `installStyles`, `pinFooter`, the light sheet's layout, the CSS rules for the top rows and the Macro row, kit 1.3's margins.
- **Look change:**
  - The Elevation and Default Wall Height sliders are the kit's: the same curves, a text box beside each.
  - Game Settings: Penumbra's rows are one line each, the description behind a (?), a short description after the title.
  - The light sheet keeps its scroll position across re-renders.
- **Tests:** light-config (kit 1.6 revision; the pinned block `.pn-pin-top`; the elevation and wall height sliders as `.pn-wslider` / `.pn-wbox`; the Preview switch as `.pn-footer-switch[data-pn-switch="preview"]`; a weighted field's row counts as shown; Game Settings rows compact).

## 0.39.0 (Icons tidied, no flash on drag; gobos sharper near the light, softer and dimmer away from it; Rotation greyed on point lights; Bulb Size 0 stays soft)

From the user's first look at 0.38.0: icons cool, rings right (the directional choice too), drag bug fixed. Then:

- **Point icon centred:** the picture's arrows met about 3 px up and left of its middle (of 256). `icons/light-point.webp` is the same picture moved by (2.5, 3) px, resampled in floating point (premultiplied, so no fringe at the glow's faint edge).
- **Spotlight icon twice the size:** 1.7 squares across (`ICON_SQUARES` is per type now: point 0.85, spot 1.7, directional 0.85). The cone grabs the light over its new length.
- **A one-frame flash as a spotlight or directional light started to move:** core's radius circle (10 ft, the carrier's placeholder radius) on the drag copy. Two likely causes, both closed:
  - peelLight hid the copy's own children (the radius circle, its label) only once it found the centre handle, and on the copy's first frame its controls may not be laid out yet. They're hidden whatever the handle.
  - The copy can be on the canvas while it's still drawing, before `drawAmbientLight`. A carrier light's drag copy is now made unrendered (`AmbientLight#clone` wrapper, carrier.js `isCarrierKind`) until peelLight has tidied it; a safety net shows it after 250 ms.
  - Not reproducible here (no Foundry): to confirm.
- **Gobos: sharper near the light, softer towards its edge** (gobo.js `nearFar`, `BULB_BLUR_NEAR` 0.2, `BULB_BLUR_FAR` 0.6; projection.js `pnGoboTap`, `pnGoboFar`, `pnGoboFarOn`):
  - Lamps and spotlights get two prepared images, the near one with 0.2 of the bulb's blur (the user's figure for the sharpest), the far one with 0.6, mixed by distance from the light (0 at the bulb, 1 at its edge), as a shadow's penumbra widens with distance. A spotlight's distance is from its lamp across its square, so the pool's far side is softer.
  - One more texture read per pixel, only when the far image differs (a light without soft shadows, or with a tiny bulb, reads one).
  - Directional lights are parallel: one image, at `BULB_BLUR` 0.35 as before.
  - Both images are kept while shown (`inUse` holds a list per light).
- **Gobos a little brighter near the light** (`GOBO_NEAR_GAIN` 0.4, `pnGoboNear`): the gobo's Brightness × 1.4 at the bulb, fading to × 1 by half the radius. Lamps and spotlights; not directional lights. (Read "near the surface" as near the light: to confirm.)
- **A point light's Rotation is greyed** while its Emission Angle is a full circle (it turns only the cone), with a note, following the Emission Angle as it changes (light-config.js `markIgnored`).
- **Bulb Size 0 stays soft** (soft-shadows.js `MIN_BULB` 0.01 grid radius, `MIN_BULB_DEG` 0.02°): 0 switched the light's soft shadows off, back to Foundry's hard shadows, which the overlay doesn't darken, so they seemed to vanish. Now 0 is the sharpest soft shadow, a touch sharper than 0.05.
- **Look change:** the point icon is centred; the spotlight icon is twice the size; gobos are sharper near lamps and spotlights and softer at their edges, and brighter right by the light; Bulb Size 0 casts sharp soft shadows.
- **Tests:**
  - directional-mock: a drag copy is unrendered until tidied, then shown with its radius circle hidden (no centre handle needed).
  - spot-mock: the spotlight icon 1.7 squares; the cone grabs over its new length.
  - gobo: the far image takes over towards the edge, half-mixed halfway, barely at the core; brighter near the light.
  - light-config: Rotation greyed at 360°, not at 90°, again at 360°; a light turned back into a point light has only that row greyed.
  - soft-heights: Bulb Size 0 and angular size 0 give the smallest bulb, still soft.

## 0.38.0 (New light icons on the canvas; bulb rings on every light type; gobos: no white core, blur follows the bulb)

From the user: three new pictures for the light types (point, spotlight, directional), set out as tiles over core's centre dot to show the placing; a list of small fixes.

- **Light icons** (carrier.js `placeIcon`, `installLightIcons`; `icons/light-point.webp`, `light-spot.webp`, `light-directional.webp`, from the user's 256 px PNGs, lossless):
  - Each picture is centred on the light's position (a spotlight's cone tip, the middle of a directional light's arrows), 0.85 of a grid square across.
  - **85% opacity** (`ICON_ALPHA`); a **drag copy at 30%** (`ICON_DRAG_ALPHA`).
  - **Spotlight:** the cone turns to point at its target (straight down when the target is right below). The whole cone grabs the light (was the drawn beam). A target keeps its crosshair and gets no icon.
  - **Directional light:** the arrows turn the way it travels; the altitude arc stays.
  - **Point lights** get theirs from Penumbra's hooks, as do spotlights and directional lights whose feature is off (Foundry draws them as point lights then). A light turned back into a point light gets the point icon.
  - **Core's centre dot stays on top:** the icon and the marker (arc, crosshair) now go just under the light's controls (`underControls`). Before, the marker was added after them and covered the dot.
  - The icons aren't tinted by the light's colour (the drawn arrow and beam were).
- **Bulb rings** (soft-shadows.js `drawBulbRings`, `bulbRadiusOf`, `ringLights`):
  - **30% unless the light is selected** (`RING_UNSELECTED`); redrawn on selection (`controlAmbientLight`).
  - **Spotlights** get a ring at the lamp, their bulb's size.
  - **Directional lights** get a ring showing their angular size: as wide as a shadow's soft edge 10 squares behind a wall (`DIRECTIONAL_RING_SQUARES`; 1° is 0.35 squares across, 10° 3.5). A choice made here, to check.
  - **Follows a drag:** a light being dragged shows its ring on the drag copy, where it is now (before, the radius circles moved and the ring stayed behind).
- **Point-light gobos, no white core** (projection.js `penumbraGobo`): Omni's copies crowd together at the bulb, so it turned to the image's mean colour there, a plain disc that read as a white hot spot. Now, within about a third of the radius, the image is also laid flat, centred on the bulb (one image across the radius, turning with Spin), and the two blend.
  - Spin is now wrapped to a whole turn, not one copy (`polarMove`), so the flat core turns smoothly.
- **Gobo blur follows the bulb** (gobo.js `bulbSoften`, `BULB_BLUR` 0.35, `DIRECTIONAL_DEPTH` 3 squares; Soft Shadows' new `softHooks.bulbOf`):
  - A softened light's gobo gets extra blur: 0.35 × its shadows' soft edge (a lamp's or spotlight's bulb diameter; a directional light's soft edge 3 squares from what casts it) over the image's size on the floor (Omni: the light's radius; through a frame: its narrower side). It adds to the gobo's own Blur as two blurs add (√(a² + b²)), at most 30% of the image.
  - Stepped about 18% apart, read without Breathe's swing (`lightConfig(source, { still })`), so slider steps and breaths don't prepare new images all the time.
  - Default bulb (0.5 squares) on a 6-square lamp: about 3% of the image, like the gobo's own Blur at about 0.35.
  - Volumetrics' gobo tint uses the same image, so it softens too.
- **Look change:** new light icons; faint rings on unselected lights; rings on spotlights and directional lights; Omni gobos show their pattern through the core; gobos are softer on lights with big bulbs.
- **Tests:**
  - spot-mock: the cone icon at the light, at 85%, pointing at the target; icon and marker under the controls; no icon on a target; the whole cone grabs the light.
  - directional-mock: the arrows icon turned with the light; the arc kept; a light made ordinary gets the point icon.
  - soft-pixi: rings at 30% unselected and full selected; a dragged light's ring on its copy only; spotlight and directional rings; none on a target.
  - gobo: Omni's core shows the image laid flat (red left of the bulb, blue right, not a plain disc); the bulb blur's size, steps and cap.
- **To check in Foundry:** the icons' size and placing against your tiles; the 30% drag copy; the dot over the icons; ring strength; the directional ring's scale; the gobo core; how much the bulb softens gobos (`BULB_BLUR`).

## 0.37.0 (Wall Murals' shadows in the soft-shadow overlay)

From the Wall Murals chat (penumbra-wall-murals 0.11.0, `penumbra-wall-murals/docs/PENUMBRA-HOOK.md`): a mural darkens a light in the light's own shader, but Soft Shadows' overlay never heard about it. Below scene darkness 1 a wall's shadow got the overlay's extra darkening and a mural's didn't, so mural shadows came out lighter than wall shadows beside them.

- **Reading the mask** (soft-shadows.js `muralMaskFor`): for each softened light, `game.modules.get("penumbra-wall-murals").api.shadowMaskFor(source)`, read live at each compose (never cached, shared conventions §3). It gives `{ texture, rect: [x, y, w, h] world px, format: "penumbra-mural-v1" }` or null.
  - Ignored: a module that isn't active, an API without the function, a destroyed texture, a bad rect, an unknown `format` (one console warning), a call that throws (one console warning). Never a crash.
- **Compose shader** (`composeFrag`): a second mask (`uMural`, `uMuralRect`, `uMuralOn`). Inside its rect, the light counted at a point (R) is multiplied by the mean of what passes × (1 − solid), from the premultiplied format: T = rgb ÷ alpha, solid = 2 × (1 − alpha). The mean, not luminance: coloured glass passes its colour, which the light layer already shows; the overlay only needs how much light is missing.
- **Redraw:** `penumbraWallMurals.maskChanged` composes the overlay again on the next frame (as Bounce's lifts do; `wakeOverlay`, also behind `softHooks.liftsChanged` now).
- Lights with soft shadows off aren't in the overlay, so nothing changes for them. Without Wall Murals nothing changes at all.
- **Diagnose:** `api.softShadows.diagnose(light).overlay.muralMask` says whether that light's overlay reads a mural mask.
- **Look change:** with Wall Murals 0.11+ and scene darkness below 1, mural shadows are now as dark as wall shadows (an opaque mural), or in proportion (half the light passing: half the shadow). Nothing else changes.
- **Tests:** soft-pixi, with a stand-in Wall Murals API: a clear mask changes nothing; an opaque one takes the point's light to 0 with its range kept, and nothing outside its rect; T 0.5 and a half-solid mask both halve it; a plain-array rect is read; an unknown format or a throwing API is ignored; the hook composes the overlay again.
- **To check in Foundry (from the hook doc):** a scene at darkness 0.5, a light behind a mural (Opacity 1, Colour 0) next to an ordinary wall: the two shadows match. At Opacity 0.5 the mural's shadow is about half the wall's.

## 0.36.0 (Performance pass: Bounce's light field 3–7× cheaper, the shadow overlay left alone while panning, volumetrics lighter; slight quality drops at every level)

From the user: worried about performance on larger scenes, alongside other modules, and with the Heightmap integration coming. Asked for a look at every part, and was willing to drop quality slightly at every level for speed.

- **Where the time went** (`test/perf-bench.mjs`, new: the big test scene tiled 2 × 2, 144 × 96 squares, 368 walls, in software GL; ~100× slower than a GPU, so only the ratios count):
  - **Bounce's light field** was by far the largest cost.
    - Its lit walls took 1.1 s per update at Quality 3 and 3.1 s at Quality 5.
    - One frame of settling took 0.7–1.4 s, for 90–160 frames after any change.
    - Anything moving (a drag, a door, an orbit, a spotlight's sweep) restarted both every frame.
    - Every redrawn shadow mask re-fed it, even masks it never reads.
  - **Soft Shadows' overlay** was composed again on every pan step, every light, at the screen's full density (up to 4096 a side).
  - **Volumetrics** went over every light every frame (its settings and a state key) and drew every light's soft part every frame.
  - **Gobos, motions, spotlights:** already cheap; nothing to change.
- **Bounce's light field** (bounce-field.js, bounce.js `FIELD_QUALITY`):
  - **Cells a square by Quality:** 2, 2.5, 3, 3.5, 4 → 2, 2, 2, 2.5, 3. The fill's work grows with cells⁴ and lit walls' with cells³ × directions.
  - **Lit walls:** directions 8/12/16/20/24 → 8/10/12/14/16; whole-cell steps instead of half (`wallStep`; a wall line is wider than a cell, so a step can't skip one); four passes of the small blur instead of two, which evens out the patchiness fewer directions would show.
  - **Fill passes per frame:** 16–32 → 12–28.
  - **The gentle fade** the finer fields gave by settling slowly now comes from the fill as drawn keeping 85% of the last update (`keep`, `setKeep`).
  - **Paced while things keep changing:** fed at most every 100/80/66/50/33 ms by Quality (`feedMs`); lit walls at most every other feed, and always once changes stop.
  - **Walls drawn again only when walls or edges change** (`wallsDirty`). A light moving leaves them; they're a Graphics of every wall. Soft Shadows' Default Wall Height marks them too.
  - **A redrawn mask re-feeds the field only for lights whose emission reads it** (lamps and spotlights with soft shadows, `maskUsers`), not a directional light's or a light that doesn't bounce.
  - **The look** (settings, the scene's Lift and Spread) is read once per change, not every frame. The overlay's lift is composed every 8th settling update (was every 4th).
  - **Measured:**

    | Quality | Lit walls (ms) | One settling frame (ms) | Whole settle after a change |
    |---|---|---|---|
    | 1 | 211 → 244 | 252 → 176 | 10.1 → 7.9 s |
    | 2 | 393 → 143 | 401 → 164 | 25.2 → 7.4 s |
    | 3 | 1079 → 151 | 712 → 222 | 64 → 10 s |
    | 4 | 1598 → 321 | 960 → 387 | 118 → 27 s |
    | 5 | 3088 → 628 | 1381 → 725 | 221 → 73 s |

    Pacing comes on top: while something moves, the field is fed 10–30 times a second instead of every frame.
- **Bounce look, from the coarser fields** (judged on test/bounce-look.mjs):
  - **The fill is drawn from each point's own side of a wall** (`fillSide`). A cell under a wall line holds both sides' average, and drawn smoothly that spread a half-dark band out from every wall with a dark room behind it (0.35.0 had it too, half as wide at 4 cells).
  - **Which side a point is on** comes from a thin, twice-as-fine copy of the wall lines (`lines`, drawn with the walls). The field's own walls texture is only as sharp as a cell, which put the side up to half a cell wrong: dark slivers outside walls, nibbled corners. Lit walls use it too.
  - **The fill's spread reads mostly open cells beside a wall line at their full value** (they're stored × openness), so walls drain less light from beside them.
  - **Faint unevenness remains along slanted walls at 2 cells a square,** a few 8-bit levels in the fill, plus a few small dots on a face lit at a grazing angle. To check in Foundry.
- **Soft Shadows' overlay:**
  - **Composed at a share of the screen's density by Quality** (`overlay` in the quality table: 0.5, 0.5, 0.6, 0.75, 0.75), at most 3072 a side (was 4096). Shadows are soft and the overlay is stretched smoothly; at 0.5 it's a quarter of the texels.
  - **A pan within its margin (now 30%), at about the same zoom (±25%), composes nothing** (`overlayFits`): it's placed in world coordinates.
- **Volumetrics:**
  - **Lights are looked over only when something may have changed:** a light refreshed, created, updated or deleted, a live change, a sheet open, or every 500 ms.
  - **The soft part (rays, mist, glow) is drawn every `every` frames** (3 at Quality 1, 2 above), the lights taking turns. It's drawn at once when the view moves, a light is rebuilt or its sheet is open. Motes stay at full rate.
  - **Quality 3:** beam samples 8 → 6. **Quality 4:** resolution 0.5 → 0.4. **Quality 5:** beam samples 16 → 12.
- **Soft shadows and orbits (quality table):**
  - Finite-height strips 6/8/12/16/20 → 5/6/8/12/16. These are caps: a narrow soft edge already used fewer.
  - Quality 5's largest mask 3072 → 2560.
  - Orbiting directional lights step every 500/300/150/100/50 ms (was 500/250/100/50/16), Quality 5 in 0.2° steps (was 0.1°). Each step rebuilds the light's lit area, mask and bounce.
- **Look change:**
  - Bounce follows walls and pillars a little less closely, with no dark band along walls.
  - Lit walls are slightly softer.
  - Bounce fades in and out over about a quarter of a second.
  - The shadow overlay is slightly softer up close.
  - Volumetrics' mist and rays update at 30 or 20 frames a second; slightly fewer beam samples at Quality 3 and 5.
  - Orbits step less often.
- **Tests:**
  - bounce-mock: lights alone don't redraw walls; edges do; only lamps' and spotlights' masks re-feed the field.
  - soft-pixi: the overlay's rect and density by Quality; no compose for a pan within the margin, one past it or on a zoom.
  - volume-pixi: the mock fires the hooks Foundry fires for drags, drops and saves.
  - The field checks are unchanged and pass: sealed room, smooth turning, doors, lamp walk, closed room vs open ground, lit walls.
- **For the Heightmap integration:** see HANDOFF.md, Outstanding.

## 0.35.0 (Bounce: lit walls rebuilt from the user's Maya references; volumetrics no longer dimmed by shadows; Default Wall Height slider)

From the user's directional-light test scene in Foundry (an upright room, a turned room, a 5 ft pillar, a lower room), next to Maya renders of the same layout at low, medium and high bounce: Bounce Strength 1 gave blobby brightening along walls, stair-steps along the diagonal shadow edge, a dark gap between a wall and its glow, and a darker corner in the pillar's shadow. A spotlight's volumetrics dimmed when a directional light was switched on, even with the spotlight in full shadow (global illumination off). Asked to drop the tuning dialled in before if it helps, to turn off anything left over from the Rooms method, and for a weighted Default Wall Height slider showing "Infinite" at 0.

- **What the references show:** the strongest bounce is on *lit* ground right in front of a lit wall face (a bright band at the foot of each wall facing the light). Shade is lifted mostly where it faces a lit wall (the pillar's shadow strip beside the upper room's lit face). The shade behind a building, facing only its unlit side, stays dark.
- **Lit walls, rebuilt** (bounce-field.js `WALLS_FRAG`). The 0.34.4–0.34.7 pass (nearest wall, then blurred) is gone.
  - Each cell looks out in a ring of directions (8–24 by Quality, turned per cell, then evened out by a small blur) to the first wall in each. The walls' texture is read smoothly, so a slanted wall is a straight line, not stair-steps.
  - That face counts by the light landing at its foot on this side, read straight out from the wall. A strip of shade at a wall's foot still sees the lit face beyond it, and light on a wall's far side never counts.
  - Each face is weighted by how much of the view that much wall fills: h² ÷ (h² + d²), with h the walls' height and d the distance. Halved at one wall-height out, ~6% at four.
  - Worked out once per feed (lights, walls or settings changed), never spread.
- **Lit walls are added, not brightest-wins:**
  - In Foundry's illumination layer, drawn after the lights: this lifts the shade.
  - Again in the coloration layer: illumination stops at full light, so this is what brightens lit ground by a wall in full light.
  - Before, the whole bounce was blended brightest-wins, so none of it could show on lit ground.
  - Three meshes now (fill, lit walls, lit walls' colour), kept last in their containers each frame.
- **No gap at the wall's foot, nothing through a wall.**
  - Walls are drawn as whole cells, so a slanted one is a staircase, and cells on either side can touch at a corner.
  - Only cells clear of the wall line, corners too, hold the glow (alpha marks them). The blur never crosses a wall.
  - Drawing near a wall steps away from it (down the walls' slope) to that side's nearest clear cells. The glow runs right up to the wall line and never takes the other side's.
- **The short glow field (0.33.2) is gone:** lit walls replace it.
- **The fill stays** (rooms fill; shade near where light lands lifts), at 1 instead of 3. At 3 it was most of the blobby brightening.
- **Settings:** the keys changed where their meaning did, so values dialled in for the old method don't carry over.
  - fieldGain → **Fill** (`bounce.fieldFill`, 1, shown)
  - fieldFace → **Lit Walls** (`bounce.wallGlow`, 1.25, shown)
  - fieldFaceReach → **Lit Walls Height** (`bounce.wallGlowHeight`, squares, 1, shown; Spread scales it)
  - new, hidden: **Lit Walls on Lit Ground** (`bounce.wallGlowColour`, 0.5)
  - dropped: glowGain, glowReach
- **Rooms leftovers:** none ran in light-field mode (the planner never runs there; any Rooms bounce lights are cleared). Two Rooms-only controls still showed and are now hidden while the light field is the method: the light's **Dim light** box, and the world's **Outdoor bounce** setting (shown again as soon as Rooms is picked).
- **Volumetrics dimmed by shadows:**
  - Soft Shadows' overlay (the black "missing light" layer, on only with global illumination off) and Volumetrics both sat at the bottom of `canvas.interface`. Volumetrics asked for zIndex −1000 and the overlay for none, so wherever the interface sorts, the overlay drew over the air and darkened a beam wherever another light's shadow fell.
  - The overlay now sorts at −2000 (`OVERLAY_NAME`), and Volumetrics is inserted just above it either way.
- **Default Wall Height:** a weighted slider in the settings window, 0 to 200 scene units, 15 at halfway. Beside it is a box that reads **Infinite** at 0 (walls as tall as the sky, as in core). Typing a number, "inf" or nothing sets it. Core's box stays in the form, hidden, and still saves and previews. The setting no longer has a fixed range.
- **Look change:**
  - Bounce: a bright band on the ground in front of lit walls, lit or in shade, fading over about a wall-height.
  - Bounce: less general brightening of shade.
  - Bounce: no dark gap at a wall's foot.
  - Volumetrics: no longer dimmed by other lights' shadows.
- **Tests:**
  - bounce-field: lit walls are brightest at the wall's foot (no gap) and fade out; nothing on the dark side; even along a slanted wall (± 3.9%); a pillar-sized shade strip lifted by the lit face beside it.
  - bounce-mock: new defaults and keys; lit walls last in the illumination layer and present in the colour layer.
  - light-config: the wall height slider; Dim light hidden in field mode.
  - soft-pixi: the overlay sorts under Volumetrics.
  - volume-pixi: Volumetrics goes just above the overlay.
  - entry: settings.
- **New:** `test/bounce-look.mjs` (not a pass / fail test) renders the user's test scene composed as Foundry draws it: Bounce off, Strength 1, Strength 2, Strength 2 on a red floor. Values can be tried with `FACE=… HEIGHT=… FILL=… COLOR=…`.

## 0.34.7 (lit walls: smooth, no teeth on slanted walls)

From the user, at Quality 5: the lit-wall glow looked very chunky, with jagged edges along slanted walls.
- **Teeth along slanted walls:** a slanted wall is a staircase of cells, and the walk's diagonal steps slipped between the stair corners. The dark side then picked up the lit side's light in a row of teeth. A diagonal step now also checks its two side cells.
- **Wall cells:** the glow is stored × each cell's openness and drawn ÷ the openness (both smoothed alike: `uWallMask`, `f.wallMask`). A wall cell no longer glows into the dark side or leaves a notch in the lit side.
- **Steps:**
  - The distance to a wall counts how far the wall reaches into its cell (coverage), not whole steps.
  - The glow goes twice through a small 3 × 3 blur that skips wall cells (`SOFT_FRAG`, `F2`).
- **The fields' display pass (`DISP_FRAG`):** a mostly covered cell no longer divides its tiny value back up (bright and dark specks along slanted walls). Below half open it takes its neighbours' average.
- Before / after render: bounce-lit-walls-teeth.png (4 cells a square).

## 0.34.6 (lit walls: a band along the wall, not a soft ball)

From the user (with the 0.34.4 sliders turned right up): the lit-wall bounce came out as a big soft ball of light out in the open by a building's corner. They wanted a band hugging the walls' foot.
- **Cause:** the lit-wall light was added to the emission and then spread by both fields (3 squares and 1.4), which turns any patch of light into a round blur.
- **Now:**
  - Lit walls are their own layer (`F`, `FACE_FRAG`), drawn on top of the fields and never spread. It's worked out once per feed.
  - For each open cell: the nearest wall within reach (8 directions), fading as (1 − distance ÷ reach)².
  - × the brightest light landing on the cells walked, fading with its distance; the walk stops at walls, so light beyond one never counts.
  - × Lit Walls. Shade beside a wall where light lands nearby glows in a band along the wall's foot, as wide as Lit Walls Reach.
  - The emission (and so the fields) no longer includes it.
- Drawn by the field mesh and Soft Shadows' lift (`uWalls`, `f.walls`).

## 0.34.5 (lights without soft shadows stop at Slow Doors' door panels)

From the user: with Soft Shadows off, a directional light got no shadow from a moving Slow Doors door, then the door's shadow appeared at once on its last frame.
- **Cause:** with Penumbra installed, Slow Doors gives a door's light blocking to light-only copies carrying the door's heights (`edge.heightBounds`, tagged `slowDoorsLight`), and keeps them out of Foundry's sweep (its `_testEdgeInclusion` wrapper) for Soft Shadows to draw. A light without soft shadows had nothing drawing them, so it went straight through a moving door.
- **Point lights and spotlights** without soft shadows (off for the light or on this client): `finishShapes` cuts their hard shape by those edges (`heightBlockers` + `cutPolygon`: a wedge behind each, from the light). Bounce's emission reads the same shape.
- **Directional lights** without soft shadows: `collectSegments` counts those edges as walls (`heightEdges`, from `softHooks.isSoft`).
- **Which edges count:** those standing on the floor (bottom at or below the light's floor), blocking light, not glass (`edge.lightFilter`, `passesLight`). Raised ones (light under a rising door) still pass, since a hard shape can't show part of a wall. With soft shadows on, nothing changes.
- **Tests:** soft-heights (which edges count, the wedge cut, directional source check).

## 0.34.4 (lit walls sliders; targets follow spotlight renames)

From the user's tests:
- Confirmed: closing doors fade with the light field, raised wall gaps, glass, Quality levels, Brightness and Bounce, point-light gobos (spin, drift), volumetric tint, the bulb ring.
- Wanted a temporary control for lit walls: with a 6° directional light the dark edge at a wall's foot grew instead of being lifted.
- Wanted a target renamed with its spotlight.

Changes:
- **Lit walls, two temporary sliders** in the settings window: Lit Walls (`bounce.fieldFace`, 0–12, default 2) and Lit Walls Reach (`bounce.fieldFaceReach`, squares, 0.25–4, default 1).
  - The face pass now looks out a set distance in squares (`uSteps` = reach × cells a square, at most 16 cells), not 2 cells. At Quality 5 (4 cells a square) it reached only half a square before.
  - The wall's weight fades with distance across the reach.
  - Strength is no longer scaled by cells, since the reach is in world terms.
- **Spotlight renames:** renaming a spotlight renames its target while the target still has the name it was given with it. "Spotlight (10)" → "Spotlight test (10)" turns "Spotlight target (10)" into "Spotlight test target (10)". A target with a name of its own is left alone (`targetNameFor`, the renaming user's client).
- **Tests:** spot-mock (target names), bounce-mock (face reach default), entry (settings order).

## 0.34.3 (tooltips brought up to date)

Found while building the defaults and tooltips spreadsheet for the user:
- The Bounce hints described the Rooms method only (enclosed areas, one bounce light per area). They now describe the light field. Lift and Dim Light say they're for the Rooms method.
- The tuning settings' hints named the old defaults; they now give the current ones (glow 1 / 1.4, limit 0.75, colour 0.7, lit walls 2).
- The angular size hints no longer use the word "sun" (the user's rule).
- No code changes.

## 0.34.2 (Slow Doors glass casts no shadow)

From the user: Slow Doors' Glass mode behaved differently.

- **Cause:** Slow Doors 1.42.0 (shared conventions revision 2) places glass pieces even when they block nothing, so they can carry `edge.lightFilter`. Those pieces carry `edge.heightBounds` too. Soft Shadows adds every `heightBounds` edge in range to a light's mask (they're kept out of Foundry's sweeps), and took each one as stopping light. So glass threw shadows, and since 0.34.1 it also blocked Bounce from lamps, which reads the mask.
- **Fix:** `lightEdges` skips `heightBounds` edges whose light sense is NONE. Bounce's own walls (`wallSegments`) already skipped them.
- Test: soft-heights (a light-passing glass piece with a light filter is never a shadow edge).

## 0.34.1 (Bounce: walls with heights, closing doors, lit walls)

From the user: the bounce still popped off on a door's last closing frame, as if the door were a plain one. A wall raised 6 ft or 0.1 ft off the floor let the same bounce in, then none at 0. Wanted still more bounce along lit walls.

- **Cause of the pop:** the field's emission ignored walls with heights:
  - A directional light's emission used Directional's parallel lit area, which counts only walls standing on the floor and full height.
  - A lamp's used Foundry's shape, which leaves out finite-height edges, including a sliding door's panels: Slow Doors' `heightBounds` edges are kept out of Foundry's sweeps.
  - So light landed past a raised wall or a closing door as if it weren't there, until the door's own wall came back on the last frame.
- **Fixes:**
  - **Directional lights:** emission from `geo.directionalLitArea` with every wall's bottom and top: light passes under a raised wall (gap ÷ tan altitude) and over a low one. Kept per light while the light and walls are unchanged (`fieldDirectionalLit`). A wall standing on the floor whose shadow runs past the scene counts as full height, which is cheaper.
  - **Lamps and spotlights:** emission × (1 − Soft Shadows' mask) where the light has one (`softHooks.maskOf`), so finite-height walls and moving panels shadow it, softly. A redrawn mask refeeds the field (`onMaskDrawn`).
  - **Field walls:** a raised wall lets bounce under it by `gapOpen(gap)` = √(gap ÷ 7 ft): 0.1 ft lets about 12% through, 6 ft about 93%, 0 none.
- **Lit walls, more:**
  - A face pass (`FACE_FRAG`, run when emission or walls change; the spread reads its output `EF`): each open cell within 2 cells of a wall gets `face` × the average light landing within 2 cells on its own side of that wall. It walks 8 directions and stops at a wall, so nothing counts through it. Ground in shade in front of a lit wall now gets bounce too.
  - Default `face` 2 (hidden setting `bounce.fieldFace`, 0–8).
- **Tests:**
  - bounce-mock: `gapOpen`, and the lit area changing smoothly with a raised wall's gap.
  - bounce-field: face 2 by default (`FACE=0` to compare). The turn-by-1° check allows +25% and an absolute 0.02: light landing beside a lit wall counts for more.

## 0.34.0 (Light field becomes Bounce: settings, quality, doors, walls)

From the user's tuning in Foundry: go ahead with the light field. They tried 6 cells a square (a fast, gentle fade when a light toggles or a directional light turns; wanted about 4, tied to Quality), wanted the settings back to Strength, Colour and Lift plus a simple Spread, reported the bounce popping off on a door's last closing frame, and found walls outdoors darkening the ground beside them like ambient occlusion (wanted more bounce there, not less).

- **Defaults from the user's tuning:** fill 3 / 3 squares, glow 1 / 1.4 squares, limit 0.75, colour 0.7 (`FIELD_LOOK`).
- **Quality sets the resolution** (`FIELD_QUALITY`): cells a square 2, 2.5, 3, 3.5, 4 for Quality 1–5; at most cells × 320 on the longest side; passes per frame 16–32 while settling. A finer field settles over more frames ((cells ÷ 2)² as many updates, up to 10×), which is the gentle fade the user liked. Bounce is drawn only, so Quality may sharpen it without changing what anyone can see. The Cells per Square and Most Cells Across sliders are gone.
- **Settings:**
  - The six tuning sliders are out of the settings window: hidden world settings (`bounce.fieldGain`, `fieldReach`, `glowGain`, `glowReach`, `fieldCap`, `fieldHue`, and new `fieldFace`), for the console.
  - **Strength:** each light's emission (as before).
  - **Colour:** now per light in the field: the floor is mixed into each light's own emission (EMIT_FRAG reads the floor texture; `floorMix`), not once for the whole field.
  - **Lift:** the scene's / world's, on the whole field: the drawn brightness is cap × (b ÷ cap)^e with e = 2^(1 − 2·Lift): 0.5 as is, 1 raises the dim bounce (e 0.5), 0 keeps it to the lit areas (e 2). A light's own Lift row is shown for the Rooms method only.
  - **Spread (new):** world default and scene value (`bounce.spread`, 0–3, default 1): × both reaches (the fill's 3 squares, the glow's 1.4).
- **Doors: no pop on the last closing frame.** A wall stopped half the bounce if under 10 ft. Slow Doors' moving panels carry the door's height (8 ft) in `edge.heightBounds`, so a closing door let half through until its own full-height wall came back on the last frame. Now `wallBlock(h)`: half up to 4 ft, all from 7 ft, smooth between.
- **Walls: no dark fringe, and lit faces bounce:**
  - The field is dark under wall lines (they block), and it's drawn smoothed, so every wall had a dark band either side, like ambient occlusion (worse at 2 cells). A display pass (`DISP_FRAG`, after each update; never fed back) fills wall texels from their open neighbours. The mesh and Soft Shadows' lift read it (`drawn`, `drawnNear`).
  - Light landing beside a wall lights its face, which bounces back onto the floor in front: each wall beside a lit texel adds `face` (1) × its emission (`uFace`, scaled per two cells a square).
- **Tests:** bounce-mock (defaults, Lift and Spread, wallBlock, resolution from Quality), light-config (no per-light Lift in field mode; Spread in the scene section), entry (settings order), bounce-field (lit faces on).

## 0.33.4 (Light field resolution sliders)

From the user: curious to see more or fewer than 2 cells per square.

- Two more tuning settings (after Colour): **Cells per Square** (`bounce.fieldCells`, default 2, 0.5–6 in 0.5 steps) and **Most Cells Across** (`bounce.fieldMaxSide`, default 256, 64–2048 in 64s). Either one rebuilds the field (both are in `ensureField`'s key).
- Finer cells need (cells ÷ 2)² as many passes to spread as far: the field now settles for that many more updates (at most 10× as long), never more passes per frame.
- Trade-offs (see the chat; test render bounce-cells-1-2-4.png):
  - Below 2, wall lines (1.2 cells thick) close one-square doorways and thin diagonal walls leak.
  - Above 2, bounce follows walls, gaps and pillars more closely, at about (cells ÷ 2)⁴ the work to settle (4 cells: about 16×).
  - In the test harness, 4 cells fails the door check only because the test's fixed pass count doesn't let it settle; in Foundry it settles over the longer run.
- test/bounce-field.test.mjs: `FIELD_CELLS=n` renders at another resolution (checks are tuned for 2).

## 0.33.3 (Light field tuning sliders)

From the user: sliders to dial in the look, ranges a bit past what seems useful; probably temporary.

- Six world settings under Bounce (after Bounce Method), previewed live from the settings window, applied to the light field only:

| Setting | Key | Default | Range | Sets |
|---|---|---|---|---|
| Fill Brightness | `bounce.fieldGain` | 3 | 0–10 | `FIELD_LOOK.gain` |
| Fill Spread (squares) | `bounce.fieldReach` | 3 | 0.5–12 | the main field's reach |
| Glow Brightness | `bounce.glowGain` | 3 | 0–12 | `nearGain` |
| Glow Spread (squares) | `bounce.glowReach` | 1 | 0.25–4 | the short field's reach (`setNearReach`) |
| Limit | `bounce.fieldCap` | 0.8 | 0.1–1 | `cap` |
| Colour | `bounce.fieldHue` | 0.6 | 0–2 | `hue` (above 1 exaggerates) |

- `fieldLook()` reads them each frame; brightness, limit and colour go straight to the mesh's uniforms; a change refeeds the field (spreads reset its step weights, then it settles again).
- Quality and the field (unchanged): the field's resolution is fixed (2 texels a square, at most 256 a side), so every quality gives the same final look. Quality only sets how many passes it runs per frame while settling (16, 16, 24, 32, 48, 64 for Quality 0–5), i.e. how fast a change settles. The glow field runs up to 24 passes per frame at any quality.
- Tests: entry (settings order), bounce-mock (defaults, a change used and refeeding).

## 0.33.2 (Bounce field: brighter glow next to hot spots)

From the user: the bounce is right; the light round hot areas (a directional light's patch, a spotlight's pool) could be brighter, as real bounce is brightest right beside where light lands.

- **A second, short field** (bounce-field.js `N`, `near`): the same spread as the main field, held in by the same walls, but with a reach of 1 square (`FIELD.nearReach`) and at most 24 passes an update (`nearPasses`; it settles in about a dozen). Drawn added to the main field: `uField × gain + uNear × nearGain` (`FIELD_LOOK.nearGain` 3), still capped at 0.8.
- Soft Shadows' overlay is lifted by both (`resolve(k, nearK)`).
- **Overlay kept up with the field:** it was composed once when a light changed, while the field took 40 frames to settle, so its lift lagged. Bounce now asks for it again every 4th settling update and on the last (`softHooks.liftsChanged`).
- Before / after look sheet: test/bounce-field.test.mjs (`-look.png`).

## 0.33.1 (Bounce field: no flicker when a light changes)

From the user's first look at 0.33.0 in Foundry: moving or editing any light (even a switched-off directional light) made the bounce flicker everywhere it shows; switching a light off / on flickered it twice.

- **Cause:** Foundry empties the illumination layer's container on every lighting refresh and puts its lights back. The field's mesh lives in that container and was only re-added on Bounce's next tick, which ran after the frame was drawn, so each refresh drew one frame with no bounce.
- **Fixes:**
  - `lightingRefresh` hook: the mesh goes straight back in (same frame).
  - The field's tick now runs on `canvas.app.ticker` at LOW + 1: after Foundry's perception updates, just before the render, so what was fed is what's drawn (it was on the shared ticker at LOW, after the render).
- Test: bounce-mock checks the mesh is back in the container after a refresh.

## 0.33.0 (Bounce as a light field: live, continuous, on the GPU)

From the user: Bounce was too slow, popped at the end of door moves, and changed radically with small turns of a light. Those came from the method itself: rooms worked out on the CPU, with yes / no decisions (is this a room, merge, cut at the doorway), and replanned only once walls stopped moving.

- **New: the light field** (scripts/bounce-field.js `BounceField`; world setting **Bounce Method**: "Light field (live)", the default, or "Rooms (classic)", the planner as before). It works on three small render textures over the scene rect, two texels per grid square (at most 256 a side):
  - **emission E:** each bouncing light's lit shape, its falloff and its colour × Strength × Brightness
  - **walls W:** the light-blocking edges as lines; a wall lower than 10 ft lets half through
  - **the field M:** each pass, every texel takes M = (1 − a)·E·albedo + a·(the average of its open neighbours).
- **How the field behaves:**
  - Walls are left out of the average (light reflects off them); past the scene's edge counts as dark.
  - A closed room fills to about the average light landing in it, open ground thins within `reach` (3 squares, e-folding) of where light lands, and a half-open space comes out between.
  - There are no rooms and no thresholds: everything is continuous.
  - The albedo is the floor image's colours (the same small copy the planner samples), mixed with grey by Colour (floorBlend).
  - Half-float textures where the GPU can draw into them.
- **Live:** whenever a light re-initialises or an edge moves (walls, doors, `slowDoors.edgesChanged`), the field is fed again on the next frame. It then spreads 16–64 passes a frame (by Quality) for 40 frames and stops, so a still scene costs nothing. It carries on from where it was, so a change flows in over a few frames: a door opening lets light through bit by bit; nothing waits for walls to settle.
- **Drawn as one mesh in Foundry's illumination layer** (`canvas.effects.illumination.lights`, MAX_COLOR blend like a light), from the darkness colour towards the brightest by the field × 3 (at most 0.8), in its hue (`fieldLightShader`).
  - It's not a light source, so it counts for nothing in the game's rules: no vision, no dim light. The rules side is for later, as agreed.
  - **Found on the way:** the Rooms method's outdoor bounce is a scene-wide light source, and Foundry may count it as dim light over the whole scene. Not changed here (Rooms is now the classic option).
  - If the container isn't there, nothing draws and `api.bounce.diagnose().field.drawnIn` says so.
- **Soft Shadows' overlay** is lifted by the field too (new `softHooks.extraLifts`: textures over rects, R = G = lift).
- **What the field doesn't use yet:** Lift (Toe) and Outdoor bounce are Rooms-method settings (the field spills outdoors by itself). Spotlights give their pool at 0.8 rather than their beam's falloff.
- **Diagnose:** `api.bounce.diagnose()` reports `method` and `field` (texels, px per texel, half float, lights, updates, settling, last ms, where it's drawn).
- **Test** (new `test/bounce-field.test.mjs`, headless Chromium, PIXI 7, on the big test scene; field 144 × 96 texels): all five checks pass.
  - The sealed room gets nothing from outside.
  - Turned 1° at a time from 40° to 130°, each room's bounce changes no more than the light landing in it does (+15%). The room planner failed this kind of check in the courtyard.
  - A door opening lets light out step by step: 0 → 0.001 → 0.008 → 0.010 → 0.010.
  - A lamp walked through the L room changes its bounce smoothly.
  - The same patch of light fills a closed room more than open ground.
  - It writes a contact sheet and a "look" sheet. In software GL a pass took about 20 µs; a GPU is far faster.
- **Tests:** bounce-mock (the method setting; field mode drops the planner's lights, its inputs come from the same lights and walls, Brightness 0 gives nothing, a change marks it dirty, back to Rooms restores them), entry (the new setting).
- **Look change:** bounce is now the light field by default. It's softer and continuous, follows doors and turning lights live, and spills outdoors. It's visual only, so it no longer counts as dim light.
- **Not yet seen in Foundry.** If nothing shows, check `api.bounce.diagnose().field`; Rooms is one setting away.

## 0.32.1 (Volumetrics follow a pan at once; shared conventions with Slow Doors)

- **Volumetrics at Medium and Low trailed a pan by a frame.** `viewRect()` read `canvas.stage.worldTransform`, which is only brought up to date when the canvas renders. Rays, mist and glow, drawn into a small texture covering only what's on screen, trailed by a frame at the screen's edge while panning.
  - It now reads the view as it is: stage position, scale and pivot. The new `shared.js viewTransform()` is the same reading as Slow Doors' (from Slow Doors 1.41's findings).
- **Shared conventions with Slow Doors:** the Project's `shared/edge-conventions.md` (revision 1). It covers:
  - terms; data on edges (`heightBounds` in use; `lightFilter = { color, transmission, diffusion }` proposed)
  - handshakes (what `handlesMovingEdges` does and doesn't mean; `handlesLightFilters` proposed)
  - hooks
  - shared rules (quality never changes what a player can make out; blur set in world terms)
  - Foundry v14 findings
  Penumbra follows revision 1. Reading `lightFilter` is not built yet.
- **Look change:** none (Volumetrics no longer trail while panning).
- **Tests:** volume-pixi (the view rect follows the stage before it renders).

## 0.32.0 (Gobo flicker's real cause; a beam's core along its axis by the lamp; sheet head tidied)

From testing 0.31.0:
- **Only the gobo flickered** (on most sliders, the Repeat toggle, and while dragging a light or a spotlight's target, settling on release). The cause: a spinning or drifting gobo was placed at its start, unmoved, by every uniform update (`goboValues` used the frame as set). The ticker then moved it again on its next tick.
  - So on frames between an update and the ticker it jumped back, and updates come all the time during drags and slider changes.
  - Now `goboValues` places a moving gobo where it is at that moment (`movedFrame` at the current time), as the ticker does.
  - The ticker runs at high priority, before the canvas renders.
  - A light that still has a gobo but whose frame or image is missing for one update (a spotlight's pool mid-drag, an image reloading) keeps what it last showed (`lastGood`) instead of switching it off for that frame.
  - Spotlights pass a missing pool frame through, so they keep their gobo too.
- **The beam's core is along its axis, near its lamp** (from the user's sketch; volume-shader.js `CORE_AXIS` 0.5, `CORE_NEAR` 2). The core's weight is (1 − smoothstep(0, CORE_AXIS, angle off the axis ÷ the beam's half-angle)) × exp(−CORE_NEAR × distance along ÷ reach).
  - `CORE_GRADE` grades rays and mist from the edges to that core.
  - The core's body is CORE_BODY × that weight × the air value (was the air value³: a wide pool's whole middle).
- **Sheet head:**
  - Light type (with Name and Preset) and the tab bar are now one sticky box (`.pn-sheet-head`, `pinHead`). Two sticky boxes moved a pixel against each other while scrolling.
  - It reaches over the window's top padding in whole pixels (`--pn-pad-top`, `--pn-pad-x`), so there's no gap above it where the content showed through.
  - The Name box starts where the Preset box does, not in Foundry's label column.
  - The window keeps room for its scroll bar (`scrollbar-gutter: stable`), so it no longer shrinks and pops when one appears.
  - Each tab's first title clears the tab bar's line (6 px).
- **Look change:**
  - Spotlight volumetrics: a bright core along the axis by the lamp, fading out along the beam.
  - The sheet's head is steadier.
- **Tests:** light-config (one pinned head holding Light type and the tab bar; Name lined up with Preset).

## 0.31.0 (Sheet head pinned; no flicker on look-only sliders; spotlight air graded core to edge)

From testing 0.30.0:
- **Flicker on every sheet slider** (Light Grading's too; the gobo's in 0.30.0 still). Each slider step marked an interaction, so Soft Shadows redrew its masks at drag quality and snapped back to full quality once the drag stopped.
  - Settings that change only how a light looks no longer do that: colour, intensity, Brightness, Light Grading (saturation, contrast, shadows, coloration, attenuation), animation, darkness range, and volumetrics (light-config.js `LOOK_ONLY`).
  - They rebuild the light at full quality. Bounce doesn't replan for each step (shared.js `lookOnlyChange` / `isLookOnly`, checked in Bounce's initializeLightSource wrapper); the save replans once.
  - Gobo settings already only rewrote their uniforms (0.30.0).
- **Spotlight volumetrics graded from core to edge** (volume-shader.js `CORE_GRADE`, from the user's look): with mist alone at its default 0.7, the core now looks as 0.30's mist 1.3 did and the edges as its mist 0.5 did.
  - Rays, mist and the core's body are scaled by mix(0.5 / 0.7, 1.3 / 0.7, smoothstep(0.15, 0.75, air)).
  - `CORE_EDGE` 1.8 and `CORE_BODY` 0.9 stay.
  - New: `BEAM_VOL='{…}' VARIANT=beam node test/volume-render.mjs` renders the beam with any volumetrics settings.
- **The sheet's head is pinned:** Light type, Name and Preset now sit above the tab bar, so they're on every tab. In a compact sheet they stay put with the tab bar while the rest scrolls (`pinHead`; the tab bar sits below them, at `--pn-head-h`, kept up to date with a ResizeObserver). Without tabs they stay first in the form.
- **Look change:**
  - Spotlight volumetrics are brighter in the core and fainter at the edges.
  - Light type, Name and Preset are on every tab.
- **Tests:** light-config (order: Light type above the tab bar and kept on Light Animation; Basic starts with the rows).

## 0.30.0 (Light Grading and a Gobo tab; denser beam core; elevated lights dim at the edges; no gobo flicker; paired spotlight names)

From testing 0.29.0:
- **Light Grading:** core's Advanced Options are now a "Light Grading" section in the Basic tab, right after Light Appearance, with a quiet "Formerly Advanced Options" note (light-config.js `moveGrading`).
  - The Advanced tab and its nav entry are hidden; if the sheet was showing it, it goes back to Basic.
  - The rows are moved, not copied. When core renders its Advanced part again, the fresh rows replace the moved ones. The section is kept on the app, so a re-render of the Basic part alone doesn't lose them.
  - Core's Luminosity row stays hidden there, because the Brightness row in Light Appearance stands in for it.
- **Gobo tab:** the Gobo section moves to its own tab after Volumetrics (or Light Animation), built like the Volumetrics tab (`placeGoboTab`): a section outside core's parts, and a nav entry copied from Light Animation's.
  - Without tabs it stays in the Basic tab.
- **No gobo flicker while dragging its sliders** (gobo.js `refreshGobo`):
  - A gobo setting no longer rebuilds the light. The sheet writes the value locally and calls each layer shader's `_updateCommonUniforms`, which every kind of light hooks. Saving does the same.
  - Before, every step re-initialised the light, rebuilt Soft Shadows' masks at drag quality and then at full quality (the gobo colours only the lit part, so it flickered with them), and replanned Bounce.
  - Bounce now skips updates that only touch gobo settings other than image, path and strength.
- **Volumetrics, denser core and thinner edges** (from the first look):
  - `CORE_BODY` 0.4 → 0.9, on the air value cubed (was squared).
  - New `CORE_EDGE` 1.8: a spotlight's rays and mist follow the air value to that power, so they thin out towards the beam's edges and the core is kept.
- **Elevated point lights dim at their edges:** the higher a light hangs, the more its Attenuation is raised, up to `ELEVATED_FALLOFF` (0.6) of the way to 1 as its height nears its radius (elevated.js, in the light data, so no shader work). On the floor it's unchanged.
- **A spotlight and its target share a number:** "Spotlight (12)" and "Spotlight target (12)" (shared.js `pairedNumber`).
  - New spotlights take a number free for both.
  - Converting a light with a default name gives both the new number. A name the user chose stays, and the target takes its number if it has one.
- **Link menu:** the first choice reads "Keep link, offset".
- **Look change:**
  - Spotlight volumetrics have a much denser core and thinner edges.
  - High point lights have dimmer edges.
  - The light sheet has Light Grading in Basic and a Gobo tab, with no Advanced tab.
- **Tests:**
  - light-config (Light Grading and its note, the Advanced tab hidden, the Gobo tab and nav; orders updated)
  - spot-mock (the pair shares a number)
  - elevated (Attenuation rises with height)

## 0.29.0 (Linking unified with a drop menu; gobo blur baked in, Omni, Strength first; denser beam core; Brightness ≥ 0 drives Bounce; two presets)

From the user's list:
- **Linking, the same for point lights, spotlights and targets** (follow.js; spot.js's own target Follow is gone):
  - A target's link is the **Linked To** row in Light Placement, like any light's. It's stored as `flags.penumbra.follow = { token, dx, dy, dz, was }`. A target linked before 0.29 (`flags.penumbra.spot.follow`) is still read (under the token, at its elevation) and cleared when it's linked or detached.
  - **New links sit at ⅔ of the token's height:** Wall Height's `tokenHeight` if set, else its size × the grid (as Soft Shadows reads token heights). `was` keeps the elevation the light had before.
  - **Dragged by hand while linked:** once the moves stop (400 ms), a menu opens where the pointer is (the panel kit's menu). Its choices:
    - Keep linked here (a new offset)
    - **Link to ‹token›** (offered when it was dropped on another token)
    - Detach, keeping this elevation
    - Detach, back to ‹was›
    - Detach, down to 0
    - Cancel (back by the token)
  - Closing the menu cancels. The token doesn't pull the light while the menu is open.
  - The sheet (Elevation slider, X / Y boxes) and Q / E still move it on the token without asking.
  - `api.follow = { link(light, token), detach(light, elevation), of(light) }`. The Aim at target example macro uses it.
- **Gobo Blur is baked into the image** (gobo.js `preparePixels`): a two-pass box blur of up to 30% of the image's width (`blurFraction`: 0.15% at 0, finer low down), done once on the CPU.
  - Each light's prepared copy is shared by every light with the same image, blur, saturation and contrast. A big blur works on a 128 or 256 px copy.
  - A repeating image blurs round its edges; a single slide blurs into black.
  - At most 24 prepared copies are kept, and copies a light shows are never freed.
  - The shader is now one texture read per pixel (the 7-tap disc is gone), so Blur costs nothing per frame and works on Omni too.
- **The light's Saturation and Contrast** (Advanced Options) are baked into the gobo image too, so Saturation −1 gives a grey gobo.
- **Brightness and Strength:** Brightness acts on the image (up to 1 it scales it; past 1 it washes towards white). Strength then mixes it in: 0 is no gobo at all, whatever the Brightness. A single slide stays dark outside its frame even at Brightness 4.
- **Omni** (was "Around"; an old "around" reads as Omni):
  - The image stretches towards the edge like light thrown from the lamp's height: image height = atan(k·d) / atan(k), with k = the light's reach ÷ its height (`omniStretch`; 3 with no height, 0.25–8).
  - Right at the bulb it turns to the image's mean colour (`pnGoboMean`) instead of plain white, so there's no soft hole.
- **Spin and drift together:** the image now slides along itself and the whole turns round the frame's middle (a swirl). In 0.28 the pivot drifted far away, so everything nearby raced round it.
  - A directional light's gobo now turns round its arrow (its frame is centred on the light, not the scene), so moving the arrow slides its pattern.
  - Ranges are finer: Spin ±90°/s in 0.5° steps; Drift 0–2 squares/s in 0.01 steps.
- **Names:** Scale → **Size** (× the pool for spotlights, squares per copy otherwise). Tile → **Repeat**. Copies is for Omni. The hints were rewritten.
- **New built-in gobo: Grid**, a numbered test card: 8 × 8 cells, 1–64 from the top left, a hue per column, lighter down the rows, drawn with a 5 × 7 pixel font.
- **Volumetrics, a dense core** (volume-shader.js `CORE_BODY` 0.4, replacing 0.18.1's `DEPTH_BOOST`, which lifted the thin edges and flattened the beam):
  - A spotlight's beam gets a smooth body of light, CORE_BODY × air² × the stronger of rays and mist. It's solid along the middle and near the lamp, and faint at the edges.
  - Point lights already get a core from their falloff (with Constant falloff a body would be a flat disc), and directional lights' air is flat.
  - New render variant: `VARIANT=beam node test/volume-render.mjs`.
- **Brightness row:** 0 to 1 (was −1 to 1); 0 is off.
- **Bounce follows Brightness** (bounce.js `brightnessGain`): luminosity ÷ 0.5, so 0 gives no bounce, 0.5 (Foundry's default) is as before, and 1 doubles it (clamped).
  - It scales each planned entry's raw lift, Lift (toe) and lift before areas merge, so merged areas stay right. Outdoor bounce too.
- **New presets** (directional):
  - **Swamp glow:** murky green at 30°, thick tinted mist, will-o'-wisp motes, slow-drifting soft leaves, Breathe.
  - **Lava field:** red-orange from 12°, very soft shadows, embers and hot mist, Breathe.
- **Reset Advanced Options button removed.** It reset through core's preview, which the live sheet replaces, so it did nothing. The field and section right-click menus reset instead.
- **The light sheet's tab bar** (Basic Configuration, Light Animation, Volumetrics, Advanced Options) stays pinned at the top while the rest scrolls (penumbra.css, sticky, with the pinned footer's background). This is a candidate for the panel kit if another module's panel wants it.
- **Bulb ring when the light is off:** it stays, in a dim red-grey. A light that's off may have no source, so it's read from the document.
- **Look changes:**
  - Gobo blur is much stronger at the top of its range and smoother (a box blur).
  - Omni gobos stretch towards the edge and have no plain hole at the bulb.
  - Directional gobos are centred on the arrow.
  - Spotlight volumetrics have a dense core.
  - A light's bounce scales with its Brightness.
  - Lights that are off keep their bulb ring.
- **Tests:**
  - follow.test.mjs (rewritten: ⅔ height, token height, the menu's choices, cancel, link to another token, detach back, sheet moves, old target links, targets link)
  - spot-mock (targets via follow.js: live aim, drag preview, the menu, Detach)
  - gobo (grid, `preparePixels`: blur, wrap vs slide, saturation, contrast; Omni mean at the bulb; spin + drift stay within a copy; Omni stretch; the frame on the arrow; Brightness 4 on a slide)
  - light-config (Brightness ≥ 0, the reset button gone, the target's Linked To row)
  - bounce-mock (Brightness 0.25 halves, 0 none)
  - soft-pixi (ring kept when off)

## 0.28.1 (Panel kit 1.3)

- **Panel kit 1.3:** sections are about a third as far apart (4px, no extra margin, shorter titles). There's one control column at 45% for kit rows and Foundry's rows alike, and Foundry's tick boxes move from the far right into it.
- **INSTALL.md checklist:** two items added.
  - `styles/penumbra.css`: `.pn-section.pn-plain` margin `0 0 0.1rem` (was `0.1rem 0 0.2rem`); `.pn-section.pn-macro-section` margin-top `0.15rem` (was `0.5rem`).
  - Checked, nothing to change: no Penumbra rule overrides Foundry's row widths in the light sheet's sections. `addElevationSlider` takes its fields' flex from a core slider row, so it follows the kit's column. Brightness and Follow need nothing. Volumetrics' `.pv-row` (38%) is separate and stays.
- **Look change:** the light sheet is tighter (sections closer together; the top rows and the Macro row closer to them), and Foundry's rows line up with Penumbra's in one column.
- kit/ files match the fingerprints given (kit.js 86283a6e…, README.md 2d40415f…, INSTALL.md c3237b29…).

## 0.28.0 (Gobos on point lights; gobo spin and drift; volumetrics tinted by the gobo; presets fill the Macro slot)

- **Gobos on point lights** (gobo.js `installPointGobos`, `pointGoboValues`):
  - **Around** (default; a lantern or lampshade): the image is wrapped round the light, `copies` times round. Angle maps across the image and distance up it, one image height from the bulb to the light's edge.
    - It's plain right at the bulb, where the copies crowd together.
    - It uses a copy of the image without mipmaps (the angle's seam would otherwise pick the blurriest level along a line), and blurs with taps only.
  - **Flat** (an overhead lamp through a grille): the image `scale` squares wide, repeating, centred on the light.
  - Every PointLightSource shader gets the gobo (goboShaderFor; off unless the light has one, one uniform test per pixel). Point lights' uniforms are set in `_updateCommonUniforms` and at draw. Spot and Directional keep their own (their classes inject it already).
  - Flag changes re-initialise the light.
- **Spin and drift** (`spin` °/s, `drift` squares/s, `driftAngle`; all light types):
  - Each client moves the image from its own clock, with no updates while it moves. A PIXI ticker writes the moving lights' gobo uniforms each frame (`animate`).
  - Through a frame, the frame's axes turn round its middle and its centre slides, wrapped to one copy (`movedFrame`). Round a lamp, it turns by copies and runs outwards (`pnGoboMove`).
  - Drift needs a repeating image: a spotlight's needs Tile, and a single slide stays put.
  - New built-in image: **Mirror ball (dots)**.
- **Volumetrics tinted by the gobo:** the air takes the image's colours, with one texture read per pixel. Each frame Volumetrics copies the light's own gobo uniforms (image, map, spin, drift) from its illumination shader, with the light's square (`uGoboRect`). The GLSL is shared with the lights (projection.js `goboGlsl`: `pnGoboUv`, `pnGoboColour`).
- **Gobo sheet** (point lights too): Projection and Copies (point lights), Scale, Tile (spotlights), Spin, Drift, Drift Direction, Blur, Brightness, Strength. Rows that don't apply are dimmed.
- **Presets fill the Macro slot:**
  - A built-in's moving part is a Penumbra flag (sweep, motion, gobo spin or drift), and its `macro` names the example macro that switches it on and off. Applying the preset puts that macro in the light's Macro slot, creating it once in the "Penumbra" folder (`macros.exampleUuid`).
  - Siren → Siren sweep; Magic glow → Breathe; **Disco ball** → Gobo spin (now a spinning mirror-ball gobo instead of Foundry's Rainbow Swirl).
  - New: **Stained lantern** (point, stained glass round the light, Gobo spin) and **Forest canopy** (directional, drifting leaves, Gobo drift).
  - Candle, torch and campfire keep Foundry's flame and torch animations.
  - New example macros: Gobo spin, Gobo drift.
- **Look change:** the Disco ball preset looks different (spinning dots instead of a rainbow swirl); volumetrics through a gobo take its colours.
- Tests: gobo (point-light settings, dots image, spin and drift maths, a lantern's image twice round by angle in WebGL, plain at the bulb), presets.test.mjs (new: a built-in's macro created once and put in the slot; disco's gobo), light-config (order with point lights' Gobo section).

## 0.27.0 (Outdoor bounce; the trim-disc fade really applied; bulb size a diameter)

- **Outdoor bounce** (new; directional lights; world setting "Outdoor bounce", on by default): bright ground and lit wall faces spill a little light into the shade beside them, such as round a building's corner, or into a strip of shadow at the foot of a lit wall. It's an artist's fake, not a simulation.
  - **Field** (`geo.spillField`): seeds are lit ground (1) and lit wall faces (their strength, a cell in front of the face). Each cell takes the most of its neighbours' value × exp(−step / reach), in a chamfer pass forward and back, twice.
  - Walls are cells that hold and pass nothing, rasterised 4-connected so a diagonal wall doesn't leak.
  - Enclosed areas (known areas with weight ≥ 0.5) are zeroed, since their own bounce lights them. A 3 × 3 blur finishes it.
  - Reach 1.1 squares (e-folding), gain 0.45 × the light's Bounce Strength (`SPILL`).
  - **Lit faces** (`geo.litFaces`): faces turned to the light, sampled at 3 points × 2 heights (a little off the ground, and up to 15 ft). A sample counts as lit unless another wall stands between it and the light at that height. Strength = share lit × how tall the face is (15 ft full) × how squarely it faces the light.
  - **Drawing:** one more bounce light per directional light, over the scene rect, whose form texture is the field (3 texels per square, at most 384²). It's worked out when the form is baked, once per plan (about 70 ms at the largest), and held back while dragging like the rest of Bounce.
  - Soft Shadows' overlay is lifted by the field itself (a sprite, MAX blend, `_penumbraOverlay`), not evenly over the light's area as for other bounce lights.
  - Lights in the illumination layer take the brightest per point, so the spill over lit ground doesn't add.
- **0.23.1's "no hard circle" fix never applied in Foundry,** two ways:
  - In `bakeForm` a local `fade` shadowed the option.
  - bounce.js reused the entry's `fade` field for the directional halo (a boolean), overwriting the disc.
  - The disc is now `disc` everywhere. **This is the likely cause of the "persistent bright spots with curved edges"** reported against 0.25.0: trimmed areas ending in a hard arc.
  - New check: the form fades to nothing towards a trim disc's edge.
- **Bulb size is a diameter** (point lights and spotlights):
  - New flag `shadows.bulb` (diameter); an older `shadows.size` still reads as a radius, and its sheet shows it doubled (saving writes the diameter).
  - The world default is now `softShadows.bulbSize` (diameter, 0.5). A world that changed the old `lightSize` (a radius) gets it doubled once (`bulbMigrated`).
  - Built-in presets give diameters, and "Set as world default" writes `bulbSize`. Directional lights keep an angle (`size`, degrees, unchanged).
  - The ring and shadows look as before.
- **Look change:** outdoor shade next to bright ground and lit walls is a little lighter (turn "Outdoor bounce" off to compare); trimmed bounce areas now fade out instead of ending in a hard arc.
- Tests: bounce-geometry (spill fades, stops at walls, diagonal walls too, nothing in enclosed areas, faces spill; lit faces; trim-disc fade), bounce-mock (one scene-wide outdoor bounce light with its field, overlay texture, setting on/off), soft-pixi (diameter, old radius), entry and light-config (settings, fields).

## 0.26.0 (Live settings; bounce areas no longer creep; gobo blur softens dark lines; bulb rings redone; Follow + elevation slider)

From testing 0.25.0:
- **Live settings** (shared.js `installSettingsPreview`, `previewedSetting`, `liveSwitch`):
  - Volumetrics and Bounce settings apply as you change them in the settings window, before Save. Closing the window unsaved puts them back; Save keeps them as usual. Soft Shadows already previewed its own.
  - The Volumetrics and Bounce on/off switches no longer need a reload once the feature has started: off hides what it draws (Volumetrics) or removes the bounce lights. A feature that didn't start at load still needs a reload to start (its `requiresReload` stays).
- **Bounce brightening and stuck bright patches** (reported in a busy scene, not reproduced in the big test scene): 0.23.1's fill and merge could grow a half-open area outdoors through its gaps, and merges kept growing it as the light turned.
  - Fill and merge now apply only to clearly enclosed areas (weight ≥ 0.9, `FILL_MIN`).
  - Neither may grow an area by more than 1.35× (`GROW_MAX`).
  - New check in bounce-big: known areas don't creep as the light turns round. (0.25.0 passed it too in this scene, so the cause in the user's scene is a best guess.)
- **Gobo Blur left the dark lines sharp:** Brightness was applied after the blur, and a bright filter clamps, which re-sharpened the lines. Brightness is now applied per tap, before averaging (`pnGoboTap`), so dark lines blur like the colours do.
- **Bulb rings, redone:** one Graphics on the interface layer, in scene coordinates, for every point light. GM only, while the Lighting layer is active, redrawn at most once a frame. It no longer depends on the layout of each light's own display object (the likely reason it never showed).
- **Follow and the elevation slider:** dragging Elevation on a following light was jerky. Each hover or refresh of the token snapped the light back to its old offset, and each step wrote a new one.
  - The light now moves only when the token really moves.
  - The new offset is written once the hand moves stop (400 ms, without a sheet re-render).
  - A following light already keeps its height above the token, so raising the token raises it.
- **Look change:** half-open outdoor areas no longer get filled-in bounce; gobo lead lines blur with Blur; point lights show their ring on the Lighting layer.
- Tests: bounce-mock (settings window preview and back, live switch), bounce-big (no creep), follow (refresh without a move, one offset write), soft-pixi (rings on the interface layer, hidden off the Lighting layer).

## 0.25.0 (Follow for lights; gobos: shadows, blur, brightness to white, smoother, bounce tint; sheet order; fixes)

From testing 0.24.0:
- **Follow** (new, scripts/follow.js): point lights and spotlights (the lamp) follow a token, from a Follow row in Light Placement after Elevation.
  - Stored as `flags.penumbra.follow = { token, dx, dy, dz }`. A light starts on the token's centre, at its current height above the token.
  - It moves live on every client while the token is dragged or animates: the light's document is updated locally, then the GM saves where it stops (debounced, `penumbraFollow`). Quality drops meanwhile (interaction mode).
  - A drag preview is followed but not saved, and a cancelled drag puts it back.
  - **Moved by hand while following, it keeps following at the new offset** (a lantern beside a character). Spotlight targets keep their own Follow, which stops when moved by hand.
  - A token can be dropped on the row. If the token is deleted, the light stops following.
  - Directional lights and spotlight targets have no Follow row.
- **Sheet order:** Soft Shadows, Bounce, Gobo, then Macro, all at the end.
- **Gobo in shadows:** the gobo now colours only the lit part of the light. What a shadow lets through (Shadow Darkness under 1) stays plain light, so Brightness above 1 no longer shows in shadows, and the image no longer tints them.
  - Soft Shadows' mask patch defines `PENUMBRA_SOFT` and `penumbraLit(uv)`. The gobo's call at the end of main() reads it inside `#ifdef`, so it works whichever patch goes in first.
  - The projected-animation rename keeps the real vUvs in multi-argument calls.
- **Gobo Blur:** up to 0.4 did almost nothing. The image is blown up on screen, and a mip bias only acts on images drawn small. Blur is now a disc of 6 taps plus the centre, turned per pixel by a fixed noise so it reads smooth, with a radius of up to 6% of the image, plus a mip bias for images drawn small. `pnGoboFx.x` is now 0–1.
- **Gobo Brightness to white:** 0–4. Up to 1 it scales the light through the image. Past 1 it keeps scaling and washes towards white, reaching all white at 4.
- **Less jagged gobos:** the built-in stained glass and window panes are drawn at 512 px with anti-aliased lead and bars (leaves stay at 256; they're soft). Every gobo also gets a tiny blur (0.15% of the image) even at Blur 0, which takes off the stair-steps.
- **Gobo colour in bounce:** a light with a gobo bounces in the image's mean hue (brightest channel scaled to 1, mixed by Strength), so it shows at the Light end of Colour. `goboTint(doc)`; for custom images it's read from a 32 × 32 copy.
- **Bulb ring:** it was drawn under the light's icon, and the default bulb (0.25 squares) is smaller than the icon. It's now drawn on top.
- **Elevation slider:** now spans like core's slider rows (core's Elevation row is a narrow "slim" one; it now takes the flex of a slider row). The range is now -10 to 100 squares (-50 to 500 ft); halfway is still 5 squares.
- **Look change:** gobos no longer colour shadows; they're smoother, a touch soft even at Blur 0, and Blur is much stronger; bounce from a light with a gobo takes the image's hue.
- Tests: follow.test.mjs (new); gobo (brightness to white, shadows plain with either patch first, call order); light-config (order, Follow row).

## 0.24.0 (Gobo controls and order, Bounce without Customize, bulb ring, weighted elevation slider)

From the user's list:
- **Gobo section moved** to the end of the Basic tab, after Soft Shadows and just above Macro.
- **Gobo controls:**
  - **Scale** for spotlights too (`zoom`, ×: 1 fills the pool, 2 twice as big and cropped). Directional lights keep Scale in squares per copy (`scale`), so switching light types never mixes units. Its label was Size.
  - **Tile** (spotlights): repeat past the frame instead of one slide. Directional lights always tile.
  - **Blur**: a cheat. The gobo texture now has mipmaps, and Blur is a mip bias of up to 5 levels (`BLUR_LEVELS`), so it costs nothing per light. A single slide's edge softens with it. Custom images are resized to power-of-two sides so mipmaps and repeat work on every GPU.
  - **Brightness** (`gain`, 0–3): the light through the image, to make up for a dark gobo. The light's own Brightness stays under Light Appearance.
  - Shader: `pnGoboFx` (blur bias, gain). The defaults (Scale 1, no Tile, Blur 0, Brightness 1) look as before.
- **Bounce without Customize:** Strength, Colour and Lift are always shown. Blank uses the scene's value, or else the world's, shown greyed. A light's own value applies whenever given.
  - Old lights saved with Customize unticked keep ignoring the values they had stored (`override === false`). The sheet shows them blank, and a hidden field clears that state on the next save. The field menu's reset for `override` is gone.
- **Bulb ring:** every point light shows a dotted ring (white over a dark outline) at its Soft Shadows bulb size. It's always on, follows the sheet's live preview, and is hidden when soft shadows are off for that light. Spotlights, directional lights and Bounce's lights get none. `bulbRadiusOf(light)` in soft-shadows.js.
  - At the default bulb size (0.25 squares) the ring sits close to the light's icon.
- **Elevation slider:** Light Placement's Elevation gets a weighted slider (Nuke-style, `weightedScale` in light-config.js) beside core's box.
  - It runs from -10 to 40 grid squares (-50 to 200 ft on a 5 ft grid). 0 sits 15% of the way in, and halfway is 5 squares (25 ft), so half the travel covers 0–5 squares.
  - Steps are finer near 0 (0.5, then 1, then 5 units).
  - The box still takes any value; past either end the slider pins to that end. Targets get it too.
  - Built in Penumbra for now; it moves to the panel kit if a second module wants it (see the prompt for the UI chat).
- **Look change:** none by default. Gobos look as before until the new controls are moved; point lights show the ring.
- Tests: gobo (config, Scale frame, Brightness 0.5 halves, Blur mixes a checker's colours in WebGL), light-config (order, Bounce section, elevation slider), soft-pixi (bulb ring).

## 0.23.1 (Bounce: no stick through open doors, no hard circle, no jumping pillar wedges; dithered)

From testing the big test scene and the user's scene:
- **A thin stick of bounce out of an open door** at every rotation. `trimEscapes` now also cuts each view at the scene's doorways (open or closed), well past the jambs (`wallCuts(doorways, 3, 24)`): a view that grazed a jamb stayed joined at a point.
- **A hard circle of bounce** where an area was cut short by the trim disc. The form now fades out between 0.6× and 1× the disc's radius (`bakeForm({ fade })`).
- **The courtyard's bounce jumped between 65° and 66°.** An area is a sightline from one point, with a hard wedge behind every pillar; the courtyard had been found from six points, each with its wedge on a different side, and the light picked one or another as it turned.
  - Each area is filled in from up to four more points spread over it (`fillShadows`: its centre and halfway to its furthest corner each way), each trimmed the same way and added if about as enclosed.
  - A new area that mostly overlaps a known one (60% of the smaller, weights within 0.15) is merged into it (`addRegion`), so a room converges on one area.
  - New check in bounce-big.test.mjs: the directional light turned 1° at a time (40°–130°), each room's bounce area keeps its shape (0.23.0 failed it in the courtyard).
- **Dither:** the bounce adds a fixed per-pixel noise of about 1.5 8-bit steps (interleaved gradient noise) where it lights, so a dark wide gradient no longer breaks into contour bands.
- **Look change:** bounce fills a room evenly round pillars (no hard wedges); fades at the edge of a trimmed area; very slight grain in the bounce (invisible at normal zoom).
- **Test scene:** the 50 ft lamp moved off the courtyard pillar (it sat inside it).

## 0.23.0 (Bounce: steady in awkward scenes, deep-in occlusion, gentler defaults; a big test scene)

From testing a scene with angled walls, a grate, many doors and wall heights:
- **Bounce switched off at some rotations** (on at 75°, off at 60°). With the light coming through a grate, the only lit pieces were thin stripes starting at its gaps, and the view from there escaped through the gaps.
  - Each new area is now looked at from up to three points along its lit piece (`samplePoints`), and the most enclosed view is kept.
  - A known area that isn't clearly enclosed (weight < 0.9), often just another view reaching in, gets its own look from this piece too.
  - Lit areas are now cut at doorways whatever their state (`doorways`, from the scene's door walls), so a courtyard's own light isn't one piece with the light outside its open gate.
- **Enclosure is measured by angle, not length** (`wallShareWeight`): how much of the turn round the viewpoint is closed by walls within 16 squares, eased 0.85 → 0.97.
  - A view escaping through an open door is a narrow wedge whose long sides span almost no angle. By length they outweighed a whole cave, so the cave counted as open.
- **Escape wedges trimmed** (`trimEscapes`): what's seen through an open door or gap runs on as a long wedge. The view is cut to a disc of 4× the typical (angle-weighted median) distance to its closing walls, at most 1.1× the furthest. Light still spills a little way out of a doorway.
- **Deep in (second-level occlusion)** (`patchVisibility`, `FORM.deepMin` 0.35): each point of an area is lifted by how much of where the light lands is in sight from it, past the area's outline.
  - 5 points per patch, on a grid of at most 48 × 48 with a box blur, read back bilinearly into the baked form.
  - Round a corner or deep in an alcove, the lift falls to 0.35×.
- **Gentler defaults:** Strength 0.6 (was 1), Lift 0.3 (was 0.5).
- **Look change:** less bounce overall; dimmer in alcoves and round corners; no lift on open ground beside a few walls.
- **New test scene:** test/scenes/bounce-big.json (written by make-bounce-big.mjs), 72 × 48 squares.
  - Rooms: a cave with a grate, a closed door and an open door; a room turned 30°; an L-shaped room; a courtyard with a pillar; a slit hall with open ends; a room with a low (5 ft) side; a sealed room.
  - Outside: pillars and freestanding walls.
  - Lights: one directional light, one spotlight, and four point lamps, one 50 ft up.
  - test/bounce-big.test.mjs checks: the directional light turning a full circle in 5° steps never switches a room's bounce on or off while light gets in; the sealed room never bounces from outside light, and its own lamp's bounce stays inside; a lamp walked through the L room changes the bounce smoothly; the L room's far arm is mostly out of sight of the light; planning time per step. It also writes a contact sheet of renders.
  - test/scenes/bounce-big-macro.js builds the same scene in Foundry.

## 0.22.1 (Bounce: no leaks through closed doors, no lift on open ground)

From testing in a scene with angled walls, many doors and wall heights:
- **Bounce leaked out through closed doors.** Areas were found with a movement sweep, but door modules like Slow Doors keep a door's light-blocking panel as its own edge, and walls that block light but not movement were missed.
  - Now an area is what's in sight from a point past walls that stop light *or* movement: the move and light sweeps from the same point, intersected.
  - Light alone wasn't enough: it leaked out of windows, so a room with windows never counted as a room.
  - Areas are cut apart with the same two kinds of walls.
- **Open ground beside a few walls got strong bounce** (white wedges outside, with the directional light at some rotations). A sightline polygon's sides past a wall's corner are rays, open air, but they counted as wall, so such areas came out "enclosed".
  - Now only outline that actually lies on a wall counts (`enclosureWeight` with `walls`: segment midpoints within 2 px of a wall, bucketed on a 200 px grid), eased from 0.6 to 0.92.
  - Each bounce entry carries its `weight`.

## 0.22.0 (Bounce: how enclosed, not yes / no; cheaper while dragging)

- **Bounce: enclosure is a weight.** The room test is a movement sweep, a sightline polygon from a point in the light, so it depends on where it starts.
  - 0.15.2's yes / no flipped whole areas on and off as a light moved. 0.15.3's size cap left big caves dark. 0.21.3's uncapped sweep made any area with a sightline out to the scene's edge (a door into unwalled void) open, which is most dungeon maps.
  - Now each area gets a weight, `enclosureWeight`: the share of its sweep outline that's wall rather than the sweep's limit (40 squares again) or the scene's edge, eased from 0.6 to 0.92 wall. The lift is multiplied by it. Rooms, caves and courtyards are about 1; a cave with an open door is a little less, since a wedge of sightline escapes; open ground is 0.
  - Seen from a slightly different point, an area's bounce changes a little instead of switching on or off. Diagnose shows each area's `enclosed` weight.
- **Cheaper while dragging** (shared.js `markInteracting` / `isInteracting`, 350 ms after the last step):
  - Dragging a light sheet slider runs soft-shadow masks at ≤ 6 finite-height strips, ≤ 1024 texels and ≥ 2 px per texel, and Bounce waits until the drag stops.
  - Then the light is redrawn once at full quality and Bounce plans once (`penumbraInteractionEnd` hook).
  - Pausing mid-drag used to let a full Bounce replan (sweeps, lit areas) start, so the next step lagged behind it.
- **Look change:** bounce strength in partly open areas is now graded; big enclosed areas bounce again.

## 0.21.3 (no sheet lag; big caves bounce again)

- **Light sheet: no lag while dragging a slider.** Every step used to save the light, a server write that rebuilt the light and replanned Bounce on every client, so the canvas could trail the slider by half a second. Now dragging (or typing) changes the light on this client only: its local copy (`updateSource`) is rebuilt every 40 ms with no save. Releasing saves once (sent with `diff: false`, since the local copy already matches). Other clients see the change on release, and Bounce replans once then.
- **Bounce: enclosed areas have no size cap.** 0.15.3 capped each sweep at 40 squares and counted anything wider as open. That stopped the on/off flicker, but a big cave with its corridors through open doors never bounced. Now the movement sweep has no reach limit (the whole canvas), so it finds the whole connected area from any starting point. An area is enclosed unless it reaches the scene's edge: stable and uncapped. Sweeps are cached while walls stay put, and a big area simply gets a smaller lift, since lift follows how much of it is lit.
- **Look change:** large enclosed areas (caves, dungeon complexes) bounce again, gently.
- **Bounce diagnose** reports each area's `dim`.

## 0.21.2 (console noise)

- **No more 404 for `penumbra-presets/presets.json`:** a world without its own presets yet has no file. Penumbra now looks in the folder (File Browser) before fetching, so the browser doesn't log the miss.
- **No more "live change failed … does not exist in the EmbeddedCollection":** the light sheet's live saves skip a light that's gone (deleted, or a stand-in copy the sheet outlived).
- **No false update-storm warning while editing:** dragging a light sheet slider saves live many times a second. Those saves (`penumbraSheet`) aren't counted.
- **Bounce diagnose** prints one JSON line to copy, and each area now also reports `raw`, `toe`, `strength`, `patches` and `dim`.

## 0.21.1 (panel kit 1.2)

- **Panel kit 1.2:** one height for every box and select (22px; core's too, through `--input-height`) and one gap between rows (3px). From 1.1: titles a point larger and indented; labels in core's label colour, every word capitalised; (?) tooltips after 150 ms; one-row fieldsets (Tagger) not collapsible; `compact.pinFooter`. The `kit/` folder was replaced unchanged; it now also carries `INSTALL.md`.
- **Checklist items added (kit/INSTALL.md, Penumbra):**
  - `kit.compact.pinFooter(root)` in a compact sheet: Preview and Update always in view.
  - Layout: core's Name row now sits inside the Light type section, between the type row and Preset (`nestNameRow`; stale copies from earlier renders removed). A spotlight's target, which has no type section, keeps Name first.
  - The Macro row is now its own plain section (`pn-macro-section`), placed last after Soft Shadows, just above other modules' sections.
  - penumbra.css: `.pn-type-label` capitalised. New rules put the Name, Preset and Macro rows and the icon buttons at the kit's box height (`--pn-ctl-h`).
- **Already in place:** panel.js `createKit({ prefix: "pn", storeKey, i18n: { menuHint, menuError } })`, and `kit.installStyles()` in `init()`.

## 0.21.0 (Dim light boxes; Bounce out of experimental)

- **Spotlight: "Counts as" is now a Dim light checkbox,** off by default (`flags.penumbra.spot.dim`). On, the pool counts as dim light for the game's rules (vision, stealth, light-level automation such as 5e's lightly obscured), and Foundry also draws it a little darker. Old lights with "Pool light: Dim" still read as dim until the box is saved.
- **Bounce is out of experimental:** the "(experimental)" labels are gone, and the world toggle is on by default. Worlds that switched it off keep it off. Which kinds bounce by default is unchanged: directional lights and spotlights yes, point lights and tokens no.
- **Bounce: Dim light checkbox,** on by default (`flags.penumbra.bounce.dim`). The bounce area counts as dim light for the rules, because bounced light is indirect. An area fed by several lights is dim if any of them has the box on. Token lights count as on. Bounce lights are still drawn as bright (their shaders' `ratio` is forced to 1), so the look doesn't change; only what they count as does.

## 0.20.1 (Brightness on the sheet; "Counts as")

- **Brightness row** in Light Appearance, under Color Intensity. It stands in for core's Luminosity (Advanced tab): the light's basic brightness, until now buried. It has no field of its own, so the form saves core's field only. Moving it sets Luminosity as if typed, so the sheet previews and saves it live, and it follows Luminosity when that changes. Range −1 to 1.
- **Spotlight "Pool light" renamed "Counts as"** (Bright / Dim), with a hint saying it's for the game's rules only: vision, stealth, what tokens see. How bright the pool looks is Brightness and Color Intensity.

## 0.20.0 (live changes: api.live)

**`api.live(lights, changes, { duration })`** changes lights on every client for the moment, without saving them. It's for macro writers' one-off effects that motions don't cover: a spell flaring a lamp, a strobe, a colour flash. There's no database write, no undo history and no update hooks, so it doesn't set off a rebuild on every client.

- **What it takes:** `changes` has the same shape as a document update (`{ "config.alpha": 0.9 }`, `{ config: { color } }`, `{ "flags.penumbra.shadows.size": 2 }`, `{ x, y }`…). It's applied to each client's local copy of the light (`updateSource`), and the light is rebuilt. Every Foundry and Penumbra reader sees it.
- **Who it reaches:** the GM's call goes to everyone through the module socket (module.json `"socket": true`). Clients accept live changes only from a GM, and only for the scene they're on.
- **Rate cap:** each light sends at most one message per `LIVE_MS` (50 ms). Calls in between are merged and sent together with the latest values, and the GM's own screen changes at once.
- **Undoing it:** the value from before a field's first live change is remembered. `api.live.clear(lights)` puts it back everywhere, and `{ duration: ms }` clears by itself. A real save of a field (the sheet, an update) makes it the light's own again, so it isn't restored. Saving the sheet while a live change is showing saves what the sheet shows.
- **Lifetime:** live changes are gone on reload; they're only for the moment.
- **Other features:** they get a `penumbraLive` hook. Bounce doesn't replan for live changes, which keeps them cheap.
- **New example macro:** Flash. The light flares white with wide soft shadows for 0.4 s on every client.
- **New:** scripts/live.js and test/live.test.mjs (local apply, merged sends, GM-only receiving, clear, duration, a real save winning).

## 0.19.0 (motions: search, scan, pendulum, breathe)

**Motions** are Penumbra-only animation that runs on every client from one small flag and the client's own clock, like the spotlight sweep. Nothing is saved while a light moves, so there's no network traffic and every client sees the same thing. They're set in `flags.penumbra.motion.<type>`, with `null` meaning off.

- **search** (spotlights): the aim wanders smoothly around its target, like a guard scanning a yard. Params: `radius` (grid squares), `speed` (wanders per second, default 0.15). Sums of sines, so it's smooth and never repeats exactly. It works with token following.
- **scan** (spotlights): the beam swings back and forth across `arc`° at `speed`°/s, resting at each end.
- **pendulum** (point lights and spotlights): the lamp swings on a rope, and its soft shadows swing with it. The period comes from the rope's length with real physics, 2π√(L/g), using the scene's units (ft or m). Params: `length` (scene units), `swing`° (amplitude), `direction`° (0 = east), `ellipse` 0–1 (a line through to a circle). Point lights move in the light's data; spotlights move the lamp, so the beam pivots on its target.
- **breathe** (any light): bulb size (how soft the shadows are) and volumetric glow rise and fall together. Params: `period` (seconds), `depth` 0–1. Things Foundry's animations can't do.
- **Where it's applied:**
  - spot.js: lamp position and aim (`computeSpot` returns `lamp`); its sweep ticker also re-aims spotlights that have motions.
  - motion.js: point lights' position, plus a ticker that rebuilds other moving lights at the Quality motion pace. Lights that only breathe rebuild at most every 100 ms.
  - soft-shadows.js: bulb size × breathe. volumes.js: glow × breathe, per frame, which costs nothing extra.
- **API for macros:** `api.motion.start(light, type, params)`, `api.motion.stop(light, type?)`, `api.motion.toggle(light, type, params)`, `api.motion.of(light)`, `api.motion.types`, `api.motion.defaults`.
- **Example macros:** Search, Scan, Pendulum and Breathe (all toggles) join Siren sweep, Pulse and Aim at target. Make them with Install examples.
- **Presets** carry motions, and applying one starts them fresh. **Magic glow** now breathes instead of using Foundry's Pulse animation (look change).
- **Update-storm warning (GM):** a light saved 12 or more times in 2 s, for example by a macro animating it, gets one console warning per light and one notification per session, pointing at motions.
- **New:** scripts/motion.js and test/motion.test.mjs. spot-mock checks that a pendulum moves the lamp and a scan turns the aim.

## 0.18.1 (volumetrics: fake depth)

- **Volumetrics: fake depth, baked in and subtle.** Lit air has thickness, so the thin or faint parts of a volume now read a little denser than their 2D falloff says: a point light's outer ring, and a spotlight beam's edges, where its column of air is short.
- **The cheat:** v + DEPTH_BOOST × v × (1 − v) on the light's air value, which is two multiplies per pixel. 0 and 1 stay put and the middle rises most. Directional lights are unchanged.
- **Tuning:** `DEPTH_BOOST` = 0.6 in volume-shader.js, the one number to adjust once it's been seen in play.
- **Look change:** point and spotlight volumes are slightly fuller toward their edges.

## 0.18.0 (gobos: first version)

A light can shine through an image: a new **Gobo** section on spotlights and directional lights.

- **Directional light:** the image repeats over the scene, each copy **Size** grid squares across. Each copy is stretched along the light's direction by 1/sin(altitude), at most ×3, so a window's pattern lengthens as the light gets lower. The light only reaches the floor through openings, so every patch of light that comes through a window shows the pattern.
- **Spotlight:** one image across the pool, like a slide projector. It turns and stretches with the beam, and outside the image it's dark.
- **Images:**
  - Stained glass, Window panes and Leaves (dappled) are built in. They're drawn at start-up in a canvas, so there are no files to ship. They're seamless and identical on every client.
  - Custom image: any image Foundry can load, with a file picker. It's downsized past 1024 px into Penumbra's own copy, so Foundry's cached texture isn't touched.
- **Strength:** 0 has no effect; 1 gives the image's full colour and darkness.
- **Church light preset:** now uses the stained glass gobo (6 squares).
- **How it works:**
  - The image is multiplied into the light's output at the end of its shader (projection.js `injectGobo`), placed by an affine map from the light's real vUvs (`pnGoboA`, `pnGoboB`).
  - A tiled gobo uses the texture's REPEAT wrap; a single one is dark outside [0, 1].
  - It reads the real position, so it doesn't move with a projected animation.
  - It costs one texture read per pixel, and nothing when off.
- **Presets** now carry `gobo` (`FEATURE_FLAGS`, plus the field menu's preset paths).
- **New:** scripts/gobo.js and test/gobo.test.mjs (settings, seamless built-ins, placement, and WebGL: tiled repeats, single dark outside, real vUvs).
- **Not yet:** gobos on point lights, rotation and drift, tint in volumetrics, video. All are on the roadmap. (All but video: 0.28.0.)

## 0.17.0 (doors cheaper, Quality one step lower, elevated lights below the floor)

- **Doors opening and closing.** While a wall moves, every light near it used to redraw its whole mask every frame: every static wall's wedge, with its finite-height strips. Now:
  - **The static walls are drawn once** into a base texture per light. Each frame that texture is copied, and only the moving door is drawn on top. The result matches a full redraw exactly (a GPU test checks it texel for texel). The base texture is freed once the door stops.
  - **One moving-walls graph for all lights.** A door swinging in front of five lights was built five times per frame; now it's built once and shared.
- **Quality, every level one step cheaper:**

  | Level | Finite strips | Mask size | Mask density | Volumetrics |
  |---|---|---|---|---|
  | 5 | 20 (was 24) | 3072 (was 4096) | 1 texel/px | half resolution (was full) |
  | 4 | 16 (was 24) | 2048 (was 3072) | 2 (was 1) | unchanged |
  | 3 (Auto default) | 12 (was 16) | 1536 (was 2048) | 2 | quarter resolution (was half) |
  | 2 | 8 (was 12) | 1024 (was 1536) | 2 | 6 samples (was 8), 2 octaves (was 3) |
  | 1 | 6 (was 8) | 768 (was 1024) | 3 (was 2) | unchanged |

  Motion pacing also moves up one step.
- **Look change:** softer, blurrier penumbra edges and volumetrics at every level.
- **Elevated point lights below the floor:** they now work the same as above it (walls run down forever). A 50 ft light at −100 ft lights nothing.
- **The floor for a light on every level** is now the scene's lowest level, so the answer doesn't change with the level in view.
- **Diagnose:** `softShadows.diagnose(light)` accepts the light itself as well as its source. `perf()` counts `baseDraws`, `baseCopies` and `dynShared`.

## 0.16.0 (elevated point lights: a cheap 3D)

A point light is now a sphere of light around its bulb, and the floor gets only the part that reaches down to it.

- **The rule.** A light h above its floor, with radius R (dim) and Rb (bright), lights a disc of √(R² − h²) on the floor, bright out to √(Rb² − h²).
  - 50 ft dim, 150 ft up: lights nothing.
  - 50 ft dim, 30 ft up: a 40 ft disc, all dim (the 25 ft bright sphere doesn't reach the floor).
  - On the floor: unchanged.
- **The cheat.** There's no shader work. The light's data gets the floor radii instead of the sphere's (AmbientLight#_getLightSourceData). Everything downstream follows: its shape, Foundry's falloff, animations, Soft Shadows, Bounce, Volumetrics, and what counts as lit for vision. An elevated light gets cheaper, not dearer. The falloff in between stays Foundry's (by floor distance), which is close enough.
- **The floor.** The bottom of the light's level: the lowest of its listed levels, or else the level in view, or else 0. A light at or below that bottom is unchanged.
- **Which lights.** Only point lights placed by the GM. Spotlights and directional lights already have their own 3D, darkness sources are skipped, and token lights are left alone (carried at the token's own height).
- **No new input:** Light Radius on the sheet now means the sphere's radius.
- **Look change:** existing lights set above their floor now light less of it, or nothing.
- **New:** scripts/elevated.js and test/elevated.test.mjs.

## 0.15.4 (spotlight shadows shrunk toward the lamp)

From testing: after moving a spotlight so its pool got long (steep tilt), its wall shadows appeared as a copy shrunk toward the lamp. Dark shapes sat in front of the walls, inside the beam. Point and directional lights were fine.

- **Cause (most likely).** A spotlight's radius has to reach the far end of its pool, so a long pool at a steep tilt needs a radius larger than the canvas's diagonal. Foundry caps a light's sweep at that diagonal (`canvas.dimensions.maxR`). That left the light's mesh and Penumbra's mask maths using two different radii. The shadow copy matched the walls scaled about the lamp by about 0.75.
- **Fix.** A spotlight's radius is capped at maxR. Nothing is lost: from a lamp on the canvas, maxR already reaches every corner of it.
- **Diagnose:** `softShadows.diagnose(light)` now also reports `sweepRadius` (the sweep's own radius) and `maxR`, next to `radius`. If they differ, the scales disagree.

## 0.15.3 (Bounce areas no longer flip on and off)

From testing in a cave scene: a small spotlight move made Bounce light up the whole cave and its corridors (grey), then drop it again.

- **Cause.** Bounce decides whether an area is enclosed with one movement sweep (reach 40 squares) from a point in the light. A long area closes when swept from its middle and stays open when swept from an end. So the same cave came out enclosed or open depending on where the light happened to fall.
- **Fix: same answer from anywhere.** An area now counts as enclosed only if the sweep closes **and** its widest span fits the reach. Then every sweep inside it closes, so every light position gets the same answer. Larger connected areas (a cave plus corridors through open doors, wider than 40 squares) count as open: no bounce, steadily.
- **Slivers.** A steep spotlight cut into thin strips by rough walls found no area at all (each strip was under the size limit), then a whole room once a strip grew. Strips now count (limit 1/64 of a square, biggest first). Their light is weighed by how much lands, so a sliver gives a little bounce, not none, then a lot.
- **Look change:** areas wider than 40 squares stop bouncing, even when their walls close.
- **Visualize:** "Not softened" now names its reason (the light is off, bulb size 0, no radius, or an error), instead of one catch-all.

## 0.15.2 (panel kit)
- **The light panel's look and behaviour moved into a shared panel kit** (`kit/kit.js` + `kit/README.md`), to be vendored into Slow Doors and Heightmaps too. In it: the section builders (`kit.ui`, still exported as `sectionUI`), (?) tooltips, remembered collapsing, whole-sheet tightening (`kit.compact`), the field menu's plumbing (`kit.menu`: open / attach / copy / paste, `setFieldValue`) and the CSS (`kitCss(prefix)`, injected at init per prefix, so two modules with different kit versions never clash). Penumbra's instance is `scripts/panel.js` (prefix "pn"); `styles/penumbra.css` keeps only Penumbra's own pieces. No visible change, except that labels no longer show a help cursor (their tooltips moved to the (?) in 0.15.0). Still in Penumbra until a second panel needs them: live editing / Preview / revert on close, and Penumbra's own menu items.
- **Visualize:** "Soft shadows OFF" just under the light's dot (queued since 0.13.4).
- Test: light-config (kit styles injected; sections lay out and collapse as before).

## 0.15.1 (from testing: bright scenes too shadowy, bright lines with Soft Shadows off)
- **Shadows follow the scene's darkness.** The overlay darkened a light's shadows by its full shadow darkness whatever the scene's Darkness Level, so in a bright scene (0.15) a lamp's shadow went far darker than the daylight around it (and Bounce's areas, which carry their lights' darkness, darker still). Now a light's overlay darkness is its shadow darkness × the scene's darkness level (`overlayDarkness`), except directional lights (the daylight itself: full darkness). Bounce areas use the same value. At darkness 1 nothing changes.
- **No bright line along hard shadows (Soft Shadows off).** An unsoftened light counts as fully lit inside its shape in the overlay; the overlay is coarser than the screen and smoothed, so that fill bled past the light's hard edge into its shadow, a bright line where the shadow wasn't darkened. It's drawn inset by ¾ of an overlay texel now (`insetPolygon`, ClipperOffset).
- Test: soft-pixi (darkness 0.15: a lamp's shadow 15% as dark).

## 0.15.0 (from testing: bounce all or nothing, padding, sheet tooltips)
- **Bounce weighs how much light lands, not just where.** A room was lifted by its lit share of floor, and Lift gave every room any light touched at least that much: nudging a spotlight so a sliver of its faint beam edge crossed into a room lit the whole room up. Now each light gives `intensityAt(x, y)` (0–1): a spotlight its beam in JS (`spotIntensity`, the shader's penumbraSpot; `_penumbraIntensityAt` on the source; tested against the shader), lamps and token lights 1 in their bright radius and 0.5 in the dim ring, fading over its last 15%; directional lights 1. `geo.litEnergy` samples each lit piece on a half-square grid (≤ ~1500 samples a piece) and sums area × intensity: that's the lit share now. Lift fades in with it, in full once `TOE_FULL` (15%) of the area is fully lit. The sky share (open) stays geometric. Look change: rooms that only catch a beam's edge get little or no bounce; small lit patches lift less.
- **Bounce stops at the scene's edge** (its shape is clipped to the scene rect too, so no bounce light in the padding).
- **Bounce off takes effect at once:** a light that feeds a bounce replans on any update of it (it was only when it was on, or its bounce flags were in the change), and a light's preview (the sheet's live preview, a drag) is the one counted even when it says off (the light it previews was used instead).
- **Sheet tooltips on the (?) only:** labels no longer carry tooltips; each (?) icon carries its own (`helpIcon`, `helpOf`; core hints moved onto the icon too).
- Tests: bounce-geometry (litEnergy; a faint sliver gives next to nothing; Lift fades in), bounce-mock (preview off wins; inside the scene; Lift scaled), spot-shader (JS spotIntensity = the shader within 0.002), light-config (tooltips only on icons).

## 0.14.1 (from testing 0.14.0: shadows moved when an animation was switched on)
- Soft Shadows patches the light's base shader classes before the spotlight wraps them, so the projection's rewrite saw the mask's `penumbraVisibility(vUvs)` call and renamed it too: the shadows were read at the animation's projected position (rotated and shifted with the pool frame). The rewrite now puts any Penumbra call back on the real position (`penumbra…(pnUvs)` / `bounce…(pnUvs)` → `(vUvs)`), whichever order the patches ran in.
- Test: projection (patches injected earlier keep the real vUvs).

## 0.14.0 (projected animations)
- **Foundry's light animations follow spotlights and directional lights** (`projection.js`). Every animation draws in the light's square (vUvs), which for a spotlight is centred below the lamp (the pool is off to one side) and for a directional light spans the scene. Now, in Foundry's own fragment source (before Penumbra's other patches), every vUvs after its declaration is renamed to `pnUvs`, a global set at the start of main() by an affine map (`pnProjA`, `pnProjB`; `pnProjOn` 0 = unchanged). Penumbra's own additions (the spot's cone, Soft Shadows' mask, Bounce) are injected afterwards and still read the real vUvs. On only while the light has an animation.
  - Spotlight: the pool (outer cone on the floor) maps to the animation's disc, aligned with the beam (`poolFrame`: the oval's middle, half length along the beam, half width across). The pattern grows, stretches and moves with the pool.
  - Directional: a disc of `PATTERN_SQUARES` (8) grid squares round the light's arrow, turned with its direction. Its base light is flat (bright = dim, attenuation 0), so the light itself doesn't change past the disc; an animation that fades with distance from its centre will fade out past it (to check).
- **Visualize:** "Soft shadows OFF" (was "Soft shadows off for this light"), drawn just under the light's dot, above its elevation label (the old spot was covered by labels and outlines).
- Tests: projection.test.mjs (source rewrite, the map, the pool frame, the rewritten shader rendered in WebGL), spot-mock (no animation: off; animated: the pool's middle is the animation's centre), directional-mock (centred on the arrow, 8 squares).

## 0.13.4 (from testing: a straight edge across a spotlight's beam)
- **Cause (Visualize showed it):** the edge was the directional light's patch through room D's window, showing in Soft Shadows' overlay. A directional light's potential covers the scene, so a roofed room counts as missing its light; a softened spotlight lighting the room counted as only darkness × potential × visibility of light (R), so the room stayed partly "missing light" outside the directional light's patch, and that patch's edge showed through the beam. With the spotlight's soft shadows off it counts as fully lit inside its shape, so the edge vanished.
- **Now** a softened light's R is its visibility × smoothstep(0, 0.3, potential): where it reaches, a point counts as lit (as an unsoftened light's shape does), fading in over the low end of its potential so there's no hard edge where its reach ends. G (darkness × potential) is unchanged, so a light's own shadows look the same. Look change: inside any softened light's reach, other lights' shadows (a directional light's, a roofed room) no longer darken it.
- **Visualize:** the "Soft shadows off for this light" note sat under the light's elevation label, which hid "off"; it's drawn lower now.
- Test: soft-pixi (lit = 1 in the overlay).

## 0.13.3 (from testing 0.13.2: Strength stopped at 1, Lift did nothing)
- 0.13.2 clamped the lift at 1 (min(1, Strength × …)), and the drawn bounce was lift × cap: past about Strength 1.3 everything sat at the clamp, so neither Strength nor Lift changed anything. Now the lift is unclamped (Strength × (Lift + (1 − Lift) × raw), 0 … ~2) and drawn through a soft ceiling, `geo.drawnShare(lift, cap) = min(0.95, cap × 2v / (v + 1))`: lift 1 gives the cap, more keeps adding, ever less, towards twice the cap; never past 0.95 of full light (`DRAWN_MAX`). The shader's form ceiling follows (`bounceCap` = the cap, or the drawn lift × glowHigh, up to DRAWN_MAX).
- Look change: the default (Strength 1, Lift 0.5) is a little brighter (a 1/3-lit room: 0.48 of full light instead of 0.40); Strength 2 / Lift 1 reaches 0.8.
- Tests: bounce-geometry (no flat top: more Strength always adds, Lift matters at Strength 2, never past DRAWN_MAX), bounce-mock (drawn = drawnShare).

## 0.13.2 (from testing: Strength barely did anything)
- **Strength scales the bounce directly.** It used to sit inside the lift maths, before Lift (the floor: lift + (1 − lift) × raw), so with Lift 0.5 it only moved the top half, and `min(1, …)` saturated it. Now each light's lift = min(1, Strength × (Lift + (1 − Lift) × raw)), raw worked out at strength 1; merged areas use the strongest Strength among their lights. 0.5 is half the bounce, 2 twice (up to the light's cap). Look change: the default (1) is unchanged; other values now differ a lot more.
- Test: bounce-geometry (0.5 halves, 2 doubles up to full, 0 none).

## 0.13.1 (adaptive strips for finite shadows)
- The soft edge is exact (a disc-coverage formula per texel, only inside the penumbra wedges), so smaller bulbs already cost less: there are no blur steps. The one fixed cost was finite shadows (walls below the light, hanging walls, and the rare light right at a wall), whose disc area was integrated in 24 strips per texel whatever the edge's size. Now the strips follow the edge: about one per texel of its width on the mask (the bulb's image through the wall, `2R · max(1, dp/dl)`, stretched by how much taller the light is than the wall, up to ×8), from 4 up to the Quality cap (`finiteSteps`: 8 / 12 / 16 / 24 / 24, uniform `uMaxSteps`; unset = 24). A narrow edge can't show finer steps than its texels.
- Test: soft-shader runs every finite-shadow scene again at 8 strips against the CPU reference (24): worst texel off by under 0.03, mean ≤ 0.0005.

## 0.13.0 (optimizations; "sun" retired; directional lights stop at the scene's edge)
Naming: "sun" is no longer used for Penumbra's lights. It's "directional light" (or just "light" where any kind applies) in the interface, code and these notes from here on. Old notes below keep their wording; data keys from the standalone Sun module (`penumbra-sun`, `flags.penumbra.sun`) stay for the migration.
- **Bounce form baked into a texture.** The wall darkening and the glow near the light patch were worked out per pixel, per layer, every frame (up to 24 walls and 4 patches in a loop). Now `geo.bakeForm` computes them once per bounce light on the CPU into a small texture over its bounding square (4 texels per grid square, 16–128 a side, smoothed): R = form ÷ 2, G = the halo's fade near walls. The shader reads one texel; the cap is applied there (`bounceCap`). Re-baked only when the area, its patches or the light's position change. Uniform arrays (`bounceWalls`, `bouncePatches`, `bounceFormReach`) are gone.
- **Cheaper halo.** 8 mask reads per pixel (4 at the inner radius, 4 diagonal at the outer, weighted 0.6) instead of 16, and only at Quality 3+.
- **Halo follows the mask on events, not every frame.** Soft Shadows calls `softHooks.onMaskDrawn(source)` after it draws a mask; Bounce re-syncs the halo of the bounce lights fed by that directional light then (pans, zooms, walls moving, orbit steps). The per-frame ticker is gone.
- **Half-resolution shadow masks at Quality 1–3** (`maskTexel: 2` in the quality table; `stableMaskRect` takes a minimum texel size). A quarter of the texels to draw and keep; the edges are soft anyway.
- **Bounce paced for orbiting directional lights.** An orbiting light's re-inits replan at `orbitBounceMs` (4 s at Quality 1 down to 1 s at 5) instead of the bounce pace; any other change (a light moved) still replans at the usual pace (`schedule(gap)`: a faster request replaces a slower one).
- **Directional lights stop at the scene's edge.** Their light and parallel lit area already stopped at the scene rect, but Soft Shadows' overlay potential was flat over the whole mask (which follows the view), so the padding got the light's shadows (streaks, darkening). The potential (`flat-scene`) now discards outside the scene rect (`uSceneUv` from `_penumbraPotentialUniforms`): the padding looks like Foundry's usual padding.
- **Cleanup:** removed the unused colour-sharing with the directional light (`sunShare`, `bounceSunOn`/`SunAlpha`/`SunDark`, `FORM.sunKeep`), the lift-only branch of the compose shader, leftovers of bounce lights' soft shadows; renamed `sunLitArea` → `directionalLitArea`, `sunnyRooms` → `litRooms`, bounce kind "sun" → "directional", `b.sun` → `b.dirSource`, diagnose `sunShare` → `litShare`. Test scene layout key `sun` → `directional`.
- Tests: bounce-geometry (baked form = formAt at texel centres, halo wall fade), bounce-mock (one texture read, no loops, 8 halo reads; form texture shared by layers and kept; halo off at Quality 2; halo follows only its own light's mask redraws; orbit pacing), soft-geometry (minimum texel size), soft-pixi (mask texel 1 or 2), directional-mock (potential stops at the scene's edge).

## 0.12.1 (from testing 0.12.0)
- **Bounce from a spotlight: the room outside the beam came out brighter than inside it.** The shadow overlay darkens by G − R (missing light). A spotlight's potential (G) only covers its beam, so inside the beam its shadow darkened the bounce (G = potential, R = lift) and outside it nothing did. A sun's flat potential covers everything, so its bounce rooms were even. Now a bounce light also writes its feeding lights' shadow darkness as G over its whole area (`_penumbraFeeds()`, `b.feed` / merged `feeds`; only lights that are softened), so a room is darkened evenly, as with the sun. Look change: bounce from spot and point lights is a little darker outside their beam / range.
- Tests: soft-pixi (a bounce area outside its light's range gets that light's darkness, lifted by its share), bounce-mock (each bounce light knows its feeding lights).

## 0.12.0 (from testing: doors still slow with Bounce on; performance first)
- **Bounce lights are diffuse now: no wall sweep, no Soft Shadows mask.** Each was a full Soft Shadows light (room-sized mask, a bulb the size of the sun patch) whose shadows redrew whenever walls nearby moved, and was composed into the shadow overlay with the per-pixel form. Now a bounce light fills its part of the area (clipped to it; it wraps round corners, as bounced light does) with `walls: false`, so walls moving cost it nothing. In the shadow overlay it's a flat lift over its area (`static penumbraLiftOnly` + `_penumbraLift()`, drawn with the unsoftened lights; no shader). Look change: no soft fade of the bounce round inside corners of L-shaped areas, and the overlay lift has no wall darkening (the lighting itself keeps it).
- **Generic "walls moving".** Besides wall hooks and Slow Doors' hook, Soft Shadows now reports when it last saw an edge move or appear (`softHooks.edgesMovedAt`, from the moving-edge tracker), so any module that changes edges in place makes Bounce wait. Bounce plans nothing until the walls have been still for 300 ms.
- **Only the areas that changed are replaced.** Bounce lights are keyed by their area's shape (`polySig` of room + part), not by index: after a door stops, rooms it didn't change keep their lights (no new sources, no lighting refresh unless something was added or removed). Wall changes no longer force a full rebuild. A sun or light re-initializing without moving keeps its parts too.
- **Walls exactly in line with a light** (fixes light wrapping through the corner they close): Foundry's sweep leaves an edge-on wall out (no hard shadow), but a bulb with width gets a soft one. `lightEdges` adds level edges in range that lie on the light's line beyond their ends (`inLineWith`, 0.5 px).
- Tests: bounce-mock (no walls / no mask, lift-only; edge motion via Soft Shadows defers planning; a door replaces only its areas' lights; an unmoved sun keeps its parts), soft-heights (edge-on wall added, only then), soft-pixi (a lift-only light lifts the overlay by its share).

## 0.11.4 (from testing: doors choppy with Bounce on)
- Confirmed by the user: with Bounce off, doors (the sci-fi door too) were smooth. Each frame of a door's animation (Slow Doors' hook, wall updates) made Bounce forget its areas and rebuild in full at the Quality pace: new sweeps, every bounce light destroyed and re-made, each new one a full lighting refresh.
- Now: walls moving → the bounce lights stay as they are (no rebuilds, light re-inits ignored too) until the walls have been still for 300 ms (`WALLS_SETTLE_MS`), then the areas are worked out again once.
- Test: bounce-mock (a sliding door: same lights and areas while it moves, worked out again once still).

## 0.11.3 (from testing 0.11.2)
- **Dark border still there with directional lights, none with spotlights.** The difference: only a softened sun's bounce shared its colour with the sun's (0.11.1's max-share, before that the fade); a spotlight's bounce never did, and looked right. Foundry's colour layer (screen blend, colour intensity, luminosity) doesn't add up the simple way the share assumed. Now no layer of a bounce light fades or shares by the sun; the sun's mask only feeds the halo. (`geo.sunShare` and the shader path stay, unused: bounceSunOn is always 0.)
- Test: bounce-mock (no layer fades by the sun; the mask still reaches the shaders for the halo).

## 0.11.2 (from testing 0.11.1)
- **Still a dark border round the sun patch** (thinner). Second cause: the bounce light's **background** layer was treated like its colour (shared / faded by the sun's mask), but Foundry takes the brightest light per point there, as in the illumination: in the penumbra neither the sun's background (partly shadowed) nor the faded bounce reached full, a dark band. The background layer now keeps the bounce's full lift (and the halo) like the brightness; only the coloration (which Foundry adds / screens) shares with the sun's.
- Test: bounce-mock (background: full lift, halo, no sun share).

## 0.11.1 (from testing 0.10.3)
- **Dark line between the sun patch and the bounce** (worse with Strength up). Cause: the bounce's colour faded by the sun's mask (× (1 − 0.8 × sun)) while the sun's own colour only rises as 1 − darkness × (1 − sun), and the shadow overlay stays flat until the sun passes the bounce: in the outer penumbra the sum dipped below both. Now the bounce's colour adds only what the sun's colour doesn't already give there: sun + bounce = max(sun + 0.2 × bounce, bounce) (`geo.sunShare` mirrors the shader; tests check it never dips, and that the old fade did).
- **Halo round the sun patch** (brightness only, softened suns): the bounce rises near the patch by drawn lift × 0.8 × how much sun its mask shows in two rings of 8 taps (0.4 and 0.8 squares) around the point, so the glow follows the patch's real shape; faded within a square of the area's walls (sun beyond them mustn't leak in); capped at 0.8 of full light (0.5 for dim sources). `FORM.haloGain / haloReach / haloCapBright / haloCapDim`.
- `softHooks.maskOf` now also gives the light's shadow darkness (Bounce matches the sun's real penumbra).

## 0.11.0 (moving edges: Slow Doors and any other)
Reported from Slow Doors: a 3 s door animation took ~6 s and was choppy with a directional light and a spotlight (any moving edge made every light rebuild its whole wall graph, hulls and mask every frame; a directional light's graph is every wall in the scene, and the throwaway caches churned the shared LRU).
- **Moving edges, generically** (not keyed on any module's ids): an edge added or moved in the last 500 ms (`MOVING_MS`) counts as moving; the canvas's edges when it's drawn start static; an edge that stays put folds back into the static walls (one rebuild). `edge.heightBounds` alone doesn't make an edge moving (that convention is unchanged).
- **Static / moving split per light:** the static walls' cache is kept while its edges stay the same (a cheap key of the edges themselves + heights + a wall epoch bumped on wall create / update / delete, so flag-only height changes still rebuild). Moving edges get a small graph of their own per light (and its own hull for far lights), rebuilt as they move, drawn as a second additive wedge pass after the static mask, never put in the shared cache (so they can't evict static entries).
- **Unchanged masks kept:** a light re-initialized with nothing that affects its mask changed (a lighting refresh with the same walls, a tile turning) keeps its drawn mask (no redraw).
- **Never trail:** mask drawing per frame has a 6 ms budget; past it the remaining lights draw next frame from their latest state (states in between dropped).
- **Spotlights cost more** because their detection shape (where tokens count as lit) is a union of 9 of Foundry's sweeps, redone at every re-aim and every moving-edge frame. Now kept while the hard shape is the same, and at most every 100 ms otherwise (the last state always computed shortly after).
- **Timing:** `diagnose().perf` / `api.softShadows.perf()` (`perf(true)` resets): per light (updates/s, avg / last / max mask ms, shape ms, walls, moving walls, mask size), per kind (point, spot, directional, bounce, token), wall cache hits / misses per second, static builds and average build ms, moving-wall builds, masks drawn / kept unchanged / deferred per second, detection sweeps skipped.
- **Handshake:** `game.modules.get("penumbra").api.handlesMovingEdges = true` (from init), so door modules can drop any throttling they do for Penumbra.
- Tests: soft-heights (moving-edge rules), soft-pixi (an unchanged re-initialize keeps the mask; finite count includes moving walls).

## 0.10.3 (from testing 0.10.2)
- **Bounce was far too bright** (shade brighter than the sun patch itself). Causes: its colour layer was added at full colour intensity × 3 (COLOR_BOOST), and the glow went up to ×1.3, with the lift reaching full light.
  - **Cap:** the lift as drawn is the planned lift (0–1) × a cap, a share of full light: `FORM.capBright` 0.6 (sun, a bright spotlight pool), `FORM.capDim` 0.35 (a dim pool, lamps and torches, mostly dim light). Glow included, it never passes the cap (shader `bounceFormReach.z`). A merged area takes its brightest light's cap.
  - **Colour:** at the lights' own colour intensity (their Intensity / alpha; the brightest in a merged area), no boost.
  - **Glow:** ×0.85 far from a patch to ×1.1 at its edge (was 0.75–1.3). Wall occlusion unchanged.
  - **The source a touch brighter:** the bounce's colour now keeps 20 % inside the sun patch (`FORM.sunKeep`; was faded out entirely), so the patch itself glows a little with the bounce.
  - The look changes (dimmer bounce everywhere); Strength / Lift scale within the cap.
- Tests: bounce-geometry (the cap), bounce-mock (drawn lift = lift × cap, colour at the light's intensity, the shader's cap, the overlay potential).

## 0.10.2
- Bounce's floor colour no longer falls back to `Scene#background` (a deprecated shim in v14 that logs a warning) when the level has no background image; it reads the level's only. Test: bounce-mock fails on any read of it.

## 0.10.1 (from testing 0.10.0)
- **Fix: the whole map going white with a spotlight (or directional light) in an open scene.** Bounce took the open map for one enclosed room: Foundry's movement sweep can stop at the canvas's outer edge (in the padding) rather than the scene's, and only edges lying exactly on the scene's edge counted as open. Now any part of an area's outline on or beyond the scene's edge counts as open ground. It showed only for some target positions because the area is found from a point in the lit pool, and from some points the sweep reached its radius limit (open) instead.
- Test: bounce-geometry (a sweep stopped by the canvas's outer edge isn't enclosed).

## 0.10.0 (field menu)
- **Right-click any row of the light sheet** (label or control; Penumbra's and Foundry's fields, the Volumetrics tab too) for that field's menu (`field-menu.js`). Shift + right-click: the browser's own menu. Labels' tooltips say so.
  - A greyed line: where the value comes from (this light's own / the default / the preset last applied).
  - **Reset to previous value (x):** as when the sheet opened; with Preview off its red mark goes.
  - **Reset to default value (x):** Penumbra's fields with a scene / world default go blank (the default, shown in the box); other Penumbra fields their built-in default (spotlight, directional, volumetrics, bounce: the scene's / world's look); Foundry's fields Foundry's own default.
  - **Reset to preset value (x)** / **Update preset "name" with this value** (the preset last applied; built-ins can't be updated; position, name, target and the like aren't part of a preset).
  - **Set as world default:** bulb size / angular size, shadow darkness, bounce strength / lift / colour, any volumetrics look value.
  - **Copy value / Paste value** (this client, between sheets; same kind of field).
  - **Apply to selected lights (n):** this field only; spotlight / directional settings only to lights of that kind.
  - Greyed when there's nothing to do (already at that value, no preset, nothing selected…).
- **Right-click a section heading:** reset the whole section to its previous or default values.
- Everything goes through the field (set, then input + change), so live writing, Preview and red marks behave as for typing.
- Decided: Penumbra doesn't follow Foundry's Light Source Animation setting (its own toggles stay separate).
- Tests: light-config (menu on a row; previous / default / preset resets; built-in not updatable; Preview off red mark cleared; your preset updated; world default; copy / paste; section heading).

## 0.9.0 (decluttering, presets, macros)
- **One Quality setting** (`general.quality`, this client): Auto (default) follows Foundry's Performance Mode (Low → 2, Medium → 3, High → 4, Maximum → 5), or a fixed level 1–5. One table (`QUALITY_LEVELS` in shared.js) drives everything:

  | Level | Soft mask cap | Volumetrics (res / beam samples / noise) | Bounce rebuild | Orbit step / min ms | Motion (sweep) ms |
  |---|---|---|---|---|---|
  | 1 Lowest | 1024 | ¼ / 4 / 2 | 400 ms | 2° / 500 | 100 |
  | 2 Low | 1536 | ¼ / 8 / 3 | 250 | 1° / 250 | 66 |
  | 3 Medium | 2048 | ½ / 8 / 3 | 160 | 0.5° / 100 | 33 |
  | 4 High | 3072 | ½ / 16 / 3 | 110 | 0.25° / 50 | 16 |
  | 5 Highest | 4096 | full / 16 / 3 | 70 | 0.1° / 16 | every frame |

  Replaces `softShadows.quality`, `volumes.quality`, `directional.updateStep` / `updateInterval`. Changes announced with the `penumbraQuality` hook (also when Foundry's Performance Mode changes).
- **One Debug mode** (`general.debug`, this client) replaces the five per-feature ones (`penumbraDebug` hook).
- Removed: `softShadows.defaultOn` (soft shadows are always on by default; a light's sheet says On / Off), `volumes.strength` (the default look and each light's brightness cover it), Bounce **Saturation** everywhere (the boosted colour at its middle strength; Colour slider only). Kept: Compact light panel.
- Bounce sheet: **Customize** (was "Own look"); without it the three sliders are hidden, not just dimmed.
- Settings window: Quality, Debug and the light panel's settings under one General heading.
- **Light presets** (`presets.js`): a Preset row under Light type. Built-ins: Candle, Torch, Campfire, Magic glow, Siren (spotlight with a sweep), Disco ball, Church light (directional). Choosing one applies it at once: the light's type (converting it), all of Foundry's settings (from Foundry's defaults, so nothing is left over; radii of built-ins in grid squares), walls / vision, and Penumbra's (soft shadows, spotlight beam and sweep, directional altitude / orbit, volumetrics, bounce, macro; replaced, not merged). Never position, elevation, rotation, name or target. Spotlights and directional lights keep their own radius. `flags.penumbra.preset` remembers the last one applied.
  - Your presets: save (current light, by name), delete, import / export JSON. Stored in `Data/penumbra-presets/presets.json` (outside the module: survives updates, every world); needs upload permission (GM).
- **Macro slot** (`macros.js`): a Macro row under Preset. Drop a macro (`flags.penumbra.macro` = uuid), ▶ runs it with `scope.light`. Examples button creates three in a "Penumbra" macro folder: **Siren sweep** (toggles the beam sweeping), **Pulse** (Foundry's Pulse animation on / back to what it was), **Aim at target** (a spotlight aims at and follows your targeted token). From the hotbar they act on the selected lights.
- **Spotlight sweep** (`flags.penumbra.spot.sweep = { speed °/s, epoch }`): the beam turns round the light at its target's distance, on every client from the flag and its own clock (no document writes while it turns), re-aimed at the Quality level's motion pace. The target marker stays where it is.
- API: `api.presets` (builtins, list, capture, apply), `api.macros` (run, installExamples, examples).
- Tests: entry (settings list), migration (removed settings not copied), volume-pixi (general quality levels), light-config (Customize hides, presets row, Torch applied, saving to the Data file, macro drop and run), spot-mock (sweep).

### To test in Foundry (reminder)
- **Foundry's animations and Advanced settings with Penumbra's lights:** each animation type on a spotlight and a directional light (and with soft shadows on); darkness activation range, priority, negative (a negative directional light is drawn as an ordinary light), luminosity / saturation / contrast / shadows. Bounce and volumetrics don't follow an animation's flicker (bounce lift is steady; idea: volumetrics flickering with torch / flame).
- Presets: each built-in on a point light; Siren on a point light (converts to a spotlight and sweeps); save / delete / import / export as GM.
- Macro slot: drop, run, examples; hotbar use with lights selected.
- Quality: Auto with each Performance Mode; levels 1–5.

## 0.8.0 (Bounce: wall occlusion, glow near the patch)
- Each bounce light now has a **form** instead of an even lift (no new inputs; constants in `geo.FORM`):
  - **Wall occlusion:** within 1 grid square of the area's walls the bounce falls off, up to 35 % at a wall's foot; a corner gets two walls' worth (~58 %).
  - **Glow:** brighter near where the light lands (up to ×1.3 at a patch's edge), dimmer far from it (×0.75), over half the area's reach (2–8 grid squares). Never past full light (lift × form ≤ 1).
- Patches are circles (centroid, disc of the same area) of each lit piece, weighted by share × bounce (`geo.patchCircles`); a merged area keeps the 4 strongest from all its lights. Walls are the area's outline, collinear runs joined, the 24 longest (`geo.roomEdges`).
- In the shaders: `bounceForm(vUvs, lift)` (uniform arrays `bounceWalls[24]`, `bouncePatches[4]`, `bounceFormReach`), in every layer; the Soft Shadows overlay potential uses the same form, so lifted shadows match the lifted light. Uniforms are cached per source (`formFor`) and only rebuilt when its area, patches or position change.
- `geo.formAt` mirrors the shader for tests. Tests: bounce-geometry (edges, patches, occlusion / glow / cap, merged patches), bounce-mock (uniforms reach the shaders and the overlay).

## 0.7.1 (from testing 0.7.0)
- **Bounce colour, faked:** the floor's colour was far too subtle (real floors are dull). `bounceTint` now keeps only the floor's hue, at saturation √(floor's saturation) × Saturation (a dull stone floor still tints clearly; 2–3 gives the pure hue), faded out on near-grey floors, at full value. The colour layer's boost 2.5 → 3.
- **Colour slider:** "Floor colour" is now **Colour**, with **Light** and **Floor** written at either end of the slider (`sectionUI.range(..., { ends })`).
- **Toe → Lift** (labels only; the flag / setting key stays `toe`).
- **Volumetrics not drawing (reported, cause not found yet):** a drawing error is now logged once to the console and shown to the GM instead of failing silently; a light with bad settings is skipped instead of stopping every light. `api.volumes.diagnose()` now lists every light with volumetrics flags (stored flags, whether it uses defaults, what it resolves to), the world / scene looks, Default on and whether drawing failed.

## 0.7.0 (world → scene → light defaults)
- **Bounce:**
  - **World** (module settings): which kinds bounce by default: **Directional lights bounce** (on), **Spotlights bounce** (on), **Point lights bounce** (off), Token lights bounce (off); and the look (Strength, Toe, Floor colour, Saturation).
  - **Scene** (Scene config → Penumbra, in the darkness tab): each kind World / On / Off, and each look value (blank = the world's, shown greyed). Stored in `flags.penumbra.bounce.{directional, spot, point, tokens, strength, toe, floorBlend, saturation}`, saved by core's Save.
  - **Light:** the sheet's Bounce row is now **Default (on/off) / On / Off** (`bounce.mode`; old `on: true/false` reads as On/Off). **Own look** (`bounce.override`) unlocks the light's own sliders; without it they show the scene's / world's values, locked and not saved.
  - Changed from 0.6.0: a light's slider values count only with Own look ticked; spotlights now bounce by default (point lights don't), unless the world or scene says otherwise.
- **Volumetrics:**
  - **Use defaults** on the tab (`volumes.useDefaults`; a light with no look of its own uses defaults): drawn with the scene's default look (`flags.penumbra.volumesLook`), else the world's (setting `volumes.look`, hidden), else the built-in one. Only Enabled stays the light's own. The rows show the defaults, dimmed and locked.
  - **Save as world default** / **Save as scene default** on the tab (when not using defaults) store that light's look. Scene config → Penumbra shows whether the scene has its own look, with a button to drop it.
  - Changed from 0.6.0: a light whose only setting was Enabled now uses the defaults (the built-in look until a default is saved, so it looks the same until then); a light with any look values of its own keeps them.
- **Notices** when Shift+Alt+S (soft shadows) or Shift+Alt+V (volumetrics) is pressed, so a client that turned them off by accident knows.
- New `scripts/scene-config.js` (the Scene config section; features build their own parts).
- Tests: bounce-mock (kind defaults, scene kinds / look, Own look), light-config (Bounce section, scene config section), volume-pixi (defaults resolution, Use defaults, save as world / scene default, scene clear, toggle notice), entry (new settings, scene hook).

## 0.6.0 (Bounce from every light)
- **Emitters:** every light that bounces, from `canvas.effects.lightSources` (so token lights and dragged copies are included; Bounce's own and global light skipped): directional lights (the sun model as before), spotlights (their pool), point lights, each with its Bounce ticked; and token lights when the world's **Token lights bounce** is on (`bounce.tokens`, off by default). A lamp's or torch's lit area is its hard shape (Foundry's walls; `softHooks.hardShapeOf`, since Soft Shadows widens the drawn shape), its dim ring counting half. Only walls near a lamp cut its lit area (bbox filter).
- **One bounce light per area:** whole-area entries from every light are merged (`mergeByRoom`): raw lifts combine as 1 − Π(1 − raw), the highest toe, the tint weighted by each light's share. (A sun without soft shadows still gives one light per shaded part, unmerged.)
- **Cheap while lights move:** areas have ids; a bounce light whose area is unchanged is kept and only its numbers (lift, tint) change: no new sweep, no new soft-shadow mask. New bounce lights (and a refresh of lighting) only when the set of lit areas changes (a light reaches a new room) or walls change. Rebuild throttle follows Soft Shadows' quality: 330 / 160 / 80 ms.
- **Slow Doors:** `Hooks.callAll("slowDoors.edgesChanged")` (to be fired by Slow Doors while a door slides) makes Bounce look at the walls again at that pace.
- **World defaults** (module settings): Strength, Toe, Floor colour, Saturation, used by token lights and by any value a light doesn't set (`bounceFlags` = world defaults, then the light's own non-blank values). The full world → scene → light override pattern comes next.
- Sheet: the Bounce section on point and spotlight sheets too.
- `diagnose()`: `lights` (each emitter, its kind, its areas) and `areas` (lift, tint, floor, which lights feed it).
- Tests: bounce-mock (a lamp merging with the sun in room A, more lift, same light kept as it moves; the lamp alone; a token torch only with the world setting, kept as it walks; the sun moving keeps the same lights), bounce-geometry (merge maths).

## 0.5.6 (from testing 0.5.5)
- **Ranges recentred on the look that worked** (Strength 1, Toe 0.5): Strength 0–2, Toe 0–1, defaults 1 and 0.5 (the middle of each).
- **Courtyards lifted too fast:** sun that lands in an area over its walls (open to the sky) loses `SKY_LOSS` = half its bounce (it escapes upwards); sun through openings (a roofed room) keeps it all. "Open" = the share of the area's sun missing from the lit area with every wall full height (`litWalled`: Directional's parallel shape with all light walls). Test scene: courtyard open 1.0, rooms 0; both now need about Strength 3 to wash out (the courtyard needed half what the rooms did).
- **Floor colour / Saturation still barely showed:** the bounce's brightness layer itself is now tinted (`bounceTint` in the illumination shader: output.rgb × tint), not only Foundry's colour layer. Floor read more robustly: the viewed level's background (else the scene's initial level's, else the scene's shim); `diagnose().floor` says whether it was sampled, and why not (`error`); `diagnose()` rooms show `openToSky`.

## 0.5.5 (from testing 0.5.4)
- **Dark lines between shade and sun at higher Strength:** Foundry takes the brightest light per point for brightness (illumination), so a bounce fading out as the sun fades in dipped to "half and half → half" mid-penumbra. Per layer now (`setLift`): brightness lifts the whole area, sun and penumbra included, no fade (max with the sun: no doubling either); colour (coloration, background), which Foundry adds up, fades where the sun is (no double tint in the sun patch; smooth when added).
- **Floor colour / Saturation barely showed:** the tint is in the colour layer, which was scaled by the lift too (~0.2). The colour layers now get min(1, 2.5 × lift) (`COLOR_BOOST`), and the bounce light's colour intensity (alpha) is 1 (was 0.8).

## 0.5.4 (from testing 0.5.3)
- **Dark circles around bounce areas** (the courtyard's; earlier "circles at low shadow darkness"): Soft Shadows' overlay darkens by "light that would reach but doesn't" (G − R). A bounce light's potential (its lift) covered its whole circle, outside its area too; where it outweighed the sun's (high Strength, or a sun with low shadow darkness) that showed as dark rounds. Overlay potentials can now be lift-only (`#define PENUMBRA_LIFT_ONLY` in the potential's GLSL: G = R): a bounce light only ever lifts the overlay, never darkens it.
- **Hard lines where bounce met the sun:** bounce was clipped to the geometric sun edge, while a big angular size (10°) fades the sun over a long way. Now, when the sun is softened, each enclosed area gets ONE bounce light over the whole area, and its shaders fade it by the sun's own Soft Shadows mask (`bounceShade(vUvs)` = 1 − the sun's visibility; `softHooks.maskOf(source)` gives the mask texture and rect, followed every frame since the sun's mask follows the view): bounce meets the sun's penumbra smoothly and the sun patch isn't lit twice. Sun not softened: one light per shaded part, clipped (as 0.5.2: hard edges like the sun's).
- New GLSL compiled on WebGL (headless Chromium): the bounce layers (GLSL 1 and 3) and the lift-only compose shader.

## 0.5.3 (Slow Doors 1.22+ doorway edges)
- **The convention** (Slow Doors' side, an Edge property, no API): while an Ascend, Descend, Garage or Iris door moves (and above an open doorway), Slow Doors adds light-only Edges carrying `edge.heightBounds = { bottom, top }` (absolute elevations, scene units; top Infinity = as tall as the wall behind). `edge.object` is the door's Wall. They're kept out of every Foundry sweep, so Penumbra picks them up from the level's edges itself.
- **Soft Shadows:** `wallBounds(edge, floor)` uses the edge's own heights first (an open top takes the wall's own top, Wall Height flags or the default wall height; the previous body is `docWallBounds`). `isOpenDoor` is false for them (they belong to an open door but aren't its edge). `lightEdges` adds every one in the light's range when its edges came from the light's polygon; a light with no height only those as tall as their wall (bottom at the floor, open top: the rest let light through like an open door); `edgesToSegments` applies the same filter (for edges from the level). So a rising door lets light under it (botA), a sinking one has a finite top (topA).
- **Directional:** they're left out of the parallel hard shape (`collectSegments`), not full-height walls; Soft Shadows' mask draws their finite shadows.
- **Bounce** gets them for free: it reads walls from the level's edges with Soft Shadows' wallBounds, so a half-open rising door lets sun in under it (a band from its bottom's shadow), and the wall above an open doorway shades as it should.
- Without Slow Doors nothing changes (no edge has heightBounds).
- Tests: `soft-heights` (wallBounds with / without a default wall height and with Wall Height flags, isOpenDoor, which doorway edges lightEdges adds for a light with and without a height, edgesToSegments' botA / topA).

## 0.5.2 (from testing 0.5.0 / 0.5.1)
- **Bounce no longer lifts the sun patch** (the glass room came out twice as bright): each enclosed area's shaded parts (area minus sun, `pieces(difference)`) each get their own bounce light, clipped to that part; the sun patch keeps only its own light. An area that's all sun (the glass room) gets none.
- **Courtyards count; windows aren't needed any more.** Where the sun lands is worked out with wall heights (`sunLitArea`: Directional's parallel lit area for walls reaching the sky, minus each lower wall's shadow band, height ÷ tan(altitude) long; heights from Soft Shadows through `softHooks.wallBounds`, so Wall Height and the default wall height apply). That lit area is cut at every wall that stops movement and each piece looked up in a movement sweep from inside it (`sunnyRooms`); a sweep that closes (not reaching its 40-square limit or the scene's edge) is an enclosed area. Sweeps only depend on walls, so they're kept until walls / scene / level change. Walls from `canvas.edges` (the viewed level), open doors passing.
- **Controls:** Strength 0–5 (lift still capped at the light's own brightness); **Floor colour** 0–1 (0 the light's colour, 1 the floor's hue under the sun; replaces Tint); **Saturation** 0–3 (of the floor's hue: 0 grey, 1 as is, more stronger); **Toe** 0–0.5 (lift = toe + (1 − toe) × lift: raises the darkest bounce). Coloration alpha 0.8 (was 0.5) so the tint shows.
- **Bounce kept while dragging the sun:** built from the dragged copy (core hides the light itself meanwhile); rebuilt when the copy goes.
- **Walls always stop bounce lights fully** (`_penumbraSoftOverrides() → { darkness: 1 }`, read by Soft Shadows' lightConfig): with a low shadow darkness they lit through walls.
- **Soft Shadows: angular size up to 20°** (world default and the sheet).
- **Pasting lights: libWrapper error** ("getSnappedPoint … did not chain"): the drag-snapping wrapper now always calls core first, then refines.
- `api.bounce.diagnose()`: per light, its enclosed areas (grid position, size, sun share, lift, floor and tint colours, shaded parts).

## 0.5.1 (from testing 0.5.0)
- Bounce (and the Bounce test macro) read `CONST.EDGE_SENSE_TYPES` (v14's name) instead of `CONST.WALL_SENSE_TYPES`, which logged a deprecation warning on every rebuild. The mock test fails on any read of the old name.

## 0.5.0 (Bounce, experimental: the even lift)
- **New feature `bounce`** (bounce.js, bounce-geometry.js): sunlight that comes in through a window or open door lifts the room it lands in. World toggle **Bounce light (experimental)** (`bounce.enabled`, off by default, reloads); client `bounce.debug` draws each room (blue), its sun patch (yellow) and the bounce light's centre, and logs rebuilds. Per directional light: **Bounce** section under Directional (`flags.penumbra.bounce = { on, strength, tint }`; strength 0–2, default 1; tint floor / light), live / Preview / revert like the other sections.
- **How:** directional lights keep their lit area (`source._penumbraLit`, the parallel shape before Soft Shadows replaces it). Openings = walls on the viewed level that let light through but not movement (windows) and open doors, not parallel to the light, with sun on both sides. The room behind each = Foundry's movement sweep (`CONFIG.Canvas.polygonBackends.move`, 40 squares) from just inside it: windows stop it, open doors don't (spill: the part of the corridor seen from the window). Openings into the same room merge (glass wall). A sweep that runs into its limit along more than 10 % of its outline is outdoors: skipped. Lift = strength × min(1, 2 × sun share of the room) × (0.35 + 0.65 × floor luminance); tint = the light's colour through the floor's hue (brightness normalised, 60 % saturation) sampled under the sun patch from the scene background (loaded once into a 1024 px buffer).
- **Drawn as** one client-side light source per room (`penumbra.bounce.<light>.<n>`, a PointLightSource subclass): centred on the sun patch, bright = dim = reaching the whole room, attenuation 0, shape clipped to the room; its three layer shaders scaled by `bounceLift`; softened by Soft Shadows with a bulb the size of the patch (fades round corners); its Soft Shadows overlay potential = its lift (so the sun's shadow overlay lifts by the same share). It's a real light source: counts for vision.
- **When:** rebuilt (throttled to 200 ms) when a directional light re-initializes (moves, orbits, sheet edits), walls change, the canvas is drawn; nothing per frame. Off: no hooks doing work, no section.
- `api.bounce.diagnose()` (rooms, lift, sun share, floor and tint colours, openings), `api.bounce.refresh()`.
- Tests: `bounce-geometry` (on the Bounce test scene: rooms A–E bounce, courtyard and outdoors don't; slit < window < glass; open door spills, closed doesn't; red floor tints red), `bounce-mock` (sources built, clipped, lift in shaders, rebuilt on orbit / walls / flags, cleared on tear-down), light-config (section). **Not yet run in Foundry.**
- Known limits: one bounce light per room from one point (a long sunlit strip reads as one glow); "the room" is what the patch's point sees: round an L's corner it's cut on a line, softened by Soft Shadows only if it's on; an open door to outdoors makes the room count as outdoors.

## 0.4.4 (Bounce test scene)
- **`test/scenes/`:** the layout bounce light is built and judged against, shared by Foundry and the headless tests. `bounce-test.json` (rooms, windows, doors, wall heights, sun, what each room should show), `bounce-test.webp` (floor image: coloured floors and a red rug for floor-tint, labels; `make-bounce-test.py` redraws it), `bounce-test-macro.js` (paste into a Script macro, run as GM: builds the scene, walls and sun).
- One row of rooms with windows on their south walls facing open ground, a sun from the south at 35°: A window room (red rug), B big hall with a slit window, C glass south wall (blue tiles), D L-shaped room (sun in one arm), E room with an open door to a dark corridor, F courtyard open to the sky. Room walls carry Wall Height flags of 1000 ft (roofed: sun only through windows, whatever the Default wall height), courtyard walls 10 ft.
- Not part of the module's running code (nothing loads it).

## 0.4.3 (from testing 0.4.2)
- **A followed token being dragged (ruler preview): the spotlight flickered between token and preview.** The real token keeps refreshing where it stands (hover, state) while its preview moves, and both pulled the target. While a token has a drag preview (`draggedTokens`), only the preview counts; the real token takes over again when the preview goes (drop: its movement animation).
- **Radius circle and "10 ft" label while dragging a spotlight / directional light / target.** The report from `api.debugDrag()` showed the drag copy draws them as children of the light itself (a Graphics and a container with a PreciseText), not in its controls, where 0.3.x hid things. carrier.js now hides every direct child of a carrier light except its controls, field (already hidden), our marker and core's tooltip (`light.tooltip` / PreciseText); put back when the light becomes ordinary.
- **Directional lights: the tooltip shows the altitude** (`35°`) instead of the elevation (meaningless here, and shown relative to the viewed level: "-20 ft" on level 2). Wraps `AmbientLight#_getTooltipText`; the marker updates the tooltip's text when it redraws (Q / E, sheet).
- **All levels checkbox removed** from the Directional section: core's Levels row already does it (any light can be on several levels; empty = every level), and the checkbox bypassed the sheet's Preview and moved the light to the viewed level when unticked. New directional lights still start on every level.
- **Number boxes line up:** units sit in a fixed column (`--pn-unit-w`, wide enough for "grid"), empty when there's none; core's number boxes in the light sheet (range-pickers, x / y / elevation) stop short by the same amount. ("°/min" is a little wider than the column.)

## 0.4.2 (from testing 0.4.1)
- **Spotlight still flickered while its target was dragged, with soft shadows off** (so 0.4.1's mask fix wasn't the whole story). Two causes in Spot itself, both fixed (not yet confirmed in Foundry):
  - **Re-aim a frame late.** A dragged target's refresh queued the re-aim for the ticker; the canvas applies render flags (where the refresh hook runs) and then perception before that, so the light's source was rebuilt after that frame's lighting refresh and lighting caught up a frame later, every frame. Refresh hooks (dragged target, moving followed token) now re-aim at once (`reaimFor(id, true)`), inside the render-flag pass, so perception applies in the same frame. Refreshes without a move (hover, state) no longer re-aim.
  - **Radius changing every frame.** The light's radius covered the pool exactly, so it changed with every step of the target and the light's geometry was rebuilt each time. Now `steadyRadius`: kept while it covers the pool and isn't over twice what's needed, else needed × 1.25 rounded up to half a grid square. Looks the same (the beam shader works in radius units; the light is clipped to its pool).
- If it still flickers: turn on Spotlights' debug setting, drag the target, and send the console's "reshape" lines.

## 0.4.1 (from testing 0.4.0)
- **Light sheet error** ("wrapper for AmbientLightConfig#_initializePreview did not chain", then "Cannot read properties of null (reading 'parent')"), since 0.3.4. Skipping core's _initializePreview left `this._preview` null, and core's _prepareContext reads it (model, parent). Now, for GMs, the sheet's preview *is* the light's own document, and core's preview steps (_createPreview, _previewChanges, _resetPreview, _destroyPreview) do nothing while it is: they'd edit the real document locally or destroy the real light. Registered as libWrapper MIXED wrappers (`wrapPath(path, fn, onMissing, type)`), which may skip core.
- **Spotlight shadows flickering / jumping while its target is dragged** (since 0.2.0, when spotlights got soft shadows). A spotlight's shadow mask covers its pool's bounding box, which moves and resizes every frame as the target moves: the mask's texels landed on different world positions (and a different texel size) each frame and the texture was resized each frame, so shadow edges shimmered and jumped. Masks now sit on a stable texel grid (`stableMaskRect`, soft-geometry.js): texel size in steps (1, 1.25, 1.5, 1.75 × 2ⁿ px, kept while it still suits), corner snapped to that grid, texture sides rounded up to multiples of 64. Helps every moving light (and directional lights when panning) the same way. Masks are a little larger than asked; `api.softShadows.maskRect(source)` gives the real rect.

## 0.4.0 (Volumetrics merged, directional lights on all levels)
- **Directional lights light every level.** New directional lights are created with an empty `levels` list (core's `includedInLevel` treats an empty list as every level). The Directional section gets an **All levels** checkbox (shown when the scene has levels): off = only the level being viewed (`[canvas.level.id]`). If creating with `levels: []` throws, it retries without. **Not yet checked in Foundry:** whether v14 re-draws an all-levels light against the new level's walls when you switch the viewed level.
- **Volumetrics is part of Penumbra** (feature `volumes`, files `volumes.js`, `volume-geometry.js`, `volume-shader.js`, taken over from penumbra-volumes 0.5.0). Same world master toggle as the others (`volumes.enabled`, reload); the old module's client switch becomes `volumes.thisClient`; `strength`, `quality`, `debug` (client), `daylight`, `defaultOn` (world); keybinding Shift+Alt+V (`volumesToggle`). Tab **Volumetrics** in the light sheet (GM only, not on spotlight targets).
- **Flags:** `flags.penumbra.volumes`; the standalone `flags["penumbra-volumes"].volume` is still read (`readFlag`). Migration (`migrateVolumes`, world setting `migrationVolumes`, runs once for the GM at ready) copies scene flags and the world / client settings across. `module.json` lists penumbra-volumes as a conflict: disable it.
- **Spotlights / Directional off:** their lights get point-light volumes (`kindOf` checks `shared.running`, a Set penumbra.js fills with the started features, so features still don't import each other). Spotlight targets never get a volume.
- **Preview switch:** the light sheet fires `penumbraSheetPreview(doc, on)`; while off, Volumetrics draws the saved values instead of the sheet's.
- **Invisible elements skipped:** an element (rays, mist, motes, fan) or glow whose brightness × overall brightness is below 0.01 (`INVISIBLE`) is sent to the shader as 0, which skips its noise work. Exactly 0 always did; a whole light at 0 has no mesh at all.
- Tests: `volume-geometry`, `volume-render`, `volume-pixi` (51 checks) in run-all.sh.

## 0.3.5 (from testing 0.3.4)
- **Shadow darkness 0 still cast dark shadows.** Darkness only scaled the scene overlay; the light's own mask still took all of its light out of its shadows. Now the light lets (1 − darkness) of itself through: `mix(1, visibility, darkness)` in the light shaders (injectMask), the darkness carried in `penumbraEnabled` (= 2 − darkness; 1 = fully dark, so older shaders without it behave as before). 0 = no shadows (the light passes walls), 1 = none of it in its shadows. Note: the world default (0.85) now lets 15 % of a light into its shadows, including behind full-height walls within its radius; set 1 for solid shadows.
- **Type switches keep what a light was.** Spotlight → Point / Directional keeps the beam and the target's place relative to the light (and what it followed) in `flags.penumbra.spotKept`; back to Spotlight restores them (and doesn't raise the light). Directional → other keeps altitude and orbit in `flags.penumbra.directionalKept`.
- **Units right after the box** (no gap): sliders + number box + unit, and number + unit, are one control spanning the row (grid is now label | control).
- **Notes under the Spotlight / Directional sections removed.**
- **Tighter rows, like the Volumetrics tab:** 2 px between rows, 26 px controls (`--input-height`), label column 38 %.

## 0.3.4 (from testing 0.3.3)
- **Moving a light with its sheet open, and its target, live.** v14's `PlaceableConfig` has its own preview (option `preview`, default on; `_initializePreview` / `_previewChanges` / `_resetPreview`, found in the v14 type definitions, `fvtt-types` 14.366): while a sheet is open it draws a copy of the light and hides the real one, so the real light couldn't be dragged and the copy didn't re-aim when its target moved (only Update did). Since the sheet now writes every change to the light itself, core's preview is switched off for GMs (`AmbientLightConfig.DEFAULT_OPTIONS.preview = false`, and `_initializePreview` skipped): the real light stays on the canvas, draggable, and re-aims live as its target is dragged. Our Preview switch and revert-on-close replace core's.
- **Levels no longer shows as changed** when Preview is turned off: list values (the levels multi-select) are compared as sets; `<select multiple>` read as a list; parts inside Foundry's form elements (multi-select, range-picker…) aren't treated as fields of their own.
- **Changed fields:** the value boxes, menus and checkboxes are outlined, sliders aren't.
- **Slider + number box, linked** (like Volumes): every slider in Penumbra's sections (spot cone / penumbra / dropoff / falloff, directional altitude) and Soft Shadows' size / darkness (blank = the default, shown as the box's placeholder, the slider resting there). The number box carries the field's name (it saves); the slider only drives it. Core's own fields are core's (its range-pickers already have both). Fields with no natural range (spot range, orbit speed, day length) stay number boxes.

## 0.3.3 (light sheet layout and Preview)
- **Toolbar icons ~40 % bigger** (in the scene controls only; the SVGs also fill more of their box).
- **Sheet order, like a core light:** everything in the Basic tab: **Light type** (a plain row: no legend, not collapsible) first, then **Name** (moved up from wherever core puts it), core's rows, then the type's own section (Spotlight / Directional / a target's Follow) **after Light Appearance** (the fieldset holding `config.color`, else one whose legend says "Appearance"), Soft Shadows last. Inside the tab, so a re-render of the Basic part rebuilds them from the document (their fields save live, so nothing is lost). Replaces 0.3.0's siblings-of-the-tab layout and its `:has()` rule.
- **Fields a type ignores are hidden** (not dimmed): a spotlight's radius, emission angle, rotation, attenuation; a directional light's radius, emission angle, elevation, attenuation; a fieldset left empty goes too.
- **Every field applies live** (not just position and the Penumbra fields): written as it changes (`render: false`, option `penumbraSheet`, sliders / typing at most every 120 ms).
- **Preview switch** beside the submit button, on each time the sheet opens. Off: the light goes back to how it was when the sheet opened, and the fields changed since are outlined red; editing while off only marks. On: the sheet's values are written back. **Closing without saving puts the light back** (only the fields the sheet changed); saving keeps them. Changes made elsewhere while the sheet is open (dragging the light or its target on the canvas, Q / E, another user) become part of the starting point, so they're never undone by the sheet. A type switch is a committed change (new starting point). Soft Shadows' own sheet preview follows the switch (`softShadows.setSheetPreview`). Fields with no stored value (a flag never set) start from what the sheet shows, so "Default" isn't a change.
- Moving a light, or a spotlight's target, on the canvas with the sheet open: the light updates live as before; the sheet shows the new position after the move (core re-renders it).

## 0.3.2 (from testing 0.3.1)
- **Shadows and light height.** Asked: shouldn't every shadow change with the light's height? For a wall with no top (core's walls are as tall as the sky) the true shadow on the floor doesn't depend on the light's height at all: every ray towards the floor behind it hits the wall, whatever the angle, so the footprint and its penumbra are a plan-view matter (bulb size and distances), which is what Penumbra draws. Height matters only once walls have tops (Wall Height), and those already change with it. So: new world setting **Default wall height** (`softShadows.wallHeight`, scene units, 0 = endless as now, previewed live in the settings window): walls with no top of their own get one this high above their bottom (or the light's floor), and then every wall's shadow shortens as the light rises (wall 10, light 20: a shadow as long as the wall is far; light 100: a ninth of that). Drawing only: vision / token lighting still use Foundry's walls (full height unless Wall Height says otherwise). In `wallBounds(edge, floor)` (raw bounds now `rawWallBounds`); diagnose shows "+ default height".
- **Markers at 75 % opacity** (`MARK_ALPHA`, carrier.js).
- **The whole spotlight beam grabs the light:** `grab` can be `{ radius, polygon }` (world coordinates); the hit area maps the pointer to the world and tests the beam (plus a small circle at the light).
- **Own toolbar icons:** `icons/spot.svg` (a beam) and `icons/directional.svg` (an arrow under the sky), as CSS masks in the text colour (`.penumbra-icon-spot`, `.penumbra-icon-directional`), on the Lighting tools and the sheet's type buttons and legends.
- **Radius circle while dragging:** the radius field is now hidden with `renderable = false` too (core sets `visible` again on the drag preview). Converting a light to Spotlight / Directional sets a small placeholder radius and keeps its own in `flags.penumbra.pointRadius`; back to Point restores it (the 60 ft circle reappearing on a spotlight came from the light's old radius). If a circle still shows while dragging: `game.modules.get("penumbra").api.debugDrag()`, then drag: logs the preview's display tree.
- **Finer drag snapping:** client setting **Light snapping while dragging** (`lightConfig.dragSnap`): fine (default, `getSnappedPoint` resolution 2), finer (4), as core, or free; Shift still drags freely. Wraps `LightingLayer#getSnappedPoint`.

## 0.3.1 (from testing 0.3.0)
- **No circle, resize handle or "10 ft" ruler** on spotlights, targets and directional lights: carrier.js now hides everything in `light.controls` except the move handle at the centre (the handle nearest the light's position), with `renderable = false` as well as `visible = false` so core showing them again on hover / selection doesn't bring them back. If no handle sits at the centre (unexpected markup) the controls are left alone rather than hide the only way to drag the light. Put back when the light becomes ordinary.
- **Spotlight icon:** a beam (pie slice) instead of a triangle: tip at the light, its far side an arc facing the target. Same shape in the click-drag placement preview.
- **Following a token, fixed:**
  - the target's crosshair now moves with the token live (drawn at the live position until the move is saved), not just the light;
  - the GM saves the target's position when the token's animation settles (from the token's refreshes, debounced) and on `updateToken`; a token's drag preview pulls the target live but isn't saved, and a cancelled token drag puts it back;
  - while you drag the target yourself, token moves don't pull it (that tug-of-war made the light jump about); dropping it somewhere by hand **stops it following** (notification), so it stays where you put it. Our own saves are marked `penumbraSnap` so they don't count as a hand move.

## 0.3.0 (first round of notes from v14)
The missing Directional light in 0.2.x was the world toggle `directional.enabled` being off (shown by 0.2.2's startup line), not a bug.

**Directional lights**
- **Sharp shadows on big scenes.** The mask covered the whole scene (≤ 2048 texels: ~4 px per texel on a big map, "ropy"). New spec option `followView` (soft-shadows.js): the mask covers only the part of the scene in view plus 35 % of the screen each side, at about screen density (≤ 1 texel per scene px, ≤ the quality cap), and is redrawn when a pan leaves it or the zoom changes by more than ×1.3 (throttled to every 100 ms while panning). Outside its mask a light is unshadowed, so the margin covers ordinary pans. Directional lights use it.
- **Rotate with the mouse wheel:** Ctrl + wheel 15° steps, Shift + wheel 45° (snapping), on the selected directional lights or the hovered one. Core doesn't rotate Ambient Lights; caught on `window` in the capture phase so the canvas doesn't zoom. Plain wheel still zooms.
- **Q / E change the altitude** (5° a press, 1–90°) of selected directional lights; every other selected light (ordinary, spotlight, target) goes up / down one grid distance. Keys `penumbra.lightRaise` / `lightLower` (light-config.js) replace Spot's `spotRaise` / `spotLower`.
- **Easier to grab:** the arrow (and a spotlight's triangle / target crosshair) grab the light: carrier.js gives the centre handle a circular hit area (`peelLight(light, draw, { grab })`, put back for ordinary lights).
- New lights: core's default colour / intensity (no tint), as for a new ordinary light; named and numbered like core's: "Directional light (12)".

**Spotlights**
- **Canvas icon:** a triangle in the light's tint, its tip at the light and its wide side towards the target (a disc when the target is straight below); follows a dragged target.
- **Add spotlight tool:** press where the light goes, drag to where it points, release (target there; a click without a drag aims it four squares east). Esc / right click cancels. Pointer events are caught before the canvas, so core doesn't start its own light drag.
- **Targets can follow a token** (target sheet: *Follows token*, or drop a token / actor onto that section): live while the token is dragged or animates (all clients, `refreshToken`), saved by the GM when the move is saved (`updateToken`); stops when the token is deleted. Flag `flags.penumbra.spot.follow`.
- Names "Spotlight (12)" / "Spotlight target (13)"; no tint by default.

**Light panel**
- Core's **tabs are back** (Basic / Light Animation / Advanced Options). Penumbra's sections sit beside the Basic tab (Light type and the type's section above it, Soft Shadows below), shown only while Basic is (`:has()` rule), and survive re-renders of the Basic part. Window refits on tab change. Compact setting now only means tooltips / tight spacing / collapsible fieldsets.
- **Tagger duplicates** removed (newest copy of a repeated fieldset kept), as in Slow Doors.
- **Spotlight target sheet:** only name, x, y, elevation (levels) and Follow; all other rows, fieldsets and tabs hidden (back when it stops being a target).
- **Titles keep the light's numbered name:** a title showing the name is left alone; otherwise "Ambient Light" in it becomes the kind. Converting a light renames a default name ("Ambient Light (5)" → "Spotlight (5)"); names you chose are kept.
- **Live changes:** x, y, elevation, rotation, and the Spotlight / Directional fields save as they change (`render: false`, sliders at most every 120 ms). Core previews the rest; Soft Shadows previews its own.
- **Visualize per light:** a button in the Light type row (this client, not saved) replaces the global *Visualize spotlights* tool: spotlight pool and aim (spot.js), directional parallel walls (directional.js), and for every softened light its hard shape (orange), detection shape (green) and bulb (yellow), or a note why it's left hard (soft-shadows.js). Hook `penumbraVisualize`.

**Performance**
- No softened light in view: the shadow overlay isn't composed or drawn and its texture is freed. (Lights with soft shadows off already skip masks, shapes and detection; their shaders keep the mask code but with it switched off, one branch per pixel.)

## 0.2.2 (Directional still missing in 0.2.1)
- Startup line in the console on every load: `penumbra <version> | softShadows on | spot on | directional on|off|FAILED (reason)`. Confirms which code the browser actually loaded (a cached 0.2.0 would show its own failure).
- `game.modules.get("penumbra").api.status()` exists from `init` (even if `ready` breaks): `{ version, features: { name: { on, active, error } } }`.
- A feature switched on that fails to start now raises a lasting GM error notification, not just a console line.
- Keybindings (Shift+Alt+S, Q/E) are registered in `registerSettings` (keybindings are init-only) and are inert while their feature is off.
- Test: `entry.test.mjs broken` (Directional throws while starting → status, notification).

## 0.2.1 (from testing 0.2.0 in v14)
- **No "Add directional light" tool** (and no Directional on the Light type switch): with libWrapper active, Directional failed to start. libWrapper allows one wrapper per method per package, and Spot and Directional both wrap `AmbientLight#initializeLightSource` / `#_getLightSourceData` under the id `penumbra`; the second registration threw (caught as "directional failed to start" in the console). `wrapPath` (shared.js) now registers one wrapper per method and runs every feature's handler in turn. `entry.test.mjs libwrapper` uses a strict libWrapper stand-in and fails on 0.2.0 with exactly that error. The migration's sun → directional step now waits for Directional to actually be running (0.2.0 would have created the lights even though the feature failed).
- The tool's icon is now `fa-arrows-down-to-line` (core's Day tool already uses the sun).
- **Blocky spotlight shadows.** Two resolution limits:
  - each light's mask was ≤ 1024 texels over the light's whole bounding square. A spotlight's square is centred below the light with the pool off to one side, ~3700 px wide in the reported scene: ~0.3 texels per px. Now a spotlight's mask covers only its pool (spec `rect` = the pool's bounding box), and the cap comes from a new client setting **Soft shadow quality**: Low 1024 / Medium 2048 (default) / High 4096 texels per side, never more than one texel per scene px. Same scene: ~1.1 texels per px.
  - the shadow overlay was one texture over the whole canvas including padding, ≤ 3072 texels. Now it covers what's on screen plus a 25 % margin, at the screen's own density (zoom × resolution, ≤ 4096 per side), recomposed on `canvasPan` (cheap: one quad per light). Without a view (tests) it falls back to the old whole-canvas texture.

## Layout
```
penumbra/                       (the folder must be named "penumbra" in Foundry's modules dir)
  module.json                   id penumbra; one esmodule; styles; conflicts with the 3 standalone ids
  scripts/penumbra.js           entry: registers settings, starts features whose master toggle is on, builds the API, runs the migration
  scripts/shared.js             MODULE_ID, legacy ids, logger, readFlag (legacy fallback), wrapPath, lightKind, softHooks, pxPerUnit
  scripts/carrier.js            Ambient Lights as carriers: hide radius circle / resize handle, draw our marker (Spot, Directional)
  scripts/soft-shadows.js       + soft-geometry.js (pure)
  scripts/spot.js               + spot-geometry.js (pure)
  scripts/directional.js        + directional-geometry.js (pure; the Sun's parallel shadows)
  scripts/light-config.js       the compact Ambient Light panel, Light type switch, settings-window headings
  scripts/scene-config.js       Penumbra's section in the Scene config (per-scene Bounce / Volumetrics overrides)
  scripts/presets.js            light presets (built-ins, yours in Data/penumbra-presets)
  scripts/macros.js             a light's macro slot, example macros
  scripts/field-menu.js         right-click menu on the light sheet's fields
  scripts/migration.js          one-time copies from the standalone modules; v2: suns → directional lights
  styles/penumbra.css
  lang/en.json
  test/                         see Tests
```
Features don't import each other; they meet through `shared.js` (`lightKind`, `softHooks`). `light-config.js` imports all three for their sheet sections and conversions.

## Settings (all under `penumbra.`)
| Key | Scope | Notes |
|---|---|---|
| `lightConfig.compact` | client | compact light panel |
| `softShadows.enabled` | world, master, reloads | |
| `softShadows.thisClient` | client (Shift+Alt+S) | was `penumbra-soft-shadows.enabled` |
| `softShadows.defaultOn` / `lightSize` / `shadowStrength` | world | defaults for lights |
| `softShadows.directionalSize` | world | **new**: default angular size of directional lights (°, default 1) |
| `softShadows.quality` | client | **0.2.1**: mask resolution cap, 1024 / 2048 / 4096 (default 2048) |
| `softShadows.debug` | client | |
| `spot.enabled` | world, master, reloads | |
| `spot.visualize` (hidden) / `spot.debug` | client | |
| `directional.enabled` | world, master, reloads | **new** (replaces `sun.enabled`) |
| `directional.updateStep` / `updateInterval` / `debug` | client | orbit throttle (were the sun's) |
| `migration` (hidden) | world | migration version done ("2") |

Gone: `sun.*` (the Sun dialog, its scene-control button, `sun.shadowShape` — directional lights are always parallel). Keybindings: `penumbra.softShadowsToggle`, `penumbra.spotRaise`, `penumbra.spotLower`.

## Flags
| Where | Key | Was (still read) |
|---|---|---|
| Ambient Light, Token, prototype token | `flags.penumbra.shadows` = `{mode, size, darkness}` | `flags["penumbra-soft-shadows"].shadows` |
| Ambient Light | `flags.penumbra.spot` = `{role, targetId, cone, …}` | `flags["penumbra-spot"].spot` |
| Ambient Light | `flags.penumbra.directional` = `{altitude, orbit, speed, dayLength, epoch, worldEpoch}` | new |
| Scene | `flags.penumbra.sun` (kept, read only by the migration; gets `directionalId`) | `flags["penumbra-sun"].sun` / `.config` |

A null flag means "not that kind" and wins over the standalone module's (how converting back to an ordinary light clears it). `lightKind(doc)` in shared.js: `"directional"`, `"spot"`, `"target"` or `"point"`. `shadows.size` is in grid units, or degrees (angular radius) on a directional light.

## Directional lights (`directional.js`) — new in 0.2.0
- **Placeable:** an Ambient Light with `flags.penumbra.directional`. Any number per scene (sun, moons, an off-screen lava field). Create one from the Lighting controls (**Add directional light**, arrow-to-ground icon), or turn any light into one with the panel's Light type switch.
- **Direction = the light's Rotation**, same convention as an emission cone: 0 = the light travels south (down), clockwise on screen. Shift + mouse wheel (core's rotate) turns it; so does the sheet's Rotation field. Its position only places its icon.
- **Icon:** an arrow pointing the way the light travels, filled with the light's tint (white with no tint), plus a yellow arc showing the altitude (a half circle at 90°). Radius circle and resize handle hidden (carrier.js, shared with Spot).
- **Altitude** (1–90°, default 45): a wall with a Wall Height top casts a shadow `height ÷ tan(altitude)` long; a hanging wall's band starts at `bottom ÷ tan` and ends at `top ÷ tan`. 90° is high noon (finite walls cast almost nothing). Walls with no top cast full shadows at any altitude, as for every light. **Altitude needs Soft Shadows on for the light** (the mask draws finite shadows); with soft shadows off, the hard parallel shape treats every wall as full height.
- **Orbit** (optional): off / real time (° per real minute) / world time (in-game hours per full turn), from the Rotation saved at `epoch` / `worldEpoch`. Each client follows its own clock; nothing is written while it turns. A `preUpdateAmbientLight` hook re-anchors the clock on the changing client whenever the rotation or orbit settings change (keeping the light where it currently is). One ticker callback runs only while some light orbits in real time; moves are throttled by `directional.updateStep` / `updateInterval`. The arrow turns with it.
- **Light source:** `DirectionalLightSource` swapped in by wrapping `AmbientLight#initializeLightSource` (as Spot does; the two wrappers chain cleanly). `_getLightSourceData` places the source in the scene padding upstream (as the Sun did: Foundry's sweep then considers every edge, and one-way walls are judged from the right side), radius covering the scene, uniform light (bright = dim, attenuation 0). `_createShapes` replaces the sweep polygon with the parallel lit area (`parallelLitPolygon`, the Sun's code unchanged), then calls `softHooks.finishShapes`. Edge changes need nothing special any more: Foundry re-initializes placeables' sources itself.
- **Ignored core fields** (dimmed on the sheet with a note): dim/bright radius, emission angle, attenuation, elevation. Colour, intensity, luminosity, animation apply.
- **Scene levels:** the light belongs to its document's levels, like any light (the Sun was pinned to the viewed level).

## Soft shadows for Penumbra's own lights — new in 0.2.0
Soft Shadows no longer skips Spot and Directional. Their source classes set `static penumbraFinishesShapes = true`: Soft Shadows' `_createShapes` wrapper then leaves their shapes alone, and they call `softHooks.finishShapes(this)` themselves after building their hard shape (pool clip / parallel area). `finishShapes` keeps the hard shape for its walls and gives the light its wide lit shape and its detection shape. A small protocol on the source tunes the rest:
- `_penumbraSoftSpec(base, cfg)` → overrides of `{x, y, bulb, range, radius, heights {z, floor}, rect, maxTexels, lit, detect, hull, skipBounds}` (see `softSpec`).
- `_penumbraClipShape(points)` → the lit and detection shapes clipped (Spot: to the pool).
- `static penumbraPotential = {key, glsl, uniforms}` + `_penumbraPotentialUniforms()` → how strongly the light lights a point, for the shadow overlay (default: full to the bright radius, then fading).
- `static penumbraSizeUnit = "deg"` → bulb size is an angle (default `softShadows.directionalSize`).

**Spot:** bulb at the light (its elevation), floor at the target's elevation, so walls lower than the light cast finite shadows on the pool's floor. Lit area and detection = bulb reach ∩ pool. Overlay potential = the beam itself (the spot GLSL), so shadows fade with the cone's penumbra/dropoff and nothing darkens outside the beam. The Soft Shadows section now shows on spotlights (bulb size, darkness).

**Directional:** a bulb `100 × scene diagonal` px away in the light's direction (far enough that shadows don't visibly fan: under 0.6°), radius `D·tan(angular size)`, height `D·tan(altitude)` above the light's level base. The mask covers the scene rect (≤ 2048 texels per side), lit area = the scene, detection = the hard parallel shape, overlay potential flat (sunlight everywhere). Scene bounds are ignored (the bulb is outside the scene; the scene's boundary would otherwise make a closed room the light is outside of). Closed buildings of full-height walls are dark inside (as they should be); walls with Wall Height tops don't close rooms.
- **Coverage for far lights:** a fan from a bulb a million px away would cover the whole mask for every wall, so far lights use per-wall coverage polygons computed on the CPU (`wallHull`: hull of both wall ends and the two extreme rays from each, `buildHullBuffers`) and a second vertex shader (`WEDGE_VERT_HULL`). Rebuilt only when the light moves or walls change.
- **Light shaders and the mask rect:** the light's own shaders now get `penumbraRect` (where the mask sits in their vUvs square); `(0,0,1,1)` for ordinary lights. A directional light's square is ~2–3× the scene; its mask covers just the scene.
- **Precision fix:** the "point in front of the wall" tolerance was `1e-4 × distance to the light` — 100 px for a light a million px away, which dropped walls near the point. Now capped at 0.03 px (unchanged for ordinary lights). Checked in float64 (CPU) and float32 (GPU).
- **Cost:** each wall's coverage spans the scene behind it, so a big map's sun mask is heavier than a point light's. It's redrawn only when the light moves (orbit throttle) or walls change. Watch `ms=` in the debug log.

## Light panel (`light-config.js`)
Core's tabs since 0.3.0 (see "0.3.0"; 0.1.0–0.2.x stacked them in one column); collapsible sections remembered per client, hints as tooltips, refit, plus:
- **Light type** section: Point / Spotlight / Directional as one row of buttons (only kinds whose feature is on). Clicking converts the light at once and re-renders the sheet: Spotlight adds a target two squares east on the floor and raises the light to ≥ 6 squares; Directional adds the flags (keeps rotation and colour); Point clears them (and deletes an unused target). Converting between Spotlight and Directional goes through Point. A spotlight target shows a note instead.
- Then the type's section (**Spotlight** beam settings or **Directional**: altitude slider, orbit, speed, day length; orbit rows dim by mode), then **Soft Shadows** (for every kind but targets; size labelled "Angular size" in ° on directional lights).
- Dimmed core fields with notes per kind; on a directional light the Rotation row's tooltip explains it is the direction. Everything (dimming, notes, title, button) goes back to core's when the light becomes ordinary again. The emission-angle note on Soft Shadows only applies to ordinary lights.
- One implementation of the title/button rename for all kinds.

## Migration (`migration.js`)
- **v1** (as 0.1.0): copies standalone flags and settings.
- **v2**: each scene whose sun was enabled gets a directional light at the scene centre: rotation = sun angle − 270, orbit mode/speed/day length/clock anchors, colour, tint intensity, luminosity carried over, altitude 45°. The scene's sun flags stay and get `directionalId`, so it happens once. Runs only with the Directional feature on (otherwise the version stays 1 and it waits). Client settings: the sun's update step / interval / debug (standalone or 0.1.0 keys) → `directional.*`.
- World notification counts the converted suns.

## API
`game.modules.get("penumbra").api` → `{ softShadows, spot, directional, migrate }`.
- `directional`: `create(options)`, `makeDirectional(light, options)`, `makeOrdinary(light)`, `getRotation(light)`, `diagnose(light?)`.
- `spot` as 0.1.0 (`makeSpotlight` / `makeOrdinary` also exported for the panel).
- `softShadows.diagnose()` adds `spec` and `maskRect`.

## Tests (`test/`, run `sh test/run-all.sh` from the module folder)
Needs Node 22; browser tests need Playwright (`PLAYWRIGHT_PATH`), and `npm install` here for pixi.js@7, clipper-lib@6.4.2, earcut.
- `entry.test.mjs [off|libwrapper]`: settings keys, master toggles, soft hook registered, API, migration version, no feature failing to start; `libwrapper`: a strict libWrapper stand-in (one wrapper per package per method), both Spot's and Directional's handlers running through the one wrapper.
- `migration.test.mjs`: v1 copies; v2 planner (rotation mapping, carried fields, once only); from version 1 with Directional off then on.
- `soft-geometry.test.mjs`: + directional scenes (pillar/wall/building; low walls at 45°; steep 80° sun, big disc) vs 3D brute-force rays; shadow length h/tan(altitude); no fanning.
- `soft-shader.test.mjs [out.png]`: + the directional scenes through the hull vertex shader in WebGL2 (float32) vs CPU.
- `soft-pixi.test.mjs`: + the overlay following a zoomed view at screen density; a spotlight-like source (hook, pool clip of lit/detection shapes, spec heights, custom overlay potential) and a directional-like source (mask over its rect, hull coverage, PIXI = CPU, penumbraRect mapping, parallel shadow).
- `spot-mock.test.mjs [configure|layers|none]`: + soft hook after the pool clip, `_penumbraClipShape`, spec heights, mask rect = the pool, potential.
- `directional-mock.test.mjs`: class swap, data rewrite, rotation → direction (0 / 90 / 180), parallel shape, soft spec, tinted arrow pointing the right way, real-time orbit (ticker, re-anchoring on speed change), world-time orbit, convert both ways.
- 0.3.0 additions: `entry broken`; directional-mock: names, default colour, Q/E altitude, wheel rotation (snap, swallow, hover), grab area; spot-mock: triangle icon, grab, per-light visualize, click-drag placement and Esc, follow a token (live, saved, token deleted); soft-pixi: followView mask (narrowed, density, refit after a pan = CPU, shader rect), idle overlay freed, Visualize drawing; light-config: tabs and section placement, tab refit, Tagger once, live x, Visualize button, minimal target sheet, titles.
- `light-config.test.mjs [shot.png]`: + Light type buttons, Point → Spotlight → Directional → Point, sections per kind, angular size label, dimmed fields and Rotation note, orbit rows, target note.

## Test checklist (0.3.0, in Foundry)
New in 0.3.0: Ctrl/Shift + wheel on a selected directional light; Q / E on directional (altitude) and other lights (elevation); grabbing by the arrow / triangle; big-scene directional shadows sharp at any zoom, and while panning far; Add spotlight by click-drag-release; target *Follows token* (drag the token, and as a player with the GM online); tabs back, Tagger once, target sheet minimal, titles with (n); Visualize per light; live x/y/elevation/rotation in the sheet.

Earlier checklist (0.2.2): replace the `penumbra` folder, return to Setup, confirm the version, launch, hard-refresh (Ctrl+F5). Console (F12): the `penumbra <version> | …` line, all three on; no "failed to start" lines. Lighting controls: **Add directional light** (arrow-to-ground icon) next to Add spotlight. Spotlight shadows: compare with 0.2.0's screenshot; try Soft shadow quality High. Test with slow-doors, heightmap-elevation, Wall Height and GALC active. Dark scene, global illumination off (the shadow overlay is off while it's on).
1. A scene that had the Sun: one notification ("… suns turned into directional lights"); a directional light at the scene centre with an arrow; shadows as before (now soft, 1°). `api.directional.diagnose()` if not.
2. **Arrow and rotation:** select it, Shift + mouse wheel: arrow and shadows turn together; the arrow points the way the light travels (shadows fall on that side). Change its colour: the arrow follows. If Shift + wheel doesn't rotate lights in v14, the sheet's Rotation field does; tell me and I'll add a handle.
3. **Altitude:** give walls Wall Height tops, slide Altitude (sheet, live preview?): shadows shorten towards 90°. Walls without tops stay full.
4. **Orbit:** Real time, speed 30: the light turns, arrow follows, no document writes (check another client sees the same). Change the speed while it turns: it carries on from where it is. World time: advance the clock.
5. **Several directional lights:** two (a sun and a blue moon), different directions: two sets of shadows, each tinted.
6. **Spotlight soft shadows:** Soft Shadows section on a spotlight; bulb size softens the pool's wall shadows; walls lower than the light cast finite shadows on the target's floor; nothing darkens outside the beam.
7. **Light type switch** on an ordinary light: Spotlight (target appears), Directional (target goes, arrow appears), Point (back to normal: radius circle and handle back).
8. Performance: a big map with a directional light, Soft Shadows debug on: note `ms=` and how long a move takes.

## Open questions
- WASD for lights: does core move selected lights with W/A/S/D (or only the arrow keys) in v14? (Asked.)
- Live changes save at once (no undo by closing the sheet): fine, as in Slow Doors?
- Directional mask cost on big maps; if heavy: lower `maxTexels`, or skip walls whose shadow is entirely inside another's.
- Settings window with a tab per feature vs the headings now in place.

## Roadmap
Next:
- ~~Directional lights stop at the scene's edge~~ (0.13.0).
- **Gobos (image cookies), near future, after the current testing round.** A light can take an image (FilePicker field) that tints / blocks its light, read through the projection from 0.14 (`pnUvs`-style frame).
  - Images shrunk once on load to a Quality cap (256 at 1 … 1024 at 5), one shared texture per path; mipmaps, with a blurrier level further from the light (projected patterns soften with distance).
  - Order: spotlight first (true projector: the image fills the pool, stretches with tilt; affine now, perspective-correct later), then point light (lantern / lampshade wrap: angle round the light), then directional (stained glass set in a window wall, thrown across the floor along the light's direction and altitude; a first version on the floor round the arrow).
  - Motion: rotate (degrees per second) and drift (direction + speed), client-side from an epoch like the spot sweep (no updates while it moves).
  - Volumetrics tinted by the gobo: one extra texture read per beam sample (4–16 by Quality); can sample once per ray at Quality 1–2.
  - Later: video gobos (drive-in theatre). Foundry already plays video textures (tiles); one texture upload per frame, cost by the video's size (recommend ≤ 480p, warn above), start time synced from an epoch flag so every client sees the same frame; optional linked ambient sound.
- **Hold off-screen lights** (optimization 6 from the 0.12 list): a light whose shadows are entirely off-screen waits to redraw until it's in view. Wanted soon; riskier (lights entering the view must catch up at once).

Agreed order (after 0.7.0):
1. ~~Bounce: wall occlusion + a glow near the light patch~~ (0.8.0).
2. ~~Light presets~~ (0.9.0).
3. ~~**Token linking, generalised:**~~ (Follow, 0.25.0) any light follows a token (Penumbra's own follow, not clashing with Mass Edit: defer to it if it links the light), plus an API.
4. **Macros and motions:** a macro slot per light and three examples done (0.9.0); more motions later as needed.
5. **Heightmap integration (lower priority, heightmap-elevation is WIP):** hillshading, directional light shadows from terrain, terrain-aware wall shadows, lamp shadows from terrain, valley mist. Interface: a height texture, `heightAt(x, y)` and a change hook; needs heightmap-elevation's code when the time comes.

Older ideas:
- From the first notes, still to do: WASD for lights (pending the question above); realtime preview of module settings beyond Soft Shadows'; a performance preset beyond the quality setting if needed.
- **Calendar moons:** tag a directional light with a moon (or the sun) from a calendar module (e.g. Simple Calendar's moons) so its orbit, and maybe colour/phase, follow the calendar. The orbit settings are where it would plug in (a fourth mode, "calendar").
- Altitude following the time of day (sun arc), not only the direction.
- Hard (non-soft) finite parallel shadows, so altitude works with Soft Shadows off (the Sun's "keyhole" design in `sun/NOTES.md`).
