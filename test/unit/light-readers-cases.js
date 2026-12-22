// Soft Shadows patches the source class once per process, so each mode has its own test file: started (on) and never started (off).
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { modulesWith, wallProfileStub } from "./wall-profile-stub.js";
import { describeLight, typeState, setTypeState } from "../../scripts/light/descriptor.js";
import { standInFeatures } from "./running.js";
import { maskService, provideMaskService } from "../../scripts/light/shape/mask-service.js";
import { feature as shapeFinish } from "../../scripts/light/shape/finish.js";
import { feature as darkTargets } from "../../scripts/light/look/dark-targets.js";
import { host } from "../../scripts/host/index.js";

const require = createRequire(import.meta.url);

const LIGHT_TYPES = ["point", "elevated", "spot", "directional"];
const EXPANDOS = [
  "_penumbraSpot", "_penumbraDir", "_penumbraRadius", "_penumbraLit", "_penumbraReach", "_penumbraHoles", "_penumbraSegments",
  "_penumbraReachKey", "_penumbraReachCached", "_pnGoboBase", "_penumbraSoftSpec", "_penumbraClipShape", "_penumbraPotentialUniforms",
  "_penumbraIntensityAt", "_penumbraPool", "_penumbraProjection", "penumbraFinishesShapes", "penumbraSizeUnit", "penumbraPotential"
];

