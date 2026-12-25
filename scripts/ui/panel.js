// The "pn" prefix keeps every class, stored key and style sheet Penumbra's own, whatever kit version another module carries.
import { MODULE_ID } from "../core/ids.js";
import { createKit } from "../../node_modules/panel-kit/components/index.js";

export const kit = createKit({
  prefix: "pn",
  storeKey: `${MODULE_ID}.lightConfig.collapsed`,
  i18n: {
    get menuHint() { return game.i18n.localize("PENUMBRA.FieldMenu.Hint"); },
    get menuError() { return game.i18n.localize("PENUMBRA.FieldMenu.Error"); },
    defaultChoice: value => game.i18n.format("PENUMBRA.Panel.DefaultChoice", { value })
  }
});
