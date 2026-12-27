import { MODULE_ID } from "../../core/ids.js";
import { lightType, typeInForce } from "../../host/scene/lights.js";
import * as presets from "./presets.js";
import * as bounce from "../../effects/bounce/index.js";
import { FLAGS } from "../../core/flag-schema.js";
import { flagField, flagPrefix, readFlag } from "../../host/scene/flags.js";
import { kit } from "../panel.js";
import { saveWorldLook, worldLook } from "../../effects/volumes/config.js";
import { blank, fieldValue, getPath, liveFields, same } from "./form-values.js";
import { GOBO_FIELD_DEFAULTS } from "./gobo-geometry.js";
import { defaultTile } from "../../light/gobo/config.js";

const L = k => game.i18n.localize(`PENUMBRA.FieldMenu.${k}`);
const F = (k, d) => game.i18n.format(`PENUMBRA.FieldMenu.${k}`, d);
const PREFIX = flagPrefix();

// Sets the field as if typed, so the sheet's live writing, Preview and red marks follow.
export const setFieldValue = (el, v) => kit.setFieldValue(el, v);

function optionLabel(el, v) {
  const option = [...el.options].find(o => o.value === String(v));
  return option ? option.textContent.trim() : String(v);
}

function show(v, el) {
  if (blank(v) && el.tagName === "SELECT" && kit.valueInForce(el) !== null) return optionLabel(el, "");
  if (blank(v)) { const shown = el.placeholder; return shown ? F("Blank", { value: shown }) : "—"; }
  if (typeof v === "boolean") return v ? L("On") : L("Off");
  if (typeof v === "number") return String(Math.round(v * 1000) / 1000);
  return el.tagName === "SELECT" ? optionLabel(el, v) : String(v);
}

// In grid squares, as the presets' radii: 50 and 20 on a 5 ft grid.
const RADIUS_SQUARES = { "config.dim": 10, "config.bright": 4 };
const CORE_SWITCHES = { walls: true, vision: false };
const isFoundryField = name => name.startsWith("config.") || Object.hasOwn(CORE_SWITCHES, name);

function schemaInitial(doc, name) {
  const field = doc.constructor.schema.getField(name);
  if (!field) return undefined;
  return typeof field.initial === "function" ? field.initial() : field.initial;
}

function foundryDefault(doc, name) {
  let v = schemaInitial(doc, name);
  if (v === undefined) v = Object.hasOwn(CORE_SWITCHES, name) ? CORE_SWITCHES[name] : getPath(presets.BASE_CONFIG, name.slice(7));
  return v === undefined ? null : { value: v };
}

const SHADOWS_DEFAULTS = { mode: "default", tintDim: false };
const shadowsDefault = key => (key in SHADOWS_DEFAULTS ? { value: SHADOWS_DEFAULTS[key] } : null);
const spotDefault = key => (key in FLAGS.spot.defaults ? { value: FLAGS.spot.defaults[key] } : null);

function directionalDefault(key) {
  if (/epoch/i.test(key)) return null;
  return key in FLAGS.directional.defaults ? { value: FLAGS.directional.defaults[key] } : null;
}

function bounceDefault(key) {
  if (key === "mode") return { value: "default" };
  const look = bounce.sceneLook();
  return look && key in look ? { value: look[key] } : null;
}

const blankByDefault = key => /\.tint$/.test(key) || key === "distance";

function volumesDefault(key) {
  if (key === "useDefaults") return { value: true };
  if (key === "enabled") return null;
  const v = getPath(FLAGS.volumes.defaults, key);
  if (v !== undefined) return { value: v };
  return blankByDefault(key) ? { value: null } : null;
}

// Scale X / Y blank means the light's own default.
const GOBO_BLANK = ["scaleX", "scaleY"];

function goboDefault(key, doc) {
  if (GOBO_BLANK.includes(key)) return { value: null };
  if (key === "tile") return { value: defaultTile(typeInForce(doc)) };
  return key in GOBO_FIELD_DEFAULTS ? { value: GOBO_FIELD_DEFAULTS[key] } : null;
}

