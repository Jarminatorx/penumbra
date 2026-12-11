import fs from "node:fs";
// The compact Ambient Light panel (scripts/light-config.js) in headless
// Chromium, with the module's real CSS, against a v14-style AmbientLightConfig
// (ApplicationV2: the app element is the form; tab parts with data-group /
// data-tab; a nav of tab links; a footer part). Checks the layout, collapsing,
// re-renders, the Penumbra sections, spotlight conversion, the dimmed fields
// and the settings-window grouping. It can't prove v14's markup is exactly
// this; the code only relies on the generic parts (nav [data-tab] links,
// .tab[data-tab] parts, .form-group rows, field names).
// Run: node test/light-config.test.mjs [screenshot.png]
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const page_html = `<!doctype html><html><head>
<link rel="stylesheet" href="http://t/styles/penumbra.css">
<style>
  /* A little of core's look, so the screenshot reads like Foundry. */
  body { font: 13px sans-serif; background: #222; color: #ddd; margin: 0; padding: 12px; }
  .application { width: 520px; background: #2b2a33; border: 1px solid #555; display: flex; flex-direction: column; max-height: 1200px; }
  .window-header { padding: 4px 8px; background: #1b1a20; }
  .window-content { display: flex; flex-direction: column; gap: 1rem; padding: 1rem; }
  .tab[data-tab]:not(.active) { display: none; }
  .tab { display: flex; flex-direction: column; gap: 0.5rem; }
  nav.tabs { display: flex; gap: 1rem; border-bottom: 1px solid #555; }
  .form-group { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .form-group > label { flex: 0 0 11em; }
  .form-fields { display: flex; flex: 1; gap: 0.5rem; }
  p.hint { flex: 0 0 100%; font-size: 11px; opacity: 0.7; margin: 0; }
  fieldset { border: 1px solid #555; border-radius: 4px; display: flex; flex-direction: column; gap: 0.4rem; }
  input, select, button { background: #333; color: #ddd; border: 1px solid #666; }
</style></head><body>
<script>
const hooks = {};
window.Hooks = {
  on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f),
  callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a))
};
const settings = {};
window.game = {
  settings: {
    register: (m, k, o) => { settings[k] = o.default; },
    get: (m, k) => settings[k], set: (m, k, v) => { settings[k] = v; }
  },
  keybindings: { register() {} },
  i18n: { localize: k => (k === "DOCUMENT.AmbientLight" ? "Ambient Light" : k.split(".").pop()), format: (k, d) => k.split(".").pop() + " " + Object.values(d ?? {}).join(" ") },
  user: { isGM: true },
  modules: { get: () => ({}) }
};
window.ui = { notifications: { warn() {}, error() {}, info() {} } };
window.CONST = { KEYBINDING_PRECEDENCE: { PRIORITY: 0 } };
class PointLightSource { _createShapes() {} _configureShaders() { return {}; } _updateGeometry() {} _drawMesh() {} _updateCommonUniforms() {} initialize() {} destroy() {} }
class AmbientLight { initializeLightSource() {} _getLightSourceData() { return {}; } _isLightSourceDisabled() { return false; } }
let idn = 0;
let corePreviewCalls = 0;
class AmbientLightConfig {
  static DEFAULT_OPTIONS = { preview: true };
  constructor(document) { this.document = document; this._preview = null; }
  async _initializePreview() { corePreviewCalls++; this._preview = { copy: true }; }
  async _createPreview() { corePreviewCalls++; return { copy: true }; }
  _previewChanges() { corePreviewCalls++; }
  _resetPreview() { corePreviewCalls++; }
  _destroyPreview() { corePreviewCalls++; }
  // Like core's: reads the preview's parent (null preview = the 0.4.0 crash).
  async _prepareContext() { await this._initializePreview(); return { model: this._preview, scene: this._preview.parent }; }
}
window.__corePreview = () => corePreviewCalls;
window.foundry = {
  applications: { sheets: { AmbientLightConfig } },
  canvas: { sources: { PointLightSource }, placeables: { AmbientLight } },
  utils: { hasProperty: () => false, randomID: () => "rid" + (++idn) }
};
window.canvas = {
  ready: false, dimensions: { size: 100, distance: 5 }, level: null,
  perception: { update() {} }, scene: { grid: { units: "ft", distance: 5 } }
};
window.__ready = true;
</script></body></html>`;

