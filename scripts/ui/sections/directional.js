import { FLAGS, normalAltitude } from "../../core/flag-schema.js";
import { flagField } from "../../host/scene/flags.js";
import { dirFlags } from "../../light/types/directional/flags.js";

const L = key => game.i18n.localize(`PENUMBRA.Directional.${key}`);

// Core fields a directional light ignores; layout.js hides their rows.
export const IGNORED_FIELDS = ["config.bright", "config.dim", "config.angle", "config.attenuation", "elevation"];

// The clock anchors are hidden fields so a save keeps them.
export function buildSheetSection(doc, ui) {
  const f = dirFlags(doc) ?? FLAGS.directional.defaults;
  const name = k => flagField(FLAGS.directional, k);
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-directional";
  fieldset.dataset.pnKey = "pn:directional";
  fieldset.innerHTML = `<legend><i class="penumbra-icon penumbra-icon-directional pn-icon"></i>${L("Section")}</legend>
    <input type="hidden" name="${name("epoch")}" value="${Number(f.epoch) || 0}">
    <input type="hidden" name="${name("worldEpoch")}" value="${Number(f.worldEpoch) || 0}">
    <div class="pn-grid">
      ${ui.row(L("Altitude"), L("AltitudeHint"), ui.range(name("altitude"), normalAltitude(f.altitude), ...FLAGS.directional.limits.altitude, 1, "°"))}
      ${ui.row(L("Orbit"), L("OrbitHint"), ui.select(name("orbit"), f.orbit, [["off", L("OrbitOff")], ["realtime", L("OrbitRealtime")], ["worldtime", L("OrbitWorldtime")]]))}
      ${ui.row(L("Speed"), L("SpeedHint"), ui.number(name("speed"), f.speed, { step: 0.1, unit: L("SpeedUnit") }), { cls: "pn-orbit-realtime" })}
      ${ui.row(L("DayLength"), L("DayLengthHint"), ui.number(name("dayLength"), f.dayLength, { min: 0.01, step: 0.01, unit: L("DayLengthUnit") }), { cls: "pn-orbit-worldtime" })}
    </div>`;
  const mode = fieldset.querySelector(`[name="${name("orbit")}"]`);
  const sync = () => {
    fieldset.querySelector(".pn-orbit-realtime")?.classList.toggle("pn-na", mode.value !== "realtime");
    fieldset.querySelector(".pn-orbit-worldtime")?.classList.toggle("pn-na", mode.value !== "worldtime");
  };
  mode.addEventListener("change", sync);
  sync();
  return fieldset;
}
