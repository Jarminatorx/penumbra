/**
 * Penumbra: the Ambient Light config panel.
 *
 * Core's tabbed sheet (Basic, Light Animation, Advanced Options), tightened in
 * the style of Slow Doors' wall panel (wall-config.js):
 * - Penumbra's sections live in the Basic tab, in a core light's order: Light
 *   type (a plain row), Name, core's rows, the type's own section after Light
 *   Appearance, Soft Shadows last;
 * - every fieldset legend and h2–h4 header collapses its section; collapsed
 *   state is remembered per client;
 * - hints become (?) tooltips; tight spacing;
 * - the window shrinks back to fit whenever a section opens or closes, or the
 *   tab changes;
 * - copies of other modules' sections that pile up on re-render (Tagger) are
 *   removed (the newest is kept).
 *
 * Penumbra sections (GM only, since they write flags):
 * - Light type: Point / Spotlight / Directional buttons that convert the
 *   light at once (a spotlight gets a target light), and Visualize (this
 *   light's workings drawn on the canvas, this client only).
 * - Spotlight (beam settings) or Directional (altitude, orbit), by type.
 * - Soft Shadows: per-light mode, bulb size (an angle for directional
 *   lights), darkness (flags.penumbra.shadows); dimmed with a note when the
 *   light can't be softened (emission cone, or walls off).
 * Core fields a type ignores are hidden (a spotlight: radius, emission
 * angle, rotation; a directional light: radius, emission angle, elevation;
 * its Rotation is its direction, said in its tooltip). A spotlight target shows only
 * its name, position, elevation (and levels): nothing else applies to it.
 *
 * Core fields are left as core's: same names, same saving, same preview. The
 * Penumbra fields are named after their flags, so the sheet saves them too.
 * Every field applies live (saved as it changes); a Preview switch by the
 * submit button shows the light as it was (changed fields in red); closing
 * without saving puts it back.
 * Everything is done to the rendered DOM after every render hook (ours and
 * other modules'), before the browser paints.
 *
 * Client setting lightConfig.compact (default on): off = core's own spacing
 * and hints (Penumbra's sections are still there).
 */

import { MODULE_ID, lightKind, lightLabels, visualized, setVisualized, wrapPath, markInteracting, lookOnlyChange } from "./shared.js";
import * as softShadows from "./soft-shadows.js";
import * as presets from "./presets.js";
import * as macros from "./macros.js";
import * as fieldMenu from "./field-menu.js";
import * as spot from "./spot.js";
import * as directional from "./directional.js";
import * as keys from "./light-keys.js";
import * as gobo from "./gobo.js";
import { bindGoboPreview, installGoboPreview, setPanelDefault } from "./gobo-preview.js";
import * as follow from "./follow.js";
import * as bounce from "./bounce.js";
import { describeTree } from "./carrier.js";
import { kit } from "./panel.js";
export { kit };

/*
 * The look and its behaviour come from the panel kit (kit/kit.js, vendored and
 * shared with Slow Doors and Heightmaps): section builders, (?) tooltips,
 * collapsing (remembered per client), whole-sheet tightening, the field menu's
 * plumbing. Everything here is about lights.
 */
export const { escapeAttr, isCollapsed } = kit;
const { refit, addHelp, helpOf, makeCollapsible } = kit;
// The gobo window's Reset to default: the sheet's own defaults (0.50.30).
setPanelDefault((doc, name, el) => (name ? fieldMenu.defaultFor(doc, name, el) : null));
const titleOf = el => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

/** Helpers the feature sections build their rows with (the kit's builders). */
export const sectionUI = kit.ui;

const hintsToTooltips = content => kit.compact.hintsToTooltips(content);
const removeDuplicateSections = root => kit.compact.removeDuplicateSections(root);
const makeDialogCollapsibles = (app, content) => kit.compact.makeDialogCollapsibles(app, content);

/* -------------------------------------------- */
/*  What applies to this light                  */
/* -------------------------------------------- */

/**
 * What this light is, as far as the features that are on can tell: a spot
 * part counts only with Spotlights on, a directional light only with
 * Directional on; otherwise it's an ordinary ("point") light.
 */
function effectiveKind(doc) {
  const kind = lightKind(doc);
  if ((kind === "spot" || kind === "target") && !spot.isActive()) return "point";
  if (kind === "directional" && !directional.isActive()) return "point";
  return kind;
}

/**
 * Add a note to a row's label tooltip, or (text null) put its tooltip back
 * the way it was. Remembers the original under data-pn-tip-core.
 */
function setNote(group, text) {
  const label = group?.querySelector(":scope > label, label");
  if (!label) return;
  const icon = label.querySelector(":scope > .pn-help");
  if (label.dataset.pnTipCore === undefined) label.dataset.pnTipCore = label.dataset.tooltip ?? icon?.dataset.tooltip ?? "";
  const core = label.dataset.pnTipCore;
  delete label.dataset.tooltip;
  if (!text && !core) { if (icon) delete icon.dataset.tooltip; return; }
  helpOf(label).dataset.tooltip = !text ? core : core ? `${core}<br><em>${text}</em>` : `<em>${text}</em>`;
}

/**
 * Hide the core rows this kind of light ignores (a spotlight's radius,
 * emission angle, rotation…; a directional light's radius, elevation…); show
 * them again for the rest. (0.3.x dimmed them with a note.)
 */
function markIgnored(root, doc, kind = effectiveKind(doc)) {
  const rowOf = name => root.querySelector(`[name="${name}"]`)?.closest(".form-group");
  const want = new Map();   // row -> note
  const L = k => game.i18n.localize(`PENUMBRA.LightConfig.${k}`);
  if (kind === "spot") {
    for (const name of spot.SOURCE_IGNORED_FIELDS) { const g = rowOf(name); if (g) want.set(g, L("IgnoredBySpot")); }
  } else if (kind === "target") {
    for (const el of root.querySelectorAll('[name^="config."]')) {
      const g = el.closest(".form-group");
      if (g && !g.closest(".pn-section")) want.set(g, L("IgnoredByTarget"));
    }
  } else if (kind === "directional") {
    for (const name of directional.IGNORED_FIELDS) { const g = rowOf(name); if (g) want.set(g, L("IgnoredByDirectional")); }
  }
  for (const g of root.querySelectorAll("[data-pn-ignored]")) {
    if (want.has(g)) continue;
    g.classList.remove("pn-na", "pn-hidden-row");
    delete g.dataset.pnIgnored;
    setNote(g, null);
  }
  for (const [g, note] of want) {
    // A target's rows are hidden by minimalTargetSheet; others are hidden here.
    g.classList.add(kind === "target" ? "pn-na" : "pn-hidden-row");
    g.dataset.pnIgnored = "1";
    setNote(g, note);
  }
  // A fieldset left with nothing to show goes too.
  for (const fs of root.querySelectorAll("fieldset.pn-emptied")) fs.classList.remove("pn-emptied");
  if (kind === "spot" || kind === "directional") {
    for (const fs of root.querySelectorAll("fieldset:not(.pn-section)")) {
      if (fs.querySelector(".form-group") && !fs.querySelector(".form-group:not(.pn-hidden-row):not(.pn-grading-hidden)")) fs.classList.add("pn-emptied");
    }
  }
  // A directional light's Rotation is its direction: say so (not dimmed).
  const rot = rowOf("rotation");
  if (rot && !want.has(rot)) setNote(rot, kind === "directional" ? L("RotationIsDirection") : null);
  // A point light's Rotation only turns its emission angle: greyed while that's a full circle (0.39), following
  // the Emission Angle field as it changes.
  root._pnRotWatch?.abort();
  if (rot && !want.has(rot)) {
    const angleEl = root.querySelector('[name="config.angle"]');
    const update = () => {
      const full = kind === "point" && (!angleEl || angleEl.value === "" || !(Number(angleEl.value) < 360));
      rot.classList.toggle("pn-na", full);
      if (kind === "point") setNote(rot, full ? L("RotationNeedsCone") : null);
    };
    update();
    if (kind === "point" && angleEl) {
      const watch = root._pnRotWatch = new AbortController();
      const on = ev => { if (ev.target?.name === "config.angle") update(); };
      root.addEventListener("input", on, { signal: watch.signal });
      root.addEventListener("change", on, { signal: watch.signal });
    }
  }
}

/**
 * Soft shadows only apply to lights that walls block and, for ordinary
 * lights, full-circle ones (spotlights and directional lights ignore the
 * emission angle): dim the section and show why, following the form.
 */
function watchSoftRelevance(root, section, kind) {
  const note = section.querySelector(".pn-cone-note");
  const update = () => {
    const angle = root.querySelector('[name="config.angle"]');
    const walls = root.querySelector('[name="walls"]');
    const cone = kind === "point" && angle && angle.value !== "" && Number(angle.value) < 360;
    const off = walls && walls.type === "checkbox" && !walls.checked;
    const na = !!(cone || off);
    section.classList.toggle("pn-na-section", na);
    if (note) note.hidden = !na;
  };
  root._pnSoftWatch?.abort();
  const watch = root._pnSoftWatch = new AbortController();
  const onChange = ev => { if (["config.angle", "walls"].includes(ev.target?.name)) update(); };
  root.addEventListener("change", onChange, { signal: watch.signal });
  root.addEventListener("input", onChange, { signal: watch.signal });
  update();
}

