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

import { MODULE_ID, lightKind, lightLabels, visualized, setVisualized, wrapPath } from "./shared.js";
import * as softShadows from "./soft-shadows.js";
import * as presets from "./presets.js";
import * as macros from "./macros.js";
import * as fieldMenu from "./field-menu.js";
import * as spot from "./spot.js";
import * as directional from "./directional.js";
import * as bounce from "./bounce.js";
import { describeTree } from "./carrier.js";

const UI = {
  STORE_KEY: `${MODULE_ID}.lightConfig.collapsed`,
  COLLAPSED_BY_DEFAULT: /^$/,   // keys matching start closed (none)
  HEADER_SELECTOR: "h2, h3, h4"
};

/* -------------------------------------------- */
/*  Remembered collapse state (per client)      */
/* -------------------------------------------- */

function loadCollapsed() {
  try { return JSON.parse(localStorage.getItem(UI.STORE_KEY) ?? "{}") ?? {}; }
  catch { return {}; }
}
function saveCollapsed(key, collapsed) {
  try {
    const all = loadCollapsed();
    all[key] = collapsed;
    localStorage.setItem(UI.STORE_KEY, JSON.stringify(all));
  } catch { /* storage unavailable: state just isn't remembered */ }
}
export function isCollapsed(key) {
  const all = loadCollapsed();
  return key in all ? !!all[key] : UI.COLLAPSED_BY_DEFAULT.test(key);
}

/* -------------------------------------------- */
/*  Pieces                                      */
/* -------------------------------------------- */

const titleOf = el => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
export const escapeAttr = s => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const refit = app => { try { app.setPosition({ height: "auto" }); } catch { /* window closing */ } };
const HELP = `<i class="fa-regular fa-circle-question pn-help"></i>`;
/** A (?) icon carrying its own tooltip: tooltips show over the icon only, not the whole label (too busy). */
const helpIcon = text => `<i class="fa-regular fa-circle-question pn-help" data-tooltip="${escapeAttr(text)}"></i>`;
/** The (?) icon of a label (made if missing), with the label's own tooltip moved onto it. */
function helpOf(label) {
  let help = label.querySelector(":scope > .pn-help");
  if (!help) { label.insertAdjacentHTML("beforeend", HELP); help = label.querySelector(":scope > .pn-help"); }
  if (label.dataset.tooltip !== undefined) {
    if (help.dataset.tooltip === undefined) help.dataset.tooltip = label.dataset.tooltip;
    delete label.dataset.tooltip;
  }
  return help;
}

function addChevron(el) {
  if (el.querySelector(":scope > .pn-chev")) return;
  const i = document.createElement("i");
  i.className = "fa-solid fa-chevron-down pn-chev";
  el.prepend(i);
}

function addHelp(target, text) {
  if (!target || !text) return;
  const help = helpOf(target);
  help.dataset.tooltip = help.dataset.tooltip ? `${help.dataset.tooltip}<br>${text}` : text;
}

/**
 * Click `head` to collapse what `getBoxes()` returns (re-queried each time, so
 * parts Foundry re-renders are found again); remembered under `key`.
 */
function makeCollapsible(app, head, getBoxes, key) {
  const apply = collapsed => {
    head.classList.toggle("pn-collapsed", collapsed);
    for (const box of getBoxes()) box?.classList.toggle("pn-collapsed", collapsed);
  };
  apply(isCollapsed(key));
  if (head.dataset.pnCollapse) return apply;
  head.dataset.pnCollapse = key;
  addChevron(head);
  head.addEventListener("click", ev => {
    if (ev.target.closest(".pn-help, input, button, select, a")) return;
    const collapsed = !isCollapsed(key);
    saveCollapsed(key, collapsed);
    apply(collapsed);
    refit(app);
  });
  return apply;
}

/* -------------------------------------------- */
/*  Section building blocks (also for tokens)   */
/* -------------------------------------------- */

/**
 * Helpers the feature sections build their rows with. Rows sit in a 2-column
 * grid: label (hint as tooltip) | control (with its unit right after it).
 */
/** Slider ↔ number box pairs (sectionUI.range): each follows the other; the box's events carry the change. */
function linkSliders(root) {
  if (root._pnSliders) return;
  root._pnSliders = true;
  const pair = el => {
    const wrap = el.closest?.(".pn-slide");
    return wrap ? { slider: wrap.querySelector(".pn-slider"), box: wrap.querySelector(".pn-slide-num") } : null;
  };
  const relay = ev => {
    const p = pair(ev.target);
    if (!p?.slider || !p.box) return;
    if (ev.target === p.slider) {
      p.box.value = p.slider.value;
      ev.stopPropagation();
      p.box.dispatchEvent(new Event(ev.type, { bubbles: true }));
    } else if (ev.target === p.box && p.box.value !== "") {
      p.slider.value = p.box.value;
    } else if (ev.target === p.box && p.box.placeholder !== "") {
      p.slider.value = p.box.placeholder;   // blank: back to the default
    }
  };
  root.addEventListener("input", relay, true);
  root.addEventListener("change", relay, true);
}

