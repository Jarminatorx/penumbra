import { defineFeature, isRunning } from "../../host/lifecycle/feature.js";
import { armPlacement } from "../../light/types/spot/placement.js";
import * as directional from "../../light/types/directional/index.js";
import { reportError } from "../../core/report.js";

function addSpotTool(controls) {
  if (!game.user.isGM || !controls?.lighting?.tools) return;
  controls.lighting.tools["penumbra-spot-add"] = {
    name: "penumbra-spot-add",
    title: "PENUMBRA.Spot.Tools.Add",
    icon: "penumbra-icon penumbra-icon-spot",
    button: true,
    order: 101,
    onChange: () => armPlacement()
  };
}

function addDirectionalTool(controls) {
  if (!game.user.isGM || !controls?.lighting?.tools) return;
  controls.lighting.tools["penumbra-directional-add"] = {
    name: "penumbra-directional-add",
    title: "PENUMBRA.Directional.Tools.Add",
    // Our own icon (icons/directional.svg, as a CSS mask): an arrow under the sky.
    icon: "penumbra-icon penumbra-icon-directional",
    button: true,
    order: 100,
    onChange: () => directional.createDirectional().catch(err => {
      reportError(`directional | failed to create a directional light`, err);
      ui.notifications.error(game.i18n.localize("PENUMBRA.Directional.Error"));
    })
  };
}

// The Lighting controls gain an Add tool for each type whose feature runs.
function init(host) {
  if (isRunning("spot")) host.on("getSceneControlButtons", addSpotTool);
  if (isRunning("directional")) host.on("getSceneControlButtons", addDirectionalTool);
}

export const feature = defineFeature({ id: "sceneControls", init });
