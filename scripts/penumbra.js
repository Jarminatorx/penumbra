/**
 * Penumbra: improved lights and shadows for Foundry VTT v14.
 *
 * One module, three features (each its own script, no cross-imports between
 * them), plus the Ambient Light panel and the migration:
 * - softShadows (soft-shadows.js): real penumbrae and finite wall shadows.
 * - spot (spot.js): a 3D spotlight faked in 2D, aimed at a target light.
 * - sun (sun.js): a directional sun orbiting the scene, with parallel shadows.
 * - light-config.js: the compact Ambient Light panel with Penumbra's per-light options.
 * - migration.js: copies the standalone modules' flags and settings, once.
 *
 * Each feature has a world master toggle (<feature>.enabled, reload to apply);
 * a feature that's off installs nothing (no patches, no hooks, no controls).
 *
 * API: game.modules.get("penumbra").api = { softShadows, spot, sun, migrate }.
 */

import { MODULE_ID, LEGACY_IDS, featureOn } from "./shared.js";
import * as softShadows from "./soft-shadows.js";
import * as spot from "./spot.js";
import * as sun from "./sun.js";
import * as lightConfig from "./light-config.js";
import { migrateWorld, migrateClient } from "./migration.js";

const FEATURES = { softShadows, spot, sun };

Hooks.once("init", () => {
  lightConfig.registerSettings();
  game.settings.register(MODULE_ID, "migration", {
    scope: "world", config: false, type: String, default: ""
  });
  for (const feature of Object.values(FEATURES)) feature.registerSettings();

  for (const [name, feature] of Object.entries(FEATURES)) {
    if (!featureOn(name)) continue;
    try { feature.init(); }
    catch (err) { console.error(`${MODULE_ID} | ${name} failed to start`, err); }
  }
  lightConfig.init();
});

Hooks.once("ready", async () => {
  const mod = game.modules.get(MODULE_ID);
  if (mod) {
    mod.api = { migrate: options => migrateWorld({ ...options, force: true }) };
    for (const [name, feature] of Object.entries(FEATURES)) {
      if (feature.isActive()) mod.api[name] = feature.ready();
    }
  }

  // The standalone modules patch the same classes: running both doubles everything.
  const still = Object.values(LEGACY_IDS).filter(id => game.modules.get(id)?.active);
  if (still.length && game.user.isGM) {
    ui.notifications.warn(game.i18n.format("PENUMBRA.Migration.StillActive", { modules: still.join(", ") }), { permanent: true });
  }

  try { await migrateClient(); }
  catch (err) { console.error(`${MODULE_ID} | migration | client settings`, err); }
  try { await migrateWorld(); }
  catch (err) { console.error(`${MODULE_ID} | migration | world`, err); }
});
