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
    register: (m, k, o) => { settings[k] = o.default; },
    get: (m, k) => settings[k], set: (m, k, v) => { settings[k] = v; }
  },
  keybindings: { register() {} },
  i18n: { localize: k => k, format: k => k },
  user: { isGM: true },
  modules: { get: () => (window.__mod ??= {}) }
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
window.foundry = { canvas: { sources: { PointLightSource }, groups: { EffectsCanvasGroup } }, utils: { hasProperty: () => false } };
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

  // Penumbra's own sources (Sun, Spot) are left alone.
  {
    window.__mode = "configure";
    class OwnSource extends foundry.canvas.sources.PointLightSource { static penumbraOwn = true; }
    const own = new OwnSource({ sourceId: "AmbientLight.spot" });
    own.initialize({ x: 0, y: 0, bright: 100, dim: 200, walls: true, angle: 360, disabled: false });
    own.draw();
    flush();
    out.own = { softened: api.diagnose(own).softened, patched: Object.values(own.layers).some(l => "penumbraEnabled" in l.shader.uniforms), mask: !!api.maskFor(own) };
    own.destroy();
  }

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
  }
  // A later uniform refresh must keep the mask on.
  src._updateCommonUniforms(src.layers.illumination.shader);

  out.meshIsLitShape = src.meshShape === src.shape;
  const u = src.layers.illumination.shader.uniforms;
  out.enabled = u.penumbraEnabled;
  out.allLayers = Object.values(src.layers).every(l => l.shader.uniforms.penumbraEnabled === 1 && l.shader.uniforms.penumbraMask === u.penumbraMask);
  out.derivedName = src.layers.illumination.shader.constructor.name;
  out.injected = src.layers.illumination.shader.src.includes("fragColor *= penumbraVisibility(vUvs)");
  const rt = u.penumbraMask;
  out.maskIsRT = rt instanceof PIXI.RenderTexture;
  // Read the mask back, top row first (as displayed).
  const px = canvas.app.renderer.extract.pixels(rt);
  const N = rt.width;
  const r = 450, rect = [20 - r, 100 - r, 2 * r, 2 * r];
  const segs = walls.map(([ax, ay, bx, by], i) => ({ ax, ay, bx, by, weight: i === 8 ? 0.5 : 1, oneWay: 0 }));
  const graph = geo.buildWallGraph(segs);
  const loc = geo.locateLight(graph, 20, 100);
  const light = { x: 20, y: 100, r: 25, range: 450 };
  let sum = 0, big = 0, n = 0, max = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = rect[0] + (i + 0.5) / N * rect[2], y = rect[1] + (j + 0.5) / N * rect[3];
    if (Math.hypot(x - 20, y - 100) > r) continue;
    const o = (j * N + i) * 4;
    const gpu = geo.combineMask(px[o] / 255, px[o + 1] / 255);
    const cpu = geo.maskVisibility(graph, light, loc, x, y);
    const e = Math.abs(gpu - cpu);
    n++; sum += e; max = Math.max(max, e); if (e > 0.05) big++;
  }
  out.mask = { N, mean: sum / n, max, bigFrac: big / n, face: loc.face };
  // A spot check of orientation: the pillar's shadow is above the light (smaller y).
  const at = (x, y) => { const i = Math.floor((x - rect[0]) / rect[2] * N), j = Math.floor((y - rect[1]) / rect[3] * N); return px[(j * N + i) * 4] / 255; };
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
    // `object`, heights in flags["wall-height"], and Wall Height's API
    // returning {top: null, bottom: null} for it.
    const lowDoc = { flags: { "wall-height": { top: 10, bottom: 0 }, tagger: {} } };
    canvas.walls = { get: id => (id === "lowW" ? { document: lowDoc } : undefined) };
    window.WallHeight = { getSourceElevationBounds: () => ({ top: null, bottom: null }) };
    canvas.edges.set("wall.lowW", { id: "wall.lowW", type: "wall", a: { x: -60, y: 200 }, b: { x: 100, y: 200 }, light: 20, direction: 0, skip: true });
    const hl = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.high" });
    hl.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 20 });
    api.flush();
    const mrt = api.maskFor(hl), M = mrt.width, mp = canvas.app.renderer.extract.pixels(mrt);
    const rr = 450, mrect = [20 - rr, 100 - rr, 2 * rr, 2 * rr];
    const occ = (x, y) => mp[(Math.floor((y - mrect[1]) / mrect[3] * M) * M + Math.floor((x - mrect[0]) / mrect[2] * M)) * 4] / 255;
    const dg = api.diagnose(hl);
    out.finite = { near: occ(20, 240), mid: occ(20, 280), beyond: occ(20, 330), heights: dg.heights, wall: dg.walls?.find(w => w.id === "wall.lowW") };
    hl.destroy();
    canvas.edges.delete("wall.lowW");
    delete canvas.walls;
    delete window.WallHeight;
    api.flush();
  }
  // Wall Height on v14: heights only through its API (no flags on the wall).
  // A hanging wall 8 → 33 ft, 100 px from a 20 ft light: light passes under
  // it out to 100·160/(400 − 160) ≈ 67 px, then shadow.
  {
    // Like the real one (v14): takes the Wall placeable and reads arg.document.
    window.WallHeight = { getSourceElevationBounds: w => w.document.__bounds ?? { bottom: -Infinity, top: Infinity } };
    // v14 edge: id "wall.<id>", no `object`; the Wall is found through canvas.walls.
    const hangDoc = { flags: {}, __bounds: { bottom: 8, top: 33 } };
    canvas.walls = { get: id => (id === "hangW" ? { document: hangDoc } : undefined) };
    canvas.edges.set("wall.hangW", { id: "wall.hangW", type: "wall", a: { x: -60, y: 200 }, b: { x: 100, y: 200 }, light: 20, direction: 0 });
    const hl = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.hang" });
    hl.object = { document: { documentName: "AmbientLight", uuid: "Scene.s.AmbientLight.hang", elevation: 20, flags: {} } };
    hl.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 0 });
    api.flush();
    const mrt = api.maskFor(hl), M = mrt.width, mp = canvas.app.renderer.extract.pixels(mrt);
    const rr = 450, mrect = [20 - rr, 100 - rr, 2 * rr, 2 * rr];
    const occ = (x, y) => mp[(Math.floor((y - mrect[1]) / mrect[3] * M) * M + Math.floor((x - mrect[0]) / mrect[2] * M)) * 4] / 255;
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
    const mrt = api.maskFor(tok), M = mrt.width, mp = canvas.app.renderer.extract.pixels(mrt);
    const rr = 450, mrect = [20 - rr, 100 - rr, 2 * rr, 2 * rr];
    const occ = (x, y) => mp[(Math.floor((y - mrect[1]) / mrect[3] * M) * M + Math.floor((x - mrect[0]) / mrect[2] * M)) * 4] / 255;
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
    out.sheet.dimmedWhenOff = form.querySelectorAll(".pn-needs-on.pn-na").length === 2;
    const size = form.querySelector('input[name="flags.penumbra.shadows.size"]');
    sel.value = "on"; size.value = "1.5";
    size.dispatchEvent(new Event("input", { bubbles: true }));
    out.sheet.previewSize = api.config(tok).size;
    Hooks.callAll("closeTokenConfig", { document: tok.object.document });
    out.sheet.afterClose = api.config(tok);
    // The standalone module's per-light flags are still read until migrated.
    tok.object.document.flags = { "penumbra-soft-shadows": { shadows: { mode: "on", size: 2, darkness: 0.5 } } };
    out.sheet.legacy = api.config(tok);
    tok.object.document.flags.penumbra = { shadows: { mode: "off" } };
    out.sheet.ownWins = api.config(tok);
    tok.destroy();
    canvas.edges.delete("low2");
    api.flush();
  }
  // Shadow overlay: R = light, G = inside some light's range.
  {
    api.flush();
    const { texture, rect, scale } = api.overlay();
    const px = canvas.app.renderer.extract.pixels(texture);
    const W = texture.width;
    const at = (x, y) => { const i = Math.floor((x - rect[0]) * scale), j = Math.floor((y - rect[1]) * scale), o = (j * W + i) * 4; return { r: +(px[o] / 255).toFixed(3), g: +(px[o + 1] / 255).toFixed(3) }; };
    out.overlay = { umbra: at(0, -300), nearUmbra: at(0, -180), lit: at(20, 250), outside: at(-500, 100), visible: !!canvas.interface.children.find(c => c.visible && c.shader?.uniforms?.uStrength > 0) };
    // A second, unsoftened light (an emission cone) over the umbra lights it: MAX merge.
    const cone = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.cone" });
    cone.initialize({ x: 0, y: -300, bright: 50, dim: 100, walls: true, angle: 90, disabled: false });
    canvas.effects.lightSources.set(cone.sourceId, cone);
    api.flush();
    const px2 = canvas.app.renderer.extract.pixels(texture);
    const o2 = (Math.floor((-300 - rect[1]) * scale) * W + Math.floor((0 - rect[0]) * scale)) * 4;
    out.overlay.umbraWithCone = { r: +(px2[o2] / 255).toFixed(3), g: +(px2[o2 + 1] / 255).toFixed(3) };
    canvas.effects.lightSources.delete(cone.sourceId);
    cone.destroy();
    api.flush();
  }
  // Mask drawing: deferred to the ticker (not inside initialize), and leaves
  // whatever render target was bound as it found it.
  {
    const renderer = canvas.app.renderer;
    src.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false });
    out.deferred = api.diagnose(src).pendingDraws === 1;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.tickerDrew = api.diagnose(src).pendingDraws === 0;
    const probe = PIXI.RenderTexture.create({ width: 4, height: 4 });
    src.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false });
    renderer.renderTexture.bind(probe);
    flush();
    out.rtRestored = renderer.renderTexture.current === probe;
    renderer.renderTexture.bind(null);
  }
  // Live preview: a settings form edit applies before Save; closing drops it.
  {
    const form = document.createElement("form");
    form.innerHTML = '<input type="range" name="penumbra.softShadows.lightSize" min="0" max="2" step="0.05" value="0.25"><input type="checkbox" name="penumbra.softShadows.debug">';
    document.body.appendChild(form);
    Hooks.callAll("renderSettingsConfig", {}, form);
    const n0 = canvas.perception.calls.length;
    const range = form.querySelector("input[type=range]");
    range.value = "1.5";
    range.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.previewValue = api.diagnose(src).preview.lightSize;
    out.previewRefreshed = canvas.perception.calls.slice(n0).some(c => c.initializeLighting);
    Hooks.callAll("closeSettingsConfig", {});
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.previewCleared = !("lightSize" in api.diagnose(src).preview);
  }
  src.destroy();
  out.releasedOnDestroy = rt.destroyed === true || rt.baseTexture == null;
  return out;
});
await browser.close();

