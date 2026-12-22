/**
 * Penumbra's panel kit instance (the panel-kit npm package, shared with Slow
 * Doors). Prefix "pn": every class, stored key and style sheet is
 * Penumbra's own, whatever kit version another module carries.
 */
import { MODULE_ID } from "../core/ids.js";
import { createKit } from "../../node_modules/panel-kit/kit.js";

export const kit = createKit({
  prefix: "pn",
  storeKey: `${MODULE_ID}.lightConfig.collapsed`,
  i18n: {
    get menuHint() { return game.i18n.localize("PENUMBRA.FieldMenu.Hint"); },
    get menuError() { return game.i18n.localize("PENUMBRA.FieldMenu.Error"); }
  }
});
