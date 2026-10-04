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
 * - Soft Shadows: per-light mode, bulb size, darkness (flags.penumbra.shadows);
 *   dimmed with a note when the light can't be softened (emission cone, or
 *   walls off).
 * - Spotlight: beam settings on a spotlight source, a note on a target, and a
 *   "Make spotlight" / "Make ordinary light" button. On a source, the core
 *   fields a spotlight ignores (radius, emission angle, rotation) are dimmed.
 *
 * Core fields are left as core's: same names, same saving, same preview. The
 * Penumbra fields are named after their flags, so the sheet saves them too.
 * Everything is done to the rendered DOM after every render hook (ours and
 * other modules'), before the browser paints.
 *
 * Client setting lightConfig.compact (default on): off = core's own tabbed
 * layout, with the Penumbra sections at the end of the Basic tab.
 */

import { MODULE_ID } from "./shared.js";
import * as softShadows from "./soft-shadows.js";
import * as spot from "./spot.js";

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

/** Dim (never hide) core rows a spotlight ignores; undo it on lights that aren't spotlights. */
function markIgnored(root, doc) {
  const role = spot.isActive() ? (spot.isSource(doc) ? "source" : spot.isTarget(doc) ? "target" : "none") : "none";
  const want = new Set();
  if (role === "source") {
    for (const name of spot.SOURCE_IGNORED_FIELDS) {
      const g = root.querySelector(`[name="${name}"]`)?.closest(".form-group");
      if (g) want.add(g);
    }
  } else if (role === "target") {
    for (const el of root.querySelectorAll('[name^="config."]')) {
      const g = el.closest(".form-group");
      if (g && !g.closest(".pn-section")) want.add(g);
    }
  }
  for (const g of root.querySelectorAll("[data-pn-ignored]")) {
    if (want.has(g)) continue;
    g.classList.remove("pn-na");
    delete g.dataset.pnIgnored;
  }
  const note = game.i18n.localize(role === "target" ? "PENUMBRA.LightConfig.IgnoredByTarget" : "PENUMBRA.LightConfig.IgnoredBySpot");
  for (const g of want) {
    g.classList.add("pn-na");
    if (g.dataset.pnIgnored) continue;
    g.dataset.pnIgnored = "1";
    addHelp(g.querySelector(":scope > label, label"), `<em>${note}</em>`);
  }
}

/**
 * Soft shadows only apply to full-circle lights that walls block: dim the
 * section and show why, following the form as it changes.
 */
function watchSoftRelevance(root, section) {
  const note = section.querySelector(".pn-cone-note");
  const update = () => {
    const angle = root.querySelector('[name="config.angle"]');
    const walls = root.querySelector('[name="walls"]');
    const cone = angle && angle.value !== "" && Number(angle.value) < 360;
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

/* -------------------------------------------- */
/*  Hook                                        */
/* -------------------------------------------- */

/** Build (or keep) the Penumbra sections for this light; returns them in display order. */
function penumbraSections(app, root, doc) {
  const out = [];
  if (!game.user.isGM) return out;
  // Spotlight first decides whether Soft Shadows applies: spotlights aren't softened.
  const spotPart = spot.isActive() && spot.isSpotPart(doc);
  let soft = root.querySelector("fieldset.pn-soft-shadows");
  if (softShadows.isActive() && !spotPart) {
    if (!soft) { soft = softShadows.buildSheetSection(doc, sectionUI); sectionUI.finish(app, root, soft); }
    out.push(soft);
  } else soft?.remove();
  if (spot.isActive()) {
    let sp = root.querySelector("fieldset.pn-spot");
    const role = spot.isSource(doc) ? "source" : spot.isTarget(doc) ? "target" : "none";
    if (sp && sp.dataset.pnRole !== role) { sp.remove(); sp = null; }
    if (!sp) { sp = spot.buildSheetSection(doc, sectionUI); sectionUI.finish(app, root, sp); }
    out.push(sp);
  }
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
        for (const s of sections) if (s.parentElement !== host) host.append(s);
      }

      markIgnored(root, doc);
      const soft = sections.find(s => s.classList.contains("pn-soft-shadows"));
      if (soft) watchSoftRelevance(root, soft);
      if (spot.isActive()) spot.renameSheet(app, root, doc);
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
  ["sun", "PENUMBRA.Settings.Sun"]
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
export const _test = { onRender, groupSettings, flattenTabs, markIgnored };