const round = v => (typeof v === "number" ? (Number.isFinite(v) ? Math.round(v * 100) / 100 + 0 : String(v)) : v);
function plain(v, depth = 0) {
  if (v === null || v === undefined || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") return round(v);
  if (typeof v === "function") return "function";
  if (ArrayBuffer.isView(v)) return [...v].map(round);
  if (Array.isArray(v)) return v.length > 16 ? `${v.length} values` : v.map(x => plain(x, depth + 1));
  if (depth > 4) return "…";
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x, depth + 1)]));
}
const pointCount = pts => (pts?.length ?? 0) / 2;
function boundsOf(pts) {
  if (!pts?.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
  return [x0, y0, x1, y1].map(v => Math.round(v) + 0);
}

export function lightReaderTests(mode = "on") {
  const SOFT = mode === "on";
  const hooks = {};
  // What the stand-ins for Foundry and PIXI were asked to do, in order, while a test records.
  const trace = [];
  let tracing = false;
  const note = line => { if (tracing) trace.push(line); };
  const labelOf = o => (typeof o?.name === "string" ? o.name : o?.constructor?.name ?? "object");
  /** The file under scripts/ that is calling in. */
  const callerFile = () => /\/scripts\/([\w\-/.]+\.js)/.exec(new Error().stack.split("\n").slice(2).find(l => l.includes("/scripts/")) ?? "")?.[1] ?? "unknown";
  /** A PIXI ticker: listeners in priority order, first added first among equals, and one added during a frame runs in it. */
  const makeTicker = name => {
    const list = [];
    const insert = entry => { let i = list.length; while (i > 0 && list[i - 1].priority < entry.priority) i--; list.splice(i, 0, entry); };
    return {
      list,
      add(fn, context, priority = 0) { insert({ fn, priority, once: false, file: callerFile() }); },
      addOnce(fn, context, priority = 0) { insert({ fn, priority, once: true, file: callerFile() }); },
      remove(fn) { for (let i = list.length - 1; i >= 0; i--) if (list[i].fn === fn) { list[i].gone = true; list.splice(i, 1); } },
      frame() {
        const ran = new Set();
        for (let next = list.find(e => !ran.has(e)); next; next = list.find(e => !ran.has(e))) {
          ran.add(next);
          if (next.once) list.splice(list.indexOf(next), 1);
          next.fn(1);
        }
      },
      census: () => list.map(e => `${e.file} at ${e.priority} on the ${name} ticker${e.once ? ", once" : ""}`)
    };
  };
  const tickers = { shared: makeTicker("shared"), canvas: makeTicker("canvas") };
  globalThis.Hooks = {
    on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f),
    call: (n, ...a) => { for (const f of hooks[n] ?? []) f(...a); return true; },
    callAll: (n, ...a) => { for (const f of hooks[n] ?? []) f(...a); return true; }
  };
  Math.clamp = (v, a, b) => Math.min(Math.max(v, a), b); Math.toRadians = d => d * Math.PI / 180; Math.toDegrees = r => r * 180 / Math.PI;
  globalThis.ClipperLib = require("clipper-lib");
  const settings = { performanceMode: { value: 1 } }, errors = [];
  globalThis.game = {
    user: { isGM: true, id: "u1" }, time: { worldTime: 0 },
    settings: {
      register: (m, k, o) => { settings[k] = { ...o, value: o.default }; },
      get: (m, k) => settings[k]?.value,
      set: async (m, k, v) => { settings[k].value = v; },
      settings: { get: key => settings[key.replace(/^penumbra\./, "")] }
    },
    keybindings: { register() {} },
    i18n: { localize: k => k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
    modules: modulesWith(wallProfileStub())
  };
  globalThis.CONST = {
    KEYBINDING_PRECEDENCE: { PRIORITY: 0 },
    EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 },
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 }
  };
  globalThis.ui = { notifications: { error() {}, info() {}, warn() {} } };
  globalThis.addEventListener = () => {};

  class Node {
    constructor() { this.children = []; this.x = 0; this.y = 0; this.position = { x: 0, y: 0, set() {} }; this.scale = { set() {} }; this.anchor = { set() {} }; }
    addChild(c) { c.parent?.removeChild?.(c); this.children.push(c); c.parent = this; note(`add ${labelOf(c)} to ${labelOf(this)}`); return c; }
    addChildAt(c, i) { c.parent?.removeChild?.(c); this.children.splice(i, 0, c); c.parent = this; note(`add ${labelOf(c)} to ${labelOf(this)} at ${i}`); return c; }
    removeChild(c) { this.children = this.children.filter(x => x !== c); c.parent = null; }
    getChildIndex(c) { return this.children.indexOf(c); }
    getGlobalPosition() { return { x: this.x, y: this.y }; }
    destroy() { this.destroyed = true; note(`destroy ${labelOf(this)}`); }
  }
  /** Answers any drawing call with itself. */
  class Chain extends Node { constructor() { super(); return new Proxy(this, { get: (t, p, r) => (p in t || typeof p === "symbol" ? Reflect.get(t, p) : () => r) }); } }
  class Polygon {
    constructor(points) { this.points = [...(points ?? [])]; }
    static create(origin, config) {
      const pts = [];
      for (let i = 0; i < 64; i++) { const t = 2 * Math.PI * i / 64; pts.push(origin.x + config.radius * Math.cos(t), origin.y + config.radius * Math.sin(t)); }
      // Foundry's sweep names the walls it met; a light-only edge is kept out of it.
      return Object.assign(new Polygon(pts), { origin, config, edges: new Set([...canvas.edges.values()].filter(e => !e.heightBounds)) });
    }
    getBounds() { const [x0, y0, x1, y1] = boundsOf(this.points) ?? [0, 0, 0, 0]; return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }; }
    contains(x, y) {
      const p = this.points; let c = false;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > y) !== (p[j + 1] > y) && x < (p[j] - p[i]) * (y - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) c = !c;
      return c;
    }
  }
  class Geometry { addAttribute() { return this; } addIndex() { return this; } getBuffer() { return { data: new Float32Array(64), update() {} }; } destroy() {} }
  class Mesh extends Node { constructor(geometry, shader) { super(); this.geometry = geometry; this.shader = shader; } }
  globalThis.PIXI = {
    Container: Node, Sprite: class extends Node { constructor(t) { super(); this.texture = t; } }, Graphics: Chain, Polygon, Geometry, Mesh,
    Text: class extends Node {}, Circle: class { constructor(x, y, r) { Object.assign(this, { x, y, radius: r }); } },
    Rectangle: class { constructor(x, y, w, h) { Object.assign(this, { x, y, width: w, height: h }); } },
    Texture: { WHITE: { id: "white" }, EMPTY: { id: "empty" }, from: path => ({ path, baseTexture: {} }), fromBuffer: (data, width, height) => ({ width, height, baseTexture: {}, destroy() {} }) },
    RenderTexture: { create: o => ({ ...o, baseTexture: {}, destroyed: false, resize(w, h) { this.width = w; this.height = h; }, destroy() { this.destroyed = true; } }) },
    Shader: Object.assign(class { constructor(program, uniforms) { this.program = program; this.uniforms = uniforms; } }, { from: (v, f, uniforms) => ({ uniforms: { ...uniforms } }) }),
    Program: { from: (v, f, name) => ({ name, fragmentSrc: f }) },
    State: Object.assign(class {}, { for2d: () => new PIXI.State() }), Matrix: class { set() { return this; } },
    BLEND_MODES: { NORMAL: 0, ADD: 1, MULTIPLY: 2, SCREEN: 3, MAX_COLOR: 30 }, DRAW_MODES: { TRIANGLES: 4 },
    SCALE_MODES: { LINEAR: 1, NEAREST: 0 }, WRAP_MODES: { CLAMP: 33071, REPEAT: 10497 }, UPDATE_PRIORITY: { HIGH: 25, NORMAL: 0, LOW: -25 },
    Ticker: { shared: tickers.shared },
    utils: { earcut: require("earcut").default ?? require("earcut") }
  };

  class Shader {
    static _createFragmentShader() { return "precision mediump float;\nvarying vec2 vUvs;\nvoid main() {\n  gl_FragColor = vec4(1.0);\n}"; }
    static get defaultUniforms() { return { ratio: 1, exposure: 0 }; }
    static create() { const s = new this(); s.program = { fragmentSrc: this._createFragmentShader() }; s.uniforms = { ...this.defaultUniforms }; return s; }
  }
  const lightBox = new Node();
  class PointLightSource {
    constructor({ object } = {}) { this.object = object; this.sourceId = `AmbientLight.${object.id}`; this.layers = { background: {}, coloration: {}, illumination: {} }; this.level = null; }
    get active() { return !this.data?.disabled; }
    get priority() { return this.data?.priority ?? 0; }
    initialize(data = this.data) {
      if (data === this.data) note(`source rebuilt ${this.sourceId}`);
      this.initializing = true;
      this.data = data;
      this.radius = Math.max(data.bright, data.dim);
      this.x = data.x; this.y = data.y;
      this._shaderClasses = this._configureShaders();
      this._createShapes();
      for (const k in this.layers) this._drawMesh(k);
      for (const k in this.layers) this._updateCommonUniforms(this.layers[k].shader);
      if (data.disabled) canvas.effects.lightSources.delete(this.sourceId); else canvas.effects.lightSources.set(this.sourceId, this);
      this.initializing = false;
      return this;
    }
    static get _layers() { return { background: { defaultShader: Shader }, coloration: { defaultShader: Shader }, illumination: { defaultShader: Shader } }; }
    _configureShaders() { return { background: Shader, coloration: Shader, illumination: Shader }; }
    _getPolygonConfiguration() { return { radius: this.radius, type: "light" }; }
    _createShapes() { this.shape = Polygon.create({ x: this.x, y: this.y }, this._getPolygonConfiguration()); }
    _couldShapesChange() { return false; }
    _updateGeometry() {}
    _updateCommonUniforms(shader) { shader.uniforms.common = 1; if (!this.initializing) note(`uniforms written ${this.sourceId}`); }
    _drawMesh(k) { const shader = this._shaderClasses[k].create(); const mesh = { shader, parent: k === "illumination" ? lightBox : null }; Object.assign(this.layers[k], { shader, mesh }); return mesh; }
    destroy() { this.destroyed = true; note(`destroy source ${this.sourceId}`); }
  }
  class AmbientLight extends Node {
    constructor(doc) { super(); this.document = doc; this.id = doc.id; doc.object = this; this.controls = new Node(); this.field = new Node(); }
    renderFlags = { set: flags => note(`renderFlags ${this.id} ${Object.keys(flags).join(",")}`) };
    get isPreview() { return false; }
    initializeLightSource() {
      note(`initializeLightSource ${this.id}`);
      if (this._isLightSourceDisabled()) { this.lightSource?.destroy(); this.lightSource = undefined; return; }
      this.lightSource ??= new CONFIG.Canvas.lightSourceClass({ object: this });
      this.lightSource.initialize(this._getLightSourceData());
    }
    _getLightSourceData() {
      const d = this.document;
      return { x: d.x, y: d.y, bright: d.config.bright * 20, dim: d.config.dim * 20, elevation: d.elevation, walls: d.config.walls !== false, angle: 360, attenuation: 0.5, luminosity: d.config.luminosity, disabled: false };
    }
    _isLightSourceDisabled() { return !!this.document.hidden; }
    _getTooltipText() { return ""; }
    _refreshField() {}
    control() {}
  }
  class EffectsCanvasGroup { testInsideLight() { return false; } }
  globalThis.CONFIG = { Canvas: { lightSourceClass: PointLightSource } };
  const hasProperty = (o, path) => path.split(".").reduce((a, k) => (a && typeof a === "object" && k in a ? a[k] : undefined), o) !== undefined;
  globalThis.foundry = {
    utils: { hasProperty, randomID: () => "id" },
    canvas: { placeables: { AmbientLight }, sources: { PointLightSource }, groups: { EffectsCanvasGroup, CanvasVisibility: class { refreshVisibility() {} refresh() {} } }, layers: {} }
  };

  const docs = new Map();
  const scene = { id: "s", grid: { distance: 5, units: "ft" }, background: { src: null }, lights: { get: id => docs.get(id), has: id => docs.has(id), values: () => docs.values(), [Symbol.iterator]: () => docs.values(), get size() { return docs.size; } }, walls: [] };
  const renderer = { render(object, { renderTexture } = {}) { note(`render to ${renderTexture ? `${renderTexture.width}x${renderTexture.height}` : "the screen"}`); }, renderTexture: { current: null, sourceFrame: { clone: () => ({}) }, destinationFrame: { clone: () => ({}) }, bind() {} }, framebuffer: { blit() {} }, batch: { flush() {} }, gl: {}, state: { blendModes: [] }, texture: { bind() {} } };
  globalThis.canvas = {
    ready: true, scene, level: null, edges: new Map(),
    dimensions: { size: 100, distance: 5, maxR: 5000, sceneRect: { x: 0, y: 0, width: 4000, height: 3000, right: 4000, bottom: 3000 }, rect: { x: -1000, y: -750, width: 6000, height: 4500, right: 5000, bottom: 3750 } },
    stage: { pivot: { x: 2000, y: 1500 }, scale: { x: 1 }, toLocal: p => p, worldTransform: { a: 1, d: 1, tx: 0, ty: 0 } },
    app: { ticker: tickers.canvas, renderer, screen: { width: 4000, height: 3000 } },
    perception: { update(flags) { note(`perception ${Object.keys(flags).filter(k => flags[k]).join(",")}`); } },
    interface: new Node(), tokens: { placeables: [] },
    effects: { lightSources: new Map(), illumination: { lights: lightBox }, background: { lighting: new Node() } },
    lighting: { placeables: [], preview: new Node(), controlled: [], active: true, get: id => canvas.lighting.placeables.find(p => p.id === id), activate() {} }
  };

  // One full-height wall east of the lamp, running south across the spotlight's beam, aslant so the directional light casts its shadow.
  const WALL = [1150, 800, 1350, 2200];
  const wallOf = { id: "long", door: 0, ds: 0, flags: {}, c: WALL, parent: scene };
  scene.walls.push(wallOf);
  canvas.edges.set("wall.long", { id: "wall.long", type: "wall", a: { x: WALL[0], y: WALL[1] }, b: { x: WALL[2], y: WALL[3] }, light: 20, sight: 20, move: 20, object: { document: wallOf } });

  const bounceOn = { bounce: { on: true } };
  const light = (id, x, y, elevation, flags, config = {}) => ({
    id, documentName: "AmbientLight", uuid: `Scene.s.AmbientLight.${id}`, name: id, x, y, elevation, rotation: 0, hidden: false, parent: scene,
    config: { bright: 10, dim: 20, color: "#ffaa55", alpha: 0.5, luminosity: 0.5, ...config }, flags: { penumbra: { ...bounceOn, ...flags } }
  });
  const DOCS = {
    point: light("point", 1000, 1000, 0, { shadows: { tint: "#336699" } }),
    elevated: light("elevated", 2000, 1000, 5, {}),
    spot: light("spot", 1000, 2000, 30, { spot: { role: "source", targetId: "target" } }),
    directional: light("directional", 3000, 2000, 0, { directional: { altitude: 45, orbit: "off" } })
  };
  const targetDoc = light("target", 1400, 2000, 0, { spot: { role: "target" }, bounce: undefined });

  let soft, bounce, volumes, exposure, shared, softX, bounceX, volumesX, exposureX, running;
  const lights = {}, sources = {};
  const consoleError = console.error;

  beforeAll(async () => {
    console.error = (...a) => { errors.push(a.map(x => (x instanceof Error ? x.stack : String(x))).join(" ")); };
    shared = await import("../../scripts/host/scene/lights.js");
    (await import("../../scripts/host/settings/general.js")).feature.registerSettings();
    soft = await import("../../scripts/effects/soft-shadows/index.js");
    const { softSpec } = await import("../../scripts/effects/soft-shadows/spec.js");
    const { lightConfig, angularSize, shouldSoften } = await import("../../scripts/effects/soft-shadows/config.js");
    const { sourceLightType } = await import("../../scripts/effects/soft-shadows/diagnose.js");
    softX = { softSpec, lightConfig, angularSize, sourceLightType, shouldSoften, sourceRadius: shared.sourceRadius };
    const spot = await import("../../scripts/light/types/spot/index.js");
    const directional = await import("../../scripts/light/types/directional/index.js");
    const elevated = await import("../../scripts/light/types/point/elevated.js");
    const gobo = await import("../../scripts/light/gobo/index.js");
    bounce = await import("../../scripts/effects/bounce/index.js");
    bounceX = { ...await import("../../scripts/effects/bounce/emitters.js"), ...await import("../../scripts/effects/bounce/areas.js") };
    volumes = await import("../../scripts/effects/volumes/index.js");
    const built = (await import("../../scripts/effects/volumes/build.js?expose=lightData,changeKey,spotWalls,airStrength")).__exposed;
    volumesX = { ...built, ...await import("../../scripts/effects/volumes/sync.js"), ...await import("../../scripts/effects/volumes/order.js") };
    const exposureModule = await import("../../scripts/effects/exposure.js?expose=foundryLights");
    exposure = exposureModule; exposureX = exposureModule.__exposed;
    for (const f of [soft, spot, directional, bounce, volumes]) f.feature.registerSettings();
    // The order of penumbra.js's list. The parts are started here one by one: this file loads some of them through
    // ?expose, which makes a second copy of a module that penumbra.js's own imports would not reach.
    const blend = await import("../../scripts/light/look/blend.js");
    const first = [shapeFinish, darkTargets, blend.feature, ...(SOFT ? [soft.feature] : []), exposure.feature, spot.feature, directional.feature];
    for (const feature of first) feature.init(host);
    running = await standInFeatures(["spot", "directional"]);
    running.add("spot"); running.add("directional");
    for (const part of [elevated, gobo]) part.feature.init(host);

    for (const doc of [targetDoc, ...Object.values(DOCS)]) docs.set(doc.id, doc);
    for (const doc of [targetDoc, ...Object.values(DOCS)]) canvas.lighting.placeables.push(new AmbientLight(doc));
    for (const l of canvas.lighting.placeables) l.initializeLightSource();
    for (const k of LIGHT_TYPES) { lights[k] = DOCS[k].object; sources[k] = lights[k].lightSource; }
    console.error = consoleError;
  });

  const each = fn => Object.fromEntries(LIGHT_TYPES.map(k => [k, plain(fn(sources[k], lights[k], k))]));

  test("nothing failed while the lights were built", () => {
    expect(errors).toEqual([]);
  });

  describe("the lightTypes", () => {
    test("each light's source class and the data Foundry gets", () => {
      expect(each(s => ({ class: s.constructor.name, data: s.data, radius: s.radius }))).toMatchSnapshot();
    });
    test("a spotlight's target emits nothing", () => {
      expect(targetDoc.object.lightSource).toBeUndefined();
    });
    test("the expando names each light carries: on its placeable, its source and its source class", () => {
      const own = o => EXPANDOS.filter(n => o && n in o && o[n] !== undefined && o[n] !== null);
      expect(each((s, l) => ({ placeable: own(l), source: own(s), class: own(s.constructor) }))).toMatchSnapshot();
    });
    test("the descriptor Penumbra keeps on each source", () => {
      expect(each(s => (s.penumbra ? Object.keys(s.penumbra).sort() : null))).toMatchSnapshot();
    });
    test("what the placeable expandos hold", () => {
      const spotOf = l => typeState(l, "spot");
      expect(each((s, l) => ({
        _penumbraDir: typeState(l, "directional"),
        _penumbraSpot: spotOf(l) ? { keys: Object.keys(spotOf(l)).sort(), geom: Object.keys(spotOf(l).geom ?? {}).sort(), target: spotOf(l).target, lamp: spotOf(l).lamp ?? null, cfg: spotOf(l).cfg } : null
      }))).toMatchSnapshot();
    });
    test("what the source expandos hold", () => {
      expect(each(s => {
        const d = describeLight(s);
        return {
          lit: null, reach: boundsOf(d.reach), segments: d.segments?.length ?? null,
          goboBase: d.goboBase ? Object.keys(d.goboBase).sort() : null,
          potential: d.potential?.key ?? null, sizeUnit: d.sizeUnit, finishesShapes: null,
          potentialUniforms: d.potentialUniforms ? Object.keys(d.potentialUniforms()).sort() : null,
          pool: d.pool ? [d.pool()(1400, 2000), d.pool()(1000, 1000)] : null,
          intensityAt: null
        };
      })).toMatchSnapshot();
    });
    test("where each light points: a directional light's direction, a spotlight's beam", () => {
      expect(each(s => (({ direction, beam }) => ({ direction, beam }))(describeLight(s)))).toMatchSnapshot();
    });
    test("a directional light's uniform update writes the shader Foundry passed and no other", () => {
      const s = sources.directional, background = s.layers.background.shader, coloration = s.layers.coloration.shader;
      coloration.uniforms.pnProjOn = 7;
      try {
        s._updateCommonUniforms(background);
        expect(coloration.uniforms.pnProjOn).toBe(7);
      } finally { s._updateCommonUniforms(coloration); }
      expect(coloration.uniforms.pnProjOn).toBe(0);
    });
    test("a spotlight with no gobo writes the gobo uniforms' defaults, as the other lightTypes do", () => {
      const shader = sources.spot.layers.coloration.shader;
      shader.uniforms.pnGoboTile = 1;
      sources.spot._updateCommonUniforms(shader);
      expect(shader.uniforms.pnGoboTile).toBe(0);
    });
    test("each layer's shader: the patches it carries", () => {
      expect(each(s => Object.fromEntries(Object.entries(s.layers).map(([k, l]) => [k, l.shader.constructor.penumbraPatches ?? []])))).toMatchSnapshot();
    });
  });

  describe("the mask service", () => {
    test("Soft Shadows provides it when it starts; a second provider is refused", () => {
      const second = { isSoft: () => false, bulbOf: () => null, shadowTintOf: () => "", litTest: () => null, maskOf: () => null, onMaskDrawn: () => () => {} };
      if (SOFT) expect(() => provideMaskService(second)).toThrow("a provider is already registered");
      else expect(Object.isFrozen(maskService())).toBe(true);
    });
    test("what the service answers for each light, and the hard shape kept beside a wider one", () => {
      const kept = s => (s.penumbra?.hardShape ? describeLight(s).hardShape.points : null);
      expect(each(s => ({
        isSoft: maskService().isSoft(s),
        bulbOf: maskService().bulbOf(s),
        hardShapeOf: (h => (h ? { points: pointCount(h), bounds: boundsOf(h), isDrawnShape: h === s.shape.points } : null))(kept(s)),
        shadowTintOf: maskService().shadowTintOf(s),
        litTest: maskService().litTest(s)
      }))).toMatchSnapshot();
    });
    test("the hard shape of a light drawn as Foundry cut it is its drawn shape", () => {
      for (const s of Object.values(sources)) if (!s.penumbra?.hardShape) expect(describeLight(s).hardShape).toBe(s.shape);
    });
  });

  describe("Soft Shadows", () => {
    test("the drawn shape of each light", () => {
      expect(each(s => ({ points: pointCount(s.shape.points), bounds: boundsOf(s.shape.points) }))).toMatchSnapshot();
    });
    if (!SOFT) return;
    test("its config for each light", () => {
      expect(each(s => ({ softened: softX.shouldSoften(s), config: softX.lightConfig(s), angular: softX.angularSize(s), lightType: softX.sourceLightType(s), radius: softX.sourceRadius(s) }))).toMatchSnapshot();
    });
    test("its spec for each light: the bulb, its heights, the mask's rect, the lit shape, the detection", () => {
      expect(each(s => (({ lit, maxTexels, ...spec }) => ({ ...spec, lit: lit ? boundsOf(lit) : null }))(softX.softSpec(s)))).toMatchSnapshot();
    });
    test("the shapes it keeps for each light", () => {
      expect(each(s => {
        const st = soft._test.stateOf(s);
        return {
          info: String(st?.shapeInfo ?? "").replace(/ [\d.]+ms$/, ""), maskOn: !!st?.on,
          hard: { points: pointCount(st?.hardShape?.points), bounds: boundsOf(st?.hardShape?.points) },
          detect: { bounds: boundsOf(st?.detectShape?.points), isHard: st?.detectShape === st?.hardShape }
        };
      })).toMatchSnapshot();
    });
    test.runIf(SOFT)("a lamp built again on the same walls asks its short-wall test once for each point", () => {
      for (let i = 0; i < 3; i++) lights.point.initializeLightSource();
      const st = soft._test.stateOf(sources.point), heights = st.heights;
      let asked = 0;
      Object.defineProperty(st, "heights", { configurable: true, get: () => { asked++; return heights; } });
      try { expect(st.detectShape.contains(sources.point.x, sources.point.y)).toBe(true); }
      finally { Object.defineProperty(st, "heights", { configurable: true, writable: true, value: heights }); }
      expect(asked).toBe(1);
    });
    test.runIf(SOFT)("a detection shape built late, after a change inside the throttle, still leaves out short-wall shadows", () => {
      vi.useFakeTimers();
      const flags = DOCS.point.flags.penumbra.shadows;
      try {
        lights.point.initializeLightSource();
        flags.bulb = 2;
        lights.point.initializeLightSource();
        const st = soft._test.stateOf(sources.point), throttled = st.detectShape, heights = st.heights;
        vi.advanceTimersByTime(150);
        tickers.canvas.frame();
        expect(st.detectShape).not.toBe(throttled);
        let asked = 0;
        Object.defineProperty(st, "heights", { configurable: true, get: () => { asked++; return heights; } });
        try { expect(st.detectShape.contains(sources.point.x, sources.point.y)).toBe(true); }
        finally { Object.defineProperty(st, "heights", { configurable: true, writable: true, value: heights }); }
        expect(asked).toBe(1);
      } finally {
        delete flags.bulb;
        vi.advanceTimersByTime(150);
        tickers.canvas.frame();
        vi.useRealTimers();
        lights.point.initializeLightSource();
      }
    });
    test("the mask uniforms on each light's illumination shader", () => {
      expect(each(s => (({ penumbraEnabled, penumbraRect, penumbraMask }) => ({ penumbraEnabled, penumbraRect, hasMask: !!penumbraMask }))(s.layers.illumination.shader.uniforms))).toMatchSnapshot();
    });
  });

  describe("Bounce", () => {
    test("the emitters: one per light with Bounce on, by light type", () => {
      expect(bounceX.emitters().map(e => ({ key: e.key, lightType: e.lightType, isSource: e.source === sources[e.doc.id], isLight: e.light === lights[e.doc.id] }))).toMatchSnapshot();
    });
    test("the Shadow Tint emitters", () => {
      expect(bounceX.tintEmitters().map(e => ({ key: e.key, lightType: e.lightType, tint: plain(e.tint) }))).toMatchSnapshot();
    });
    test("what the plan takes from each emitter: the lit area, its circle, its bright and dim zones", () => {
      const asked = { litTest: [] };
      const spies = SOFT ? [
        vi.spyOn(maskService(), "litTest").mockImplementation(s => { asked.litTest.push(s.object.id); return null; })
      ] : [];
      try { bounce._simple.rebuildSimple(); }
      finally { for (const s of spies) s.mockRestore(); }
      const entries = bounce._simple.simpleState.entries ?? bounce._simple.simpleState.targets ?? [];
      const byLight = {};
      for (const e of entries) (byLight[e.light] ??= []).push({ own: plain(e.own ?? null), near: e.near, isTint: !!e.isTint, share: round(e.share), lift: round(e.lift), tint: plain(e.tint) });
      expect({ asked: { litTest: [...new Set(asked.litTest)].sort() }, byLight }).toMatchSnapshot();
    });
    // The door module's panel is a light-only edge with its own heights: Foundry's sweep leaves it out, so a
    // softened lamp's hard shape runs through it.
    test("bounced light stops at a moving door's panel", () => {
      const panel = { id: "sd.panel", type: "wall", a: { x: 850, y: 950 }, b: { x: 850, y: 1050 }, light: 20, sight: 20, move: 0, heightBounds: { bottom: 0, top: Infinity } };
      const grid = { rect: { x: 800, y: 800 }, cell: 50, w: 12, h: 8 };
      const litAt = (cells, x, y) => cells[Math.floor((y - grid.rect.y) / grid.cell) * grid.w + Math.floor((x - grid.rect.x) / grid.cell)];
      canvas.edges.set(panel.id, panel);
      lights.point.initializeLightSource();
      try {
        const cells = bounce._simple.lampLitCells(grid, sources.point);
        expect(litAt(cells, 925, 1025), "between the lamp and the panel").toBe(1);
        expect(litAt(cells, 825, 1025), "behind the panel").toBe(0);
        expect(litAt(cells, 825, 825), "past the panel's end").toBe(1);
      } finally {
        canvas.edges.delete(panel.id);
        lights.point.initializeLightSource();
      }
    });
    test("the wall: Bounce cuts its areas at it and counts it among the walls that stop light", () => {
      const { walls, doors, stats } = bounce._simple.areaWalls();
      expect({ areaWalls: walls, doors, stats, lightWalls: bounceX.lightWalls().map(({ id, ax, ay, bx, by, bottom, top }) => plain({ id, ax, ay, bx, by, bottom, top })) }).toMatchSnapshot();
      bounce._simple.rebuildSimple();
      expect(bounce._simple.simpleState.areas).toHaveLength(1);
    });
    test("the wall: a lamp's lit cells stop at it when the lamp has a mask, and run through it with its hard shape alone", () => {
      const grid = { rect: { x: 800, y: 800 }, cell: 50, w: 12, h: 8 };
      const litAt = (cells, x, y) => cells[Math.floor((y - grid.rect.y) / grid.cell) * grid.w + Math.floor((x - grid.rect.x) / grid.cell)];
      const cells = bounce._simple.lampLitCells(grid, sources.point);
      expect(litAt(cells, 1075, 1025), "between the lamp and the wall").toBe(1);
      expect(litAt(cells, 1275, 1025), "behind the wall").toBe(SOFT ? 0 : 1);
    });
    test("the wall: the beam's air takes it as a wall", () => {
      const packed = volumesX.spotWalls(lights.spot, { beam: { h: 600 }, origin: [1000, 2000], rect: [0, 0, 4000, 3000], mask: null });
      expect({ count: packed.count, first: plain([...packed.seg.slice(0, 4)]) }).toMatchSnapshot();
    });
    test("where a directional light lands: from the placeable's direction, the source's shape unread", () => {
      const e = bounceX.emitters().find(x => x.lightType === "directional");
      expect(bounceX.directionalLit(e).map(boundsOf)).toMatchSnapshot();
    });
    test("with Spot and Directional off, the effects take their lights for point lights", () => {
      const unclaimed = doc => ({ object: { document: doc }, data: { bright: 100, dim: 200 } });
      const read = () => ({
        emitters: bounceX.emitters().map(e => e.lightType),
        angular: softX.angularSize(unclaimed(DOCS.directional))
      });
      const on = read();
      running.delete("spot"); running.delete("directional");
      let off;
      try { off = read(); }
      finally { running.add("spot"); running.add("directional"); }
      expect(on).toMatchObject({ emitters: ["point", "point", "spot", "directional"], angular: true });
      expect(off).toMatchObject({ emitters: ["point", "point", "point", "point"], angular: false });
    });
    test("with Spot off, a spot-flagged light gets a point light's gobo", async () => {
      const { goboConfig } = await import("../../scripts/light/gobo/config.js");
      const doc = light("spot-gobo", 500, 500, 0, { spot: { role: "source", targetId: "target" }, gobo: { image: "stained", zoom: 3, scale: 2 } });
      const source = { object: { document: doc }, data: { x: 500, y: 500, dim: 200, elevation: 0 }, radius: 200 };
      const read = () => {
        const shader = { uniforms: { pnGoboOn: 0, pnGoboMode: 0 } };
        foundry.canvas.sources.PointLightSource.prototype._updateCommonUniforms.call(source, shader);
        return { scaleX: goboConfig(doc).scaleX, on: shader.uniforms.pnGoboOn, mode: shader.uniforms.pnGoboMode };
      };
      vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ putImageData() {} }) }) });
      vi.stubGlobal("ImageData", class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } });
      let on, off;
      try {
        on = read();
        running.delete("spot");
        off = read();
      } finally {
        running.add("spot");
        vi.unstubAllGlobals();
      }
      expect(on).toEqual({ scaleX: 3, on: 0, mode: 0 });
      expect(off).toEqual({ scaleX: 2, on: 1, mode: 1 });
    });
    test("a light switched off in its data emits for no effect: Volumetrics reads it as Bounce and Soft Shadows do", () => {
      const off = { document: DOCS.point, lightSource: { active: true, data: { disabled: true }, x: 0, y: 0, radius: 100, shape: { points: [0, 0, 100, 0, 0, 100] } } };
      expect(volumesX.lightData(off, "point")).toBeNull();
    });
    test("a spotlight's pool, for its Shadow Tint", () => {
      expect(each(s => (describeLight(s).pool ? "pool" : null))).toMatchSnapshot();
    });
  });

  describe("Volumetrics", () => {
    const lightTypeOf = k => (k === "elevated" ? "point" : k);
    test("a directional light or spotlight the descriptor cannot aim draws no air", () => {
      for (const k of ["directional", "spot"]) {
        const kept = typeState(lights[k], k);
        setTypeState(lights[k], k, null);
        try { expect(volumesX.lightData(lights[k], k), k).toBeNull(); }
        finally { setTypeState(lights[k], k, kept); }
        expect(volumesX.lightData(lights[k], k), k).not.toBeNull();
      }
    });
    test("the data each light's volume is built from", () => {
      expect(each((s, l, k) => {
        const d = volumesX.lightData(l, lightTypeOf(k));
        return d ? { ...d, shape: { points: pointCount(d.shape), bounds: boundsOf(d.shape), isDrawnShape: d.shape === s.shape.points } } : null;
      })).toMatchSnapshot();
    });
    test("a spotlight's air, and any light's without a mask, is cut where its hard shape is", () => {
      for (const k of LIGHT_TYPES) {
        if (maskService().maskOf(sources[k]) && lightTypeOf(k) !== "spot") continue;
        expect(volumesX.lightData(lights[k], lightTypeOf(k)).shape, k).toBe(describeLight(sources[k]).hardShape.points);
      }
    });
    test("a masked light's air reaches all the light can: its drawn shape, or the scene for a directional light", () => {
      const masked = LIGHT_TYPES.filter(k => maskService().maskOf(sources[k]) && lightTypeOf(k) !== "spot");
      expect(masked.length > 0).toBe(SOFT);
      for (const k of masked) {
        const shape = volumesX.lightData(lights[k], lightTypeOf(k)).shape;
        if (lightTypeOf(k) !== "directional") expect(shape, k).toBe(sources[k].shape.points);
        else {
          const r = canvas.dimensions.sceneRect;
          expect(shape, k).toStrictEqual([r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height]);
        }
      }
    });
    test("the mask a light's air is shaded by is the one its own layers read", () => {
      for (const k of LIGHT_TYPES) {
        const mask = maskService().maskOf(sources[k]);
        if (!mask) continue;
        const u = sources[k].layers.illumination.shader.uniforms, r = softX.sourceRadius(sources[k]);
        expect(mask.texture, k).toBe(u.penumbraMask);
        expect(mask.darkness, k).toBeCloseTo(2 - u.penumbraEnabled, 6);
        const [x, y, w, h] = u.penumbraRect;
        expect(mask.rect.map(round), k).toStrictEqual([sources[k].data.x - r + x * 2 * r, sources[k].data.y - r + y * 2 * r, w * 2 * r, h * 2 * r].map(round));
      }
    });
    test("the key that rebuilds each light's volume", () => {
      expect(each((s, l, k) => volumesX.changeKey(l, lightTypeOf(k), {}))).toMatchSnapshot();
    });
    test("a light dimmed below Brightness 0.5 dims its air; from 0.5 up the air keeps its own Brightness", () => {
      const at = luminosity => volumesX.airStrength({ brightness: 0.8 }, { data: { luminosity } }, 0);
      expect(at(0.5)).toBeCloseTo(0.8, 6);
      expect(at(1)).toBeCloseTo(0.8, 6);
      expect(at(0.25)).toBeCloseTo(0.4, 6);
      expect(at(0)).toBe(0);
      expect(volumesX.airStrength({ brightness: 0.8 }, { data: { luminosity: 0.5 } }, 2)).toBeCloseTo(0.48, 6);
    });
  });

  describe("Exposure", () => {
    test("the lights it counts, each with its level and its background layer", () => {
      const found = exposureX.foundryLights();
      const idOf = mesh => LIGHT_TYPES.find(k => sources[k].layers.illumination.mesh === mesh);
      expect(found.map(f => ({ light: idOf(f.mesh), level: round(f.level), background: !!f.background }))).toMatchSnapshot();
    });
  });

  // docs/architecture.md, step 8. Each test fires one Foundry hook and records what Penumbra asks of Foundry and PIXI:
  // `now` while the hook runs, `later` over the three seconds of timers and frames that follow (each distinct request
  // once, in the order it first came). The parts start in this file's order, which differs from penumbra.js's;
  // test/unit/entry-cases.js pins the order there.
  describe("listeners, teardown and tickers", () => {
    const FRAME_MS = 16;
    const frame = () => { tickers.shared.frame(); tickers.canvas.frame(); };
    const settle = (ms = 3000) => { for (let t = 0; t < ms; t += FRAME_MS) { vi.advanceTimersByTime(FRAME_MS); frame(); } };
    const recorded = fn => {
      const consoleError = console.error, consoleWarn = console.warn;
      console.error = (...a) => note(`console.error ${String(a[0]).slice(0, 90)}`);
      console.warn = (...a) => note(`console.warn ${String(a[0]).slice(0, 90)}`);
      trace.length = 0; tracing = true;
      try { fn(); return [...trace]; }
      finally { tracing = false; console.error = consoleError; console.warn = consoleWarn; }
    };
    /** What a hook's listeners do at once, and what follows from timers and frames. */
    const run = fire => {
      const now = recorded(fire);
      // Volumetrics keeps what it heard in its own state until its next frame.
      const pending = { ...volumesX.syncPending(), orderDue: volumesX.orderDue() };
      for (const [key, means] of [["check", "looks its lights over"], ["dirty", "rebuilds every light's air"], ["orderDue", "places itself above the tokens"]]) if (pending[key]) now.push(`Volumetrics ${means} next frame`);
      const later = [...new Set(recorded(settle))];
      return { now, later };
    };
    const fire = (hook, ...args) => () => Hooks.callAll(hook, ...args);
    const flag = (key, value) => ({ flags: { penumbra: { [key]: value } } });
    /** Runs with a document changed, then puts it back and lets the lights settle. */
    const changed = (doc, change, body) => {
      const before = structuredClone({ x: doc.x, y: doc.y, name: doc.name, rotation: doc.rotation, config: doc.config, flags: doc.flags });
      change(doc);
      try { return body(); }
      finally { Object.assign(doc, before); doc.object?.initializeLightSource(); settle(); }
    };
    const tokenDoc = { id: "walker", documentName: "Token", uuid: "Scene.s.Token.walker", name: "walker", x: 500, y: 500, elevation: 0, width: 1, height: 1, hidden: false, flags: {}, light: { dim: 0, bright: 0 }, parent: scene };
    const token = { id: "walker", document: tokenDoc, isPreview: false, x: 500, y: 500, w: 100, h: 100, center: { x: 550, y: 550 } };
    tokenDoc.object = token;
    const wallDoc = { id: "w1", documentName: "Wall", c: [0, 0, 100, 0], parent: scene };
    let scheduleReport;
    /** The work that runs in every frame now, by slot, in the order a frame runs it. */
    const everyFrame = () => Object.entries(scheduleReport().slots).flatMap(([slot, { tasks }]) => tasks.filter(task => task.running).map(task => `${task.id} in ${slot}`));
    const spare = light("spare", 2500, 2500, 0, {});
    // A light Bounce leaves out, so its listener's own tests of a change show.
    const unbounced = light("unbounced", 2600, 600, 0, { bounce: { mode: "off" } });

    beforeAll(async () => {
      const consoleError = console.error;
      console.error = (...a) => { errors.push(a.map(x => (x instanceof Error ? x.stack : String(x))).join(" ")); };
      vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
      // Past any time the lights recorded on the real clock.
      vi.advanceTimersByTime(600000);
      globalThis.requestAnimationFrame = fn => setTimeout(fn, FRAME_MS);
      globalThis.cancelAnimationFrame = id => clearTimeout(id);
      const realSetTimeout = globalThis.setTimeout;
      globalThis.setTimeout = (fn, ms, ...rest) => { note(`setTimeout ${ms ?? 0} from ${callerFile()}`); return realSetTimeout(fn, ms, ...rest); };
      const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);
      const flatten = (o, prefix = "", out = {}) => { for (const [k, v] of Object.entries(o)) { if (isObject(v) && Object.keys(v).length) flatten(v, `${prefix}${k}.`, out); else out[`${prefix}${k}`] = v; } return out; };
      Object.assign(foundry.utils, {
        flattenObject: o => flatten(o),
        getProperty: (o, path) => path.split(".").reduce((a, k) => (isObject(a) ? a[k] : undefined), o),
        setProperty: (o, path, value) => { const keys = path.split("."), last = keys.pop(); keys.reduce((a, k) => (a[k] ??= {}), o)[last] = value; return true; }
      });
      ({ scheduleReport } = await import("../../scripts/host/frame/schedule.js"));
      const motion = await import("../../scripts/light/animate/motion.js");
      const live = await import("../../scripts/light/animate/live.js");
      const follow = await import("../../scripts/light/animate/follow.js");
      const edgeClock = await import("../../scripts/host/walls/edge-clock.js");
      const lightIcons = await import("../../scripts/light/marker/control-icon.js");
      for (const part of [edgeClock, volumes, bounce, motion, live, follow, lightIcons]) part.feature.init(host);
      for (const doc of docs.values()) doc.update = async function (changes) { note(`update ${this.id} ${JSON.stringify(changes)}`); return this; };
      scene.tokens = { get: id => (id === tokenDoc.id ? tokenDoc : undefined) };
      canvas.tokens.placeables.push(token);
      Hooks.callAll("canvasReady", canvas);
      settle();
      console.error = consoleError;
    });
    afterAll(() => { vi.useRealTimers(); });

    test("nothing failed while the remaining parts started and the canvas was drawn", () => {
      expect(errors).toEqual([]);
    });

    describe("tickers", () => {
      test("host/frame/schedule.js holds the one callback for each slot on the canvas ticker, and PIXI's shared ticker holds none", () => {
        expect({ shared: tickers.shared.census(), canvas: tickers.canvas.census() }).toEqual({
          shared: [],
          canvas: ["host/frame/schedule.js at 25 on the canvas ticker", "host/frame/schedule.js at 0 on the canvas ticker", "host/frame/schedule.js at -24 on the canvas ticker"]
        });
      });
      test("the slots, and the work registered in each, once the canvas is drawn", () => {
        expect(scheduleReport().slots).toMatchSnapshot();
      });
      test("a frame with nothing changed", () => {
        expect(recorded(frame)).toMatchSnapshot();
      });
      test("a light rebuilt at a new place: its mask is drawn in a frame, never while it is rebuilt", () => {
        expect(changed(DOCS.point, doc => { doc.x += 40; }, () => run(() => lights.point.initializeLightSource()))).toMatchSnapshot();
      });
      test("a light given a motion is rebuilt in every frame's update slot until the motion goes", () => {
        const withMotion = changed(DOCS.elevated, doc => { doc.flags.penumbra.motion = { pendulum: { swing: 20, period: 2, epoch: 0 } }; }, () => {
          const heard = run(fire("updateAmbientLight", DOCS.elevated, flag("motion", { pendulum: { swing: 20 } }), {}, "u1"));
          return { heard, everyFrame: everyFrame() };
        });
        const without = run(fire("updateAmbientLight", DOCS.elevated, flag("motion", null), {}, "u1"));
        expect({ withMotion, without, everyFrame: everyFrame() }).toMatchSnapshot();
      });
      test("a spotlight set sweeping and a directional light set orbiting each run in every frame, until they stop", () => {
        const sweeping = changed(DOCS.spot, doc => { doc.flags.penumbra.spot.sweep = { speed: 10, arc: 90 }; }, () => {
          const heard = run(fire("updateAmbientLight", DOCS.spot, { name: "spot" }, {}, "u1"));
          return { heard, everyFrame: everyFrame() };
        });
        const orbiting = changed(DOCS.directional, doc => { Object.assign(doc.flags.penumbra.directional, { orbit: "realtime", speed: 3600, epoch: 0 }); }, () => {
          const heard = run(fire("updateAmbientLight", DOCS.directional, { name: "directional" }, {}, "u1"));
          return { heard, everyFrame: everyFrame() };
        });
        const stopped = [run(fire("updateAmbientLight", DOCS.spot, { name: "spot" }, {}, "u1")), run(fire("updateAmbientLight", DOCS.directional, { name: "directional" }, {}, "u1"))];
        expect({ sweeping, orbiting, stopped, everyFrame: everyFrame() }).toMatchSnapshot();
      });
      test("work asked for once runs in the next frame: a spotlight's overlay and re-aim, and Soft Shadows' Visualize", () => {
        const asked = recorded(() => { Hooks.callAll("penumbraVisualize", "point", true); Hooks.callAll("updateAmbientLight", targetDoc, { x: 1410 }, {}, "u1"); });
        const waiting = scheduleReport().once;
        expect({ asked, waiting, frame: recorded(frame), left: scheduleReport().once }).toMatchSnapshot();
        settle();
      });
      test("the view panned: the masks that follow the view are fitted again", () => {
        const pivot = { ...canvas.stage.pivot };
        // The earlier tests run with no screen, so a directional light's mask covers the scene. Here it gets one.
        renderer.screen = { width: 1600, height: 1000 };
        lights.directional.initializeLightSource();
        settle();
        canvas.stage.pivot.x += 1500;
        try { expect(run(fire("canvasPan", canvas, {}))).toMatchSnapshot(); }
        finally { Object.assign(canvas.stage.pivot, pivot); delete renderer.screen; lights.directional.initializeLightSource(); settle(); }
      });
      test("the view zoomed: a lamp in view gets a mask at the screen's density, in and out, capped; out of view it falls back to its density at zoom 1", async () => {
        if (!SOFT) return;
        const { quality } = await import("../../scripts/host/settings/quality.js");
        const { pivot, scale } = canvas.stage, stateOf = soft._test.stateOf;
        const texels = k => { const st = stateOf(sources[k]); return { texel: st.texelSize, side: st.rt.width }; };
        const zoomTo = (zoom, x = DOCS.point.x, y = DOCS.point.y) => { canvas.stage.pivot = { x, y }; canvas.stage.scale = { x: zoom, y: zoom }; return run(fire("canvasPan", canvas, {})); };
        renderer.screen = { width: 1600, height: 1000 };
        try {
          zoomTo(1);
          const atRest = texels("point");
          const slight = zoomTo(1.2), afterSlight = texels("point");
          const zoomed = zoomTo(2), fine = texels("point");
          zoomTo(8);
          const finest = texels("point");
          zoomTo(2, DOCS.point.x + 20000);
          const away = texels("point");
          zoomTo(0.25);
          const out = texels("point");
          expect({ atRest, afterSlight, fine, finest, away, out }).toMatchSnapshot();
          expect(slight.later.filter(line => line.startsWith("render to"))).toEqual([]);
          expect(zoomed.later.some(line => line.startsWith("render to"))).toBe(true);
          expect(fine.texel).toBeLessThan(atRest.texel);
          expect(finest.side).toBeLessThanOrEqual(quality().softMask);
          expect(away).toEqual(atRest);
          expect(afterSlight).toEqual(atRest);
          expect(atRest.texel).toBe(quality().maskTexel);
          expect(out.texel).toBe(8);
          expect(out.side).toBeLessThan(atRest.side);
        } finally {
          canvas.stage.pivot = pivot; canvas.stage.scale = scale; delete renderer.screen;
          run(fire("canvasPan", canvas, {}));
          for (const k of LIGHT_TYPES) lights[k].initializeLightSource();
          settle();
        }
      });
      test("a listener for a drawn mask hears of each draw, after it; one that throws leaves the next listener and the mask alone", () => {
        const heard = [];
        const stops = [
          maskService().onMaskDrawn(() => { throw new Error("boom"); }),
          maskService().onMaskDrawn(source => { heard.push({ source, mask: maskService().maskOf(source), after: trace.some(line => line.startsWith("render to")) }); })
        ];
        const trail = changed(DOCS.point, doc => { doc.x += 80; }, () => run(() => lights.point.initializeLightSource()));
        for (const stop of stops) stop();
        const count = heard.length;
        const quiet = changed(DOCS.point, doc => { doc.x += 120; }, () => run(() => lights.point.initializeLightSource()));
        run(() => lights.point.initializeLightSource());
        if (!SOFT) return expect(heard).toEqual([]);
        const mine = heard.find(entry => entry.source === sources.point);
        expect(mine.after).toBe(true);
        expect(mine.mask.texture).toBeTruthy();
        expect(trail.later.filter(line => line.startsWith("console.error"))).toEqual(["console.error penumbra | a listener for a drawn mask failed; the mask itself was drawn"]);
        expect(quiet.later.some(line => line.startsWith("render to"))).toBe(true);
        expect(heard).toHaveLength(count);
      });
    });

    describe("a light updated", () => {
      const update = (doc, changes, options = {}) => fire("updateAmbientLight", doc, { _id: doc.id, ...changes }, options, "u1");
      const cases = {
        "moved": () => update(DOCS.point, { x: 1010 }),
        "moved from its sheet": () => update(DOCS.point, { x: 1010 }, { penumbraSheet: true }),
        "its colour changed": () => update(DOCS.point, { config: { color: "#ffffff" } }),
        "its shadow settings changed": () => update(DOCS.point, flag("shadows", { bulb: 2 })),
        "its shadow settings removed": () => update(DOCS.point, flag("-=shadows", null)),
        "its Bounce settings changed": () => update(DOCS.point, flag("bounce", { strength: 0.7 })),
        "its Bounce settings removed": () => update(DOCS.point, flag("-=bounce", null)),
        "its Volumetrics settings changed": () => update(DOCS.point, flag("volumes", { enabled: true })),
        "its gobo resized": () => update(DOCS.point, flag("gobo", { size: 2 })),
        "its gobo's image changed": () => update(DOCS.point, flag("gobo", { image: "icons/svg/sun.svg" })),
        "its gobo removed": () => update(DOCS.point, flag("-=gobo", null)),
        "a spotlight's beam changed": () => update(DOCS.spot, flag("spot", { cone: 40 })),
        "a spotlight's settings removed": () => update(DOCS.spot, flag("-=spot", null)),
        "a spotlight's target moved": () => update(targetDoc, { x: 1410 }),
        "a directional light's altitude changed": () => update(DOCS.directional, flag("directional", { altitude: 50 })),
        "a directional light turned": () => update(DOCS.directional, { rotation: 90 }),
        "a light Bounce leaves out, moved": () => update(unbounced, { x: 2610 }),
        "a light Bounce leaves out, its shadow settings changed": () => update(unbounced, flag("shadows", { bulb: 2 })),
        "a light Bounce leaves out, its shadow settings removed": () => update(unbounced, flag("-=shadows", null)),
        "a light Bounce leaves out, its Bounce settings changed": () => update(unbounced, flag("bounce", { mode: "off" })),
        "a light Bounce leaves out, its Bounce settings removed": () => update(unbounced, flag("-=bounce", null)),
        "a light Bounce leaves out, its gobo resized": () => update(unbounced, flag("gobo", { size: 2 })),
        "a light Bounce leaves out, its gobo's image changed": () => update(unbounced, flag("gobo", { image: "icons/svg/sun.svg" })),
        "a light Bounce leaves out, its Volumetrics settings changed": () => update(unbounced, flag("volumes", { enabled: true }))
      };
      for (const [name, make] of Object.entries(cases)) test(name, () => { expect(run(make())).toMatchSnapshot(); });
      test("a spotlight renamed: its target is renamed after it", () => {
        const renamed = changed(DOCS.spot, doc => { doc.name = "Lamp"; }, () => {
          const before = recorded(() => { DOCS.spot.name = "spot"; Hooks.callAll("preUpdateAmbientLight", DOCS.spot, { name: "Lamp" }, {}, "u1"); DOCS.spot.name = "Lamp"; });
          return { before, ...run(update(DOCS.spot, { name: "Lamp" })) };
        });
        expect(renamed).toMatchSnapshot();
      });
      test("a directional light about to turn while it orbits: the change gains its clock", () => {
        const changes = { rotation: 90 };
        changed(DOCS.directional, doc => { doc.flags.penumbra.directional.orbit = "realtime"; }, () => Hooks.callAll("preUpdateAmbientLight", DOCS.directional, changes, {}, "u1"));
        expect(Object.keys(foundry.utils.flattenObject(changes)).sort()).toMatchSnapshot();
      });
    });

    describe("a light in a scene that is not on the canvas", () => {
      const elsewhere = { id: "elsewhere" };
      const away = (doc, extra = {}) => ({ ...doc, ...extra, object: null, parent: elsewhere });
      test("changed, created and deleted: nothing is drawn, planned or rebuilt", () => {
        const heard = run(() => {
          Hooks.callAll("updateAmbientLight", away(DOCS.point), { x: 10, ...flag("shadows", { bulb: 2 }), ...flag("bounce", { mode: "on" }) }, {}, "u1");
          Hooks.callAll("createAmbientLight", away(DOCS.point, { id: "new" }), {}, "u1");
          Hooks.callAll("deleteAmbientLight", away(DOCS.spot), {}, "u1");
        });
        expect(heard).toEqual({ now: [], later: [] });
      });
      test("the same change to the viewed scene's light is heard", () => {
        const heard = run(fire("updateAmbientLight", DOCS.point, { x: 10, ...flag("bounce", { mode: "on" }) }, {}, "u1"));
        expect(heard.now.length + heard.later.length).toBeGreaterThan(0);
      });
      test("a wall changed there leaves the edge clock alone", async () => {
        const { wallEpoch } = await import("../../scripts/host/walls/edge-clock.js");
        const before = wallEpoch();
        Hooks.callAll("updateWall", { ...wallDoc, parent: elsewhere }, { c: [0, 0, 50, 0] }, {}, "u1");
        expect(wallEpoch()).toBe(before);
        Hooks.callAll("updateWall", wallDoc, { c: [0, 0, 50, 0] }, {}, "u1");
        expect(wallEpoch()).toBeGreaterThan(before);
        settle();
      });
    });
    describe("the other light hooks", () => {
      const each = (hook, ...rest) => Object.fromEntries([...LIGHT_TYPES, "target"].map(k => [k, run(fire(hook, k === "target" ? targetDoc.object : lights[k], ...rest))]));
      test("a light created", () => { expect(run(fire("createAmbientLight", spare, {}, "u1"))).toMatchSnapshot(); });
      test("a light deleted", () => { expect(run(fire("deleteAmbientLight", spare, {}, "u1"))).toMatchSnapshot(); });
      test("a light drawn", () => { expect(each("drawAmbientLight")).toMatchSnapshot(); });
      test("a light refreshed at a new position", () => { expect(each("refreshAmbientLight", { refreshPosition: true })).toMatchSnapshot(); });
      test("a light selected", () => { expect(each("controlAmbientLight", true)).toMatchSnapshot(); });
      test("a light's placeable destroyed", () => { expect(each("destroyAmbientLight")).toMatchSnapshot(); });
      test("a target's drag copy moved, then dropped", () => {
        const copy = Object.create(targetDoc.object, { isPreview: { value: true }, document: { value: { ...targetDoc, x: 1450 } } });
        const moved = run(fire("refreshAmbientLight", copy, { refreshPosition: true }));
        const dropped = run(fire("destroyAmbientLight", copy));
        expect({ moved, dropped }).toMatchSnapshot();
      });
    });

    describe("tokens", () => {
      test("a token refreshed: at a new position, in a new state, at a new size", () => {
        expect(["refreshPosition", "refreshState", "refreshSize"].map(f => run(fire("refreshToken", token, { [f]: true })))).toMatchSnapshot();
      });
      test("a token moved, and its shadow settings changed", () => {
        expect([run(fire("updateToken", tokenDoc, { x: 600 }, {}, "u1")), run(fire("updateToken", tokenDoc, flag("shadows", { bulb: 1 }), {}, "u1"))]).toMatchSnapshot();
      });
      test("a token with a light, while token lights bounce: refreshed, moved, created, deleted", () => {
        settings["bounce.tokens"].value = true;
        tokenDoc.light = { dim: 20, bright: 10 };
        try {
          expect({
            refreshed: run(fire("refreshToken", token, { refreshPosition: true })), moved: run(fire("updateToken", tokenDoc, { x: 600 }, {}, "u1")),
            created: run(fire("createToken", tokenDoc, {}, "u1")), deleted: run(fire("deleteToken", tokenDoc, {}, "u1"))
          }).toMatchSnapshot();
        } finally { settings["bounce.tokens"].value = false; tokenDoc.light = { dim: 0, bright: 0 }; }
      });
      test("a token created, drawn, deleted and its placeable destroyed", () => {
        expect(["createToken", "drawToken", "deleteToken", "destroyToken"].map(h => run(fire(h, h.endsWith("Token") && h.startsWith("d") && h !== "deleteToken" ? token : tokenDoc, {}, "u1")))).toMatchSnapshot();
      });
    });

    describe("walls", () => {
      test("a wall created, changed and deleted", () => {
        expect(["createWall", "updateWall", "deleteWall"].map(h => run(fire(h, wallDoc, {}, {}, "u1")))).toMatchSnapshot();
      });
    });

    describe("the canvas", () => {
      test("torn down: what is destroyed, in order, and what still runs in every frame", () => {
        canvas.ready = false;
        const tornDown = run(fire("canvasTearDown", canvas, {}));
        expect({ tornDown, everyFrame: everyFrame() }).toMatchSnapshot();
      });
      test("drawn again", () => {
        canvas.ready = true;
        for (const l of canvas.lighting.placeables) l.initializeLightSource();
        const drawn = run(fire("canvasReady", canvas));
        expect({ drawn, everyFrame: everyFrame() }).toMatchSnapshot();
      });
    });
  });
}
