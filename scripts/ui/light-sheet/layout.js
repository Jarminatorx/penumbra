import { FLAGS } from "../../core/flag-schema.js";
import { flagField } from "../../host/scene/flags.js";
import { kit } from "../panel.js";
import { IGNORED_FIELDS } from "../sections/directional.js";
import { SOURCE_IGNORED_FIELDS } from "../sections/spot.js";
import { animationTab, ensureTab } from "./tab-nav.js";
import { lightLabels } from "../../light/names.js";

const { helpOf } = kit;
const titleOf = el => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

// Adds a note to a row's label tooltip; null restores the original, kept under data-pn-tip-core.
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

// A target's core config rows outside Penumbra's own sections.
function targetRows(root) {
  const rows = new Map();
  for (const el of root.querySelectorAll('[name^="config."]')) {
    const g = el.closest(".form-group");
    if (g && !g.closest(".pn-section")) rows.set(g, L("IgnoredByTarget"));
  }
  return rows;
}

function ignoredRows(root, sheetType) {
  if (sheetType === "spot") return namedRows(root, SOURCE_IGNORED_FIELDS, L("IgnoredBySpot"));
  if (sheetType === "directional") return namedRows(root, IGNORED_FIELDS, L("IgnoredByDirectional"));
  if (sheetType === "target") return targetRows(root);
  return new Map();
}

function showRowsNoLongerIgnored(root, want) {
  for (const g of root.querySelectorAll("[data-pn-ignored]")) {
    if (want.has(g)) continue;
    kit.dim(g, "ignored", false);
    g.classList.remove("pn-hidden-row");
    delete g.dataset.pnIgnored;
    setNote(g, null);
  }
}

// A fieldset left with nothing to show hides too.
function markEmptiedFieldsets(root, sheetType) {
  for (const fs of root.querySelectorAll("fieldset.pn-emptied")) fs.classList.remove("pn-emptied");
  if (sheetType !== "spot" && sheetType !== "directional") return;
  for (const fs of root.querySelectorAll("fieldset:not(.pn-section)")) {
    if (fs.querySelector(".form-group") && !fs.querySelector(".form-group:not(.pn-hidden-row):not(.pn-grading-hidden)")) fs.classList.add("pn-emptied");
  }
}

const isFullCircle = angleEl => !angleEl || angleEl.value === "" || !(Number(angleEl.value) < 360);

// A point light's Rotation turns only its emission angle, so the row greys at a full circle.
function followEmissionAngle(root, rot, sheetType) {
  const point = sheetType === "point";
  const angleEl = root.querySelector('[name="config.angle"]');
  const update = () => {
    const full = point && isFullCircle(angleEl);
    kit.dim(rot, "cone", full);
    if (point) setNote(rot, full ? L("RotationNeedsCone") : null);
  };
  update();
  if (!point || !angleEl) return;
  const watch = root._pnRotWatch = new AbortController();
  const on = ev => { if (ev.target?.name === "config.angle") update(); };
  root.addEventListener("input", on, { signal: watch.signal });
  root.addEventListener("change", on, { signal: watch.signal });
}

// Hides the core rows this light type ignores and shows them again for the rest.
export function markIgnored(root, doc, sheetType) {
  const want = ignoredRows(root, sheetType);
  showRowsNoLongerIgnored(root, want);
  for (const [g, note] of want) {
    // minimalTargetSheet hides a target's rows.
    if (sheetType === "target") kit.dim(g, "ignored", true); else g.classList.add("pn-hidden-row");
    g.dataset.pnIgnored = "1";
    setNote(g, note);
  }
  markEmptiedFieldsets(root, sheetType);
  root._pnRotWatch?.abort();
  const rot = rowOf(root, "rotation");
  if (!rot || want.has(rot)) return;
  // A directional light's Rotation is its direction: the tooltip says so.
  setNote(rot, sheetType === "directional" ? L("RotationIsDirection") : null);
  followEmissionAngle(root, rot, sheetType);
}

// Soft shadows apply only to lights that walls block and, among point lights, to full circles.
export function watchSoftRelevance(root, section, sheetType) {
  const note = section.querySelector(".pn-cone-note");
  const update = () => {
    const angle = root.querySelector('[name="config.angle"]');
    const walls = root.querySelector('[name="walls"]');
    const cone = sheetType === "point" && angle && angle.value !== "" && Number(angle.value) < 360;
    const off = walls && walls.type === "checkbox" && !walls.checked;
    const na = !!(cone || off);
    kit.dim(section, "light", na);
    if (note) note.hidden = !na;
  };
  root._pnSoftWatch?.abort();
  const watch = root._pnSoftWatch = new AbortController();
  const onChange = ev => { if (["config.angle", "walls"].includes(ev.target?.name)) update(); };
  root.addEventListener("change", onChange, { signal: watch.signal });
  root.addEventListener("input", onChange, { signal: watch.signal });
  update();
}

// Fields a spotlight target keeps in its sheet.
const TARGET_FIELDS = new Set(["name", "x", "y", "elevation", "levels"]);

// A target shows only its name, position, elevation and levels; the other rows, fieldsets and tabs hide.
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

