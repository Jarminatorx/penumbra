/**
 * Penumbra: improved lights and shadows for Foundry VTT v14.
 *
 * One module, five features (each its own script; they meet through shared.js),
 * plus the Ambient Light panel and the migration:
 * - softShadows (soft-shadows.js): real penumbrae and finite wall shadows,
 *   for ordinary lights, spotlights and directional lights.
 * - spot (spot.js): a 3D spotlight faked in 2D, aimed at a target light.
 * - directional (directional.js): directional lights (daylight, moonlight)
 *   with parallel shadows; replaces the old Sun feature.
 * - volumes (volumes.js): volumetrics (rays, motes, mist) around lights; merged
 *   from the standalone penumbra-volumes.
 * - bounce (bounce.js, bounce-field.js): light bouncing off lit floors and walls
 *   into the shade.
 * - light-config.js: the compact Ambient Light panel with Penumbra's per-light options.
 * - scene-config.js: per-scene overrides (Bounce, Volumetrics) in the Scene config.
 * - migration.js: copies the standalone modules' flags and settings, once.
 *
 * Each feature has a world master toggle (<feature>.enabled, reload to apply);
 * a feature that's off installs nothing (no patches, no hooks, no controls).
 *
 * API: game.modules.get("penumbra").api = { status, softShadows, spot, directional, volumes, bounce, presets, macros,
 * motion, live, follow, lightAppears, filterLevel, migrate, debugDrag }.
 * api.status() is there from init: which features are on, started, or failed (and why).
 */

import { MODULE_ID, LEGACY_IDS, featureOn, running, registerGeneralSettings, installSettingsPreview, filterLevel, lightAppears, luminosityOf } from "./shared.js";
import * as softShadows from "./soft-shadows.js";
import * as spot from "./spot.js";
import * as directional from "./directional.js";
import * as volumes from "./volumes.js";
import * as bounce from "./bounce.js";
import * as lightConfig from "./light-config.js";
import * as sceneConfig from "./scene-config.js";
import * as presets from "./presets.js";
import * as macros from "./macros.js";
import * as elevated from "./elevated.js";
import * as brightnessOff from "./brightness-off.js";
import * as motion from "./motion.js";
import * as live from "./live.js";
import { rebuildOnlyWhatFollows } from "./compat/wall-height.js";
import * as sightPace from "./sight-pace.js";
import * as fogPace from "./fog-pace.js";
import * as follow from "./follow.js";
import * as liveColors from "./live-colors.js";
import { installPointGobos } from "./gobo.js";
import { installLightIcons } from "./carrier.js";
import { migrateWorld, migrateClient, migrateVolumes } from "./migration.js";

const FEATURES = { softShadows, spot, directional, volumes, bounce };

/**
 * What started and what didn't, for api.status() and the startup line in the
 * console: { version, features: { name: { on, active, error } } }.
 */
const status = { version: null, features: {} };

function report() {
  const parts = Object.entries(status.features).map(([name, f]) =>
    `${name} ${f.active ? "on" : f.error ? `FAILED (${f.error})` : f.on ? "not started" : "off (world setting)"}`);
  return `${MODULE_ID} ${status.version ?? "?"} | ${parts.join(" | ")}`;
}

