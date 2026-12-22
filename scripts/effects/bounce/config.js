import { FLAGS } from "../../core/flag-schema.js";
import { spreadCurve, DEFAULT_SPREAD } from "../../core/bounce/simple.js";
import { readFlag } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import { previewedSetting } from "../../host/settings/values.js";
import { S } from "./state.js";

/*
 * Settings, three levels (each fills in what the one above leaves blank):
 * - world (module settings): the look (Strength, Spread) and which types of light bounce (directional, spotlights,
 *   point lights, token lights);
 * - scene (flags.penumbra.bounce on the Scene, from its config sheet): any
 *   of the same, blank = the world's;
 * - light (flags.penumbra.bounce on the light): mode "default" (as its type
 *   does in this scene) / "on" / "off", and its own look (each blank: the scene's / world's).
 */
const LOOK = ["strength", "spread"];
const LIGHT_TYPES = { directional: "directional", spot: "spot", point: "point", token: "tokens" };
// The settings window's unsaved value first (live preview).
export const worldGet = k => previewedSetting(S(k));
// The viewed scene's unsaved Bounce values while its configuration sheet is open, or null.
let scenePreview = null;
export function previewScene(values) { scenePreview = values; }
const sceneBounce = () => ({ ...readFlag(canvas?.scene, FLAGS.bounce), ...scenePreview });
export const given = v => v !== null && v !== undefined && v !== "";

/** The look for this scene: the world's, with the scene's values over it. */
export function sceneLook() {
  const out = { ...FLAGS.bounce.defaults }, sc = sceneBounce();
  for (const k of LOOK) {
    const w = Number(worldGet(k));
    if (Number.isFinite(w)) out[k] = w;
    if (given(sc[k]) && Number.isFinite(Number(sc[k]))) out[k] = Number(sc[k]);
  }
  return out;
}

/** Does this type of light ("directional", "spot", "point", "token") bounce in this scene, by default? */
export function typeBounces(lightType) {
  const key = LIGHT_TYPES[lightType];
  if (!key) return false;
  const sc = sceneBounce()[key];
  if (sc === true || sc === "on") return true;
  if (sc === false || sc === "off") return false;
  return !!worldGet(key);
}

/** A light's own bounce mode: "default" | "on" | "off" (an old `on` checkbox counts as on / off). */
function modeOf(own) {
  if (["on", "off", "default"].includes(own?.mode)) return own.mode;
  if (own?.on === true) return "on";
  if (own?.on === false) return "off";
  return "default";
}

/** A light's bounce config, resolved: { on, mode, override, dim, strength, spread }. */
export function bounceFlags(doc) {
  const own = readFlag(doc, FLAGS.bounce) ?? {};
  const out = sceneLook();
  const mode = modeOf(own);
  const k = typeInForce(doc);
  out.mode = mode;
  // A light's own look applies whenever given (blank: the scene's / world's). Before 0.24.0 a Customize box
  // had to be ticked; a light that had it unticked keeps ignoring the values it had saved then.
  out.override = !(own.override === false || own.override === "false");
  // Counts as dim light (game rules: vision, stealth): on unless switched off.
  out.dim = own.dim !== false;
  out.on = mode === "on" || (mode === "default" && typeBounces(k === "target" ? null : k));
  if (out.override) for (const key of LOOK) if (given(own[key]) && Number.isFinite(Number(own[key]))) out[key] = Number(own[key]);
  return out;
}

export const num = (v, d) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));

/** A light's Spread (its own, else the scene's / world's): 0.1 to 3. */
export const spreadOf = cfg => spreadCurve(num(cfg?.spread, DEFAULT_SPREAD));