/** Fields a spotlight target keeps in its sheet (everything else means nothing for it). */
const TARGET_FIELDS = new Set(["name", "x", "y", "elevation", "levels"]);

/**
 * A spotlight target: only its name, position, elevation, its link to a token and levels; the
 * other rows, fieldsets and tabs are hidden (and shown again if it stops
 * being a target).
 */
function minimalTargetSheet(app, root, kind) {
  const on = kind === "target";
  root.classList.toggle("pn-target-sheet", on);
  for (const el of root.querySelectorAll(".pn-target-hide")) el.classList.remove("pn-target-hide");
  if (!on) return;
  const content = root.querySelector(".window-content") ?? root;
  for (const group of content.querySelectorAll(".form-group")) {
    if (group.closest(".pn-section") || group.classList.contains("pn-follow-row")) continue;
    const names = [...group.querySelectorAll("[name]")].map(f => f.getAttribute("name").replace(/\.\d+$/, ""));
    if (!names.some(n => TARGET_FIELDS.has(n))) group.classList.add("pn-target-hide");
  }
  for (const fs of content.querySelectorAll("fieldset:not(.pn-section)")) {
    if (!fs.querySelector(".form-group:not(.pn-target-hide)")) fs.classList.add("pn-target-hide");
  }
  // Only the Basic tab: switch to it, then hide the tab bar and the other tabs.
  const basicLink = content.querySelector('nav [data-tab="basic"]');
  const basic = content.querySelector('.tab[data-tab="basic"]');
  if (basic && !basic.classList.contains("active")) {
    try { app.changeTab?.("basic", basicLink?.dataset.group ?? basic.dataset.group ?? "sheet"); } catch { /* older API */ }
    if (!basic.classList.contains("active")) basicLink?.click();
  }
  for (const nav of content.querySelectorAll("nav.tabs, nav.sheet-tabs, nav[data-group]")) nav.classList.add("pn-target-hide");
  for (const tab of content.querySelectorAll(".tab[data-tab]")) if (tab.dataset.tab !== "basic") tab.classList.add("pn-target-hide");
}

/**
 * Window title and submit button for Penumbra's light types (core's wording
 * otherwise). The light's name already says what it is ("Spotlight (12)"):
 * a title showing the name is left alone; otherwise core's "Ambient Light"
 * in it becomes the kind ("Spotlight Configuration").
 */
function renameSheet(app, root, kind) {
  const titleEl = app.window?.title ?? root.querySelector(".window-title");
  const button = root.querySelector('button[type="submit"]');
  if (titleEl && titleEl.dataset.pnCore === undefined) titleEl.dataset.pnCore = titleEl.textContent;
  if (button && button.dataset.pnCore === undefined) button.dataset.pnCore = button.innerHTML;
  const labels = lightLabels();
  if (!["spot", "target", "directional"].includes(kind)) {
    if (titleEl?.dataset.pnRenamed) { titleEl.textContent = titleEl.dataset.pnCore; delete titleEl.dataset.pnRenamed; }
    if (button?.dataset.pnRenamed) { button.innerHTML = button.dataset.pnCore; delete button.dataset.pnRenamed; }
    return;
  }
  const what = labels[kind];
  if (titleEl) {
    const core = titleEl.dataset.pnCore;
    const name = String(app.document?.name ?? "").trim();
    const title = name && core.includes(name) ? core : core.replace(labels.point, what);
    if (title !== core || titleEl.dataset.pnRenamed) { titleEl.textContent = title; titleEl.dataset.pnRenamed = "1"; }
  }
  if (button) {
    const icon = button.querySelector("i");
    button.replaceChildren(...(icon ? [icon, " "] : []), game.i18n.format("PENUMBRA.Spot.UpdateButton", { what }));
    button.dataset.pnRenamed = "1";
  }
}

/* -------------------------------------------- */
/*  Live changes and Preview                    */
/* -------------------------------------------- */

/*
 * Every field in the light sheet applies as you change it: written to the
 * light straight away (render: false, so the sheet isn't rebuilt; marked
 * penumbraSheet). A Preview switch beside the submit button (on each time the
 * sheet opens) puts the light back the way it was when the sheet opened while
 * it's off, and marks the fields changed since in red; on again, the sheet's
 * values come back. Closing without saving puts the light back too (like
 * core's preview); saving keeps the sheet's values.
 * Changes made elsewhere while the sheet is open (dragging the light, Q / E,
 * another user) count as the starting point, not as the sheet's changes.
 */
const sessions = new Map();   // app -> { doc, snapshot, preview, submitted, root }

const clone = o => { try { return structuredClone(o); } catch { return JSON.parse(JSON.stringify(o ?? null)); } };
/** The light's saved data (its source; a plain copy of its own fields when it has none). */
function docSource(doc) {
  const src = doc?._source ?? (typeof doc?.toObject === "function" ? doc.toObject() : null);
  if (src) return clone(src);
  const o = {};
  for (const [k, v] of Object.entries(doc ?? {})) if (typeof v !== "function" && !["parent", "object", "apps"].includes(k)) o[k] = v;
  return clone(o);
}
const getPath = (o, path) => path.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o);
const setPath = (o, path, v) => { const ks = path.split("."); let x = o; for (const k of ks.slice(0, -1)) x = (x[k] ??= {}); x[ks.at(-1)] = v; };
const blank = v => v === null || v === undefined || v === "";
const asList = v => (Array.isArray(v) ? v : v instanceof Set ? [...v] : null);
function same(a, b) {
  const la = asList(a), lb = asList(b);
  if (la || lb) {
    // Lists (levels): same members, in any order; an empty list is blank.
    const x = (la ?? (blank(a) ? [] : [a])).map(String).sort(), y = (lb ?? (blank(b) ? [] : [b])).map(String).sort();
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  return (blank(a) && blank(b)) || a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9);
}

/** Fields the sheet writes live: every named field but hidden bookkeeping and the target's Follow (it saves itself). */
function liveFields(root) {
  return [...root.querySelectorAll("[name]")].filter(el =>
    el.tagName !== "BUTTON" && el.type !== "submit" && el.type !== "hidden" && !el.disabled
    && !el.closest(".pn-target") && el.getAttribute("name")
    // Parts inside Foundry's own form elements (multi-select…): the element itself carries the value.
    && !el.parentElement?.closest("multi-select, multi-checkbox, range-picker, color-picker, string-tags, document-tags"));
}

/** A field's value, typed like the light's current value (numbers, booleans, blanks as null). */
function fieldValue(el, like) {
  if (el.type === "checkbox") return !!el.checked;
  if (el.tagName === "SELECT" && el.multiple) return [...el.selectedOptions].map(o => o.value);
  let v = el.value;
  if (v instanceof Set) return [...v];
  if (Array.isArray(v)) return v;
  if (typeof v === "number") return v;
  if (v === "" || v === undefined) return null;
  if (typeof like === "number" || el.type === "number" || el.type === "range" || el.tagName === "RANGE-PICKER") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof like === "boolean") return v === "true" || v === true;
  return v;
}

function writeLight(doc, changes, options = {}) {
  if (!Object.keys(changes).length || !game.user.isGM) return Promise.resolve();
  // The light is gone (deleted, or a stand-in copy the sheet outlived): nothing to write.
  if (doc.parent && !doc.parent.lights?.get?.(doc.id)) return Promise.resolve();
  return doc.update(changes, { render: false, penumbraSheet: true, ...options }).catch(err => console.error(`${MODULE_ID} | light config | live change failed`, err));
}

/** Fields that change only how a light looks, not where it reaches or its shadows. */
const LOOK_ONLY = new RegExp(`^(config\\.(color|alpha|luminosity|saturation|contrast|shadows|coloration|attenuation)$|config\\.(animation|darkness)\\.|flags\\.${MODULE_ID}\\.volumes\\.)`);

/**
 * While a slider is dragged (or a box typed in): the light changes on this
 * client only (its local copy, rebuilt), with no save. The save comes once,
 * on release (change). Saving every step went to the server and rebuilt the
 * light (and Bounce) on every client each time: the canvas lagged behind the
 * slider. Returns false when it can't (no local copy to change): then it saves.
 */