let fails = 0;
const expect = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
const errors = logs.filter(l => /PAGEERROR|error/i.test(l));
if (errors.length) console.log(errors.join("\n"));
expect(!errors.length, "no page errors");
expect(result.own?.softened === false && !result.own.patched && !result.own.mask, `Penumbra's own sources (static penumbraOwn) are left alone (${JSON.stringify(result.own)})`);
expect(result.shapeIsCircle && /detect union 9/.test(result.shape.info ?? "") && result.shape.areas.detect > result.shape.areas.hard,
  `source.shape = the light's circle (same class/edges); detection shape = bulb reach (${JSON.stringify(result.shape)})`);
expect(result.detectPenumbra === true && result.detectFar === false && result.restored, "testInsideLight uses the bulb's reach, and the circle is restored after");
expect(result.meshIsLitShape, "render mesh built from the light's shape");
{
  // Light at (20,100), radius 450, bright 300 → full potential to 300 px, fading to 0 at 450.
  const o = result.overlay ?? {};
  const K = 0.85;   // default shadow darkness
  const pot = d => K * (1 - (t => t * t * (3 - 2 * t))(Math.min(1, Math.max(0, (d / 450 - 300 / 450) / (1 - 300 / 450)))));
  const umbraPot = pot(Math.hypot(0 - 20, -300 - 100));
  expect(Math.abs(o.umbra?.g - umbraPot) < 0.02 && o.umbra.r < 0.02 && Math.abs(o.lit?.r - K) < 0.02 && Math.abs(o.lit.g - K) < 0.02 && o.outside?.g === 0 && Math.abs(o.nearUmbra?.g - K) < 0.02 && o.nearUmbra.r < 0.02 && o.visible,
    `shadow overlay texture: shadow = darkness × potential − light; full near the light, fading towards its radius, nothing outside (${JSON.stringify(o)}, expected umbra ${umbraPot.toFixed(3)})`);
}
expect(result.overlay?.umbraWithCone?.r > 0.95, "another (unsoftened) light lights this light's umbra: lights merge with MAX");
expect(result.previewValue === 1.5 && result.previewRefreshed && result.previewCleared, "settings preview (penumbra.softShadows.*): applied on input, refreshed, dropped on close");
expect(result.enabled === 1 && result.maskIsRT && result.allLayers, "all three layer shaders (built at draw time) get the mask and are enabled");
expect(result.injected && result.derivedName === "PenumbraSoftFakeIllumination", `v14 _createFragmentShader patched (${result.derivedName})`);
expect(result.layersMode.every(x => x === "1,true,true,true"), `draw-time swap when _configureShaders is bypassed (${result.layersMode.join(" | ")})`);
expect(result.mask.mean < 0.003 && result.mask.bigFrac < 0.003,
  `PIXI-rendered mask matches CPU reference (${result.mask.N}² texels, mean ${result.mask.mean.toFixed(4)}, off >0.05: ${(result.mask.bigFrac * 100).toFixed(2)}%)`);
