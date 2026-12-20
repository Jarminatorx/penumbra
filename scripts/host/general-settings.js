import { MODULE_ID } from "../core/ids.js";
import { lightBlend } from "./brightness.js";
import { qualityLevel } from "./quality.js";

/**
 * Register the general settings (penumbra.js, during init). Changes are
 * announced with hooks the features listen to: penumbraQuality, penumbraDebug.
 */
export function registerGeneralSettings() {
  game.settings.register(MODULE_ID, "general.quality", {
    name: "PENUMBRA.General.Quality.Name",
    hint: "PENUMBRA.General.Quality.Hint",
    scope: "client", config: true, type: String, default: "auto",
    choices: {
      auto: "PENUMBRA.General.Quality.Auto",
      1: "PENUMBRA.General.Quality.L1", 2: "PENUMBRA.General.Quality.L2", 3: "PENUMBRA.General.Quality.L3",
      4: "PENUMBRA.General.Quality.L4", 5: "PENUMBRA.General.Quality.L5"
    },
    onChange: () => Hooks.callAll("penumbraQuality", qualityLevel())
  });
  // Lights adding up (0.49): 0 as core (only the brightest light at each point), 1 each light's own part added
  // over the others, eased (never past full). Drawing only: what tokens can see doesn't change.
  game.settings.register(MODULE_ID, "general.lightBlend", {
    name: "PENUMBRA.General.LightBlend.Name",
    hint: "PENUMBRA.General.LightBlend.Hint",
    scope: "world", config: true, type: Number, default: 1, range: { min: 0, max: 1, step: 0.05 },
    onChange: () => Hooks.callAll("penumbraLightBlend", lightBlend())
  });
  // A light's Brightness on a curve (0.50): how bright a light at Brightness 0.5 shows the map (1 = core: full);
  // Brightness 1 is always full. Lights start dimmer and have room to add up where they overlap.
  game.settings.register(MODULE_ID, "general.brightnessAt", {
    name: "PENUMBRA.General.BrightnessAt.Name",
    hint: "PENUMBRA.General.BrightnessAt.Hint",
    scope: "world", config: true, type: Number, default: 0.5, range: { min: 0.1, max: 1, step: 0.05 },
    onChange: () => Hooks.callAll("penumbraLightBlend", lightBlend())
  });
  // Live colour pickers (0.52.1, a setting since 0.52.3): every colour swatch in Foundry updates as you click.
  game.settings.register(MODULE_ID, "general.liveColors", {
    name: "PENUMBRA.General.LiveColors.Name",
    hint: "PENUMBRA.General.LiveColors.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: v => Hooks.callAll("penumbraLiveColors", !!v)
  });
  game.settings.register(MODULE_ID, "general.debug", {
    name: "PENUMBRA.General.Debug.Name",
    hint: "PENUMBRA.General.Debug.Hint",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: v => Hooks.callAll("penumbraDebug", !!v)
  });
}
