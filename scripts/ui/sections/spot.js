import { FLAGS } from "../../core/flag-schema.js";
import { flagField } from "../../host/scene/flags.js";
import { beamConfig, isDim } from "../../light/types/spot/flags.js";

const L = key => game.i18n.localize(`PENUMBRA.Spot.${key}`);

// Core fields a spotlight source ignores; layout.js hides their rows.
export const SOURCE_IGNORED_FIELDS = ["config.bright", "config.dim", "config.angle", "config.attenuation", "rotation"];

export function buildSheetSection(doc, ui) {
  const cfg = beamConfig(doc);
  const name = key => flagField(FLAGS.spot, key);
  const units = canvas.scene?.grid?.units || "";
  const link = `<input type="hidden" name="${name("role")}" value="source"><input type="hidden" name="${name("targetId")}" value="${cfg.targetId ?? ""}">`;
  return ui.section("pn:spot", L("Section"), link + ui.grid([
    ui.row(L("Cone"), L("ConeHint"), ui.range(name("cone"), cfg.cone, { min: 2, max: 170, step: 1, unit: "°" })),
    ui.row(L("Penumbra"), L("PenumbraHint"), ui.range(name("penumbra"), cfg.penumbra, { min: -30, max: 30, step: 0.5, unit: "°" })),
    ui.row(L("Dropoff"), L("DropoffHint"), ui.range(name("dropoff"), cfg.dropoff, { min: 0, max: 30, step: 0.5 })),
    ui.row(L("Falloff"), L("FalloffHint"), ui.range(name("falloff"), cfg.falloff, { min: 0, max: 1, step: 0.05 })),
    ui.row(L("Range"), L("RangeHint"), ui.number(name("range"), cfg.range, { min: 1, unit: units })),
    ui.row(L("Dim"), L("DimHint"), ui.checkbox(name("dim"), isDim(cfg)))
  ].join("")), { icon: "penumbra-icon penumbra-icon-spot", cls: "pn-spot" });
}
