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

const result = await page.evaluate(async () => {
  const geo = await import("http://t/scripts/soft-geometry.js");
  const soft = await import("http://t/scripts/soft-shadows.js");
  const lc = await import("http://t/scripts/light-config.js");
  soft.registerSettings();
  lc.registerSettings();
  soft.init();
  lc.init();
  const api = window.__api = soft.ready();
  const flush = () => api.flush();

  // Scene: a closed room with a pillar and a gap-free wall, plus a limited wall.
  const walls = [
    [-400, -400, 400, -400], [400, -400, 400, 400], [400, 400, -400, 400], [-400, 400, -400, -400],
    [-60, -200, 60, -200], [60, -200, 60, -120], [60, -120, -60, -120], [-60, -120, -60, -200],
    [150, 0, 300, 50]
  ];
  walls.forEach(([ax, ay, bx, by], i) => canvas.edges.set(`w${i}`, {
    id: `w${i}`, type: "wall", a: { x: ax, y: ay }, b: { x: bx, y: by }, light: i === 8 ? 10 : 20, direction: 0
  }));
  // A wall just below the light that Foundry ignores for it (e.g. a window).
  canvas.edges.set("win", { id: "win", type: "wall", a: { x: -100, y: 130 }, b: { x: 140, y: 130 }, light: 30, direction: 0, skip: true });
  window.__polygonEdges = true;
  const out = {};
  out.settingKeys = Object.keys(game.settings.get ? {} : {});
  // Mode "layers": the draw ignores _configureShaders, so the draw-time swap must kick in.
  window.__mode = "layers";
  const other = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.other" });
  other.initialize({ x: 0, y: 0, bright: 100, dim: 200, walls: true, angle: 360, disabled: false });
  other.draw();
  flush();
  out.layersMode = Object.values(other.layers).map(l => [l.shader.uniforms.penumbraEnabled, l.mesh.shader === l.shader, l.shader.uniforms.penumbraMask instanceof PIXI.RenderTexture, l.shader.src.includes("fragColor *= penumbraVisibility(vUvs)")].join(","));
  other.destroy();

  window.__mode = "configure";
  const src = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.test" });
  src.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false });
  src.draw();
  flush();
  canvas.effects.lightSources.set(src.sourceId, src);
  // Lit shape: wider than the hard polygon, inside the light's circle; detection still hard.
  {
    const d = api.diagnose(src);
    out.shape = { info: d?.shape, hard: d?.hardPoints, shape: d?.shapePoints, areas: d?.areas, sweeps: window.__sweeps };
    out.shapeIsCircle = src.shape.points.length === 192 && src.shape instanceof FakePolygon && src.shape.edges?.size > 0
      && src.shape.contains(20, 540) && !src.shape.contains(20, 560);
    out.detectPenumbra = canvas.effects.testInsideLight({ x: 90, y: 100 });   // inside the bulb's reach
    out.detectFar = canvas.effects.testInsideLight({ x: 20, y: 350 });       // in range, outside the reach
    out.restored = src.shape.points.length === 192;
    const al = new foundry.canvas.placeables.AmbientLight(); al.lightSource = src; al._refreshField();
    game.settings.set("penumbra", "general.brightnessAt", 0.25);
    for (const l of Object.values(src.layers)) src._updateCommonUniforms(l.shader);
    out.curve = Object.fromEntries(Object.entries(src.layers).map(([k, l]) => [k, [1 - l.shader.uniforms.penumbraLevelCut, 1 - l.shader.uniforms.penumbraTintCut]]));
    game.settings.set("penumbra", "general.brightnessAt", 1);
    for (const l of Object.values(src.layers)) src._updateCommonUniforms(l.shader);
    out.curveCore = Object.values(src.layers).every(l => l.shader.uniforms.penumbraLevelCut === 0 && l.shader.uniforms.penumbraTintCut === 0);
    const unselectedCleared = al.field.cleared;
    al.controlled = true; al._refreshField();
    out.outline = { points: al.fieldPoints, restored: src.shape.points.length === 192, unselectedCleared, selectedKept: al.field.cleared === unselectedCleared };
  }
  // A later uniform refresh must keep the mask on.
  src._updateCommonUniforms(src.layers.illumination.shader);

  out.meshIsLitShape = src.meshShape === src.shape;
  const u = src.layers.illumination.shader.uniforms;
  out.enabled = u.penumbraEnabled;
  out.allLayers = Object.values(src.layers).every(l => l.shader.uniforms.penumbraEnabled >= 1 && l.shader.uniforms.penumbraMask === u.penumbraMask);
  out.derivedName = src.layers.illumination.shader.constructor.name;
  out.injected = src.layers.illumination.shader.src.includes("fragColor *= penumbraVisibility(vUvs)");
  const rt = u.penumbraMask;
  out.maskIsRT = rt instanceof PIXI.RenderTexture;
  // Read the mask back, top row first (as displayed).
  const px = canvas.app.renderer.extract.pixels(rt);
  const N = rt.width, NH = rt.height;
  const r = 450, rect = api.maskRect(src);
  const segs = walls.map(([ax, ay, bx, by], i) => ({ ax, ay, bx, by, weight: i === 8 ? 0.5 : 1, oneWay: 0 }));
  const graph = geo.buildWallGraph(segs);
  const loc = geo.locateLight(graph, 20, 100);
  const light = { x: 20, y: 100, r: 25, range: 450 };
  let sum = 0, big = 0, n = 0, max = 0;
  for (let j = 0; j < NH; j++) for (let i = 0; i < N; i++) {
    const x = rect[0] + (i + 0.5) / N * rect[2], y = rect[1] + (j + 0.5) / NH * rect[3];
    if (Math.hypot(x - 20, y - 100) > r) continue;
    const o = (j * N + i) * 4;
    const gpu = geo.combineMask(px[o] / 255, px[o + 1] / 255);
    const cpu = geo.maskVisibility(graph, light, loc, x, y);
    const e = Math.abs(gpu - cpu);
    n++; sum += e; max = Math.max(max, e); if (e > 0.05) big++;
  }
  out.mask = { N, mean: sum / n, max, bigFrac: big / n, face: loc.face };
  // A spot check of orientation: the pillar's shadow is above the light (smaller y).
  const at = (x, y) => { const i = Math.floor((x - rect[0]) / rect[2] * N), j = Math.floor((y - rect[1]) / rect[3] * NH); return px[(j * N + i) * 4] / 255; };
  out.shadowAbovePillar = at(0, -300);
  out.belowWindowLit = at(20, 250);
  out.edgesFrom = api.diagnose(src).edgesFrom;
  out.litBelowLight = at(20, 300);
  out.outsideRoom = at(20, 450 - 5) ;
  // Finite shadows: a 10 ft wall (Wall Height flags) under a light at 20 ft.
  // Wall Height drops it from Foundry's sweep (skip: true here), so the module
  // must bring it back with its height. 20 px per ft: light z 400 px, wall top
  // 200 px, wall 100 px from the light → shadow 100·200/(400 − 200) = 100 px.
  {
    // Exactly the v14 wall seen in the user's world: edge id "wall.<id>", no
    // `object`, heights in flags["wall-height"]; Wall Height's getWallBounds
    // reads those flags (its getSourceElevationBounds, meant for tokens and
    // Levels, returns nulls for a wall and is no longer asked).
    const lowDoc = { flags: { "wall-height": { top: 10, bottom: 0 }, tagger: {} } };
    canvas.walls = { get: id => (id === "lowW" ? { document: lowDoc } : undefined) };
    window.WallHeight = { getSourceElevationBounds: () => ({ top: null, bottom: null }), getWallBounds: w => ({ top: (w.document ?? w).flags["wall-height"]?.top ?? Infinity, bottom: (w.document ?? w).flags["wall-height"]?.bottom ?? -Infinity }) };
    canvas.edges.set("wall.lowW", { id: "wall.lowW", type: "wall", a: { x: -60, y: 200 }, b: { x: 100, y: 200 }, light: 20, direction: 0, skip: true });
    const hl = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.high" });
    hl.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 20 });
    api.flush();
    const mrt = api.maskFor(hl), M = mrt.width, MH = mrt.height, mp = canvas.app.renderer.extract.pixels(mrt);
    const mrect = api.maskRect(hl);
    const occ = (x, y) => mp[(Math.floor((y - mrect[1]) / mrect[3] * MH) * M + Math.floor((x - mrect[0]) / mrect[2] * M)) * 4] / 255;
    const dg = api.diagnose(hl);
    out.finite = { near: occ(20, 240), mid: occ(20, 280), beyond: occ(20, 330), heights: dg.heights, wall: dg.walls?.find(w => w.id === "wall.lowW") };
    // 0.53.3: what counts as lit (the detect shape) leaves the short shadow out too, as directional lights do.
    { const det = soft._test.stateOf(hl)?.detectShape; out.finite.rules = det ? (() => { const T = soft._test, test = T.lowShadowTest(hl), lw = T.stateOf(hl).lowWalls; return { walls: lw?.walls?.length, top: lw?.walls?.[0]?.top, H: lw?.H, shadow: T.lowWallHides(test, 20, 250), end: T.lowWallHides(test, 20, 310), before: T.lowWallHides(test, 20, 150), wrapped: det !== T.stateOf(hl).hardShape }; })() : null; }
    hl.destroy();
    // The same wall with no height of its own: infinite by default; with a
    // default wall height of 10 ft, the same finite shadow.
    delete lowDoc.flags["wall-height"];
    Hooks.callAll("updateWall");   // as Foundry does on a wall change (0.53.9: wall bounds are kept until one)
    canvas.edges.get("wall.lowW").skip = false;   // a full-height wall: in Foundry's own sweep
    const run = h => {
      game.settings.set("penumbra", "softShadows.wallHeight", h);
      const l = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.high2" });
      l.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 20 });
      api.flush();
      const rt2 = api.maskFor(l), px2 = canvas.app.renderer.extract.pixels(rt2);
      const o = (x, y) => px2[(Math.floor((y - mrect[1]) / mrect[3] * MH) * M + Math.floor((x - mrect[0]) / mrect[2] * M)) * 4] / 255;
      const r = { near: o(20, 240), beyond: o(20, 330), wall: api.diagnose(l).walls?.find(w => w.id === "wall.lowW") };
      l.destroy();
      return r;
    };
    out.defaultHeight = { off: run(0), ten: run(10) };
    // 0.53.8: the same light, the setting changed (its onChange): its shadows are drawn again with the new height.
    {
      game.settings.set("penumbra", "softShadows.wallHeight", 0);
      const l = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.same" });
      const data = { x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 20 };
      l.initialize(data); api.flush();
      const o = (x, y) => { const rt = api.maskFor(l), px = canvas.app.renderer.extract.pixels(rt); return px[(Math.floor((y - mrect[1]) / mrect[3] * MH) * M + Math.floor((x - mrect[0]) / mrect[2] * M)) * 4] / 255; };
      const before = o(20, 330);
      game.settings.set("penumbra", "softShadows.wallHeight", 10);
      window.__onChange?.["softShadows.wallHeight"]?.(10);
      l.initialize(data); api.flush();
      const after = o(20, 330);
      game.settings.set("penumbra", "softShadows.wallHeight", 0);
      l.destroy();
      out.sameLight = { before, after };
    }
    // 0.53.2: a light rebuilt (Wall Height rebuilds every light on a token change) shows its old mask until its own
    // is drawn: a new, blank one read as lit everywhere for a frame (a flash; the fog recorded shadowed floor as explored).
    {
      game.settings.set("penumbra", "softShadows.wallHeight", 0);
      const mk = preview => { const l = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.rebuilt" }); if (preview) l.isPreview = true; l.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 20 }); return l; };
      const at = (l, x, y) => { const rt = api.maskFor(l), rc = api.maskRect(l); if (!rt || rt.destroyed || !rc) return null; const px = canvas.app.renderer.extract.pixels(rt); return px[(Math.floor((y - rc[1]) / rc[3] * rt.height) * rt.width + Math.floor((x - rc[0]) / rc[2] * rt.width)) * 4] / 255; };
      const a = mk(); api.flush();
      const rtA = api.maskFor(a), before = at(a, 20, 330);
      a.destroy();
      const b = mk();
      const same = api.maskFor(b) === rtA, kept = at(b, 20, 330);
      api.flush();
      const after = at(b, 20, 330);
      b.destroy();
      const p = mk(true), preview = api.maskFor(p) !== rtA; p.destroy();
      out.handover = { same, alive: !rtA.destroyed || !same, before, kept, after, preview };
    }
    game.settings.set("penumbra", "softShadows.wallHeight", 0);
    canvas.edges.delete("wall.lowW");
    delete canvas.walls;
    delete window.WallHeight;
    api.flush();
  }
  // Wall Height on v14: heights through its getWallBounds (as Enhanced Wall Height reads them).
  // A hanging wall 8 → 33 ft, 100 px from a 20 ft light: light passes under
  // it out to 100·160/(400 − 160) ≈ 67 px, then shadow.
  {
    // Like the real one (v14): takes the Wall placeable and reads arg.document.
    window.WallHeight = { getWallBounds: w => (w.document ?? w).__bounds ?? { bottom: -Infinity, top: Infinity } };
    // v14 edge: id "wall.<id>", no `object`; the Wall is found through canvas.walls.
    const hangDoc = { flags: {}, __bounds: { bottom: 8, top: 33 } };
    canvas.walls = { get: id => (id === "hangW" ? { document: hangDoc } : undefined) };
    canvas.edges.set("wall.hangW", { id: "wall.hangW", type: "wall", a: { x: -60, y: 200 }, b: { x: 100, y: 200 }, light: 20, direction: 0 });
    const hl = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.hang" });
    hl.object = { document: { documentName: "AmbientLight", uuid: "Scene.s.AmbientLight.hang", elevation: 20, flags: {} } };
    hl.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 0 });
    api.flush();
    const mrt = api.maskFor(hl), M = mrt.width, MH = mrt.height, mp = canvas.app.renderer.extract.pixels(mrt);
    const mrect = api.maskRect(hl);
    const occ = (x, y) => mp[(Math.floor((y - mrect[1]) / mrect[3] * MH) * M + Math.floor((x - mrect[0]) / mrect[2] * M)) * 4] / 255;
    const d = api.diagnose(hl);
    out.hang = { under: occ(20, 215), beyond: occ(20, 330), z: d.heights?.z, wall: d.walls?.find(w => w.id === "wall.hangW") };
    hl.destroy();
    canvas.edges.delete("wall.hangW");
    delete canvas.walls;
    delete window.WallHeight;
    api.flush();
  }
  // Token light: the bulb sits at the top of the token (1×1 on a 5 ft grid =
  // 5 ft = 100 px). A 2 ft wall (40 px) 100 px away: shadow 100·40/60 ≈ 67 px.
  {
    canvas.edges.set("low2", { id: "low2", type: "wall", a: { x: -60, y: 200 }, b: { x: 100, y: 200 }, light: 20, direction: 0,
      object: { document: { flags: { "wall-height": { top: 2 } } } } });   // flags path (Wall Height ≤ v13)
    const tok = new foundry.canvas.sources.PointLightSource({ sourceId: "Token.t1" });
    tok.object = { document: { documentName: "Token", uuid: "Scene.s.Token.t1", elevation: 0, width: 1, height: 1, flags: {} } };
    tok.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 0 });
    api.flush();
    const mrt = api.maskFor(tok), M = mrt.width, MH = mrt.height, mp = canvas.app.renderer.extract.pixels(mrt);
    const mrect = api.maskRect(tok);
    const occ = (x, y) => mp[(Math.floor((y - mrect[1]) / mrect[3] * MH) * M + Math.floor((x - mrect[0]) / mrect[2] * M)) * 4] / 255;
    const d = api.diagnose(tok);
    out.token = { near: occ(20, 230), beyond: occ(20, 300), heights: d.heights, wall: d.walls?.find(w => w.id === "low2") };
    // Sheet: the Penumbra section appears in the token's Light tab and previews live.
    const form = document.createElement("form");
    form.innerHTML = '<section class="tab" data-tab="light"></section><footer></footer>';
    document.body.appendChild(form);
    Hooks.callAll("renderTokenConfig", { document: tok.object.document }, form);
    const sel = form.querySelector('.tab[data-tab="light"] select[name="flags.penumbra.shadows.mode"]');
    out.sheet = { section: !!sel, before: api.config(tok).on };
    sel.value = "off";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    out.sheet.previewOff = api.config(tok).on === false;
    out.sheet.dimmedWhenOff = form.querySelectorAll(".pn-needs-on.pn-na").length === 1;
    out.sheet.noDarkness = !form.querySelector('[name="flags.penumbra.shadows.darkness"]');
    const size = form.querySelector('input[name="flags.penumbra.shadows.bulb"]');
    sel.value = "on"; size.value = "3";
    size.dispatchEvent(new Event("input", { bubbles: true }));
    out.sheet.previewSize = api.config(tok).size;
    // Shadow Tint (0.52.0): previewed from the sheet, black or junk is none.
    const tintEl = form.querySelector('[name="flags.penumbra.shadows.tint"]');
    out.sheet.tintField = !!tintEl;
    tintEl.value = "#336699"; tintEl.dispatchEvent(new Event("input", { bubbles: true }));
    out.sheet.tintPreview = api.config(tok).tint;
    tintEl.value = "#000000"; tintEl.dispatchEvent(new Event("input", { bubbles: true }));
    out.sheet.tintBlack = api.config(tok).tint;
    Hooks.callAll("closeTokenConfig", { document: tok.object.document });
    out.sheet.afterClose = api.config(tok);
    // The standalone module's per-light flags are still read until migrated.
    tok.object.document.flags = { "penumbra-soft-shadows": { shadows: { mode: "on", size: 2, darkness: 0.5 } } };
    out.sheet.legacy = api.config(tok);
    tok.object.document.flags.penumbra = { shadows: { mode: "off" } };
    out.sheet.ownWins = api.config(tok);
    tok.object.document.flags.penumbra = { shadows: { bulb: 1 } };
    out.sheet.bulbDiameter = api.config(tok).size;
    tok.object.document.flags.penumbra = { shadows: { size: 1 } };
    out.sheet.oldRadius = api.config(tok).size;
    tok.destroy();
    canvas.edges.delete("low2");
    api.flush();
  }
  // Mask drawing: deferred to the ticker (not inside initialize), and leaves
  // whatever render target was bound as it found it.
  {
    const renderer = canvas.app.renderer;
    src.initialize({ x: 21, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false });
    out.deferred = api.diagnose(src).pendingDraws === 1;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.tickerDrew = api.diagnose(src).pendingDraws === 0;
    const probe = PIXI.RenderTexture.create({ width: 4, height: 4 });
    src.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false });
    flush();
    // The same light again, nothing changed: its drawn mask is kept (no draw queued).
    src.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false });
    out.unchangedKept = api.diagnose(src).pendingDraws === 0;
    src.initialize({ x: 22, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false });
    renderer.renderTexture.bind(probe);
    flush();
    out.rtRestored = renderer.renderTexture.current === probe;
    renderer.renderTexture.bind(null);
  }
  // Visualize (per light): its hard shape, detection shape and bulb drawn on the interface.
  {
    const shared = await import("http://t/scripts/shared.js");
    window.game.user ??= {}; window.game.user.isGM = true;
    src.object = { document: { id: "V1", x: 20, y: 100, flags: {} } };
    const before = canvas.interface.children.length;
    shared.setVisualized("V1", true);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const added = canvas.interface.children.length - before;
    const gfx = canvas.interface.children.at(-1)?.children?.[0];
    out.viz = { added, drawn: (gfx?.geometry?.graphicsData?.length ?? 0) };
    shared.setVisualized("V1", false);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.viz.cleared = canvas.interface.children.length === before;
    delete src.object;
  }
  // Live preview: a settings form edit applies before Save; closing drops it.
  {
    const form = document.createElement("form");
    form.innerHTML = '<input type="range" name="penumbra.softShadows.bulbSize" min="0" max="2" step="0.05" value="0.25"><input type="checkbox" name="penumbra.softShadows.debug">';
    document.body.appendChild(form);
    Hooks.callAll("renderSettingsConfig", {}, form);
    const n0 = canvas.perception.calls.length;
    const range = form.querySelector("input[type=range]");
    range.value = "1.5";
    range.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.previewValue = api.diagnose(src).preview.bulbSize;
    out.previewRefreshed = canvas.perception.calls.slice(n0).some(c => c.initializeLighting);
    Hooks.callAll("closeSettingsConfig", {});
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.previewCleared = !("bulbSize" in api.diagnose(src).preview);
  }
  // Bulb rings: a dotted circle at each point light's bulb size, on the interface layer (Lighting layer active).
  {
    const light = new PIXI.Container();
    light.document = { documentName: "AmbientLight", id: "ring", uuid: "Scene.s.AmbientLight.ring", flags: {}, x: 20, y: 100 };
    light.lightSource = src;
    const keepObj = src.object;
    src.object = light;
    const keep = { iface: canvas.interface, lighting: canvas.lighting, gm: game.user };
    canvas.interface = new PIXI.Container();
    canvas.lighting = { active: true, placeables: [light] };
    game.user = { isGM: true };
    Hooks.callAll("refreshAmbientLight", light);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const g = canvas.interface.children.find(c => c instanceof PIXI.Graphics);
    const b = g?.getLocalBounds();
    out.ring = { drawn: !!g && g.visible && g.geometry.graphicsData.length > 0, w: b?.width ?? 0, cx: b ? b.x + b.width / 2 : null, size: game.settings.get("penumbra", "softShadows.bulbSize") / 2 };
    // 0.38: faint (×0.3) unless selected; a dragged light's ring on its drag copy; spotlights and directional lights too.
    {
      const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const peak = () => Math.max(0, ...g.geometry.graphicsData.map(d => d.lineStyle?.alpha ?? 0));
      const box = () => { const bb = g.getLocalBounds(); return { w: +bb.width.toFixed(1), cx: +(bb.x + bb.width / 2).toFixed(1), n: g.geometry.graphicsData.length }; };
      out.ring.unselected = +peak().toFixed(3);
      light.controlled = true; Hooks.callAll("controlAmbientLight", light, true); await frames();
      out.ring.selected = +peak().toFixed(3);
      const copy = new PIXI.Container();
      copy.document = { ...light.document, x: 220 }; copy.isPreview = true;
      canvas.lighting.preview = { children: [copy] };
      Hooks.callAll("refreshAmbientLight", copy); await frames();
      out.ring.drag = { ...box(), peak: +peak().toFixed(3) };
      delete canvas.lighting.preview; light.controlled = false;
      light.document.flags = { penumbra: { spot: { role: "source" }, shadows: { bulb: 1 } } };
      Hooks.callAll("refreshAmbientLight", light); await frames();
      out.ring.spot = box();
      // 0.50.12: a spotlight's outline (its shape, shadows cut in) while its lamp or its target is selected.
      {
        const target = { document: { id: "tgt", documentName: "AmbientLight", flags: { penumbra: { spot: { role: "target" } } } }, controlled: false };
        light.document.flags = { penumbra: { spot: { role: "source", targetId: "tgt" }, shadows: { bulb: 1 } } };
        canvas.lighting.placeables = [light, target];
        const n = () => soft.spotOutlines(canvas.lighting).length;
        const none = n();
        target.controlled = true; const viaTarget = soft.spotOutlines(canvas.lighting);
        target.controlled = false; light.controlled = true; const viaLamp = n();
        light.controlled = false;
        canvas.lighting.preview = { children: [{ document: { id: "tgt" } }] }; const viaDrag = n();
        delete canvas.lighting.preview;
        canvas.lighting.placeables = [light];
        out.ring.spotOutline = { none, viaTarget: viaTarget.length, pts: viaTarget[0]?.length ?? 0, viaLamp, viaDrag };
      }
      light.document.flags = { penumbra: { directional: { altitude: 45 }, shadows: { size: 2 } } };
      Hooks.callAll("refreshAmbientLight", light); await frames();
      out.ring.directional = box();
      light.document.flags = { penumbra: { spot: { role: "target" } } };
      Hooks.callAll("refreshAmbientLight", light); await frames();
      out.ring.target = box().n;
      light.document.flags = {};
      Hooks.callAll("refreshAmbientLight", light); await frames();
    }
    // Switched off (hidden), with no source: the ring stays, at the same size.
    light.lightSource = null; light.document.hidden = true; light.document.config = { bright: 0, dim: 30 };
    Hooks.callAll("refreshAmbientLight", light);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    { const b2 = g.getLocalBounds(); out.ring.whenOff = g.geometry.graphicsData.length > 0 ? b2.width : 0; }
    light.lightSource = src; delete light.document.hidden;
    light.document.flags = { penumbra: { shadows: { mode: "off" } } };
    Hooks.callAll("refreshAmbientLight", light);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.ring.goneWhenOff = g.geometry.graphicsData.length === 0;
    canvas.lighting.active = false;
    Hooks.callAll("deactivateLightingLayer");
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.ring.hiddenOffLayer = !g.visible;
    canvas.interface = keep.iface; canvas.lighting = keep.lighting; game.user = keep.gm;
    src.object = keepObj;
  }
  // Penumbra's own light types go through the hook (softHooks.finishShapes)
  // and the protocol: a spotlight-like source clipped to a pool, with its own
  // potential; a directional-like source with a bulb far away.
  {
    const { softHooks } = await import("http://t/scripts/shared.js");
    out.hook = typeof softHooks.finishShapes === "function";
    const Base = foundry.canvas.sources.PointLightSource;
    // Pool: the box x ∈ [-150, 150], y ∈ [0, 400] (around a light at (0, 200)).
    const clipBox = flat => { const out = []; for (let i = 0; i < flat.length; i += 2) out.push(Math.max(-150, Math.min(150, flat[i])), Math.max(0, Math.min(400, flat[i + 1]))); return out; };
    class SpotLike extends Base {
      static penumbraFinishesShapes = true;
      static penumbraPotential = { key: "test", glsl: "uniform float uTest;\nfloat penumbraPotential(vec2 uv) { if (length(uv * 2.0 - 1.0) > 1.0) return -1.0; if (uv.y < 0.3) return 0.0; return uTest; }\n", uniforms: { uTest: 0 } };
      _createShapes() { super._createShapes(); this.shape.points = clipBox(this.shape.points); softHooks.finishShapes?.(this); }
      _penumbraClipShape(flat) { return clipBox(flat); }
      _penumbraSoftSpec(base) { return { heights: { ...base.heights, z: 30, floor: 10, on: true } }; }
      _penumbraPotentialUniforms() { return { uTest: 0.5 }; }
    }
    const sp = new SpotLike({ sourceId: "AmbientLight.spotlike" });
    sp.initialize({ x: 0, y: 200, bright: 300, dim: 300, walls: true, angle: 360, disabled: false });
    sp.draw();
    api.flush();
    const d = api.diagnose(sp);
    const P = sp.shape.points;
    let inBox = true;
    for (let i = 0; i < P.length; i += 2) if (P[i] < -150.01 || P[i] > 150.01 || P[i + 1] < -0.01 || P[i + 1] > 400.01) inBox = false;
    out.spotLike = { softened: d.softened, masked: !!api.maskFor(sp), shaders: Object.values(sp.layers).every(l => l.shader.uniforms.penumbraEnabled >= 1),
      litInPool: inBox && P.length > 8, detectInPool: d.areas.detect > 0 && d.areas.detect <= 300 * 400 + 1, heights: d.spec?.heights };
    canvas.effects.lightSources.clear();
    sp.destroy();

    // Directional-like: bulb 1e5 px away towards 200° (west-north-west), 1° disc;
    // mask over [-400, -300, 800, 600]; walls: a pillar and a lone wall.
    const saved = new Map(canvas.edges);
    canvas.edges.clear();
    const dirWalls = [];
    for (let i = 0; i < 16; i++) { const t0 = 2 * Math.PI * i / 16, t1 = 2 * Math.PI * (i + 1) / 16; dirWalls.push([-100 + 40 * Math.cos(t0), 40 * Math.sin(t0), -100 + 40 * Math.cos(t1), 40 * Math.sin(t1)]); }
    dirWalls.push([100, -150, 200, -50]);
    dirWalls.forEach(([ax, ay, bx, by], i) => canvas.edges.set(`d${i}`, { id: `d${i}`, type: "wall", a: { x: ax, y: ay }, b: { x: bx, y: by }, light: 20, direction: 0 }));
    const D = 1e5, t = 200 * Math.PI / 180, R = D * Math.tan(Math.PI / 180);
    const far = { x: D * Math.cos(t), y: D * Math.sin(t), r: R, range: D + 2000 };
    let follow = false;
    const rectD = [-400, -300, 800, 600];
    class DirLike extends Base {
      static penumbraFinishesShapes = true;
      static penumbraSizeUnit = "deg";
      static penumbraPotential = { key: "flat", glsl: "float penumbraPotential(vec2 uv) { return 1.0; }\n", uniforms: {} };
      _createShapes() { super._createShapes(); softHooks.finishShapes?.(this); }
      _penumbraSoftSpec() {
        return { x: far.x, y: far.y, bulb: R, range: far.range, heights: { z: null, floor: 0 }, rect: rectD, maxTexels: 400,
          lit: [-400, -300, 400, -300, 400, 300, -400, 300], detect: "hard", hull: true, skipBounds: true, followView: follow };
      }
    }
    soft._test.settleEdges();   // the walls set up so far are the scene's static walls
    const dl = new DirLike({ sourceId: "AmbientLight.dirlike" });
    // The source itself sits upstream with a radius covering the mask rect (like the real one in the padding).
    dl.initialize({ x: -1200, y: -300, bright: 2000, dim: 2000, walls: true, angle: 360, disabled: false });
    dl.draw();
    api.flush();
    const mrt = api.maskFor(dl), mr = api.maskRect(dl);
    const mp = canvas.app.renderer.extract.pixels(mrt);
    const segs = dirWalls.map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
    const g = geo.buildWallGraph(segs), loc = geo.locateLight(g, far.x, far.y);
    let sum = 0, big = 0, n = 0;
    for (let j = 0; j < mrt.height; j += 2) for (let i = 0; i < mrt.width; i += 2) {
      const x = mr[0] + (i + 0.5) / mrt.width * mr[2], y = mr[1] + (j + 0.5) / mrt.height * mr[3];
      const o = (j * mrt.width + i) * 4;
      const e = Math.abs(geo.combineMask(mp[o] / 255, mp[o + 1] / 255) - geo.maskVisibility(g, far, loc, x, y));
      sum += e; n++; if (e > 0.05) big++;
    }
    const dd = api.diagnose(dl);
    const ill = dl.layers.illumination.shader.uniforms;
    out.dirLike = {
      size: [mrt.width, mrt.height], mean: sum / n, bigFrac: big / n,
      lit: dl.shape.points.length === 8, detectHard: dd.areas.detect === dd.areas.hard,
      // The light's own shaders map their vUvs (its 4000 px square at (-3200, -2300)) to the mask rect.
      rect: [...ill.penumbraRect].map(v => +v.toFixed(4)), expectRect: [(mr[0] + 3200) / 4000, (mr[1] + 2300) / 4000, mr[2] / 4000, mr[3] / 4000].map(v => +v.toFixed(4)), maskRect: mr,
      // Shadow of the pillar lies east-south-east of it (the light comes from west-north-west).
      shadowEast: (() => { const x = 150, y = 70, i = Math.floor((x - mr[0]) / mr[2] * mrt.width), j = Math.floor((y - mr[1]) / mr[3] * mrt.height); return mp[(j * mrt.width + i) * 4] / 255; })(),
      litWest: (() => { const x = -300, y = -30, i = Math.floor((x - mr[0]) / mr[2] * mrt.width), j = Math.floor((y - mr[1]) / mr[3] * mrt.height); return mp[(j * mrt.width + i) * 4] / 255; })()
    };
    // followView: the mask covers only what's in view (+ margin) at screen density,
    // and is redrawn when a pan leaves it; still matches the CPU reference.
    {
      follow = true;
      canvas.effects.lightSources.set(dl.sourceId, dl);
      const sw = canvas.app.renderer.screen.width, sh = canvas.app.renderer.screen.height;
      canvas.stage = { scale: { x: 4, y: 4 }, pivot: { x: -300, y: -200 } };
      dl.initialize({ x: -1200, y: -300, bright: 2000, dim: 2000, walls: true, angle: 360, disabled: false });
      dl.draw();
      api.flush();
      const s1 = api.diagnose(dl).spec.rect;
      const m1 = api.maskFor(dl), mr1 = api.maskRect(dl);
      canvas.stage.pivot = { x: 150, y: 70 };
      Hooks.callAll("canvasPan");
      await new Promise(r => setTimeout(r, 250));
      api.flush();
      const s2 = api.diagnose(dl).spec.rect;
      const m2 = api.maskFor(dl), mr2 = api.maskRect(dl);
      const mp2 = canvas.app.renderer.extract.pixels(m2);
      let sum2 = 0, n2 = 0, big2 = 0;
      for (let j = 0; j < m2.height; j += 2) for (let i = 0; i < m2.width; i += 2) {
        const x = mr2[0] + (i + 0.5) / m2.width * mr2[2], y = mr2[1] + (j + 0.5) / m2.height * mr2[3];
        const e = Math.abs(geo.combineMask(mp2[(j * m2.width + i) * 4] / 255, mp2[(j * m2.width + i) * 4 + 1] / 255) - geo.maskVisibility(g, far, loc, x, y));
        sum2 += e; n2++; if (e > 0.05) big2++;
      }
      const ill2 = dl.layers.illumination.shader.uniforms.penumbraRect;
      out.follow = {
        view1: s1, mask1: mr1, size1: [m1.width, m1.height], view2: s2, size2: [m2.width, m2.height], mean: sum2 / n2, bigFrac: big2 / n2,
        expectW: Math.round(sw / 4 * 1.7), expectH: Math.round(sh / 4 * 1.7),
        rect: [...ill2].map(v => +v.toFixed(4)), expectRect: [(mr2[0] + 3200) / 4000, (mr2[1] + 2300) / 4000, mr2[2] / 4000, mr2[3] / 4000].map(v => +v.toFixed(4))
      };
      delete canvas.stage;
      canvas.effects.lightSources.delete(dl.sourceId);
      follow = false;
    }
    dl.destroy();
    canvas.edges.clear();
    for (const [k, v] of saved) canvas.edges.set(k, v);
    canvas.effects.lightSources.set(src.sourceId, src);
    api.flush();
  }
  {
    // A door swinging (a new, then moving edge): the static walls are drawn once into a base texture and
    // copied; only the door is drawn each frame. The result must match drawing everything from scratch.
    soft._test.settleEdges();
    const P = soft._test.perf();
    const light = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.door" });
    const init = () => { light.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false }); api.flush(); };
    const grab = () => [...canvas.app.renderer.extract.pixels(api.maskFor(light))];
    const door = ax => canvas.edges.set("door", { id: "door", type: "wall", a: { x: ax, y: 250 }, b: { x: ax + 120, y: 250 }, light: 20, direction: 0 });
    init();
    door(-60); init();
    const b0 = P.baseDraws ?? 0, c0 = P.baseCopies ?? 0;
    door(-50); init();
    const moving = grab();
    const st = soft._test.stateOf(light);
    out.door = { baseDraws: (P.baseDraws ?? 0) - b0, baseCopies: (P.baseCopies ?? 0) - c0, hasBase: !!st.baseRt, dyn: !!st.dyn };
    soft._test.settleEdges();   // the door has stopped: it's a static wall now
    init();
    const still = grab();
    let diff = 0;
    for (let i = 0; i < still.length; i++) diff = Math.max(diff, Math.abs(still[i] - moving[i]));
    out.door.diff = diff;
    out.door.baseFreed = !st.baseRt;
    light.destroy();
    canvas.edges.delete("door");
    soft._test.settleEdges();
    api.flush();
  }
  // Soft vision edge (0.50.39): the light's lit amount drawn into Foundry's vision (vision.light), its own shape
  // left empty there while Foundry draws; full where lit, none in the umbra, in between across the penumbra.
  {
    api.flush();
    const light = new PIXI.Container();
    light.cached = light.addChild(new PIXI.Sprite());
    const vision = { light };
    const keepVis = canvas.visibility, keepMasks = canvas.masks;
    canvas.visibility = { vision };
    canvas.masks = { vision: { renderDirty: false } };
    const n = soft._test.syncSoftVision(vision);
    let during = null;
    soft._test.withVisionShapes(() => { during = src.shape.points.length; });
    const W = 128, rtv = PIXI.RenderTexture.create({ width: W, height: W });
    const x0 = -430, y0 = -350, span = 900;   // world rect drawn
    const m = new PIXI.Matrix().translate(-x0, -y0).scale(W / span, W / span);
    canvas.app.renderer.render(light, { renderTexture: rtv, clear: true, transform: m });
    const px = canvas.app.renderer.extract.pixels(rtv);
    const at = (x, y) => px[(Math.floor((y - y0) * W / span) * W + Math.floor((x - x0) * W / span)) * 4] / 255;
    let mid = 0;
    for (let i = 0; i < W * W; i++) { const v = px[i * 4] / 255; if (v > 0.1 && v < 0.9) mid++; }
    const mesh0 = soft._test.softVision.box.children[0];
    out.softVisionDbg = { vis: mesh0?.visible, bounds: mesh0 ? (b => [b.x, b.y, b.width, b.height].map(Math.round))(mesh0.getBounds()) : null, rect: [...(mesh0?.shader.uniforms.uRect ?? [])], tex: !!mesh0?.shader.uniforms.uMask?.valid, idx: mesh0?.geometry.indexBuffer.data.length, logs: null };
    // 0.51.4: the shape drawn is pulled in 1.5 px off its edge (walls).
    {
      const g0 = mesh0?.geometry.getBuffer("aVertexPosition").data ?? [], d0 = soft._test.stateOf(src)?.detectShape?.points ?? [];
      const minX = a => { let m = Infinity; for (let i = 0; i < a.length; i += 2) m = Math.min(m, a[i]); return m; };
      out.visionInset = +(minX(g0) - minX(d0)).toFixed(2);
    }
    out.softVision = { fall: mesh0?.shader.uniforms.uFall, radii: [...(mesh0?.shader.uniforms.uRadii ?? [])], meshes: n, emptyDuring: during === 0, after: src.shape.points.length, box: light.children.indexOf(soft._test.softVision.box), lit: +at(20, 100).toFixed(2), umbra: +at(0, -300).toFixed(2), mid };
    // Three quarters of the bulb hidden (mask R 0.75): lit 0.25, seen at a quarter (0.50.44: as lit).
    {
      const q = PIXI.RenderTexture.create({ width: 4, height: 4 });
      canvas.app.renderer.render(new PIXI.Graphics().beginFill(0xbf0000).drawRect(0, 0, 4, 4).endFill(), { renderTexture: q });
      mesh0.shader.uniforms.uMask = q;
      canvas.app.renderer.render(light, { renderTexture: rtv, clear: true, transform: m });
      const p2 = canvas.app.renderer.extract.pixels(rtv);
      out.softVision.quarter = +(p2[(Math.floor((100 - y0) * W / span) * W + Math.floor((20 - x0) * W / span)) * 4] / 255).toFixed(2);
      q.destroy(true);
    }
    // 0.52.4: the mask read one texel towards the light. A mask whose texels straddle a wall line (left half shadow):
    // a point a fifth of a texel on the lit side read part shadow (a fog line); now fully lit. Deep shadow stays dark.
    {
      const u = mesh0.shader.uniforms, keep = { mask: u.uMask, rect: [...u.uRect], toward: [...u.uToward], nudge: u.uNudge, fall: u.uFall };
      const q = PIXI.RenderTexture.create({ width: 8, height: 8 });
      canvas.app.renderer.render(new PIXI.Graphics().beginFill(0xff0000).drawRect(0, 0, 4, 8).endFill(), { renderTexture: q, clear: true });
      u.uMask = q; u.uRect = new Float32Array([-420, -300, 800, 800]); u.uFall = 0;
      u.uToward.set([400, 100, 1]);
      const read = nudge => { u.uNudge = nudge; canvas.app.renderer.render(light, { renderTexture: rtv, clear: true, transform: m }); const p = canvas.app.renderer.extract.pixels(rtv); return y => x => p[(Math.floor((y - y0) * W / span) * W + Math.floor((x - x0) * W / span)) * 4] / 255; };
      const before = read(0)(100)(0), after = read(100)(100)(0), deep = read(100)(100)(-340);
      out.softVision.nudge = { before: +before.toFixed(2), after: +after.toFixed(2), deep: +deep.toFixed(2), set: keep.nudge > 0 && keep.toward[2] === 1 };
      u.uMask = keep.mask; u.uRect = new Float32Array(keep.rect); u.uToward.set(keep.toward); u.uNudge = keep.nudge; u.uFall = keep.fall;
      q.destroy(true);
    }
    // The lamp's falloff inside its mask too (0.50.44): dim radius 70, Attenuation 1, 50 px out: 1 − smoothstep(0, 1, 50/70) ≈ 0.2.
    {
      const u = mesh0.shader.uniforms;
      u.uMask = src[Object.getOwnPropertySymbols(src).find(k => src[k]?.rt)]?.rt ?? u.uMask;
      const keep = [u.uRadii[0], u.uRadii[1], u.uAtten];
      u.uRadii[0] = 0; u.uRadii[1] = 70; u.uAtten = 1;
      canvas.app.renderer.render(light, { renderTexture: rtv, clear: true, transform: m });
      const p3 = canvas.app.renderer.extract.pixels(rtv);
      out.softVision.falloff = +(p3[(Math.floor((150 - y0) * W / span) * W + Math.floor((20 - x0) * W / span)) * 4] / 255).toFixed(2);
      u.uRadii[0] = keep[0]; u.uRadii[1] = keep[1]; u.uAtten = keep[2];
    }
    // 0.50.43: a light that's off draws nothing into Foundry's vision, whatever its layers say.
    { const off = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.off" });
      off.initialize({ x: 0, y: 0, bright: 100, dim: 200, walls: true, angle: 360, disabled: true });
      off.active = false;
      canvas.effects.lightSources.set(off.sourceId, off);
      let n2 = null;
      soft._test.withVisionShapes(() => { n2 = off.shape.points.length; });
      out.softVision.offEmpty = n2 === 0 && off.shape.points.length > 0;
      canvas.effects.lightSources.delete(off.sourceId); off.destroy(); }
    // 0.52.9: a token whose eyes clear a low wall's shadow is drawn into vision by its picture's alpha (a round
    // token: seen inside its circle, not in its square's corners), mirrored as its mesh is.
    {
      const { softHooks } = await import("http://t/scripts/shared.js");
      const g = new PIXI.Graphics().beginFill(0xffffff).drawCircle(32, 32, 32).endFill();
      const tex = canvas.app.renderer.generateTexture(g, { region: new PIXI.Rectangle(0, 0, 64, 64) });
      const sprite = new PIXI.Sprite(tex);
      sprite.anchor.set(0.5); sprite.position.set(200, 0); sprite.scale.set(-100 / 64, 100 / 64);
      const keepTokens = canvas.tokens, keepHook = softHooks.inLowWallShadow;
      canvas.tokens = { placeables: [{ document: { x: 150, y: -50, width: 1, height: 1, elevation: 0, flags: { "wall-height": { tokenHeight: 6 } } }, w: 100, h: 100, mesh: sprite }] };
      softHooks.inLowWallShadow = (h, x, y, z) => (z === undefined ? true : z < 5);
      const fake = { _penumbraHoles: [{}] };
      fake[soft._test.KEY] = { detectShape: { contains: () => true } };
      const corners = soft._test.tokenPictureCorners(canvas.tokens.placeables[0]);
      soft._test.revealEyes([fake]);
      canvas.app.renderer.render(light, { renderTexture: rtv, clear: true, transform: m });
      const p4 = canvas.app.renderer.extract.pixels(rtv);
      const v = (x, y) => +(p4[(Math.floor((y - y0) * W / span) * W + Math.floor((x - x0) * W / span)) * 4] / 255).toFixed(2);
      out.reveal = { middle: v(200, 0), corner: v(156, -44), corners: corners?.map(Math.round), n: soft._test.softVision.revealed };
      softHooks.inLowWallShadow = (h, x, y, z) => true;   // its eyes back under the shadow: gone
      soft._test.revealEyes([fake]);
      out.reveal.after = soft._test.softVision.revealed;
      canvas.tokens = keepTokens; softHooks.inLowWallShadow = keepHook;
    }
    src.data.vision = true;
    out.softVision.visionLight = soft._test.syncSoftVision(vision);
    src.data.vision = false;
    canvas.visibility = keepVis; canvas.masks = keepMasks;
    rtv.destroy(true);
  }
  src.destroy();
  canvas.effects.lightSources.delete(src.sourceId);
  api.flush();
  // 0.53.2: kept a moment for a rebuilt copy of the light to take over, then freed.
  out.keptForHandover = !(rt.destroyed === true || rt.baseTexture == null);
  await new Promise(r => setTimeout(r, 1200));
  out.releasedOnDestroy = rt.destroyed === true || rt.baseTexture == null;
  return out;
});
await browser.close();

