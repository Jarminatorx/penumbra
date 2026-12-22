import { FLAGS } from "../../core/flag-schema.js";
import { flagField } from "../../host/scene/flags.js";
import { beamConfig, isDim } from "../../light/types/spot/flags.js";

const L = key => game.i18n.localize(`PENUMBRA.Spot.${key}`);

// Core fields a spotlight source ignores; layout.js hides their rows.
export const SOURCE_IGNORED_FIELDS = ["config.bright", "config.dim", "config.angle", "config.attenuation", "rotation"];

export function buildSheetSection(doc, ui) {
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-spot";
  fieldset.dataset.pnKey = "pn:spot";
  const cfg = beamConfig(doc);
  const name = key => flagField(FLAGS.spot, key);
  const units = canvas.scene?.grid?.units || "";
  fieldset.innerHTML = `<legend><i class="penumbra-icon penumbra-icon-spot pn-icon"></i>${L("Section")}</legend>
    <input type="hidden" name="${name("role")}" value="source">
    <input type="hidden" name="${name("targetId")}" value="${cfg.targetId ?? ""}">
    <div class="pn-grid">
      ${ui.row(L("Cone"), L("ConeHint"), ui.range(name("cone"), cfg.cone, 2, 170, 1, "°"))}
      ${ui.row(L("Penumbra"), L("PenumbraHint"), ui.range(name("penumbra"), cfg.penumbra, -30, 30, 0.5, "°"))}
      ${ui.row(L("Dropoff"), L("DropoffHint"), ui.range(name("dropoff"), cfg.dropoff, 0, 30, 0.5))}
      ${ui.row(L("Falloff"), L("FalloffHint"), ui.range(name("falloff"), cfg.falloff, 0, 1, 0.05))}
      ${ui.row(L("Range"), L("RangeHint"), ui.number(name("range"), cfg.range, { min: 1, step: "any", unit: units }))}
      ${ui.row(L("Dim"), L("DimHint"), `<input type="checkbox" name="${name("dim")}" ${isDim(cfg) ? "checked" : ""}>`)}
    </div>`;
  return fieldset;
}