/** A v14-style AmbientLightConfig element (the app element is the form). */
const SHEET = `
<header class="window-header"><h1 class="window-title">Ambient Light Configuration</h1></header>
<section class="window-content">
  <nav class="tabs sheet-tabs" data-group="sheet" data-application-part="tabs">
    <a data-action="tab" data-group="sheet" data-tab="basic" class="active"><i class="fa-solid fa-lightbulb"></i><span>Basic Configuration</span></a>
    <a data-action="tab" data-group="sheet" data-tab="animation"><i class="fa-solid fa-play"></i><span>Light Animation</span></a>
    <a data-action="tab" data-group="sheet" data-tab="advanced"><i class="fa-solid fa-cogs"></i><span>Advanced Options</span></a>
  </nav>
  <div class="tab active" data-group="sheet" data-tab="basic" data-application-part="basic">
    <div class="form-group"><label>X</label><div class="form-fields"><input type="number" name="x" value="1000"></div></div>
    <div class="form-group"><label>Y</label><div class="form-fields"><input type="number" name="y" value="1000"></div></div>
    <div class="form-group"><label>Elevation</label><div class="form-fields"><input type="number" name="elevation" value="10"></div></div>
    <div class="form-group"><label>Name</label><div class="form-fields"><input type="text" name="name" value=""></div></div>
    <div class="form-group"><label>Constrained By Walls</label><div class="form-fields"><input type="checkbox" name="walls" checked></div><p class="hint">Is this light blocked by walls?</p></div>
    <div class="form-group"><label>Dim Radius</label><div class="form-fields"><input type="number" name="config.dim" value="40"></div></div>
    <div class="form-group"><label>Bright Radius</label><div class="form-fields"><input type="number" name="config.bright" value="20"></div></div>
    <div class="form-group"><label>Emission Angle</label><div class="form-fields"><input type="number" name="config.angle" value="360"></div><p class="hint">The angle of emission.</p></div>
    <div class="form-group"><label>Rotation</label><div class="form-fields"><input type="number" name="rotation" value="0"></div></div>
    <fieldset><legend>Light Appearance</legend>
      <div class="form-group"><label>Light Color</label><div class="form-fields"><input type="color" name="config.color" value="#ffeecc"></div></div>
      <div class="form-group"><label>Color Intensity</label><div class="form-fields"><input type="number" name="config.alpha" value="0.5"></div></div>
    </fieldset>
    <div class="form-group"><label>Levels</label><div class="form-fields"><select name="levels" multiple><option value="lvA" selected>Ground</option><option value="lvB">Upper</option></select></div></div>
    <div class="form-group"><label>Negative</label><div class="form-fields"><input type="checkbox" name="config.negative"></div></div>
  </div>
  <div class="tab" data-group="sheet" data-tab="animation" data-application-part="animation">
    <fieldset><legend>Animation</legend>
      <div class="form-group"><label>Type</label><div class="form-fields"><select name="config.animation.type"><option value="">None</option></select></div></div>
      <div class="form-group"><label>Speed</label><div class="form-fields"><input type="range" name="config.animation.speed" value="5"></div></div>
    </fieldset>
  </div>
  <div class="tab" data-group="sheet" data-tab="advanced" data-application-part="advanced">
    <div class="form-group"><label>Attenuation</label><div class="form-fields"><input type="number" name="config.attenuation" value="0.5"></div><p class="hint">How quickly the light fades.</p></div>
    <div class="form-group"><label>Luminosity</label><div class="form-fields"><input type="number" name="config.luminosity" value="0.5"></div></div>
    <button type="button" data-action="resetDefaults"><i class="fa-solid fa-undo"></i> Reset Advanced Options</button>
  </div>
  <footer class="form-footer" data-application-part="footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Update Light Source</button></footer>
</section>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 1300 } });
const logs = [];
page.on("console", m => logs.push(m.text()));
page.on("pageerror", e => logs.push(`PAGEERROR ${e.message}`));
await page.route("http://t/**", route => {
  const url = new URL(route.request().url());
  if (url.pathname === "/") return route.fulfill({ body: page_html, contentType: "text/html" });
  const type = url.pathname.endsWith(".css") ? "text/css" : url.pathname.endsWith(".svg") ? "image/svg+xml" : "text/javascript";
  const file = path.join(root, url.pathname);
  if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
  return route.fulfill({ path: file, contentType: type });
});
await page.goto("http://t/");
await page.waitForFunction(() => window.__ready);

const result = await page.evaluate(async (SHEET) => {
  const soft = await import("http://t/scripts/soft-shadows.js");
  const spot = await import("http://t/scripts/spot.js");
  const dir = await import("http://t/scripts/directional.js");
  const lc = await import("http://t/scripts/light-config.js");
  const bnc = await import("http://t/scripts/bounce.js");
  for (const m of [lc, soft, spot, dir, bnc]) m.registerSettings();
  soft.init(); spot.init(); dir.init(); bnc.init(); lc.init();
  const out = {};
  {
    const ALC = foundry.applications.sheets.AmbientLightConfig;
    const doc = { id: "pv", parent: { id: "scene" } };
    const app = new ALC(doc);
    let ctx = null, error = null;
    try { ctx = await app._prepareContext({ isFirstRender: true }); } catch (e) { error = String(e); }
    const created = await app._createPreview();
    app._previewChanges({ x: 5 }); app._resetPreview(); app._destroyPreview();
    out.corePreview = { option: ALC.DEFAULT_OPTIONS.preview, error, model: ctx?.model === doc, scene: ctx?.scene?.id, created: created === doc, calls: window.__corePreview() };
  }
  const tick = () => new Promise(r => setTimeout(r, 0));

  // A light document, its scene, and a sheet app.
  const lights = new Map();
  const scene = {
    grid: { distance: 5, units: "ft" }, tokens: Object.assign([{ id: "tok1", name: "Hero" }], { get: id => (id === "tok1" ? { id, name: "Hero" } : undefined) }), lights: { get: id => lights.get(id), has: id => lights.has(id), some: f => [...lights.values()].some(f) },
    async createEmbeddedDocuments(type, docs) { return docs.map(d => { const doc = { ...d, id: d._id, parent: scene, flags: d.flags ?? {} }; lights.set(doc.id, doc); return doc; }); },
    async deleteEmbeddedDocuments(type, ids) { ids.forEach(id => lights.delete(id)); }
  };
  const mkDoc = (id, flags = {}) => {
    const doc = { id, uuid: "Scene.s.AmbientLight." + id, documentName: "AmbientLight", name: "", x: 1000, y: 1000, elevation: 10, rotation: 0, levels: ["lvA"], flags, parent: scene };
    doc.update = async (u, o) => { doc.lastOptions = o; for (const [p, v] of Object.entries(u)) { const ks = p.split("."); let o = doc; for (const k of ks.slice(0, -1)) o = (o[k] ??= {}); o[ks.at(-1)] = v; } };
    lights.set(id, doc);
    return doc;
  };
  const mkApp = (doc, x = 0) => {
    const el = document.createElement("form");
    el.className = "application sheet ambient-light-config standard-form";
    el.style.position = "absolute"; el.style.left = x + "px"; el.style.top = "0";
    el.innerHTML = SHEET;
    document.body.append(el);
    const app = { document: doc, element: el, window: { title: el.querySelector(".window-title") }, positions: 0, renders: 0, setPosition() { this.positions++; } };
    // The type buttons re-render the sheet after converting.
    app.render = () => { app.renders++; Hooks.callAll("renderAmbientLightConfig", app, app.element); };
    return app;
  };
  const render = async app => { Hooks.callAll("renderAmbientLightConfig", app, app.element); await tick(); };
  const shown = el => !!el && (el.checkVisibility ? el.checkVisibility() : getComputedStyle(el).display !== "none");
  const order = el => [...el.querySelector(".window-content").children]
    .filter(c => shown(c) || c.classList.contains("tab"))
    .map(c => c.classList.contains("pn-section") ? "S:" + c.dataset.pnKey
      : c.dataset.tab ? "T:" + c.dataset.tab : c.tagName.toLowerCase());
  // A tab click (core's tab switching, faked).
  const showTab = (el, t) => {
    for (const x of el.querySelectorAll("[data-tab]")) x.classList.toggle("active", x.dataset.tab === t);
    el.querySelector(`nav [data-tab="${t}"]`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
  };
  const frame = () => new Promise(r => requestAnimationFrame(() => r()));
  // What the Basic tab holds, in order: Penumbra sections, rows (by field), core fieldsets (by legend).
  const basicOrder = el => [...el.querySelector('.tab[data-tab="basic"]').children].filter(shown).map(c =>
    c.classList.contains("pn-section") ? "S:" + c.dataset.pnKey
      : c.matches("fieldset") ? "F:" + c.querySelector(":scope > legend")?.textContent.trim()
      : c.classList.contains("pn-follow-row") ? "G:pn:follow"
      : "G:" + c.querySelector("[name]")?.getAttribute("name"));

  /* 1. An ordinary light, compact layout. */
  localStorage.clear();
  const doc = mkDoc("L1");
  const app = mkApp(doc);
  await render(app);
  const el = app.element;
  out.compact = el.classList.contains("pn-compact");
  out.pinned = (el.closest(".application") ?? el).classList.contains("pn-pinned-footer");
  out.kitRevision = document.getElementById("kit-styles-pn")?.dataset.kitRevision ?? null;
  out.navShown = shown(el.querySelector("nav.tabs"));
  out.order = order(el);
  out.basicOrder = basicOrder(el);
  { const h = el.querySelector(".window-content > .pn-pin-top");
    const nl = h?.querySelector(".pn-name-row input"), ps = h?.querySelector(".pn-preset-row > select");
    out.head = { type: !!h?.querySelector(":scope > .pn-type"), nav: !!h?.querySelector(":scope > nav"), sticky: h ? getComputedStyle(h).position === "sticky" : false,
      nameLeft: !!nl && !!ps && Math.abs(nl.getBoundingClientRect().left - ps.getBoundingClientRect().left) < 3, gutter: getComputedStyle(el.querySelector(".window-content")).scrollbarGutter }; }
  {
    const fs = el.querySelector('.tab[data-tab="basic"] fieldset.pn-grading');
    out.grading = { inBasic: !!fs, note: fs?.querySelector(".pn-grading-note")?.textContent, attenuation: !!fs?.querySelector('[name="config.attenuation"]'),
      advTabHidden: getComputedStyle(el.querySelector('.tab[data-tab="advanced"]')).display === "none",
      advNavHidden: getComputedStyle(el.querySelector('nav [data-tab="advanced"]')).display === "none",
      goboTab: !!el.querySelector('.tab.pn-gobo-tab[data-tab="gobo"] fieldset.pn-gobo'), goboNav: !!el.querySelector('nav .pn-gobo-nav[data-tab="gobo"]'),
      // 0.50.25: Tile (off / repeat / mirror) and the Motion rows from kit fx.js; a point light's Tile reads Repeat; Drift follows Tile.
      goboFx: el.querySelector('.pn-gobo select[name="flags.penumbra.gobo.tile"]')?.value === "repeat" && !!el.querySelector('.pn-gobo .pn-gobo-motion .pn-fx-swirl [name="flags.penumbra.gobo.swirl"]')
        && !!el.querySelector('.pn-gobo .pn-gobo-motion .pn-fx-drift[data-pn-types="repeat,mirror"]'), };
  }
  { const t = el.querySelector(".pn-type"), n = t?.querySelector(":scope > .pn-name-row");
    out.nameNested = !!n && n.previousElementSibling?.classList.contains("pn-type-row") && n.nextElementSibling?.classList.contains("pn-preset-row") && el.querySelectorAll('[name="name"]').length === 1; }
  { const sl = el.querySelector('input[name="elevation"]')?.closest(".form-fields")?.querySelector(".pn-wslider"), box = el.querySelector('input[name="elevation"]');
    const at10 = sl ? Number(sl.value) : null;
    if (sl) { sl.value = "0.5"; sl.dispatchEvent(new Event("input", { bubbles: true })); }
    const mid = Number(box.value);
    if (sl) { box.value = "1000"; box.dispatchEvent(new Event("change", { bubbles: true })); }
    out.elevSlider = { present: !!sl, at10, mid, pinned: sl ? Number(sl.value) : null };
    box.value = "10"; box.dispatchEvent(new Event("change", { bubbles: true })); }
  out.typePlain = !el.querySelector(".pn-type legend") && !el.querySelector(".pn-type .pn-chev");
  out.tabsShown = ["basic", "animation", "advanced"].map(t => shown(el.querySelector(`.tab[data-tab="${t}"]`)));
  out.hint = { hidden: !shown(el.querySelector('[name="config.angle"]').closest(".form-group").querySelector("p.hint")),
    tooltip: el.querySelector('[name="config.angle"]').closest(".form-group").querySelector("label .pn-help")?.dataset.tooltip };
  out.softFields = [...el.querySelectorAll(".pn-soft-shadows [name]")].map(f => f.name);
  { const t = el.querySelector('[name="flags.penumbra.shadows.tint"]'), row = t?.closest(".form-group");
    out.tintPlace = { one: el.querySelectorAll('[name="flags.penumbra.shadows.tint"]').length, afterBrightness: !!row?.previousElementSibling?.classList.contains("pn-brightness"),
      inAppearance: !!row?.closest("fieldset")?.querySelector('[name="config.color"]') }; }
  out.kit = { styles: !!document.getElementById("kit-styles-pn"), grid: getComputedStyle(el.querySelector(".pn-section .pn-grid") ?? document.body).display,
    collapsedHidden: (() => { const fs = el.querySelector("fieldset.pn-section[data-pn-key]"); if (!fs) return null; fs.classList.add("pn-collapsed"); const r = [...fs.children].filter(c => c.tagName !== "LEGEND").every(c => getComputedStyle(c).display === "none"); fs.classList.remove("pn-collapsed"); return r; })() };
  out.tipsOnHelp = { labels: el.querySelectorAll(".pn-label[data-tooltip], .form-group > label[data-tooltip]").length, help: el.querySelectorAll(".pn-help[data-tooltip]").length };
  out.type = [...el.querySelectorAll(".pn-type .pn-seg button")].map(b => [b.dataset.pnKind, b.classList.contains("pn-active")]);
  {
    const shared = await import("http://t/scripts/shared.js");
    const seen = [];
    Hooks.on("penumbraVisualize", (id, on) => seen.push([id, on]));
    const vb = el.querySelector(".pn-type .pn-visualize");
    vb.click();
    const onNow = shared.visualized.has("L1") && vb.classList.contains("pn-active");
    vb.click();
    out.visualize = { button: !!vb, onNow, offAgain: !shared.visualized.has("L1") && !vb.classList.contains("pn-active"), hooks: JSON.stringify(seen) };
  }
  out.fieldsetCollapsible = !!el.querySelector('.tab[data-tab="animation"] fieldset > legend .pn-chev');
  out.refits = app.positions;

  // Another tab: Penumbra's sections (in Basic) hide with it, and the window refits.
  const before = app.positions;
  showTab(el, "animation");
  await frame();
  out.animationTab = { sections: [...el.querySelectorAll(".pn-section")].map(shown), animation: shown(el.querySelector('.tab[data-tab="animation"]')), refit: app.positions > before };
  showTab(el, "basic");

  // Collapse Soft Shadows by its legend; remembered per client.
  el.querySelector(".pn-soft-shadows > legend").click();
  out.softCollapsed = el.querySelector(".pn-soft-shadows").classList.contains("pn-collapsed");
  out.stored = JSON.parse(localStorage.getItem("penumbra.lightConfig.collapsed") ?? "{}");
  el.querySelector(".pn-soft-shadows > legend").click();

  // Foundry re-renders the Basic part: a new element replaces the old one.
  // Tagger-like: another module appends its fieldset on every render.
  const tagger = () => { const fs = document.createElement("fieldset"); fs.innerHTML = '<legend>Tagger</legend><div class="form-group"><label>Tags</label><input name="flags.tagger.tags"></div>'; el.querySelector('.tab[data-tab="basic"]').append(fs); };
  const fresh = document.createElement("div");
  fresh.innerHTML = SHEET;
  const newBasic = fresh.querySelector('.tab[data-tab="basic"]');
  const oldBasic = el.querySelector('.tab[data-tab="basic"]');
  newBasic.classList.add("active");
  oldBasic.replaceWith(newBasic);
  tagger();
  await render(app);
  tagger();
  await render(app);
  tagger();
  await render(app);
  out.afterRerender = {
    sections: el.querySelectorAll(".pn-section").length,
    basicOrder: basicOrder(el),
    taggers: [...el.querySelectorAll("fieldset > legend")].filter(l => l.textContent.trim() === "Tagger").length
  };

  // The form saves Penumbra's fields along with core's.
  const fd = new FormData(el);
  out.formData = { mode: fd.get("flags.penumbra.shadows.mode"), dim: fd.get("config.dim") };

  // Every field applies live: written as it changes, without re-rendering the sheet.
  {
    const xi = el.querySelector('[name="x"]');
    xi.value = "1234"; xi.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    const renders = app.renders;
    out.live = { x: doc.x, render: doc.lastOptions?.render, rerendered: app.renders !== renders };
    const size = el.querySelector('[name="flags.penumbra.shadows.bulb"]');
    size.value = "1.25"; size.dispatchEvent(new Event("change", { bubbles: true }));
    const dimEl = el.querySelector('[name="config.dim"]');
    dimEl.value = "45"; dimEl.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    out.live.dim = doc.config?.dim;
    out.live.size = doc.flags?.penumbra?.shadows?.bulb;
  }

  // A radius drag: the sheet's Dim follows the drag copy only, never flipping back to the original's (0.50.3).
  {
    const dimEl = el.querySelector('[name="config.dim"]'), brightEl = el.querySelector('[name="config.bright"]');
    const keep = [dimEl.value, brightEl?.value];
    const original = { document: doc, isPreview: false };
    const copy = { document: { id: doc.id, config: { ...doc.config, dim: 60, bright: doc.config?.bright ?? 0 } }, isPreview: true };
    const had = canvas.lighting;
    canvas.lighting = { ...(had ?? {}), preview: { children: [copy] } };
    const seen = [];
    for (let i = 0; i < 3; i++) { Hooks.callAll("refreshAmbientLight", copy); seen.push(dimEl.value); Hooks.callAll("refreshAmbientLight", original); seen.push(dimEl.value); }
    canvas.lighting = had;
    out.radiusDrag = seen;
    dimEl.value = keep[0]; if (brightEl) brightEl.value = keep[1];
  }

  // Preview off: the light goes back to how it was at opening; changed fields marked red. On: back again.
  {
    const box = el.querySelector('.pn-footer-switch[data-pn-switch="preview"] input');
    const footer = el.querySelector("footer");
    out.preview = { exists: !!box, checked: box?.checked, besideSubmit: box?.closest(".pn-footer-switch")?.nextElementSibling?.type === "submit" && footer.contains(box) };
    box.checked = false; box.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    out.preview.off = { x: doc.x, dim: doc.config?.dim ?? null, size: doc.flags?.penumbra?.shadows?.bulb ?? null,
      red: [...el.querySelectorAll("input.pn-changed, select.pn-changed")].map(i => i.name).sort() };
    // Editing while off: only marks it.
    const yi = el.querySelector('[name="y"]');
    yi.value = "1111"; yi.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    out.preview.editedOff = { y: doc.y, red: !!yi.classList.contains("pn-changed") };
    box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    out.preview.on = { x: doc.x, y: doc.y, dim: doc.config?.dim, red: el.querySelectorAll(".pn-changed").length };
    // Closing without saving: back to how it was at opening.
    lc._test.onSheetClose(app);
    await tick();
    out.preview.closed = { x: doc.x, y: doc.y, dim: doc.config?.dim ?? null, size: doc.flags?.penumbra?.shadows?.bulb ?? null };
    // Open again (a new session): a move made elsewhere isn't the sheet's to undo.
    await render(app);
    await doc.update({ x: 1500 });
    Hooks.callAll("updateAmbientLight", doc, { x: 1500 }, {}, "gm");
    el.querySelector('[name="x"]').value = "1500";
    lc._test.onSheetClose(app);
    await tick();
    out.preview.outsideKept = doc.x;
    doc.x = 1000;
    await render(app);
  }

  // Soft shadows don't apply to emission cones or lights walls don't block.
  const angle = el.querySelector('[name="config.angle"]');
  const rotRow = () => el.querySelector('[name="rotation"]')?.closest(".form-group");
  out.rotation = { exists: !!rotRow(), full: rotRow()?.classList.contains("pn-na") };
  angle.value = "90"; angle.dispatchEvent(new Event("change", { bubbles: true }));
  out.coneDims = el.querySelector(".pn-soft-shadows").classList.contains("pn-na-section") && shown(el.querySelector(".pn-cone-note"));
  out.rotation.cone = rotRow()?.classList.contains("pn-na");
  angle.value = "360"; angle.dispatchEvent(new Event("change", { bubbles: true }));
  out.rotation.back = rotRow()?.classList.contains("pn-na");
  const walls = el.querySelector('[name="walls"]');
  walls.checked = false; walls.dispatchEvent(new Event("change", { bubbles: true }));
  out.wallsOffDims = el.querySelector(".pn-soft-shadows").classList.contains("pn-na-section");
  walls.checked = true; walls.dispatchEvent(new Event("change", { bubbles: true }));
  out.backOn = !el.querySelector(".pn-soft-shadows").classList.contains("pn-na-section") && !shown(el.querySelector(".pn-cone-note"));

  /* 2. Light type: Spotlight. */
  const kinds = () => [...el.querySelectorAll(".pn-type button.pn-active")].map(b => b.dataset.pnKind).join();
  const clickType = async k => { el.querySelector(`.pn-type button[data-pn-kind="${k}"]`).click(); for (let i = 0; i < 4; i++) await tick(); };
  await clickType("spot");
  out.converted = { role: doc.flags.penumbra?.spot?.role, target: lights.get(doc.flags.penumbra?.spot?.targetId)?.flags?.penumbra?.spot?.role, elevation: doc.elevation, rerendered: app.renders > 0 };
  out.spotSheet = {
    active: kinds(),
    soft: !!el.querySelector(".pn-soft-shadows"),
    beam: [...el.querySelectorAll(".pn-spot [name]")].map(f => f.name),
    dimmed: [...el.querySelectorAll(".form-group.pn-hidden-row [name]")].map(f => f.name).sort(),
    note: el.querySelector('[name="config.dim"]').closest(".form-group").querySelector("label .pn-help")?.dataset.tooltip ?? "",
    title: el.querySelector(".window-title").textContent,
    button: el.querySelector('button[type="submit"]').textContent.trim(),
    order: basicOrder(el)
  };
  // Emission angle doesn't matter for a spotlight: Soft Shadows stays on at 90°.
  angle.value = "90"; angle.dispatchEvent(new Event("change", { bubbles: true }));
  out.spotSheet.coneIgnored = !el.querySelector(".pn-soft-shadows").classList.contains("pn-na-section");
  angle.value = "360"; angle.dispatchEvent(new Event("change", { bubbles: true }));
  // Slider readout follows the slider.
  // Slider and number box are linked: slide → box (and the box's live save); type → slider.
  const cone = el.querySelector('[name="flags.penumbra.spot.cone"]');
  const coneSlider = cone.closest(".pn-slide").querySelector(".pn-slider");
  coneSlider.value = "55"; coneSlider.dispatchEvent(new Event("input", { bubbles: true }));
  coneSlider.dispatchEvent(new Event("change", { bubbles: true }));
  await tick();
  out.readout = { box: cone.value, saved: doc.flags.penumbra.spot.cone };
  cone.value = "40"; cone.dispatchEvent(new Event("input", { bubbles: true }));
  out.readout.slider = coneSlider.value;
  cone.value = "55"; cone.dispatchEvent(new Event("input", { bubbles: true }));
  out.readout.unit = cone.closest(".pn-row").querySelector(".pn-unit")?.textContent.trim();
  out.readout.sliderNamed = coneSlider.hasAttribute("name");
  // Soft Shadows size: blank = default (placeholder), the slider showing the default.
  const sz = el.querySelector('.pn-soft-shadows [name="flags.penumbra.shadows.bulb"]');
  out.readout.softBlank = { box: sz.value, placeholder: sz.placeholder, slider: sz.closest(".pn-slide")?.querySelector(".pn-slider")?.value };
  // Brightness: a stand-in for core's Luminosity in Light Appearance, under Color Intensity; no name of its own.
  {
    const row = el.querySelector(".pn-brightness"), lum = el.querySelector('[name="config.luminosity"]');
    const slider = row?.querySelector('input[type="range"]');
    out.brightness = { found: !!row, afterAlpha: row?.previousElementSibling?.querySelector('[name="config.alpha"]') != null, named: !!row?.querySelector("[name]") };
    if (slider) { slider.value = "0.8"; slider.dispatchEvent(new Event("input", { bubbles: true })); await tick(); }
    out.brightness.real = lum?.value;
    if (lum) { lum.value = "0.3"; lum.dispatchEvent(new Event("change", { bubbles: true })); }
    out.brightness.follows = slider?.value;
    // Not below 0 (0 is off).
    out.brightness.min = slider?.min;
    const box = row?.querySelector('input[type="number"]');
    if (box) { box.value = "-0.5"; box.dispatchEvent(new Event("change", { bubbles: true })); await tick(); }
    out.brightness.clamped = lum?.value;
    // Core's Reset Advanced Options button is gone (it did nothing with the live sheet).
    out.brightness.resetGone = !el.querySelector('[data-action="resetDefaults"]');
    if (lum) { lum.value = "0.5"; lum.dispatchEvent(new Event("change", { bubbles: true })); }
  }
  // Dragging a slider: shown on this client only (local copy rebuilt, no save); released: one save, sent whatever the diff says.
  {
    const ups = [];
    const realUpdate = doc.update;
    doc.update = async (u, o) => { ups.push([u, o]); return realUpdate(u, o); };
    let rebuilt = 0;
    const realObject = doc.object;
    doc.object = { initializeLightSource: () => rebuilt++, renderFlags: { set() {} } };
    doc.updateSource = ch => { const walk = (t, o) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === "object" && !Array.isArray(v)) walk(t[k] ??= {}, v); else t[k] = v; } }; walk(doc, ch); };
    foundry.utils.expandObject = o => { const out = {}; for (const [k, v] of Object.entries(o)) { const ps = k.split("."); let t = out; ps.slice(0, -1).forEach(q => { t = t[q] ??= {}; }); t[ps.at(-1)] = v; } return out; };
    const box = el.querySelector('[name="flags.penumbra.spot.dropoff"]');
    box.value = "3"; box.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));
    out.drag = { savedWhileDragging: ups.length, local: doc.flags.penumbra.spot.dropoff, rebuilt };
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    out.drag.savedOnRelease = ups.length;
    out.drag.diff = ups[0]?.[1]?.diff;
    out.drag.value = ups[0]?.[0]?.["flags.penumbra.spot.dropoff"];
    doc.update = realUpdate; doc.object = realObject; delete doc.updateSource; delete foundry.utils.expandObject;
  }
  const fd2 = new FormData(el);
  out.spotForm = { role: fd2.get("flags.penumbra.spot.role"), targetId: fd2.get("flags.penumbra.spot.targetId") === doc.flags.penumbra.spot.targetId, cone: fd2.get("flags.penumbra.spot.cone") };

  /* 3. Spotlight → Directional: the target goes, the directional section comes. */
  const targetId = doc.flags.penumbra.spot.targetId;
  await clickType("directional");
  out.dirSheet = {
    spotFlags: doc.flags.penumbra.spot, targetDeleted: !lights.has(targetId), dirFlags: doc.flags.penumbra.directional,
    active: kinds(), order: basicOrder(el),
    fields: [...el.querySelectorAll(".pn-directional [name]")].map(f => f.name),
    softSizeUnit: el.querySelector('.pn-soft-shadows [name="flags.penumbra.shadows.size"]')?.closest(".pn-row")?.querySelector(".pn-unit")?.textContent.trim(),
    softSizeLabel: el.querySelector('.pn-soft-shadows [name="flags.penumbra.shadows.size"]')?.closest(".pn-row")?.querySelector(".pn-label")?.textContent.trim(),
    dimmed: [...el.querySelectorAll(".form-group.pn-hidden-row [name]")].map(f => f.name).sort(),
    rotationNote: el.querySelector('[name="rotation"]').closest(".form-group").querySelector("label .pn-help")?.dataset.tooltip ?? "",
    title: el.querySelector(".window-title").textContent
  };
  // No All levels box of its own (core's Levels row does it); every number box has a unit column.
  out.dirSheet.allLevels = !!el.querySelector(".pn-all-levels");
  const bMode = el.querySelector('[name="flags.penumbra.bounce.mode"]');
  const lookRows = () => [...el.querySelectorAll(".pn-bounce .pn-bounce-look")];
  const toeBox = el.querySelector('.pn-bounce [name="flags.penumbra.bounce.toe"]');
  out.dirSheet.bounce = {
    mode: bMode?.value, modeLabel: bMode?.selectedOptions?.[0]?.textContent,
    noCustomize: !el.querySelector('.pn-bounce input[type="checkbox"][name="flags.penumbra.bounce.override"]'),
    fields: [...el.querySelectorAll(".pn-bounce [name]")].map(f => f.name),
    lookOpen: lookRows().every(r => !r.hidden && !r.classList.contains("pn-na") && [...r.querySelectorAll("input")].every(i => !i.disabled)),
    toeBlank: toeBox?.value === "" && toeBox?.placeholder !== ""
  };
  bMode.value = "off"; bMode.dispatchEvent(new Event("change", { bubbles: true }));
  await tick();
  out.dirSheet.bounce.savedMode = doc.flags.penumbra?.bounce?.mode;
  out.dirSheet.bounce.offDims = lookRows().every(r => r.classList.contains("pn-na"));
  out.dirSheet.unitCols = [...el.querySelectorAll(".pn-directional .pn-slide, .pn-directional .pn-field")].every(f => f.lastElementChild?.classList.contains("pn-unit"));
  // Orbit rows dim by mode.
  const orbitSel = el.querySelector('[name="flags.penumbra.directional.orbit"]');
  orbitSel.value = "realtime"; orbitSel.dispatchEvent(new Event("change", { bubbles: true }));
  out.dirSheet.orbitRows = [...el.querySelectorAll(".pn-directional .pn-orbit-realtime, .pn-directional .pn-orbit-worldtime")].map(r => r.classList.contains("pn-na"));

  /* 4. Directional → Point: everything back to core. */
  await clickType("point");
  out.unconverted = { flags: doc.flags.penumbra.directional, active: kinds(), sections: [...el.querySelectorAll(".pn-section")].map(f => f.dataset.pnKey),
    // A point light's Rotation is greyed while its emission angle is a full circle (0.39): only that one.
    dimmed: [...el.querySelectorAll(".form-group.pn-na [name]")].map(f => f.name).join(),
    rotationNote: el.querySelector('[name="rotation"]').closest(".form-group").querySelector("label .pn-help")?.dataset.tooltip ?? "",
    title: el.querySelector(".window-title").textContent, button: el.querySelector('button[type="submit"]').textContent.trim() };

  /* 5. A spotlight target: a note, its light fields dimmed. */
  const tdoc = mkDoc("T1", { penumbra: { spot: { role: "target" } } });
  const tapp = mkApp(tdoc, 560);
  await render(tapp);
  const te = tapp.element;
  out.target = {
    sections: [...te.querySelectorAll(".pn-section")].map(x => x.dataset.pnKey),
    followOptions: [...te.querySelectorAll(".pn-follow-row select option")].map(o => o.value),
    followShown: shown(te.querySelector(".pn-follow-row")),
    // A field counts as shown when its row is (kit 1.4: a weighted field's own input is hidden behind the kit's box).
    shownFields: [...te.querySelectorAll("[name]")].filter(f => { const row = f.closest(".form-group") ?? f; return shown(row) && shown(f.closest(".tab") ?? row) && shown(f.closest("fieldset") ?? row); }).map(f => f.name),
    nav: shown(te.querySelector("nav.tabs")), otherTabs: ["animation", "advanced"].map(t => shown(te.querySelector(`.tab[data-tab="${t}"]`))),
    title: te.querySelector(".window-title").textContent
  };
  // It stops being a target: everything comes back.
  tdoc.flags = {};
  await render(tapp);
  tdoc.name = "TargetName (7)";
  te.querySelector(".window-title").textContent = "Ambient Light: TargetName (7)";
  delete te.querySelector(".window-title").dataset.pnCore;
  tdoc.flags = { penumbra: { spot: { role: "target" } } };
  await render(tapp);
  out.target.titleWithName = te.querySelector(".window-title").textContent;
  tdoc.flags = {};
  await render(tapp);
  out.target.restored = te.querySelectorAll(".pn-target-hide").length === 0 && shown(te.querySelector("nav.tabs"));
  tapp.element.remove();
  // A directional light, freshly opened (for the screenshot).
  const ddoc = mkDoc("D1", { penumbra: { directional: { altitude: 60, orbit: "worldtime", speed: 6, dayLength: 24, epoch: 0, worldEpoch: 0 } } });
  ddoc.rotation = 135;
  const dapp = mkApp(ddoc, 560);
  dapp.element.style.top = "640px";
  await render(dapp);

  /* 5b. 0.50.25: the Gobo tab's preview card (kit.preview): drawn where the light lands; a drag sets Offset. */
  {
    const gp = await import("http://t/scripts/gobo-preview.js");
    const gdoc = mkDoc("G1", { penumbra: { gobo: { image: "grid", projection: "flat", scale: 4 } } });
    gdoc.object = { lightSource: { radius: 300, data: { x: 1000, y: 1000, elevation: 10 } } };
    const gapp = mkApp(gdoc, 0);
    gapp.element.style.top = "3600px";
    await render(gapp);
    const ge = gapp.element;
    const ctl = gp.goboPreview().control(gapp);
    const cv = document.createElement("canvas");
    const res = gp._test.draw(cv, { where: "card", width: 200, height: 200, draft: false, now: null, ctl });
    const px = cv.getContext("2d").getImageData(0, 0, 200, 200).data;
    const at = (x, y) => { const i = (y * 200 + x) * 4; return px[i] + px[i + 1] + px[i + 2]; };
    let lit = 0; for (let y = 60; y < 140; y += 4) for (let x = 60; x < 140; x += 4) if (at(x, y) > 120) lit++;
    const st = gp._test.handle.begin(ctl);
    gp._test.handle.drag(ctl, { state: st, tx: 100, ty: 0, snap: false, point: { x: 0, y: 0 }, start: { x: 0, y: 0 }, near: { scene: 6 } });
    const offX = ge.querySelector('[name="flags.penumbra.gobo.offsetX"]')?.value;
    gp._test.handle.drag(ctl, { state: st, tx: 3, ty: -2, snap: true, point: { x: 0, y: 0 }, start: { x: 0, y: 0 }, near: { scene: 6 } });
    const snapped = [ge.querySelector('[name="flags.penumbra.gobo.offsetX"]')?.value, ge.querySelector('[name="flags.penumbra.gobo.offsetY"]')?.value];
    gp._test.handle.scale(ctl, { factor: 2, snap: false });
    const scaled = [ge.querySelector('[name="flags.penumbra.gobo.scaleX"]')?.value, ge.querySelector('[name="flags.penumbra.gobo.scaleY"]')?.value];
    // 0.50.26: the Placement rows (kit rows.placement: plain numbers, no %), the turning point, a dragged light.
    const tab = ge.querySelector(".pn-gobo");
    const placeRows = ["fit", "tile", "scale", "offset", "rotation"].every(k => tab?.querySelector(`.pn-place-${k}`));
    const percent = [...(tab?.querySelectorAll(".pn-unit") ?? [])].some(u => u.textContent.trim() === "%");
    const axis = res.axis;
    const cvs = globalThis.canvas, wasLighting = cvs.lighting;
    cvs.lighting = { ...(wasLighting ?? {}), preview: { children: [{ document: { id: "G1", x: 1500, y: 1000 }, lightSource: { radius: 300, data: { x: 1500, y: 1000, elevation: 10 } } }] } };
    const dragged = gp._test.goboGeometry(ctl)?.L?.x;
    cvs.lighting = wasLighting;
    // Omni: a drag round the light turns Rotation (a quarter turn here).
    const odoc = mkDoc("G2", { penumbra: { gobo: { image: "stained", projection: "omni" } } });
    odoc.object = { lightSource: { radius: 300, data: { x: 1000, y: 1000, elevation: 10 } } };
    const oapp = mkApp(odoc, 0); oapp.element.style.top = "4400px";
    await render(oapp);
    const octl = gp.goboPreview().control(oapp);
    const ost = gp._test.handle.begin(octl);
    gp._test.handle.drag(octl, { state: ost, tx: 0, ty: 0, snap: false, start: { x: 100, y: 0 }, point: { x: 0, y: 100 }, near: { scene: 6 } });
    const omniRot = oapp.element.querySelector('[name="flags.penumbra.gobo.rotation"]')?.value;
    oapp.element.remove();
    out.goboCard = { omniRot, card: !!ge.querySelector(".pn-gobo .pn-gobo-place .pn-pv-card canvas"), bound: !!ctl?.alive, lit, size: res.size, scale: res.scale, offX, snapped, scaled, placeRows, percent, axis, dragged,
      sideRows: !!ge.querySelector('.pn-gobo .pn-pv-side [name="flags.penumbra.gobo.offsetX"]'),
      // Kit 1.10.1: Image and Custom image in their own sub-group above Placement; kit 1.10.0: Ripple tint's row.
      imageSub: (() => { const sub = ge.querySelector(".pn-gobo .pn-gobo-imagesub"), place = ge.querySelector(".pn-gobo .pn-gobo-place");
        return !!(sub?.querySelector('[name="flags.penumbra.gobo.image"]') && sub.querySelector('[name="flags.penumbra.gobo.path"]') && place && (sub.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING)
          && !place.querySelector('[name="flags.penumbra.gobo.image"]')); })(),
      rippleTint: !!ge.querySelector('.pn-gobo [name="flags.penumbra.gobo.rippleTint"]') };
    gapp.element.remove();
  }

  /* 6. Compact layout off: core's tabs, sections at the end of Basic. */
  game.settings.set("penumbra", "lightConfig.compact", false);
  const papp = mkApp(mkDoc("P1"), 0);
  papp.element.style.top = "2000px";
  await render(papp);
  const pb = papp.element.querySelector('.tab[data-tab="basic"]');
  out.plain = { compact: papp.element.classList.contains("pn-compact"), nav: shown(papp.element.querySelector("nav.tabs")),
    order: order(papp.element), hintShown: shown(papp.element.querySelector('[name="config.angle"]').closest(".form-group").querySelector("p.hint")) };
  game.settings.set("penumbra", "lightConfig.compact", true);

  /* 7. Players get the compact layout but no Penumbra sections. */
  game.user.isGM = false;
  const napp = mkApp(mkDoc("N1"), 0);
  napp.element.style.top = "2800px";
  await render(napp);
  out.player = { compact: napp.element.classList.contains("pn-compact"), sections: napp.element.querySelectorAll(".pn-section").length };
  game.user.isGM = true;
  napp.element.remove(); papp.element.remove();

  /* 8. Settings window: a heading per feature, collapsible; the Spotlights / Directional lights switches with the
     general ones, above Light snapping; the three bounce kinds as one row; right-click resets to default. */
  const sform = document.createElement("form");
  const row = id => `<div class="form-group" data-setting-id="${id}"><label>${id}</label><input name="${id}"></div>`;
  const tickRow = (id, on) => `<div class="form-group" data-setting-id="${id}"><label>${id}</label><div class="form-fields"><input type="checkbox" name="${id}"${on ? " checked" : ""}></div></div>`;
  sform.innerHTML = row("core.x") + ["penumbra.lightConfig.compact", "penumbra.lightConfig.dragSnap", "penumbra.softShadows.enabled", "penumbra.softShadows.lightSize", "penumbra.spot.enabled", "penumbra.directional.enabled"].map(row).join("")
    + tickRow("penumbra.bounce.directional", true) + tickRow("penumbra.bounce.spot", false) + tickRow("penumbra.bounce.point", true) + row("penumbra.bounce.strength");
  document.body.append(sform);
  game.settings.settings = new Map([["penumbra.bounce.directional", { key: "bounce.directional", default: true }], ["penumbra.bounce.spot", { key: "bounce.spot", default: true }],
    ["penumbra.bounce.point", { key: "bounce.point", default: false }], ["penumbra.bounce.strength", { key: "bounce.strength", default: 0.5 }]]);
  Hooks.callAll("renderSettingsConfig", { setPosition() {} }, sform);
  Hooks.callAll("renderSettingsConfig", { setPosition() {} }, sform);   // twice: no duplicate headings or rows
  const ids = [...sform.querySelectorAll(".form-group, .pn-settings-head")].map(e => e.dataset.settingId ?? (e.classList.contains("pn-bounce-kinds") ? "kinds" : "H:" + e.dataset.pnFeature));
  const kindRows = sform.querySelectorAll(".pn-bounce-kinds");
  out.settings = { heads: [...sform.querySelectorAll(".pn-settings-head")].map(h => h.textContent.trim()), ids,
    kinds: kindRows.length, kindBoxes: [...(kindRows[0]?.querySelectorAll("input[type=checkbox]") ?? [])].map(i => [i.name.split(".").pop(), i.checked, i.closest("label").textContent.trim()]) };
  // 0.50.27: Light snapping applies as soon as it's chosen (this client), back to the saved one when the window closes.
  { const snapEl = sform.querySelector('[name="penumbra.lightConfig.dragSnap"]');
    const before = lc._test.snapMode();
    snapEl.value = "free"; snapEl.dispatchEvent(new Event("change", { bubbles: true }));
    const live = lc._test.snapMode();
    Hooks.callAll("closeSettingsConfig", {});
    out.settings.snapLive = [before, live, lc._test.snapMode()]; }
  sform.querySelector('.pn-settings-head[data-pn-feature="bounce"]').click();
  out.settings.bounceCollapsed = !shown(kindRows[0]) && shown(sform.querySelector('[data-setting-id="penumbra.spot.enabled"]'));
  sform.querySelector('.pn-settings-head[data-pn-feature="bounce"]').click();
  // Right-click a tick box's label: "Reset to default (On)"; right-click the heading: the whole section.
  const menuItems = () => [...document.querySelectorAll(".pn-field-menu [data-i], .pn-field-menu button, .pn-field-menu li")].map(b => b.textContent.trim());
  const ctx = el => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  const spotBox = sform.querySelector('[name="penumbra.bounce.spot"]');
  out.settings.rowMenuShown = !ctx(spotBox.closest("label"));
  out.settings.rowMenu = menuItems();
  document.querySelector(".pn-field-menu button:not([disabled]), .pn-field-menu [data-i]:not(.pn-disabled)")?.click();
  out.settings.spotReset = spotBox.checked;
  sform.querySelector('[name="penumbra.bounce.strength"]').value = "0.9";
  ctx(sform.querySelector('.pn-settings-head[data-pn-feature="bounce"]'));
  out.settings.headMenu = menuItems();
  document.querySelector(".pn-field-menu button:not([disabled]), .pn-field-menu [data-i]:not(.pn-disabled)")?.click();
  out.settings.sectionReset = [sform.querySelector('[name="penumbra.bounce.directional"]').checked, sform.querySelector('[name="penumbra.bounce.point"]').checked, sform.querySelector('[name="penumbra.bounce.strength"]').value];
  document.querySelectorAll(".pn-field-menu").forEach(m => m.remove());
  delete game.settings.settings;
  sform.remove();
  // Default wall height: a weighted slider and a box reading "Infinite" at 0; core's box hidden, still saving.
  {
    const f = document.createElement("form");
    f.innerHTML = `<div class="form-group" data-setting-id="penumbra.softShadows.wallHeight"><label>h</label><div class="form-fields"><input type="number" name="penumbra.softShadows.wallHeight" value="0"></div></div>`;
    document.body.append(f);
    const changes = [];
    const real = f.querySelector('[name="penumbra.softShadows.wallHeight"]');
    // The kit's slider fires input while dragging and change on release; a typed value fires both.
    real.addEventListener("input", () => changes.push(Number(real.value)));
    Hooks.callAll("renderSettingsConfig", { setPosition() {} }, f);
    Hooks.callAll("renderSettingsConfig", { setPosition() {} }, f);   // twice: one slider
    const slider = f.querySelectorAll(".pn-wslider"), box = f.querySelector(".pn-wbox");
    const w = { sliders: slider.length, hidden: real.hidden, at0: box?.value, sliderAt0: Number(slider[0]?.value) };
    slider[0].value = 0.5; slider[0].dispatchEvent(new Event("input", { bubbles: true }));
    w.half = Number(real.value); w.boxHalf = box.value;
    slider[0].value = 0.25; slider[0].dispatchEvent(new Event("input", { bubbles: true }));
    w.quarter = Number(real.value);
    box.value = "12"; box.dispatchEvent(new Event("change", { bubbles: true }));
    w.typed = Number(real.value); w.sliderTyped = Number(slider[0].value);
    box.value = "inf"; box.dispatchEvent(new Event("change", { bubbles: true }));
    w.inf = Number(real.value); w.boxInf = box.value;
    box.value = ""; box.dispatchEvent(new Event("change", { bubbles: true }));
    w.blank = Number(real.value);
    w.changes = changes.length;
    w.compact = f.querySelector(".form-group").classList.contains("pn-setting");   // kit 1.6: Penumbra's rows as compact lines
    out.wallHeight = w;
    f.remove();
  }
  // Scene config: Penumbra's per-scene overrides in the darkness field's tab.
  {
    const sc = await import("http://t/scripts/scene-config.js");
    const form = document.createElement("form");
    form.innerHTML = `<section class="tab" data-tab="basics"></section><section class="tab" data-tab="environment"><div class="form-group"><input name="environment.darknessLevel" type="range"></div></section><footer class="form-footer"></footer>`;
    document.body.appendChild(form);
    const sceneDoc = { id: "sc", flags: { penumbra: { bounce: { point: "on", strength: 0.7 } } } };
    sc._test.onRenderSceneConfig({ document: sceneDoc }, form);
    sc._test.onRenderSceneConfig({ document: sceneDoc }, form);   // a re-render: still one
    const fs = form.querySelectorAll("fieldset.pn-scene");
    const f = n => form.querySelector(`[name="flags.penumbra.bounce.${n}"]`);
    out.sceneCfg = {
      count: fs.length, inTab: fs[0]?.closest(".tab")?.dataset.tab,
      fields: [...form.querySelectorAll(".pn-scene [name]")].map(e => e.name),
      point: f("point")?.value, dir: f("directional")?.value, dirWorld: f("directional")?.options[0]?.textContent,
      strength: f("strength")?.value, toe: f("toe")?.value, toePh: f("toe")?.placeholder
    };
    form.remove();
  }
  // Presets and Macro rows (under Light type).
  {
    let storedPresets = null;
    window.fetch = (orig => async (u, o) => (String(u).includes("penumbra-presets/presets.json")
      ? (storedPresets ? new Response(storedPresets, { status: 200 }) : new Response("", { status: 404 })) : orig(u, o)))(window.fetch);
    foundry.applications.apps = { FilePicker: { implementation: { createDirectory: async () => {}, upload: async (src, dir, file) => { storedPresets = await file.text(); return { path: `${dir}/${file.name}` }; } } } };
    foundry.utils.saveDataToFile = () => {};
    window.fromUuidSync = uuid => (uuid === "Macro.m1" ? { name: "My macro", img: "icons/x.png" } : null);
    window.fromUuid = async uuid => (uuid === "Macro.m1" ? { name: "My macro", execute: async scope => { window.__ranFor = scope.light.id; } } : null);
    const pdoc = mkDoc("preset1", {});
    pdoc.config = { color: "#000000", dim: 3, bright: 1, animation: { type: "fog" } };
    pdoc.unsetFlag = async (m, k) => { delete pdoc.flags[m]?.[k]; };
    const papp = mkApp(pdoc, 0);
    await render(papp);
    await tick(); await tick();
    const pel = papp.element;
    const select = pel.querySelector(".pn-type .pn-preset-row select");
    out.presets = {
      rows: !!select && !!pel.querySelector(".pn-macro-section .pn-macro-row .pn-macro-slot") && !pel.querySelector(".pn-type .pn-macro-row"),
      options: [...(select?.querySelectorAll("optgroup option") ?? [])].map(o => o.textContent),
      named: !!pel.querySelector(".pn-preset-row [name], .pn-macro-row [name]")
    };
    select.value = "b:torch";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 5; i++) await tick();
    out.presets.applied = { dim: pdoc.config.dim, bright: pdoc.config.bright, anim: pdoc.config.animation?.type, color: pdoc.config.color, vol: pdoc.flags.penumbra?.volumes?.enabled, motes: pdoc.flags.penumbra?.volumes?.motes?.brightness, preset: pdoc.flags.penumbra?.preset, size: pdoc.flags.penumbra?.shadows?.bulb };
    // Save as (your preset), in the Data folder.
    const p = await import("http://t/scripts/presets.js");
    p._test.reset();
    await p._test.storePresets([p.capture(pdoc, "My torch")]);
    const mine = await p.userPresets({ fresh: true });
    out.presets.saved = { names: mine.map(x => x.name), dim: mine[0]?.config?.dim, kind: mine[0]?.kind, file: !!storedPresets };
    // Macro slot: drop a macro, run it.
    const slotRow = pel.querySelector(".pn-macro-row");
    const dt = new DataTransfer();
    dt.setData("text/plain", JSON.stringify({ type: "Macro", uuid: "Macro.m1" }));
    slotRow.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    for (let i = 0; i < 3; i++) await tick();
    out.presets.macro = { flag: pdoc.flags.penumbra?.macro, shown: pel.querySelector(".pn-macro-slot")?.textContent.trim() };
    pel.querySelector(".pn-macro-run")?.click();
    for (let i = 0; i < 3; i++) await tick();
    out.presets.macro.ran = window.__ranFor;
    // Field menu (right-click a row).
    {
      const menuOf = async target => {
        target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
        for (let i = 0; i < 4; i++) await tick();
        const m = document.querySelector(".pn-field-menu");
        return m ? { info: m.querySelector(".pn-menu-info")?.textContent, items: [...m.querySelectorAll("button")].map(b => ({ t: b.textContent.trim(), off: b.disabled, b })) } : null;
      };
      const pick = (menu, key) => menu.items.find(i => i.t.startsWith(key));
      const dim = pel.querySelector('[name="config.dim"]');
      pdoc.flags.penumbra.preset = "Torch";
      dim.value = "55"; dim.dispatchEvent(new Event("change", { bubbles: true }));
      await tick();
      const m1 = await menuOf(dim.closest(".form-group"));
      out.menu = {
        opened: !!m1, info: m1?.info, written: pdoc.config.dim,
        prevOn: m1 && !pick(m1, "ResetPrevious").off, defaultOn: m1 && !pick(m1, "ResetDefault ").off,
        presetOn: m1 && !pick(m1, "ResetPreset ").off, updateOff: m1 && pick(m1, "UpdatePreset").off, worldOff: m1 && pick(m1, "SetWorld").off
      };
      pick(m1, "ResetPreset ").b.click();
      for (let i = 0; i < 3; i++) await tick();
      out.menu.afterPreset = { field: dim.value, doc: pdoc.config.dim, closed: !document.querySelector(".pn-field-menu") };
      // Preview off: a change is marked red; Reset to previous clears it.
      const prev = pel.querySelector('.pn-footer-switch[data-pn-switch="preview"] input');
      prev.checked = false; prev.dispatchEvent(new Event("change", { bubbles: true }));
      await tick();
      dim.value = "12"; dim.dispatchEvent(new Event("change", { bubbles: true }));
      await tick();
      out.menu.red = dim.closest(".form-group").classList.contains("pn-changed");
      const m2 = await menuOf(dim);
      pick(m2, "ResetPrevious").b.click();
      for (let i = 0; i < 3; i++) await tick();
      out.menu.redAfter = dim.closest(".form-group").classList.contains("pn-changed");
      out.menu.fieldAfter = dim.value;
      prev.checked = true; prev.dispatchEvent(new Event("change", { bubbles: true }));
      await tick();
      // Your preset: Update preset with this value writes that one field.
      pdoc.flags.penumbra.preset = "My torch";
      dim.value = "33"; dim.dispatchEvent(new Event("change", { bubbles: true }));
      await tick();
      const m3 = await menuOf(dim.closest(".form-group"));
      out.menu.updateOn = !pick(m3, "UpdatePreset").off;
      pick(m3, "UpdatePreset").b.click();
      for (let i = 0; i < 4; i++) await tick();
      out.menu.presetDim = (await p.userPresets({ fresh: true })).find(x => x.name === "My torch")?.config?.dim;
      // A Penumbra field with a world default: Set as world default; copy / paste.
      const size = pel.querySelector('[name="flags.penumbra.shadows.bulb"]');
      size.value = "0.7"; size.dispatchEvent(new Event("change", { bubbles: true }));
      await tick();
      const m4 = await menuOf(size);
      out.menu.sizeDefault = pick(m4, "ResetDefault ")?.t;
      pick(m4, "SetWorld").b.click();
      for (let i = 0; i < 3; i++) await tick();
      out.menu.worldSize = game.settings.get("penumbra", "softShadows.bulbSize");
      const m5 = await menuOf(size);
      pick(m5, "Copy").b.click();
      const m6 = await menuOf(size);
      pick(m6, "ResetDefault ").b.click();
      for (let i = 0; i < 3; i++) await tick();
      out.menu.sizeBlank = size.value;
      const m7 = await menuOf(size);
      out.menu.pasteOn = !pick(m7, "Paste").off;
      pick(m7, "Paste").b.click();
      for (let i = 0; i < 3; i++) await tick();
      out.menu.pasted = size.value;
      // A section heading: reset the whole section.
      const legend = pel.querySelector("fieldset.pn-soft-shadows > legend");
      const m8 = await menuOf(legend);
      out.menu.section = m8?.items.map(i => i.t);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      document.querySelectorAll(".pn-field-menu").forEach(n => n.remove());
    }
    papp.element.remove();
  }
  return out;
}, SHEET);

const shot = process.argv[2];
if (shot) await page.screenshot({ path: shot, clip: { x: 0, y: 0, width: 1180, height: 1300 } });
await browser.close();

let fails = 0;
const expect = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
const errors = logs.filter(l => /PAGEERROR|error/i.test(l));
if (errors.length) console.log(errors.join("\n"));
const r = result;
expect(!errors.length, "no page errors");
expect(r.corePreview.option === false && !r.corePreview.error && r.corePreview.model && r.corePreview.scene === "scene" && r.corePreview.created && r.corePreview.calls === 0,
  `core's own sheet preview (a hidden copy of the light) is off for GMs: the sheet's preview is the real light (core's _prepareContext gets a model), none of core's preview steps touch it (${JSON.stringify(r.corePreview)})`);
expect(r.compact && r.navShown, "core's tabs stay tabs (nav shown)");
expect(r.grading.inBasic && /GradingNote/.test(r.grading.note) && r.grading.attenuation && r.grading.advTabHidden && r.grading.advNavHidden && r.grading.goboTab && r.grading.goboNav && r.grading.goboFx,
  `Advanced Options become Light Grading in the Basic tab (with its note; the Advanced tab hidden); the Gobo has its own tab (${JSON.stringify(r.grading)})`);
expect(r.pinned && r.kitRevision === "1.10.1", `panel kit 1.10.1 installed; footer pinned in a compact sheet (${r.pinned}, rev ${r.kitRevision})`);
expect(JSON.stringify(r.order) === JSON.stringify(["div", "T:basic", "T:animation", "T:gobo", "T:advanced", "footer"]) && r.head.type && r.head.nav && r.head.sticky && r.head.nameLeft, `Light type and the tab bar in one pinned head (${JSON.stringify(r.head)}); Penumbra's other sections inside the Basic tab, the Gobo in its own tab (${r.order.join(" | ")})`);
expect(r.elevSlider.present && r.elevSlider.at10 > 0.15 && r.elevSlider.at10 < 0.5 && Math.abs(r.elevSlider.mid - 5 * 5) < 1e-9 && r.elevSlider.pinned === 1,
  `Elevation: a weighted slider beside core's box (10 ft a little way in, halfway = 5 squares, past the end pinned) (${JSON.stringify(r.elevSlider)})`);
expect(JSON.stringify(r.radiusDrag) === '["60","60","60","60","60","60"]', `a radius drag: the sheet's Dim follows the drag copy and doesn't flip back to the original's (${JSON.stringify(r.radiusDrag)})`);
expect(JSON.stringify(r.basicOrder) === '["G:x","G:y","G:elevation","G:pn:follow","G:walls","G:config.dim","G:config.bright","G:config.angle","G:rotation","F:Light Appearance","F:Grading","G:levels","G:config.negative","S:pn:shadows","S:pn:bounce","S:pn:macro"]' && r.nameNested,
  `Basic tab in a core light's order: Light type (Name nested in it), core rows, Light Appearance, Soft Shadows, Bounce, Macro last (${r.basicOrder.join(" | ")}; name nested ${r.nameNested})`);
expect(r.typePlain, "Light type is a plain row (no legend, not collapsible)");
expect(JSON.stringify(r.tabsShown) === "[true,false,false]", `one tab shown at a time (${r.tabsShown})`);
expect(r.hint.hidden && /angle of emission/.test(r.hint.tooltip ?? ""), "core hints become (?) tooltips");
expect(r.kit?.styles && r.kit.grid === "grid" && r.kit.collapsedHidden === true, `the panel kit's styles are in (prefix pn): sections lay out as before, collapsed sections hide (${JSON.stringify(r.kit)})`);
expect(r.tipsOnHelp?.labels === 0 && r.tipsOnHelp.help > 5, `tooltips sit on the (?) icons only, not whole labels (${JSON.stringify(r.tipsOnHelp)})`);
expect(JSON.stringify(r.softFields) === JSON.stringify(["flags.penumbra.shadows.mode", "flags.penumbra.shadows.bulb"]), `Soft Shadows fields named after flags.penumbra.shadows (${r.softFields})`);
expect(r.tintPlace.one === 1 && r.tintPlace.afterBrightness && r.tintPlace.inAppearance, `Shadow Tint in Light Appearance, under Brightness, once (${JSON.stringify(r.tintPlace)})`);
expect(JSON.stringify(r.type) === '[["point",true],["spot",false],["directional",false]]', `Light type: Point / Spotlight / Directional, Point active (${JSON.stringify(r.type)})`);
expect(r.fieldsetCollapsible, "core fieldsets collapse by their legend");
expect(r.visualize.button && r.visualize.onNow && r.visualize.offAgain && r.visualize.hooks === '[["L1",true],["L1",false]]', `per-light Visualize button toggles this light only (${JSON.stringify(r.visualize)})`);
expect(r.refits > 0, "window refitted after layout");
expect(r.animationTab.animation && r.animationTab.sections[0] && r.animationTab.sections.slice(1).every(v => !v) && r.animationTab.refit, `Light Animation tab: Light type stays (above the tabs), Penumbra's other sections hide with Basic, window refits (${JSON.stringify(r.animationTab)})`);
expect(r.softCollapsed && r.stored["pn:shadows"] === true, "a section's legend collapses it, remembered");
expect(r.afterRerender.sections === 5 && JSON.stringify(r.afterRerender.basicOrder) === JSON.stringify([...r.basicOrder.slice(0, -3), "F:Tagger", "S:pn:shadows", "S:pn:bounce", "S:pn:macro"]),
  `re-render of the Basic part: sections rebuilt in place (${JSON.stringify(r.afterRerender)})`);
expect(r.afterRerender.taggers === 1, `a module's section added on every render (Tagger) appears once (${r.afterRerender.taggers})`);
expect(r.formData.mode === "default" && r.formData.dim === "40", `the form submits Penumbra's fields with core's (${JSON.stringify(r.formData)})`);
expect(r.live.x === 1234 && r.live.render === false && !r.live.rerendered && r.live.dim === 45 && r.live.size === 1.25, `every field applies live: core's and Penumbra's (saved, no re-render) (${JSON.stringify(r.live)})`);
{
  const p = r.preview ?? {};
  expect(p.exists && p.checked && p.besideSubmit, `Preview switch beside the submit button, on at opening (${JSON.stringify(p)})`);
  expect(p.off?.x === 1000 && p.off.dim === 40 && p.off.size === null && JSON.stringify(p.off.red) === '["config.dim","flags.penumbra.shadows.bulb","x"]',
    `Preview off: the light as it was at opening, changed fields in red (${JSON.stringify(p.off)})`);
  expect(p.editedOff?.y === 1000 && p.editedOff.red, "editing with Preview off only marks the field");
  expect(p.on?.x === 1234 && p.on.y === 1111 && p.on.dim === 45 && p.on.red === 0, `Preview on again: the sheet's values back, no red (${JSON.stringify(p.on)})`);
  expect(p.closed?.x === 1000 && p.closed.y === 1000 && p.closed.dim === 40 && p.closed.size === null, `closing without saving puts the light back (${JSON.stringify(p.closed)})`);
  expect(p.outsideKept === 1500, `a move made elsewhere while the sheet is open isn't undone by closing it (${p.outsideKept})`);
}
expect(r.coneDims && r.wallsOffDims && r.backOn, "Soft Shadows dimmed with a note for emission cones and lights walls don't block, live");
expect(!r.rotation?.exists || (r.rotation.full === true && r.rotation.cone === false && r.rotation.back === true), `a point light's Rotation greyed while its emission angle is a full circle, live (${JSON.stringify(r.rotation)})`);
expect(r.converted.role === "source" && r.converted.target === "target" && r.converted.elevation >= 30 && r.converted.rerendered,
  `Spotlight button: light becomes a source, target created, raised, sheet re-rendered (${JSON.stringify(r.converted)})`);
expect(r.spotSheet.active === "spot" && r.spotSheet.soft && JSON.stringify(r.spotSheet.order) === '["G:x","G:y","G:elevation","G:pn:follow","G:walls","F:Light Appearance","S:pn:spot","G:levels","G:config.negative","F:Tagger","S:pn:shadows","S:pn:bounce","S:pn:macro"]',
  `spotlight sheet: Light type, Name, the rows that apply, Light Appearance, then Spotlight, Soft Shadows, Bounce, Gobo, Macro last (${r.spotSheet.order.join(" | ")})`);
expect(["role", "targetId", "cone", "penumbra", "dropoff", "falloff", "range", "dim"].every(k => r.spotSheet.beam.includes(`flags.penumbra.spot.${k}`)), `beam fields (${r.spotSheet.beam})`);
expect(JSON.stringify(r.spotSheet.dimmed) === JSON.stringify(["config.angle", "config.attenuation", "config.bright", "config.dim", "rotation"]) && /IgnoredBySpot/.test(r.spotSheet.note),
  `fields a spotlight ignores are hidden (${r.spotSheet.dimmed})`);
expect(r.spotSheet.coneIgnored, "a spotlight's Soft Shadows don't dim for an emission angle (it's ignored)");
expect(r.spotSheet.title === "SourceName Configuration" && /UpdateButton/.test(r.spotSheet.button), `sheet title and button follow the kind (${r.spotSheet.title})`);
expect(r.readout.box === "55" && r.readout.saved === 55 && r.readout.slider === "40" && r.readout.unit === "°" && !r.readout.sliderNamed,
  `slider and number box linked both ways; the box saves (live); unit after them (${JSON.stringify(r.readout)})`);
expect(r.brightness?.found && r.brightness.afterAlpha && !r.brightness.named && r.brightness.real === "0.8" && r.brightness.follows === "0.3" && r.brightness.min === "0" && r.brightness.clamped === "0" && r.brightness.resetGone,
  `Brightness row under Color Intensity drives core's Luminosity both ways, with no field of its own, never below 0; no Reset Advanced Options button (${JSON.stringify(r.brightness)})`);
expect(r.drag?.savedWhileDragging === 0 && r.drag.local === 3 && r.drag.rebuilt >= 1 && r.drag.savedOnRelease === 1 && r.drag.diff === false && r.drag.value === 3,
  `dragging: this client only (no save), released: one save (${JSON.stringify(r.drag)})`);
expect(r.spotForm.role === "source" && r.spotForm.targetId && r.spotForm.cone === "55", "the form keeps role and target with the beam (safe for lights on the standalone module's flags)");
expect(r.dirSheet.spotFlags === null && r.dirSheet.targetDeleted && r.dirSheet.dirFlags?.altitude === 45 && r.dirSheet.active === "directional",
  `Directional button on a spotlight: spot flags null, target deleted, directional flags set (${JSON.stringify(r.dirSheet.dirFlags)})`);
expect(JSON.stringify(r.dirSheet.order) === '["G:x","G:y","G:walls","G:rotation","F:Light Appearance","S:pn:directional","G:levels","G:config.negative","F:Tagger","S:pn:shadows","S:pn:bounce","S:pn:macro"]'
  && ["altitude", "orbit", "speed", "dayLength", "epoch", "worldEpoch"].every(k => r.dirSheet.fields.includes(`flags.penumbra.directional.${k}`)),
  `directional sheet: Light type, Directional (altitude, orbit, speed, day length; clock anchors kept), Soft Shadows (${r.dirSheet.fields})`);
expect(r.dirSheet.softSizeUnit === "°" && r.dirSheet.softSizeLabel?.startsWith("AngularSize"), `Soft Shadows size is an angle for directional lights (${r.dirSheet.softSizeLabel}, ${r.dirSheet.softSizeUnit})`);
expect(JSON.stringify(r.dirSheet.dimmed) === JSON.stringify(["config.angle", "config.attenuation", "config.bright", "config.dim", "elevation"]) && /RotationIsDirection/.test(r.dirSheet.rotationNote),
  `directional: radius, angle, attenuation, elevation hidden; Rotation explained as its direction (${r.dirSheet.dimmed})`);
const B = r.dirSheet.bounce;
// Light field (the default method): no Lift of its own (the scene's / world's Lift applies to the whole field).
expect(B.mode === "default" && /on/i.test(B.modeLabel ?? "") && B.noCustomize && B.lookOpen && B.savedMode === "off" && B.offDims
  && JSON.stringify(B.fields) === '["flags.penumbra.bounce.override","flags.penumbra.bounce.mode","flags.penumbra.bounce.strength","flags.penumbra.bounce.floorBlend"]',
  `directional: Bounce section (Default = on for directional lights; no Customize: the look always shown, blank = the scene's / world's; saved live; Off dims the rest; light field: no Lift or Dim light of its own, both Rooms-only) (${JSON.stringify(B)})`);
expect(r.dirSheet.allLevels === false, "directional: no All levels box of its own (core's Levels row: empty = every level)");
expect(r.dirSheet.unitCols === true, "number boxes end in a unit column (empty when there's no unit), so they line up");
expect(r.dirSheet.title === "Name Configuration", `directional sheet title (${r.dirSheet.title})`);
expect(JSON.stringify(r.dirSheet.orbitRows) === "[false,true]", `orbit rows dim by mode (real time: speed on, day length dimmed) (${r.dirSheet.orbitRows})`);
expect(r.unconverted.flags === null && r.unconverted.active === "point" && JSON.stringify(r.unconverted.sections) === '["pn:type","pn:shadows","pn:bounce","pn:macro","pn:gobo"]' && r.unconverted.dimmed === "rotation"
  && !/RotationIsDirection/.test(r.unconverted.rotationNote) && /RotationNeedsCone/.test(r.unconverted.rotationNote) && r.unconverted.title === "Ambient Light Configuration" && r.unconverted.button === "Update Light Source",
  `Point button: flags null, sheet back to core's (only Rotation greyed, as on any full-circle point light; no renames) (${JSON.stringify(r.unconverted)})`);
expect(JSON.stringify(r.target.sections) === '[]' && JSON.stringify(r.target.followOptions) === '["","tok1"]' && r.target.followShown && JSON.stringify(r.target.shownFields) === '["name","x","y","elevation","levels"]' && !r.target.nav && r.target.otherTabs.every(v => !v),
  `spotlight target: only name, position, elevation and its link to a token (the Linked To row, as other lights); no tabs (${JSON.stringify(r.target)})`);
expect(r.target.title === "TargetName Configuration" && r.target.titleWithName === "Ambient Light: TargetName (7)", `target title: kind, or left alone when it shows the light's numbered name (${r.target.title} / ${r.target.titleWithName})`);
expect(r.target.restored, "no longer a target: the rest of the sheet is back");
expect(!r.plain.compact && r.plain.nav && JSON.stringify(r.plain.order) === JSON.stringify(["S:pn:type", "nav", "T:basic", "T:animation", "T:gobo", "T:advanced", "footer"]) && r.plain.hintShown,
  `compact off: same sections, core's own hints and spacing (${JSON.stringify(r.plain)})`);
expect(r.settings.snapLive?.[1] === "free" && r.settings.snapLive[2] === r.settings.snapLive[0], `Light snapping applies as soon as it's picked, back to the saved one when the window closes (${r.settings.snapLive})`);
expect(r.player.compact && r.player.sections === 0, "players: compact layout, no Penumbra sections");
{
  const G = r.goboCard ?? {};
  expect(G.card && G.bound && G.sideRows && G.lit > 50 && /SizeTile/.test(G.size ?? "") && G.scale > 0,
    `gobo preview card: in the Gobo tab beside Image / Size / Offset / Rotation, bound, drawing the gobo where the light lands (${JSON.stringify(G)})`);
  expect(Number(G.offX) === 0.25 && Number(G.snapped?.[0]) === 0 && Number(G.snapped?.[1]) === 0 && Number(G.scaled?.[0]) === 1 && Number(G.scaled?.[1]) === 1 && Math.abs(Number(G.omniRot) - 90) < 1e-6,
    `gobo preview card: a drag sets Offset (a quarter image), Snap puts it back on the middle, scroll doubles Scale X and Y (a Flat lamp's old Size 4 shown as 0.5: Scale 1 = 8 squares); Omni: a drag round the light turns it (${JSON.stringify(G)})`);
  expect(G.imageSub && G.rippleTint, `gobo: Image and Custom image in their own sub-group above Placement (kit 1.10.1); a Ripple tint row (kit 1.10.0) (${JSON.stringify({ imageSub: G.imageSub, rippleTint: G.rippleTint })})`);
  expect(G.placeRows && !G.percent && Math.abs(G.axis?.x - 100) < 1 && Math.abs(G.axis?.y - 100) < 1 && G.dragged === 1500,
    `gobo Placement as the mural's (Fit, Tile, Scale, Offset, Rotation; no % rows); the turning point at the image's middle; while the light is dragged the card follows its drag copy (${JSON.stringify({ placeRows: G.placeRows, percent: G.percent, axis: G.axis, dragged: G.dragged })})`);
}
{
  const S = r.settings;
  expect(JSON.stringify(S.heads) === JSON.stringify(["General", "SoftShadows", "Bounce"]) && S.bounceCollapsed,
    `settings window: one collapsible heading per feature, no Spot / Directional headings (${JSON.stringify(S)})`);
  expect(JSON.stringify(S.ids) === JSON.stringify(["core.x", "H:general", "penumbra.lightConfig.compact", "penumbra.spot.enabled", "penumbra.directional.enabled", "penumbra.lightConfig.dragSnap",
    "H:softShadows", "penumbra.softShadows.enabled", "penumbra.softShadows.lightSize", "H:bounce", "kinds", "penumbra.bounce.strength"]),
    `settings window: Spotlights / Directional lights just above Light snapping; the bounce kinds as one row (${JSON.stringify(S.ids)})`);
  expect(S.kinds === 1 && JSON.stringify(S.kindBoxes) === '[["directional",true,"Short"],["spot",false,"Short"],["point",true,"Short"]]',
    `bounce kinds row: the three real tick boxes, kept as they were (${JSON.stringify(S.kindBoxes)})`);
  expect(S.rowMenuShown && S.rowMenu.length === 1 && /ResetDefault On/.test(S.rowMenu[0]) && S.spotReset === true,
    `right-click a setting: Reset to default (On); it sets the box (${JSON.stringify(S)})`);
  expect(S.headMenu.length === 1 && /SectionDefault/.test(S.headMenu[0]) && JSON.stringify(S.sectionReset) === '[true,false,"0.5"]',
    `right-click a heading: the whole section back to defaults (${JSON.stringify(S.sectionReset)})`);
}

{
  const w = r.wallHeight;
  expect(w.sliders === 1 && w.hidden && w.at0 === "Infinite" && w.sliderAt0 === 0,
    `default wall height: one weighted slider, core's box hidden, 0 reads Infinite (${JSON.stringify(w)})`);
  expect(w.half === 15 && w.boxHalf === "15" && w.quarter > 0 && w.quarter < 3 && w.typed === 12 && w.sliderTyped > 0.4 && w.sliderTyped < 0.5,
    `default wall height: halfway is 15, most of the travel on ordinary heights; a typed value moves the slider (${JSON.stringify(w)})`);
  expect(w.compact, `Game Settings: Penumbra's rows made compact by the kit (${JSON.stringify(w)})`);
  expect(w.inf === 0 && w.boxInf === "Infinite" && w.blank === 0 && w.changes >= 5,
    `default wall height: "inf" or nothing sets 0 (Infinite), each change goes through core's box (${JSON.stringify(w)})`);
}const SC = r.sceneCfg;
expect(SC.count === 1 && SC.inTab === "environment" && SC.point === "on" && SC.dir === "" && /World/.test(SC.dirWorld) && SC.strength === "0.7" && SC.toe === "" && SC.toePh === "0.3"
  && JSON.stringify(SC.fields) === '["flags.penumbra.bounce.directional","flags.penumbra.bounce.spot","flags.penumbra.bounce.point","flags.penumbra.bounce.tokens","flags.penumbra.bounce.strength","flags.penumbra.bounce.toe","flags.penumbra.bounce.floorBlend","flags.penumbra.bounce.spread"]',
  `scene config: Bounce overrides in the darkness tab, once; blank = the world's (shown) (${JSON.stringify(SC)})`);
const PR = r.presets;
expect(PR.rows && !PR.named && ["Candle", "Torch", "Campfire", "Magic glow", "Disco ball"].every(n => PR.options.includes(n)),
  `presets: a Preset row under Light type and the Macro slot in its own section, not form fields; the built-ins listed (${PR.options})`);
expect(PR.applied.dim === 40 && PR.applied.bright === 20 && PR.applied.anim === "torch" && PR.applied.color === "#ff9b3d" && PR.applied.vol === true && PR.applied.motes === 0.5 && PR.applied.preset === "Torch" && PR.applied.size === 0.5,
  `presets: choosing Torch applies Foundry's settings (radii in grid squares × 5 ft) and Penumbra's (${JSON.stringify(PR.applied)})`);
expect(JSON.stringify(PR.saved.names) === '["My torch"]' && PR.saved.dim === 40 && PR.saved.kind === "point" && PR.saved.file,
  `presets: a light saved as your preset, in the Data folder file (${JSON.stringify(PR.saved)})`);
expect(PR.macro.flag === "Macro.m1" && /My macro/.test(PR.macro.shown) && PR.macro.ran === "preset1",
  `macro slot: a dropped macro is kept and run for this light (${JSON.stringify(PR.macro)})`);
const MN = r.menu;
expect(MN.opened && MN.written === 55 && MN.prevOn && MN.defaultOn && MN.presetOn && MN.updateOff && MN.worldOff && /FromLight/.test(MN.info),
  `field menu: right-click a row; previous / default / preset resets offered, a built-in preset can't be updated, no world default for a core field (${JSON.stringify(MN)})`);
expect(MN.afterPreset.field === "40" && MN.afterPreset.doc === 40 && MN.afterPreset.closed, "field menu: Reset to preset value puts the preset's value back (and writes it live)");
expect(MN.red && !MN.redAfter && MN.fieldAfter === "40", "field menu: with Preview off, Reset to previous value clears the red mark");
expect(MN.updateOn && MN.presetDim === 33, "field menu: Update preset with this value writes that field into your preset");
expect(/ResetDefault/.test(MN.sizeDefault ?? "") && MN.worldSize === 0.7 && MN.sizeBlank === "" && MN.pasteOn && MN.pasted === "0.7",
  "field menu: a field with a world default resets to blank (the default), Set as world default writes the setting, copy / paste");
expect(MN.section?.length === 2, "field menu: right-click a section heading to reset the whole section");
console.log(fails ? `${fails} FAILED` : "light config checks passed");
process.exit(fails ? 1 : 0);