const FEATURE_DEFAULTS = new Map([
  [FLAGS.shadows.key, shadowsDefault],
  [FLAGS.spot.key, spotDefault],
  [FLAGS.directional.key, directionalDefault],
  [FLAGS.bounce.key, bounceDefault],
  [FLAGS.volumes.key, volumesDefault],
  [FLAGS.gobo.key, goboDefault]
]);

const blankIsDefault = el => !!el && (el.dataset.pnDefault !== undefined || (el.type === "number" && !!el.placeholder));

// { value: null } means blank: the field shows the default it stands for.
export function defaultFor(doc, name, el) {
  if (blankIsDefault(el)) return { value: null };
  // Core's default radius of 0 leaves a light with no light.
  if (name in RADIUS_SQUARES) return { value: RADIUS_SQUARES[name] * doc.parent.grid.distance };
  if (isFoundryField(name)) return foundryDefault(doc, name);
  if (!name.startsWith(PREFIX)) return null;
  const [feature, ...rest] = name.slice(PREFIX.length).split(".");
  const featureDefault = FEATURE_DEFAULTS.get(feature);
  return featureDefault ? featureDefault(rest.join("."), doc) : null;
}

// A string names a world setting; { look: path } names a path in the volumetrics look.
function worldTarget(doc, name) {
  if (name === flagField(FLAGS.shadows, "size")) return typeInForce(doc) === "directional" ? "softShadows.directionalSize" : null;
  if (name === flagField(FLAGS.shadows, "bulb")) return "softShadows.bulbSize";
  if (name === flagField(FLAGS.shadows, "darkness")) return "softShadows.shadowStrength";
  if (name === flagField(FLAGS.bounce, "strength")) return "bounce.strength";
  if (name.startsWith(flagPrefix(FLAGS.volumes)) && !/\.(enabled|useDefaults)$/.test(name)) return { look: name.slice(flagPrefix(FLAGS.volumes).length) };
  return null;
}

async function setWorldDefault(target, value) {
  if (typeof target === "string") return game.settings.set(MODULE_ID, target, value);
  const look = foundry.utils.deepClone(worldLook() ?? {});
  const ks = target.look.split(".");
  let o = look;
  for (const k of ks.slice(0, -1)) o = (o[k] && typeof o[k] === "object") ? o[k] : (o[k] = {});
  o[ks.at(-1)] = value;
  return saveWorldLook(look);
}

// Spot and directional settings go only to lights of their own type.
function otherSelected(doc, name) {
  const typeNeeded = name.startsWith(flagPrefix(FLAGS.spot)) ? "spot" : name.startsWith(flagPrefix(FLAGS.directional)) ? "directional" : null;
  return (canvas?.lighting?.controlled ?? []).map(l => l.document)
    .filter(d => d && d.id !== doc.id && (!typeNeeded || lightType(d) === typeNeeded));
}

const closeMenu = () => kit.menu.close();

const drawn = new WeakMap();   // session -> what its untouched fields showed, by name

// A field the light has no value for starts from what the sheet shows, so "Default" counts as unchanged.
function noteDrawn(session, fields) {
  if (!drawn.has(session)) drawn.set(session, new Map());
  const values = drawn.get(session);
  for (const el of fields) {
    const name = el.getAttribute("name");
    if (!values.has(name) && !session.edited(name)) values.set(name, fieldValue(el));
  }
}
const openingOf = (session, name) => session.opening(name) ?? drawn.get(session).get(name) ?? null;

// What the menu knows of one field: its values now, before, by default and in the light's preset.
async function fieldFacts(session, el) {
  const doc = session.document, name = el.getAttribute("name");
  const was = openingOf(session, name);
  const now = fieldValue(el, was);
  const def = defaultFor(doc, name, el);
  const presetName = readFlag(doc, FLAGS.preset) ?? null;
  const preset = presetName ? await presets.findPreset(presetName) : null;
  return {
    doc, name, el, was, now, def, presetName, preset,
    pv: preset ? presets.presetValue(preset, name) : undefined,
    builtin: presetName ? presets.isBuiltin(presetName) : false,
    inPreset: presets.presetPath(name) !== null
  };
}

const matchesPreset = f => f.pv !== undefined && same(f.now, f.pv);
const matchesDefault = f => !!f.def && same(f.now, f.def.value);

