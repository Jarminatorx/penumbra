// Smoke test: loads scripts/spot.js against a small mock of Foundry's light
// pipeline and checks the wiring (class swap, data rewrite, pool clip, uniforms
// reaching shaders created after initialize, Q/E, target drag, visualize, delete
// cascade, make / unmake spotlight, the standalone module's old flags). It
// cannot prove Foundry behaves like the mock; it catches our bugs.
// Run: node test/unit/spot-mock.test.mjs [configure|layers|none]
//   configure: shaders come from _configureShaders()
//   layers:    shaders come from the static _layers table (likely v14)
//   none:      shaders ignore both (only the draw-time swap can patch them)
const MODE = process.argv[2] ?? "configure";
console.log(`mode: ${MODE}`);
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };

/* ---------- mocks ---------- */
const hooks = {};
globalThis.Hooks = {
  on: (n, f) => (hooks[n] ??= []).push(f),
  once: (n, f) => (hooks[n] ??= []).push(f),
  call: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)),
  callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a))
};
Math.clamp = (v, a, b) => Math.min(Math.max(v, a), b);
// Penumbra's general settings and Foundry's performance mode, as this test has always run them.
const settings = {
  "general.debug": { value: false }, "general.quality": { value: "auto" }, performanceMode: { value: 1 },
  "general.lightBlend": { value: 0 }, "general.brightnessAt": { value: 1 }
}, keybindings = {};
globalThis.game = {
  user: { isGM: true, id: "u1" },
  settings: {
    register: (m, k, o) => { settings[k] = { ...o, value: o.default }; },
    get: (m, k) => settings[k].value,
    set: async (m, k, v) => { settings[k].value = v; settings[k].onChange?.(v); }
  },
  keybindings: { register: (m, k, o) => { keybindings[k] = o; } },
  i18n: { localize: k => k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
  modules: { get: () => (globalThis.__mod ??= {}) }
};
globalThis.CONST = { KEYBINDING_PRECEDENCE: { PRIORITY: 0 } };
globalThis.ui = { notifications: { error() {}, info() {}, warn() {} } };
const winListeners = [];
globalThis.addEventListener = (type, fn, opts) => {
  const entry = { type, fn, opts };
  winListeners.push(entry);
  opts?.signal?.addEventListener?.("abort", () => winListeners.splice(winListeners.indexOf(entry), 1));
};
const fire = (type, ev) => { for (const l of [...winListeners]) if (l.type === type) l.fn(ev); };

class Chain { constructor() { return new Proxy(this, { get: (t, p, r) => p in t ? t[p] : () => r }); } }
class Container { constructor() { this.children = []; this.x = 0; this.y = 0; this.position = { set() {} }; } addChild(c) { this.children.push(c); c.parent = this; } removeChild(c) { this.children = this.children.filter(x => x !== c); } destroy() {} getGlobalPosition() { return { x: this.x, y: this.y }; } }
class Sprite { constructor(t) { this.texture = t; this.anchor = { set() {} }; this.position = { x: 0, y: 0, set(x, y) { this.x = x; this.y = y; } }; this.rotation = 0; this.alpha = 1; } destroy() { this.destroyed = true; } }
const Texture = { from: path => ({ path }) };
globalThis.PIXI = {
  Sprite, Texture,
  Circle: class { constructor(x, y, r) { Object.assign(this, { x, y, radius: r }); } },
  Container,
  Graphics: class extends Chain { calls = []; destroyed = false; parent = null; drawPolygon(p) { this.calls.push(["drawPolygon", p]); return this; } clear() { this.calls = []; return this; } },
  Text: class { constructor(t) { this.text = t; this.anchor = { set() {} }; this.position = { set() {} }; } }
};

// Like v14: no static fragmentShader; the source comes from _createFragmentShader().
class Shader {
  static _createFragmentShader() { return "precision mediump float;\nvarying vec2 vUvs;\nvoid main() {\n  gl_FragColor = vec4(1.0);\n}"; }
  static get defaultUniforms() { return { ratio: 1 }; }
  static create() { const s = new this(); s.fragment = this._createFragmentShader(); s.uniforms = { ...this.defaultUniforms }; return s; }
}
class PointLightSource {
  constructor({ object } = {}) { this.object = object; this.layers = { background: {}, coloration: {}, illumination: {} }; }
  initialize(data) {
    this.data = data;
    this.radius = Math.max(data.bright, data.dim);
    this.x = data.x; this.y = data.y;
    this._shaderClasses = this._configureShaders();
    this._createShapes();
    for (const k in this.layers) if (this.layers[k].shader) this._updateCommonUniforms(this.layers[k].shader);
  }
  static get _layers() { return { background: { defaultShader: Shader }, coloration: { defaultShader: Shader }, illumination: { defaultShader: Shader } }; }
  _configureShaders() { return { background: Shader, coloration: Shader, illumination: Shader }; }
  _shaderFor(k) {
    if (MODE === "configure") return this._shaderClasses[k];
    if (MODE === "layers") return this.constructor._layers[k].defaultShader;
    return Shader;
  }
  _createShapes() {
    const pts = [];
    for (let i = 0; i < 64; i++) { const t = 2 * Math.PI * i / 64; pts.push(this.x + this.radius * Math.cos(t), this.y + this.radius * Math.sin(t)); }
    this.shape = { points: pts, getBounds: () => ({}) };
  }
  _couldShapesChange() { return false; }
  _updateCommonUniforms(shader) { shader.uniforms.common = 1; }
  // Like Foundry: meshes (and their shaders) are created later, when drawn.
  drawMeshes() { for (const k in this.layers) this._drawMesh(k); }
  _drawMesh(k) { const s = this._shaderFor(k).create(); this.layers[k].shader = s; const mesh = { shader: s }; this.layers[k].mesh = mesh; return mesh; }
  destroy() { this.destroyed = true; }
}

let disabledCalls = 0;
class AmbientLight {
  constructor(doc, preview = false) { this.document = doc; this.id = doc.id; this._preview = preview; if (!preview) doc.object = this; }
  renderFlags = { set: flags => { this.flagged = { ...this.flagged, ...flags }; } };
  getGlobalPosition() { return { x: this.x ?? 0, y: this.y ?? 0 }; }
  get isPreview() { return this._preview; }
  addChild(c) { (this.children ??= []).push(c); c.parent = this; }
  initializeLightSource() {
    if (this._isLightSourceDisabled()) { this.lightSource?.destroy(); this.lightSource = undefined; return; }
    this.lightSource ??= new CONFIG.Canvas.lightSourceClass({ object: this });
    this.lightSource.initialize(this._getLightSourceData());
  }
  _getLightSourceData() {
    const d = this.document;
    return { x: d.x, y: d.y, bright: d.config.bright * 20, dim: d.config.dim * 20, elevation: d.elevation, walls: true, angle: 360 };
  }
  _isLightSourceDisabled() { disabledCalls++; return !!this.document.hidden || !(this.document.config.dim > 0); }
  control() {}
}
globalThis.CONFIG = { Canvas: { lightSourceClass: PointLightSource } };

const hasProperty = (o, path) => path.split(".").reduce((a, k) => (a && typeof a === "object" && k in a ? a[k] : undefined), o) !== undefined;
let idn = 0;
globalThis.foundry = {
  utils: { hasProperty, randomID: () => `id${++idn}` },
  canvas: { placeables: { AmbientLight }, sources: { PointLightSource } }
};

/** Apply a Foundry-style update ({"a.b.c": v} or nested) to a plain doc; returns the nested diff. */
function applyUpdate(doc, u) {
  const diff = {};
  for (const [path, v] of Object.entries(u)) {
    if (path === "_id") continue;
    const keys = path.split(".");
    let o = doc, d = diff;
    for (const k of keys.slice(0, -1)) { o = (o[k] ??= {}); d = (d[k] ??= {}); }
    o[keys.at(-1)] = v; d[keys.at(-1)] = v;
  }
  return diff;
}

const tickerQueue = [];
const flush = () => { while (tickerQueue.length) tickerQueue.shift()(); };
const lights = new Map();
const lightsColl = {
  get: id => lights.get(id), has: id => lights.has(id),
  some: f => [...lights.values()].some(f), values: () => lights.values(),
  [Symbol.iterator]: () => lights.values(), get size() { return lights.size; }
};
const updates = [];
const scene = {
  grid: { distance: 5, units: "ft" },
  lights: lightsColl,
  async createEmbeddedDocuments(type, docs) {
    const out = [];
    for (const d of docs) {
      const doc = { ...d, id: d._id, parent: scene, hidden: false };
      doc.update = async (u, opts = {}) => { const diff = applyUpdate(doc, u); Hooks.call("updateAmbientLight", doc, diff, opts, "u1"); };
      doc.updateSource = u => applyUpdate(doc, u);
      lights.set(doc.id, doc);
      const placeable = new AmbientLight(doc);
      canvas.lighting.placeables.push(placeable);
      out.push(doc);
    }
    for (const doc of out) { doc.object.initializeLightSource(); Hooks.call("createAmbientLight", doc); }
    return out;
  },
  async updateEmbeddedDocuments(type, ups) {
    updates.push(...ups);
    for (const u of ups) { const d = lights.get(u._id); Object.assign(d, u); Hooks.call("updateAmbientLight", d, u); }
  },
  async deleteEmbeddedDocuments(type, ids) {
    for (const id of ids) {
      const d = lights.get(id); lights.delete(id);
      canvas.lighting.placeables = canvas.lighting.placeables.filter(p => p.id !== id);
      Hooks.call("deleteAmbientLight", d, {}, "u1");
    }
  }
};
let perception = 0;
globalThis.canvas = {
  ready: true, scene, level: null,
  dimensions: { size: 100, distance: 5, sceneRect: { x: 0, y: 0, width: 4000, height: 3000 } },
  stage: { pivot: { x: 2000, y: 1500 }, toLocal: p => p },
  app: { ticker: { addOnce: f => tickerQueue.push(f), remove() {} } },
  perception: { update: () => { perception++; } },
  interface: new Container(),
  lighting: {
    placeables: [], preview: new Container(), controlled: [], active: true,
    get: id => canvas.lighting.placeables.find(p => p.id === id), activate() {}
  }
};

/* ---------- run ---------- */
const spot = await import("../../scripts/spot.js");
spot.registerSettings();
spot.init();
// Linking (follow.js) moves targets with tokens; its menu is recorded here.
const followMenu = { opened: null, open(x, y, items) { this.opened = items; return null; }, close() {} };
const follow = await import("../../scripts/follow.js");
follow.init({ menu: followMenu });
const api = spot.ready();
check(!!api?.createSpotlight && !!api.makeSpotlight && !!api.makeOrdinary, "api built");
// Q / E live in light-config.js now (all lights; altitude for directional ones).
const lightConfig = await import("../../scripts/light-config.js");
lightConfig.registerSettings();
check(!!keybindings.lightRaise && !!keybindings.lightLower, "Q/E keybindings registered");
check("spot.enabled" in settings && settings["spot.enabled"].scope === "world" && settings["spot.enabled"].requiresReload, "master toggle spot.enabled (world, reload)");

const [srcDoc, tgtDoc] = await api.createSpotlight();
const src = srcDoc.object, tgt = tgtDoc.object;
check(src.lightSource?.constructor?.name === "SpotLightSource" && src.lightSource.constructor.penumbraFinishesShapes === true, "source gets a SpotLightSource (finishes its own shapes for Soft Shadows)");
check(CONFIG.Canvas.lightSourceClass === PointLightSource, "CONFIG light class restored");
check(tgt.lightSource === undefined, "target emits no light");
disabledCalls = 0;
tgt.initializeLightSource();
check(disabledCalls === 1 && tgt.lightSource === undefined, "_isLightSourceDisabled wrapper chains to the original");
check(tgtDoc.config.dim > 0, "target has a non-zero radius (normal placeable size)");
// Radius circle and resize handle are hidden on spotlight parts; target gets a crosshair.
// Like v14 (0.3.3 diagnose): no controlIcon; controls = [outline, container(move handle, resize handle)].
const rig = light => {
  const d = light.document;
  light.field = new Container(); light.field.visible = true;
  light.controls = new Container();
  const outline = new Container(); outline.eventMode = "none"; outline.visible = true; light.outline = outline;
  // The radius ruler (dashed line) and its "10 ft" label, beside the handles.
  const ruler = new Container(); ruler.visible = true; light.ruler = ruler;
  const handles = new Container(); handles.eventMode = "passive";
  const mk = (x, y) => { const h = new Container(); h.x = x; h.y = y; h.visible = true; h.eventMode = "static"; return h; };
  light.moveHandle = mk(d.x, d.y);
  light.resizeHandle = mk(d.x + 200, d.y);
  handles.addChild(light.moveHandle); handles.addChild(light.resizeHandle); handles.addChild(ruler);
  light.controls.addChild(outline); light.controls.addChild(handles);
  // Core's controls are a child of the light: our icon and marker go under them (its centre dot on top).
  light.children = [light.controls];
  light.addChild = c => { light.children.push(c); c.parent = light; };
};
rig(src); rig(tgt);
Hooks.call("refreshAmbientLight", src, {});
Hooks.call("refreshAmbientLight", tgt, {});
check(src.field.visible === false, "source radius circle hidden");
check(src.resizeHandle.visible === false && src.resizeHandle.eventMode === "none", "resize handle (off centre) hidden");
check(src.moveHandle.visible === true && src.moveHandle.eventMode === "static", "move handle (centre) kept, still draggable");
check(src.outline.visible === false && src.outline.renderable === false && src.ruler.visible === false && src.ruler.renderable === false,
  "selection outline and radius ruler hidden too (renderable off, so core showing them again on hover doesn't bring them back)");
src.outline.visible = true;   // core re-shows it on selection…
check(src.outline.renderable === false, "…still not drawn");
check(tgt.field.visible === false && tgt.moveHandle.visible === true && !!tgt._penumbraMark, "target circle hidden, move handle kept, crosshair added");
{
  // The source's icon (0.38): the cone picture, its tip at the light, turned to point at the target (unturned it points down).
  const sd = src.document, td = tgt.document;
  const toT = [td.x - sd.x, td.y - sd.y];
  const ic = src._penumbraIcon, want = Math.atan2(toT[1], toT[0]) - Math.PI / 2;
  check(ic && /light-spot\.webp$/.test(ic.texture?.path) && Math.abs(ic.rotation - want) < 1e-9 && ic.alpha === 0.85 && ic.width === 170
    && Math.abs(ic.position.x - (sd.x - (src.x ?? 0))) < 1e-6 && Math.abs(ic.position.y - (sd.y - (src.y ?? 0))) < 1e-6,
    `source icon: the cone picture at the light, at 85%, pointing at the target (${ic?.texture?.path}, ${ic?.rotation?.toFixed(3)} vs ${want.toFixed(3)})`);
  check(src.children.indexOf(ic) < src.children.indexOf(src.controls) && src.children.indexOf(src._penumbraMark) < src.children.indexOf(src.controls),
    "icon and marker under the light's controls (core's centre dot drawn over them)");
  check(!tgt._penumbraIcon, "a target has no icon (its crosshair only)");
  check(src.moveHandle.hitArea?.radius > 0 && tgt.moveHandle.hitArea?.radius > 0, "markers grab their light (centre handles' hit area grown)");
  // The whole beam grabs the spotlight: a point near the beam's far end (handle coords = world here).
  const ident = { a: 1, apply: p => ({ x: p.x, y: p.y }), applyInverse: p => ({ x: p.x, y: p.y }) };
  src.moveHandle.worldTransform = { a: 1, apply: p => ({ x: p.x + sd.x, y: p.y + sd.y }) };
  canvas.stage.worldTransform = ident;
  Hooks.call("refreshAmbientLight", src, {});
  const ux = toT[0] / Math.hypot(...toT), uy = toT[1] / Math.hypot(...toT);
  const far = [ux * 90, uy * 90], behind = [-ux * 90, -uy * 90];
  check(src.moveHandle.hitArea.contains(...far) && !src.moveHandle.hitArea.contains(...behind),
    "the whole cone grabs the spotlight (a point near its far end does, one behind the light doesn't)");
  check(src._penumbraMark.alpha === 0.75 && tgt._penumbraMark.alpha === 0.75, "markers at 75 % opacity");
  delete canvas.stage.worldTransform;
}
check(srcDoc.flags.penumbra.spot.targetId === tgtDoc.id && !srcDoc.flags["penumbra-spot"], "source linked to target under flags.penumbra.spot");

// Sweep (a siren): the beam turns round the light from the flag and the clock, no document writes.
{
  const now = Date.now();
  check(Math.abs(spot.sweepAngle({ speed: 180, epoch: now - 500 }, now) - Math.PI / 2) < 1e-9 && spot.sweepAngle(null) === 0, "sweep: 180°/s for half a second is a quarter turn");
  const before = { ...src._penumbraSpot.target };
  srcDoc.flags.penumbra.spot.sweep = { speed: 180, epoch: Date.now() - 1000 };
  src.initializeLightSource();
  const t = src._penumbraSpot.target;
  check(Math.abs(t.x - (2 * srcDoc.x - before.x)) < 2 && Math.abs(t.y - (2 * srcDoc.y - before.y)) < 2 && tgtDoc.x === before.x,
    `sweep: after a second at 180°/s the beam points the other way; the target itself stays put (${Math.round(t.x)}, ${Math.round(t.y)})`);
  srcDoc.flags.penumbra.spot.sweep = null;
  src.initializeLightSource();
}
const spotState = src._penumbraSpot;
check(!!spotState?.geom, "pool computed");
check(src.lightSource.data.elevation === 0, "source elevation set to target floor");
check(src.lightSource.data.dim >= spotState.geom.radius + 50 && src.lightSource.data.dim <= 2 * (spotState.geom.radius + 50) && src.lightSource.data.dim % 50 === 0, `radius covers the pool (steady: half-square steps, at most twice what's needed) (${src.lightSource.data.dim}, ${spotState.geom.radius + 50})`);
check(src.lightSource.shape.points.length !== 128, "shape clipped to the pool");
{
  // Foundry caps a sweep at the canvas's diagonal (maxR): the radius must not pass it, or the mesh and the mask disagree in scale.
  const keep = canvas.dimensions.maxR;
  canvas.dimensions.maxR = 300;
  src._penumbraRadius = undefined;
  const d = src._getLightSourceData();
  canvas.dimensions.maxR = keep;
  src._penumbraRadius = undefined;
  check(d.dim === 300 && d.bright === 300, `radius capped at maxR (${d.dim})`);
}
{
  // Motions (motion.js): a pendulum moves the lamp (source x, y and the pool's apex); a scan turns the aim.
  const doc = src.document, keep = doc.flags.penumbra.motion;
  const base = src._getLightSourceData();
  doc.flags.penumbra.motion = { pendulum: { length: 5, swing: 30, direction: 0, ellipse: 1, epoch: Date.now() } };
  const swung = src._getLightSourceData();
  check(Math.abs(swung.y - base.y) > 1 && src._penumbraSpot.lamp && Math.abs(src._penumbraSpot.lamp.y - doc.y) > 1, `pendulum: the spotlight's lamp moves (${base.y} → ${swung.y.toFixed(1)})`);
  doc.flags.penumbra.motion = { scan: { arc: 90, speed: 30, epoch: Date.now() - 1500 } };
  src._getLightSourceData();
  const t = src._penumbraSpot.target, tgt = canvas.scene.lights.get(doc.flags.penumbra.spot.targetId);
  check(Math.hypot(t.x - tgt.x, t.y - tgt.y) > 1, `scan: the aim turns away from the target (${t.x.toFixed(0)},${t.y.toFixed(0)} vs ${tgt.x},${tgt.y})`);
  doc.flags.penumbra.motion = keep;
  src._getLightSourceData();
}

// Soft Shadows protocol: finishShapes runs after the pool clip; the pool clips
// the lit / detection shapes; the bulb sits at the light's height over the target's floor.
{
  const { softHooks } = await import("../../scripts/shared.js");
  let seen = null;
  softHooks.finishShapes = s => { seen = { points: s.shape.points.length, clipped: s.shape.points.length !== 128 }; };
  src.initializeLightSource();
  softHooks.finishShapes = null;
  check(seen?.clipped === true, "soft hook called after the pool clip");
  const circle = [];
  for (let i = 0; i < 32; i++) { const t = 2 * Math.PI * i / 32; circle.push(srcDoc.x + 5000 * Math.cos(t), srcDoc.y + 5000 * Math.sin(t)); }
  const clipped = src.lightSource._penumbraClipShape(circle);
  const inPool = (x, y) => { const P = src._penumbraSpot.geom.outerPts; let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  let inside = true;
  for (let i = 0; i < clipped.length; i += 2) {
    const cx = clipped[i] + (src._penumbraSpot.target.x - clipped[i]) * 0.01, cy = clipped[i + 1] + (src._penumbraSpot.target.y - clipped[i + 1]) * 0.01;
    if (!inPool(cx, cy)) inside = false;
  }
  check(clipped.length >= 6 && inside, "_penumbraClipShape clips a big circle to the pool");
  const spec = src.lightSource._penumbraSoftSpec({ heights: { z: 1, floor: 99 } });
  check(spec.heights.z === srcDoc.elevation && spec.heights.floor === tgtDoc.elevation, `soft spec: bulb at the light's elevation, floor at the target's (${JSON.stringify(spec.heights)})`);
  {
    const P = src._penumbraSpot.geom.outerPts, [rx, ry, rw, rh] = spec.rect ?? [];
    const r = src.lightSource.radius;
    const covers = P.every(([x, y]) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh);
    check(covers && rw * rh < 0.5 * (2 * r) ** 2, `soft spec: the mask covers just the pool (${Math.round(rw)}×${Math.round(rh)} vs the light's ${Math.round(2 * r)}² square)`);
  }
  check(src.lightSource.constructor.penumbraPotential?.glsl.includes("penumbraPotential") && src.lightSource._penumbraPotentialUniforms().spotEnabled === 1, "potential: the beam (GLSL + uniforms)");
}

// The 0.2.0 bug: shaders created after initialize must still get the spot uniforms.
src.lightSource.drawMeshes();
const shaders = Object.values(src.lightSource.layers).map(l => l.shader);
check(shaders.every(s => s.constructor.name === "PenumbraSpotShader"), "layers use the patched shader class");
check(shaders.every(s => s.fragment.includes("penumbraSpot(vUvs)")), "fragment built by _createFragmentShader includes the spot code");
check(Object.values(src.lightSource.layers).every(l => l.mesh.shader === l.shader), "mesh and layer hold the same shader");
check(shaders.every(s => s.uniforms.spotEnabled === 1), "spot uniforms reach shaders created after initialize");
check(Math.abs(shaders[0].uniforms.spotCosInner - Math.cos(spotState.geom.inner)) < 1e-9, "cone uniform matches geometry");
check(shaders[0].uniforms.spotDropoff === 2, "dropoff uniform set");
check(shaders.every(s => s.uniforms.pnProjOn === 0) && shaders.every(s => /pnUvs = pnProjOn/.test(s.fragment) || !s.fragment.includes("varying vec2 vUvs")), "no animation: no projection (the animation-ready rewrite is in, switched off)");
{
  // Animated: the animation is drawn across the pool (its middle → the animation's centre, aligned with the beam).
  const ls = src.lightSource;
  ls.data.animation = { type: "pulse", speed: 5, intensity: 5 };
  const v = ls._penumbraPotentialUniforms();
  const P = src._penumbraSpot.geom.outerPts, r = ls.radius;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const u = ((x0 + x1) / 2 - (ls.data.x - r)) / (2 * r), w = ((y0 + y1) / 2 - (ls.data.y - r)) / (2 * r);
  const pu = v.pnProjA[0] * u + v.pnProjA[1] * w + v.pnProjB[0], pw = v.pnProjA[2] * u + v.pnProjA[3] * w + v.pnProjB[1];
  check(v.pnProjOn === 1 && Math.abs(pu - 0.5) < 0.05 && Math.abs(pw - 0.5) < 0.05, `animated: the pool's middle is the animation's centre (${pu.toFixed(3)}, ${pw.toFixed(3)})`);
  ls.data.animation = { type: null };
}

const diag = api.diagnose(src);
check(diag.shader === "on" && diag.layers.illumination?.fragHas?.vUvs === true, "diagnose reports patched layers and fragment details");

// Beam change via flags -> re-initialize -> uniforms follow.
srcDoc.flags.penumbra.spot.cone = 60;
srcDoc.flags.penumbra.spot.pool = "dim";
Hooks.call("updateAmbientLight", srcDoc, { flags: { penumbra: { spot: { cone: 60, pool: "dim" } } } });
check(Math.abs(shaders[0].uniforms.spotCosInner - Math.cos(30 * Math.PI / 180)) < 1e-9, "cone change reaches the shader");
check(src.lightSource.data.bright === 0, "pool dim sets bright 0");

// Q / E
canvas.lighting.controlled = [src, tgt];
const before = srcDoc.elevation;
const handled = keybindings.lightRaise.onDown();
await new Promise(r => setTimeout(r, 0));
check(handled === true && srcDoc.elevation === before + 5 && tgtDoc.elevation === 5, "E raises source and target by one grid distance");
canvas.lighting.controlled = [];
check(keybindings.lightLower.onDown() === false, "Q passes through when no light is selected");

// A dragged spotlight's copy: core draws its radius circle and "10 ft" label as children of the light
// itself (v14, from debugDrag): hidden, but not the elevation tooltip or our marker.
{
  class PreciseText {}
  const copy = new AmbientLight({ ...srcDoc }, true);
  copy.controls = src.controls;
  const circle = { visible: true, renderable: true, eventMode: "none" };
  const label = { visible: true, renderable: true, eventMode: "none", children: [new PreciseText()] };
  const tooltip = Object.assign(new PreciseText(), { visible: true, renderable: true });
  copy.children = [circle, label, tooltip];
  Hooks.call("refreshAmbientLight", copy, { refreshPosition: true });
  check(circle.renderable === false && label.renderable === false, "drag copy: radius circle and its label hidden");
  check(tooltip.renderable === true && copy._penumbraMark && copy._penumbraMark.renderable !== false, "drag copy: tooltip and marker kept");
}

// Target drag: a preview clone moves; the source re-aims before the drop.
const cloneDoc = { ...tgtDoc, x: tgtDoc.x + 300 };
const clone = new AmbientLight(cloneDoc, true);
Hooks.call("refreshAmbientLight", clone, { refreshPosition: true });
check(src._penumbraSpot.target.x === tgtDoc.x + 300, "source follows a dragged target live, at once (in the render-flag pass, not a frame later)");
{
  // Small steps: the light keeps its radius (its geometry isn't rebuilt each frame).
  const r0 = src.lightSource.data.dim, radii = new Set();
  for (let i = 1; i <= 10; i++) {
    clone.document.x = tgtDoc.x + 300 + i * 7; clone.document.y = tgtDoc.y + i * 3;
    Hooks.call("refreshAmbientLight", clone, { refreshPosition: true });
    radii.add(src.lightSource.data.dim);
  }
  check(radii.size === 1 && radii.has(r0), `dragging a target in small steps keeps the light's radius (${[...radii]})`);
  // A refresh without a move doesn't re-aim.
  const before = src._penumbraSpot;
  Hooks.call("refreshAmbientLight", clone, { refreshState: true });
  check(src._penumbraSpot === before, "a refresh without a move doesn't re-aim");
  clone.document.x = tgtDoc.x + 300; clone.document.y = tgtDoc.y;
  Hooks.call("refreshAmbientLight", clone, { refreshPosition: true });
}
flush();
Hooks.call("destroyAmbientLight", clone);
flush();
check(src._penumbraSpot.target.x === tgtDoc.x, "source returns when the drag is cancelled");

// Light below its target: no pool, light disabled.
await scene.updateEmbeddedDocuments("AmbientLight", [{ _id: tgtDoc.id, elevation: 500 }]);
flush();
check(src._penumbraSpot.geom === null && src.lightSource.data.disabled === true, "light below target disables the pool");
await scene.updateEmbeddedDocuments("AmbientLight", [{ _id: tgtDoc.id, elevation: 0 }]);
flush();

// Visualize (per light): nothing drawn until this light is visualized.
const shared = await import("../../scripts/shared.js");
flush();
check(canvas.interface.children.length === 0, "no light visualized: nothing drawn");
shared.setVisualized(srcDoc.id, true);
flush();
check(canvas.interface.children.length > 0, "visualizing this spotlight draws it");
shared.setVisualized(srcDoc.id, false);
flush();
check(canvas.interface.children.length === 0, "and switching it off clears it");

// Add spotlight tool: press (light), drag, release (target); the canvas never sees those events.
{
  const view = {};
  canvas.app.view = view;
  canvas.canvasCoordinatesFromClient = p => ({ x: p.x, y: p.y });
  const ev = o => ({ target: view, button: 0, stopped: 0, preventDefault() {}, stopImmediatePropagation() { this.stopped++; }, ...o });
  const n0 = lights.size;
  spot.armPlacement();
  const down = ev({ clientX: 500, clientY: 600 });
  fire("pointerdown", down);
  fire("pointermove", ev({ clientX: 700, clientY: 650 }));
  const preview = canvas.interface.children.length;
  const up = ev({ clientX: 900, clientY: 600 });
  fire("pointerup", up);
  await new Promise(r => setTimeout(r, 0));
  const made = [...lights.values()].slice(n0);
  const src = made.find(d => d.flags.penumbra.spot.role === "source"), tgt = made.find(d => d.flags.penumbra.spot.role === "target");
  check(down.stopped && up.stopped && preview > 0 && src?.x === 500 && src.y === 600 && tgt?.x === 900 && tgt.y === 600 && src.flags.penumbra.spot.targetId === tgt.id,
    `placement: light where pressed, target where released (${src?.x},${src?.y} → ${tgt?.x},${tgt?.y}), events swallowed, preview drawn`);
  check(canvas.interface.children.length === 0 && !winListeners.length, `placement over: preview and listeners gone (${canvas.interface.children.length} ${canvas.interface.children[0]?.constructor?.name}, ${winListeners.map(l => l.type)})`);
  check(/^SourceName \(\d+\)$|^PENUMBRA.Spot.SourceName \(\d+\)$/.test(src?.name ?? "") && src.config.color === undefined, `named and numbered like core's lights, no tint by default (${src?.name})`);
  check(src?.name?.match(/\((\d+)\)$/)?.[1] === tgt?.name?.match(/\((\d+)\)$/)?.[1] && /Target/i.test(tgt?.name ?? ""), `the spotlight and its target share a number (${src?.name} / ${tgt?.name})`);
  {
    // Renaming a spotlight renames its target while the target keeps its given name.
    const T = "PENUMBRA.Spot.TargetName", S = "PENUMBRA.Spot.SourceName";
    const tn = spot.targetNameFor;
    check(tn(`${S} (10)`, "Spotlight test(10)", `${T} (10)`) === "Spotlight test target (10)", `renamed spotlight: its target follows (${tn(`${S} (10)`, "Spotlight test(10)", `${T} (10)`)})`);
    check(tn("Spotlight test (10)", "Searchlight (10)", "Spotlight test target (10)") === "Searchlight target (10)", "renamed again: follows again");
    check(tn("Spotlight test (10)", "Searchlight (10)", "Guard tower") === null, "a target with a name of its own is left alone");
    check(tn("Lamp", "Beacon", "Lamp target (3)") === "Beacon target (3)", "no number on the spotlight: the target keeps its own");
  }
  spot.armPlacement();
  fire("keydown", ev({ key: "Escape" }));
  const n1 = lights.size;
  fire("pointerdown", ev({ clientX: 1, clientY: 1 }));
  fire("pointerup", ev({ clientX: 1, clientY: 1 }));
  await new Promise(r => setTimeout(r, 0));
  check(lights.size === n1 && !winListeners.length, "Escape cancels placement");
  await scene.deleteEmbeddedDocuments("AmbientLight", [src.id]);
}

// A target can be linked to a token (follow.js, as any light): live while the token moves, saved after.
{
  const tokDoc = { id: "tok1", name: "Hero", x: 1200, y: 800, width: 1, height: 1, elevation: 15 };
  scene.tokens = Object.assign([tokDoc], { get: id => (id === "tok1" ? tokDoc : undefined) });
  // Linked before 0.29 (flags.penumbra.spot.follow): still followed, under the token at its elevation.
  await tgtDoc.update({ "flags.penumbra.spot.follow": "tok1" }, { penumbraFollow: true });
  const reaimsBefore = perception;
  const tokObj = { document: tokDoc, x: 1400, y: 900, w: 100, h: 100 };
  tokDoc.object = tokObj;   // the token animating towards (1400, 900): its document is already there (as in Foundry)
  tokDoc.x = 1400; tokDoc.y = 900;
  Hooks.call("refreshToken", tokObj);
  flush();
  check(src._penumbraSpot?.target?.x === 1450 && src._penumbraSpot.target.y === 950 && perception > reaimsBefore, `live: the spotlight aims at the moving token (${src._penumbraSpot?.target?.x}, ${src._penumbraSpot?.target?.y})`);
  check(tgt._penumbraMark && tgtDoc.x === 1450, "live: the target (moved locally) and its crosshair go with the token");
  await new Promise(r => setTimeout(r, 200));
  check(tgtDoc.x === 1450 && tgtDoc.y === 950, `saved after the token stops (${tgtDoc.x}, ${tgtDoc.y})`);
  // A drag preview moves (not saved), then the drag is cancelled: back to the token.
  Hooks.call("refreshToken", { document: tokDoc, x: 2000, y: 2000, w: 100, h: 100, isPreview: true });
  flush();
  check(src._penumbraSpot?.target?.x === 2050, "a token's drag preview pulls the target live");
  Hooks.call("refreshToken", tokObj);
  check(src._penumbraSpot?.target?.x === 2050, `while a token is dragged, its real placeable's refreshes don't pull the light back (${src._penumbraSpot?.target?.x})`);
  Hooks.call("destroyToken", { document: tokDoc, isPreview: true });
  flush();
  check(src._penumbraSpot?.target?.x === 1450, `drag cancelled: aimed back at the token (${src._penumbraSpot?.target?.x})`);
  // Linked anew (the sheet): ⅔ of the token's height above it, the old flag cleared.
  await follow.startFollowing(tgtDoc, "tok1");
  check(tgtDoc.elevation === 18.33 && !tgtDoc.flags.penumbra.spot.follow && follow.followOf(tgtDoc)?.token === "tok1", `linked: at ⅔ of the token's height (${tgtDoc.elevation})`);
  // Dragged by hand: the menu asks (no more silent stop); Detach keeps it where it was dropped.
  tgtDoc.x = 300; tgtDoc.y = 300;
  Hooks.call("updateAmbientLight", tgtDoc, { x: 300, y: 300 }, {}, "u1");
  await new Promise(r => setTimeout(r, follow.OFFSET_WAIT + 50));
  check(followMenu.opened?.some(i => i.id === "detach") && follow.followOf(tgtDoc), "dropped by hand: a menu asks (still linked until a choice)");
  await followMenu.opened.find(i => i.id === "detach").action();
  check(!follow.followOf(tgtDoc) && tgtDoc.x === 300, `Detach: no longer linked, where it was dropped (${JSON.stringify(follow.followOf(tgtDoc))}, ${tgtDoc.x})`);
  await follow.startFollowing(tgtDoc, "tok1");
  Hooks.call("deleteToken", tokDoc);
  await new Promise(r => setTimeout(r, 0));
  check(!follow.followOf(tgtDoc), "token deleted: the target stops following");
}

// Deleting the source deletes its unshared target.
await scene.deleteEmbeddedDocuments("AmbientLight", [srcDoc.id]);
await new Promise(r => setTimeout(r, 0));
check(!lights.has(tgtDoc.id), "deleting the source deletes its target");

// Make an ordinary light a spotlight from its sheet, and back.
{
  const [plain] = await scene.createEmbeddedDocuments("AmbientLight", [{ _id: "plain", x: 1000, y: 1000, elevation: 0, config: { bright: 2, dim: 4 }, flags: {} }]);
  check(!(plain.object.lightSource?.constructor?.penumbraOwn), "an ordinary light has an ordinary source");
  const target = await api.makeSpotlight(plain);
  flush();
  check(target && spot.isTarget(target) && spot.isSource(plain) && plain.flags.penumbra.spot.targetId === target.id,
    "makeSpotlight: creates a target and links the light to it");
  check(plain.elevation >= 30 && plain.object.lightSource?.constructor?.name === "SpotLightSource" && !!plain.object._penumbraSpot?.geom,
    `makeSpotlight: light raised (${plain.elevation}) and re-initialized as a spotlight with a pool`);
  // Tune it, move its target, then turn it ordinary and back: beam and target come back.
  await plain.update({ "flags.penumbra.spot.cone": 55, "flags.penumbra.spot.dropoff": 7 });
  await target.update({ x: 1650, y: 1320, elevation: 15 });
  await api.makeOrdinary(plain);
  await new Promise(r => setTimeout(r, 0));
  flush();
  check(plain.flags.penumbra.spot === null && !spot.isSpotPart(plain) && !lights.has(target.id),
    "makeOrdinary: flags cleared (null), target deleted");
  check(plain.object.lightSource?.constructor?.name !== "SpotLightSource", "makeOrdinary: back to an ordinary light source");
  const kept = plain.flags.penumbra.spotKept;
  check(kept?.beam?.cone === 55 && kept.target?.dx === 650 && kept.target.dy === 320 && kept.target.elevation === 15, `what it was is kept (${JSON.stringify(kept)})`);
  const elev = plain.elevation;
  const t2 = await api.makeSpotlight(plain);
  flush();
  const f2 = plain.flags.penumbra.spot;
  check(f2.cone === 55 && f2.dropoff === 7 && t2.x === 1650 && t2.y === 1320 && t2.elevation === 15 && plain.elevation === elev && plain.flags.penumbra.spotKept === null,
    `a spotlight again: its beam and its target's place back (${f2.cone}, ${t2.x},${t2.y},${t2.elevation})`);
  await api.makeOrdinary(plain);
  await new Promise(r => setTimeout(r, 0));
}

// The standalone module's flags still work until migrated; null on the new key wins.
{
  const [oldTgt] = await scene.createEmbeddedDocuments("AmbientLight", [{ _id: "oldT", x: 500, y: 500, elevation: 0, config: { bright: 0, dim: 5 }, flags: { "penumbra-spot": { spot: { role: "target" } } } }]);
  const [oldSrc] = await scene.createEmbeddedDocuments("AmbientLight", [{ _id: "oldS", x: 200, y: 500, elevation: 60, config: { bright: 1, dim: 2 }, flags: { "penumbra-spot": { spot: { role: "source", targetId: "oldT", cone: 40 } } } }]);
  check(spot.isTarget(oldTgt) && spot.isSource(oldSrc) && oldSrc.object.lightSource?.constructor?.name === "SpotLightSource",
    "legacy flags[\"penumbra-spot\"].spot still read");
  await api.setTarget(oldSrc, "plain");
  check(oldSrc.flags.penumbra.spot.role === "source" && oldSrc.flags.penumbra.spot.targetId === "plain" && oldSrc.flags.penumbra.spot.cone === 40,
    "setTarget on a legacy light keeps its role and beam");
  oldTgt.flags.penumbra = { spot: null };
  check(!spot.isSpotPart(oldTgt), "flags.penumbra.spot = null overrides the legacy flags");
}

console.log(fails ? `${fails} FAILED` : "mock checks passed");
process.exit(fails ? 1 : 0);