function previewLocally(session, name, value) {
  const doc = session.doc;
  if (typeof doc?.updateSource !== "function" || !doc.object || !foundry.utils?.expandObject) return false;
  try { doc.updateSource(foundry.utils.expandObject({ [name]: value })); }
  catch { return false; }
  session.local.add(name);
  // A gobo setting changes only the image's uniforms: written again, no rebuild (no flicker, nothing else redone).
  if (name.startsWith(`flags.${MODULE_ID}.gobo.`)) { gobo.refreshGobo(doc); return true; }
  // A setting that changes only how the light looks (colour, brightness, Light Grading, animation, volumetrics):
  // rebuilt at full quality (no drag-quality shadow masks, which then snapped back: the flicker), and Bounce
  // waits for the save.
  // 0.53.7: a light's Bounce look (Strength, Spread, Colour, Dim light, Lift): Bounce plans again at once; the light
  // itself is the same (rebuilding it, and waiting for that, was most of a second's lag on the sliders).
  if (/^flags\.penumbra\.bounce\.(strength|spread|floorBlend|dim|toe)$/.test(name) && bounce.lookChanged?.()) return true;
  if (LOOK_ONLY.test(name)) {
    try {
      lookOnlyChange(() => {
        doc.object.initializeLightSource?.();
        doc.object.renderFlags?.set?.({ refresh: true });
        canvas.perception?.update?.({ refreshLighting: true });
      });
    } catch (err) { console.error(`${MODULE_ID} | light config | preview failed`, err); }
    return true;
  }
  // 0.53.5: Is Darkness Source switches the light's source between a light and a darkness source: lighting and vision
  // set up again (only the light being rebuilt left the token's vision greyed until something else changed).
  if (name === "config.negative") {
    try {
      doc.object.initializeLightSource?.();
      doc.object.renderFlags?.set?.({ refresh: true });
      canvas.perception?.update?.({ initializeLighting: true, initializeVision: true, refreshLighting: true, refreshVision: true });
    } catch (err) { console.error(`${MODULE_ID} | light config | preview failed`, err); }
    return true;
  }
  // Cheaper while dragging (shared.js): coarser masks, Bounce waits; full quality once it stops.
  session.settle ??= () => {
    try { doc.object?.initializeLightSource?.(); canvas.perception?.update?.({ refreshLighting: true, refreshVision: true }); }
    catch (err) { console.error(`${MODULE_ID} | light config | redraw failed`, err); }
  };
  markInteracting(session.settle);
  try {
    doc.object.initializeLightSource?.();
    doc.object.renderFlags?.set?.({ refresh: true });
    canvas.perception?.update?.({ refreshLighting: true, refreshVision: true });
  } catch (err) { console.error(`${MODULE_ID} | light config | preview failed`, err); }
  return true;
}

/** Paths where the sheet differs from the light as it was when the sheet opened. */
function sheetChanges(session) {
  const out = {};
  for (const el of liveFields(session.root)) {
    const name = el.getAttribute("name");
    const was = getPath(session.snapshot, name);
    const now = fieldValue(el, was);
    if (!same(now, was)) out[name] = { now, was, el };
  }
  return out;
}

function markChanged(session) {
  for (const el of session.root.querySelectorAll(".pn-changed")) el.classList.remove("pn-changed");
  if (session.preview) return;
  for (const { el } of Object.values(sheetChanges(session))) {
    el.classList.add("pn-changed");
    el.closest(".form-group, .pn-row")?.classList.add("pn-changed");
  }
}

function setPreview(session, on) {
  session.preview = on;
  const changes = sheetChanges(session);
  const write = {};
  for (const [name, c] of Object.entries(changes)) write[name] = on ? c.now : (c.was ?? null);
  writeLight(session.doc, write);
  softShadows.setSheetPreview?.(session.doc, on);
  // Features that preview from the sheet's fields themselves (Volumetrics) show the saved values meanwhile.
  Hooks.callAll("penumbraSheetPreview", session.doc, on);
  markChanged(session);
}

/** The Preview switch, beside the submit button (the kit's footer switch, kit 1.4). */
function addPreviewSwitch(app, root, session) {
  kit.footerSwitch(root, { key: "preview", label: game.i18n.localize("PENUMBRA.LightConfig.Preview"),
    hint: game.i18n.localize("PENUMBRA.LightConfig.PreviewHint"), checked: session.preview,
    onChange: on => setPreview(session, on) });
}

function startSession(app, root, doc) {
  let session = sessions.get(app);
  if (!session) {
    session = { doc, snapshot: docSource(doc), preview: true, submitted: false, root };
    sessions.set(app, session);
  }
  session.root = root;
  // Fields the light has no value for yet (a flag never set): their value as
  // the sheet shows it is the starting point (so "Default" isn't a change).
  for (const el of liveFields(root)) {
    const name = el.getAttribute("name");
    if (getPath(session.snapshot, name) === undefined) setPath(session.snapshot, name, fieldValue(el));
  }
  addPreviewSwitch(app, root, session);
  watchLiveChanges(app, root, session);
  fieldMenu.attach(root, { session, liveFields, fieldValue, getPath, same });
  markChanged(session);
  return session;
}

/** After a committed change (type switch): the light as it is now is the new starting point. */
function rebase(app) {
  const s = sessions.get(app);
  if (s) s.snapshot = docSource(s.doc);
}

function watchLiveChanges(app, root, session) {
  root._pnLiveWatch?.abort();
  const watch = root._pnLiveWatch = new AbortController();
  const timers = new Map();
  session.local ??= new Set();
  const push = (el, commit) => {
    const name = el.getAttribute("name");
    const value = fieldValue(el, getPath(session.snapshot, name));
    if (!session.preview) { markChanged(session); return; }
    if (typeof value === "number" && !Number.isFinite(value)) return;
    const current = getPath(docSource(session.doc), name);
    // Dragging: this client only, no save (see previewLocally).
    if (!commit) { if (!same(current, value) && previewLocally(session, name, value)) return; if (same(current, value)) return; }
    // Released: save. A field shown locally already matches the local copy, so send it whatever the diff says.
    const wasLocal = session.local.delete(name);
    if (same(current, value) && !wasLocal) return;
    writeLight(session.doc, { [name]: value }, wasLocal ? { diff: false } : {});
  };
  const onEvent = ev => {
    const el = ev.target?.closest?.("[name]");
    if (!el || !liveFields(root).includes(el) || el.readOnly || !game.user.isGM) return;
    const name = el.getAttribute("name");
    // Sliders and typing: shown on this client at most every 40 ms; a change (release) saves.
    clearTimeout(timers.get(name));
    // A colour picker sets its own value after its parts' events (0.52.1): read it once they're done.
    if (ev.type === "change") { timers.delete(name); if (el.tagName === "COLOR-PICKER") setTimeout(() => push(el, true), 0); else push(el, true); }
    else timers.set(name, setTimeout(() => { timers.delete(name); push(el, false); }, 40));
  };
  root.addEventListener("input", onEvent, { signal: watch.signal });
  root.addEventListener("change", onEvent, { signal: watch.signal });
  root.addEventListener("submit", () => { session.submitted = true; }, { signal: watch.signal, capture: true });
  root.querySelector('button[type="submit"]')?.addEventListener("click", () => { session.submitted = true; }, { signal: watch.signal });
}

/** Changes from outside the sheet become part of its starting point. */
function onLightUpdate(doc, changes, options) {
  if (options?.penumbraSheet) return;
  for (const session of sessions.values()) {
    if (session.doc !== doc && session.doc?.id !== doc?.id) continue;
    const flat = foundry.utils?.flattenObject ? foundry.utils.flattenObject(changes) : changes;
    for (const [path, v] of Object.entries(flat)) if (path !== "_id") setPath(session.snapshot, path, clone(v));
  }
}

/** Closing without saving: the light goes back to how it was when the sheet opened. */
function onSheetClose(app) {
  const session = sessions.get(app);
  if (!session) return;
  sessions.delete(app);
  if (session.submitted || !game.user.isGM) return;
  const now = docSource(session.doc);
  const revert = {};
  for (const el of liveFields(session.root)) {
    const name = el.getAttribute("name");
    const was = getPath(session.snapshot, name);
    if (!same(getPath(now, name), was)) revert[name] = was ?? null;
  }
  writeLight(session.doc, revert);
}

/* -------------------------------------------- */
/*  Light type                                  */
/* -------------------------------------------- */

/** Turn a light into another Penumbra kind ("point", "spot", "directional"). Writes at once. */
export async function convertLight(doc, to) {
  const from = effectiveKind(doc);
  if (from === to || from === "target") return;
  if (from === "spot") await spot.makeOrdinary(doc);
  if (from === "directional") await directional.makeOrdinary(doc);
  if (to === "spot") await spot.makeSpotlight(doc);
  if (to === "directional") await directional.makeDirectional(doc);
}

/**
 * The Light type section: Point (core) / Spotlight / Directional, as one row
 * of buttons (only the kinds whose feature is on). Clicking converts the light
 * at once and redraws the sheet. A spotlight target shows a note instead.
 */
