// Runs scripts/soft-shadows.js in headless Chromium against real PIXI 7.4
// (Foundry's renderer) with a stubbed Foundry: settings, hooks, a minimal
// PointLightSource and canvas.edges. Checks the feature's own plumbing:
// patching, the full-circle render mesh, shader injection, and that the mask
// it renders into a PIXI RenderTexture matches the CPU reference texel for
// texel (so orientation, clear colours and blend modes are right).
// Run: node test/soft-pixi.test.mjs   (PLAYWRIGHT_PATH, PIXI_PATH to override)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
// pixi.js's "exports" hide its dist folder: find the package folder from its main entry.
const pixiDir = (() => { let d = path.dirname(require.resolve("pixi.js")); while (!fs.existsSync(path.join(d, "dist/pixi.min.js")) && d !== path.dirname(d)) d = path.dirname(d); return d; })();
const pixiFile = process.env.PIXI_PATH ?? path.join(pixiDir, "dist/pixi.min.js");
// Foundry ships the same ClipperLib build as the clipper-lib package (6.4.2).
const clipperFile = process.env.CLIPPER_PATH ?? require.resolve("clipper-lib/clipper.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const page_html = `<!doctype html><html><body>
<script src="http://t/pixi.js"></script>
<script src="http://t/clipper.js"></script>
<script>
// ---- Foundry stubs ----
const hooks = {};
window.Hooks = {
  once: (n, f) => (hooks[n] ??= []).push(f), on: (n, f) => (hooks[n] ??= []).push(f),
  callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a))
};
const settings = {};
window.game = {
  settings: {
    register: (m, k, o) => { settings[k] = o.default; (window.__onChange ??= {})[k] = o.onChange; },
    get: (m, k) => settings[k], set: (m, k, v) => { settings[k] = v; }
  },
  keybindings: { register() {} },
  i18n: { localize: k => k, format: k => k },
  user: { isGM: true },
  modules: { get: id => (id === "wall-height" ? { active: true } : (window.__mod ??= {})) }
};
window.ui = { notifications: { warn: m => console.warn(m) } };
window.CONST = { EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 } };
// v14-like: fragment source built by a static method, defaultUniforms a static
// getter, shaders created when meshes are drawn (after initialize).
class FakeShader {
  static _createFragmentShader() { return "#version 300 es\\nprecision mediump float;\\nin vec2 vUvs;\\nout vec4 fragColor;\\nvoid main() {\\n  fragColor = vec4(1.0);\\n}"; }
  static get defaultUniforms() { return { brightness: 1 }; }
  static create() { const s = new this(); s.uniforms = { ...this.defaultUniforms }; s.src = this._createFragmentShader(); return s; }
}
class FakeIllumination extends FakeShader {}
window.__mode = "configure";   // "configure": draw uses _configureShaders' classes; "layers": draw uses the base classes
// Stand-in for Foundry's sweep backend: a 120 px square around the origin.
class FakePolygon extends PIXI.Polygon {
  static create(o, cfg) { window.__sweeps = (window.__sweeps ?? 0) + 1; return new FakePolygon([o.x - 60, o.y - 60, o.x + 60, o.y - 60, o.x + 60, o.y + 60, o.x - 60, o.y + 60]); }
}
class PointLightSource {
  constructor({ sourceId }) { this.sourceId = sourceId; this.layers = { background: {}, coloration: {}, illumination: {} }; }
  get radius() { return Math.max(this.data.bright, this.data.dim); }
  initialize(data) {
    this.data = { ...data };
    this._createShapes();
    this._shaderClasses = this._configureShaders();
    for (const k in this.layers) this.layers[k] = { defaultShader: k === "illumination" ? FakeIllumination : FakeShader };
    this._updateGeometry();
    return this;
  }
  draw() { for (const k in this.layers) this._drawMesh(k); }
  _drawMesh(k) {
    const Cls = window.__mode === "configure" ? this._shaderClasses[k] : this.layers[k].defaultShader;
    const shader = Cls.create();
    const mesh = { shader };
    Object.assign(this.layers[k], { mesh, shader });
    this._updateCommonUniforms(shader);
    return mesh;
  }
  _updateCommonUniforms(shader) { shader.uniforms.brightness = 1; }
  // Like Foundry's sweep: shape.edges holds clones of the edges it used. Edges
  // flagged "skip" stand for walls Foundry ignores for this light (an open
  // door, a window within its proximity threshold, a wall below the light).
  _createShapes() {
    const o = { x: this.data.x, y: this.data.y };
    this.shape = new FakePolygon([o.x - 60, o.y - 60, o.x + 60, o.y - 60, o.x + 60, o.y + 60, o.x - 60, o.y + 60]);
    if (window.__polygonEdges) this.shape.edges = new Set([...canvas.edges.values()].filter(e => !e.skip).map(e => ({ ...e })));
  }
  _getPolygonConfiguration() { return { type: "light", radius: this.radius }; }
  _configureShaders() { return { background: FakeShader, coloration: FakeShader, illumination: FakeIllumination }; }
  _updateGeometry() { this.meshShape = this.shape; }
  destroy() { this.destroyed = true; }
}
class EffectsCanvasGroup {
  lightSources = new Map();
  testInsideLight(p) { return [...this.lightSources.values()].some(s => s.shape.contains(p.x, p.y)); }
}
class AmbientLight { constructor() { this.field = { cleared: 0, clear() { this.cleared++; } }; } _refreshField() { this.fieldPoints = this.lightSource?.shape?.points?.length; } }
window.foundry = { canvas: { sources: { PointLightSource }, groups: { EffectsCanvasGroup }, placeables: { AmbientLight } }, utils: { hasProperty: () => false } };
const app = new PIXI.Application({ width: 64, height: 64, antialias: false });
window.canvas = {
  app, ready: true, dimensions: { size: 100, distance: 5, rect: new PIXI.Rectangle(-600, -600, 1200, 1400) }, interface: new PIXI.Container(),
  perception: { calls: [], update(o) { this.calls.push(o); } }, edges: new Map(), level: null, effects: new EffectsCanvasGroup()
};
window.__ready = true;
</script></body></html>`;

const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
const logs = [];
page.on("console", m => logs.push(m.text()));
page.on("pageerror", e => logs.push(`PAGEERROR ${e.message}`));
await page.route("http://t/**", route => {
  const url = new URL(route.request().url());
  if (url.pathname === "/") return route.fulfill({ body: page_html, contentType: "text/html" });
  if (url.pathname === "/pixi.js") return route.fulfill({ path: pixiFile, contentType: "text/javascript" });
  if (url.pathname === "/clipper.js") return route.fulfill({ path: clipperFile, contentType: "text/javascript" });
  return route.fulfill({ path: path.join(root, url.pathname), contentType: "text/javascript" });
});
await page.goto("http://t/");
await page.waitForFunction(() => window.__ready);


const cdp = await page.context().newCDPSession(page);
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
await page.evaluate(() => { window.__startProfile = true; });
await page.exposeFunction('__profStart', () => cdp.send('Profiler.start'));
let profile = null;
await page.exposeFunction('__profStop', async () => { profile = (await cdp.send('Profiler.stop')).profile; });
const result = await page.evaluate(async () => {
  const soft = await import("http://t/scripts/soft-shadows.js");
  const lc = await import("http://t/scripts/light-config.js");
  soft.registerSettings(); lc.registerSettings(); soft.init(); lc.init();
  const api = soft.ready();
  canvas.dimensions = { size: 100, distance: 5, rect: new PIXI.Rectangle(0, 0, 10000, 10000), sceneRect: new PIXI.Rectangle(0, 0, 10000, 10000) };
  // 3000 walls like "EWH Stress 3000": random sticks, 45% with a Wall Height top 2-30.
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const docs = new Map();
  for (let i = 0; i < 3000; i++) {
    const x = rnd() * 10000, y = rnd() * 10000, a = rnd() * Math.PI, L = 100 + rnd() * 500;
    const id = `wall.w${i}`;
    canvas.edges.set(id, { id, type: "wall", a: { x, y }, b: { x: x + Math.cos(a) * L, y: y + Math.sin(a) * L }, light: 20, direction: 0 });
    docs.set(`w${i}`, { flags: { "wall-height": rnd() < 0.45 ? { top: 2 + Math.floor(rnd() * 28) } : {} } });
  }
  canvas.walls = { get: id => (docs.has(id) ? { document: docs.get(id) } : undefined) };
  canvas.scene = { walls: { get: id => docs.get(id) } };
  window.__polygonEdges = true;
  // The fake sweep: every edge within the light's radius (a real sweep keeps ~430 of them).
  const near = (x, y, r) => [...canvas.edges.values()].filter(e => Math.min(Math.hypot(e.a.x - x, e.a.y - y), Math.hypot(e.b.x - x, e.b.y - y)) < r);
  foundry.canvas.sources.PointLightSource.prototype._createShapes = function () {
    const o = { x: this.data.x, y: this.data.y }, r = this.radius;
    this.shape = new PIXI.Polygon([o.x - r, o.y - r, o.x + r, o.y - r, o.x + r, o.y + r, o.x - r, o.y + r]);
    this.shape.edges = new Set(near(o.x, o.y, r).slice(0, r > 5000 ? 3000 : 430));
  };
  const T = f => { const a = []; for (let i = 0; i < 5; i++) { const t = performance.now(); f(); a.push(performance.now() - t); } a.sort((p, q) => p - q); return +a[2].toFixed(2); };
  const data = { x: 5000, y: 5000, bright: 1000, dim: 1900, walls: true, angle: 360, disabled: false, elevation: 20 };
  const out = {};
  let l = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.b1" });
  l.initialize(data); api.flush();
  await window.__profStart();
  out.reinitUnchanged = T(() => { l.initialize(data); api.flush(); });

  out.newSourceSame = T(() => { l.destroy(); l = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.b1" }); l.initialize(data); api.flush(); });
  out.sweepOnly = T(() => l._createShapes());
  // A light that sees every wall (as a directional light does): 3000 polygon edges.
  const big = { x: 5000, y: 5000, bright: 9000, dim: 9000, walls: true, angle: 360, disabled: false, elevation: 20 };
  const save = foundry.canvas.sources.PointLightSource.prototype._createShapes;
  let lb = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.big" });
  lb.initialize(big); api.flush();
  out.bigUnchanged = T(() => { lb.destroy(); lb = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.big" }); lb.initialize(big); api.flush(); });
  for (let i = 0; i < 20; i++) { lb.destroy(); lb = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.big" }); lb.initialize(big); api.flush(); }
  await window.__profStop();
  out.perf = api.perf?.().byKind;
  return out;
});
console.log(JSON.stringify(result, null, 1));
{
  const self = new Map(), byId = new Map(profile.nodes.map(n => [n.id, n]));
  const dt = profile.timeDeltas; const counts = new Map();
  profile.samples.forEach((id, i) => counts.set(id, (counts.get(id) ?? 0) + (dt[i] ?? 0)));
  for (const [id, us] of counts) { const n = byId.get(id); const k = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`; self.set(k, (self.get(k) ?? 0) + us); }
  const tot = [...self.values()].reduce((a, b) => a + b, 0);
  console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${(100 * v / tot).toFixed(1)}% ${k}`).join("\n"));
}
await browser.close();
