/**
 * Penumbra: the Ambient Light config panel.
 *
 * One tighter panel instead of core's tabbed sheet, in the same style as Slow
 * Doors' wall panel (wall-config.js):
 * - core's tabs (Basic, Animation, Advanced…) become collapsible sections in
 *   one column, Penumbra's sections sitting between Basic and the rest;
 * - every fieldset legend and h2–h4 header collapses its section; collapsed
 *   state is remembered per client;
 * - hints become (?) tooltips; tight spacing;
 * - the window shrinks back to fit whenever a section opens or closes.
 *
 * Penumbra sections (GM only, since they write flags):
 * - Light type: Point / Spotlight / Directional buttons that convert the
 *   light at once (a spotlight gets a target light), or a note on a target.
 * - Spotlight (beam settings) or Directional (altitude, orbit), by type.
 * - Soft Shadows: per-light mode, bulb size (an angle for directional
 *   lights), darkness (flags.penumbra.shadows); dimmed with a note when the
 *   light can't be softened (emission cone, or walls off).
 * Core fields a type ignores are dimmed with a note (a spotlight: radius,
 * emission angle, rotation; a directional light: radius, emission angle,
 * elevation; its Rotation is its direction).
 *
 * Core fields are left as core's: same names, same saving, same preview. The
 * Penumbra fields are named after their flags, so the sheet saves them too.
 * Everything is done to the rendered DOM after every render hook (ours and
 * other modules'), before the browser paints.
 *
 * Client setting lightConfig.compact (default on): off = core's own tabbed
 * layout, with the Penumbra sections at the end of the Basic tab.
 */

import { MODULE_ID, lightKind } from "./shared.js";
import * as softShadows from "./soft-shadows.js";
import * as spot from "./spot.js";
import * as directional from "./directional.js";

