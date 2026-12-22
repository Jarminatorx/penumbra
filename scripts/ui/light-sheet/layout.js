import { FLAGS } from "../../core/flag-schema.js";
import { flagField } from "../../host/scene/flags.js";
import { kit } from "../panel.js";
import { IGNORED_FIELDS } from "../sections/directional.js";
import { SOURCE_IGNORED_FIELDS } from "../sections/spot.js";
import { animationTab, ensureTab } from "./tab-nav.js";
import { lightLabels } from "../../light/names.js";

const { helpOf } = kit;
const titleOf = el => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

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

const L = k => game.i18n.localize(`PENUMBRA.LightConfig.${k}`);
const rowOf = (root, name) => root.querySelector(`[name="${name}"]`)?.closest(".form-group");

function namedRows(root, names, note) {
  const rows = new Map();
  for (const name of names) { const g = rowOf(root, name); if (g) rows.set(g, note); }
  return rows;
}

/** A target's core config rows outside Penumbra's own sections. */
function targetRows(root) {
  const rows = new Map();
  for (const el of root.querySelectorAll('[name^="config."]')) {
    const g = el.closest(".form-group");
    if (g && !g.closest(".pn-section")) rows.set(g, L("IgnoredByTarget"));
  }
  return rows;
}

/** The rows this type of light ignores, each with its note. */
function ignoredRows(root, sheetType) {
  if (sheetType === "spot") return namedRows(root, SOURCE_IGNORED_FIELDS, L("IgnoredBySpot"));
  if (sheetType === "directional") return namedRows(root, IGNORED_FIELDS, L("IgnoredByDirectional"));
  if (sheetType === "target") return targetRows(root);
  return new Map();
}

function showRowsNoLongerIgnored(root, want) {
  for (const g of root.querySelectorAll("[data-pn-ignored]")) {
    if (want.has(g)) continue;
    g.classList.remove("pn-na", "pn-hidden-row");
    delete g.dataset.pnIgnored;
    setNote(g, null);
  }
}

/** A fieldset left with nothing to show goes too. */
function markEmptiedFieldsets(root, sheetType) {
  for (const fs of root.querySelectorAll("fieldset.pn-emptied")) fs.classList.remove("pn-emptied");
  if (sheetType !== "spot" && sheetType !== "directional") return;
  for (const fs of root.querySelectorAll("fieldset:not(.pn-section)")) {
    if (fs.querySelector(".form-group") && !fs.querySelector(".form-group:not(.pn-hidden-row):not(.pn-grading-hidden)")) fs.classList.add("pn-emptied");
  }
}

const isFullCircle = angleEl => !angleEl || angleEl.value === "" || !(Number(angleEl.value) < 360);

/**
 * A point light's Rotation only turns its emission angle: greyed while that's a full circle (0.39), following
 * the Emission Angle field as it changes.
 */
function followEmissionAngle(root, rot, sheetType) {
  const point = sheetType === "point";
  const angleEl = root.querySelector('[name="config.angle"]');
  const update = () => {
    const full = point && isFullCircle(angleEl);
    rot.classList.toggle("pn-na", full);
    if (point) setNote(rot, full ? L("RotationNeedsCone") : null);
  };
  update();
  if (!point || !angleEl) return;
  const watch = root._pnRotWatch = new AbortController();
  const on = ev => { if (ev.target?.name === "config.angle") update(); };
  root.addEventListener("input", on, { signal: watch.signal });
  root.addEventListener("change", on, { signal: watch.signal });
}

/**
 * Hide the core rows this type of light ignores (a spotlight's radius,
 * emission angle, rotation…; a directional light's radius, elevation…); show
 * them again for the rest. (0.3.x dimmed them with a note.)
 */
export function markIgnored(root, doc, sheetType) {
  const want = ignoredRows(root, sheetType);
  showRowsNoLongerIgnored(root, want);
  for (const [g, note] of want) {
    // A target's rows are hidden by minimalTargetSheet; others are hidden here.
    g.classList.add(sheetType === "target" ? "pn-na" : "pn-hidden-row");
    g.dataset.pnIgnored = "1";
    setNote(g, note);
  }
  markEmptiedFieldsets(root, sheetType);
  root._pnRotWatch?.abort();
  const rot = rowOf(root, "rotation");
  if (!rot || want.has(rot)) return;
  // A directional light's Rotation is its direction: say so (not dimmed).
  setNote(rot, sheetType === "directional" ? L("RotationIsDirection") : null);
  followEmissionAngle(root, rot, sheetType);
}

