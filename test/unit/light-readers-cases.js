// Soft Shadows patches the source class once per process, so each mode has its own test file: started (on) and never started (off).
import { createRequire } from "node:module";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { modulesWith, wallProfileStub } from "./wall-profile-stub.js";
import { describeLight, kindState } from "../../scripts/light/descriptor.js";
import { running } from "../../scripts/host/settings.js";
import { maskService, provideMaskService } from "../../scripts/light/mask-service.js";
import { installShapeFinish } from "../../scripts/light/shape-finish.js";

const require = createRequire(import.meta.url);

const KINDS = ["point", "elevated", "spot", "directional"];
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
    addChild(c) { c.parent?.removeChild?.(c); this.children.push(c); c.parent = this; return c; }
    addChildAt(c, i) { c.parent?.removeChild?.(c); this.children.splice(i, 0, c); c.parent = this; return c; }
    removeChild(c) { this.children = this.children.filter(x => x !== c); c.parent = null; }
    getChildIndex(c) { return this.children.indexOf(c); }
    getGlobalPosition() { return { x: this.x, y: this.y }; }
    destroy() { this.destroyed = true; }
  }
  /** Answers any drawing call with itself. */
  class Chain extends Node { constructor() { super(); return new Proxy(this, { get: (t, p, r) => (p in t || typeof p === "symbol" ? Reflect.get(t, p) : () => r) }); } }
  class Polygon {
    constructor(points) { this.points = [...(points ?? [])]; }
    static create(origin, config) {
      const pts = [];
      for (let i = 0; i < 64; i++) { const t = 2 * Math.PI * i / 64; pts.push(origin.x + config.radius * Math.cos(t), origin.y + config.radius * Math.sin(t)); }
      return Object.assign(new Polygon(pts), { origin, config, edges: new Set() });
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
    SCALE_MODES: { LINEAR: 1, NEAREST: 0 }, WRAP_MODES: { CLAMP: 33071, REPEAT: 10497 }, UPDATE_PRIORITY: { HIGH: 25, LOW: -25 },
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
    initialize(data) {
      this.data = data;
      this.radius = Math.max(data.bright, data.dim);
      this.x = data.x; this.y = data.y;
      this._shaderClasses = this._configureShaders();
      this._createShapes();
      for (const k in this.layers) this._drawMesh(k);
      for (const k in this.layers) this._updateCommonUniforms(this.layers[k].shader);
      if (data.disabled) canvas.effects.lightSources.delete(this.sourceId); else canvas.effects.lightSources.set(this.sourceId, this);
      return this;
    }
    static get _layers() { return { background: { defaultShader: Shader }, coloration: { defaultShader: Shader }, illumination: { defaultShader: Shader } }; }
    _configureShaders() { return { background: Shader, coloration: Shader, illumination: Shader }; }
    _getPolygonConfiguration() { return { radius: this.radius, type: "light" }; }
    _createShapes() { this.shape = Polygon.create({ x: this.x, y: this.y }, this._getPolygonConfiguration()); }
    _couldShapesChange() { return false; }
    _updateGeometry() {}
    _updateCommonUniforms(shader) { shader.uniforms.common = 1; }
    _drawMesh(k) { const shader = this._shaderClasses[k].create(); const mesh = { shader, parent: k === "illumination" ? lightBox : null }; Object.assign(this.layers[k], { shader, mesh }); return mesh; }
    destroy() { this.destroyed = true; }
  }
  class AmbientLight extends Node {
    constructor(doc) { super(); this.document = doc; this.id = doc.id; doc.object = this; this.controls = new Node(); this.field = new Node(); }
    renderFlags = { set() {} };
    get isPreview() { return false; }
    initializeLightSource() {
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
    control() {}
  }
  class EffectsCanvasGroup { testInsideLight() { return false; } }
  globalThis.CONFIG = { Canvas: { lightSourceClass: PointLightSource } };
  const hasProperty = (o, path) => path.split(".").reduce((a, k) => (a && typeof a === "object" && k in a ? a[k] : undefined), o) !== undefined;
  globalThis.foundry = {
    utils: { hasProperty, randomID: () => "id" },
    canvas: { placeables: { AmbientLight }, sources: { PointLightSource }, groups: { EffectsCanvasGroup, CanvasVisibility: class { refreshVisibility() {} } }, layers: {} }
  };

  const docs = new Map();
  const scene = { id: "s", grid: { distance: 5, units: "ft" }, background: { src: null }, lights: { get: id => docs.get(id), has: id => docs.has(id), values: () => docs.values(), [Symbol.iterator]: () => docs.values(), get size() { return docs.size; } }, walls: [] };
  const renderer = { render() {}, renderTexture: { current: null, sourceFrame: { clone: () => ({}) }, bind() {} }, framebuffer: { blit() {} }, batch: { flush() {} }, gl: {}, state: { blendModes: [] }, texture: { bind() {} } };
  globalThis.canvas = {
    ready: true, scene, level: null, edges: new Map(),
    dimensions: { size: 100, distance: 5, maxR: 5000, sceneRect: { x: 0, y: 0, width: 4000, height: 3000, right: 4000, bottom: 3000 }, rect: { x: -1000, y: -750, width: 6000, height: 4500, right: 5000, bottom: 3750 } },
    stage: { pivot: { x: 2000, y: 1500 }, scale: { x: 1 }, toLocal: p => p, worldTransform: { a: 1, d: 1, tx: 0, ty: 0 } },
    app: { ticker: { add() {}, addOnce() {}, remove() {} }, renderer, screen: { width: 4000, height: 3000 } },
    perception: { update() {} },
    interface: new Node(), tokens: { placeables: [] },
    effects: { lightSources: new Map(), illumination: { lights: lightBox }, background: { lighting: new Node() } },
    lighting: { placeables: [], preview: new Node(), controlled: [], active: true, get: id => canvas.lighting.placeables.find(p => p.id === id), activate() {} }
  };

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

  let soft, bounce, volumes, exposure, shared, softX, bounceX, volumesX, exposureX;
  const lights = {}, sources = {};
  const consoleError = console.error;

  beforeAll(async () => {
    console.error = (...a) => { errors.push(a.map(x => (x instanceof Error ? x.stack : String(x))).join(" ")); };
    shared = await import("../../scripts/shared.js");
    shared.registerGeneralSettings();
    soft = await import("../../scripts/effects/soft-shadows/index.js");
    const { softSpec } = await import("../../scripts/effects/soft-shadows/spec.js");
    const { lightConfig, angularSize, shouldSoften } = await import("../../scripts/effects/soft-shadows/config.js");
    const { sourceKind } = await import("../../scripts/effects/soft-shadows/diagnose.js");
    softX = { softSpec, lightConfig, angularSize, sourceKind, shouldSoften, sourceRadius: shared.sourceRadius };
    const spot = await import("../../scripts/spot.js");
    const directional = await import("../../scripts/directional.js");
    const elevated = await import("../../scripts/elevated.js");
    const gobo = await import("../../scripts/gobo.js");
    const bounceModule = await import("../../scripts/bounce.js?expose=emitters,tintEmitters,directionalLit,poolMask");
    bounce = bounceModule; bounceX = bounceModule.__exposed;
    const volumesModule = await import("../../scripts/volumes.js?expose=lightData,changeKey,spotWalls");
    volumes = volumesModule; volumesX = volumesModule.__exposed;
    const exposureModule = await import("../../scripts/exposure.js?expose=foundryLights");
    exposure = exposureModule; exposureX = exposureModule.__exposed;
    for (const f of [soft, spot, directional, bounce, volumes]) f.registerSettings();
    // The order of penumbra.js: Soft Shadows, Spot, Directional, then the elevated lights and the point lights' gobos.
    installShapeFinish();
    spot.keepTargetsDark();
    if (SOFT) soft.init();
    spot.init();
    directional.init();
    running.add("spot"); running.add("directional");
    elevated.init();
    gobo.installPointGobos();

    for (const doc of [targetDoc, ...Object.values(DOCS)]) docs.set(doc.id, doc);
    for (const doc of [targetDoc, ...Object.values(DOCS)]) canvas.lighting.placeables.push(new AmbientLight(doc));
    for (const l of canvas.lighting.placeables) l.initializeLightSource();
    for (const k of KINDS) { lights[k] = DOCS[k].object; sources[k] = lights[k].lightSource; }
    console.error = consoleError;
  });

  const each = fn => Object.fromEntries(KINDS.map(k => [k, plain(fn(sources[k], lights[k], k))]));

  test("nothing failed while the lights were built", () => {
    expect(errors).toEqual([]);
  });

  describe("the kinds", () => {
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
      const spotOf = l => kindState(l, "spot");
      expect(each((s, l) => ({
        _penumbraDir: kindState(l, "directional"),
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
    test("a directional light's uniform update writes the shader Foundry passed and no other", () => {
      const s = sources.directional, background = s.layers.background.shader, coloration = s.layers.coloration.shader;
      coloration.uniforms.pnProjOn = 7;
      try {
        s._updateCommonUniforms(background);
        expect(coloration.uniforms.pnProjOn).toBe(7);
      } finally { s._updateCommonUniforms(coloration); }
      expect(coloration.uniforms.pnProjOn).toBe(0);
    });
    test("a spotlight with no gobo writes the gobo uniforms' defaults, as the other kinds do", () => {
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
      const second = { isSoft: () => false, bulbOf: () => null, shadowTintOf: () => "", litTest: () => null, maskOf: () => null };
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
      expect(each(s => ({ softened: softX.shouldSoften(s), config: softX.lightConfig(s), angular: softX.angularSize(s), kind: softX.sourceKind(s), radius: softX.sourceRadius(s) }))).toMatchSnapshot();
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
        expect(st.detectShape).not.toBe(throttled);
        let asked = 0;
        Object.defineProperty(st, "heights", { configurable: true, get: () => { asked++; return heights; } });
        try { expect(st.detectShape.contains(sources.point.x, sources.point.y)).toBe(true); }
        finally { Object.defineProperty(st, "heights", { configurable: true, writable: true, value: heights }); }
        expect(asked).toBe(1);
      } finally {
        delete flags.bulb;
        vi.advanceTimersByTime(150);
        vi.useRealTimers();
        lights.point.initializeLightSource();
      }
    });
    test("the mask uniforms on each light's illumination shader", () => {
      expect(each(s => (({ penumbraEnabled, penumbraRect, penumbraMask }) => ({ penumbraEnabled, penumbraRect, hasMask: !!penumbraMask }))(s.layers.illumination.shader.uniforms))).toMatchSnapshot();
    });
  });

  describe("Bounce", () => {
    test("the emitters: one per light with Bounce on, by kind", () => {
      expect(bounceX.emitters().map(e => ({ key: e.key, kind: e.kind, isSource: e.source === sources[e.doc.id], isLight: e.light === lights[e.doc.id] }))).toMatchSnapshot();
    });
    test("the Shadow Tint emitters", () => {
      expect(bounceX.tintEmitters().map(e => ({ key: e.key, kind: e.kind, tint: plain(e.tint) }))).toMatchSnapshot();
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
      const panel = { id: "sd.panel", type: "wall", a: { x: 1150, y: 950 }, b: { x: 1150, y: 1050 }, light: 20, sight: 20, move: 0, heightBounds: { bottom: 0, top: Infinity } };
      const grid = { rect: { x: 800, y: 800 }, cell: 50, w: 12, h: 8 };
      const litAt = (cells, x, y) => cells[Math.floor((y - grid.rect.y) / grid.cell) * grid.w + Math.floor((x - grid.rect.x) / grid.cell)];
      canvas.edges.set(panel.id, panel);
      lights.point.initializeLightSource();
      try {
        const cells = bounce._simple.lampLitCells(grid, sources.point);
        expect(litAt(cells, 1075, 1025), "between the lamp and the panel").toBe(1);
        expect(litAt(cells, 1275, 1025), "behind the panel").toBe(0);
        expect(litAt(cells, 1275, 825), "past the panel's end").toBe(1);
      } finally {
        canvas.edges.delete(panel.id);
        lights.point.initializeLightSource();
      }
    });
    test("where a directional light lands: from the placeable's direction, the source's shape unread", () => {
      const e = bounceX.emitters().find(x => x.kind === "directional");
      expect(bounceX.directionalLit(e).map(boundsOf)).toMatchSnapshot();
    });
    test("with Spot and Directional off, the effects take their lights for point lights", () => {
      const unclaimed = doc => ({ object: { document: doc }, data: { bright: 100, dim: 200 } });
      const read = () => ({
        emitters: bounceX.emitters().map(e => e.kind),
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
    test("a light switched off in its data emits for no effect: Volumetrics reads it as Bounce and Soft Shadows do", () => {
      const off = { document: DOCS.point, lightSource: { active: true, data: { disabled: true }, x: 0, y: 0, radius: 100, shape: { points: [0, 0, 100, 0, 0, 100] } } };
      expect(volumesX.lightData(off, "point")).toBeNull();
    });
    test("a spotlight's pool, for its Shadow Tint", () => {
      expect(each(s => (describeLight(s).pool ? "pool" : null))).toMatchSnapshot();
    });
  });

  describe("Volumetrics", () => {
    const kindOf = k => (k === "elevated" ? "point" : k);
    test("the data each light's volume is built from", () => {
      expect(each((s, l, k) => {
        const d = volumesX.lightData(l, kindOf(k));
        return d ? { ...d, shape: { points: pointCount(d.shape), bounds: boundsOf(d.shape), isDrawnShape: d.shape === s.shape.points } } : null;
      })).toMatchSnapshot();
    });
    test("a spotlight's air, and any light's without a mask, is cut where its hard shape is", () => {
      for (const k of KINDS) {
        if (maskService().maskOf(sources[k]) && kindOf(k) !== "spot") continue;
        expect(volumesX.lightData(lights[k], kindOf(k)).shape, k).toBe(describeLight(sources[k]).hardShape.points);
      }
    });
    test("a masked light's air reaches all the light can: its drawn shape, or the scene for a directional light", () => {
      const masked = KINDS.filter(k => maskService().maskOf(sources[k]) && kindOf(k) !== "spot");
      expect(masked.length > 0).toBe(SOFT);
      for (const k of masked) {
        const shape = volumesX.lightData(lights[k], kindOf(k)).shape;
        if (kindOf(k) !== "directional") expect(shape, k).toBe(sources[k].shape.points);
        else {
          const r = canvas.dimensions.sceneRect;
          expect(shape, k).toStrictEqual([r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height]);
        }
      }
    });
    test("the mask a light's air is shaded by is the one its own layers read", () => {
      for (const k of KINDS) {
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
      expect(each((s, l, k) => volumesX.changeKey(l, kindOf(k), {}))).toMatchSnapshot();
    });
  });

  describe("Exposure", () => {
    test("the lights it counts, each with its level and its background layer", () => {
      const found = exposureX.foundryLights();
      const idOf = mesh => KINDS.find(k => sources[k].layers.illumination.mesh === mesh);
      expect(found.map(f => ({ light: idOf(f.mesh), level: round(f.level), background: !!f.background }))).toMatchSnapshot();
    });
  });
}
