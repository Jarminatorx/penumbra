// The page and the v14-style Ambient Light sheet the light sheet's render tests share.
import fs from "node:fs";
import path from "node:path";
import { collectLogs, newPage, root } from "./browser.mjs";

export const PAGE_HTML = `<!doctype html><html><head>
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
const settings = { performanceMode: 1 }, configs = new Map();
window.game = {
  settings: {
    register: (m, k, o) => { settings[k] = o.default; configs.set(m + "." + k, o); },
    get: (m, k) => settings[k], set: (m, k, v) => { settings[k] = v; },
    settings: configs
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
class AmbientLight { initializeLightSource() {} _getLightSourceData() { return {}; } _isLightSourceDisabled() { return false; } _getTooltipText() { return ""; } _refreshField() {} _onDragLeftMove() {} _onDragLeftDrop() {} }
class LightingLayer { getSnappedPoint(point) { return point; } }
class EffectsCanvasGroup { testInsideLight() { return false; } }
class CanvasVisibility { refreshVisibility() {} refresh() {} }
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
  canvas: { sources: { PointLightSource }, placeables: { AmbientLight }, groups: { EffectsCanvasGroup, CanvasVisibility }, layers: { LightingLayer } },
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
export const SHEET = `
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

/** A page at http://t/ with the stubs above, serving the repo's files; resolves once the stubs are in. */
export async function openSheetPage(browser, options) {
  const page = await newPage(browser, options);
  const logs = collectLogs(page);
  await page.route("http://t/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ body: PAGE_HTML, contentType: "text/html" });
    const type = url.pathname.endsWith(".css") ? "text/css" : url.pathname.endsWith(".svg") ? "image/svg+xml" : "text/javascript";
    const file = path.join(root, url.pathname);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ path: file, contentType: type });
  });
  await page.goto("http://t/");
  await page.waitForFunction(() => window.__ready);
  return { page, logs };
}
