# Penumbra handoff (0.28.1, 2026-10-23)

This is for starting a fresh chat. Read it first, then `NOTES.md`, which has the full history, newest first, with a section per version.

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

## Restoring the code in a new session

- **`penumbra-0.28.1-repo.bundle`** is a git bundle with the whole history (78 commits):
  - `git clone penumbra-0.28.1-repo.bundle penumbra`
- **`penumbra-0.28.1.zip`** is the release zip. It also holds the tests and test scenes.
- **`penumbra-tests-0.28.1.zip`** holds the tests plus what they need to run: `scripts/`, `kit/`, `lang/`, `styles/`, `module.json`, `package.json` and `package-lock.json`.
- The Project holds every file as well, under `penumbra/main/…`.

## Tests

- **Setup:**
  - `npm install` (devDeps: clipper-lib, earcut, pixi.js@7).
  - Playwright with Chromium is needed for the browser tests. It is pre-installed in the cloud workspace; set PLAYWRIGHT_PATH to override.
  - Node 22.
- **Run everything:** `bash test/run-all.sh`. It ends with "ALL PASSED". Each test file can also be run alone with `node test/<name>.mjs`.
- **Big bounce scene:**
  - `test/scenes/bounce-big.json` is written by `make-bounce-big.mjs`.
  - `test/bounce-big.test.mjs` checks it (rotation flips, 1° steps, no creep, sealed room, lamp walk, L-room depth) and writes a contact-sheet PNG.
  - `test/scenes/bounce-big-macro.js` builds the scene in Foundry. Paste it into a script macro and run it as GM. It needs Directional and Spotlights on.
- None of the 0.24–0.28 features has been confirmed in Foundry yet beyond what the user reported.

## Release workflow (every change)

1. Run `bash test/run-all.sh`.
2. In `NOTES.md`, add a section at the top and update the `**Version:**` line.
   - Mention look changes.
   - Never use the term "sun".
3. Bump `module.json` and `package.json`.
4. Commit, ending with:
   ```
   Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
   Claude-Session: https://claude.ai/code/session_016jrrJuToPg3GGCCVra24sk
   ```
   (A new chat gets its own session line from its system reminder.)
5. From the repo root, build the zip:
   `zip -qr ../penumbra-X.zip NOTES.md scripts kit test package-lock.json styles icons module.json package.json lang`
6. Use `project_write` with `local_path` for every changed file (`penumbra/main/<path>`), then send the zip to the user.

## The user's standing preferences

- Aggressive performance over quality. Cheats and tricks are welcome: fake it if it looks right.
- No clutter and no extra inputs. Keep sheets compact.
- Don't fight Foundry's settings or conventions.
- Push features that only Penumbra can do. Macros that ordinary Foundry lights could already do are less interesting.
- Hold releases when asked ("let me look first").
- **Panel kit:**
  - `kit/` is maintained in a separate UI chat. It is copied in **unchanged** and never edited here.
  - To install it, follow `kit/INSTALL.md`, check the sha256 fingerprints the user gives, and tell the user what had to be added.
  - Something goes into the kit only once two panels need it. Penumbra-only UI stays in Penumbra.

## Map of the code (scripts/)

- `penumbra.js`: the entry point. It registers settings, starts the features, and builds the API (`game.modules.get("penumbra").api`).
- `shared.js`:
  - helpers such as `lightKind`, `wrapPath`, `flagField` and quality
  - interaction mode (`markInteracting`, `isInteracting`)
  - the settings-window live preview (`installSettingsPreview`, `previewedSetting`, `liveSwitch`)
- `soft-shadows.js` and `soft-geometry.js`: soft-shadow masks and the shadow overlay.
  - The bulb is a diameter (`flags.penumbra.shadows.bulb`). An older `size` is read as a radius.
  - Bulb rings are drawn on the interface layer.
- `spot.js`, `spot-geometry.js`: spotlights (lamp plus target, sweep, the target's own Follow).
- `directional.js`, `directional-geometry.js`: directional lights (rotation, altitude, orbit).
- `bounce.js`, `bounce-geometry.js`: Bounce, in this order:
  - lit area → pieces → `litRooms` (regions)
  - `fillShadows` and `addRegion` (only for weight ≥ 0.9, growth at most 1.35×)
  - `trimEscapes` (disc and doorway cuts)
  - `planBounce` → `mergeByRoom` → bounce light sources with a baked form texture (`bakeForm`)
  - Outdoor bounce: `spillField` and `litFaces` make one scene-wide source per directional light; the overlay is lifted by the field.
  - The trim-disc fade field is called `disc`. Don't reuse `fade`, which means the halo.
- `volumes.js`, `volume-shader.js`, `volume-geometry.js`: Volumetrics.
  - It is tinted by the gobo: each frame it copies the light's own gobo uniforms.
- `gobo.js` and `projection.js`: gobos.
  - Built-in images: stained, window, leaves, dots.
  - Point lights get "around" (polar, `copies`, no-mipmap texture) or "flat".
  - Spin and drift run on a PIXI ticker (`animate`, `movedFrame`).
  - The shared GLSL is `goboGlsl`. Brightness is applied per tap. Only the lit part is coloured (`PENUMBRA_SOFT` / `penumbraLit`).
- `light-config.js`: the light sheet.
  - Live editing and the Preview switch.
  - Sheet order: Light type/Name/Preset, core rows, the type's own section, then Soft Shadows → Bounce → Gobo → Macro.
  - The Brightness row and the weighted Elevation slider (`weightedScale`: −10 … 100 squares, halfway = 5) are built here.
- `follow.js`: point lights and spotlight lamps follow a token.
  - Stored as `flags.penumbra.follow = { token, dx, dy, dz }`.
  - It moves live and the GM saves the result.
  - Moving the light by hand keeps the follow and sets a new offset (written after 400 ms).
- `presets.js`: built-in and user presets.
  - User presets live in `Data/penumbra-presets/presets.json`.
  - A built-in's `macro` names an example macro, which goes into the light's Macro slot.
- `macros.js`: example macros (`EXAMPLES`, `exampleUuid`).
- `motion.js`, `live.js`, `elevated.js`, `field-menu.js` (the right-click menu), `scene-config.js`, `migration.js`, `panel.js` (`createKit`, prefix `pn`).

## Outstanding

**Waiting on the user:**

- **Gobo blur:** still needs tweaking. The user will send details.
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
  - kit 1.3, including the Elevation slider's row width

**Known rough spots:**

- **Hall with wide open ends:** it bounces only at some angles.
- **Follow behaves two ways:** a spotlight target stops following when moved by hand, but a light that follows keeps its new offset.
- **Live settings:** only Volumetrics and Bounce preview live and have on/off switches that need no reload. Soft Shadows has its own live preview, but its switch, and those of Directional and Spotlights, still need a reload.

**On hold:**

- An Apply button beside Update (Update keeps "save and close"; the X cancels).
- Moving the weighted slider into the panel kit, which only happens once another module needs it.

**Not started:**

- video gobos
- outdoor bounce for spotlights
- holding back off-screen lights
- calendar moons, and altitude following the time of day
- hard parallel shadows without Soft Shadows
- WASD for lights
- heightmap integration (lower priority)