let fails = 0;
const expect = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
const errors = logs.filter(l => /PAGEERROR|error/i.test(l));
if (errors.length) console.log(errors.join("\n"));
expect(!errors.length, "no page errors");
{ const d = result.door ?? {};
  expect(d.baseCopies >= 1 && d.baseDraws === 0 && d.hasBase && d.dyn, `door moving: static walls copied from the base texture, not redrawn (${JSON.stringify(d)})`);
  expect(d.diff <= 2 && d.baseFreed, `copied base + moving door = the same mask as drawing it all (max diff ${d.diff}); base freed once the door stops`); }
expect(result.shapeIsCircle && /detect union 9/.test(result.shape.info ?? "") && result.shape.areas.detect > result.shape.areas.hard,
  `source.shape = the light's circle (same class/edges); detection shape = bulb reach (${JSON.stringify(result.shape)})`);
expect(result.detectPenumbra === true && result.detectFar === false && result.restored, "testInsideLight uses the bulb's reach, and the circle is restored after");
{ const c = result.curve ?? {};
  expect(c.coloration?.[1] === 0.25 && c.background?.[0] === 1 && c.background?.[1] === 1 && c.illumination?.[1] === 0.25 && result.curveCore,
    `Brightness at 0.5 = 0.25: a light at Brightness 0.5 has its tint (and, without the hook, its illumination) × 0.25; the background layer as core; 1 puts it all back (${JSON.stringify(c)})`); }
