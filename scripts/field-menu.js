/**
 * The light sheet's field menu: right-click a row (its label or its control)
 * for that field's options. Shift + right-click: the browser's own menu.
 *
 * - A greyed line saying where the value comes from (this light, a preset,
 *   the default).
 * - Reset to previous value (as when the sheet opened; its red mark goes).
 * - Reset to default value (the scene's / world's for Penumbra's fields with
 *   one, the built-in default otherwise, Foundry's for Foundry's fields).
 * - Reset to preset value / Update preset with this value (the preset last
 *   applied; built-ins can't be updated).
 * - Set as world default (fields that have one: bulb size, shadow darkness,
 *   bounce strength / lift / colour, the volumetrics look).
 * - Copy value / Paste value (between lights' sheets, this client).
 * - Apply to selected lights (this field only).
 * Right-click a section's heading: reset the whole section to its previous or
 * default values.
 *
 * Everything goes through the field itself (set, then input + change events),
 * so the sheet's live writing, Preview and red marks work as for typing.
 */

import { MODULE_ID, lightKind } from "./shared.js";
import * as presets from "./presets.js";
import * as spot from "./spot.js";
import * as directional from "./directional.js";
import * as bounce from "./bounce.js";
import { DEFAULTS as VOLUME_DEFAULTS } from "./volume-geometry.js";
import { kit } from "./panel.js";
import { GOBO_DEFAULTS } from "./gobo.js";
import { FX_DEFAULTS } from "../kit/fx.js";

const L = k => game.i18n.localize(`PENUMBRA.FieldMenu.${k}`);
const F = (k, d) => game.i18n.format(`PENUMBRA.FieldMenu.${k}`, d);
const FLAGS = `flags.${MODULE_ID}.`;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dig = (o, path) => path.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o);
const blank = v => v === null || v === undefined || v === "";

/* -------------------------------------------- */
/*  Fields                                      */
/* -------------------------------------------- */

/** Show a value in a field and let the sheet react as if typed (the panel kit's). */
export const setFieldValue = (el, v) => kit.setFieldValue(el, v);

/** A value as the menu shows it. */
function show(v, el) {
  if (blank(v)) return el?.placeholder ? F("Blank", { value: el.placeholder }) : "—";
  if (typeof v === "boolean") return v ? L("On") : L("Off");
  if (typeof v === "number") return String(Math.round(v * 1000) / 1000);
  if (el?.tagName === "SELECT") return [...el.options].find(o => o.value === String(v))?.textContent?.trim() ?? String(v);
  return String(v);
}

/**
 * The default for a field: { value } (null = blank, the field's placeholder
 * shows the default it stands for) or null when there's none to go back to.
 */
export const RADIUS_DEFAULTS = { "config.dim": 50, "config.bright": 20 };
export function defaultFor(doc, name, el) {
  if (el?.type === "number" && el.placeholder) return { value: null };
  // 0.53.5: Light Radius resets to Dim 50, Bright 20 (scene units; the user's pick): core's 0 left a light with no light.
  if (name in RADIUS_DEFAULTS) return { value: RADIUS_DEFAULTS[name] };
  if (name.startsWith("config.") || name === "walls" || name === "vision") {
    let v;
    try {
      const field = doc?.constructor?.schema?.getField?.(name);
      v = typeof field?.initial === "function" ? field.initial() : field?.initial;
    } catch { v = undefined; }
    if (v === undefined && name.startsWith("config.")) v = dig(presets._test.BASE_CONFIG, name.slice(7));
    if (v === undefined && (name === "walls" || name === "vision")) v = name === "walls";
    return v === undefined ? null : { value: v };
  }
  if (!name.startsWith(FLAGS)) return null;
  const [feature, ...rest] = name.slice(FLAGS.length).split(".");
  const key = rest.join(".");
  switch (feature) {
    case "shadows": return key === "mode" ? { value: "default" } : null;
    case "spot": return key in spot.BEAM_DEFAULTS ? { value: spot.BEAM_DEFAULTS[key] } : null;
    case "directional": return key in directional.DEFAULTS && !/epoch/i.test(key) ? { value: directional.DEFAULTS[key] } : null;
    case "bounce": {
      if (key === "mode") return { value: "default" };
      const look = bounce.sceneLook?.();
      return look && key in look ? { value: look[key] } : null;
    }
    case "volumes": {
      if (key === "useDefaults") return { value: true };
      if (key === "enabled") return null;
      const v = dig(VOLUME_DEFAULTS, key);
      return v === undefined ? (/\.tint$/.test(key) || key === "distance" ? { value: null } : null) : { value: v };
    }
    case "gobo": {
      // 0.50.26: the gobo's own table and kit fx.js's (Ripple, Swirl…); Scale X / Y blank = the light's own default.
      if (key === "scaleX" || key === "scaleY") return { value: null };
      if (key === "tile") return { value: lightKind(doc) === "spot" || lightKind(doc) === "target" ? "off" : "repeat" };   // a Flat lamp repeated before 0.50.26
      const table = { ...GOBO_DEFAULTS, ...FX_DEFAULTS };
      return key in table ? { value: table[key] } : null;
    }
    default: return null;
  }
}

/** The world setting a field's value can become (string key, or { look: path } for the volumetrics look). */
export function worldTarget(doc, name) {
  if (name === `${FLAGS}shadows.size`) return lightKind(doc) === "directional" ? "softShadows.directionalSize" : null;
  if (name === `${FLAGS}shadows.bulb`) return "softShadows.bulbSize";
  if (name === `${FLAGS}shadows.darkness`) return "softShadows.shadowStrength";
  const m = name.match(/^flags\.penumbra\.bounce\.(strength|toe|floorBlend)$/);
  if (m) return `bounce.${m[1]}`;
  if (name.startsWith(`${FLAGS}volumes.`) && !/\.(enabled|useDefaults)$/.test(name)) return { look: name.slice(`${FLAGS}volumes.`.length) };
  return null;
}

