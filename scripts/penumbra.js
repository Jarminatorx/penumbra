/**
 * Penumbra: improved lights and shadows for Foundry VTT v14.
 *
 * The parts, in the order they start (docs/architecture.md, "Feature contract"). Each registers its settings, then
 * each that is switched on installs itself, both in this order. Listeners, wraps and frame work run in the order
 * they were added, so this list is the order of every chain: the first part to wrap a method is its outermost
 * handler. host/start.js runs the list and builds game.modules.get("penumbra").api from it.
 */

import { feature as general } from "./host/general-settings.js";
import { feature as lightSettings } from "./ui/light-settings.js";
import { feature as edgeClock } from "./host/edge-clock.js";
import { feature as interaction } from "./host/interaction.js";
import { feature as shapeFinish } from "./light/shape-finish.js";
import { feature as darkTargets } from "./light/dark-targets.js";
import { feature as softShadows } from "./effects/soft-shadows/index.js";
import { feature as exposure } from "./exposure.js";
import { feature as spot } from "./spot.js";
import { feature as directional } from "./directional.js";
import { feature as volumes } from "./volumes.js";
import { feature as bounce } from "./effects/bounce/index.js";
import { feature as elevated } from "./elevated.js";
import { feature as brightnessOff } from "./brightness-off.js";
import { feature as motion } from "./motion.js";
import { feature as live } from "./live.js";
import { feature as liveColors } from "./ui/live-colors.js";
import { feature as follow } from "./follow.js";
import { feature as sightPace } from "./host/sight-pace.js";
import { feature as gobo } from "./gobo.js";
import { feature as lightIcons } from "./light/control-icon.js";
import { feature as sceneControls } from "./ui/scene-controls.js";
import { feature as settingsPreview } from "./host/settings.js";
import { feature as perf } from "./ui/perf-panel.js";
import { feature as lightConfig } from "./ui/light-config.js";
import { feature as sceneConfig } from "./ui/scene-config.js";
import { feature as migration } from "./migration.js";
import { start } from "./host/start.js";

start([
  general,
  lightSettings,
  edgeClock,
  interaction,
  shapeFinish,
  darkTargets,
  softShadows,
  exposure,
  spot,
  directional,
  volumes,
  bounce,
  elevated,
  brightnessOff,
  motion,
  live,
  liveColors,
  follow,
  sightPace,
  gobo,
  lightIcons,
  sceneControls,
  settingsPreview,
  perf,
  lightConfig,
  sceneConfig,
  migration
]);