expect(result.outline?.points > 0 && result.outline.points !== 192 && result.outline.restored && result.outline.unselectedCleared === 1 && result.outline.selectedKept, `the light's outline on the Lighting layer is the shape that counts as lit, not the wide circle, and only on a selected light (${JSON.stringify(result.outline)})`);
expect(result.meshIsLitShape, "render mesh built from the light's shape");
expect(result.previewValue === 1.5 && result.previewRefreshed && result.previewCleared, "settings preview (penumbra.softShadows.*): applied on input, refreshed, dropped on close");
expect(Math.abs(result.enabled - (2 - 1)) < 1e-6 && result.maskIsRT && result.allLayers, `all three layer shaders (built at draw time) get the mask and are enabled; penumbraEnabled carries the shadow darkness (default 1 since 0.50.45: 2 − 1 = ${result.enabled})`);
expect(result.injected && result.derivedName === "PenumbraSoftFakeIllumination", `v14 _createFragmentShader patched (${result.derivedName})`);
expect(result.layersMode.every(x => x === "1,true,true,true"), `draw-time swap when _configureShaders is bypassed (${result.layersMode.join(" | ")})`);
expect(result.mask.mean < 0.003 && result.mask.bigFrac < 0.003,
  `PIXI-rendered mask matches CPU reference (${result.mask.N}² texels, mean ${result.mask.mean.toFixed(4)}, off >0.05: ${(result.mask.bigFrac * 100).toFixed(2)}%)`);