export const sectionUI = {
  row(label, hint, control, { cls = "" } = {}) {
    return `<div class="pn-row ${cls}">
      <span class="pn-label">${label}${hint ? helpIcon(hint) : ""}</span>
      ${control}
    </div>`;
  },
  select(name, current, options) {
    return `<select class="pn-span" name="${name}">${options.map(([v, label]) =>
      `<option value="${escapeAttr(v)}" ${String(current ?? "") === String(v) ? "selected" : ""}>${label}</option>`).join("")}</select>`;
  },
  number(name, value, { min, max, step, placeholder, unit } = {}) {
    const attr = (k, v) => (v === undefined || v === null ? "" : ` ${k}="${escapeAttr(v)}"`);
    return `<div class="pn-field">
        <input type="number" name="${name}" value="${escapeAttr(value)}"${attr("min", min)}${attr("max", max)}${attr("step", step)}${attr("placeholder", placeholder)}>
        <span class="pn-unit">${unit ?? ""}</span>
      </div>`;
  },
  /**
   * A slider and a number box, linked: slide or type. The number box carries
   * the field's name (it's what saves; blank = the default, shown as its
   * placeholder); the slider just drives it. suffix: the unit after them.
   */
  range(name, value, min, max, step, suffix = "", { placeholder, ends } = {}) {
    const blankVal = value === null || value === undefined || value === "";
    const slideTo = blankVal ? (placeholder ?? min) : value;
    const ph = placeholder === undefined || placeholder === null ? "" : ` placeholder="${escapeAttr(placeholder)}"`;
    // ends: [left, right] words either side of the slider (a blend between two things).
    const end = i => (ends ? `<span class="pn-end">${ends[i]}</span>` : "");
    return `<div class="pn-slide${ends ? " pn-ends" : ""}">
        ${end(0)}<input type="range" class="pn-slider" value="${escapeAttr(slideTo)}" min="${min}" max="${max}" step="${step}" data-pn-for="${escapeAttr(name)}">${end(1)}
        <input type="number" class="pn-slide-num" name="${name}" value="${blankVal ? "" : escapeAttr(value)}" min="${min}" max="${max}" step="${step}"${ph}>
        <span class="pn-unit">${suffix ?? ""}</span>
      </div>`;
  },
  button(cls, icon, label, hint) {
    return `<button type="button" class="${cls}"${hint ? ` data-tooltip="${escapeAttr(hint)}"` : ""}><i class="${icon}"></i>${label}</button>`;
  },
  notifyError(msg) { ui.notifications?.error(msg); },
  /** After a section is in the window: collapsing, live slider readouts. */
  finish(app, root, section) {
    const legend = section.querySelector(":scope > legend");
    if (legend && section.dataset.pnKey) makeCollapsible(app, legend, () => [section], section.dataset.pnKey);
    linkSliders(section);
  }
};

/* -------------------------------------------- */
/*  Whole-dialog compaction                     */
/* -------------------------------------------- */

function hintsToTooltips(content) {
  for (const hint of content.querySelectorAll("p.hint:not(.pn-hint-tip)")) {
    if (hint.closest(".pn-section")) continue;
    const group = hint.closest(".form-group");
    const target = group
      ? group.querySelector(":scope > label, :scope > .form-label, label")
      : hint.parentElement?.matches("fieldset") ? hint.parentElement.querySelector(":scope > legend") : null;
    if (!target) continue; // leave standalone hints visible
    addHelp(target, hint.innerHTML.trim());
    hint.classList.add("pn-hint-tip");
  }
}

/*
 * Some modules add their section on every render without removing the last
 * one (Tagger), and Foundry re-renders the sheet on many changes (the light
 * type switch included), so copies pile up. Keep only the newest copy of any
 * section whose title appears more than once among siblings; core's own
 * sections all have different titles, ours are kept in place.
 */
