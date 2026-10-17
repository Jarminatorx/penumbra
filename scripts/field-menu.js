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

const L = k => game.i18n.localize(`PENUMBRA.FieldMenu.${k}`);
const F = (k, d) => game.i18n.format(`PENUMBRA.FieldMenu.${k}`, d);
const FLAGS = `flags.${MODULE_ID}.`;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dig = (o, path) => path.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o);
const blank = v => v === null || v === undefined || v === "";

/** Copied value (this client): { value, kind }. */
let clipboard = null;

/* -------------------------------------------- */
/*  Fields                                      */
/* -------------------------------------------- */

const kindOf = el => (el.type === "checkbox" ? "boolean" : el.tagName === "SELECT" ? "choice" : (el.type === "number" || el.type === "range" || el.tagName === "RANGE-PICKER") ? "number" : "text");

/** Show a value in a field and let the sheet react as if typed. */
export function setFieldValue(el, v) {
  const tag = el.tagName.toLowerCase();
  if (el.type === "checkbox") el.checked = !!v;
  else if (tag === "select" && el.multiple) {
    const want = new Set((Array.isArray(v) ? v : []).map(String));
    for (const o of el.options) o.selected = want.has(o.value);
  } else {
    const text = blank(v) ? "" : String(v);
    try { el.value = text; } catch { /* read-only element */ }
    if (tag === "range-picker") for (const i of el.querySelectorAll("input")) i.value = text;
    if (tag === "color-picker") {
      const t = el.querySelector('input[type="text"]'); if (t) t.value = text;
      const c = el.querySelector('input[type="color"]'); if (c && text) c.value = text;
    }
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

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
export function defaultFor(doc, name, el) {
  if (el?.type === "number" && el.placeholder) return { value: null };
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
      if (key === "override") return { value: false };
      const look = bounce.sceneLook?.();
      return look && key in look ? { value: look[key] } : null;
    }
    case "volumes": {
      if (key === "useDefaults") return { value: true };
      if (key === "enabled") return null;
      const v = dig(VOLUME_DEFAULTS, key);
      return v === undefined ? (/\.tint$/.test(key) || key === "distance" ? { value: null } : null) : { value: v };
    }
    default: return null;
  }
}

/** The world setting a field's value can become (string key, or { look: path } for the volumetrics look). */
export function worldTarget(doc, name) {
  if (name === `${FLAGS}shadows.size`) return lightKind(doc) === "directional" ? "softShadows.directionalSize" : "softShadows.lightSize";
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

/* -------------------------------------------- */
/*  The menu                                    */
/* -------------------------------------------- */

function closeMenu() {
  document.querySelectorAll(".pn-field-menu").forEach(m => m.remove());
}

function openMenu(x, y, items) {
  closeMenu();
  const menu = document.createElement("nav");
  menu.className = "pn-field-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = items.map((it, i) => it.info
    ? `<div class="pn-menu-info">${esc(it.label)}</div>`
    : `<button type="button" role="menuitem" data-i="${i}"${it.disabled ? " disabled" : ""}><i class="${it.icon ?? "fa-solid fa-angle-right"}"></i>${esc(it.label)}</button>`).join("");
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  menu.addEventListener("click", async ev => {
    const b = ev.target.closest("button[data-i]");
    if (!b || b.disabled) return;
    closeMenu();
    try { await items[Number(b.dataset.i)].action(); }
    catch (err) { console.error(`${MODULE_ID} | field menu`, err); ui.notifications?.error(L("Error")); }
  });
  const away = ev => { if (!menu.contains(ev.target)) { closeMenu(); off(); } };
  const key = ev => { if (ev.key === "Escape") { closeMenu(); off(); } };
  const off = () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key, true); };
  setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", key, true); });
  return menu;
}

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
  const pasteOk = clipboard && clipboard.kind === kindOf(el)
    && (el.tagName !== "SELECT" || [...el.options].some(o => o.value === String(clipboard.value)));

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
    { label: L("Copy"), icon: "fa-solid fa-copy", action: () => { clipboard = { value: now, kind: kindOf(el) }; } },
    { label: pasteOk ? F("Paste", { value: show(clipboard.value, el) }) : L("PasteNone"), icon: "fa-solid fa-paste", disabled: !pasteOk, action: () => setFieldValue(el, clipboard.value) },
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
 * Install the menu on a light sheet (each render; replaces the last one).
 * ctx: { session, liveFields(root), fieldValue(el, like), getPath, same }.
 */
export function attach(root, ctx) {
  root._pnMenu?.abort();
  const watch = root._pnMenu = new AbortController();
  root.addEventListener("contextmenu", async ev => {
    if (ev.shiftKey || !game.user?.isGM) return;   // Shift: the browser's own menu
    const fields = ctx.liveFields(root);
    const legend = ev.target.closest("legend, .pn-section-head");
    if (legend) {
      const box = legend.closest("fieldset") ?? legend.parentElement;
      const inside = fields.filter(el => box?.contains(el));
      if (!inside.length) return;
      ev.preventDefault();
      openMenu(ev.clientX, ev.clientY, sectionItems(ctx, inside));
      return;
    }
    const row = ev.target.closest(".pn-row, .form-group");
    if (!row) return;
    const inRow = fields.filter(el => row.contains(el));
    const el = inRow.find(f => f.contains(ev.target) || f === ev.target) ?? inRow[0];
    if (!el) return;
    ev.preventDefault();
    openMenu(ev.clientX, ev.clientY, await fieldItems(ctx, el));
  }, { signal: watch.signal });
  // Say so in the labels' tooltips (once each).
  for (const label of root.querySelectorAll(".pn-help[data-tooltip], .pn-label[data-tooltip], .form-group > label[data-tooltip]")) {
    if (label.dataset.pnMenuHint) continue;
    label.dataset.pnMenuHint = "1";
    label.dataset.tooltip = `${label.dataset.tooltip} ${L("Hint")}`;
  }
}

export const _test = { defaultFor, worldTarget, closeMenu, getClipboard: () => clipboard };