expect(result.shadowAbovePillar > 0.95 && result.litBelowLight < 0.05, "orientation: pillar shadow up, open floor down");
expect(result.edgesFrom === "polygon" && result.belowWindowLit < 0.05, `walls taken from Foundry's polygon (${result.edgesFrom}); a wall Foundry ignores casts no shadow`);
expect(result.deferred && result.tickerDrew && result.rtRestored, "masks drawn from the ticker, not inside initialize; render target restored");
expect(result.finite?.near > 0.95 && result.finite.mid > 0.6 && result.finite.beyond < 0.05 && result.finite.heights?.low === 1 && result.finite.heights?.finite === 1
  && result.finite.wall?.bounds === "flags.wall-height" && result.finite.wall?.top === 10,
  `finite shadow (v14 wall: id "wall.<id>", no object, flags; API returns nulls): a 10 ft wall under a 20 ft light shades ~100 px behind it, then light (${JSON.stringify(result.finite)})`);
expect(result.token?.near > 0.95 && result.token.beyond < 0.05 && result.token.heights?.z === 5 && result.token.heights?.tokenHeight === 5 && result.token.wall?.kind === "finite top",
  `token light at the top of the token (5 ft): a 2 ft wall casts a short shadow (${JSON.stringify(result.token)})`);