function sourceLabel(f) {
  if (f.preset && matchesPreset(f)) return F("FromPreset", { name: f.presetName });
  return matchesDefault(f) ? L("FromDefault") : L("FromLight");
}

function resetDefaultItem(f) {
  const def = f.def;
  return { label: def ? F("ResetDefault", { value: show(def.value, f.el) }) : L("ResetDefaultNone"), icon: "fa-solid fa-arrow-rotate-left", disabled: !def || matchesDefault(f), action: () => setFieldValue(f.el, def.value) };
}

function resetPresetItem(f) {
  const held = f.pv !== undefined;
  return { label: held ? F("ResetPreset", { value: show(f.pv, f.el) }) : L("ResetPresetNone"), icon: "fa-solid fa-swatchbook", disabled: !held || same(f.now, f.pv), action: () => setFieldValue(f.el, f.pv) };
}

function updatePresetLabel(f) {
  if (f.builtin) return F("UpdatePresetBuiltin", { name: f.presetName });
  return f.presetName && f.inPreset ? F("UpdatePreset", { name: f.presetName }) : L("UpdatePresetNone");
}

const updatable = f => !!f.presetName && !f.builtin && f.inPreset;

function updatePresetItem(f) {
  return { label: updatePresetLabel(f), icon: "fa-solid fa-floppy-disk", disabled: !updatable(f) || matchesPreset(f),
    action: async () => { if (await presets.updatePresetValue(f.presetName, f.name, f.now)) ui.notifications.info(F("PresetUpdated", { name: f.presetName })); } };
}

function worldItem(f) {
  const world = worldTarget(f.doc, f.name);
  return { label: L("SetWorld"), icon: "fa-solid fa-globe", disabled: !world || blank(f.now),
    action: async () => { await setWorldDefault(world, f.now); ui.notifications.info(L("WorldSet")); } };
}

function applySelectedItem(f) {
  const others = otherSelected(f.doc, f.name);
  return { label: others.length ? F("ApplySelected", { n: others.length }) : L("ApplySelectedNone"), icon: "fa-solid fa-object-group", disabled: !others.length,
    action: async () => {
      await f.doc.parent.updateEmbeddedDocuments("AmbientLight", others.map(d => ({ _id: d.id, [f.name]: f.now })));
      ui.notifications.info(F("Applied", { n: others.length }));
    } };
}

async function fieldItems(session, el) {
  const f = await fieldFacts(session, el);
  return [
    { info: true, label: sourceLabel(f) },
    { label: F("ResetPrevious", { value: show(f.was, el) }), icon: "fa-solid fa-rotate-left", disabled: same(f.now, f.was), action: () => setFieldValue(el, f.was) },
    resetDefaultItem(f),
    resetPresetItem(f),
    updatePresetItem(f),
    worldItem(f),
    kit.menu.copyItem(el, f.now, L("Copy")),
    kit.menu.pasteItem(el, { some: v => F("Paste", { value: v }), none: L("PasteNone") }, show),
    applySelectedItem(f)
  ];
}

// Items for a whole section, from its heading.
function sectionItems(session, fields) {
  const opening = el => openingOf(session, el.getAttribute("name"));
  const changed = fields.filter(el => !same(fieldValue(el, opening(el)), opening(el)));
  const withDefault = fields.map(el => [el, defaultFor(session.document, el.getAttribute("name"), el)]).filter(([, d]) => d);
  return [
    { label: L("SectionPrevious"), icon: "fa-solid fa-rotate-left", disabled: !changed.length,
      action: () => { for (const el of changed) setFieldValue(el, opening(el)); } },
    { label: L("SectionDefault"), icon: "fa-solid fa-arrow-rotate-left", disabled: !withDefault.length,
      action: () => { for (const [el, d] of withDefault) setFieldValue(el, d.value); } }
  ];
}

// Attached on each render, replacing the last; Shift + right-click gives the browser's own menu.
export function attach(root, session) {
  noteDrawn(session, liveFields(root));
  kit.menu.attach(root, {
    fields: () => liveFields(root),
    fieldItems: el => fieldItems(session, el),
    sectionItems: fields => sectionItems(session, fields),
    enabled: () => !!game.user?.isGM
  });
}

export const _test = { defaultFor, worldTarget, closeMenu, getClipboard: () => kit.menu.clipboard() };
