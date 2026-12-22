import { MODULE_ID } from "../../core/ids.js";
import { defineFeature } from "../../host/lifecycle/feature.js";
import { lightMover, nudgeLights } from "./nudge.js";

function registerSettings() {
  game.settings.register(MODULE_ID, "lightConfig.compact", {
    name: "PENUMBRA.LightConfig.Compact.Name",
    hint: "PENUMBRA.LightConfig.Compact.Hint",
    scope: "client", config: true, type: Boolean, default: true
  });

  game.settings.register(MODULE_ID, "lightConfig.dragSnap", {
    name: "PENUMBRA.LightConfig.DragSnap.Name",
    hint: "PENUMBRA.LightConfig.DragSnap.Hint",
    scope: "client", config: true, type: String, default: "fine",
    choices: {
      core: "PENUMBRA.LightConfig.DragSnap.Core",
      fine: "PENUMBRA.LightConfig.DragSnap.Fine",
      finer: "PENUMBRA.LightConfig.DragSnap.Finer",
      free: "PENUMBRA.LightConfig.DragSnap.Free"
    }
  });

  // Q / E on the Lighting layer (keybindings are init-only, so registered here):
  // directional lights change altitude, every other light its elevation.
  const precedence = CONST.KEYBINDING_PRECEDENCE?.PRIORITY;
  game.keybindings.register(MODULE_ID, "lightRaise", {
    name: "PENUMBRA.Keys.Raise.Name",
    hint: "PENUMBRA.Keys.Raise.Hint",
    editable: [{ key: "KeyE" }],
    repeat: true,
    precedence,
    onDown: () => nudgeLights(+1)
  });
  game.keybindings.register(MODULE_ID, "lightLower", {
    name: "PENUMBRA.Keys.Lower.Name",
    hint: "PENUMBRA.Keys.Lower.Hint",
    editable: [{ key: "KeyQ" }],
    repeat: true,
    precedence,
    onDown: () => nudgeLights(-1)
  });
  // WASD / the arrows move the selected lights (0.52.6; core only pans with them on the Lighting layer). Alt: a whole
  // square (directional lights: bigger turns). Shift + WASD is left to core.
  for (const [k, dir, keys] of [["lightUp", [0, -1], ["KeyW", "ArrowUp"]], ["lightDown", [0, 1], ["KeyS", "ArrowDown"]], ["lightLeft", [-1, 0], ["KeyA", "ArrowLeft"]], ["lightRight", [1, 0], ["KeyD", "ArrowRight"]]]) {
    game.keybindings.register(MODULE_ID, k, {
      name: `PENUMBRA.Keys.${k}.Name`, hint: "PENUMBRA.Keys.Move.Hint",
      editable: keys.flatMap(key => [{ key }, { key, modifiers: ["Alt"] }]),
      repeat: true,
      precedence,
      onDown: context => lightMover().press(dir, !!context?.isAlt)
    });
  }
}

// Foundry lists settings in the order they are registered: the light panel's sit above the features', and its
// listeners come after theirs. So the panel's settings and keys are a part of their own, ahead of the features.
export const feature = defineFeature({ id: "lightSettings", registerSettings });