expect(result.sheet?.section && result.sheet.before === true && result.sheet.previewOff && result.sheet.dimmedWhenOff && result.sheet.previewSize === 1.5 && result.sheet.afterClose?.mode === "default",
  `per-light sheet section (flags.penumbra.shadows): in the Light tab, live preview (off dims size/darkness, size), dropped on close (${JSON.stringify(result.sheet)})`);
expect(result.sheet?.legacy?.mode === "on" && result.sheet.legacy.size === 2 && result.sheet.legacy.darkness === 0.5 && result.sheet.ownWins?.mode === "off",
  `standalone module's flags["penumbra-soft-shadows"].shadows still read; flags.penumbra.shadows wins (${JSON.stringify([result.sheet?.legacy, result.sheet?.ownWins])})`);
expect(result.hang?.under < 0.05 && result.hang.beyond > 0.95 && result.hang.z === 20 && result.hang.wall?.bounds === "WallHeight.getSourceElevationBounds" && /hanging/.test(result.hang.wall?.kind ?? ""),
  `v14 edge id "wall.<id>" → Wall → Wall Height API: hanging wall 8–33 ft lets light under it near the wall, shadow further out; light elevation from its document (${JSON.stringify(result.hang)})`);
expect(result.releasedOnDestroy, "mask texture freed on destroy");
console.log(fails ? `${fails} FAILED` : "pixi integration checks passed");
process.exit(fails ? 1 : 0);
