import { MODULE_ID } from "../../core/ids.js";
import { FLAGS } from "../../core/flag-schema.js";
import { FALLOFF, normalizeVolume } from "../../core/volume-geometry.js";
import { clearFlag, flagField, flagPrefix, writeFlag } from "../../host/flags.js";
import { kindInForce, lightKind } from "../../host/lights.js";
import { OWN_ONLY, defaultLook, hasLook, lookOnly, previewLook, rawVolume, sceneLookOf, scheduleSync, sheetOpened, storedVolume, usesDefaults, volumeOf } from "../../volumes.js";
import { kit } from "../panel.js";

const L = key => game.i18n.localize(`PENUMBRA.Volumes.${key}`);
const field = key => flagField(FLAGS.volumes, key);
const TAB_ID = "volumes";

const { row, slider } = kit.form;
const colorField = (name, value) => kit.form.color(name, value, L("TintNone"));

/** One particle kind's rows. */
function elementRows(key, v, kind) {
  const e = v[key];
  const f = k => field(`${key}.${k}`);
  const r = k => row(L(`Rows.${key}.${k}`), L(`RowHints.${key}.${k}`), slider(f(k), e[k], ...(SLIDERS[`${key}.${k}`] ?? SLIDERS[k])));
  const tint = row(L(`Rows.${key}.tint`), L("TintHint"), colorField(f("tint"), e.tint));
  const fan = key === "rays" ? row(L("Rows.rays.fan"), kind === "directional" ? L("FanHint") : L("FanOnlyDirectional"),
    slider(field("fan"), v.fan, 0, 30, 0.5), kind === "directional" ? "" : "pv-na") : "";
  return `<div class="pv-group pv-body" data-element="${key}">${r("brightness")}${tint}${r("density")}${r("scale")}${r("drift")}${fan}</div>`;
}

/** Slider ranges [min, max, step] per element setting. */
const SLIDERS = { brightness: [0, 5, 0.05], density: [0, 3, 0.05], scale: [0.1, 8, 0.05], drift: [0, 10, 0.05], "mist.scale": [0.02, 8, 0.01] };

/** The tab's content. */
function buildTab(doc, group) {
  const v = volumeOf(doc);
  const kind = kindInForce(doc);
  const units = canvas.scene?.grid?.units || "";
  const section = document.createElement("section");
  section.className = "tab pv-tab";
  section.dataset.group = group;
  section.dataset.tab = TAB_ID;
  section.dataset.pvFor = doc.id ?? "";
  section.dataset.pvKind = kind;
  const falloffs = Object.keys(FALLOFF).map(k => `<option value="${k}" ${k === v.falloff ? "selected" : ""}>${L(`FalloffModes.${k}`)}</option>`).join("");
  const directional = kind === "directional";
  const na = directional ? "pv-na" : "";
  const falloffHint = directional ? L("FalloffDirectional") : L("FalloffHint");
  const defaults = usesDefaults(rawVolume(doc));
  section.classList.toggle("pv-defaults", defaults);
  section.innerHTML = `
    <div class="pv-group">
      ${row(L("Enabled"), L("EnabledHint"), `<input type="checkbox" name="${field("enabled")}" ${v.enabled ? "checked" : ""}>`)}
      ${row(L("UseDefaults"), L("UseDefaultsHint"), `<input type="checkbox" name="${field("useDefaults")}" ${defaults ? "checked" : ""}>`)}
      <div class="pv-actions">
        <button type="button" class="pv-save-world" data-tooltip="${L("SaveWorldHint")}"><i class="fa-solid fa-globe"></i>${L("SaveWorld")}</button>
        <button type="button" class="pv-save-scene" data-tooltip="${L("SaveSceneHint")}"><i class="fa-solid fa-map"></i>${L("SaveScene")}</button>
      </div>
    </div>
    <div class="pv-group pv-body">
      ${row(L("Brightness"), L("BrightnessHint"), slider(field("brightness"), v.brightness, 0, 5, 0.05))}
      ${row(L("Falloff"), falloffHint, `<select name="${field("falloff")}">${falloffs}</select>`, na)}
      ${row(L("Distance"), directional ? L("FalloffDirectional") : L("DistanceHint"),
        `<input type="number" name="${field("distance")}" value="${v.distance ?? ""}" min="0" step="any" placeholder="${L("Auto")}"><span class="units">${units}</span>`, na)}
      ${row(L("SourceBlur"), directional ? L("NoSource") : L("SourceBlurHint"), slider(field("sourceBlur"), v.sourceBlur, 0, 10, 0.05), na)}
      ${row(L("SourceGlow"), directional ? L("NoSource") : L("SourceGlowHint"), slider(field("sourceGlow"), v.sourceGlow, 0, 5, 0.05), na)}
    </div>
    ${elementRows("rays", v, kind)}
    ${elementRows("motes", v, kind)}
    ${elementRows("mist", v, kind)}`;
  return section;
}

