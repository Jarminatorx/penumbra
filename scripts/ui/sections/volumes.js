import { FLAGS } from "../../core/flag-schema.js";
import { FALLOFF, normalizeVolume } from "../../core/volume-geometry.js";
import { clearFlag, flagField, flagPrefix, writeFlag } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import { OWN_ONLY, defaultLook, hasLook, lookOnly, saveWorldLook, sceneLookOf, storedVolume, usesDefaults, volumeOf } from "../../effects/volumes/config.js";
import { sheetOpened } from "../../effects/volumes/sheets.js";
import { scheduleSync } from "../../effects/volumes/sync.js";
import { kit } from "../panel.js";
import { animationTab, ensureTab } from "../light-sheet/tab-nav.js";
import { reportError } from "../../core/report.js";

const L = key => game.i18n.localize(`PENUMBRA.Volumes.${key}`);
const field = key => flagField(FLAGS.volumes, key);
const TAB_ID = "volumes";

const { ui: rows } = kit;

function elementRows(key, v, lightType) {
  const e = v[key], path = k => `${key}.${k}`;
  const r = k => rows.row(L(`Rows.${path(k)}`), L(`RowHints.${path(k)}`), slider(path(k), e[k], LIMITS[key][k], STEPS[path(k)]));
  const tint = rows.row(L(`Rows.${key}.tint`), L("TintHint"), rows.colour(field(path("tint")), e.tint, { placeholder: L("TintNone") }));
  const directional = lightType === "directional";
  const fan = key === "rays" ? rows.row(L("Rows.rays.fan"), L(directional ? "FanHint" : "FanOnlyDirectional"), slider("fan", v.fan, LIMITS.fan, 0.5), { cls: directional ? "" : "pv-ignored" }) : "";
  return lookGroup(r("brightness") + tint + r("density") + r("scale") + r("drift") + fan, key);
}

const lookGroup = (html, element = "") => `<div class="pn-grid pv-group pv-body"${element ? ` data-element="${element}"` : ""}>${html}</div>`;
const slider = (path, value, [min, max], step = 0.05) =>
  rows.range(field(path), value, { min, max, step, placeholder: path.split(".").reduce((o, k) => o?.[k], FLAGS.volumes.defaults) });

const LIMITS = FLAGS.volumes.limits;
const STEPS = { "mist.scale": 0.01 };

function buildTab(doc, group) {
  const v = volumeOf(doc);
  const lightType = typeInForce(doc);
  const units = canvas.scene?.grid?.units || "";
  const section = document.createElement("section");
  section.className = "tab pv-tab";
  section.dataset.group = group;
  section.dataset.tab = TAB_ID;
  section.dataset.pvFor = doc.id ?? "";
  section.dataset.pvLightType = lightType;
  const directional = lightType === "directional", cls = directional ? "pv-ignored" : "";
  const defaults = usesDefaults(storedVolume(doc));
  const hint = (own, none) => L(directional ? none : own);
  section.classList.toggle("pv-defaults", defaults);
  section.innerHTML = `<div class="pn-section pn-plain">
    <div class="pn-grid pv-group">
      ${rows.row(L("Enabled"), L("EnabledHint"), rows.checkbox(field("enabled"), v.enabled))}
      ${rows.row(L("UseDefaults"), L("UseDefaultsHint"), rows.checkbox(field("useDefaults"), defaults))}
    </div>
    ${rows.actions(rows.button(L("SaveWorld"), { icon: "fa-solid fa-globe", hint: L("SaveWorldHint"), cls: "pv-save-world" }),
      rows.button(L("SaveScene"), { icon: "fa-solid fa-map", hint: L("SaveSceneHint"), cls: "pv-save-scene" }))}
    ${lookGroup([
      rows.row(L("Brightness"), L("BrightnessHint"), slider("brightness", v.brightness, LIMITS.brightness)),
      rows.row(L("Falloff"), hint("FalloffHint", "FalloffDirectional"), rows.select(field("falloff"), v.falloff, Object.keys(FALLOFF).map(k => [k, L(`FalloffModes.${k}`)])), { cls }),
      rows.row(L("Distance"), hint("DistanceHint", "FalloffDirectional"), rows.number(field("distance"), v.distance, { min: 0, placeholder: L("Auto"), unit: units }), { cls }),
      rows.row(L("SourceBlur"), hint("SourceBlurHint", "NoSource"), slider("sourceBlur", v.sourceBlur, LIMITS.sourceBlur), { cls }),
      rows.row(L("SourceGlow"), hint("SourceGlowHint", "NoSource"), slider("sourceGlow", v.sourceGlow, LIMITS.sourceGlow), { cls })
    ].join(""))}
    ${elementRows("rays", v, lightType)}
    ${elementRows("motes", v, lightType)}
    ${elementRows("mist", v, lightType)}</div>`;
  return section;
}

// Core's <color-picker> updates its own value on release, so its text box is read while it changes.
function liveValue(el) {
  if (!el) return undefined;
  const tag = el.tagName?.toLowerCase();
  if (tag === "color-picker") {
    const text = el.querySelector('input[type="text"]');
    return text ? text.value : el.value;
  }
  if (el.type === "checkbox") return el.checked;
  return el.value;
}

// Disabled fields are skipped, as a save skips them.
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