function buildTypeSection(app, doc, kind) {
  const L = k => game.i18n.localize(`PENUMBRA.LightConfig.${k}`);
  // A plain row (no legend, not collapsible): the first thing in the sheet.
  const fieldset = document.createElement("div");
  fieldset.className = "pn-section pn-type pn-plain";
  fieldset.dataset.pnKey = "pn:type";   // no legend, so finish() doesn't make it collapsible
  const kinds = [["point", "fa-solid fa-lightbulb", L("TypePoint"), L("TypePointHint")]];
  if (spot.isActive()) kinds.push(["spot", "penumbra-icon penumbra-icon-spot", L("TypeSpot"), L("TypeSpotHint")]);
  if (directional.isActive()) kinds.push(["directional", "penumbra-icon penumbra-icon-directional", L("TypeDirectional"), L("TypeDirectionalHint")]);
  const seg = kinds.length > 1 ? `<div class="pn-seg" role="group">${kinds.map(([k, icon, label, hint]) =>
    `<button type="button" data-pn-kind="${k}" class="${k === kind ? "pn-active" : ""}" aria-pressed="${k === kind}" data-tooltip="${escapeAttr(hint)}"><i class="${icon}"></i>${label}</button>`).join("")}</div>` : "";
  // Visualize: this light's workings drawn on the canvas (this client, not saved).
  const on = visualized.has(doc.id);
  const viz = `<button type="button" class="pn-visualize${on ? " pn-active" : ""}" aria-pressed="${on}" data-tooltip="${escapeAttr(L("VisualizeHint"))}"><i class="fa-solid fa-draw-polygon"></i>${L("Visualize")}</button>`;
  fieldset.innerHTML = `<div class="pn-type-row"><span class="pn-type-label">${L("Type")}</span>${seg}${viz}</div>`;
  // The Preset row under it (a tool for the whole light; it writes at once). The Macro row is its own section, last.
  const available = k => k === "point" || (k === "spot" && spot.isActive()) || (k === "directional" && directional.isActive());
  fieldset.append(presets.buildRow(doc, { convert: convertLight, available, rerender: () => { rebase(app); app.render?.(); } }));
  fieldset.querySelector(".pn-visualize").addEventListener("click", ev => {
    ev.preventDefault();
    const b = ev.currentTarget;
    const next = !visualized.has(doc.id);
    setVisualized(doc.id, next);
    b.classList.toggle("pn-active", next);
    b.setAttribute("aria-pressed", String(next));
  });
  fieldset.querySelector(".pn-seg")?.addEventListener("click", async ev => {
    const button = ev.target.closest("button[data-pn-kind]");
    if (!button || button.dataset.pnKind === kind) return;
    ev.preventDefault();
    for (const b of fieldset.querySelectorAll("button")) b.disabled = true;
    try {
      await convertLight(doc, button.dataset.pnKind);
      rebase(app);
      app.render?.();
    } catch (err) {
      console.error(`${MODULE_ID} | light config | failed to change the light's type`, err);
      ui.notifications?.error(game.i18n.localize("PENUMBRA.LightConfig.TypeError"));
      for (const b of fieldset.querySelectorAll("button")) b.disabled = false;
    }
  });
  return fieldset;
}

/* -------------------------------------------- */
/*  Hook                                        */
/* -------------------------------------------- */

/**
 * Build (or keep) the Penumbra sections for this light; returns them in
 * display order: Light type, the type's own section, Soft Shadows. A kept
 * section keeps unsaved input; one built for another kind is rebuilt.
 */
function penumbraSections(app, root, doc) {
  const out = [];
  if (!game.user.isGM) return out;
  const kind = effectiveKind(doc);
  const keep = (selector, wanted, build) => {
    let el = root.querySelector(selector);
    if (el && (!wanted || el.dataset.pnKind !== kind)) { el.remove(); el = null; }
    if (!wanted) return;
    if (!el) { el = build(); el.dataset.pnKind = kind; sectionUI.finish(app, root, el); }
    out.push(el);
  };
  keep(".pn-type", kind !== "target", () => buildTypeSection(app, doc, kind));
  keep("fieldset.pn-spot", kind === "spot", () => spot.buildSheetSection(doc, sectionUI));
  // (A target's link to a token is the Follow row in Light Placement, as for other lights: follow.js.)
  root.querySelector("fieldset.pn-target")?.remove();
  keep("fieldset.pn-directional", kind === "directional", () => directional.buildSheetSection(doc, sectionUI));
  keep("fieldset.pn-gobo", kind === "directional" || kind === "spot" || kind === "point", () => gobo.buildSheetSection(doc, sectionUI, kind));
  keep("fieldset.pn-bounce", ["directional", "spot", "point"].includes(kind) && bounce.isActive(), () => bounce.buildSheetSection(doc, sectionUI));
  keep("fieldset.pn-soft-shadows", softShadows.isActive() && kind !== "target", () => softShadows.buildSheetSection(doc, sectionUI));
  keep(".pn-macro-section", kind !== "target", () => buildMacroSection(doc));
  return out;
}

/**
 * A Brightness row in Light Appearance, under Color Intensity: a stand-in for
 * core's Luminosity (Advanced tab), which is the light's basic brightness but
 * buried. It has no name of its own (the form saves core's field only): moving
 * it sets core's field as if typed (so the sheet previews and saves it live),
 * and it follows core's field when that changes.
 */
function addBrightnessRow(host) {
  // Its number box takes any value (kit 1.10.0: a value off its step, e.g. 0.33 from core's slider, stops the browser
  // saving the whole form, even with no name of its own).
  const real = host.closest("form, .window-content, .application")?.querySelector('[name="config.luminosity"]')
    ?? host.querySelector('[name="config.luminosity"]');
  const appearance = appearanceFieldset(host);
  if (!real || !appearance || appearance.querySelector(".pn-brightness")) return;
  const after = appearance.querySelector('[name="config.alpha"]')?.closest(".form-group");
  const L = k => game.i18n.localize(`PENUMBRA.Sheet.${k}`);
  const row = document.createElement("div");
  row.className = "form-group pn-brightness";
  const v = Number(real.value ?? 0.5);
  row.innerHTML = `<label>${L("Brightness")}</label>
    <div class="form-fields"><input type="range" min="0" max="1" step="0.05" value="${Math.max(0, v)}"><input type="number" min="0" max="1" step="any" value="${Math.max(0, v)}" style="flex:0 0 4em"></div>
    <p class="hint">${L("BrightnessHint")}</p>`;
  if (after) after.after(row); else appearance.append(row);
  const [slider, box] = row.querySelectorAll("input");
  const push = val => { const x = Math.min(1, Math.max(0, Number(val) || 0)); slider.value = x; box.value = x; kit.setFieldValue(real, x); };
  slider.addEventListener("input", () => push(slider.value));
  box.addEventListener("change", () => push(box.value));
  const pull = () => { const x = Number(real.value); if (Number.isFinite(x)) { slider.value = Math.max(0, x); box.value = Math.max(0, x); } };
  real.addEventListener("input", pull);
  real.addEventListener("change", pull);
}

/**
 * Shadow Tint in Light Appearance, under Brightness (0.52.2; built by Soft Shadows, which still watches its field).
 * Its field moves into a row of core's kind; a Soft Shadows section built again brings a fresh field, which replaces
 * the one moved before.
 */
function placeTintRow(host, soft) {
  const appearance = appearanceFieldset(host);
  if (!appearance) return;
  const name = `flags.${MODULE_ID}.shadows.tint`;
  const field = soft?.querySelector(`[name="${name}"]`);
  let row = appearance.querySelector(".pn-tint-moved");
  if (!field) { if (!soft) row?.remove(); return; }
  const L = k => game.i18n.localize(`PENUMBRA.SoftShadows.Sheet.${k}`);
  if (!row) {
    row = document.createElement("div");
    row.className = "form-group pn-tint-moved";
    row.innerHTML = `<label>${L("Tint")}</label><div class="form-fields"></div><p class="hint">${L("TintHint")}</p>`;
  }
  row.querySelector(".form-fields").replaceChildren(field);
  soft.querySelector(".pn-tint-row")?.remove();
  const after = appearance.querySelector(".pn-brightness") ?? appearance.querySelector('[name="config.alpha"]')?.closest(".form-group");
  if (after) { if (after.nextElementSibling !== row) after.after(row); } else if (row.parentElement !== appearance) appearance.append(row);
}

/**
 * Core's "Reset Advanced Options" button goes: it reset through core's preview,
 * which the live sheet replaces, so it did nothing. Each field's right-click
 * menu resets that field; a section heading's resets the section.
 */
function removeAdvancedReset(content) {
  const adv = content.querySelector('.tab[data-tab="advanced"]');
  if (!adv) return;
  for (const b of adv.querySelectorAll("button")) {
    if (b.type === "submit") continue;
    if (/reset/i.test(b.dataset.action ?? "") || /reset/i.test(b.textContent ?? "")) b.remove();
  }
}

/** The Macro row as its own plain section (placed last, just above other modules' sections). */
function buildMacroSection(doc) {
  const box = document.createElement("div");
  box.className = "pn-section pn-plain pn-macro-section";
  box.dataset.pnKey = "pn:macro";
  box.append(macros.buildRow(doc));
  return box;
}

/**
 * Core's Name row inside the Light type section, right after the type row
 * (so the top reads Light type → Name → Preset). Core re-renders its Name row:
 * the one without our class is the newest and is kept; stale copies we moved
 * earlier are removed.
 */