expect(result.shadowAbovePillar > 0.95 && result.litBelowLight < 0.05, "orientation: pillar shadow up, open floor down");
expect(result.edgesFrom === "polygon" && result.belowWindowLit < 0.05, `walls taken from Foundry's polygon (${result.edgesFrom}); a wall Foundry ignores casts no shadow`);
expect(result.viz?.added === 1 && result.viz.drawn >= 3 && result.viz.cleared, `Visualize: this light's shapes and bulb drawn, then cleared (${JSON.stringify(result.viz)})`);
expect(result.deferred && result.tickerDrew && result.rtRestored && result.unchangedKept, "masks drawn from the ticker, not inside initialize; render target restored; re-initialized with nothing changed, the drawn mask is kept");
expect(result.finite?.near > 0.95 && result.finite.mid > 0.6 && result.finite.beyond < 0.05 && result.finite.heights?.low === 1 && result.finite.heights?.finite === 1
  && result.finite.wall?.bounds === "wall-height" && result.finite.wall?.top === 10
  && result.finite.rules?.walls === 1 && result.finite.rules.top === 10 && result.finite.rules.H === 20 && result.finite.rules.shadow === true && result.finite.rules.end === false && result.finite.rules.before === false && result.finite.rules.wrapped,
  `finite shadow (v14 wall: id "wall.<id>", no object, flags; API returns nulls): a 10 ft wall under a 20 ft light shades ~100 px behind it, then light; for the rules too (0.53.3: not lit in it, lit past it and before the wall) (${JSON.stringify(result.finite)})`);
{
  const d = result.defaultHeight ?? {};
  expect(d.off?.near > 0.95 && d.off.beyond > 0.95 && d.ten?.near > 0.95 && d.ten.beyond < 0.05 && d.ten.wall?.top === 10 && /default height/.test(d.ten.wall?.bounds ?? ""),
    `default wall height: a wall with no height of its own is endless at 0 (as core), 10 ft high at 10, so a 20 ft light's shadow ends (${JSON.stringify(d)})`);
}
{
  const d = result.sameLight ?? {};
  expect(d.before > 0.95 && d.after < 0.05,
    `default wall height changed: the same light's shadows are drawn again with it (0.53.8: they stayed endless until a light or wall changed) (${JSON.stringify(d)})`);
}
{
  const h = result.handover ?? {};
  expect(h.same && h.alive && h.before > 0.95 && h.kept > 0.95 && h.after > 0.95 && h.preview,
    `a light rebuilt keeps showing its old mask until its own is drawn (no blank, lit-everywhere frame); a drag preview never takes it (${JSON.stringify(h)})`);
}
expect(result.token?.near > 0.95 && result.token.beyond < 0.05 && result.token.heights?.z === 5 && result.token.heights?.tokenHeight === 5 && result.token.wall?.kind === "finite top",
  `token light at the top of the token (5 ft): a 2 ft wall casts a short shadow (${JSON.stringify(result.token)})`);
