// The compact Ambient Light panel (scripts/light-config.js) in headless Chromium, with the module's real CSS, against a
// v14-style AmbientLightConfig (ApplicationV2: the app element is the form; tab parts with data-group / data-tab; a nav
// of tab links; a footer part). It can't prove v14's markup is exactly this; the code only relies on the generic parts
// (nav [data-tab] links, .tab[data-tab] parts, .form-group rows, field names).
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { chromium, collectLogs, newPage, root, shotPath } from "./browser.mjs";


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
// Foundry's own Performance Mode, Medium: Quality "auto" reads it (Quality 3).
const settings = { performanceMode: 1 };
window.game = {
  settings: {
    register: (m, k, o) => { settings[k] = o.default; },
    get: (m, k) => settings[k], set: (m, k, v) => { settings[k] = v; }
  },
  keybindings: { register() {} },
  i18n: { localize: k => (k === "DOCUMENT.AmbientLight" ? "Ambient Light" : k.split(".").pop()), format: (k, d) => k.split(".").pop() + " " + Object.values(d ?? {}).join(" ") },
  // No File Browser permission: presets load by fetch, which the presets check mocks.
  user: { isGM: true, can: () => false },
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
  applications: {
    sheets: { AmbientLightConfig },
    ux: { TextEditor: { implementation: { getDragEventData: ev => JSON.parse(ev.dataTransfer.getData("text/plain") || "{}") } } }
  },
  canvas: { sources: { PointLightSource }, placeables: { AmbientLight } },
  utils: {
    hasProperty: () => false, randomID: () => "rid" + (++idn),
    flattenObject: function flatten(o, prefix = "", out = {}) {
      for (const [k, v] of Object.entries(o)) { if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, prefix + k + ".", out); else out[prefix + k] = v; }
      return out;
    },
    // Foundry's Color.from for hex strings and numbers: rgb in 0–1.
    Color: { from: c => { const n = typeof c === "string" ? parseInt(c.replace("#", ""), 16) : Number(c); return { valid: Number.isFinite(n), rgb: [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255] }; } }
  }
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