function nestNameRow(host, typeSection) {
  if (!host) return;
  if (!typeSection) {
    // No Light type section (a spotlight's target): the Name row first.
    const row = host.querySelector('[name="name"]')?.closest(".form-group");
    if (row && host.firstElementChild !== row) host.prepend(row);
    return;
  }
  const rows = [...new Set([...host.querySelectorAll('[name="name"]'), ...typeSection.querySelectorAll('[name="name"]')])].map(i => i.closest(".form-group")).filter(Boolean);
  const keepRow = rows.find(r => !r.classList.contains("pn-name-row")) ?? rows[0];
  if (!keepRow) return;
  for (const r of rows) if (r !== keepRow && r.classList.contains("pn-name-row")) r.remove();
  keepRow.classList.add("pn-name-row");
  const typeRow = typeSection.querySelector(".pn-type-row");
  if (typeRow && typeRow.nextElementSibling !== keepRow) typeRow.after(keepRow);
}

/** The fieldset holding core's light appearance (colour, intensity…), or null. */
function appearanceFieldset(host) {
  const color = host.querySelector('[name="config.color"]');
  const fs = color?.closest("fieldset");
  if (fs && host.contains(fs) && !fs.classList.contains("pn-section")) return fs;
  return [...host.querySelectorAll("fieldset > legend")].find(l => /appearance/i.test(titleOf(l)))?.parentElement ?? null;
}

/**
 * Core's Advanced Options, in the Basic tab as "Light Grading" right after
 * Light Appearance (with a note: formerly Advanced Options); the Advanced tab
 * itself is hidden. Its rows are moved, not copied: whenever core renders its
 * Advanced part again (fresh rows in the tab), they replace the ones moved
 * before. Core's Luminosity row stays hidden there: the Brightness row in
 * Light Appearance stands in for it.
 */
function moveGrading(app, content, basic) {
  const adv = content.querySelector('.tab[data-tab="advanced"]');
  if (!adv || !basic) return null;
  // Kept on the app too: a re-render of the Basic part alone drops it, and its rows aren't in the tab any more.
  let fs = basic.querySelector("fieldset.pn-grading") ?? app._pnGrading ?? null;
  const fresh = [...adv.children].filter(el => !el.classList.contains("pn-grading"));
  if (!fs) {
    fs = document.createElement("fieldset");
    fs.className = "pn-grading";
    fs.innerHTML = `<legend>${game.i18n.localize("PENUMBRA.LightConfig.Grading")}</legend><p class="pn-grading-note">${game.i18n.localize("PENUMBRA.LightConfig.GradingNote")}</p>`;
  }
  if (fresh.length) {
    for (const el of [...fs.children]) if (el.tagName !== "LEGEND" && !el.classList.contains("pn-grading-note")) el.remove();
    // Core's own fieldsets inside the tab: their rows come out (one section, not one inside another).
    for (const el of fresh) {
      if (el.tagName === "FIELDSET") { for (const c of [...el.children]) if (c.tagName !== "LEGEND") fs.append(c); el.remove(); }
      else fs.append(el);
    }
  }
  app._pnGrading = fs;
  fs.querySelector('[name="config.luminosity"]')?.closest(".form-group")?.classList.add("pn-grading-hidden");
  // The Advanced tab and its nav entry go (back to Basic if it was showing).
  const group = adv.dataset.group ?? "sheet";
  for (const nav of content.querySelectorAll('[data-tab="advanced"]')) if (!nav.classList.contains("tab")) nav.classList.add("pn-hidden-tab");
  adv.classList.add("pn-hidden-tab");
  if (adv.classList.contains("active")) { try { app.changeTab?.("basic", group); } catch { /* older API */ } }
  return fs;
}

/**
 * The Gobo tab, after Volumetrics (or Light Animation): its section moves
 * there, out of the Basic tab. Like the Volumetrics tab, the section isn't one
 * of core's parts (re-renders keep it) and its nav entry is a copy of Light
 * Animation's, so core's tabs switch to it. No tabs: it stays in the Basic tab.
 */
function placeGoboTab(app, content, goboSection) {
  const animSection = content.querySelector('.tab[data-tab="animation"]');
  const animNav = [...content.querySelectorAll('[data-tab="animation"]')].find(el => el !== animSection && !el.classList.contains("tab"));
  let tab = content.querySelector(".tab.pn-gobo-tab");
  if (!goboSection) { tab?.remove(); content.querySelector(".pn-gobo-nav")?.remove(); return false; }
  if (!animSection || !animNav) return false;
  const group = animSection.dataset.group ?? "sheet";
  if (!tab) {
    tab = document.createElement("section");
    tab.className = "tab pn-gobo-tab";
    tab.dataset.tab = "gobo";
    tab.dataset.group = group;
  }
  const after = content.querySelector(".tab.pv-tab") ?? animSection;
  if (after.nextElementSibling !== tab) after.after(tab);
  if (goboSection.parentElement !== tab) tab.append(goboSection);
  if (!content.querySelector(".pn-gobo-nav")) {
    const a = animNav.cloneNode(false);
    a.classList.remove("active");
    a.classList.add("pn-gobo-nav");
    a.dataset.tab = "gobo";
    a.dataset.group = group;
    if (a.hasAttribute("aria-selected")) a.setAttribute("aria-selected", "false");
    a.removeAttribute("data-tooltip");
    if (!a.dataset.action && a.tagName !== "A") a.dataset.action = "tab";
    a.innerHTML = `<i class="fa-solid fa-shapes" inert></i> <span>${game.i18n.localize("PENUMBRA.Gobo.Section")}</span>`;
    (content.querySelector('.pv-nav[data-tab="volumes"]') ?? animNav).after(a);
  }
  const active = app.tabGroups?.[group] === "gobo";
  content.querySelector(".pn-gobo-nav")?.classList.toggle("active", active);
  tab.classList.toggle("active", active);
  return true;
}

function placeSections(content, form, basic, sections, grading = null, app = null) {
  const host = basic ?? form;
  const footer = basic ? null : form.querySelector(":scope > footer, .form-footer");
  const type = sections.find(s => s.classList.contains("pn-type"));
  const soft = sections.find(s => s.classList.contains("pn-soft-shadows"));
  const macro = sections.find(s => s.classList.contains("pn-macro-section"));
  const goboSection = sections.find(s => s.classList.contains("pn-gobo"));
  const bounceSection = sections.find(s => s.classList.contains("pn-bounce"));
  const goboTabbed = app ? placeGoboTab(app, content, goboSection) : false;
  const tail = [soft, bounceSection, goboTabbed ? null : goboSection, macro].filter(Boolean);
  const own = sections.filter(s => s !== type && !tail.includes(s) && !(goboTabbed && s === goboSection));
  // Light type (with Name and Preset) at the very top: above the tab bar, so it's there on every tab and stays
  // pinned with it (kit.compact.pinTop); without tabs, first in the form (after a header).
  const nav = basic ? [...content.querySelectorAll("nav.tabs, nav.sheet-tabs")].find(n => !n.closest(".tab")) : null;
  if (type && nav) { if (nav.previousElementSibling !== type && type.parentElement !== nav.parentElement) nav.before(type); }
  else if (type) {
    const first = basic ? basic.firstElementChild : form.querySelector(":scope > :not(header)");
    if (first !== type) host.insertBefore(type, first ?? null);
  }
  // (The Name row goes inside the Light type section: nestNameRow, once hints are tooltips.)
  // Light Grading right after Light Appearance, then the type's own section (else at the end).
  let anchor = appearanceFieldset(host);
  if (grading && anchor) { if (anchor.nextElementSibling !== grading) anchor.after(grading); anchor = grading; }
  else if (grading && grading.parentElement !== host) host.append(grading);
  for (const s of own) {
    if (anchor) { if (anchor.nextElementSibling !== s) anchor.after(s); }
    else if (footer) footer.before(s); else host.append(s);
    anchor = s;
  }
  // Soft Shadows, Bounce, Gobo, then the Macro row last (just above other modules' sections, e.g. Tagger, which come after ours).
  for (const s of tail) {
    if (footer) { if (footer.previousElementSibling !== s) footer.before(s); }
    else if (host.lastElementChild !== s) host.append(s);
  }
}