function fillTab(section, v) {
  for (const input of section.querySelectorAll("[name]")) {
    const name = input.getAttribute("name");
    if (!name?.startsWith(flagPrefix(FLAGS.volumes))) continue;
    const path = name.slice(flagPrefix(FLAGS.volumes).length).split(".");
    if (OWN_ONLY.has(path[0])) continue;
    let value = v;
    for (const k of path) value = value?.[k];
    kit.showValue(input, value);
  }
}

// Use defaults: the look's fields show the defaults, locked and unsaved.
function lockLook(section, locked) {
  section.classList.toggle("pv-defaults", locked);
  for (const b of section.querySelectorAll(".pv-body")) {
    kit.dim(b, "defaults", locked);
    for (const el of b.querySelectorAll("[name], input, select")) el.disabled = locked;
  }
}

async function saveDefault(section, doc, where) {
  const look = lookOnly(readTab(section, { all: true }));
  try {
    if (where === "world") await saveWorldLook(look);
    else {
      const scene = doc?.parent ?? canvas?.scene;
      if (!scene) return;
      await clearFlag(scene, FLAGS.volumesLook);
      await writeFlag(scene, FLAGS.volumesLook, look);
    }
    ui.notifications?.info(L(where === "world" ? "SavedWorld" : "SavedScene"));
  } catch (err) {
    reportError(`volumes | couldn't save the default look`, err);
    ui.notifications?.error(L("SaveFailed"));
  }
  scheduleSync();
}

// Shows whether the scene has its own default look, with a button to drop it; the button acts at once.
export function buildSceneSection(scene) {
  const box = document.createElement("div");
  box.className = "pn-grid pn-scene-volumes";
  const paint = () => {
    const own = hasLook(sceneLookOf(scene));
    box.innerHTML = rows.row(L("SceneLook"), L("SceneLookHint"),
      `<div class="pn-field"><span class="pn-scene-state">${kit.escapeHtml(L(own ? "SceneLookOwn" : "SceneLookWorld"))}</span>
       ${own ? rows.button(L("SceneLookClear"), { icon: "fa-solid fa-eraser", hint: L("SceneLookClearHint"), cls: "pn-scene-clear" }) : ""}</div>`);
    box.querySelector(".pn-scene-clear")?.addEventListener("click", async () => {
      try { await clearFlag(scene, FLAGS.volumesLook); } catch (err) { reportError(`volumes | couldn't clear the scene's look`, err); }
      paint();
    });
  };
  paint();
  return box;
}

// A light with no look of its own starts from the defaults its tab shows, so they become its look.
function adoptShownLook(section, doc) {
  const look = lookOnly(readTab(section, { all: true }));
  const changes = Object.fromEntries(Object.entries(foundry.utils.flattenObject(look)).map(([key, value]) => [field(key), value]));
  doc.update(changes, { render: false, penumbraSheet: true }).catch(err => reportError(`volumes | couldn't give the light the look its tab shows`, err));
}

// The light sheet's live session (light-sheet/session.js) carries each edit to the light.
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
        if (own) fillTab(section, own);
        else adoptShownLook(section, doc);
      }
      lockLook(section, useDefaults.checked);
    }, true);   // before sync (below) reads the tab
  }
  section.querySelector(".pv-save-world")?.addEventListener("click", () => saveDefault(section, doc, "world"));
  section.querySelector(".pv-save-scene")?.addEventListener("click", () => saveDefault(section, doc, "scene"));
  for (const el of section.querySelectorAll(".pv-ignored")) kit.dim(el, "type", true);
  const sync = () => {
    const live = readTab(section);
    for (const b of section.querySelectorAll(".pv-body")) kit.dim(b, "enabled", !live.enabled);
  };
  section.addEventListener("input", sync);
  section.addEventListener("change", sync);
  for (const b of section.querySelectorAll(".pv-body")) kit.dim(b, "enabled", !volumeOf(doc).enabled);
}

// The section sits outside the sheet's parts, so partial re-renders keep it; ensureTab re-adds the nav entry.
function onRenderLightConfig(app, html) {
  const doc = app.document ?? app.object;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!doc || !root) return;
  const lightType = typeInForce(doc);
  if (lightType === "target" || !game.user?.isGM) {
    root.querySelectorAll(".pv-tab, [data-tab='volumes']").forEach(el => el.remove());
    return;
  }
  const anim = animationTab(root);
  const { section: animSection, nav: animNav, group } = anim;

  let section = root.querySelector(".pv-tab");
  // Rows differ per light type, so a changed type rebuilds the tab.
  if (section && (section.dataset.pvFor !== (doc.id ?? "") || section.dataset.pvLightType !== lightType)) { section.remove(); section = null; }
  if (!section) {
    section = buildTab(doc, group);
    rows.finish(app, section.firstElementChild);
    wireTab(section, doc);
    if (animSection && animNav) animSection.after(section);
    else {
      // A sheet without tabs takes the section at the end of its form.
      section.classList.remove("tab");
      const form = root.querySelector("form") ?? root;
      const footer = form.querySelector(".form-footer, footer");
      if (footer) footer.before(section); else form.appendChild(section);
    }
  }
  if (doc.id) sheetOpened(doc.id, () => section.isConnected);
  ensureTab(app, root, anim, { tab: TAB_ID, section, cls: "pv-nav", icon: "fa-solid fa-smog", label: L("Tab") });
}

export function installVolumesTab() {
  Hooks.on("renderAmbientLightConfig", onRenderLightConfig);
}

export const _test = { readTab, fillTab };