expect(result.sheet?.tintField && result.sheet.tintPreview === "#336699" && result.sheet.tintBlack === "" && result.sheet.noDarkness && result.sheet.legacy?.darkness === 1,
  `Shadow Tint on the sheet (previewed; black is none); Shadow Darkness gone (always 1, an old saved value ignored) (${JSON.stringify(result.sheet)})`);
expect(result.sheet?.section && result.sheet.before === true && result.sheet.previewOff && result.sheet.dimmedWhenOff && result.sheet.previewSize === 1.5 && result.sheet.afterClose?.mode === "default",
  `per-light sheet section (flags.penumbra.shadows): in the Light tab, live preview (off dims size/darkness, size), dropped on close (${JSON.stringify(result.sheet)})`);
expect(result.sheet?.legacy?.mode === "on" && result.sheet.legacy.size === 2 && result.sheet.ownWins?.mode === "off",
  `standalone module's flags["penumbra-soft-shadows"].shadows still read; flags.penumbra.shadows wins (${JSON.stringify([result.sheet?.legacy, result.sheet?.ownWins])})`);
expect(result.hang?.under < 0.05 && result.hang.beyond > 0.95 && result.hang.z === 20 && result.hang.wall?.bounds === "wall-height" && /hanging/.test(result.hang.wall?.kind ?? ""),
  `v14 edge id "wall.<id>" → Wall → WallHeight.getWallBounds: hanging wall 8–33 ft lets light under it near the wall, shadow further out; light elevation from its document (${JSON.stringify(result.hang)})`);