/**
 * Soft shadows only apply to lights that walls block and, for ordinary
 * lights, full-circle ones (spotlights and directional lights ignore the
 * emission angle): dim the section and show why, following the form.
 */
export function watchSoftRelevance(root, section, sheetType) {
  const note = section.querySelector(".pn-cone-note");
  const update = () => {
    const angle = root.querySelector('[name="config.angle"]');
    const walls = root.querySelector('[name="walls"]');
    const cone = sheetType === "point" && angle && angle.value !== "" && Number(angle.value) < 360;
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
export function minimalTargetSheet(app, root, sheetType) {
  const on = sheetType === "target";
  root.classList.toggle("pn-target-sheet", on);
  for (const el of root.querySelectorAll(".pn-target-hide")) el.classList.remove("pn-target-hide");
  if (!on) return;
  const content = root.querySelector(".window-content") ?? root;
  hideRowsATargetIgnores(content);
  showOnlyBasicTab(app, content);
}

function hideRowsATargetIgnores(content) {
  for (const group of content.querySelectorAll(".form-group")) {
    if (group.closest(".pn-section") || group.classList.contains("pn-follow-row")) continue;
    const names = [...group.querySelectorAll("[name]")].map(f => f.getAttribute("name").replace(/\.\d+$/, ""));
    if (!names.some(n => TARGET_FIELDS.has(n))) group.classList.add("pn-target-hide");
  }
  for (const fs of content.querySelectorAll("fieldset:not(.pn-section)")) {
    if (!fs.querySelector(".form-group:not(.pn-target-hide)")) fs.classList.add("pn-target-hide");
  }
}

/** Switches to the Basic tab, then hides the tab bar and the other tabs. */
function showOnlyBasicTab(app, content) {
  const basicLink = content.querySelector('nav [data-tab="basic"]');
  const basic = content.querySelector('.tab[data-tab="basic"]');
  if (basic && !basic.classList.contains("active")) app.changeTab("basic", basicLink?.dataset.group ?? basic.dataset.group ?? "sheet");
  for (const nav of content.querySelectorAll("nav.tabs, nav.sheet-tabs, nav[data-group]")) nav.classList.add("pn-target-hide");
  for (const tab of content.querySelectorAll(".tab[data-tab]")) if (tab.dataset.tab !== "basic") tab.classList.add("pn-target-hide");
}

/**
 * Window title and submit button for Penumbra's light types (core's wording
 * otherwise). The light's name already says what it is ("Spotlight (12)"):
 * a title showing the name is left alone; otherwise core's "Ambient Light"
 * in it becomes the type ("Spotlight Configuration").
 */
export function renameSheet(app, root, sheetType) {
  const titleEl = app.window?.title ?? root.querySelector(".window-title");
  const button = root.querySelector('button[type="submit"]');
  rememberCore(titleEl, "textContent");
  rememberCore(button, "innerHTML");
  const labels = lightLabels();
  if (!["spot", "target", "directional"].includes(sheetType)) {
    restoreCore(titleEl, "textContent");
    restoreCore(button, "innerHTML");
    return;
  }
  const what = labels[sheetType];
  if (titleEl) retitle(titleEl, String(app.document?.name ?? "").trim(), labels.point, what);
  if (button) {
    const icon = button.querySelector("i");
    button.replaceChildren(...(icon ? [icon, " "] : []), game.i18n.format("PENUMBRA.Spot.UpdateButton", { what }));
    button.dataset.pnRenamed = "1";
  }
}

function rememberCore(el, prop) {
  if (el && el.dataset.pnCore === undefined) el.dataset.pnCore = el[prop];
}

function restoreCore(el, prop) {
  if (!el?.dataset.pnRenamed) return;
  el[prop] = el.dataset.pnCore;
  delete el.dataset.pnRenamed;
}

function retitle(titleEl, name, pointLabel, what) {
  const core = titleEl.dataset.pnCore;
  const title = name && core.includes(name) ? core : core.replace(pointLabel, what);
  if (title === core && !titleEl.dataset.pnRenamed) return;
  titleEl.textContent = title;
  titleEl.dataset.pnRenamed = "1";
}

/**
 * A Brightness row in Light Appearance, under Color Intensity: a stand-in for
 * core's Luminosity (Advanced tab), which is the light's basic brightness but
 * buried. It has no name of its own (the form saves core's field only): moving
 * it sets core's field as if typed (so the sheet previews and saves it live),
 * and it follows core's field when that changes.
 */
export function addBrightnessRow(host) {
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
export function placeTintRow(host, soft) {
  const appearance = appearanceFieldset(host);
  if (!appearance) return;
  const name = flagField(FLAGS.shadows, "tint");
  const field = soft?.querySelector(`[name="${name}"]`);
  let row = appearance.querySelector(".pn-tint-moved");
  if (!field) { if (!soft) row?.remove(); return; }
  row ??= newTintRow();
  row.querySelector(".form-fields").replaceChildren(field);
  soft.querySelector(".pn-tint-row")?.remove();
  const after = appearance.querySelector(".pn-brightness") ?? appearance.querySelector('[name="config.alpha"]')?.closest(".form-group");
  if (!after) { if (row.parentElement !== appearance) appearance.append(row); }
  else if (after.nextElementSibling !== row) after.after(row);
}

function newTintRow() {
  const text = k => game.i18n.localize(`PENUMBRA.SoftShadows.Sheet.${k}`);
  const row = document.createElement("div");
  row.className = "form-group pn-tint-moved";
  row.innerHTML = `<label>${text("Tint")}</label><div class="form-fields"></div><p class="hint">${text("TintHint")}</p>`;
  return row;
}

/**
 * Core's "Reset Advanced Options" button goes: it reset through core's preview,
 * which the live sheet replaces, so it did nothing. Each field's right-click
 * menu resets that field; a section heading's resets the section.
 */
export function removeAdvancedReset(content) {
  const adv = content.querySelector('.tab[data-tab="advanced"]');
  if (!adv) return;
  for (const b of adv.querySelectorAll("button")) {
    if (b.type === "submit") continue;
    if (/reset/i.test(b.dataset.action ?? "") || /reset/i.test(b.textContent ?? "")) b.remove();
  }
}

/**
 * Core's Name row inside the Light type section, right after the type row
 * (so the top reads Light type → Name → Preset). Core re-renders its Name row:
 * the one without our class is the newest and is kept; stale copies we moved
 * earlier are removed.
 */
export function nestNameRow(host, typeSection) {
  if (!host) return;
  if (!typeSection) { nameRowFirst(host); return; }
  const rows = [...new Set([...host.querySelectorAll('[name="name"]'), ...typeSection.querySelectorAll('[name="name"]')])].map(i => i.closest(".form-group")).filter(Boolean);
  const keepRow = rows.find(r => !r.classList.contains("pn-name-row")) ?? rows[0];
  if (!keepRow) return;
  for (const r of rows) if (r !== keepRow && r.classList.contains("pn-name-row")) r.remove();
  keepRow.classList.add("pn-name-row");
  const typeRow = typeSection.querySelector(".pn-type-row");
  if (typeRow && typeRow.nextElementSibling !== keepRow) typeRow.after(keepRow);
}

/** No Light type section (a spotlight's target): the Name row first. */
function nameRowFirst(host) {
  const row = host.querySelector('[name="name"]')?.closest(".form-group");
  if (row && host.firstElementChild !== row) host.prepend(row);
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
export function moveGrading(app, content, basic) {
  const adv = content.querySelector('.tab[data-tab="advanced"]');
  if (!adv || !basic) return null;
  // Kept on the app too: a re-render of the Basic part alone drops it, and its rows aren't in the tab any more.
  const fs = basic.querySelector("fieldset.pn-grading") ?? app._pnGrading ?? newGradingFieldset();
  const fresh = [...adv.children].filter(el => !el.classList.contains("pn-grading"));
  if (fresh.length) adoptRows(fs, fresh);
  app._pnGrading = fs;
  fs.querySelector('[name="config.luminosity"]')?.closest(".form-group")?.classList.add("pn-grading-hidden");
  hideAdvancedTab(app, content, adv);
  return fs;
}

function newGradingFieldset() {
  const fs = document.createElement("fieldset");
  fs.className = "pn-grading";
  fs.innerHTML = `<legend>${game.i18n.localize("PENUMBRA.LightConfig.Grading")}</legend><p class="pn-grading-note">${game.i18n.localize("PENUMBRA.LightConfig.GradingNote")}</p>`;
  return fs;
}

/** Core's fresh rows replace the ones moved before. Its own fieldsets' rows come out (one section, not one inside another). */
function adoptRows(fs, fresh) {
  for (const el of [...fs.children]) if (el.tagName !== "LEGEND" && !el.classList.contains("pn-grading-note")) el.remove();
  for (const el of fresh) {
    if (el.tagName !== "FIELDSET") { fs.append(el); continue; }
    fs.append(...[...el.children].filter(c => c.tagName !== "LEGEND"));
    el.remove();
  }
}

/** The Advanced tab and its nav entry go (back to Basic if it was showing). */
function hideAdvancedTab(app, content, adv) {
  const group = adv.dataset.group ?? "sheet";
  for (const nav of content.querySelectorAll('[data-tab="advanced"]')) if (!nav.classList.contains("tab")) nav.classList.add("pn-hidden-tab");
  adv.classList.add("pn-hidden-tab");
  if (adv.classList.contains("active")) app.changeTab("basic", group);
}

/**
 * The Gobo tab, after Volumetrics (or Light Animation): its section moves
 * there, out of the Basic tab. Like the Volumetrics tab, the section isn't one
 * of core's parts (re-renders keep it) and its nav entry is a copy of Light
 * Animation's, so core's tabs switch to it. No tabs: it stays in the Basic tab.
 */
function placeGoboTab(app, content, goboSection) {
  const anim = animationTab(content);
  let tab = content.querySelector(".tab.pn-gobo-tab");
  if (!goboSection) { tab?.remove(); content.querySelector(".pn-gobo-nav")?.remove(); return false; }
  if (!anim.section || !anim.nav) return false;
  if (!tab) {
    tab = document.createElement("section");
    tab.className = "tab pn-gobo-tab";
    tab.dataset.tab = "gobo";
    tab.dataset.group = anim.group;
  }
  const after = content.querySelector(".tab.pv-tab") ?? anim.section;
  if (after.nextElementSibling !== tab) after.after(tab);
  if (goboSection.parentElement !== tab) tab.append(goboSection);
  ensureTab(app, content, anim, {
    tab: "gobo", section: tab, cls: "pn-gobo-nav", icon: "fa-solid fa-shapes", label: game.i18n.localize("PENUMBRA.Gobo.Section"),
    navAfter: content.querySelector('.pv-nav[data-tab="volumes"]') ?? anim.nav
  });
  return true;
}

/**
 * Light type (with Name and Preset) at the very top: above the tab bar, so it's there on every tab and stays
 * pinned with it (kit.compact.pinTop); without tabs, first in the form (after a header).
 */
function placeTypeFirst({ content, form, basic }, type) {
  if (!type) return;
  const nav = basic ? [...content.querySelectorAll("nav.tabs, nav.sheet-tabs")].find(n => !n.closest(".tab")) : null;
  if (nav) {
    if (nav.previousElementSibling !== type && type.parentElement !== nav.parentElement) nav.before(type);
    return;
  }
  const first = basic ? basic.firstElementChild : form.querySelector(":scope > :not(header)");
  if (first !== type) (basic ?? form).insertBefore(type, first ?? null);
}

/** Light Grading right after Light Appearance, then each of `own` in turn (else at the end). */
function placeAfterAppearance(host, footer, grading, own) {
  let anchor = appearanceFieldset(host);
  if (grading && anchor) { if (anchor.nextElementSibling !== grading) anchor.after(grading); anchor = grading; }
  else if (grading && grading.parentElement !== host) host.append(grading);
  for (const s of own) {
    if (anchor) { if (anchor.nextElementSibling !== s) anchor.after(s); }
    else if (footer) footer.before(s);
    else host.append(s);
    anchor = s;
  }
}

function placeLast(host, footer, tail) {
  for (const s of tail) {
    if (footer) { if (footer.previousElementSibling !== s) footer.before(s); }
    else if (host.lastElementChild !== s) host.append(s);
  }
}

export function placeSections(sheet) {
  const { content, form, basic, sections, grading, app } = sheet;
  const host = basic ?? form;
  const footer = basic ? null : form.querySelector(":scope > footer, .form-footer");
  const withClass = name => sections.find(s => s.classList.contains(name));
  const type = withClass("pn-type"), goboSection = withClass("pn-gobo");
  const goboTabbed = placeGoboTab(app, content, goboSection);
  // Soft Shadows, Bounce, Gobo, then the Macro row last (just above other modules' sections, e.g. Tagger, which come after ours).
  const tail = [withClass("pn-soft-shadows"), withClass("pn-bounce"), goboTabbed ? null : goboSection, withClass("pn-macro-section")].filter(Boolean);
  const own = sections.filter(s => s !== type && !tail.includes(s) && !(goboTabbed && s === goboSection));
  placeTypeFirst(sheet, type);
  // (The Name row goes inside the Light type section: nestNameRow, once hints are tooltips.)
  placeAfterAppearance(host, footer, grading, own);
  placeLast(host, footer, tail);
}
