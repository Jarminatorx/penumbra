import { install } from "./panel/scripts/panel.js";
import { testPicker } from "./open-tests.js";

Hooks.once("init", () => {
  // foundry-test's own Guided Test module, on in test worlds, already shows the panel.
  if (!game.modules.get("guided-test")?.active) install();
});

Hooks.on("penumbraPerfButtons", buttons => {
  if (game.user.isGM) buttons.push(testPicker());
});
