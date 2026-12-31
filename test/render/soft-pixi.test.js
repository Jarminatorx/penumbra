// Soft Shadows' own code on real PIXI 7.4 with a stand-in for Foundry. The rows left here are exact values a scene cannot pin
// (the vision edge's inset and shares, a mask copied beside one drawn whole, a pool's clip, texel density by Quality) and
// cases Foundry cannot stage (a draw that bypasses _configureShaders). test/e2e/soft-shadows.spec.js has the rest, in Foundry.
import { beforeAll, describe, expect, test } from "vitest";
import { collectLogs, gotoLiveGL, launchGL, newPage, serve } from "./browser.mjs";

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
// Foundry's own Performance Mode, Medium: Quality "auto" reads it (Quality 3).
const settings = { performanceMode: 1 };
// Wall Profile's api: walls' bounds from testBounds, a token's eye from testHeight (else its size × 5 ft).
// Its Default Wall Height (wallProfileApi.testDefault) tops a wall with no top, counted from its bottom or the level's floor.
window.wallProfileApi = {
  testDefault: 0,
  getWallBounds: (w, c) => {
    const b = { bottom: -Infinity, top: Infinity, ...(w.document ?? w).testBounds }, h = window.wallProfileApi.testDefault;
    if (!Number.isFinite(b.top) && h > 0) b.top = (Number.isFinite(b.bottom) ? b.bottom : c?.level?.elevation?.base ?? 0) + h;
    return b;
  },
  sweepBounds: (w, c) => window.wallProfileApi.getWallBounds(w, c),
  edgeRole: e => (e.heightBounds ? "light" : null),
  edgeBounds: e => ({ bottom: e.heightBounds?.bottom ?? -Infinity, top: e.heightBounds?.top ?? Infinity }),
  floorAt: c => { const v = Number(c?.level?.elevation?.base ?? c?.level?.elevation?.bottom); return Number.isFinite(v) ? v : 0; },
  eye: t => { const d = t.document ?? t; return Number(d.elevation ?? 0) + (d.testHeight ?? 5 * Math.max(d.width ?? 1, d.height ?? 1)); }
};
window.game = {
  settings: {
    register: (m, k, o) => { settings[k] = o.default; },
    get: (m, k) => settings[k], set: (m, k, v) => { settings[k] = v; }
  },
  keybindings: { register() {} },
  i18n: { localize: k => k, format: k => k },
  user: { isGM: true },
  modules: { get: id => (id === "wall-profile" ? { active: true, api: window.wallProfileApi } : (window.__mod ??= {})) }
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
  // As in Foundry 14: a surface across the line from the light's icon to the point leaves the point unlit.
  testPoint({ x, y, elevation = 0 }) {
    const from = this.data.elevation ?? 0;
    for (const s of window.__surfaces ?? []) {
      if ((from < s.elevation) === (elevation < s.elevation)) continue;
      const t = (s.elevation - from) / (elevation - from), at = [this.data.x + (x - this.data.x) * t, this.data.y + (y - this.data.y) * t];
      if (s.rings.filter(r => new PIXI.Polygon(r).contains(...at)).length % 2) return false;
    }
    return this.shape.contains(x, y);
  }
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
    const k = this.sweepReach ?? 60;
    this.shape = new FakePolygon([o.x - k, o.y - k, o.x + k, o.y - k, o.x + k, o.y + k, o.x - k, o.y + k]);
    if (window.__polygonEdges) this.shape.edges = new Set([...canvas.edges.values()].filter(e => !e.skip).map(e => ({ ...e })));
  }
  _getPolygonConfiguration() { return { type: "light", radius: this.radius }; }
  _configureShaders() { return { background: FakeShader, coloration: FakeShader, illumination: FakeIllumination }; }
  _updateGeometry() { this.meshShape = this.shape; }
  destroy() { this.destroyed = true; }
}
class EffectsCanvasGroup {
  lightSources = new Map();
  testInsideLight(p) { return [...this.lightSources.values()].some(s => s.testPoint(p)); }
}
class AmbientLight { constructor() { this.field = { cleared: 0, clear() { this.cleared++; } }; } _refreshField() { this.fieldPoints = this.lightSource?.shape?.points?.length; } _onDragLeftMove() {} _onDragLeftDrop() {} }
class LightingLayer { getSnappedPoint(point) { return point; } }
class AmbientLightConfig {}
window.CONFIG = { ...window.CONFIG, AmbientLight: { documentClass: class {} } };
window.foundry = { canvas: { sources: { PointLightSource }, groups: { EffectsCanvasGroup, CanvasVisibility: class { refreshVisibility() {} refresh() {} } }, placeables: { AmbientLight }, layers: { LightingLayer } }, applications: { sheets: { AmbientLightConfig }, apps: { DocumentSheetConfig: { registerSheet() {} } } }, utils: { hasProperty: () => false } };
const app = new PIXI.Application({ width: 64, height: 64, antialias: false });
window.canvas = {
  app, ready: true, dimensions: { size: 100, distance: 5, rect: new PIXI.Rectangle(-600, -600, 1200, 1400) }, interface: new PIXI.Container(),
  perception: { calls: [], update(o) { this.calls.push(o); } }, edges: new Map(), level: null, effects: new EffectsCanvasGroup()
};
window.__ready = true;
</script></body></html>`;

let result, logs;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    logs = collectLogs(page);
    await serve(page, "http://t", page_html);
    await gotoLiveGL(page, "http://t/");
    result = await page.evaluate(async () => {
      const roofs = (await pageImport("http://t/test/render/roofs-page.js")).roofs;
      const geo = { ...await pageImport("http://t/scripts/core/soft-shadows/geometry.js"), ...await pageImport("http://t/scripts/core/soft-shadows/wall-graph.js") };
      const soft = await pageImport("http://t/scripts/effects/soft-shadows/index.js");
      const { settleEdges } = await pageImport("http://t/scripts/host/walls/edge-clock.js");
      const lc = await pageImport("http://t/scripts/ui/light-sheet/index.js");
      await pageImport("http://t/scripts/effects/volumes/index.js");
      const { defineFeature } = await pageImport("http://t/scripts/host/lifecycle/feature.js");
      for (const id of ["spot", "directional"]) defineFeature({ id, isActive: () => true });
      const { host } = await pageImport("http://t/scripts/host/index.js");
      soft.feature.registerSettings();
      (await pageImport("http://t/scripts/ui/canvas/keys.js")).feature.registerSettings();
      const exposure = await pageImport("http://t/scripts/effects/exposure.js");
      // The runner's part of the host: one listed part asks another for its diagnosis.
      const given = { ...host, diagnose: () => exposure.feature.diagnose() };
      const settings = await pageImport("http://t/scripts/host/settings/values.js");
      for (const part of [settings, await pageImport("http://t/scripts/light/shape/finish.js"), await pageImport("http://t/scripts/light/look/blend.js"), soft, exposure, lc]) part.feature.init(given);
      const api = window.__api = soft.feature.ready();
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
      const rt = u.penumbraMask;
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
        const cpu = geo.maskVisibility({ graph, loc }, light, x, y);
        const e = Math.abs(gpu - cpu);
        n++; sum += e; max = Math.max(max, e); if (e > 0.05) big++;
      }
      out.mask = { N, mean: sum / n, max, bigFrac: big / n, face: loc.face };
      // A spot check of orientation: the pillar's shadow is above the light (smaller y).
      const at = (x, y) => { const i = Math.floor((x - rect[0]) / rect[2] * N), j = Math.floor((y - rect[1]) / rect[3] * NH); return px[(j * N + i) * 4] / 255; };
      // Finite shadows: a 10 ft wall (Wall Profile's bounds) under a light at 20 ft.
      // Wall Profile drops it from Foundry's sweep (skip: true here), so the module
      // must bring it back with its height. 20 px per ft: light z 400 px, wall top
      // 200 px, wall 100 px from the light → shadow 100·200/(400 − 200) = 100 px.
      {
        // Exactly the v14 wall seen in the user's world: edge id "wall.<id>", no
        // `object`; its bounds through Wall Profile's getWallBounds.
        const lowDoc = { flags: { tagger: {} }, testBounds: { top: 10, bottom: 0 } };
        canvas.walls = { get: id => (id === "lowW" ? { document: lowDoc } : undefined) };
        canvas.edges.set("wall.lowW", { id: "wall.lowW", type: "wall", a: { x: -60, y: 200 }, b: { x: 100, y: 200 }, light: 20, direction: 0, skip: true });
        const hl = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.high" });
        hl.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 20 });
        api.flush();
        const mrt = api.maskFor(hl), M = mrt.width, MH = mrt.height, mp = canvas.app.renderer.extract.pixels(mrt);
        const mrect = api.maskRect(hl);
        const occ = (x, y) => mp[(Math.floor((y - mrect[1]) / mrect[3] * MH) * M + Math.floor((x - mrect[0]) / mrect[2] * M)) * 4] / 255;
        const dg = api.diagnose(hl);
        out.finite = { near: occ(20, 240), mid: occ(20, 280), beyond: occ(20, 330), heights: dg.heights, wall: dg.walls?.find(w => w.id === "wall.lowW") };
        {
          const T = soft._test, state = T.stateOf(hl), hides = T.lowShadowTest(hl);
          out.finite.rules = { finite: state.heights.finite, shadow: T.lowWallHides(hides, 20, 250), end: T.lowWallHides(hides, 20, 310), before: T.lowWallHides(hides, 20, 150), wrapped: state.detectShape !== state.hardShape };
        }
        hl.destroy();
        // The same wall with no height of its own: infinite by default; with Wall
        // Profile's Default Wall Height of 10 ft, the same finite shadow.
        delete lowDoc.testBounds;
        canvas.edges.get("wall.lowW").skip = false;   // a full-height wall: in Foundry's own sweep
        const run = h => {
          window.wallProfileApi.testDefault = h;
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
        window.wallProfileApi.testDefault = 0;
        {
          const mk = preview => { const l = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.rebuilt" }); if (preview) l.isPreview = true; l.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false, elevation: 20 }); return l; };
          const at = (l, x, y) => { const rt = api.maskFor(l), rc = api.maskRect(l); const px = canvas.app.renderer.extract.pixels(rt); return px[(Math.floor((y - rc[1]) / rc[3] * rt.height) * rt.width + Math.floor((x - rc[0]) / rc[2] * rt.width)) * 4] / 255; };
          const a = mk(); api.flush();
          const rtA = api.maskFor(a), before = at(a, 20, 330);
          a.destroy();
          const b = mk();
          const same = api.maskFor(b) === rtA, kept = at(b, 20, 330);
          api.flush();
          const after = at(b, 20, 330);
          b.destroy();
          const p = mk(true), preview = api.maskFor(p) !== rtA; p.destroy();
          out.handover = { same, before, kept, after, preview };
        }
        canvas.edges.delete("wall.lowW");
        delete canvas.walls;
        api.flush();
      }
      // Wall Profile on v14: heights through its getWallBounds.
      // A hanging wall 8 → 33 ft, 100 px from a 20 ft light: light passes under
      // it out to 100·160/(400 − 160) ≈ 67 px, then shadow.
      {
        // v14 edge: id "wall.<id>", no `object`; the Wall is found through canvas.walls.
        const hangDoc = { flags: {}, testBounds: { bottom: 8, top: 33 } };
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
        api.flush();
      }
      // Token light: the bulb sits at the top of the token (1×1 on a 5 ft grid =
      // 5 ft = 100 px). A 2 ft wall (40 px) 100 px away: shadow 100·40/60 ≈ 67 px.
      {
        canvas.edges.set("low2", { id: "low2", type: "wall", a: { x: -60, y: 200 }, b: { x: 100, y: 200 }, light: 20, direction: 0,
          object: { document: { flags: {}, testBounds: { top: 2 } } } });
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
        // Shadow Tint: previewed from the sheet, black or junk is none.
        const tintEl = form.querySelector('[name="flags.penumbra.shadows.tint"]');
        out.sheet.tintField = !!tintEl;
        tintEl.value = "#336699"; tintEl.dispatchEvent(new Event("input", { bubbles: true }));
        out.sheet.tintPreview = api.config(tok).tint;
        const dimEl = form.querySelector('[name="flags.penumbra.shadows.tintDim"]');
        out.sheet.tintDim = [api.config(tok).tintDim];
        dimEl.checked = true; dimEl.dispatchEvent(new Event("change", { bubbles: true }));
        out.sheet.tintDim.push(api.config(tok).tintDim);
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
      // Bulb rings: a dotted circle at each point light's bulb size, on the interface layer (Lighting layer active).
      {
        const light = new PIXI.Container();
        light.document = { documentName: "AmbientLight", id: "ring", uuid: "Scene.s.AmbientLight.ring", flags: {}, x: 20, y: 100, config: { bright: 300, dim: 450 } };
        light.renderFlags = { set() {} };
        light.lightSource = src;
        const keepObj = src.object;
        src.object = light;
        const keep = { iface: canvas.interface, lighting: canvas.lighting, gm: game.user };
        canvas.interface = new PIXI.Container();
        canvas.lighting = { active: true, placeables: [light], preview: { children: [] }, get(id) { return this.placeables.find(l => l.document.id === id); } };
        game.user = { isGM: true };
        Hooks.callAll("refreshAmbientLight", light);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const g = canvas.interface.children.find(c => c instanceof PIXI.Graphics);
        const b = g?.getLocalBounds();
        out.ring = { drawn: !!g && g.visible && g.geometry.graphicsData.length > 0, w: b?.width ?? 0, cx: b ? b.x + b.width / 2 : null, size: game.settings.get("penumbra", "softShadows.bulbSize") / 2 };
        // Faint (×0.3) unless selected; a dragged light's ring on its drag copy; spotlights and directional lights too.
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
          canvas.lighting.preview = { children: [] }; light.controlled = false;
          light.document.flags = { penumbra: { spot: { role: "source" }, shadows: { bulb: 1 } } };
          Hooks.callAll("refreshAmbientLight", light); await frames();
          out.ring.spot = box();
          // A spotlight's outline (its shape, shadows cut in) while its lamp or its target is selected.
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
            canvas.lighting.preview = { children: [] };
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
        // On a slow machine the walls' update once still falls in the moment above with Soft Shadows off, and leaves the light hard.
        src.initialize({ ...src.data }); src.draw(); api.flush();
      }
      // Penumbra's own light types finish their shapes through light/shape/finish.js
      // and the protocol: a spotlight-like source clipped to a pool, with its own
      // potential; a directional-like source with a bulb far away.
      {
        const { finishShapes } = await pageImport("http://t/scripts/light/shape/finish.js");
        const { provideMaskService } = await pageImport("http://t/scripts/light/shape/mask-service.js");
        try { provideMaskService({ isSoft: () => false, bulbOf: () => null, shadowTintOf: () => "", tintIsDim: () => false, litTest: () => null, maskOf: () => null, onMaskDrawn: () => () => {} }); }
        catch (err) { out.hook = String(err.message).includes("a provider is already registered"); }
        const Base = foundry.canvas.sources.PointLightSource;
        // Pool: the box x ∈ [-150, 150], y ∈ [0, 400] (around a light at (0, 200)).
        const clipBox = flat => { const out = []; for (let i = 0; i < flat.length; i += 2) out.push(Math.max(-150, Math.min(150, flat[i])), Math.max(0, Math.min(400, flat[i + 1]))); return out; };
        const { recordLightType, descriptorOf } = await pageImport("http://t/scripts/light/descriptor.js");
        const stand = { isType: () => false, patches: [], sourceData: (l, d) => ({ state: null, data: d }), writeUniforms() {}, log() {} };
        recordLightType({
          ...stand, id: "spotlike", sizeUnit: "px",
          potential: { key: "test", glsl: "uniform float uTest;\nfloat penumbraPotential(vec2 uv) { if (length(uv * 2.0 - 1.0) > 1.0) return -1.0; if (uv.y < 0.3) return 0.0; return uTest; }\n", uniforms: { uTest: 0 } }, potentialUniforms: () => ({ uTest: 0.5 }),
          clipShape: (source, flat) => clipBox(flat),
          softSpec: (source, base) => ({ heights: { ...base.heights, z: 30, floor: 10, on: true } })
        });
        recordLightType({
          ...stand, id: "dirlike", sizeUnit: "deg",
          // With `ground`, parallel rays from 45° up.
          softSpec: () => ({ x: far.x, y: far.y, bulb: R, range: far.range, ...(ground ? { farDir: [Math.cos(t), Math.sin(t), D] } : {}), heights: { z: ground ? D / 20 : null, floor: 0 }, rect: rectD, maxTexels: 400,
            lit: [-400, -300, 400, -300, 400, 300, -400, 300], detect: "hard", hull: true, skipBounds: true, followView: follow })
        });
        class SpotLike extends Base {
          constructor(...args) { super(...args); descriptorOf(this).lightType = "spotlike"; }
          _createShapes() { super._createShapes(); this.shape.points = clipBox(this.shape.points); finishShapes(this); }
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
        let follow = false, ground = null;
        const rectD = [-400, -300, 800, 600];
        class DirLike extends Base {
          constructor(...args) { super(...args); descriptorOf(this).lightType = "dirlike"; }
          _createShapes() { super._createShapes(); finishShapes(this); }
        }
        settleEdges();   // the walls set up so far are the scene's static walls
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
          const e = Math.abs(geo.combineMask(mp[o] / 255, mp[o + 1] / 255) - geo.maskVisibility({ graph: g, loc }, far, x, y));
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
        // Heightmaps' ground: a block 100 px tall in the open, which shades what lies east-south-east of it.
        {
          const block = tall => ({ x0: -400, y0: -300, cell: 10, cols: 80, rows: 60, floor: 0, max: tall, tolerance: 0.5,
            h: Float32Array.from({ length: 4800 }, (_, n) => { const x = -395 + 10 * (n % 80), y = -295 + 10 * Math.floor(n / 80); return x > -350 && x < -310 && y > 100 && y < 160 ? tall : 0; }) });
          const modules = game.modules.get;
          game.modules.get = id => (id === "heightmaps" ? { active: true, api: { ground: () => ground } } : modules(id));
          const at = (x, y) => {
            dl.initialize({ x: -1200, y: -300, bright: 2000, dim: 2000, walls: true, angle: 360, disabled: false });
            dl.draw(); api.flush();
            const rt = api.maskFor(dl), rect = api.maskRect(dl), px = canvas.app.renderer.extract.pixels(rt);
            return px[(Math.floor((y - rect[1]) / rect[3] * rt.height) * rt.width + Math.floor((x - rect[0]) / rect[2] * rt.width)) * 4] / 255;
          };
          const behind = [-255, 157], past = [-180, 185];
          ground = block(5);
          out.hills = { behind: at(...behind), past: at(...past) };
          // The same shade on a Bounce grid: each cell against the mask, where no wall shades it.
          const { MASK_SERVICE } = await pageImport("/scripts/effects/soft-shadows/service.js");
          const grid = { rect: { x: -400, y: -300, width: 800, height: 600 }, cell: 25, w: 32, h: 24 };
          const cellAt = (cells, x, y) => cells[Math.floor((y + 300) / 25) * 32 + Math.floor((x + 400) / 25)];
          const inMask = () => {
            const rt = api.maskFor(dl), rect = api.maskRect(dl), px = canvas.app.renderer.extract.pixels(rt);
            return (x, y) => px[(Math.floor((y - rect[1]) / rect[3] * rt.height) * rt.width + Math.floor((x - rect[0]) / rect[2] * rt.width)) * 4] / 255;
          };
          const worst = cells => {
            const mask = inMask();
            let most = 0, dark = 0;
            for (let j = 14; j < 24; j++) for (let i = 0; i < 9; i++) {
              const x = -400 + 25 * (i + 0.5), y = -300 + 25 * (j + 0.5);
              most = Math.max(most, Math.abs(cellAt(cells, x, y) - mask(x, y)));
              if (cellAt(cells, x, y) > 0.5) dark++;
            }
            return { most, dark };
          };
          const shade = MASK_SERVICE.groundShade(dl), first = shade.cells(grid);
          out.bounce = { first: worst(first), again: shade.cells(grid) === first };
          // The light turns: the old cells at once, the new ones when the card has them.
          dl.initialize({ x: -1200, y: -300, bright: 2000, dim: 2000, walls: true, angle: 360, disabled: false });
          ground = block(2);
          at(...behind);
          const moved = MASK_SERVICE.groundShade(dl);
          let late = 0;
          out.bounce.movedKey = moved.key !== shade.key;
          out.bounce.stale = moved.cells(grid, () => { late++; }) === first;
          for (let i = 0; i < 100 && !late; i++) { canvas.app.ticker.update(performance.now()); await new Promise(r => setTimeout(r, 10)); }
          out.bounce.late = late;
          out.bounce.second = worst(moved.cells(grid));
          out.bounce.glError = canvas.app.renderer.gl.getError();
          ground = null;
          at(...behind);
          out.bounce.none = MASK_SERVICE.groundShade(dl);
          ground = block(5);
          at(...behind);
          const draws = soft._test.perf().draws;
          at(...behind);
          out.hills.drawnAgain = soft._test.perf().draws - draws;
          ground = block(1);   // a stroke of the Terrain Editor: a new grid
          out.hills.lowered = at(...behind);
          ground = null;
          out.hills.none = at(...behind);

          // A lamp 8 ft up beside a 4 ft wall: on level ground at 0, and all of it on a plateau at 40, where Foundry
          // sweeps past the wall. The wall's shadow then falls into a valley behind it.
          const saved = canvas.edges;
          const plain = heightOf => ({ x0: -1000, y0: -1000, cell: 10, cols: 200, rows: 200, floor: 0, max: 40, tolerance: 0.5, h: Float32Array.from({ length: 40000 }, (_, n) => heightOf(-995 + 10 * (n % 200))) });
          const lampOver = (id, bottom, field, elevation = 8, missed = false) => {
            ground = field;
            canvas.edges = new Map([["w", { id: "w", a: { x: 50, y: -80 }, b: { x: 50, y: 80 }, light: 20, sight: 20, type: "wall", skip: missed, object: { document: { documentName: "Wall", door: 0, testBounds: { bottom, top: bottom + 4 } } } }]]);
            Hooks.callAll("wallProfile.edgesChanged");
            const src = new foundry.canvas.sources.PointLightSource({ sourceId: id });
            src.object = { document: { documentName: "AmbientLight", elevation, flags: { penumbra: { shadows: { bulb: 0.04 } } }, config: {} } };
            src.initialize({ x: 0, y: 0, bright: 300, dim: 300, walls: true, angle: 360, disabled: false });
            src.draw(); api.flush();
            const rt = api.maskFor(src), px = canvas.app.renderer.extract.pixels(rt);
            const rect = api.maskRect(src), row = Math.floor(-rect[1] / rect[3] * rt.height), dark = Array.from({ length: rt.width }, (_, i) => px[(row * rt.width + i) * 4] / 255);
            const edge = dark.findLastIndex(v => v > 0.5);
            const out = { dark, reach: rect[0] + (edge + 1) / rt.width * rect[2] };
            src.destroy();
            return out;
          };
          out.mesa = {
            level: lampOver("level", 0, null), flat: lampOver("flat", 0, plain(() => 0)), mesa: lampOver("mesa", 40, plain(() => 40), 8, true),
            valley: lampOver("valley", 40, plain(x => (x < 52 ? 40 : 36))), low: lampOver("low", 36, plain(x => (x < 30 ? 40 : 36)))
          };
          ground = null;
          canvas.edges = saved;
          Hooks.callAll("wallProfile.edgesChanged");
          game.modules.get = modules;
        }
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
            const e = Math.abs(geo.combineMask(mp2[(j * m2.width + i) * 4] / 255, mp2[(j * m2.width + i) * 4 + 1] / 255) - geo.maskVisibility({ graph: g, loc }, far, x, y));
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
        out.roofs = await roofs({ api, geo, soft, Base, stand, recordLightType, descriptorOf, finishShapes, settleEdges });
        canvas.edges.clear();
        for (const [k, v] of saved) canvas.edges.set(k, v);
        canvas.effects.lightSources.set(src.sourceId, src);
        api.flush();
      }
      {
        // A door swinging (a new, then moving edge): the static walls are drawn once into a base texture and
        // copied; only the door is drawn each frame. The result must match drawing everything from scratch.
        settleEdges();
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
        settleEdges();   // the door has stopped: it's a static wall now
        init();
        const still = grab();
        let diff = 0;
        for (let i = 0; i < still.length; i++) diff = Math.max(diff, Math.abs(still[i] - moving[i]));
        out.door.diff = diff;
        out.door.baseFreed = !st.baseRt;
        // A light at floor height, with only a door's leaf in its way: the rules follow the mask, as with a low wall.
        // The stand-in for Foundry's sweep reaches 60 px and stops at nothing.
        canvas.edges.set("leaf", { id: "leaf", type: "wall", a: { x: 0, y: 130 }, b: { x: 40, y: 130 }, light: 20, direction: 0 });
        init();
        const others = [...canvas.effects.lightSources];
        canvas.effects.lightSources.clear();
        canvas.effects.lightSources.set(light.sourceId, light);
        const litAt = (x, y) => canvas.effects.testInsideLight({ x, y, elevation: 0 });
        const { z, finite, dynamic } = st.heights;
        out.door.rules = { z, finite, dynamic, behind: litAt(20, 152), inFront: litAt(20, 115), beside: litAt(72, 110) };
        canvas.effects.lightSources.clear();
        for (const [k, v] of others) canvas.effects.lightSources.set(k, v);
        canvas.edges.delete("leaf");
        light.destroy();
        canvas.edges.delete("door");
        settleEdges();
        api.flush();
      }
      {
        // Walls that stop close their room again with no change to a light: a closed box moved whole, and the last wall
        // of a room swung shut like a door. Time passes as in the world, with no settleEdges.
        const light = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.settle" });
        const init = () => light.initialize({ x: 20, y: 100, bright: 300, dim: 450, walls: true, angle: 360, disabled: false });
        canvas.effects.lightSources.set(light.sourceId, light);
        const put = (id, ax, ay, bx, by) => canvas.edges.set(id, { id, type: "wall", a: { x: ax, y: ay }, b: { x: bx, y: by }, light: 20, direction: 0 });
        const box = (x, y) => { put("box0", x, y, x + 100, y); put("box1", x + 100, y, x + 100, y + 100); put("box2", x + 100, y + 100, x, y + 100); put("box3", x, y + 100, x, y); };
        // Alpha is a sealed room's own channel; extract divides the others by it.
        const sealedAt = (x, y) => {
          const rt = api.maskFor(light), rect = api.maskRect(light), p = canvas.app.renderer.extract.pixels(rt);
          return p[(Math.floor((y - rect[1]) / rect[3] * rt.height) * rt.width + Math.floor((x - rect[0]) / rect[2] * rt.width)) * 4 + 3] / 255;
        };
        // The test runs the clock, a 60 fps frame at a time, so a slow machine sees every step.
        const ticker = canvas.app.ticker;
        let clock = performance.now();
        performance.now = () => clock;
        const wait = ms => { for (const end = clock + ms; clock < end;) { clock += 16; ticker.update(clock); } };
        const P = soft._test.perf(), st = soft._test.stateOf;
        box(-300, 200); settleEdges(); init(); api.flush();
        const placed = sealedAt(-250, 250);
        box(-300, 260); init(); api.flush();
        const calls = canvas.perception.calls.length;
        const fade = [];
        for (let k = 0; k < 60; k++) { wait(16); api.flush(); fade.push(sealedAt(-250, 310)); }
        const moved = sealedAt(-250, 310), seen = canvas.perception.calls.slice(calls).filter(c => c.refreshVision).length;
        const drawn = P.draws;
        wait(700); api.flush();
        out.settle = { placed, moved, fade, seen, extraDraws: P.draws - drawn };
        // The box's left wall as a door hinged at its lower end, shut over a few steps with pauses shorter than the wait.
        const leaf = t => put("box3", -300, 360, -300 - 100 * Math.sin(t), 360 - 100 * Math.cos(t));
        leaf(1.5); settleEdges(); init(); api.flush();
        const open = sealedAt(-250, 310);
        let closedEarly = 0;
        for (const t of [1, 0.5, 0]) { leaf(t); init(); api.flush(); wait(100); closedEarly = Math.max(closedEarly, sealedAt(-250, 310)); }
        wait(1000); api.flush();
        out.settle.door = { open, closedEarly, shut: sealedAt(-250, 310), base: !!st(light).baseRt };
        canvas.effects.lightSources.delete(light.sourceId);
        light.destroy();
        for (let i = 0; i < 4; i++) canvas.edges.delete(`box${i}`);
        settleEdges();
        delete performance.now;
        ticker.lastTime = performance.now();
      }
      {
        // Bounce's own plan over the real masks: a lamp 8 ft up, a box one square wide whose walls get lower, and a pillar.
        const saved = { edges: [...canvas.edges], sources: [...canvas.effects.lightSources], walls: canvas.walls };
        canvas.edges.clear(); canvas.effects.lightSources.clear();
        const { _simple } = await pageImport("http://t/scripts/effects/bounce/index.js");
        const { simpleState } = _simple, docs = new Map();
        canvas.walls = { get: id => (docs.has(id) ? { document: docs.get(id) } : undefined) };
        canvas.dimensions.sceneRect = { x: 0, y: 0, width: 1400, height: 1100 };
        canvas.scene = { id: "low", walls: [], lights: [] };
        canvas.environment = { weights: { dim: 0.25 } };
        canvas.colors = { ambientDarkness: { rgb: [0, 0, 0] }, ambientBrightest: { rgb: [1, 1, 1] } };
        canvas.effects.illumination = { lights: new PIXI.Container() };
        const wall = (id, ax, ay, bx, by, top, lampAt) => {
          docs.set(id, { id, flags: {}, testBounds: { top } });
          canvas.edges.set(`wall.${id}`, { id: `wall.${id}`, type: "wall", a: { x: ax, y: ay }, b: { x: bx, y: by }, light: 20, move: 20, direction: 0, skip: top < lampAt });
        };
        const box = (n, x0, y0, x1, y1, tops, lampAt) => [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]].forEach((c, k) => wall(`${n}${k}`, ...c, tops[k], lampAt));
        const lamp = new foundry.canvas.sources.PointLightSource({ sourceId: "AmbientLight.low" });
        lamp.object = { document: { documentName: "AmbientLight", id: "low", uuid: "low", elevation: 8, config: {}, flags: { penumbra: { shadows: { tint: "#3355aa", tintDim: false }, bounce: { mode: "on", strength: 1, dim: false } } } } };
        lamp.sweepReach = 800;
        canvas.effects.lightSources.set(lamp.sourceId, lamp);
        const shot = () => {
          const m = simpleState.mesh, rt = PIXI.RenderTexture.create({ width: 1400, height: 1100 });
          canvas.app.renderer.render(m, { renderTexture: rt });
          const p = canvas.app.renderer.extract.pixels(rt); rt.destroy(true);
          return (x, y) => Math.max(...p.slice((y * 1400 + x) * 4, (y * 1400 + x) * 4 + 3)) / 255;
        };
        const all = top => [top, top, top, top];
        const plan = (tops, { dim = false, elevation = 8 } = {}) => {
          canvas.edges.clear(); docs.clear();
          box("low", 400, 800, 500, 900, tops, elevation); box("pillar", 700, 650, 800, 750, all(Infinity), elevation);
          const doc = lamp.object.document;
          doc.elevation = elevation; doc.flags.penumbra.shadows.tintDim = dim; doc.flags.penumbra.bounce.dim = dim;
          settleEdges();
          lamp.initialize({ x: 450, y: 550, bright: 400, dim: 800, walls: true, angle: 360, disabled: false, elevation, attenuation: 0.5, luminosity: 0.5 });
          api.flush();
          _simple.rebuildSimple({ instant: true });
          const area = simpleState.ids[Math.floor(850 / simpleState.grid.cell) * simpleState.grid.w + Math.floor(450 / simpleState.grid.cell)];
          const lifts = Object.fromEntries(["AmbientLight.low", "tint.AmbientLight.low"].map(l => [l, Math.max(0, ...simpleState.entries.filter(e => e.light === l && e.areaId === area).map(e => e.lift))]));
          const at = shot();
          return { bounce: lifts["AmbientLight.low"], tint: lifts["tint.AmbientLight.low"], inside: at(450, 850), corner: at(480, 880), beside: at(540, 850), pillar: at(750, 700), token: _simple.simpleLitAt(450, 850) };
        };
        out.low = {
          three: plan(all(3)), four: plan(all(4)), six: plan(all(6)), level: plan(all(8)), taller: plan(all(20)), noTop: plan(all(Infinity)),
          oneSide: plan([Infinity, 3, Infinity, Infinity]), dim: plan(all(3), { dim: true }), dimTall: plan(all(8), { dim: true }), flat: plan(all(3), { elevation: 0 })
        };
        // The same box under a directional light from the north, low enough that its walls shade all of the floor inside.
        const { recordLightType, setTypeState } = await pageImport("http://t/scripts/light/descriptor.js");
        const { DIRECTIONAL_TYPE } = await pageImport("http://t/scripts/light/types/directional/type.js");
        recordLightType(DIRECTIONAL_TYPE);
        const day = (top, altitude, roofs = []) => {
          lamp.object.document.flags.penumbra.directional = { enabled: true, type: "directional", altitude };
          lamp.object.document.flags.penumbra.lightType = "directional";
          setTypeState(lamp.object, "directional", { rotation: 0, toLight: 270, altitude });
          canvas.scene.getSurfaces = () => roofs;
          const { tint, bounce } = plan(all(top));
          return { tint, bounce };
        };
        const roof = { key: "roof", elevation: 9, region: { polygons: [new PIXI.Polygon([400, 800, 500, 800, 500, 900, 400, 900])], levels: [] } };
        out.low.day = { three: day(3, 20), six: day(6, 20), noTop: day(Infinity, 20), roofed: day(3, 20, [roof]), type: (await pageImport("http://t/scripts/host/scene/lights.js")).typeInForce(lamp.object.document) };
        canvas.effects.lightSources.delete(lamp.sourceId); lamp.destroy();
        canvas.edges.clear();
        for (const [k, v] of saved.edges) canvas.edges.set(k, v);
        for (const [k, v] of saved.sources) canvas.effects.lightSources.set(k, v);
        canvas.walls = saved.walls;
        delete canvas.scene; delete canvas.environment; delete canvas.colors;
        settleEdges();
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
        // 0.51.4: the shape drawn is pulled in 1.5 px off its edge (walls).
        {
          const g0 = mesh0?.geometry.getBuffer("aVertexPosition").data ?? [], d0 = soft._test.stateOf(src)?.detectShape?.points ?? [];
          const minX = a => { let m = Infinity; for (let i = 0; i < a.length; i += 2) m = Math.min(m, a[i]); return m; };
          out.visionInset = +(minX(g0) - minX(d0)).toFixed(2);
        }
        out.softVision = { fall: mesh0?.shader.uniforms.uFall, radii: [...(mesh0?.shader.uniforms.uRadii ?? [])], meshes: n, emptyDuring: during === 0, after: src.shape.points.length, box: light.children.indexOf(soft._test.softVision.box), lit: +at(20, 100).toFixed(2), umbra: +at(0, -300).toFixed(2), mid };
        // Most of the bulb hidden (mask R): 0.7 leaves 0.3 of its light, fully seen; 0.875 leaves an eighth, half seen.
        for (const [name, hidden] of [["third", 0xb30000], ["eighth", 0xdf0000]]) {
          const q = PIXI.RenderTexture.create({ width: 4, height: 4 });
          canvas.app.renderer.render(new PIXI.Graphics().beginFill(hidden).drawRect(0, 0, 4, 4).endFill(), { renderTexture: q });
          mesh0.shader.uniforms.uMask = q;
          canvas.app.renderer.render(light, { renderTexture: rtv, clear: true, transform: m });
          const p2 = canvas.app.renderer.extract.pixels(rtv);
          out.softVision[name] = +(p2[(Math.floor((100 - y0) * W / span) * W + Math.floor((20 - x0) * W / span)) * 4] / 255).toFixed(2);
          q.destroy(true);
        }
        // 0.52.4: the mask read one texel towards the light. A mask whose texels straddle a wall line (left half shadow):
        // a point where the blurred texels read mostly shadow is part seen; read a texel towards the light it is fully seen. Deep shadow stays dark.
        {
          const u = mesh0.shader.uniforms, keep = { mask: u.uMask, rect: [...u.uRect], toward: [...u.uToward], nudge: u.uNudge, fall: u.uFall };
          const q = PIXI.RenderTexture.create({ width: 8, height: 8 });
          canvas.app.renderer.render(new PIXI.Graphics().beginFill(0xff0000).drawRect(0, 0, 4, 8).endFill(), { renderTexture: q, clear: true });
          u.uMask = q; u.uRect = new Float32Array([-420, -300, 800, 800]); u.uFall = 0;
          u.uToward.set([400, 100, 1]);
          const read = nudge => { u.uNudge = nudge; canvas.app.renderer.render(light, { renderTexture: rtv, clear: true, transform: m }); const p = canvas.app.renderer.extract.pixels(rtv); return y => x => p[(Math.floor((y - y0) * W / span) * W + Math.floor((x - x0) * W / span)) * 4] / 255; };
          const before = read(0)(100)(-55), after = read(100)(100)(-55), deep = read(100)(100)(-340);
          out.softVision.nudge = { before: +before.toFixed(2), after: +after.toFixed(2), deep: +deep.toFixed(2), set: keep.nudge > 0 && keep.toward[2] === 1 };
          u.uMask = keep.mask; u.uRect = new Float32Array(keep.rect); u.uToward.set(keep.toward); u.uNudge = keep.nudge; u.uFall = keep.fall;
          q.destroy(true);
        }
        // The lamp's falloff inside its mask too (0.50.44): dim radius 70, Attenuation 1, the pixel about 53 px out: 1 − smoothstep(0, 1, 53/70) ≈ 0.15 lit, 0.6 seen.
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
          const g = new PIXI.Graphics().beginFill(0xffffff).drawCircle(32, 32, 32).endFill();
          const tex = canvas.app.renderer.generateTexture(g, { region: new PIXI.Rectangle(0, 0, 64, 64) });
          const sprite = new PIXI.Sprite(tex);
          sprite.anchor.set(0.5); sprite.position.set(200, 0); sprite.scale.set(-100 / 64, 100 / 64);
          const keepTokens = canvas.tokens;
          canvas.tokens = { placeables: [{ document: { x: 150, y: -50, width: 1, height: 1, elevation: 0, testHeight: 6 }, w: 100, h: 100, mesh: sprite }] };
          // A lamp 20 ft up, 400 px north of the token, and a 12 ft wall halfway: its shadow is 4 ft tall at the token.
          const geo = { ...await pageImport("http://t/scripts/core/soft-shadows/geometry.js"), ...await pageImport("http://t/scripts/core/soft-shadows/wall-graph.js") };
          const k = canvas.dimensions.size / canvas.dimensions.distance;
          const lamp = { x: 200, y: -400, r: 5, range: 1e9, z: 20 * k, floor: 0 };
          const graph = geo.buildWallGraph([{ ax: 0, ay: -200, bx: 400, by: -200, weight: 1, oneWay: 0, topA: 12 * k, topB: 12 * k, botA: -Infinity, botB: -Infinity }]);
          const walls = { graph, loc: geo.locateLight(graph, lamp.x, lamp.y) };
          const fake = { penumbra: { lightType: "point", hardShape: null, reach: null, segments: null, goboBase: null } };
          fake[soft._test.KEY] = { on: true, heights: { finite: 1 }, maskParts: { light: lamp, rooms: walls, walls: [walls] }, detectShape: { contains: () => true } };
          const corners = soft._test.tokenPictureCorners(canvas.tokens.placeables[0]);
          soft._test.revealEyes([fake]);
          canvas.app.renderer.render(light, { renderTexture: rtv, clear: true, transform: m });
          const p4 = canvas.app.renderer.extract.pixels(rtv);
          const v = (x, y) => +(p4[(Math.floor((y - y0) * W / span) * W + Math.floor((x - x0) * W / span)) * 4] / 255).toFixed(2);
          out.reveal = { middle: v(200, 0), corner: v(156, -44), corners: corners?.map(Math.round), n: soft._test.softVision.revealed };
          canvas.tokens.placeables[0].document.testHeight = 1;   // its eyes back under the shadow: gone
          soft._test.revealEyes([fake]);
          out.reveal.after = soft._test.softVision.revealed;
          // Its eyes in the light, but out of the viewer's sight by Foundry's rule.
          canvas.tokens.placeables[0].document.testHeight = 6;
          canvas.tokens.placeables[0].isVisible = false;
          soft._test.revealEyes([fake]);
          out.reveal.unseen = soft._test.softVision.revealed;
          canvas.tokens = keepTokens;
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
      out.keptForHandover = !(rt.destroyed === true || rt.baseTexture == null);
      await new Promise(r => setTimeout(r, 1200));
      out.releasedOnDestroy = rt.destroyed === true || rt.baseTexture == null;
      return out;
    });
  } finally {
    await browser.close();
  }
});

test("no page errors", () => {
  expect(logs.filter(l => /PAGEERROR|error/i.test(l))).toEqual([]);
});

describe("walls that have stopped", () => {
  test("a closed box, moved, is a sealed room again with no change to a light, and what players see follows", () => {
    expect(result.settle.placed).toBeGreaterThan(0.95);
    expect(result.settle.moved).toBeGreaterThan(0.95);
    expect(result.settle.seen).toBe(1);
  });
  test("the new state fades in, with no jump", () => {
    const { fade } = result.settle, steps = fade.map((v, i) => v - (fade[i - 1] ?? 0));
    expect(fade.filter(v => v > 0.02 && v < 0.98).length).toBeGreaterThan(10);
    expect(Math.max(...steps)).toBeLessThan(0.1);
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
  });
  test("once still, the masks are left alone", () => {
    expect(result.settle.extraDraws).toBe(0);
  });
  test("a door that shuts a room: open while it swings, sealed once it stops", () => {
    const { open, closedEarly, shut, base } = result.settle.door;
    expect(open).toBeLessThan(0.05);
    expect(closedEarly, "no update before the door has been still").toBeLessThan(0.05);
    expect(shut).toBeGreaterThan(0.95);
    expect(base, "the copy of the still walls is freed").toBe(false);
  });
});

describe("a box with low walls that none of the light lands in", () => {
  test("the tint and the bounce outside fall in, more the lower the walls, evenly over the floor", () => {
    const { three, four, six } = result.low;
    for (const k of ["tint", "bounce", "inside"]) {
      expect(three[k], k).toBeGreaterThan(four[k]);
      expect(four[k], k).toBeGreaterThan(six[k]);
      expect(six[k], k).toBeGreaterThan(0.02);
    }
    expect(three.tint / 0.667, "walls well under half the lamp's height: close to the shade outside").toBeGreaterThan(0.8);
    expect(three.inside).toBeLessThan(three.beside);
    expect(six.tint / 0.667).toBeLessThan(0.5);
    expect(three.corner).toBe(three.inside);
    expect(three.pillar, "the full-height pillar").toBe(0);
  });
  test("walls as tall as the lamp, taller, or with no Top keep it black, and so does a lamp on the floor", () => {
    for (const k of ["level", "taller", "noTop", "flat"]) expect(result.low[k], k).toMatchObject({ tint: 0, bounce: 0, inside: 0 });
  });
  test("one low side lets in a share of what four do", () => {
    const { oneSide, three } = result.low;
    expect(oneSide.tint / three.tint).toBeCloseTo(0.25, 2);
  });
  test("a directional light's falls in too, and not through a roof", () => {
    const { three, six, noTop, roofed, type } = result.low.day;
    expect(type).toBe("directional");
    for (const k of ["tint", "bounce"]) {
      expect(three[k], k).toBeGreaterThan(six[k]);
      expect(six[k], k).toBeGreaterThan(0.05);
      expect([noTop[k], roofed[k]], k).toEqual([0, 0]);
    }
  });
  test("a token inside is seen only with a Dim light box on", () => {
    const { three, dim, dimTall } = result.low;
    expect([three.token, dim.token, dimTall.token]).toEqual([false, true, false]);
    expect(dim.inside, "the look is the same").toBe(three.inside);
  });
});

describe("door moving", () => {
  test("a token behind the leaf is unlit by a light at floor height", () => {
    expect(result.door.rules).toEqual({ z: null, finite: 0, dynamic: 1, behind: false, inFront: true, beside: true });
  });
  test("copied base + moving door = the same mask as drawing it all; base freed once the door stops", () => {
    expect(result.door.diff).toBeLessThanOrEqual(2);
    expect(result.door.baseFreed).toBeTruthy();
  });
});



test("Brightness at 0.5 = 0.25: a light at Brightness 0.5 has its tint (and, without the hook, its illumination) × 0.25; the background layer as core; 1 puts it all back", () => {
  const c = result.curve;
  expect(c.coloration[1]).toBe(0.25);
  expect(c.background[0]).toBe(1);
  expect(c.background[1]).toBe(1);
  expect(c.illumination[1]).toBe(0.25);
  expect(result.curveCore).toBeTruthy();
});

test("the light's outline on the Lighting layer is the shape that counts as lit, not the wide circle, and only on a selected light", () => {
  const o = result.outline;
  expect(o.points).toBeGreaterThan(0);
  expect(o.points).not.toBe(192);
  expect(o.restored).toBeTruthy();
  expect(o.unselectedCleared).toBe(1);
  expect(o.selectedKept).toBeTruthy();
});

test("render mesh built from the light's shape", () => {
  expect(result.meshIsLitShape).toBeTruthy();
});




test("draw-time swap when _configureShaders is bypassed", () => {
  for (const x of result.layersMode) expect(x).toBe("1,true,true,true");
});

test("PIXI-rendered mask matches CPU reference", () => {
  expect(result.mask.mean).toBeLessThan(0.003);
  expect(result.mask.bigFrac).toBeLessThan(0.003);
});







test("a rebuilt light shows its old mask until its own is drawn; a drag preview never takes it (0.53.2)", () => {
  const h = result.handover;
  expect(h.same).toBe(true);
  expect(h.before).toBeGreaterThan(0.95);
  expect(h.kept).toBeGreaterThan(0.95);
  expect(h.after).toBeGreaterThan(0.95);
  expect(h.preview).toBe(true);
});



describe("the light sheet", () => {
  test("Shadow Tint on the sheet (previewed; black is none); Shadow Darkness gone (always 1, an old saved value ignored)", () => {
    const s = result.sheet;
    expect(s.tintField).toBeTruthy();
    expect(s.tintPreview).toBe("#336699");
    expect(s.tintBlack).toBe("");
    expect(s.tintDim, "its Dim light box: off, then ticked").toEqual([false, true]);
    expect(s.noDarkness).toBeTruthy();
    expect(s.legacy.darkness).toBe(1);
  });
  test("per-light sheet section (flags.penumbra.shadows): in the Light tab, live preview (off dims size/darkness, size), dropped on close", () => {
    const s = result.sheet;
    expect(s.section).toBeTruthy();
    expect(s.before).toBe(true);
    expect(s.previewOff).toBeTruthy();
    expect(s.dimmedWhenOff).toBeTruthy();
    expect(s.previewSize).toBe(1.5);
    expect(s.afterClose.mode).toBe("default");
  });
});



test("spotlight-like source: softened through the hook, lit and detection shapes clipped to its pool, heights from its spec", () => {
  const s = result.spotLike;
  expect(s.softened).toBeTruthy();
  expect(s.masked).toBeTruthy();
  expect(s.shaders).toBeTruthy();
  expect(s.litInPool).toBeTruthy();
  expect(s.detectInPool).toBeTruthy();
  expect(s.heights).toMatchObject({ z: 30, floor: 10 });
});

describe("roofs over a closed room", () => {
  test("the mask, the lit share and a ray's own way agree", () => {
    const { checked, maskOff, shareOff } = result.roofs;
    expect(checked).toBeGreaterThan(5000);
    expect(maskOff, "mask against rays").toBe(0);
    expect(shareOff, "litShare against rays").toBe(0);
  });
  test("with a big bulb the picture's soft edges are the lit share's", () => {
    const { between, badCount, bad } = result.roofs.soft;
    expect(between).toBeGreaterThan(300);
    expect(badCount, JSON.stringify(bad)).toBe(0);
  });
  test("tokens: lit under the hole and on the roof, dark under the roof, an island, a second roof and an inner wall's shadow", () => {
    expect(result.roofs.tokens).toEqual({ hole: true, solid: false, island: false, secondRoof: false, wallShadow: false, onRoof: true, outside: true });
  });
  test("a viewer sees the floor under the hole and none under the roof", () => {
    expect(result.roofs.seen.hole).toBeGreaterThan(0.95);
    expect(result.roofs.seen.solid).toBe(0);
  });
  test.each(["lamp", "spot"])("a %s over the roof: the picture is the lit share, shadow, patch and soft edges", which => {
    const { roofs, lit, dark, between, badCount, bad } = result.roofs[which];
    expect(roofs).toBe(1);
    expect(Math.min(lit, dark, between)).toBeGreaterThan(50);
    expect(badCount, JSON.stringify(bad)).toBe(0);
  });
  test("a lamp over the roof lights tokens on it and under its hole, within its reach", () => {
    expect(result.roofs.lamp.tokens).toEqual({ hole: true, solid: false, island: false, onRoof: true, farThroughHole: true, pastReach: false });
  });
  test("a lamp's bounce starts from the floor its light reaches through the hole", () => {
    expect(result.roofs.lampCells).toEqual({ patch: 1, solid: 0, farRoom: 0 });
  });
  test("a lamp under the roof lights the floor and no token on the roof", () => {
    expect(result.roofs.lampUnder.roofs).toBe(0);
    expect(result.roofs.lampUnder.tokens).toEqual({ floor: true, onRoof: false });
  });
  test("a spotlight over the roof lights tokens within its pool alone", () => {
    expect(result.roofs.spot.tokens).toEqual({ hole: true, solid: false, onRoof: true, pastPool: false });
  });
  test("with the roof gone the room is sealed again; with it moved the patch moves", () => {
    expect(result.roofs.gone).toEqual({ hole: false, roofs: null });
    expect(result.roofs.raised).toEqual({ oldPlace: false, newPlace: true });
  });
});

describe("directional-like source", () => {
  test("directional-like source: mask over its rect, hull coverage, PIXI = CPU", () => {
    const d = result.dirLike;
    expect(d.size[0]).toBeLessThanOrEqual(400 + 63);
    expect(d.size[0] / d.maskRect[2]).toBe(0.5);
    expect(d.maskRect[0]).toBeLessThanOrEqual(-400);
    expect(d.maskRect[0] + d.maskRect[2]).toBeGreaterThanOrEqual(400);
    expect(d.mean).toBeLessThan(0.003);
    expect(d.bigFrac).toBeLessThan(0.003);
  });
  test("directional-like: parallel shadow east of the pillar, lit area = its rect, detection = its hard shape", () => {
    const d = result.dirLike;
    expect(d.shadowEast).toBeGreaterThan(0.95);
    expect(d.litWest).toBeLessThan(0.05);
    expect(d.lit).toBeTruthy();
    expect(d.detectHard).toBeTruthy();
  });
});

describe("the ground under a directional light", () => {
  test("a tall block shades the floor away from the light, as far as its height at 45°", () => {
    expect(result.hills.behind).toBeGreaterThan(0.95);
    expect(result.hills.past).toBeLessThan(0.05);
  });
  test("a lighting refresh over the same ground draws nothing again; new ground does", () => {
    expect(result.hills.drawnAgain).toBe(0);
    expect(result.hills.lowered).toBeLessThan(0.05);
    expect(result.hills.none).toBeLessThan(0.05);
  });
});

describe("the ground's shade for Bounce", () => {
  test("each cell of its grid has what the mask draws there", () => {
    expect(result.bounce.first.dark).toBeGreaterThan(3);
    expect(result.bounce.first.most).toBeLessThan(0.2);
    expect(result.bounce.again).toBe(true);
  });
  test("a changed shade gives the last cells at once, and the new ones when the card has them", () => {
    expect(result.bounce).toMatchObject({ movedKey: true, stale: true, late: 1, glError: 0 });
    expect(result.bounce.second.most).toBeLessThan(0.2);
    expect(result.bounce.second.dark).toBeLessThan(result.bounce.first.dark);
  });
  test("none once no ground shades the light", () => { expect(result.bounce.none).toBe(null); });
});

describe("a wall and a lamp on uneven ground", () => {
  test("on a plateau they shade it as on level ground, though Foundry's sweep missed the wall", () => {
    expect(result.mesa.level.reach).toBeGreaterThan(90);
    expect(result.mesa.flat.dark).toEqual(result.mesa.level.dark);
    expect(result.mesa.mesa.dark).toEqual(result.mesa.level.dark);
  });
  test("a shadow that falls into a valley is longer, by the ray over the wall", () => {
    // The lamp is 8 over the plateau, the wall 4, its foot 50 px away: 100 px there, 150 px on ground 4 lower.
    expect(Math.abs(result.mesa.level.reach - 100)).toBeLessThan(6);
    expect(Math.abs(result.mesa.valley.reach - 150)).toBeLessThan(8);
  });
  test("a wall on lower ground still casts its shadow there", () => {
    // 12 up over that ground, and 4 tall: 75 px.
    expect(Math.abs(result.mesa.low.reach - 75)).toBeLessThan(6);
  });
});

describe("followView", () => {
  const inside = r => {
    expect(r[0]).toBeGreaterThanOrEqual(-400);
    expect(r[1]).toBeGreaterThanOrEqual(-300);
    expect(r[0] + r[2]).toBeLessThanOrEqual(400.01);
    expect(r[1] + r[3]).toBeLessThanOrEqual(300.01);
  };
  test("followView: one texel per scene px, or per 2 px at Quality 1–3 (never more), covering the view, not spread over the whole rect", () => {
    const { size1, mask1: m, view1: v } = result.follow;
    expect([1, 2].some(t => Math.abs(size1[0] * t - m[2]) < 1e-6)).toBe(true);
    expect(m[0]).toBeLessThanOrEqual(v[0]);
    expect(m[1]).toBeLessThanOrEqual(v[1]);
    expect(m[0] + m[2]).toBeGreaterThanOrEqual(v[0] + v[2]);
    expect(m[1] + m[3]).toBeGreaterThanOrEqual(v[1] + v[3]);
    expect(size1[0]).toBeLessThanOrEqual(64);
  });
  test("followView: light shaders follow the new mask rect", () => {
    const f = result.follow;
    expect(f.rect).toHaveLength(f.expectRect.length);
    f.rect.forEach((v, i) => expect(Math.abs(v - f.expectRect[i]), `rect[${i}]`).toBeLessThan(3e-4));
  });
});

test("light shaders map their vUvs to the mask rect", () => {
  expect(result.dirLike.rect).toEqual(result.dirLike.expectRect);
});

describe("soft vision edge", () => {
  test("soft vision edge: drawn 1.5 px in off its edge, so a wall lit from the far side isn't seen as a line", () => {
    expect(result.visionInset).toBeGreaterThan(1);
    expect(result.visionInset).toBeLessThan(2.2);
  });
  test("soft vision edge: the light's lit amount drawn into Foundry's vision (after its cache), its own shape empty only while Foundry draws; full where lit, fully seen from a quarter of the bulb up and fading below it (an eighth: half), the lamp's falloff inside its mask too (~0.6 at 53 of 70 px, Attenuation 1), nothing outside its lit area; a point light's falloff (bright 300, dim 450) fades it too; a light that's off draws nothing; not for a light that provides vision", () => {
    const v = result.softVision;
    expect(v.meshes).toBe(1);
    expect(v.emptyDuring).toBeTruthy();
    expect(v.after).toBe(192);
    expect(v.box).toBe(1);
    expect(v.lit).toBeGreaterThan(0.95);
    expect(v.umbra).toBeLessThan(0.05);
    expect(v.third).toBeGreaterThan(0.95);
    expect(Math.abs(v.eighth - 0.5)).toBeLessThan(0.08);
    expect(Math.abs(v.falloff - 0.6)).toBeLessThan(0.15);
    expect(v.visionLight).toBe(0);
    expect(v.offEmpty).toBeTruthy();
    expect(v.fall).toBe(1);
    expect(v.radii[0]).toBe(300);
    expect(v.radii[1]).toBe(450);
  });
  test("soft vision edge: the mask read a texel towards the light, so floor along a wall line is fully seen (no fog line); deep shadow stays unseen", () => {
    const n = result.softVision.nudge;
    expect(n.set).toBeTruthy();
    expect(n.before).toBeLessThan(0.9);
    expect(n.after).toBeGreaterThan(0.95);
    expect(n.deep).toBeLessThan(0.05);
  });
  test("a token whose eyes clear a low wall's shadow is seen by its picture's alpha (inside its circle, not its square's corners), mirrored as its mesh; gone once its eyes are under the shadow", () => {
    const r = result.reveal;
    expect(r.n).toBe(1);
    expect(r.middle).toBeGreaterThan(0.95);
    expect(r.corner).toBeLessThan(0.05);
    expect(r.corners[0]).toBe(250);
    expect(r.corners[1]).toBe(-50);
    expect(r.after).toBe(0);
    expect(r.unseen, "a token Foundry hides from the viewer").toBe(0);
  });
});

test("mask texture kept a moment for a rebuilt copy, then freed", () => {
  expect(result.keptForHandover).toBe(true);
  expect(result.releasedOnDestroy).toBeTruthy();
});

test("bulb size is a diameter (0.27.0); an older radius still reads as one", () => {
  expect(result.sheet.bulbDiameter).toBe(0.5);
  expect(result.sheet.oldRadius).toBe(1);
});

describe("bulb rings", () => {
  test("a dragged light's ring follows its drag copy (only the copy's is drawn, at full strength)", () => {
    const r = result.ring;
    expect(Math.abs(r.drag.cx - 220)).toBeLessThan(2);
    expect(Math.abs(r.drag.w - r.w)).toBeLessThan(2);
    expect(Math.abs(r.drag.peak - 0.9)).toBeLessThan(0.01);
  });
  test("a spotlight gets a ring at its bulb (1 square across)", () => {
    expect(Math.abs(result.ring.spot.w - 103)).toBeLessThan(4);
    expect(Math.abs(result.ring.spot.cx - 20)).toBeLessThan(2);
  });
  test("a directional light's ring: its angular size as a shadow's soft edge 10 squares behind a wall", () => {
    const dirW = 2 * 10 * 100 * Math.tan(2 * Math.PI / 180) + 3;
    expect(Math.abs(result.ring.directional.w - dirW)).toBeLessThan(4);
  });
  test("a spotlight's target has no ring", () => {
    expect(result.ring.target).toBe(0);
  });
  test("a spotlight's outline shows while its lamp or target is selected or its target dragged, not otherwise", () => {
    const o = result.ring.spotOutline;
    expect(o.none).toBe(0);
    expect(o.viaTarget).toBe(1);
    expect(o.pts).toBeGreaterThanOrEqual(6);
    expect(o.viaLamp).toBe(1);
    expect(o.viaDrag).toBe(1);
  });
});
