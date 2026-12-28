// The parts, in the order they start: each registers its settings, then each switched-on part installs itself.
// Listeners, wraps and frame work run in the order they were added, so the list given to start() is the order of every chain.

import { feature as general } from "./host/settings/general.js";
import { feature as lightSettings } from "./ui/canvas/keys.js";
import { feature as edgeClock } from "./host/walls/edge-clock.js";
import { feature as interaction } from "./host/frame/interaction.js";
import { feature as lightReading } from "./light/reading.js";
import { feature as shapeFinish } from "./light/shape/finish.js";
import { feature as darkTargets } from "./light/look/dark-targets.js";
import { feature as lightBlend } from "./light/look/blend.js";
import { feature as softShadows } from "./effects/soft-shadows/index.js";
import { feature as shade } from "./light/look/shade.js";
import { feature as exposure } from "./effects/exposure.js";
import { feature as spot } from "./light/types/spot/index.js";
import { feature as directional } from "./light/types/directional/index.js";
import { feature as volumes } from "./effects/volumes/index.js";
import { feature as bounce } from "./effects/bounce/index.js";
import { feature as dimStatus } from "./effects/dim-status.js";
import { feature as elevated } from "./light/types/point/elevated.js";
import { feature as brightnessOff } from "./light/look/brightness-off.js";
import { feature as motion } from "./light/animate/motion.js";
import { feature as live } from "./light/animate/live.js";
import { feature as follow } from "./light/animate/follow.js";
import { feature as sightPace } from "./host/frame/sight-pace.js";
import { feature as gobo } from "./light/gobo/index.js";
import { feature as lightIcons } from "./light/marker/control-icon.js";
import { feature as sceneControls } from "./ui/canvas/scene-controls.js";
import { feature as settingsPreview } from "./host/settings/values.js";
import { feature as perf } from "./ui/settings/perf-panel.js";
import { feature as lightConfig } from "./ui/light-sheet/index.js";
import { feature as sceneConfig } from "./ui/scene-config.js";
import { feature as migration } from "./host/settings/migration.js";
import { offerLightWindow } from "./ui/light-sheet/sheet.js";
import { start } from "./host/lifecycle/start.js";

offerLightWindow();

start([
  general,
  lightSettings,
  edgeClock,
  interaction,
  lightReading,
  shapeFinish,
  darkTargets,
  lightBlend,
  softShadows,
  shade,
  exposure,
  spot,
  directional,
  volumes,
  bounce,
  dimStatus,
  elevated,
  brightnessOff,
  motion,
  live,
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