expect(result.hook, "Soft Shadows registered softHooks.finishShapes");
expect(result.spotLike?.softened && result.spotLike.masked && result.spotLike.shaders && result.spotLike.litInPool && result.spotLike.detectInPool
  && result.spotLike.heights?.z === 30 && result.spotLike.heights?.floor === 10,
  `spotlight-like source: softened through the hook, lit and detection shapes clipped to its pool, heights from its spec (${JSON.stringify(result.spotLike)})`);
expect(result.dirLike?.size?.[0] <= 400 + 63 && result.dirLike.size[0] / result.dirLike.maskRect[2] === 0.5 && result.dirLike.maskRect[0] <= -400 && result.dirLike.maskRect[0] + result.dirLike.maskRect[2] >= 400 && result.dirLike.mean < 0.003 && result.dirLike.bigFrac < 0.003,
  `directional-like source: mask over its rect (${result.dirLike?.size}), hull coverage, PIXI = CPU (mean ${result.dirLike?.mean?.toFixed(4)}, off >0.05: ${((result.dirLike?.bigFrac ?? 1) * 100).toFixed(2)}%)`);
expect(result.dirLike?.shadowEast > 0.95 && result.dirLike.litWest < 0.05 && result.dirLike.lit && result.dirLike.detectHard,
  `directional-like: parallel shadow east of the pillar, lit area = its rect, detection = its hard shape (${JSON.stringify(result.dirLike && [result.dirLike.shadowEast, result.dirLike.litWest])})`);
{
  const f = result.follow ?? {};
  const inside = r => r && r[0] >= -400 && r[1] >= -300 && r[0] + r[2] <= 400.01 && r[1] + r[3] <= 300.01;
  expect(f.view1 && Math.abs(f.view1[2] - Math.min(f.expectW, 400 - Math.max(-400, -300 - f.expectW / 2))) < 2 && inside(f.view1) && f.view1[2] < 800,
    `followView: mask narrowed to the view + margin, inside the rect (${JSON.stringify(f.view1)}, ${f.size1})`);
  const covers = (m, v) => m && v && m[0] <= v[0] && m[1] <= v[1] && m[0] + m[2] >= v[0] + v[2] && m[1] + m[3] >= v[1] + v[3];
  expect(f.size1 && [1, 2].some(t => Math.abs(f.size1[0] * t - f.mask1[2]) < 1e-6) && covers(f.mask1, f.view1) && f.size1[0] <= 64,
    `followView: one texel per scene px, or per 2 px at Quality 1–3 (never more), covering the view, not spread over the whole rect (${f.size1} texels for ${f.view1?.map(Math.round)} → ${f.mask1})`);
  expect(f.view2 && f.view2[0] > f.view1[0] && inside(f.view2) && f.mean < 0.004 && f.bigFrac < 0.005,
    `followView: a pan past the margin redraws it there, still = CPU (${JSON.stringify(f.view2?.map(Math.round))}, mean ${f.mean?.toFixed(4)}, off ${((f.bigFrac ?? 1) * 100).toFixed(2)}%)`);
  expect(f.rect && f.rect.every((v, i) => Math.abs(v - f.expectRect[i]) < 3e-4), `followView: light shaders follow the new mask rect (${JSON.stringify(f.rect)})`);
}
expect(JSON.stringify(result.dirLike?.rect) === JSON.stringify(result.dirLike?.expectRect),
  `light shaders map their vUvs to the mask rect (penumbraRect ${JSON.stringify(result.dirLike?.rect)})`);