/**
 * A field's current value, as shown (not only once committed): core's
 * <range-picker> may update its own value only when the slider is released,
 * so its inner slider is read while it moves; <color-picker> likewise.
 */
function liveValue(el) {
  if (!el) return undefined;
  const tag = el.tagName?.toLowerCase();
  if (tag === "range-picker") return el.querySelector('input[type="range"]')?.value ?? el.value;
  if (tag === "color-picker") {
    const text = el.querySelector('input[type="text"]');
    return text ? text.value : el.value;
  }
  if (el.type === "checkbox") return el.checked;
  return el.value;
}

/** Read the tab's fields into a nested object (what a save would write; disabled fields aren't saved). */
function readTab(section, { all = false } = {}) {
  const out = {};
  for (const input of section.querySelectorAll("[name]")) {
    const name = input.getAttribute("name");
    if (!name?.startsWith(flagPrefix(FLAGS.volumes))) continue;
    if (input.disabled && !all) continue;
    const path = name.slice(flagPrefix(FLAGS.volumes).length).split(".");
    const raw = liveValue(input);
    let value;
    if (input.type === "checkbox") value = !!raw;
    else if (input.tagName === "SELECT" || name.endsWith(".tint")) value = raw ? String(raw) : null;
    else if (input.type === "number") value = raw === "" ? null : Number(raw);
    else value = Number(raw);
    let o = out;
    for (const k of path.slice(0, -1)) o = (o[k] ??= {});
    o[path.at(-1)] = value;
  }
  return out;
}

/** The open sheet's unsaved colour and intensity (core fields), for drawing before Update. */
function readCore(root) {
  const out = {};
  const color = root.querySelector('[name="config.color"]');
  if (color) out.color = liveValue(color) ?? "";
  const alpha = root.querySelector('[name="config.alpha"]');
  if (alpha) out.alpha = Number(liveValue(alpha));
  return out;
}

/** Show a look in the tab's fields (Use defaults ticked / unticked). */
function fillTab(section, v) {
  for (const input of section.querySelectorAll("[name]")) {
    const name = input.getAttribute("name");
    if (!name?.startsWith(flagPrefix(FLAGS.volumes))) continue;
    const path = name.slice(flagPrefix(FLAGS.volumes).length).split(".");
    if (OWN_ONLY.has(path[0])) continue;
    let value = v;
    for (const k of path) value = value?.[k];
    const text = value === null || value === undefined ? "" : String(value);
    kit.form.show(section, input, text);
  }
}

/** Use defaults: the look's fields show the defaults and can't be edited (nor are they saved). */
function lockLook(section, locked) {
  section.classList.toggle("pv-defaults", locked);
  for (const b of section.querySelectorAll(".pv-body")) {
    for (const el of b.querySelectorAll("[name], input, select")) el.disabled = locked;
  }
}

/** Save the tab's look as the world's / this scene's default (GM). */
async function saveDefault(section, doc, where) {
  const look = lookOnly(readTab(section, { all: true }));
  try {
    if (where === "world") await game.settings.set(MODULE_ID, "volumes.look", look);
    else {
      const scene = doc?.parent ?? canvas?.scene;
      if (!scene) return;
      await clearFlag(scene, FLAGS.volumesLook);
      await writeFlag(scene, FLAGS.volumesLook, look);
    }
    ui.notifications?.info(L(where === "world" ? "SavedWorld" : "SavedScene"));
  } catch (err) {
    console.error(`${MODULE_ID} | volumes | couldn't save the default look`, err);
    ui.notifications?.error(L("SaveFailed"));
  }
  scheduleSync();
}

/**
 * The Volumetrics part of a scene's config sheet: whether this scene has its
 * own default look (saved from a light's tab) and a button to drop it (back to
 * the world's). The button acts at once; nothing here is a form field.
 */
export function buildSceneSection(scene, ui) {
  const box = document.createElement("div");
  box.className = "pn-grid pn-scene-volumes";
  const paint = () => {
    const own = hasLook(sceneLookOf(scene));
    box.innerHTML = ui.row(L("SceneLook"), L("SceneLookHint"),
      `<div class="pn-field"><span class="pn-scene-state">${L(own ? "SceneLookOwn" : "SceneLookWorld")}</span>
       ${own ? ui.button("pn-scene-clear", "fa-solid fa-eraser", L("SceneLookClear"), L("SceneLookClearHint")) : ""}</div>`);
    box.querySelector(".pn-scene-clear")?.addEventListener("click", async () => {
      try { await clearFlag(scene, FLAGS.volumesLook); } catch (err) { console.error(`${MODULE_ID} | volumes | couldn't clear the scene's look`, err); }
      paint();
    });
  };
  paint();
  return box;
}