function showOnlyBasicTab(app, content) {
  const basicLink = content.querySelector('nav [data-tab="basic"]');
  const basic = content.querySelector('.tab[data-tab="basic"]');
  if (basic && !basic.classList.contains("active")) app.changeTab("basic", basicLink?.dataset.group ?? basic.dataset.group ?? "sheet");
  for (const nav of content.querySelectorAll("nav.tabs, nav.sheet-tabs, nav[data-group]")) nav.classList.add("pn-target-hide");
  for (const tab of content.querySelectorAll(".tab[data-tab]")) if (tab.dataset.tab !== "basic") tab.classList.add("pn-target-hide");
}

// A title that shows the light's name stays; otherwise core's "Ambient Light" in it becomes the type.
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

// The row has no name: it writes core's Luminosity field, and the form saves that field alone.
export function addBrightnessRow(host) {
  // step="any": a value off the step (0.33 from core's slider) stops the browser saving the whole form.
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

// The tint and its Dim light box go under Brightness. A rebuilt Soft Shadows section brings fresh fields, which replace
// the ones moved before.
export function placeTintRow(host, soft) {
  const appearance = appearanceFieldset(host);
  if (!appearance) return;
  const after = appearance.querySelector(".pn-brightness") ?? appearance.querySelector('[name="config.alpha"]')?.closest(".form-group");
  const tint = moveShadowRow(appearance, soft, { key: "tint", text: "Tint", from: "pn-tint-row", to: "pn-tint-moved" }, after);
  moveShadowRow(appearance, soft, { key: "tintDim", text: "TintDim", from: "pn-tint-dim-row", to: "pn-tint-dim-moved" }, tint);
}

function moveShadowRow(appearance, soft, { key, text, from, to }, after) {
  const field = soft?.querySelector(`[name="${flagField(FLAGS.shadows, key)}"]`);
  let row = appearance.querySelector(`.${to}`);
  if (!field) {
    if (!soft) row?.remove();
    return soft ? row : null;
  }
  row ??= newMovedRow(text, to);
  row.querySelector(".form-fields").replaceChildren(field);
  soft.querySelector(`.${from}`)?.remove();
  if (!after) { if (row.parentElement !== appearance) appearance.append(row); }
  else if (after.nextElementSibling !== row) after.after(row);
  return row;
}

function newMovedRow(key, cls) {
  const text = k => game.i18n.localize(`PENUMBRA.SoftShadows.Sheet.${k}`);
  const row = document.createElement("div");
  row.className = `form-group ${cls}`;
  row.innerHTML = `<label>${text(key)}</label><div class="form-fields"></div><p class="hint">${text(`${key}Hint`)}</p>`;
  return row;
}

// Core's reset works through core's preview, which the live sheet replaces, so the button does nothing.
export function removeAdvancedReset(content) {
  const adv = content.querySelector('.tab[data-tab="advanced"]');
  if (!adv) return;
  for (const b of adv.querySelectorAll("button")) {
    if (b.type === "submit") continue;
    if (/reset/i.test(b.dataset.action ?? "") || /reset/i.test(b.textContent ?? "")) b.remove();
  }
}

// Core re-renders its Name row: the row without pn-name-row is the newest.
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

// A target has no Light type section: its Name row goes first.
function nameRowFirst(host) {
  const row = host.querySelector('[name="name"]')?.closest(".form-group");
  if (row && host.firstElementChild !== row) host.prepend(row);
}

// The fieldset holding core's light appearance (colour, intensity), or null.
function appearanceFieldset(host) {
  const color = host.querySelector('[name="config.color"]');
  const fs = color?.closest("fieldset");
  if (fs && host.contains(fs) && !fs.classList.contains("pn-section")) return fs;
  return [...host.querySelectorAll("fieldset > legend")].find(l => /appearance/i.test(titleOf(l)))?.parentElement ?? null;
}

// Rows move here; when core renders its Advanced part again, the fresh rows replace them.
export function moveGrading(app, content, basic) {
  const adv = content.querySelector('.tab[data-tab="advanced"]');
  if (!adv || !basic) return null;
  // A re-render of the Basic part alone drops the fieldset, so the app holds it too.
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

// Core's fresh rows replace the moved ones; its own fieldsets flatten into the one section.
function adoptRows(fs, fresh) {
  for (const el of [...fs.children]) if (el.tagName !== "LEGEND" && !el.classList.contains("pn-grading-note")) el.remove();
  for (const el of fresh) {
    if (el.tagName !== "FIELDSET") { fs.append(el); continue; }
    fs.append(...[...el.children].filter(c => c.tagName !== "LEGEND"));
    el.remove();
  }
}

function hideAdvancedTab(app, content, adv) {
  const group = adv.dataset.group ?? "sheet";
  for (const nav of content.querySelectorAll('[data-tab="advanced"]')) if (!nav.classList.contains("tab")) nav.classList.add("pn-hidden-tab");
  adv.classList.add("pn-hidden-tab");
  if (adv.classList.contains("active")) app.changeTab("basic", group);
}

// The nav entry copies Light Animation's, so core's tabs switch to it.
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

// Above the tab bar, so it shows on every tab; without tabs, first in the form after a header.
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

// Light Grading follows Light Appearance, then each of `own` in turn.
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
  // The Macro row comes last, just above other modules' sections.
  const tail = [withClass("pn-soft-shadows"), withClass("pn-bounce"), goboTabbed ? null : goboSection, withClass("pn-macro-section")].filter(Boolean);
  const own = sections.filter(s => s !== type && !tail.includes(s) && !(goboTabbed && s === goboSection));
  placeTypeFirst(sheet, type);
  placeAfterAppearance(host, footer, grading, own);
  placeLast(host, footer, tail);
}