Hooks.once("init", () => {
  const mod = game.modules.get(MODULE_ID);
  status.version = mod?.version ?? null;
  // Available from the start, so a broken feature can still be diagnosed.
  // handlesMovingEdges: Soft Shadows copes with edges that change every frame itself (door modules needn't throttle for it).
  if (mod) mod.api = { status: () => structuredClone(status), handlesMovingEdges: true };

  registerGeneralSettings();
  lightConfig.registerSettings();
  // 0.53.14: a sliding token's sight at Quality's pace (sight-pace.js).
  try { sightPace.init(); } catch (err) { console.error(`${MODULE_ID} | sight pace`, err); }
  // 0.53.16: fog of war stamped less often and at a lower resolution while tokens slide (fog-pace.js).
  try { fogPace.init(); } catch (err) { console.error(`${MODULE_ID} | fog pace`, err); }
  game.settings.register(MODULE_ID, "migration", {
    scope: "world", config: false, type: String, default: ""
  });
  game.settings.register(MODULE_ID, "migrationVolumes", {
    scope: "world", config: false, type: String, default: ""
  });
  for (const feature of Object.values(FEATURES)) feature.registerSettings();

  for (const [name, feature] of Object.entries(FEATURES)) {
    const entry = status.features[name] = { on: featureOn(name), active: false, error: null };
    if (!entry.on) continue;
    try { feature.init(); }
    catch (err) {
      entry.error = err?.message ?? String(err);
      console.error(`${MODULE_ID} | ${name} failed to start`, err);
    }
    entry.active = feature.isActive();
    if (entry.active) running.add(name);
  }
  try { elevated.init(); } catch (err) { console.error(`${MODULE_ID} | elevated lights failed to start`, err); }
  try { brightnessOff.init(); } catch (err) { console.error(`${MODULE_ID} | brightness 0 failed to start`, err); }
  try { motion.init(); } catch (err) { console.error(`${MODULE_ID} | motions failed to start`, err); }
  try { live.init(); } catch (err) { console.error(`${MODULE_ID} | live changes failed to start`, err); }
  try { let on = true; try { on = game.settings.get(MODULE_ID, "general.liveColors") !== false; } catch { /* not registered */ } liveColors.init(on); } catch (err) { console.error(`${MODULE_ID} | live colour pickers failed to start`, err); }
  try { follow.init({ menu: lightConfig.kit.menu }); } catch (err) { console.error(`${MODULE_ID} | follow failed to start`, err); }
  try { installPointGobos(); } catch (err) { console.error(`${MODULE_ID} | point-light gobos failed to start`, err); }
  try { installLightIcons(); } catch (err) { console.error(`${MODULE_ID} | light icons failed to start`, err); }
  installSettingsPreview();
  lightConfig.init();
  sceneConfig.init();
  // Foundry's Performance Mode changing moves "auto" quality too.
  Hooks.on("clientSettingChanged", key => { if (key === "core.performanceMode") Hooks.callAll("penumbraQuality"); });
  console.info(report());
});

Hooks.once("ready", async () => {
  // 0.53.9: Wall Height rebuilds only the lights a viewer's height changes (compat/wall-height.js).
  try { rebuildOnlyWhatFollows(); } catch (err) { console.error(`${MODULE_ID} | wall-height | couldn't lighten its light rebuild`, err); }
  const mod = game.modules.get(MODULE_ID);
  if (mod) {
    mod.api = {
      status: () => structuredClone(status),
      handlesMovingEdges: true,
      debugDrag: () => lightConfig.debugDrag(),
      migrate: options => migrateWorld({ directional: directional.isActive(), ...options, force: true }),
      presets: { builtins: presets.BUILTINS, list: () => presets.userPresets({ fresh: true }), capture: presets.capture, apply: (doc, preset) => presets.applyPreset(doc?.document ?? doc, preset, { convert: lightConfig.convertLight }) },
      macros: { run: macros.run, installExamples: macros.installExamples, examples: macros.EXAMPLES },
      motion: motion.api,
      live: live.api,
      follow: follow.api,
      // 0.50.13: how much of an image filter (gobo, mural glass) a light's background layer shows, 0–1, by its Brightness.
      // 0.50.15: how bright a light shows, 0–1 (its Brightness on the Lighting Multiplier's curve), for Wall Murals' glass glow.
      lightAppears: source => lightAppears(luminosityOf(source)),
      filterLevel: source => filterLevel(luminosityOf(source))
    };
    for (const [name, feature] of Object.entries(FEATURES)) {
      if (feature.isActive()) mod.api[name] = feature.ready();
    }
  }

  // A feature that's switched on but didn't start: tell the GM, not just the console.
  const failed = Object.entries(status.features).filter(([, f]) => f.on && !f.active);
  if (failed.length && game.user.isGM) {
    ui.notifications.error(game.i18n.format("PENUMBRA.FeatureFailed", {
      features: failed.map(([name, f]) => `${name}${f.error ? ` (${f.error})` : ""}`).join(", ")
    }), { permanent: true });
  }

  // The standalone modules patch the same classes: running both doubles everything.
  const still = Object.values(LEGACY_IDS).filter(id => game.modules.get(id)?.active);
  if (still.length && game.user.isGM) {
    ui.notifications.warn(game.i18n.format("PENUMBRA.Migration.StillActive", { modules: still.join(", ") }), { permanent: true });
  }

  try { await migrateClient(); }
  catch (err) { console.error(`${MODULE_ID} | migration | client settings`, err); }
  try { await migrateWorld({ directional: directional.isActive() }); }
  catch (err) { console.error(`${MODULE_ID} | migration | world`, err); }
  try { await migrateVolumes(); }
  catch (err) { console.error(`${MODULE_ID} | migration | volumetrics`, err); }
});