/** Live: every edit in the tab is drawn at once (this client). */
function wireTab(section, doc) {
  const useDefaults = section.querySelector(`[name="${field("useDefaults")}"]`);
  if (useDefaults) {
    lockLook(section, useDefaults.checked);
    useDefaults.addEventListener("change", () => {
      if (useDefaults.checked) {
        section._pvOwn = readTab(section, { all: true });
        fillTab(section, normalizeVolume({ ...defaultLook(doc?.parent ?? canvas?.scene), enabled: true }));
      } else {
        const stored = storedVolume(doc);
        const own = section._pvOwn ?? (hasLook(stored) ? normalizeVolume(stored, true) : null);
        if (own) fillTab(section, own);   // else: start from the defaults shown
      }
      lockLook(section, useDefaults.checked);
    }, true);   // before sync (below) reads the tab
  }
  section.querySelector(".pv-save-world")?.addEventListener("click", () => saveDefault(section, doc, "world"));
  section.querySelector(".pv-save-scene")?.addEventListener("click", () => saveDefault(section, doc, "scene"));
  kit.form.wire(section);
  const sync = () => {
    kit.form.readouts(section);
    const live = readTab(section);
    for (const b of section.querySelectorAll(".pv-body")) b.classList.toggle("pv-off", !live.enabled);
    previewLook(doc.id, live);   // also read every frame (volumes.js pollSheets); this just saves a frame
  };
  section.addEventListener("input", sync);
  section.addEventListener("change", sync);
  for (const b of section.querySelectorAll(".pv-body")) b.classList.toggle("pv-off", !volumeOf(doc).enabled);
}

/** The nav entry, cloned from Light Animation's so it looks and behaves like core's. */
function buildNav(model, group) {
  const a = model.cloneNode(false);
  a.classList.remove("active");
  a.dataset.tab = TAB_ID;
  a.dataset.group = group;
  if (a.hasAttribute("aria-selected")) a.setAttribute("aria-selected", "false");
  a.innerHTML = `<i class="fa-solid fa-smog" inert></i> <span>${L("Tab")}</span>`;
  a.removeAttribute("data-tooltip");
  if (!a.dataset.action && a.tagName !== "A") a.dataset.action = "tab";
  return a;
}

/**
 * A Volumetrics tab next to Light Animation (core's tab system: the nav entry
 * and the section carry data-group / data-tab, so core's changeTab switches
 * to and from it). Its fields are in the form, so Update saves them (and
 * light-config.js saves them live). The section isn't one of the sheet's
 * parts, so partial re-renders keep it; the nav entry is re-added when the
 * nav is re-rendered. GMs only (it writes the light's flags).
 */
function onRenderLightConfig(app, html) {
  const doc = app.document ?? app.object;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!doc || !root) return;
  const kind = lightKind(doc);
  if (kind === "target" || !game.user?.isGM) {
    root.querySelectorAll(".pv-tab, [data-tab='volumes']").forEach(el => el.remove());
    return;
  }
  const animSection = root.querySelector(`.tab[data-tab="animation"]`);
  const group = animSection?.dataset.group ?? "sheet";
  const animNav = [...root.querySelectorAll(`[data-tab="animation"]`)].find(el => el !== animSection && !el.classList.contains("tab"));

  let section = root.querySelector(".pv-tab");
  // A different light, or one that changed kind (rows differ per kind): rebuild.
  if (section && (section.dataset.pvFor !== (doc.id ?? "") || section.dataset.pvKind !== kind)) { section.remove(); section = null; }
  if (!section) {
    section = buildTab(doc, group);
    wireTab(section, doc);
    if (animSection && animNav) animSection.after(section);
    else {
      // No tabs found: as a section at the end of the form.
      section.classList.remove("tab");
      const form = root.querySelector("form") ?? root;
      const footer = form.querySelector(".form-footer, footer");
      if (footer) footer.before(section); else form.appendChild(section);
    }
  }
  if (doc.id) sheetOpened(doc.id, { open: () => section.isConnected, look: () => readTab(section), core: () => (root.isConnected ? readCore(root) : null) });
  if (animNav && !root.querySelector(`.pv-nav[data-tab="${TAB_ID}"]`)) {
    const nav = buildNav(animNav, group);
    nav.classList.add("pv-nav");
    animNav.after(nav);
  }
  const active = app.tabGroups?.[group] === TAB_ID;
  root.querySelector(`.pv-nav`)?.classList.toggle("active", active);
  if (animNav) section.classList.toggle("active", active);
}

/** Each Ambient Light sheet gains the Volumetrics tab as it renders. */
export function installVolumesTab() {
  Hooks.on("renderAmbientLightConfig", onRenderLightConfig);
}

/** For tests. */
export const _test = { readTab, fillTab };
