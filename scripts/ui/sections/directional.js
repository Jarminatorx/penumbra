import { FLAGS, normalAltitude } from "../../core/flag-schema.js";
import { kit } from "../panel.js";
import { flagField } from "../../host/scene/flags.js";
import { dirFlags } from "../../light/types/directional/flags.js";

const L = key => game.i18n.localize(`PENUMBRA.Directional.${key}`);

// Core fields a directional light ignores; layout.js hides their rows.
export const IGNORED_FIELDS = ["config.bright", "config.dim", "config.angle", "config.attenuation", "elevation"];

// The clock anchors are hidden fields so a save keeps them.
export function buildSheetSection(doc, ui) {
  const f = dirFlags(doc) ?? FLAGS.directional.defaults;
  const name = k => flagField(FLAGS.directional, k);
  const anchors = ["epoch", "worldEpoch"].map(k => `<input type="hidden" name="${name(k)}" value="${Number(f[k]) || 0}">`).join("");
  const fieldset = ui.section("pn:directional", L("Section"), anchors + ui.grid([
    ui.row(L("Altitude"), L("AltitudeHint"), ui.range(name("altitude"), normalAltitude(f.altitude), { min: FLAGS.directional.limits.altitude[0], max: FLAGS.directional.limits.altitude[1], step: 1, unit: "°" })),
    ui.row(L("Orbit"), L("OrbitHint"), ui.select(name("orbit"), f.orbit, [["off", L("OrbitOff")], ["realtime", L("OrbitRealtime")], ["worldtime", L("OrbitWorldtime")]])),
    ui.row(L("Speed"), L("SpeedHint"), ui.number(name("speed"), f.speed, { step: 0.1, unit: L("SpeedUnit") }), { types: "realtime" }),
    ui.row(L("DayLength"), L("DayLengthHint"), ui.number(name("dayLength"), f.dayLength, { min: 0.01, step: 0.01, unit: L("DayLengthUnit") }), { types: "worldtime" })
  ].join("")), { icon: "penumbra-icon penumbra-icon-directional", cls: "pn-directional" });
  kit.followSelect(fieldset, fieldset, `[name="${name("orbit")}"]`);
  return fieldset;
}