function onRender(app, element) {
  const root = element instanceof HTMLElement ? element : element?.[0] ?? app?.element;
  const doc = app?.document;
  if (!root || !doc) return;
  const compact = !!game.settings.get(MODULE_ID, "lightConfig.compact");

  // After every other render hook (ours and anyone else's), before the browser paints.
  queueMicrotask(() => {
    try {
      const content = root.querySelector(".window-content") ?? root;
      const form = root.tagName === "FORM" ? root : root.querySelector("form") ?? root;
      removeDuplicateSections(root);
      const basic = content.querySelector('.tab[data-tab="basic"]');
      const sections = penumbraSections(app, root, doc);
      const kind = effectiveKind(doc);

      // In the Basic tab (or the form, without tabs), in the order of a core
      // light: Light type first, then the light's Name, core's rows, the
      // type's own section (Spotlight / Directional / Follow) after Light
      // Appearance, Soft Shadows last. A re-render of the Basic part drops
      // them; they're rebuilt from the document (their fields save live).
      removeAdvancedReset(content);
      const grading = kind !== "target" ? moveGrading(app, content, basic) : null;
      placeSections(content, form, basic, sections, grading, app);
      if (kind !== "target") addBrightnessRow(basic ?? form);
      if (kind !== "target") placeTintRow(basic ?? form, sections.find(x => x.classList.contains("pn-soft-shadows")));
      // Elevation on the kit's weighted slider (kit 1.4): -10 to 100 squares, 5 at halfway, 0 at 15% of the travel.
      const elevation = (basic ?? form).querySelector('input[name="elevation"]');
      const d = canvas?.dimensions?.distance || 5;
      if (elevation) kit.weighted(elevation, { min: -10 * d, max: 100 * d, curve: { mid: 5 * d }, zeroAt: 0.15, snap: "near0" });
      if (game.user.isGM) follow.addSheetRow(basic ?? form, doc);

      root.classList.toggle("pn-compact", compact);
      if (compact) {
        hintsToTooltips(content);
        makeDialogCollapsibles(app, content);
        kit.compact.pinFooter(root);   // Preview and Update always in view
      }
      const typeSection = sections.find(s => s.classList.contains("pn-type"));
      nestNameRow(basic ?? form, typeSection);
      // One pinned block at the top: the Light type section (type, Name, Preset) and the tab bar (kit 1.4).
      const nav = [...content.querySelectorAll("nav.tabs, nav.sheet-tabs")].find(n => !n.closest(".tab"));
      if (compact) kit.compact.pinTop(root, typeSection && nav ? [typeSection, nav] : []);

      markIgnored(root, doc, kind);
      minimalTargetSheet(app, root, kind);
      const soft = sections.find(s => s.classList.contains("pn-soft-shadows"));
      if (soft) watchSoftRelevance(root, soft, kind);
      renameSheet(app, root, kind);
      startSession(app, root, doc);
      // Tabs differ in height: fit the window to the one shown.
      if (!root.dataset.pnTabRefit) {
        root.dataset.pnTabRefit = "1";
        root.addEventListener("click", ev => {
          if (ev.target.closest?.("nav [data-tab]")) requestAnimationFrame(() => refit(app));
        });
      }
      // The Gobo tab's preview card (0.50.25, kit.preview): bound on every render, wherever the section is.
      try { const gf = root.querySelector("fieldset.pn-gobo"); if (gf?.querySelector(".pn-pv-card")) bindGoboPreview(app, gf); }
      catch (err) { console.error(`${MODULE_ID} | light config | gobo preview`, err); }
      // The sheet keeps its scroll position across re-renders (a type change, a preset): kit 1.5.
      kit.keepScroll(app, root);
      refit(app);
    } catch (err) {
      console.error(`${MODULE_ID} | light config | failed to lay out the light sheet`, err);
    }
  });
}

/* -------------------------------------------- */
/*  Settings window: one heading per feature    */
/* -------------------------------------------- */

const SETTING_GROUPS = [
  ["general", "PENUMBRA.Settings.General"],
  ["softShadows", "PENUMBRA.Settings.SoftShadows"],
  ["spot", "PENUMBRA.Settings.Spot"],
  ["directional", "PENUMBRA.Settings.Directional"],
  ["volumes", "PENUMBRA.Settings.Volumes"],
  ["bounce", "PENUMBRA.Settings.Bounce"]
];

/** Penumbra's rows in the core settings window, grouped under a collapsible heading per feature. */
function groupSettings(app, element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root) return;
  // Default Wall Height on the kit's weighted slider (kit 1.4): 0 to 200, 15 at halfway, "inf" at 0. No unit: its
  // box lines up with the other boxes (penumbra.css hides the empty unit column on this row).
  try {
    const wallHeight = root.querySelector(`input[name="${MODULE_ID}.softShadows.wallHeight"]`);
    if (wallHeight) kit.weighted(wallHeight, { min: 0, max: 200, curve: { mid: 15 }, snap: "near0",
      end: { at: "min", value: 0, label: game.i18n.localize("PENUMBRA.SoftShadows.WallHeight.Infinite") } });
  } catch (err) { console.error(`${MODULE_ID} | wall height slider`, err); }
  try { combineBounceKinds(root); } catch (err) { console.error(`${MODULE_ID} | bounce kinds row`, err); }
  try { watchSnapSetting(root); } catch (err) { console.error(`${MODULE_ID} | snapping setting`, err); }
  // A player (0.50.33): the light panel's settings mean nothing to them, and their four rows (Quality, Debug, Soft
  // shadows, Volumetrics) are one plain list, no headings.
  if (!game.user?.isGM) {
    for (const k of ["lightConfig.compact", "lightConfig.dragSnap"]) root.querySelector(`[name="${MODULE_ID}.${k}"]`)?.closest(".form-group")?.remove();
    try { kit.settings.compact(root, { module: MODULE_ID }); } catch (err) { console.error(`${MODULE_ID} | compact settings`, err); }
    return;
  }
  // The Spotlights and Directional lights switches sit with the general settings, just above Light snapping.
  const snapRow = root.querySelector(`[name="${MODULE_ID}.lightConfig.dragSnap"]`)?.closest(".form-group");
  const featureRows = ["spot.enabled", "directional.enabled"].map(k => root.querySelector(`[name="${MODULE_ID}.${k}"]`)?.closest(".form-group")).filter(Boolean);
  if (snapRow && featureRows.length) snapRow.before(...featureRows);
  const rowOf = el => el.closest(".form-group");
  const rows = new Map();   // feature -> [form-group]
  for (const el of root.querySelectorAll(`[name^="${MODULE_ID}."], [data-setting-id^="${MODULE_ID}."]`)) {
    const id = el.dataset?.settingId ?? el.getAttribute("name");
    let feature = id.slice(MODULE_ID.length + 1).split(".")[0];
    // The light panel's settings, and the Spotlights / Directional lights switches, sit with the general ones.
    if (["lightConfig", "spot", "directional"].includes(feature)) feature = "general";
    const row = el.dataset?.settingId ? el : rowOf(el);
    if (!row) continue;
    if (!rows.has(feature)) rows.set(feature, []);
    if (!rows.get(feature).includes(row)) rows.get(feature).push(row);
  }
  for (const [feature, labelKey] of SETTING_GROUPS) {
    const list = rows.get(feature);
    if (!list?.length || list[0].previousElementSibling?.dataset?.pnFeature === feature) continue;
    const head = document.createElement("h4");
    head.className = "pn-settings-head";
    head.dataset.pnFeature = feature;
    head.textContent = game.i18n.localize(labelKey);
    list[0].before(head);
    const key = `set:${feature}`;
    makeCollapsible(app, head, () => list, key);
  }
  // Penumbra's rows as compact lines, their descriptions behind a (?) (kit 1.6). The headings and the Default Wall
  // Height slider stay as they are.
  try { kit.settings.compact(root, { module: MODULE_ID }); } catch (err) { console.error(`${MODULE_ID} | compact settings`, err); }
  attachSettingsMenu(root, rows);
}

/**
 * Directional lights bounce / Spotlights bounce / Point lights bounce, as one row of three tick boxes ("Bounce by
 * default: Directional, Spot, Point"). The boxes themselves are moved, so the form saves them as before.
 */
function combineBounceKinds(root) {
  if (root.querySelector(".pn-bounce-kinds")) return;
  const kinds = ["directional", "spot", "point"];
  const boxes = kinds.map(k => root.querySelector(`[name="${MODULE_ID}.bounce.${k}"]`));
  if (boxes.some(b => !b)) return;
  const old = boxes.map(b => b.closest(".form-group"));
  const L = k => game.i18n.localize(`PENUMBRA.Bounce.Kinds.${k}`);
  const row = document.createElement("div");
  row.className = "form-group pn-bounce-kinds";
  row.innerHTML = `<label>${L("Label")}</label><div class="form-fields"></div><p class="hint">${L("Hint")}</p>`;
  const fields = row.querySelector(".form-fields");
  boxes.forEach((box, i) => {
    const lab = document.createElement("label");
    lab.className = "pn-bounce-kind";
    lab.append(box, ` ${L(`${kinds[i]}.Short`)}`);
    fields.append(lab);
  });
  old[0]?.before(row);
  for (const r of old) if (r && r !== row) r.remove();
}

/*
 * Right-click a Penumbra setting in the settings window: reset it to its default. Right-click a Penumbra heading:
 * reset that whole section. Like Foundry's own Reset Defaults (which resets every option on the page), nothing is
 * kept until Save Changes. Shift + right-click: the browser's own menu.
 */
