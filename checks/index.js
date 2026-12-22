import { install } from "./panel/scripts/panel.js";
import { testPicker } from "./open-tests.js";

install("penumbra");

Hooks.on("penumbraPerfButtons", buttons => {
  if (game.user.isGM) buttons.push(testPicker());
});