let r, logs;
beforeAll(async () => {
  const browser = await chromium.launch();
  try {
    const page = await newPage(browser, { viewport: { width: 1180, height: 1300 } });
    logs = collectLogs(page);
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
    r = await page.evaluate(async (SHEET) => {
      const soft = await pageImport("http://t/scripts/effects/soft-shadows/index.js");
      for (const kind of ["spot", "directional"]) (await pageImport("http://t/scripts/host/settings.js")).running.add(kind);
      const spot = await pageImport("http://t/scripts/spot.js");
      const dir = await pageImport("http://t/scripts/directional.js");
      const lc = await pageImport("http://t/scripts/light-config.js");
      const bnc = await pageImport("http://t/scripts/bounce.js");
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
      // No schema fields: a config field's default comes from Penumbra's BASE_CONFIG.
      class AmbientLightDocument { static schema = { getField: () => undefined }; }
      const mkDoc = (id, flags = {}) => {
        const doc = Object.assign(new AmbientLightDocument(), { id, uuid: "Scene.s.AmbientLight." + id, documentName: "AmbientLight", name: "", x: 1000, y: 1000, elevation: 10, rotation: 0, levels: ["lvA"], flags, parent: scene });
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
        const shared = await pageImport("http://t/scripts/shared.js");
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
      const spreadBox = el.querySelector('.pn-bounce [name="flags.penumbra.bounce.spread"]');
      out.dirSheet.bounce = {
        mode: bMode?.value, modeLabel: bMode?.selectedOptions?.[0]?.textContent,
        noCustomize: !el.querySelector('.pn-bounce input[type="checkbox"][name="flags.penumbra.bounce.override"]'),
        fields: [...el.querySelectorAll(".pn-bounce [name]")].map(f => f.name),
        lookOpen: lookRows().every(r => !r.hidden && !r.classList.contains("pn-na") && [...r.querySelectorAll("input")].every(i => !i.disabled)),
        spreadBlank: spreadBox?.value === "" && spreadBox?.placeholder !== ""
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
        const gp = await pageImport("http://t/scripts/gobo-preview.js");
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
      // Kit 1.6: Penumbra's rows in Game Settings as compact lines.
      {
        const f = document.createElement("form");
        f.innerHTML = `<div class="form-group" data-setting-id="penumbra.softShadows.bulbSize"><label>b</label><div class="form-fields"><input type="number" name="penumbra.softShadows.bulbSize" value="0.5"></div></div>`;
        document.body.append(f);
        Hooks.callAll("renderSettingsConfig", { setPosition() {} }, f);
        out.compactRow = f.querySelector(".form-group").classList.contains("pn-setting");
        f.remove();
      }
      // Scene config: Penumbra's per-scene overrides in the darkness field's tab.
      {
        const sc = await pageImport("http://t/scripts/scene-config.js");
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
          strength: f("strength")?.value, spread: f("spread")?.value, spreadPh: f("spread")?.placeholder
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
        const p = await pageImport("http://t/scripts/presets.js");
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
    const shot = shotPath("light-config.png");
    if (shot) await page.screenshot({ path: shot, clip: { x: 0, y: 0, width: 1180, height: 1300 } });
  } finally {
    await browser.close();
  }
});
const errors = () => logs.filter(l => /PAGEERROR|error/i.test(l));

test("no page errors", () => {
  expect(errors()).toEqual([]);
});

test("core's own sheet preview (a hidden copy of the light) is off for GMs: the sheet's preview is the real light (core's _prepareContext gets a model), none of core's preview steps touch it", () => {
  expect(r.corePreview.option).toBe(false);
  expect(r.corePreview.error).toBeNull();
  expect(r.corePreview.model).toBe(true);
  expect(r.corePreview.scene).toBe("scene");
  expect(r.corePreview.created).toBe(true);
  expect(r.corePreview.calls).toBe(0);
});

test("core's tabs stay tabs (nav shown)", () => {
  expect(r.compact).toBe(true);
  expect(r.navShown).toBe(true);
});

test("Advanced Options become Light Grading in the Basic tab (with its note; the Advanced tab hidden); the Gobo has its own tab", () => {
  expect(r.grading.inBasic).toBe(true);
  expect(r.grading.note).toMatch(/GradingNote/);
  expect(r.grading.attenuation).toBe(true);
  expect(r.grading.advTabHidden).toBe(true);
  expect(r.grading.advNavHidden).toBe(true);
  expect(r.grading.goboTab).toBe(true);
  expect(r.grading.goboNav).toBe(true);
  expect(r.grading.goboFx).toBe(true);
});

test("panel kit 1.10.2 installed; footer pinned in a compact sheet", () => {
  expect(r.pinned).toBe(true);
  expect(r.kitRevision).toBe("1.10.2");
});

test("Light type and the tab bar in one pinned head; Penumbra's other sections inside the Basic tab, the Gobo in its own tab", () => {
  expect(r.order).toEqual(["div", "T:basic", "T:animation", "T:gobo", "T:advanced", "footer"]);
  expect(r.head.type).toBe(true);
  expect(r.head.nav).toBe(true);
  expect(r.head.sticky).toBe(true);
  expect(r.head.nameLeft).toBe(true);
});

test("Elevation: a weighted slider beside core's box (10 ft a little way in, halfway = 5 squares, past the end pinned)", () => {
  expect(r.elevSlider.present).toBe(true);
  expect(r.elevSlider.at10).toBeGreaterThan(0.15);
  expect(r.elevSlider.at10).toBeLessThan(0.5);
  expect(Math.abs(r.elevSlider.mid - 5 * 5)).toBeLessThan(1e-9);
  expect(r.elevSlider.pinned).toBe(1);
});

test("a radius drag: the sheet's Dim follows the drag copy and doesn't flip back to the original's", () => {
  expect(r.radiusDrag).toEqual(["60", "60", "60", "60", "60", "60"]);
});

test("Basic tab in a core light's order: Light type (Name nested in it), core rows, Light Appearance, Soft Shadows, Bounce, Macro last", () => {
  expect(r.basicOrder).toEqual(["G:x", "G:y", "G:elevation", "G:pn:follow", "G:walls", "G:config.dim", "G:config.bright", "G:config.angle", "G:rotation", "F:Light Appearance", "F:Grading", "G:levels", "G:config.negative", "S:pn:shadows", "S:pn:bounce", "S:pn:macro"]);
  expect(r.nameNested).toBe(true);
});

test("Light type is a plain row (no legend, not collapsible)", () => {
  expect(r.typePlain).toBe(true);
});

test("one tab shown at a time", () => {
  expect(r.tabsShown).toEqual([true, false, false]);
});

test("core hints become (?) tooltips", () => {
  expect(r.hint.hidden).toBe(true);
  expect(r.hint.tooltip).toMatch(/angle of emission/);
});

test("the panel kit's styles are in (prefix pn): sections lay out as before, collapsed sections hide", () => {
  expect(r.kit.styles).toBe(true);
  expect(r.kit.grid).toBe("grid");
  expect(r.kit.collapsedHidden).toBe(true);
});

test("tooltips sit on the (?) icons only, not whole labels", () => {
  expect(r.tipsOnHelp.labels).toBe(0);
  expect(r.tipsOnHelp.help).toBeGreaterThan(5);
});

test("Soft Shadows fields named after flags.penumbra.shadows", () => {
  expect(r.softFields).toEqual(["flags.penumbra.shadows.mode", "flags.penumbra.shadows.bulb"]);
});

test("Shadow Tint in Light Appearance, under Brightness, once", () => {
  expect(r.tintPlace.one).toBe(1);
  expect(r.tintPlace.afterBrightness).toBe(true);
  expect(r.tintPlace.inAppearance).toBe(true);
});

test("Light type: Point / Spotlight / Directional, Point active", () => {
  expect(r.type).toEqual([["point", true], ["spot", false], ["directional", false]]);
});

test("core fieldsets collapse by their legend", () => {
  expect(r.fieldsetCollapsible).toBe(true);
});

test("per-light Visualize button toggles this light only", () => {
  expect(r.visualize.button).toBe(true);
  expect(r.visualize.onNow).toBe(true);
  expect(r.visualize.offAgain).toBe(true);
  expect(r.visualize.hooks).toBe('[["L1",true],["L1",false]]');
});

test("window refitted after layout", () => {
  expect(r.refits).toBeGreaterThan(0);
});

test("Light Animation tab: Light type stays (above the tabs), Penumbra's other sections hide with Basic, window refits", () => {
  expect(r.animationTab.animation).toBe(true);
  expect(r.animationTab.sections[0]).toBe(true);
  expect(r.animationTab.sections.slice(1).every(v => !v)).toBe(true);
  expect(r.animationTab.refit).toBe(true);
});

test("a section's legend collapses it, remembered", () => {
  expect(r.softCollapsed).toBe(true);
  expect(r.stored["pn:shadows"]).toBe(true);
});

test("re-render of the Basic part: sections rebuilt in place", () => {
  expect(r.afterRerender.sections).toBe(5);
  expect(r.afterRerender.basicOrder).toEqual([...r.basicOrder.slice(0, -3), "F:Tagger", "S:pn:shadows", "S:pn:bounce", "S:pn:macro"]);
});

test("a module's section added on every render (Tagger) appears once", () => {
  expect(r.afterRerender.taggers).toBe(1);
});

test("the form submits Penumbra's fields with core's", () => {
  expect(r.formData.mode).toBe("default");
  expect(r.formData.dim).toBe("40");
});

test("every field applies live: core's and Penumbra's (saved, no re-render)", () => {
  expect(r.live.x).toBe(1234);
  expect(r.live.render).toBe(false);
  expect(r.live.rerendered).toBe(false);
  expect(r.live.dim).toBe(45);
  expect(r.live.size).toBe(1.25);
});

describe("preview switch", () => {
  test("Preview switch beside the submit button, on at opening", () => {
    expect(r.preview.exists).toBe(true);
    expect(r.preview.checked).toBe(true);
    expect(r.preview.besideSubmit).toBe(true);
  });

  test("Preview off: the light as it was at opening, changed fields in red", () => {
    expect(r.preview.off.x).toBe(1000);
    expect(r.preview.off.dim).toBe(40);
    expect(r.preview.off.size).toBeNull();
    expect(r.preview.off.red).toEqual(["config.dim", "flags.penumbra.shadows.bulb", "x"]);
  });

  test("editing with Preview off only marks the field", () => {
    expect(r.preview.editedOff.y).toBe(1000);
    expect(r.preview.editedOff.red).toBe(true);
  });

  test("Preview on again: the sheet's values back, no red", () => {
    expect(r.preview.on.x).toBe(1234);
    expect(r.preview.on.y).toBe(1111);
    expect(r.preview.on.dim).toBe(45);
    expect(r.preview.on.red).toBe(0);
  });

  test("closing without saving puts the light back", () => {
    expect(r.preview.closed.x).toBe(1000);
    expect(r.preview.closed.y).toBe(1000);
    expect(r.preview.closed.dim).toBe(40);
    expect(r.preview.closed.size).toBeNull();
  });

  test("a move made elsewhere while the sheet is open isn't undone by closing it", () => {
    expect(r.preview.outsideKept).toBe(1500);
  });
});

test("Soft Shadows dimmed with a note for emission cones and lights walls don't block, live", () => {
  expect(r.coneDims).toBe(true);
  expect(r.wallsOffDims).toBe(true);
  expect(r.backOn).toBe(true);
});

test("a point light's Rotation greyed while its emission angle is a full circle, live", () => {
  if (r.rotation.exists) {
    expect(r.rotation.full).toBe(true);
    expect(r.rotation.cone).toBe(false);
    expect(r.rotation.back).toBe(true);
  }
});

test("Spotlight button: light becomes a source, target created, raised, sheet re-rendered", () => {
  expect(r.converted.role).toBe("source");
  expect(r.converted.target).toBe("target");
  expect(r.converted.elevation).toBeGreaterThanOrEqual(30);
  expect(r.converted.rerendered).toBe(true);
});

test("spotlight sheet: Light type, Name, the rows that apply, Light Appearance, then Spotlight, Soft Shadows, Bounce, Gobo, Macro last", () => {
  expect(r.spotSheet.active).toBe("spot");
  expect(r.spotSheet.soft).toBe(true);
  expect(r.spotSheet.order).toEqual(["G:x", "G:y", "G:elevation", "G:pn:follow", "G:walls", "F:Light Appearance", "S:pn:spot", "G:levels", "G:config.negative", "F:Tagger", "S:pn:shadows", "S:pn:bounce", "S:pn:macro"]);
});

test("beam fields", () => {
  for (const k of ["role", "targetId", "cone", "penumbra", "dropoff", "falloff", "range", "dim"]) {
    expect(r.spotSheet.beam, k).toContain(`flags.penumbra.spot.${k}`);
  }
});

test("fields a spotlight ignores are hidden", () => {
  expect(r.spotSheet.dimmed).toEqual(["config.angle", "config.attenuation", "config.bright", "config.dim", "rotation"]);
  expect(r.spotSheet.note).toMatch(/IgnoredBySpot/);
});

test("a spotlight's Soft Shadows don't dim for an emission angle (it's ignored)", () => {
  expect(r.spotSheet.coneIgnored).toBe(true);
});

test("sheet title and button follow the kind", () => {
  expect(r.spotSheet.title).toBe("SourceName Configuration");
  expect(r.spotSheet.button).toMatch(/UpdateButton/);
});

test("slider and number box linked both ways; the box saves (live); unit after them", () => {
  expect(r.readout.box).toBe("55");
  expect(r.readout.saved).toBe(55);
  expect(r.readout.slider).toBe("40");
  expect(r.readout.unit).toBe("°");
  expect(r.readout.sliderNamed).toBe(false);
});

test("Brightness row under Color Intensity drives core's Luminosity both ways, with no field of its own, never below 0; no Reset Advanced Options button", () => {
  expect(r.brightness.found).toBe(true);
  expect(r.brightness.afterAlpha).toBe(true);
  expect(r.brightness.named).toBe(false);
  expect(r.brightness.real).toBe("0.8");
  expect(r.brightness.follows).toBe("0.3");
  expect(r.brightness.min).toBe("0");
  expect(r.brightness.clamped).toBe("0");
  expect(r.brightness.resetGone).toBe(true);
});

test("dragging: this client only (no save), released: one save", () => {
  expect(r.drag.savedWhileDragging).toBe(0);
  expect(r.drag.local).toBe(3);
  expect(r.drag.rebuilt).toBeGreaterThanOrEqual(1);
  expect(r.drag.savedOnRelease).toBe(1);
  expect(r.drag.diff).toBe(false);
  expect(r.drag.value).toBe(3);
});

test("the form keeps role and target with the beam (safe for lights on the standalone module's flags)", () => {
  expect(r.spotForm.role).toBe("source");
  expect(r.spotForm.targetId).toBe(true);
  expect(r.spotForm.cone).toBe("55");
});

test("Directional button on a spotlight: spot flags null, target deleted, directional flags set", () => {
  expect(r.dirSheet.spotFlags).toBeNull();
  expect(r.dirSheet.targetDeleted).toBe(true);
  expect(r.dirSheet.dirFlags.altitude).toBe(45);
  expect(r.dirSheet.active).toBe("directional");
});

test("directional sheet: Light type, Directional (altitude, orbit, speed, day length; clock anchors kept), Soft Shadows", () => {
  expect(r.dirSheet.order).toEqual(["G:x", "G:y", "G:walls", "G:rotation", "F:Light Appearance", "S:pn:directional", "G:levels", "G:config.negative", "F:Tagger", "S:pn:shadows", "S:pn:bounce", "S:pn:macro"]);
  for (const k of ["altitude", "orbit", "speed", "dayLength", "epoch", "worldEpoch"]) {
    expect(r.dirSheet.fields, k).toContain(`flags.penumbra.directional.${k}`);
  }
});

test("Soft Shadows size is an angle for directional lights", () => {
  expect(r.dirSheet.softSizeUnit).toBe("°");
  expect(r.dirSheet.softSizeLabel).toMatch(/^AngularSize/);
});

test("directional: radius, angle, attenuation, elevation hidden; Rotation explained as its direction", () => {
  expect(r.dirSheet.dimmed).toEqual(["config.angle", "config.attenuation", "config.bright", "config.dim", "elevation"]);
  expect(r.dirSheet.rotationNote).toMatch(/RotationIsDirection/);
});

test("directional: Bounce section (Default = on for directional lights; no Customize: the look always shown, blank = the scene's / world's; saved live; Off dims the rest)", () => {
  const B = r.dirSheet.bounce;
  expect(B.mode).toBe("default");
  expect(B.modeLabel).toMatch(/on/i);
  expect(B.noCustomize).toBe(true);
  expect(B.lookOpen).toBe(true);
  expect(B.savedMode).toBe("off");
  expect(B.offDims).toBe(true);
  expect(B.spreadBlank).toBe(true);
  expect(B.fields).toEqual(["flags.penumbra.bounce.override", "flags.penumbra.bounce.mode", "flags.penumbra.bounce.dim", "flags.penumbra.bounce.strength", "flags.penumbra.bounce.spread"]);
});

test("directional: no All levels box of its own (core's Levels row: empty = every level)", () => {
  expect(r.dirSheet.allLevels).toBe(false);
});

test("number boxes end in a unit column (empty when there's no unit), so they line up", () => {
  expect(r.dirSheet.unitCols).toBe(true);
});

test("directional sheet title", () => {
  expect(r.dirSheet.title).toBe("Name Configuration");
});

test("orbit rows dim by mode (real time: speed on, day length dimmed)", () => {
  expect(r.dirSheet.orbitRows).toEqual([false, true]);
});

test("Point button: flags null, sheet back to core's (only Rotation greyed, as on any full-circle point light; no renames)", () => {
  expect(r.unconverted.flags).toBeNull();
  expect(r.unconverted.active).toBe("point");
  expect(r.unconverted.sections).toEqual(["pn:type", "pn:shadows", "pn:bounce", "pn:macro", "pn:gobo"]);
  expect(r.unconverted.dimmed).toBe("rotation");
  expect(r.unconverted.rotationNote).not.toMatch(/RotationIsDirection/);
  expect(r.unconverted.rotationNote).toMatch(/RotationNeedsCone/);
  expect(r.unconverted.title).toBe("Ambient Light Configuration");
  expect(r.unconverted.button).toBe("Update Light Source");
});

test("spotlight target: only name, position, elevation and its link to a token (the Linked To row, as other lights); no tabs", () => {
  expect(r.target.sections).toEqual([]);
  expect(r.target.followOptions).toEqual(["", "tok1"]);
  expect(r.target.followShown).toBe(true);
  expect(r.target.shownFields).toEqual(["name", "x", "y", "elevation", "levels"]);
  expect(r.target.nav).toBe(false);
  expect(r.target.otherTabs.every(v => !v)).toBe(true);
});

test("target title: kind, or left alone when it shows the light's numbered name", () => {
  expect(r.target.title).toBe("TargetName Configuration");
  expect(r.target.titleWithName).toBe("Ambient Light: TargetName (7)");
});

test("no longer a target: the rest of the sheet is back", () => {
  expect(r.target.restored).toBe(true);
});

test("compact off: same sections, core's own hints and spacing", () => {
  expect(r.plain.compact).toBe(false);
  expect(r.plain.nav).toBe(true);
  expect(r.plain.order).toEqual(["S:pn:type", "nav", "T:basic", "T:animation", "T:gobo", "T:advanced", "footer"]);
  expect(r.plain.hintShown).toBe(true);
});

test("Light snapping applies as soon as it's picked, back to the saved one when the window closes", () => {
  expect(r.settings.snapLive[1]).toBe("free");
  expect(r.settings.snapLive[2]).toBe(r.settings.snapLive[0]);
});

test("players: compact layout, no Penumbra sections", () => {
  expect(r.player.compact).toBe(true);
  expect(r.player.sections).toBe(0);
});

describe("gobo preview card", () => {
  test("gobo preview card: in the Gobo tab beside Image / Size / Offset / Rotation, bound, drawing the gobo where the light lands", () => {
    const G = r.goboCard;
    expect(G.card).toBe(true);
    expect(G.bound).toBe(true);
    expect(G.sideRows).toBe(true);
    expect(G.lit).toBeGreaterThan(50);
    expect(G.size).toMatch(/SizeTile/);
    expect(G.scale).toBeGreaterThan(0);
  });

  test("gobo preview card: a drag sets Offset (a quarter image), Snap puts it back on the middle, scroll doubles Scale X and Y (a Flat lamp's old Size 4 shown as 0.5: Scale 1 = 8 squares); Omni: a drag round the light turns it", () => {
    const G = r.goboCard;
    expect(Number(G.offX)).toBe(0.25);
    expect(Number(G.snapped[0])).toBe(0);
    expect(Number(G.snapped[1])).toBe(0);
    expect(Number(G.scaled[0])).toBe(1);
    expect(Number(G.scaled[1])).toBe(1);
    expect(Math.abs(Number(G.omniRot) - 90)).toBeLessThan(1e-6);
  });

  test("gobo: Image and Custom image in their own sub-group above Placement (kit 1.10.1); a Ripple tint row (kit 1.10.0)", () => {
    expect(r.goboCard.imageSub).toBe(true);
    expect(r.goboCard.rippleTint).toBe(true);
  });

  test("gobo Placement as the mural's (Fit, Tile, Scale, Offset, Rotation; no % rows); the turning point at the image's middle; while the light is dragged the card follows its drag copy", () => {
    const G = r.goboCard;
    expect(G.placeRows).toBe(true);
    expect(G.percent).toBe(false);
    expect(Math.abs(G.axis.x - 100)).toBeLessThan(1);
    expect(Math.abs(G.axis.y - 100)).toBeLessThan(1);
    expect(G.dragged).toBe(1500);
  });
});

describe("settings window", () => {
  test("settings window: one collapsible heading per feature, no Spot / Directional headings", () => {
    expect(r.settings.heads).toEqual(["General", "SoftShadows", "Bounce"]);
    expect(r.settings.bounceCollapsed).toBe(true);
  });

  test("settings window: Spotlights / Directional lights just above Light snapping; the bounce kinds as one row", () => {
    expect(r.settings.ids).toEqual(["core.x", "H:general", "penumbra.lightConfig.compact", "penumbra.spot.enabled", "penumbra.directional.enabled", "penumbra.lightConfig.dragSnap",
      "H:softShadows", "penumbra.softShadows.enabled", "penumbra.softShadows.lightSize", "H:bounce", "kinds", "penumbra.bounce.strength"]);
  });

  test("bounce kinds row: the three real tick boxes, kept as they were", () => {
    expect(r.settings.kinds).toBe(1);
    expect(r.settings.kindBoxes).toEqual([["directional", true, "Short"], ["spot", false, "Short"], ["point", true, "Short"]]);
  });

  test("right-click a setting: Reset to default (On); it sets the box", () => {
    expect(r.settings.rowMenuShown).toBe(true);
    expect(r.settings.rowMenu).toHaveLength(1);
    expect(r.settings.rowMenu[0]).toMatch(/ResetDefault On/);
    expect(r.settings.spotReset).toBe(true);
  });

  test("right-click a heading: the whole section back to defaults", () => {
    expect(r.settings.headMenu).toHaveLength(1);
    expect(r.settings.headMenu[0]).toMatch(/SectionDefault/);
    expect(r.settings.sectionReset).toEqual([true, false, "0.5"]);
  });
});

test("Game Settings: Penumbra's rows made compact by the kit", () => {
  expect(r.compactRow).toBe(true);
});

test("scene config: Bounce overrides in the darkness tab, once; blank = the world's (shown)", () => {
  const SC = r.sceneCfg;
  expect(SC.count).toBe(1);
  expect(SC.inTab).toBe("environment");
  expect(SC.point).toBe("on");
  expect(SC.dir).toBe("");
  expect(SC.dirWorld).toMatch(/World/);
  expect(SC.strength).toBe("0.7");
  expect(SC.spread).toBe("");
  expect(SC.spreadPh).toBe("0.5");
  expect(SC.fields).toEqual(["flags.penumbra.bounce.directional", "flags.penumbra.bounce.spot", "flags.penumbra.bounce.point", "flags.penumbra.bounce.tokens", "flags.penumbra.bounce.strength", "flags.penumbra.bounce.spread"]);
});

describe("presets and macro", () => {
  test("presets: a Preset row under Light type and the Macro slot in its own section, not form fields; the built-ins listed", () => {
    expect(r.presets.rows).toBe(true);
    expect(r.presets.named).toBe(false);
    for (const n of ["Candle", "Torch", "Campfire", "Magic glow", "Disco ball"]) expect(r.presets.options, n).toContain(n);
  });

  test("presets: choosing Torch applies Foundry's settings (radii in grid squares × 5 ft) and Penumbra's", () => {
    const A = r.presets.applied;
    expect(A.dim).toBe(40);
    expect(A.bright).toBe(20);
    expect(A.anim).toBe("torch");
    expect(A.color).toBe("#ff9b3d");
    expect(A.vol).toBe(true);
    expect(A.motes).toBe(0.5);
    expect(A.preset).toBe("Torch");
    expect(A.size).toBe(0.5);
  });

  test("presets: a light saved as your preset, in the Data folder file", () => {
    const S = r.presets.saved;
    expect(S.names).toEqual(["My torch"]);
    expect(S.dim).toBe(40);
    expect(S.kind).toBe("point");
    expect(S.file).toBe(true);
  });

  test("macro slot: a dropped macro is kept and run for this light", () => {
    const M = r.presets.macro;
    expect(M.flag).toBe("Macro.m1");
    expect(M.shown).toMatch(/My macro/);
    expect(M.ran).toBe("preset1");
  });
});

describe("field menu", () => {
  test("field menu: right-click a row; previous / default / preset resets offered, a built-in preset can't be updated, no world default for a core field", () => {
    const MN = r.menu;
    expect(MN.opened).toBe(true);
    expect(MN.written).toBe(55);
    expect(MN.prevOn).toBe(true);
    expect(MN.defaultOn).toBe(true);
    expect(MN.presetOn).toBe(true);
    expect(MN.updateOff).toBe(true);
    expect(MN.worldOff).toBe(true);
    expect(MN.info).toMatch(/FromLight/);
  });

  test("field menu: Reset to preset value puts the preset's value back (and writes it live)", () => {
    expect(r.menu.afterPreset.field).toBe("40");
    expect(r.menu.afterPreset.doc).toBe(40);
    expect(r.menu.afterPreset.closed).toBe(true);
  });

  test("field menu: with Preview off, Reset to previous value clears the red mark", () => {
    expect(r.menu.red).toBe(true);
    expect(r.menu.redAfter).toBe(false);
    expect(r.menu.fieldAfter).toBe("40");
  });

  test("field menu: Update preset with this value writes that field into your preset", () => {
    expect(r.menu.updateOn).toBe(true);
    expect(r.menu.presetDim).toBe(33);
  });

  test("field menu: a field with a world default resets to blank (the default), Set as world default writes the setting, copy / paste", () => {
    expect(r.menu.sizeDefault).toMatch(/ResetDefault/);
    expect(r.menu.worldSize).toBe(0.7);
    expect(r.menu.sizeBlank).toBe("");
    expect(r.menu.pasteOn).toBe(true);
    expect(r.menu.pasted).toBe("0.7");
  });

  test("field menu: right-click a section heading to reset the whole section", () => {
    expect(r.menu.section).toHaveLength(2);
  });
});
