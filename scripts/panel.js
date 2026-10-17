/**
 * Penumbra's panel kit instance (kit/kit.js: vendored, shared with Slow Doors
 * and Heightmaps). Prefix "pn": every class, stored key and style sheet is
 * Penumbra's own, whatever kit version another module carries.
 */
import { MODULE_ID } from "./shared.js";
import { createKit } from "../kit/kit.js";

export const kit = createKit({
  prefix: "pn",
  storeKey: `${MODULE_ID}.lightConfig.collapsed`,
  i18n: {
    get menuHint() { return game.i18n.localize("PENUMBRA.FieldMenu.Hint"); },
    get menuError() { return game.i18n.localize("PENUMBRA.FieldMenu.Error"); }
  }
});
