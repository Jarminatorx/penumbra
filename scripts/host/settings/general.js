import { MODULE_ID } from "../../core/ids.js";
import { filterLevel, lightAppears, lightBlend, luminosityOf } from "../render/brightness.js";
import { defineFeature } from "../lifecycle/feature.js";
import { qualityLevel } from "./quality.js";

// Changes are announced with hooks the features listen to.
function registerSettings() {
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
  // 0 as core (only the brightest light at each point), 1 each light added over the others. Drawing only: token vision stays as it is.
  game.settings.register(MODULE_ID, "general.lightBlend", {
    name: "PENUMBRA.General.LightBlend.Name",
    hint: "PENUMBRA.General.LightBlend.Hint",
    scope: "world", config: true, type: Number, default: 1, range: { min: 0, max: 1, step: 0.05 },
    onChange: () => Hooks.callAll("penumbraLightBlend", lightBlend())
  });
  // How bright a light at Brightness 0.5 shows the map (1 = core: full); Brightness 1 is always full.
  game.settings.register(MODULE_ID, "general.brightnessAt", {
    name: "PENUMBRA.General.BrightnessAt.Name",
    hint: "PENUMBRA.General.BrightnessAt.Hint",
    scope: "world", config: true, type: Number, default: 0.5, range: { min: 0.1, max: 1, step: 0.05 },
    onChange: () => Hooks.callAll("penumbraLightBlend", lightBlend())
  });
  game.settings.register(MODULE_ID, "general.debug", {
    name: "PENUMBRA.General.Debug.Name",
    hint: "PENUMBRA.General.Debug.Hint",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: v => Hooks.callAll("penumbraDebug", !!v)
  });
  // For comparing the two paces (docs/behaviour-notes.md, note 12); it goes once one is chosen.
  game.settings.register(MODULE_ID, "general.sightPace", {
    name: "PENUMBRA.General.SightPace.Name",
    hint: "PENUMBRA.General.SightPace.Hint",
    scope: "client", config: true, type: String, default: "30",
    choices: { 30: "PENUMBRA.General.SightPace.P30", 10: "PENUMBRA.General.SightPace.P10" }
  });
}

function init(host) {
  // Foundry's Performance Mode changing moves "auto" quality too.
  host.on("clientSettingChanged", key => { if (key === "core.performanceMode") Hooks.callAll("penumbraQuality", qualityLevel()); });
}

export const feature = defineFeature({
  id: "general",
  registerSettings,
  init,
  api: {
    // How bright a light shows, 0–1, for Wall Murals' glass glow.
    lightAppears: source => lightAppears(luminosityOf(source)),
    // How much of an image filter (gobo, mural glass) a light's background layer shows, 0–1, by its Brightness.
    filterLevel: source => filterLevel(luminosityOf(source)),
    // 1 (Lowest) to 5, "auto" worked out; the penumbraQuality hook carries each new level.
    qualityLevel
  }
});