expect(result.visionInset > 1 && result.visionInset < 2.2, `soft vision edge: drawn 1.5 px in off its edge, so a wall lit from the far side isn't seen as a line (${result.visionInset})`);
{ const v = result.softVision ?? {};
  expect(v.meshes === 1 && v.emptyDuring && v.after === 192 && v.box === 1 && v.lit > 0.95 && v.umbra < 0.05 && Math.abs(v.quarter - 0.25) < 0.05 && Math.abs(v.falloff - 0.2) < 0.08 && v.visionLight === 0 && v.offEmpty && v.fall === 1 && v.radii[0] === 300 && v.radii[1] === 450,
    `soft vision edge: the light's lit amount drawn into Foundry's vision (after its cache), its own shape empty only while Foundry draws; full where lit, seen as much as lit (a quarter of the bulb: a quarter), the lamp's falloff inside its mask too (~0.2 at 50 of 70 px, Attenuation 1), nothing outside its lit area; a point light's falloff (bright 300, dim 450) fades it too; a light that's off draws nothing; not for a light that provides vision (${JSON.stringify(v)})`); }
{ const n = result.softVision?.nudge ?? {};
  expect(n.set && n.before < 0.9 && n.after > 0.95 && n.deep < 0.05,
    `soft vision edge: the mask read a texel towards the light, so the lit side of a wall line is fully seen (no fog line); deep shadow stays unseen (${JSON.stringify(n)})`); }
{ const r = result.reveal ?? {};
  expect(r.n === 1 && r.middle > 0.95 && r.corner < 0.05 && r.corners?.[0] === 250 && r.corners?.[1] === -50 && r.after === 0,
    `a token whose eyes clear a low wall's shadow is seen by its picture's alpha (inside its circle, not its square's corners), mirrored as its mesh; gone once its eyes are under the shadow (${JSON.stringify(r)})`); }