const UI = {
  STORE_KEY: `${MODULE_ID}.lightConfig.collapsed`,
  COLLAPSED_BY_DEFAULT: /^tab:advanced$/,   // keys matching start closed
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

function addChevron(el) {
  if (el.querySelector(":scope > .pn-chev")) return;
  const i = document.createElement("i");
  i.className = "fa-solid fa-chevron-down pn-chev";
  el.prepend(i);
}

function addHelp(target, text) {
  if (!target || !text) return;
  target.dataset.tooltip = target.dataset.tooltip ? `${target.dataset.tooltip}<br>${text}` : text;
  if (!target.querySelector(":scope > .pn-help")) target.insertAdjacentHTML("beforeend", HELP);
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
 * Helpers the feature sections build their rows with. Rows sit in a 3-column
 * grid: label (hint as tooltip) | control | readout or unit.
 */
export const sectionUI = {
  row(label, hint, control, { cls = "" } = {}) {
    return `<div class="pn-row ${cls}">
      <span class="pn-label"${hint ? ` data-tooltip="${escapeAttr(hint)}"` : ""}>${label}${hint ? HELP : ""}</span>
      ${control}
    </div>`;
  },
  select(name, current, options) {
    return `<select class="pn-span" name="${name}">${options.map(([v, label]) =>
      `<option value="${escapeAttr(v)}" ${String(current ?? "") === String(v) ? "selected" : ""}>${label}</option>`).join("")}</select>`;
  },
  number(name, value, { min, max, step, placeholder, unit } = {}) {
    const attr = (k, v) => (v === undefined || v === null ? "" : ` ${k}="${escapeAttr(v)}"`);
    return `<input type="number" name="${name}" value="${escapeAttr(value)}"${attr("min", min)}${attr("max", max)}${attr("step", step)}${attr("placeholder", placeholder)}>
      <span class="pn-unit">${unit ?? ""}</span>`;
  },
  range(name, value, min, max, step, suffix = "") {
    return `<input type="range" name="${name}" value="${escapeAttr(value)}" min="${min}" max="${max}" step="${step}" data-pn-suffix="${escapeAttr(suffix)}">
      <output class="pn-readout">${escapeAttr(value)}${suffix}</output>`;
  },
  button(cls, icon, label, hint) {
    return `<button type="button" class="${cls}"${hint ? ` data-tooltip="${escapeAttr(hint)}"` : ""}><i class="${icon}"></i>${label}</button>`;
  },
  notifyError(msg) { ui.notifications?.error(msg); },
  /** After a section is in the window: collapsing, live slider readouts. */
  finish(app, root, section) {
    const legend = section.querySelector(":scope > legend");
    if (legend && section.dataset.pnKey) makeCollapsible(app, legend, () => [section], section.dataset.pnKey);
    section.addEventListener("input", ev => {
      const el = ev.target;
      if (el?.type !== "range") return;
      const out = el.nextElementSibling;
      if (out?.tagName === "OUTPUT") out.textContent = `${el.value}${el.dataset.pnSuffix ?? ""}`;
    });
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

/**
 * Core's tabs as stacked sections: a header (the tab's own label and icon)
 * before each tab, the nav hidden. Re-run on every render: Foundry may have
 * replaced a tab's element, so headers are re-placed and state re-applied.
 */
function flattenTabs(app, root) {
  const content = root.querySelector(".window-content") ?? root;
  const navs = [...content.querySelectorAll("nav.tabs, nav.sheet-tabs, nav[data-group]")];
  let first = null;
  for (const nav of navs) {
    for (const item of nav.querySelectorAll("[data-tab]")) {
      const tabId = item.dataset.tab, group = item.dataset.group ?? nav.dataset.group ?? "";
      const tab = [...content.querySelectorAll(`.tab[data-tab="${tabId}"]`)]
        .find(t => !nav.contains(t) && (!group || !t.dataset.group || t.dataset.group === group));
      if (!tab) continue;
      first ??= tab;
      const key = `tab:${tabId}`;
      let head = content.querySelector(`.pn-tab-head[data-pn-for="${group}:${tabId}"]`);
      if (!head) {
        head = document.createElement("h3");
        head.className = "pn-tab-head";
        head.dataset.pnFor = `${group}:${tabId}`;
        const icon = item.querySelector("i")?.cloneNode(true);
        if (icon) { icon.classList.add("pn-icon"); head.append(icon); }
        head.append(document.createTextNode(titleOf(item) || item.dataset.tooltip || item.getAttribute("aria-label") || tabId));
      }
      if (head.nextElementSibling !== tab) tab.before(head);
      tab.classList.add("pn-flat-tab");
      const selector = `.tab[data-tab="${tabId}"]`;
      makeCollapsible(app, head, () => [...content.querySelectorAll(selector)].filter(t => !nav.contains(t)), key);
    }
    nav.classList.add("pn-hidden-nav");
  }
  return first;
}

function makeDialogCollapsibles(app, content) {
  for (const fs of content.querySelectorAll("fieldset")) {
    if (fs.classList.contains("pn-section")) continue;
    const legend = fs.querySelector(":scope > legend");
    if (!legend) continue;
    makeCollapsible(app, legend, () => [fs], `fs:${titleOf(legend)}`);
  }
  for (const h of content.querySelectorAll(UI.HEADER_SELECTOR)) {
    if (h.dataset.pnCollapse || h.closest("legend, .pn-section") || h.classList.contains("pn-tab-head")) continue;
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
  if (label.dataset.pnTipCore === undefined) label.dataset.pnTipCore = label.dataset.tooltip ?? "";
  const core = label.dataset.pnTipCore;
  if (!text) {
    if (core) label.dataset.tooltip = core; else delete label.dataset.tooltip;
    return;
  }
  label.dataset.tooltip = core ? `${core}<br><em>${text}</em>` : `<em>${text}</em>`;
  if (!label.querySelector(":scope > .pn-help")) label.insertAdjacentHTML("beforeend", HELP);
}

/** Dim (never hide) the core rows this kind of light ignores, with a note; undo it for the rest. */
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
    g.classList.remove("pn-na");
    delete g.dataset.pnIgnored;
    setNote(g, null);
  }
  for (const [g, note] of want) {
    g.classList.add("pn-na");
    g.dataset.pnIgnored = "1";
    setNote(g, note);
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

/** Window title and submit button for Penumbra's light types (core's wording otherwise). */
function renameSheet(app, root, kind) {
  const titleEl = app.window?.title ?? root.querySelector(".window-title");
  const button = root.querySelector('button[type="submit"]');
  if (titleEl && titleEl.dataset.pnCore === undefined) titleEl.dataset.pnCore = titleEl.textContent;
  if (button && button.dataset.pnCore === undefined) button.dataset.pnCore = button.innerHTML;
  const labels = { spot: "PENUMBRA.Spot.SourceName", target: "PENUMBRA.Spot.TargetName", directional: "PENUMBRA.Directional.Name" };
  if (!labels[kind]) {
    if (titleEl?.dataset.pnRenamed) { titleEl.textContent = titleEl.dataset.pnCore; delete titleEl.dataset.pnRenamed; }
    if (button?.dataset.pnRenamed) { button.innerHTML = button.dataset.pnCore; delete button.dataset.pnRenamed; }
    return;
  }
  const what = game.i18n.localize(labels[kind]);
  const name = app.document?.name;
  if (titleEl) { titleEl.textContent = name && name !== what ? `${what}: ${name}` : what; titleEl.dataset.pnRenamed = "1"; }
  if (button) {
    const icon = button.querySelector("i");
    button.replaceChildren(...(icon ? [icon, " "] : []), game.i18n.format("PENUMBRA.Spot.UpdateButton", { what }));
    button.dataset.pnRenamed = "1";
  }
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
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-type";
  fieldset.dataset.pnKey = "pn:type";
  const head = `<legend><i class="fa-solid fa-lightbulb pn-icon"></i>${L("Type")}</legend>`;
  if (kind === "target") {
    fieldset.innerHTML = `${head}<p class="pn-note">${game.i18n.localize("PENUMBRA.Spot.TargetSheetHint")}</p>`;
    return fieldset;
  }
  const kinds = [["point", "fa-solid fa-lightbulb", L("TypePoint"), L("TypePointHint")]];
  if (spot.isActive()) kinds.push(["spot", "fa-solid fa-bullseye", L("TypeSpot"), L("TypeSpotHint")]);
  if (directional.isActive()) kinds.push(["directional", "fa-solid fa-sun", L("TypeDirectional"), L("TypeDirectionalHint")]);
  fieldset.innerHTML = `${head}<div class="pn-seg" role="group">${kinds.map(([k, icon, label, hint]) =>
    `<button type="button" data-pn-kind="${k}" class="${k === kind ? "pn-active" : ""}" aria-pressed="${k === kind}" data-tooltip="${escapeAttr(hint)}"><i class="${icon}"></i>${label}</button>`).join("")}</div>`;
  fieldset.querySelector(".pn-seg").addEventListener("click", async ev => {
    const button = ev.target.closest("button[data-pn-kind]");
    if (!button || button.dataset.pnKind === kind) return;
    ev.preventDefault();
    for (const b of fieldset.querySelectorAll("button")) b.disabled = true;
    try {
      await convertLight(doc, button.dataset.pnKind);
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
  keep("fieldset.pn-type", spot.isActive() || directional.isActive(), () => buildTypeSection(app, doc, kind));
  keep("fieldset.pn-spot", kind === "spot", () => spot.buildSheetSection(doc, sectionUI));
  keep("fieldset.pn-directional", kind === "directional", () => directional.buildSheetSection(doc, sectionUI));
  keep("fieldset.pn-soft-shadows", softShadows.isActive() && kind !== "target", () => softShadows.buildSheetSection(doc, sectionUI));
  return out;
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
      const basic = content.querySelector('.tab[data-tab="basic"]');
      const sections = penumbraSections(app, root, doc);
      const kind = effectiveKind(doc);

      if (compact) {
        root.classList.add("pn-compact");
        const firstTab = flattenTabs(app, root);
        // Penumbra sections right after Basic (or the first tab), as sections of their own.
        let after = basic ?? firstTab;
        for (const s of sections) {
          if (after) { if (after.nextElementSibling !== s) after.after(s); after = s; }
          else {
            const footer = form.querySelector(":scope > footer, .form-footer");
            if (footer) footer.before(s); else form.append(s);
          }
        }
        hintsToTooltips(content);
        makeDialogCollapsibles(app, content);
      } else {
        const host = basic ?? form;
        for (const s of sections) if (s.parentElement !== host || s !== host.lastElementChild) host.append(s);
      }

      markIgnored(root, doc, kind);
      const soft = sections.find(s => s.classList.contains("pn-soft-shadows"));
      if (soft) watchSoftRelevance(root, soft, kind);
      renameSheet(app, root, kind);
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
  ["lightConfig", "PENUMBRA.Settings.General"],
  ["softShadows", "PENUMBRA.Settings.SoftShadows"],
  ["spot", "PENUMBRA.Settings.Spot"],
  ["directional", "PENUMBRA.Settings.Directional"]
];

/** Penumbra's rows in the core settings window, grouped under a collapsible heading per feature. */
function groupSettings(app, element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root) return;
  const rowOf = el => el.closest(".form-group");
  const rows = new Map();   // feature -> [form-group]
  for (const el of root.querySelectorAll(`[name^="${MODULE_ID}."], [data-setting-id^="${MODULE_ID}."]`)) {
    const id = el.dataset?.settingId ?? el.getAttribute("name");
    const feature = id.slice(MODULE_ID.length + 1).split(".")[0];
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
}

export function init() {
  softShadows.setSheetUI(sectionUI);
  Hooks.on("renderAmbientLightConfig", onRender);
  Hooks.on("renderSettingsConfig", groupSettings);
}

/** For tests: the render handler and settings grouper. */
export const _test = { onRender, groupSettings, flattenTabs, markIgnored, effectiveKind };