async function setWorldDefault(target, value) {
  if (typeof target === "string") return game.settings.set(MODULE_ID, target, value);
  const look = foundry.utils.deepClone(game.settings.get(MODULE_ID, "volumes.look") ?? {});
  const ks = target.look.split(".");
  let o = look;
  for (const k of ks.slice(0, -1)) o = (o[k] && typeof o[k] === "object") ? o[k] : (o[k] = {});
  o[ks.at(-1)] = value;
  return game.settings.set(MODULE_ID, "volumes.look", look);
}

/** Selected lights a field can go to (spot / directional settings only to their own kind). */
function otherSelected(doc, name) {
  const kindNeeded = name.startsWith(`${FLAGS}spot.`) ? "spot" : name.startsWith(`${FLAGS}directional.`) ? "directional" : null;
  return (canvas?.lighting?.controlled ?? []).map(l => l.document)
    .filter(d => d && d.id !== doc.id && (!kindNeeded || lightKind(d) === kindNeeded));
}

const closeMenu = () => kit.menu.close();

/** The menu's items for one field. */
async function fieldItems(ctx, el) {
  const { session, fieldValue, getPath, same } = ctx;
  const doc = session.doc;
  const name = el.getAttribute("name");
  const was = getPath(session.snapshot, name);
  const now = fieldValue(el, was);
  const def = defaultFor(doc, name, el);
  const presetName = doc.flags?.[MODULE_ID]?.preset ?? null;
  const preset = presetName ? await presets.findPreset(presetName) : null;
  const pv = preset ? presets.presetValue(preset, name) : undefined;
  const builtin = presetName ? presets.isBuiltin(presetName) : false;
  const inPreset = presets.presetPath(name) !== null;
  const world = worldTarget(doc, name);
  const others = otherSelected(doc, name);

  const from = preset && pv !== undefined && same(now, pv) ? F("FromPreset", { name: presetName })
    : def && same(now, def.value) ? L("FromDefault")
    : L("FromLight");
  return [
    { info: true, label: from },
    { label: F("ResetPrevious", { value: show(was, el) }), icon: "fa-solid fa-rotate-left", disabled: same(now, was), action: () => setFieldValue(el, was ?? null) },
    { label: def ? F("ResetDefault", { value: show(def.value, el) }) : L("ResetDefaultNone"), icon: "fa-solid fa-arrow-rotate-left", disabled: !def || same(now, def.value), action: () => setFieldValue(el, def.value) },
    { label: pv !== undefined ? F("ResetPreset", { value: show(pv, el) }) : L("ResetPresetNone"), icon: "fa-solid fa-swatchbook", disabled: pv === undefined || same(now, pv), action: () => setFieldValue(el, pv) },
    { label: presetName && !builtin && inPreset ? F("UpdatePreset", { name: presetName }) : builtin ? F("UpdatePresetBuiltin", { name: presetName }) : L("UpdatePresetNone"),
      icon: "fa-solid fa-floppy-disk", disabled: !presetName || builtin || !inPreset || (pv !== undefined && same(now, pv)),
      action: async () => { if (await presets.updatePresetValue(presetName, name, now)) ui.notifications?.info(F("PresetUpdated", { name: presetName })); } },
    { label: L("SetWorld"), icon: "fa-solid fa-globe", disabled: !world || blank(now),
      action: async () => { await setWorldDefault(world, now); ui.notifications?.info(L("WorldSet")); } },
    kit.menu.copyItem(el, now, L("Copy")),
    kit.menu.pasteItem(el, { some: v => F("Paste", { value: v }), none: L("PasteNone") }, show),
    { label: others.length ? F("ApplySelected", { n: others.length }) : L("ApplySelectedNone"), icon: "fa-solid fa-object-group", disabled: !others.length,
      action: async () => {
        await doc.parent.updateEmbeddedDocuments("AmbientLight", others.map(d => ({ _id: d.id, [name]: now })));
        ui.notifications?.info(F("Applied", { n: others.length }));
      } }
  ];
}

/** Items for a whole section (its heading). */
function sectionItems(ctx, fields) {
  const { session, fieldValue, getPath, same } = ctx;
  const changed = fields.filter(el => !same(fieldValue(el, getPath(session.snapshot, el.getAttribute("name"))), getPath(session.snapshot, el.getAttribute("name"))));
  const withDefault = fields.map(el => [el, defaultFor(session.doc, el.getAttribute("name"), el)]).filter(([, d]) => d);
  return [
    { label: L("SectionPrevious"), icon: "fa-solid fa-rotate-left", disabled: !changed.length,
      action: () => { for (const el of changed) setFieldValue(el, getPath(session.snapshot, el.getAttribute("name")) ?? null); } },
    { label: L("SectionDefault"), icon: "fa-solid fa-arrow-rotate-left", disabled: !withDefault.length,
      action: () => { for (const [el, d] of withDefault) setFieldValue(el, d.value); } }
  ];
}

/**
 * Install the menu on a light sheet (each render; replaces the last one), through the panel kit.
 * ctx: { session, liveFields(root), fieldValue(el, like), getPath, same }.
 */
export function attach(root, ctx) {
  kit.menu.attach(root, {
    fields: () => ctx.liveFields(root),
    fieldItems: el => fieldItems(ctx, el),
    sectionItems: fields => sectionItems(ctx, fields),
    enabled: () => !!game.user?.isGM
  });
}

export const _test = { defaultFor, worldTarget, closeMenu, getClipboard: () => kit.menu.clipboard() };
