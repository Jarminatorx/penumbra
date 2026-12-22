import { FLAGS } from "../../core/flag-schema.js";
import { flagField, readFlag } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import { bounceFlags, given, typeBounces, sceneLook, worldGet } from "../../effects/bounce/index.js";
import { DEFAULT_SPREAD } from "../../core/bounce/simple.js";

const L = k => game.i18n.localize(`PENUMBRA.Bounce.${k}`);

// Each look field left blank takes the scene's or world's value, shown as its placeholder.
export function buildSheetSection(doc, ui) {
  const f = bounceFlags(doc);
  const own = readFlag(doc, FLAGS.bounce) ?? {};
  const look = sceneLook();
  const name = k => flagField(FLAGS.bounce, k);
  const lightType = typeInForce(doc);
  const byDefault = typeBounces(lightType) ? L("ModeDefaultOn") : L("ModeDefaultOff");
  // A value saved under an unticked Customize shows blank; the hidden override field clears that state on the next save.
  const ownVal = k => (f.override && given(own[k]) ? own[k] : "");
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-bounce";
  fieldset.dataset.pnKey = "pn:bounce";
  fieldset.innerHTML = `<legend><i class="fa-solid fa-sun pn-icon"></i>${L("Section")}</legend>
    <input type="hidden" name="${name("override")}" value="true">
    <div class="pn-grid">
      ${ui.row(L("On"), L("OnHint"), ui.select(name("mode"), f.mode, [["default", byDefault], ["on", L("ModeOn")], ["off", L("ModeOff")]]))}
      ${ui.row(L("Dim"), L("DimHint"), `<input type="checkbox" name="${name("dim")}" ${f.dim ? "checked" : ""}>`, { cls: "pn-bounce-dim" })}
      ${ui.row(L("Strength"), L("StrengthHint"), ui.range(name("strength"), ownVal("strength"), 0, 1, 0.01, "", { placeholder: look.strength }), { cls: "pn-bounce-look" })}
      ${ui.row(L("Spread"), L("SpreadHint"), ui.range(name("spread"), ownVal("spread"), 0, 1, 0.01, "", { placeholder: look.spread ?? DEFAULT_SPREAD }), { cls: "pn-bounce-look" })}
    </div>`;
  const mode = fieldset.querySelector(`[name="${name("mode")}"]`);
  const sync = () => {
    const on = mode.value === "on" || (mode.value === "default" && typeBounces(lightType));
    for (const r of fieldset.querySelectorAll(".pn-bounce-dim, .pn-bounce-look")) r.classList.toggle("pn-na", !on);
  };
  mode.addEventListener("change", sync);
  sync();
  return fieldset;
}

// The scene rows' values by key; "" where a row is left to the world's.
export function sceneSectionValues(box) {
  return Object.fromEntries([...box.querySelectorAll("[name]")].map(field => [field.name.split(".").at(-1), field.value]));
}

export function buildSceneSection(scene, ui) {
  const sc = readFlag(scene, FLAGS.bounce) ?? {};
  const name = k => flagField(FLAGS.bounce, k);
  const world = k => worldGet(k);
  const triState = (key, label, hint) => {
    const v = sc[key] === true || sc[key] === "on" ? "on" : sc[key] === false || sc[key] === "off" ? "off" : "";
    const w = world(key) ? L("ModeOn") : L("ModeOff");
    return ui.row(label, hint, ui.select(name(key), v, [["", `${L("SceneWorld")} (${w})`], ["on", L("ModeOn")], ["off", L("ModeOff")]]));
  };
  const look = (key, label, hint) => ui.row(label, hint, ui.range(name(key), given(sc[key]) ? sc[key] : "", 0, 1, 0.01, "", { placeholder: world(key) }));
  const box = document.createElement("div");
  box.className = "pn-grid pn-scene-bounce";
  box.innerHTML = `
    ${triState("directional", L("Types.directional.Name"), L("SceneTypeHint"))}
    ${triState("spot", L("Types.spot.Name"), L("SceneTypeHint"))}
    ${triState("point", L("Types.point.Name"), L("SceneTypeHint"))}
    ${triState("tokens", L("Tokens.Name"), L("SceneTypeHint"))}
    ${look("strength", L("Strength"), L("SceneLookHint"))}
    ${look("spread", L("Spread"), L("SceneLookHint"))}
`;
  return box;
}