function settingDefault(name) {
  const cfg = game.settings.settings?.get?.(name);
  return cfg ? { cfg, value: cfg.default } : null;
}
function shownValue(cfg, v) {
  if (typeof v === "boolean") return game.i18n.localize(`PENUMBRA.FieldMenu.${v ? "On" : "Off"}`);
  if (cfg?.choices && v in cfg.choices) return game.i18n.localize(cfg.choices[v]);
  if (cfg?.key === "softShadows.wallHeight" && !(Number(v) > 0)) return game.i18n.localize("PENUMBRA.SoftShadows.WallHeight.Infinite");
  return String(v ?? "");
}
function settingNow(el) {
  if (el.type === "checkbox") return !!el.checked;
  const v = el.value;
  return v !== "" && Number.isFinite(Number(v)) && typeof v === "string" ? Number(v) : v;
}
function attachSettingsMenu(root, rows) {
  root._pnSettingsMenu?.abort();
  const watch = root._pnSettingsMenu = new AbortController();
  const fieldsIn = el => [...el.querySelectorAll(`[name^="${MODULE_ID}."]`)].filter(f => f.tagName !== "BUTTON" && settingDefault(f.getAttribute("name")));
  const differs = f => { const d = settingDefault(f.getAttribute("name")); return String(settingNow(f)) !== String(d.value); };
  const reset = f => { const d = settingDefault(f.getAttribute("name")); kit.setFieldValue(f, d.value); };
  const L = k => game.i18n.localize(`PENUMBRA.SettingsMenu.${k}`);
  root.addEventListener("contextmenu", ev => {
    if (ev.shiftKey) return;
    const head = ev.target.closest?.(".pn-settings-head");
    if (head) {
      const all = (rows.get(head.dataset.pnFeature) ?? []).flatMap(fieldsIn).filter(f => !f.disabled);
      if (!all.length) return;
      ev.preventDefault();
      kit.menu.open(ev.clientX, ev.clientY, [{ label: L("SectionDefault"), icon: "fa-solid fa-rotate-left", disabled: !all.some(differs), action: () => all.forEach(reset) }]);
      return;
    }
    const row = ev.target.closest?.(".form-group");
    if (!row) return;
    const inRow = fieldsIn(row);
    if (!inRow.length) return;
    // The field under the pointer (a tick box's own label in the bounce row), else the row's first.
    const f = inRow.find(x => x === ev.target || x.contains(ev.target) || x.closest("label")?.contains(ev.target)) ?? inRow[0];
    const d = settingDefault(f.getAttribute("name"));
    ev.preventDefault();
    kit.menu.open(ev.clientX, ev.clientY, [{ label: game.i18n.format("PENUMBRA.SettingsMenu.ResetDefault", { value: shownValue(d.cfg, d.value) }),
      icon: "fa-solid fa-rotate-left", disabled: f.disabled || !differs(f), action: () => reset(f) }]);
  }, { signal: watch.signal });
}

/* -------------------------------------------- */
/*  Install                                     */
/* -------------------------------------------- */

export function registerSettings() {
  game.settings.register(MODULE_ID, "lightConfig.compact", {
    name: "PENUMBRA.LightConfig.Compact.Name",
    hint: "PENUMBRA.LightConfig.Compact.Hint",
    scope: "client", config: true, type: Boolean, default: true
  });

  game.settings.register(MODULE_ID, "lightConfig.dragSnap", {
    name: "PENUMBRA.LightConfig.DragSnap.Name",
    hint: "PENUMBRA.LightConfig.DragSnap.Hint",
    scope: "client", config: true, type: String, default: "fine",
    choices: {
      core: "PENUMBRA.LightConfig.DragSnap.Core",
      fine: "PENUMBRA.LightConfig.DragSnap.Fine",
      finer: "PENUMBRA.LightConfig.DragSnap.Finer",
      free: "PENUMBRA.LightConfig.DragSnap.Free"
    }
  });

  // Q / E on the Lighting layer (keybindings are init-only, so registered here):
  // directional lights change altitude, every other light its elevation.
  const precedence = CONST.KEYBINDING_PRECEDENCE?.PRIORITY;
  game.keybindings.register(MODULE_ID, "lightRaise", {
    name: "PENUMBRA.Keys.Raise.Name",
    hint: "PENUMBRA.Keys.Raise.Hint",
    editable: [{ key: "KeyE" }],
    repeat: true,
    precedence,
    onDown: () => nudgeLights(+1)
  });
  game.keybindings.register(MODULE_ID, "lightLower", {
    name: "PENUMBRA.Keys.Lower.Name",
    hint: "PENUMBRA.Keys.Lower.Hint",
    editable: [{ key: "KeyQ" }],
    repeat: true,
    precedence,
    onDown: () => nudgeLights(-1)
  });
  // WASD / the arrows move the selected lights (0.52.6; core only pans with them on the Lighting layer). Alt: a whole
  // square (directional lights: bigger turns). Shift + WASD is left to core.
  for (const [k, dir, keys] of [["lightUp", [0, -1], ["KeyW", "ArrowUp"]], ["lightDown", [0, 1], ["KeyS", "ArrowDown"]], ["lightLeft", [-1, 0], ["KeyA", "ArrowLeft"]], ["lightRight", [1, 0], ["KeyD", "ArrowRight"]]]) {
    game.keybindings.register(MODULE_ID, k, {
      name: `PENUMBRA.Keys.${k}.Name`, hint: "PENUMBRA.Keys.Move.Hint",
      editable: keys.flatMap(key => [{ key }, { key, modifiers: ["Alt"] }]),
      repeat: true,
      precedence,
      onDown: context => lightMover().press(dir, !!context?.isAlt)
    });
  }
}

let mover = null;
/** The key mover for the Lighting layer (light-keys.js), made on first use. */
function lightMover() {
  return mover ??= keys.keyMover({
    active: () => !!(game.user?.isGM && canvas?.ready && canvas.lighting?.active),
    controlled: () => (canvas.lighting?.controlled ?? []).map(l => l.document),
    isDirectional: d => directional.isActive() && effectiveKind(d) === "directional",
    altitudeOf: d => Number(d.flags?.[MODULE_ID]?.directional?.altitude) || 45,
    rotationOf: d => { try { return directional.currentRotation(d); } catch { return Number(d.rotation) || 0; } },
    snapMode: () => snapMode(),
    size: () => Number(canvas.dimensions?.size) || 100,
    snap: p => { try { return canvas.lighting.getSnappedPoint(p); } catch { return null; } },
    flagPath: `flags.${MODULE_ID}.directional.altitude`,
    update: updates => canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => console.error(MODULE_ID, err))
  });
}

const ALTITUDE_STEP = 5;   // degrees per Q / E press

/**
 * Q / E: the selected lights up or down. Directional lights: altitude by
 * ALTITUDE_STEP degrees (their elevation means nothing). Any other light
 * (ordinary, spotlight, target): elevation by one grid distance. Nothing
 * selected on the Lighting layer: the key passes on.
 */
function nudgeLights(direction) {
  if (!game.user.isGM || !canvas?.ready || !canvas.lighting?.active) return false;
  const docs = (canvas.lighting.controlled ?? []).map(l => l.document).filter(d => d && !d.locked);
  if (!docs.length) return false;
  const dirs = directional.isActive() ? docs.filter(d => effectiveKind(d) === "directional") : [];
  if (dirs.length) directional.nudgeAltitude(dirs, direction * ALTITUDE_STEP);
  const rest = docs.filter(d => !dirs.includes(d));
  if (rest.length) {
    const step = Number(canvas.scene.grid.distance) || 1;
    const updates = rest.map(d => ({ _id: d.id, elevation: Math.round(((Number(d.elevation) || 0) + direction * step) * 100) / 100 }));
    canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => console.error(MODULE_ID, err));
  }
  return true;
}

/**
 * Snapping while dragging lights: core snaps to grid corners and centres
 * (half a square); "fine" adds the points between (a quarter square),
 * "finer" an eighth, "free" none (whole pixels). Shadows move in smaller
 * steps. Shift still drags freely, as in core.
 */
function snapLights() {
  wrapPath("foundry.canvas.layers.LightingLayer.prototype.getSnappedPoint", function (wrapped, point, ...args) {
    // Always chain (libWrapper requires it; pasting lights calls this too), then refine.
    const core = wrapped(point, ...args);
    const mode = snapMode();
    if (mode === "core" || !point) return core;
    if (mode === "free") return { x: Math.round(point.x), y: Math.round(point.y) };
    const M = CONST.GRID_SNAPPING_MODES, grid = canvas.grid;
    if (!M || !grid || grid.isGridless || typeof grid.getSnappedPoint !== "function") return core;
    return fineAt(grid, grid._penumbraOrigSnap ?? grid.getSnappedPoint, point, mode);
  }, path => console.warn(`${MODULE_ID} | light config | can't patch ${path}: lights snap as in core`));
  // 0.48: core's light drag doesn't ask the layer (AmbientLight#_onDragLeftMove moves its copies with
  // \`shape.move(…, { snap })\`, which snaps on the grid itself), so the wrapper above never ran while dragging. While
  // a light is dragged or dropped, the grid's own snapping is ours (Shift: core passes snap off, nothing is asked).
  for (const m of ["_onDragLeftMove", "_onDragLeftDrop"]) {
    wrapPath(`foundry.canvas.placeables.AmbientLight.prototype.${m}`, function (wrapped, ...args) {
      return withLightSnap(() => wrapped(...args));
    }, path => console.warn(`${MODULE_ID} | light config | can't patch ${path}: dragged lights snap as in core`));
  }
}