expect(result.keptForHandover && result.releasedOnDestroy, "mask texture kept a moment for a rebuilt copy, then freed once none takes it");
expect(result.sheet?.bulbDiameter === 0.5 && result.sheet.oldRadius === 1, `bulb size is a diameter (0.27.0); an older radius still reads as one (${result.sheet?.bulbDiameter}, ${result.sheet?.oldRadius})`);
expect(result.ring?.drawn && Math.abs(result.ring.w - 2 * result.ring.size * 100) < 6 && Math.abs(result.ring.cx - 20) < 2 && result.ring.goneWhenOff && result.ring.hiddenOffLayer && Math.abs(result.ring.whenOff - result.ring.w) < 2,
  `bulb rings: a dotted circle at the bulb size round a point light (scene coordinates), kept when the light is off, none with soft shadows off for it, hidden off the Lighting layer (${JSON.stringify(result.ring)})`);
{ const r = result.ring ?? {}, J = JSON.stringify(r);
  expect(Math.abs(r.unselected - 0.27) < 0.01 && Math.abs(r.selected - 0.9) < 0.01, `bulb rings at 30% unless the light is selected (${J})`);
  expect(Math.abs(r.drag?.cx - 220) < 2 && Math.abs(r.drag?.w - r.w) < 2 && Math.abs(r.drag?.peak - 0.9) < 0.01,
    `a dragged light's ring follows its drag copy (only the copy's is drawn, at full strength) (${J})`);
  expect(Math.abs(r.spot?.w - 103) < 4 && Math.abs(r.spot?.cx - 20) < 2, `a spotlight gets a ring at its bulb (1 square across) (${J})`);
  const dirW = 2 * 10 * 100 * Math.tan(2 * Math.PI / 180) + 3;
  expect(Math.abs(r.directional?.w - dirW) < 4, `a directional light's ring: its angular size as a shadow's soft edge 10 squares behind a wall (${dirW.toFixed(1)} px) (${J})`);
  expect(r.target === 0, `a spotlight's target has no ring (${J})`);
  const o = r.spotOutline ?? {};
  expect(o.none === 0 && o.viaTarget === 1 && o.pts >= 6 && o.viaLamp === 1 && o.viaDrag === 1, `a spotlight's outline shows while its lamp or target is selected or its target dragged, not otherwise (${JSON.stringify(o)})`); }
console.log(fails ? `${fails} FAILED` : "pixi integration checks passed");
process.exit(fails ? 1 : 0);