function removeDuplicateSections(root) {
  const form = root.querySelector("form") ?? root;
  const seen = new Map();   // title -> newest fieldset
  const all = [...form.querySelectorAll("fieldset")].filter(fs => !fs.classList.contains("pn-section"));
  for (const fs of all.reverse()) {   // newest (last) first
    const legend = fs.querySelector(":scope > legend");
    const title = titleOf(legend);
    if (!title) continue;
    const kept = seen.get(title);
    if (kept && kept.parentElement === fs.parentElement) fs.remove();
    else if (!kept) seen.set(title, fs);
  }
}

function makeDialogCollapsibles(app, content) {
  for (const fs of content.querySelectorAll("fieldset")) {
    if (fs.classList.contains("pn-section")) continue;
    const legend = fs.querySelector(":scope > legend");
    if (!legend) continue;
    makeCollapsible(app, legend, () => [fs], `fs:${titleOf(legend)}`);
  }
  for (const h of content.querySelectorAll(UI.HEADER_SELECTOR)) {
    if (h.dataset.pnCollapse || h.closest("legend, .pn-section")) continue;
    const key = `h:${titleOf(h)}`;
    h.classList.add("pn-section-head");
    const following = () => headerSection(h);
    makeCollapsible(app, h, () => [], key);
    // Headers hide their following siblings rather than a box.
    const apply = collapsed => { for (const el of following()) el.classList.toggle("pn-hidden-by-header", collapsed); };
    apply(isCollapsed(key));
    h.addEventListener("click", () => apply(isCollapsed(key)));
  }
}

/**
 * Elements belonging to a header: following siblings up to the next header of
 * the same or higher level.
 */
function headerSection(h) {
  const level = Number(h.tagName[1]);
  const out = [];
  for (let s = h.nextElementSibling; s; s = s.nextElementSibling) {
    if (/^H[2-4]$/.test(s.tagName) && Number(s.tagName[1]) <= level) break;
    if (s.matches("footer, .form-footer, .pn-section")) break;
    out.push(s);
  }
  return out;
}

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
      if (fs.querySelector(".form-group") && !fs.querySelector(".form-group:not(.pn-hidden-row)")) fs.classList.add("pn-emptied");
    }
  }
  // A directional light's Rotation is its direction: say so (not dimmed).
  const rot = rowOf("rotation");
  if (rot && !want.has(rot)) setNote(rot, kind === "directional" ? L("RotationIsDirection") : null);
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
 * A spotlight target: only its name, position, elevation and levels; the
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
    if (group.closest(".pn-section")) continue;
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