/**
 * The grid snapping for "fine" (a quarter square) and "finer" (an eighth): the vertices of a grid 4 or 8 times as
 * fine. (0.48 asked for centres and vertices at resolution 2: v14 snaps those to half squares, as core already did.)
 */
function fineSnap(mode) {
  const M = CONST.GRID_SNAPPING_MODES;
  return { mode: M.VERTEX, resolution: mode === "finer" ? 8 : 4 };
}

/**
 * A point snapped for "fine" / "finer" (0.50.27). Square grids: steps of a quarter (an eighth) of a square, counted
 * from the middle of the square it's in (core's own CENTER snap), so the grid's lines and centres are always among
 * them. (Core's VERTEX snap at resolution 4 also takes token-corner modes, which a light has no size for: lights
 * landed between the lines.) Other grids: core's vertices at that resolution.
 */
function fineAt(grid, snap, point, mode) {
  const M = CONST.GRID_SNAPPING_MODES;
  const square = grid.isSquare ?? (grid.type === (CONST.GRID_TYPES?.SQUARE ?? 1));
  const size = Number(grid.size) || 0;
  if (!square || !(size > 0) || M?.CENTER === undefined) return snap.call(grid, point, fineSnap(mode));
  const c = snap.call(grid, point, { mode: M.CENTER });
  if (!Number.isFinite(c?.x) || !Number.isFinite(c?.y)) return snap.call(grid, point, fineSnap(mode));
  const step = size / (mode === "finer" ? 8 : 4);
  const at = (v, o) => Math.round((o + Math.round((v - o) / step) * step) * 1e4) / 1e4;
  return { x: at(point.x, c.x), y: at(point.y, c.y) };
}

/*
 * The snapping in the settings window applies at once (0.50.27): while the window is open, its choice is used for
 * dragging (this client); Save Changes keeps it, closing without saving puts it back.
 */
let pendingSnap = null;
function snapMode() {
  if (pendingSnap) return pendingSnap;
  try { return game.settings.get(MODULE_ID, "lightConfig.dragSnap"); } catch { return "core"; }
}
function watchSnapSetting(root) {
  const sel = root?.querySelector?.(`[name="${MODULE_ID}.lightConfig.dragSnap"]`);
  if (!sel || sel._pnSnapWatch) return;
  sel._pnSnapWatch = true;
  sel.addEventListener("change", () => { pendingSnap = sel.value || null; });
}

/** The grid's getSnappedPoint as the light snapping setting says, for the length of fn (then put back). */
export function withLightSnap(fn) {
  const mode = snapMode();
  const grid = canvas?.grid;
  if (mode === "core" || !grid || grid.isGridless || typeof grid.getSnappedPoint !== "function" || grid._penumbraSnapping) return fn();
  const own = Object.prototype.hasOwnProperty.call(grid, "getSnappedPoint");
  const orig = grid.getSnappedPoint;
  const M = CONST.GRID_SNAPPING_MODES;
  grid._penumbraSnapping = true;
  grid._penumbraOrigSnap = orig;
  grid.getSnappedPoint = function (point, behavior, ...rest) {
    if (!point) return orig.call(this, point, behavior, ...rest);
    if (mode === "free") return { x: Math.round(point.x), y: Math.round(point.y) };
    if (!M) return orig.call(this, point, behavior, ...rest);
    return fineAt(this, orig, point, mode);
  };
  try { return fn(); }
  finally {
    if (own) grid.getSnappedPoint = orig; else delete grid.getSnappedPoint;
    delete grid._penumbraSnapping;
    delete grid._penumbraOrigSnap;
  }
}

/**
 * The sheet's Dim and Bright follow the light's radius while it's dragged on the canvas (0.49): core's radius
 * handle changes the drag copy's radii; the open sheet's boxes show them, written as values only (no input
 * event, so nothing is saved by the sheet: the drop saves as core does).
 */
function followRadius(light) {
  if (!sessions.size || !light?.document) return;
  const id = light.document.id, c = light.document.config ?? {};
  // While the light is dragged (its radius too), only its drag copy counts: the original still refreshes with its
  // old radius, and following both made the boxes flip between the two on every mouse move (0.50.3).
  if (!light.isPreview && (canvas?.lighting?.preview?.children ?? []).some(p => p?.document?.id === id && !p.destroyed)) return;
  for (const s of sessions.values()) {
    if (s.doc?.id !== id || !s.root?.isConnected) continue;
    for (const k of ["dim", "bright"]) {
      const v = Number(c[k]);
      const el = s.root.querySelector(`[name="config.${k}"]`);
      if (!el || !Number.isFinite(v) || Number(el.value) === v) continue;
      try { el.value = v; } catch { /* read-only */ }
      for (const i of el.querySelectorAll?.("input") ?? []) i.value = v;
    }
  }
}

/*
 * Troubleshooting the circle seen while dragging a spotlight / directional
 * light: api.debugDrag() arms a one-shot report of the next dragged light
 * preview (its display tree), and of the layer's other drag bits.
 */
let dragWatch = false;
export function debugDrag() {
  dragWatch = true;
  console.log(`${MODULE_ID} | drag report armed: drag a spotlight or directional light now`);
}

function onRefreshForDrag(light) {
  if (!dragWatch || !light?.isPreview || lightKind(light.document) === "point") return;
  dragWatch = false;
  const report = {
    light: light.document?.id, kind: lightKind(light.document),
    radius: { bright: light.document?.config?.bright, dim: light.document?.config?.dim },
    preview: describeTree(light, 4),
    previewLayer: describeTree(canvas.lighting?.preview, 1),
    original: describeTree(canvas.lighting?.get?.(light.document?.id), 2)
  };
  console.log(`${MODULE_ID} | drag report`, report);
  console.log(JSON.stringify(report));
}

/*
 * Core's own preview (v14 PlaceableConfig, option `preview`) draws a copy of
 * the light while its sheet is open and hides the real one: the light can't
 * be dragged, and a spotlight's copy doesn't follow its target. The sheet
 * writes every change to the light itself instead (see Live changes), so for
 * GMs the sheet's "preview" is the light's own document: core's
 * _prepareContext reads `this._preview` (model, parent…) so it can't be left
 * null (0.3.4–0.4.0 skipped _initializePreview and crashed there), and the
 * steps that would change or destroy the preview (_createPreview,
 * _previewChanges, _resetPreview, _destroyPreview) do nothing while it is the
 * real document: they'd edit it locally (updateSource, so a later
 * doc.update would see no change and not save) or destroy the real light.
 * These wrappers may skip core, hence libWrapper type MIXED.
 */
const LIVE = Symbol("penumbraLiveSheet");
function replaceCorePreview() {
  const cls = foundry.applications?.sheets?.AmbientLightConfig;
  if (cls?.DEFAULT_OPTIONS && typeof cls.DEFAULT_OPTIONS === "object") cls.DEFAULT_OPTIONS.preview = false;
  const base = "foundry.applications.sheets.AmbientLightConfig.prototype.";
  if (typeof cls?.prototype?._initializePreview !== "function") return;
  wrapPath(base + "_initializePreview", async function (wrapped, ...args) {
    if (!game.user?.isGM || !this.document) return wrapped(...args);
    this[LIVE] = true;
    this._preview = this.document;   // GMs: live changes on the light itself
  }, undefined, "MIXED");
  for (const name of ["_createPreview", "_previewChanges", "_resetPreview", "_destroyPreview"]) {
    if (typeof cls.prototype[name] !== "function") continue;
    wrapPath(base + name, function (wrapped, ...args) {
      if (this[LIVE]) return name === "_createPreview" ? this.document : undefined;
      return wrapped(...args);
    }, undefined, "MIXED");
  }
}

export function init() {
  kit.installStyles();
  installGoboPreview();
  replaceCorePreview();
  snapLights();
  Hooks.on("refreshAmbientLight", onRefreshForDrag);
  Hooks.on("refreshAmbientLight", followRadius);
  softShadows.setSheetUI(sectionUI);
  Hooks.on("renderAmbientLightConfig", onRender);
  Hooks.on("closeAmbientLightConfig", onSheetClose);
  Hooks.on("updateAmbientLight", onLightUpdate);
  Hooks.on("renderSettingsConfig", groupSettings);
  // The settings window closed (saved or not): the saved snapping applies again.
  Hooks.on("closeSettingsConfig", () => { pendingSnap = null; });
}

/** For tests: the render handler and settings grouper. */
export const _test = { fineAt, snapMode, onRender, groupSettings, markIgnored, effectiveKind, nudgeLights, removeDuplicateSections, sessions, onSheetClose };