function writeLight(doc, changes) {
  if (!Object.keys(changes).length || !game.user.isGM) return Promise.resolve();
  return doc.update(changes, { render: false, penumbraSheet: true }).catch(err => console.error(`${MODULE_ID} | light config | live change failed`, err));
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

/** The Preview switch, beside the submit button. */
function addPreviewSwitch(app, root, session) {
  const button = root.querySelector('button[type="submit"]');
  if (!button || root.querySelector(".pn-preview")) {
    const box = root.querySelector(".pn-preview input");
    if (box) box.checked = session.preview;
    return;
  }
  const label = document.createElement("label");
  label.className = "pn-preview";
  label.dataset.tooltip = game.i18n.localize("PENUMBRA.LightConfig.PreviewHint");
  label.innerHTML = `<input type="checkbox" checked> ${game.i18n.localize("PENUMBRA.LightConfig.Preview")}`;
  button.parentElement?.classList.add("pn-footer-row");
  button.before(label);
  const box = label.querySelector("input");
  box.checked = session.preview;
  box.addEventListener("change", ev => { ev.stopPropagation(); setPreview(session, box.checked); });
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
  const push = el => {
    const name = el.getAttribute("name");
    const value = fieldValue(el, getPath(session.snapshot, name));
    if (!session.preview) { markChanged(session); return; }
    if (typeof value === "number" && !Number.isFinite(value)) return;
    const current = getPath(docSource(session.doc), name);
    if (same(current, value)) return;
    writeLight(session.doc, { [name]: value });
  };
  const onEvent = ev => {
    const el = ev.target?.closest?.("[name]");
    if (!el || !liveFields(root).includes(el) || el.readOnly || !game.user.isGM) return;
    const name = el.getAttribute("name");
    // Sliders and typing: at most every 120 ms; a change commits at once.
    clearTimeout(timers.get(name));
    if (ev.type === "change") { timers.delete(name); push(el); }
    else timers.set(name, setTimeout(() => { timers.delete(name); push(el); }, 120));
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
  // Preset and Macro rows under it (tools for the whole light; they write at once).
  const available = k => k === "point" || (k === "spot" && spot.isActive()) || (k === "directional" && directional.isActive());
  fieldset.append(presets.buildRow(doc, { convert: convertLight, available, rerender: () => { rebase(app); app.render?.(); } }));
  fieldset.append(macros.buildRow(doc));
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
  keep("fieldset.pn-target", kind === "target", () => spot.buildTargetSection(doc, sectionUI));
  keep("fieldset.pn-directional", kind === "directional", () => directional.buildSheetSection(doc, sectionUI));
  keep("fieldset.pn-bounce", ["directional", "spot", "point"].includes(kind) && bounce.isActive(), () => bounce.buildSheetSection(doc, sectionUI));
  keep("fieldset.pn-soft-shadows", softShadows.isActive() && kind !== "target", () => softShadows.buildSheetSection(doc, sectionUI));
  return out;
}

/** The fieldset holding core's light appearance (colour, intensity…), or null. */
function appearanceFieldset(host) {
  const color = host.querySelector('[name="config.color"]');
  const fs = color?.closest("fieldset");
  if (fs && host.contains(fs) && !fs.classList.contains("pn-section")) return fs;
  return [...host.querySelectorAll("fieldset > legend")].find(l => /appearance/i.test(titleOf(l)))?.parentElement ?? null;
}

function placeSections(content, form, basic, sections) {
  const host = basic ?? form;
  const footer = basic ? null : form.querySelector(":scope > footer, .form-footer");
  const type = sections.find(s => s.classList.contains("pn-type"));
  const soft = sections.find(s => s.classList.contains("pn-soft-shadows"));
  const own = sections.filter(s => s !== type && s !== soft);
  // Light type at the very top (after a header, without tabs).
  if (type) {
    const first = basic ? basic.firstElementChild : form.querySelector(":scope > :not(header)");
    if (first !== type) host.insertBefore(type, first ?? null);
  }
  // The Name row right under it.
  const nameRow = host.querySelector('[name="name"]')?.closest(".form-group");
  if (nameRow) {
    const after = type ?? null;
    if (after ? after.nextElementSibling !== nameRow : host.firstElementChild !== nameRow) {
      if (after) after.after(nameRow); else host.prepend(nameRow);
    }
  }
  // The type's own section after Light Appearance (else at the end).
  let anchor = appearanceFieldset(host);
  for (const s of own) {
    if (anchor) { if (anchor.nextElementSibling !== s) anchor.after(s); }
    else if (footer) footer.before(s); else host.append(s);
    anchor = s;
  }
  // Soft Shadows last.
  if (soft) {
    if (footer) { if (footer.previousElementSibling !== soft) footer.before(soft); }
    else if (host.lastElementChild !== soft) host.append(soft);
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
      placeSections(content, form, basic, sections);

      root.classList.toggle("pn-compact", compact);
      if (compact) {
        hintsToTooltips(content);
        makeDialogCollapsibles(app, content);
      }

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
  const rowOf = el => el.closest(".form-group");
  const rows = new Map();   // feature -> [form-group]
  for (const el of root.querySelectorAll(`[name^="${MODULE_ID}."], [data-setting-id^="${MODULE_ID}."]`)) {
    const id = el.dataset?.settingId ?? el.getAttribute("name");
    let feature = id.slice(MODULE_ID.length + 1).split(".")[0];
    if (feature === "lightConfig") feature = "general";   // the light panel's settings sit with the general ones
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
    const mode = game.settings.get(MODULE_ID, "lightConfig.dragSnap");
    if (mode === "core" || !point) return core;
    if (mode === "free") return { x: Math.round(point.x), y: Math.round(point.y) };
    const M = CONST.GRID_SNAPPING_MODES, grid = canvas.grid;
    if (!M || !grid || grid.isGridless || typeof grid.getSnappedPoint !== "function") return core;
    return grid.getSnappedPoint(point, { mode: M.CENTER | M.VERTEX | M.CORNER | M.SIDE_MIDPOINT, resolution: mode === "finer" ? 4 : 2 });
  }, path => console.warn(`${MODULE_ID} | light config | can't patch ${path}: lights snap as in core`));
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
  replaceCorePreview();
  snapLights();
  Hooks.on("refreshAmbientLight", onRefreshForDrag);
  softShadows.setSheetUI(sectionUI);
  Hooks.on("renderAmbientLightConfig", onRender);
  Hooks.on("closeAmbientLightConfig", onSheetClose);
  Hooks.on("updateAmbientLight", onLightUpdate);
  Hooks.on("renderSettingsConfig", groupSettings);
}

/** For tests: the render handler and settings grouper. */
export const _test = { onRender, groupSettings, markIgnored, effectiveKind, nudgeLights, removeDuplicateSections, sessions, onSheetClose };
