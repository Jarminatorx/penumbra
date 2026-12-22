// Smoke test: loads scripts/light/types/spot/index.js against a small mock of Foundry's light pipeline and checks the wiring (class swap,
// data rewrite, pool clip, uniforms reaching shaders created after initialize, Q/E, target drag, visualize, delete
// cascade, make / unmake spotlight, the standalone module's old flags). It cannot prove Foundry behaves like the mock;
// it catches our bugs. Each mode has its own test file:
//   configure: shaders come from _configureShaders()
//   layers:    shaders come from the static _layers table (likely v14)
//   none:      shaders ignore both (only the draw-time swap can patch them)
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { wallProfileStub } from "./wall-profile-stub.js";
import { iconOf, markOf } from "../../scripts/light/marker/control-icon.js";
import { failures } from "../../scripts/core/report.js";
import { describeLight, typeState } from "../../scripts/light/descriptor.js";
import { onShapesFinished } from "../../scripts/light/shape/finish.js";

const wallProfile = wallProfileStub();

export function spotMockTests(mode = "configure") {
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
    modules: { get: id => (id === "wall-profile" ? wallProfile : (globalThis.__mod ??= {})) }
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
      if (mode === "configure") return this._shaderClasses[k];
      if (mode === "layers") return this.constructor._layers[k].defaultShader;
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

  const frameCallbacks = [];
  const flush = () => { for (const { fn } of [...frameCallbacks].sort((a, b) => b.priority - a.priority)) fn(); };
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
        doc.update = async (u, opts = {}) => { const diff = applyUpdate(doc, u); Hooks.call("updateAmbientLight", doc, diff, opts, "u1"); return doc; };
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
    app: { ticker: { add: (fn, context, priority = 0) => frameCallbacks.push({ fn, priority }) } },
    perception: { update: () => { perception++; } },
    interface: new Container(),
    lighting: {
      placeables: [], preview: new Container(), controlled: [], active: true,
      get: id => canvas.lighting.placeables.find(p => p.id === id), activate() {}
    }
  };

  let spot, follow, lightConfig, api, shared, srcDoc, tgtDoc, src, tgt, spotState, shaders;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const followMenu = { opened: null, open(x, y, items) { this.opened = items; return null; }, close() {} };

  beforeAll(async () => {
    spot = {
      ...await import("../../scripts/light/types/spot/index.js"),
      ...await import("../../scripts/light/types/spot/flags.js"),
      ...await import("../../scripts/light/types/spot/aim.js"),
      ...await import("../../scripts/light/types/spot/create.js"),
      ...await import("../../scripts/light/types/spot/placement.js")
    };
    const { host } = await import("../../scripts/host/index.js");
    spot.feature.registerSettings();
    follow = await import("../../scripts/light/animate/follow.js");
    follow.useMenu(followMenu);
    for (const part of [await import("../../scripts/light/look/dark-targets.js"), spot, follow]) part.feature.init(host);
    api = spot.feature.ready();
    lightConfig = await import("../../scripts/ui/light-sheet/index.js");
    (await import("../../scripts/ui/canvas/keys.js")).feature.registerSettings();
    shared = { ...await import("../../scripts/host/scene/lights.js"), ...await import("../../scripts/light/marker/visualize.js") };
    [srcDoc, tgtDoc] = await api.createSpotlight();
    src = srcDoc.object; tgt = tgtDoc.object;
  });

  test("a failed uniform write is reported once, and listed for api.status()", () => {
    const ls = src.lightSource, said = [], was = console.error;
    const refusing = { uniforms: new Proxy({ spotEnabled: 0 }, { set(t, k, v) { if (String(k).startsWith("spot")) throw new Error("boom"); t[k] = v; return true; } }) };
    console.error = (...a) => said.push(a);
    try { ls._updateCommonUniforms(refusing); ls._updateCommonUniforms(refusing); }
    finally { console.error = was; }
    expect(said).toHaveLength(1);
    expect(failures().map(f => f.key)).toContain("spot.uniforms");
  });

  describe("setup", () => {
    test("api built", () => {
      expect(api).toBeTruthy();
      expect(api.createSpotlight).toBeTruthy();
      expect(api.makeSpotlight).toBeTruthy();
      expect(api.makeOrdinary).toBeTruthy();
    });
    test("Q/E keybindings registered", () => {
      expect(keybindings.lightRaise).toBeTruthy();
      expect(keybindings.lightLower).toBeTruthy();
    });
    test("master toggle spot.enabled (world, reload)", () => {
      expect("spot.enabled" in settings).toBe(true);
      expect(settings["spot.enabled"].scope).toBe("world");
      expect(settings["spot.enabled"].requiresReload).toBeTruthy();
    });
    test("source gets a SpotLightSource (finishes its own shapes for Soft Shadows)", () => {
      expect(src.lightSource.constructor.name).toBe("SpotLightSource");
      expect(src.lightSource.penumbra.lightType).toBe("spot");
    });
    test("CONFIG light class restored", () => {
      expect(CONFIG.Canvas.lightSourceClass).toBe(PointLightSource);
    });
    test("target emits no light", () => {
      expect(tgt.lightSource).toBeUndefined();
    });
    test("_isLightSourceDisabled wrapper chains to the original", () => {
      disabledCalls = 0;
      tgt.initializeLightSource();
      expect(disabledCalls).toBe(1);
      expect(tgt.lightSource).toBeUndefined();
    });
    test("target has a non-zero radius (normal placeable size)", () => {
      expect(tgtDoc.config.dim).toBeGreaterThan(0);
    });
  });

  describe("handles and markers", () => {
    // Like v14 (0.3.3 diagnose): no controlIcon; controls = [outline, container(move handle, resize handle)].
    const rig = light => {
      const d = light.document;
      light.field = new Container(); light.field.visible = true;
      light.controls = new Container();
      const outline = new Container(); outline.eventMode = "none"; outline.visible = true; light.outline = outline;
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
    beforeAll(() => {
      rig(src); rig(tgt);
      Hooks.call("refreshAmbientLight", src, {});
      Hooks.call("refreshAmbientLight", tgt, {});
    });

    test("source radius circle hidden", () => {
      expect(src.field.visible).toBe(false);
    });
    test("resize handle (off centre) hidden", () => {
      expect(src.resizeHandle.visible).toBe(false);
      expect(src.resizeHandle.eventMode).toBe("none");
    });
    test("move handle (centre) kept, still draggable", () => {
      expect(src.moveHandle.visible).toBe(true);
      expect(src.moveHandle.eventMode).toBe("static");
    });
    test("selection outline and radius ruler hidden too (renderable off, so core showing them again on hover doesn't bring them back)", () => {
      expect(src.outline.visible).toBe(false);
      expect(src.outline.renderable).toBe(false);
      expect(src.ruler.visible).toBe(false);
      expect(src.ruler.renderable).toBe(false);
    });
    test("…still not drawn", () => {
      src.outline.visible = true;   // core re-shows it on selection…
      expect(src.outline.renderable).toBe(false);
    });
    test("target circle hidden, move handle kept, crosshair added", () => {
      expect(tgt.field.visible).toBe(false);
      expect(tgt.moveHandle.visible).toBe(true);
      expect(markOf(tgt)).toBeTruthy();
    });
    describe("the source's icon (0.38)", () => {
      // The cone picture, its tip at the light, turned to point at the target (unturned it points down).
      let sd, td, toT, ic, want;
      beforeAll(() => {
        sd = src.document; td = tgt.document;
        toT = [td.x - sd.x, td.y - sd.y];
        ic = iconOf(src); want = Math.atan2(toT[1], toT[0]) - Math.PI / 2;
      });
      test("source icon: the cone picture at the light, at 85%, pointing at the target", () => {
        expect(ic).toBeTruthy();
        expect(ic.texture.path).toMatch(/light-spot\.webp$/);
        expect(Math.abs(ic.rotation - want)).toBeLessThan(1e-9);
        expect(ic.alpha).toBe(0.85);
        expect(ic.width).toBe(170);
        expect(Math.abs(ic.position.x - (sd.x - (src.x ?? 0)))).toBeLessThan(1e-6);
        expect(Math.abs(ic.position.y - (sd.y - (src.y ?? 0)))).toBeLessThan(1e-6);
      });
      test("icon and marker under the light's controls (core's centre dot drawn over them)", () => {
        expect(src.children.indexOf(ic)).toBeLessThan(src.children.indexOf(src.controls));
        expect(src.children.indexOf(markOf(src))).toBeLessThan(src.children.indexOf(src.controls));
      });
      test("a target has no icon (its crosshair only)", () => {
        expect(iconOf(tgt)).toBeFalsy();
      });
      test("markers grab their light (centre handles' hit area grown)", () => {
        expect(src.moveHandle.hitArea.radius).toBeGreaterThan(0);
        expect(tgt.moveHandle.hitArea.radius).toBeGreaterThan(0);
      });
      test("the whole cone grabs the spotlight (a point near its far end does, one behind the light doesn't)", () => {
        // A point near the beam's far end (handle coords = world here).
        const ident = { a: 1, apply: p => ({ x: p.x, y: p.y }), applyInverse: p => ({ x: p.x, y: p.y }) };
        src.moveHandle.worldTransform = { a: 1, apply: p => ({ x: p.x + sd.x, y: p.y + sd.y }) };
        canvas.stage.worldTransform = ident;
        Hooks.call("refreshAmbientLight", src, {});
        const ux = toT[0] / Math.hypot(...toT), uy = toT[1] / Math.hypot(...toT);
        const far = [ux * 90, uy * 90], behind = [-ux * 90, -uy * 90];
        expect(src.moveHandle.hitArea.contains(...far)).toBe(true);
        expect(src.moveHandle.hitArea.contains(...behind)).toBe(false);
      });
      test("markers at 75 % opacity", () => {
        expect(markOf(src).alpha).toBe(0.75);
        expect(markOf(tgt).alpha).toBe(0.75);
        delete canvas.stage.worldTransform;
      });
    });
    test("source linked to target under flags.penumbra.spot", () => {
      expect(srcDoc.flags.penumbra.spot.targetId).toBe(tgtDoc.id);
      expect(srcDoc.flags["penumbra-spot"]).toBeFalsy();
    });
  });

  // Sweep (a siren): the beam turns round the light from the flag and the clock, no document writes.
  describe("sweep", () => {
    test("sweep: 180°/s for half a second is a quarter turn", () => {
      const now = Date.now();
      expect(Math.abs(spot.sweepAngle({ speed: 180, epoch: now - 500 }, now) - Math.PI / 2)).toBeLessThan(1e-9);
      expect(spot.sweepAngle(null)).toBe(0);
    });
    test("sweep: after a second at 180°/s the beam points the other way; the target itself stays put", () => {
      const before = { ...typeState(src, "spot").target };
      srcDoc.flags.penumbra.spot.sweep = { speed: 180, epoch: Date.now() - 1000 };
      src.initializeLightSource();
      const t = typeState(src, "spot").target;
      expect(Math.abs(t.x - (2 * srcDoc.x - before.x))).toBeLessThan(2);
      expect(Math.abs(t.y - (2 * srcDoc.y - before.y))).toBeLessThan(2);
      expect(tgtDoc.x).toBe(before.x);
      srcDoc.flags.penumbra.spot.sweep = null;
      src.initializeLightSource();
    });
  });

  describe("pool", () => {
    beforeAll(() => { spotState = typeState(src, "spot"); });
    test("pool computed", () => {
      expect(spotState.geom).toBeTruthy();
    });
    test("source elevation set to target floor", () => {
      expect(src.lightSource.data.elevation).toBe(0);
    });
    test("radius covers the pool (steady: half-square steps, at most twice what's needed)", () => {
      const { dim } = src.lightSource.data;
      expect(dim).toBeGreaterThanOrEqual(spotState.geom.radius + 50);
      expect(dim).toBeLessThanOrEqual(2 * (spotState.geom.radius + 50));
      expect(dim % 50).toBe(0);
    });
    test("shape clipped to the pool", () => {
      expect(src.lightSource.shape.points.length).not.toBe(128);
    });
    test("radius capped at maxR", () => {
      // Foundry caps a sweep at the canvas's diagonal (maxR): the radius must not pass it, or the mesh and the mask disagree in scale.
      const keep = canvas.dimensions.maxR;
      canvas.dimensions.maxR = 300;
      const d = src._getLightSourceData();
      canvas.dimensions.maxR = keep;
      expect(d.dim).toBe(300);
      expect(d.bright).toBe(300);
    });
  });

  // Motions (motion.js): a pendulum moves the lamp (source x, y and the pool's apex); a scan turns the aim.
  describe("motions", () => {
    let keep;
    beforeAll(() => { keep = src.document.flags.penumbra.motion; });
    afterAll(() => {
      src.document.flags.penumbra.motion = keep;
      src._getLightSourceData();
    });
    test("pendulum: the spotlight's lamp moves", () => {
      const doc = src.document;
      const base = src._getLightSourceData();
      doc.flags.penumbra.motion = { pendulum: { length: 5, swing: 30, direction: 0, ellipse: 1, epoch: Date.now() } };
      const swung = src._getLightSourceData();
      expect(Math.abs(swung.y - base.y)).toBeGreaterThan(1);
      expect(typeState(src, "spot").lamp).toBeTruthy();
      expect(Math.abs(typeState(src, "spot").lamp.y - doc.y)).toBeGreaterThan(1);
    });
    test("scan: the aim turns away from the target", () => {
      const doc = src.document;
      doc.flags.penumbra.motion = { scan: { arc: 90, speed: 30, epoch: Date.now() - 1500 } };
      src._getLightSourceData();
      const t = typeState(src, "spot").target, target = canvas.scene.lights.get(doc.flags.penumbra.spot.targetId);
      expect(Math.hypot(t.x - target.x, t.y - target.y)).toBeGreaterThan(1);
    });
  });

  // Soft Shadows protocol: finishShapes runs after the pool clip; the pool clips
  // the lit / detection shapes; the bulb sits at the light's height over the target's floor.
  describe("Soft Shadows protocol", () => {
    test("soft hook called after the pool clip", () => {
      let seen = null;
      const forget = onShapesFinished(s => { seen = { points: s.shape.points.length, clipped: s.shape.points.length !== 128 }; });
      src.initializeLightSource();
      forget();
      expect(seen.clipped).toBe(true);
    });
    test("clipShape clips a big circle to the pool", () => {
      const circle = [];
      for (let i = 0; i < 32; i++) { const t = 2 * Math.PI * i / 32; circle.push(srcDoc.x + 5000 * Math.cos(t), srcDoc.y + 5000 * Math.sin(t)); }
      const clipped = describeLight(src.lightSource).clipShape(circle);
      const inPool = (x, y) => { const P = typeState(src, "spot").geom.outerPts; let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
      expect(clipped.length).toBeGreaterThanOrEqual(6);
      for (let i = 0; i < clipped.length; i += 2) {
        const cx = clipped[i] + (typeState(src, "spot").target.x - clipped[i]) * 0.01, cy = clipped[i + 1] + (typeState(src, "spot").target.y - clipped[i + 1]) * 0.01;
        expect(inPool(cx, cy), `clipped point ${i / 2}`).toBe(true);
      }
    });
    test("soft spec: bulb at the light's elevation, floor at the target's", () => {
      const spec = describeLight(src.lightSource).softSpec({ heights: { z: 1, floor: 99 } });
      expect(spec.heights.z).toBe(srcDoc.elevation);
      expect(spec.heights.floor).toBe(tgtDoc.elevation);
    });
    test("soft spec: the mask covers just the pool", () => {
      const spec = describeLight(src.lightSource).softSpec({ heights: { z: 1, floor: 99 } });
      const P = typeState(src, "spot").geom.outerPts, [rx, ry, rw, rh] = spec.rect;
      const r = src.lightSource.radius;
      for (const [x, y] of P) {
        expect(x).toBeGreaterThanOrEqual(rx);
        expect(x).toBeLessThanOrEqual(rx + rw);
        expect(y).toBeGreaterThanOrEqual(ry);
        expect(y).toBeLessThanOrEqual(ry + rh);
      }
      expect(rw * rh).toBeLessThan(0.5 * (2 * r) ** 2);
    });
    test("potential: the beam (GLSL + uniforms)", () => {
      expect(describeLight(src.lightSource).potential.glsl).toContain("penumbraPotential");
      expect(describeLight(src.lightSource).potentialUniforms().spotEnabled).toBe(1);
    });
  });

  // The 0.2.0 bug: shaders created after initialize must still get the spot uniforms.
  describe("shaders", () => {
    beforeAll(() => {
      src.lightSource.drawMeshes();
      shaders = Object.values(src.lightSource.layers).map(l => l.shader);
    });
    test("layers use the patched shader class", () => {
      for (const s of shaders) expect(s.constructor.name).toBe("PenumbraProjectionGoboSpotShader");
    });
    test("fragment built by _createFragmentShader includes the spot code", () => {
      for (const s of shaders) expect(s.fragment).toContain("penumbraSpot(vUvs)");
    });
    test("mesh and layer hold the same shader", () => {
      for (const [k, l] of Object.entries(src.lightSource.layers)) expect(l.mesh.shader, k).toBe(l.shader);
    });
    test("spot uniforms reach shaders created after initialize", () => {
      for (const s of shaders) expect(s.uniforms.spotEnabled).toBe(1);
    });
    test("cone uniform matches geometry", () => {
      expect(Math.abs(shaders[0].uniforms.spotCosInner - Math.cos(spotState.geom.inner))).toBeLessThan(1e-9);
    });
    test("dropoff uniform set", () => {
      expect(shaders[0].uniforms.spotDropoff).toBe(2);
    });
    test("no animation: no projection (the animation-ready rewrite is in, switched off)", () => {
      for (const s of shaders) {
        expect(s.uniforms.pnProjOn).toBe(0);
        expect(/pnUvs = pnProjOn/.test(s.fragment) || !s.fragment.includes("varying vec2 vUvs")).toBe(true);
      }
    });
    test("animated: the pool's middle is the animation's centre", () => {
      // Animated: the animation is drawn across the pool (its middle → the animation's centre, aligned with the beam).
      const ls = src.lightSource;
      ls.data.animation = { type: "pulse", speed: 5, intensity: 5 };
      const v = describeLight(ls).potentialUniforms();
      const P = typeState(src, "spot").geom.outerPts, r = ls.radius;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const u = ((x0 + x1) / 2 - (ls.data.x - r)) / (2 * r), w = ((y0 + y1) / 2 - (ls.data.y - r)) / (2 * r);
      const pu = v.pnProjA[0] * u + v.pnProjA[1] * w + v.pnProjB[0], pw = v.pnProjA[2] * u + v.pnProjA[3] * w + v.pnProjB[1];
      ls.data.animation = { type: null };
      expect(v.pnProjOn).toBe(1);
      expect(Math.abs(pu - 0.5)).toBeLessThan(0.05);
      expect(Math.abs(pw - 0.5)).toBeLessThan(0.05);
    });
    test("diagnose reports patched layers and fragment details", () => {
      const diag = api.diagnose(src);
      expect(diag.shader).toBe("on");
      expect(diag.layers.illumination.fragHas.vUvs).toBe(true);
    });
  });

  // Beam change via flags -> re-initialize -> uniforms follow.
  describe("beam change", () => {
    beforeAll(() => {
      srcDoc.flags.penumbra.spot.cone = 60;
      srcDoc.flags.penumbra.spot.pool = "dim";
      Hooks.call("updateAmbientLight", srcDoc, { flags: { penumbra: { spot: { cone: 60, pool: "dim" } } } });
    });
    test("cone change reaches the shader", () => {
      expect(Math.abs(shaders[0].uniforms.spotCosInner - Math.cos(30 * Math.PI / 180))).toBeLessThan(1e-9);
    });
    test("pool dim sets bright 0", () => {
      expect(src.lightSource.data.bright).toBe(0);
    });
  });

  describe("Q / E", () => {
    test("E raises source and target by one grid distance", async () => {
      canvas.lighting.controlled = [src, tgt];
      const before = srcDoc.elevation;
      const handled = keybindings.lightRaise.onDown();
      await wait(0);
      expect(handled).toBe(true);
      expect(srcDoc.elevation).toBe(before + 5);
      expect(tgtDoc.elevation).toBe(5);
    });
    test("Q passes through when no light is selected", () => {
      canvas.lighting.controlled = [];
      expect(keybindings.lightLower.onDown()).toBe(false);
    });
  });

  // A dragged spotlight's copy: core draws its radius circle and "10 ft" label as children of the light
  // itself (v14, from debugDrag): hidden, but not the elevation tooltip or our marker.
  describe("drag copy", () => {
    class PreciseText {}
    let circle, label, tooltip, copy;
    beforeAll(() => {
      copy = new AmbientLight({ ...srcDoc }, true);
      copy.controls = src.controls;
      circle = { visible: true, renderable: true, eventMode: "none" };
      label = { visible: true, renderable: true, eventMode: "none", children: [new PreciseText()] };
      tooltip = Object.assign(new PreciseText(), { visible: true, renderable: true });
      copy.children = [circle, label, tooltip];
      Hooks.call("refreshAmbientLight", copy, { refreshPosition: true });
    });
    test("drag copy: radius circle and its label hidden", () => {
      expect(circle.renderable).toBe(false);
      expect(label.renderable).toBe(false);
    });
    test("drag copy: tooltip and marker kept", () => {
      expect(tooltip.renderable).toBe(true);
      expect(markOf(copy)).toBeTruthy();
      expect(markOf(copy).renderable).not.toBe(false);
    });
  });

  // Target drag: a preview clone moves; the source re-aims before the drop.
  describe("target drag", () => {
    let clone;
    beforeAll(() => {
      clone = new AmbientLight({ ...tgtDoc, x: tgtDoc.x + 300 }, true);
      Hooks.call("refreshAmbientLight", clone, { refreshPosition: true });
    });
    test("source follows a dragged target live, at once (in the render-flag pass, not a frame later)", () => {
      expect(typeState(src, "spot").target.x).toBe(tgtDoc.x + 300);
    });
    test("dragging a target in small steps keeps the light's radius", () => {
      // The light keeps its radius (its geometry isn't rebuilt each frame).
      const r0 = src.lightSource.data.dim, radii = new Set();
      for (let i = 1; i <= 10; i++) {
        clone.document.x = tgtDoc.x + 300 + i * 7; clone.document.y = tgtDoc.y + i * 3;
        Hooks.call("refreshAmbientLight", clone, { refreshPosition: true });
        radii.add(src.lightSource.data.dim);
      }
      expect(radii.size).toBe(1);
      expect(radii.has(r0)).toBe(true);
    });
    test("a refresh without a move doesn't re-aim", () => {
      const before = typeState(src, "spot");
      Hooks.call("refreshAmbientLight", clone, { refreshState: true });
      expect(typeState(src, "spot")).toBe(before);
      clone.document.x = tgtDoc.x + 300; clone.document.y = tgtDoc.y;
      Hooks.call("refreshAmbientLight", clone, { refreshPosition: true });
    });
    test("source returns when the drag is cancelled", () => {
      flush();
      Hooks.call("destroyAmbientLight", clone);
      flush();
      expect(typeState(src, "spot").target.x).toBe(tgtDoc.x);
    });
  });

  test("light below target disables the pool", async () => {
    await scene.updateEmbeddedDocuments("AmbientLight", [{ _id: tgtDoc.id, elevation: 500 }]);
    flush();
    expect(typeState(src, "spot").geom).toBeNull();
    expect(src.lightSource.data.disabled).toBe(true);
    await scene.updateEmbeddedDocuments("AmbientLight", [{ _id: tgtDoc.id, elevation: 0 }]);
    flush();
  });

  // Visualize (per light): nothing drawn until this light is visualized.
  describe("visualize", () => {
    test("no light visualized: nothing drawn", () => {
      flush();
      expect(canvas.interface.children).toHaveLength(0);
    });
    test("visualizing this spotlight draws it", () => {
      shared.setVisualized(srcDoc.id, true);
      flush();
      expect(canvas.interface.children.length).toBeGreaterThan(0);
    });
    test("and switching it off clears it", () => {
      shared.setVisualized(srcDoc.id, false);
      flush();
      expect(canvas.interface.children).toHaveLength(0);
    });
  });

  // Add spotlight tool: press (light), drag, release (target); the canvas never sees those events.
  describe("placement", () => {
    let view, ev, n0, down, up, preview, placedSrc, placedTgt;
    beforeAll(async () => {
      view = {};
      canvas.app.view = view;
      canvas.canvasCoordinatesFromClient = p => ({ x: p.x, y: p.y });
      ev = o => ({ target: view, button: 0, stopped: 0, preventDefault() {}, stopImmediatePropagation() { this.stopped++; }, ...o });
      n0 = lights.size;
      spot.armPlacement();
      down = ev({ clientX: 500, clientY: 600 });
      fire("pointerdown", down);
      fire("pointermove", ev({ clientX: 700, clientY: 650 }));
      preview = canvas.interface.children.length;
      up = ev({ clientX: 900, clientY: 600 });
      fire("pointerup", up);
      await wait(0);
      const made = [...lights.values()].slice(n0);
      placedSrc = made.find(d => d.flags.penumbra.spot.role === "source");
      placedTgt = made.find(d => d.flags.penumbra.spot.role === "target");
    });
    test("placement: light where pressed, target where released, events swallowed, preview drawn", () => {
      expect(down.stopped).toBeTruthy();
      expect(up.stopped).toBeTruthy();
      expect(preview).toBeGreaterThan(0);
      expect(placedSrc.x).toBe(500);
      expect(placedSrc.y).toBe(600);
      expect(placedTgt.x).toBe(900);
      expect(placedTgt.y).toBe(600);
      expect(placedSrc.flags.penumbra.spot.targetId).toBe(placedTgt.id);
    });
    test("placement over: preview and listeners gone", () => {
      expect(canvas.interface.children).toHaveLength(0);
      expect(winListeners).toHaveLength(0);
    });
    test("named and numbered like core's lights, no tint by default", () => {
      expect(placedSrc.name).toMatch(/^SourceName \(\d+\)$|^PENUMBRA.Spot.SourceName \(\d+\)$/);
      expect(placedSrc.config.color).toBeUndefined();
    });
    test("the spotlight and its target share a number", () => {
      expect(placedSrc.name.match(/\((\d+)\)$/)[1]).toBe(placedTgt.name.match(/\((\d+)\)$/)[1]);
      expect(placedTgt.name).toMatch(/Target/i);
    });
    // Renaming a spotlight renames its target while the target keeps its given name.
    describe("renaming", () => {
      const T = "PENUMBRA.Spot.TargetName", S = "PENUMBRA.Spot.SourceName";
      test("renamed spotlight: its target follows", () => {
        expect(spot.targetNameFor(`${S} (10)`, "Spotlight test(10)", `${T} (10)`)).toBe("Spotlight test target (10)");
      });
      test("renamed again: follows again", () => {
        expect(spot.targetNameFor("Spotlight test (10)", "Searchlight (10)", "Spotlight test target (10)")).toBe("Searchlight target (10)");
      });
      test("a target with a name of its own is left alone", () => {
        expect(spot.targetNameFor("Spotlight test (10)", "Searchlight (10)", "Guard tower")).toBeNull();
      });
      test("no number on the spotlight: the target keeps its own", () => {
        expect(spot.targetNameFor("Lamp", "Beacon", "Lamp target (3)")).toBe("Beacon target (3)");
      });
    });
    test("Escape cancels placement", async () => {
      spot.armPlacement();
      fire("keydown", ev({ key: "Escape" }));
      const n1 = lights.size;
      fire("pointerdown", ev({ clientX: 1, clientY: 1 }));
      fire("pointerup", ev({ clientX: 1, clientY: 1 }));
      await wait(0);
      expect(lights.size).toBe(n1);
      expect(winListeners).toHaveLength(0);
      await scene.deleteEmbeddedDocuments("AmbientLight", [placedSrc.id]);
    });
  });

  // A target can be linked to a token (follow.js, as any light): live while the token moves, saved after.
  describe("token follow", () => {
    let tokDoc, tokObj;
    beforeAll(async () => {
      tokDoc = { id: "tok1", name: "Hero", x: 1200, y: 800, width: 1, height: 1, elevation: 15 };
      scene.tokens = Object.assign([tokDoc], { get: id => (id === "tok1" ? tokDoc : undefined) });
    });
    test("live: the spotlight aims at the moving token", async () => {
      // Linked before 0.29 (flags.penumbra.spot.follow): still followed, under the token at its elevation.
      await tgtDoc.update({ "flags.penumbra.spot.follow": "tok1" }, { penumbraFollow: true });
      const reaimsBefore = perception;
      tokObj = { document: tokDoc, x: 1400, y: 900, w: 100, h: 100 };
      tokDoc.object = tokObj;   // the token animating towards (1400, 900): its document is already there (as in Foundry)
      tokDoc.x = 1400; tokDoc.y = 900;
      Hooks.call("refreshToken", tokObj);
      flush();
      expect(typeState(src, "spot").target.x).toBe(1450);
      expect(typeState(src, "spot").target.y).toBe(950);
      expect(perception).toBeGreaterThan(reaimsBefore);
    });
    test("live: the target (moved locally) and its crosshair go with the token", () => {
      expect(markOf(tgt)).toBeTruthy();
      expect(tgtDoc.x).toBe(1450);
    });
    test("saved after the token stops", async () => {
      await wait(200);
      expect(tgtDoc.x).toBe(1450);
      expect(tgtDoc.y).toBe(950);
    });
    test("a token's drag preview pulls the target live", () => {
      // A drag preview moves (not saved), then the drag is cancelled: back to the token.
      Hooks.call("refreshToken", { document: tokDoc, x: 2000, y: 2000, w: 100, h: 100, isPreview: true });
      flush();
      expect(typeState(src, "spot").target.x).toBe(2050);
    });
    test("while a token is dragged, its real placeable's refreshes don't pull the light back", () => {
      Hooks.call("refreshToken", tokObj);
      expect(typeState(src, "spot").target.x).toBe(2050);
    });
    test("drag cancelled: aimed back at the token", () => {
      Hooks.call("destroyToken", { document: tokDoc, isPreview: true });
      flush();
      expect(typeState(src, "spot").target.x).toBe(1450);
    });
    test("linked: at ⅔ of the token's height", async () => {
      // Linked anew (the sheet): ⅔ of the token's height above it, the old flag cleared.
      await follow.startFollowing(tgtDoc, "tok1");
      expect(tgtDoc.elevation).toBe(18.33);
      expect(tgtDoc.flags.penumbra.spot.follow).toBeFalsy();
      expect(follow.followOf(tgtDoc).token).toBe("tok1");
    });
    test("dropped by hand: a menu asks (still linked until a choice)", async () => {
      // Dragged by hand: the menu asks (no more silent stop); Detach keeps it where it was dropped.
      tgtDoc.x = 300; tgtDoc.y = 300;
      Hooks.call("updateAmbientLight", tgtDoc, { x: 300, y: 300 }, {}, "u1");
      await wait(follow.OFFSET_WAIT + 50);
      expect(followMenu.opened.some(i => i.id === "detach")).toBe(true);
      expect(follow.followOf(tgtDoc)).toBeTruthy();
    });
    test("Detach: no longer linked, where it was dropped", async () => {
      await followMenu.opened.find(i => i.id === "detach").action();
      expect(follow.followOf(tgtDoc)).toBeFalsy();
      expect(tgtDoc.x).toBe(300);
    });
    test("token deleted: the target stops following", async () => {
      await follow.startFollowing(tgtDoc, "tok1");
      Hooks.call("deleteToken", tokDoc);
      await wait(0);
      expect(follow.followOf(tgtDoc)).toBeFalsy();
    });
  });

  test("deleting the source deletes its target", async () => {
    await scene.deleteEmbeddedDocuments("AmbientLight", [srcDoc.id]);
    await wait(0);
    expect(lights.has(tgtDoc.id)).toBe(false);
  });

  // Make an ordinary light a spotlight from its sheet, and back.
  describe("make and unmake a spotlight", () => {
    let plain, target;
    beforeAll(async () => {
      [plain] = await scene.createEmbeddedDocuments("AmbientLight", [{ _id: "plain", x: 1000, y: 1000, elevation: 0, config: { bright: 2, dim: 4 }, flags: {} }]);
    });
    test("an ordinary light has an ordinary source", () => {
      expect(plain.object.lightSource.constructor.penumbraOwn).toBeFalsy();
    });
    test("makeSpotlight: a light whose save fails stays ordinary and leaves no target behind", async () => {
      const update = plain.update, before = lights.size;
      plain.update = async () => { throw new Error("save refused"); };
      try { await expect(api.makeSpotlight(plain)).rejects.toThrow("save refused"); }
      finally { plain.update = update; }
      await wait(0);
      expect(lights.size).toBe(before);
      expect(spot.isSource(plain)).toBeFalsy();
    });
    test("makeSpotlight: creates a target and links the light to it", async () => {
      target = await api.makeSpotlight(plain);
      flush();
      expect(target).toBeTruthy();
      expect(spot.isTarget(target)).toBeTruthy();
      expect(spot.isSource(plain)).toBeTruthy();
      expect(plain.flags.penumbra.spot.targetId).toBe(target.id);
    });
    test("makeSpotlight: light raised and re-initialized as a spotlight with a pool", () => {
      expect(plain.elevation).toBeGreaterThanOrEqual(30);
      expect(plain.object.lightSource.constructor.name).toBe("SpotLightSource");
      expect(typeState(plain.object, "spot").geom).toBeTruthy();
    });
    test("makeOrdinary: flags cleared (null), target deleted", async () => {
      // Tune it, move its target, then turn it ordinary and back: beam and target come back.
      await plain.update({ "flags.penumbra.spot.cone": 55, "flags.penumbra.spot.dropoff": 7 });
      await target.update({ x: 1650, y: 1320, elevation: 15 });
      await api.makeOrdinary(plain);
      await wait(0);
      flush();
      expect(plain.flags.penumbra.spot).toBeNull();
      expect(spot.isSpotPart(plain)).toBeFalsy();
      expect(lights.has(target.id)).toBe(false);
    });
    test("makeOrdinary: back to an ordinary light source", () => {
      expect(plain.object.lightSource.constructor.name).not.toBe("SpotLightSource");
    });
    test("what it was is kept", () => {
      const kept = plain.flags.penumbra.spotKept;
      expect(kept.beam.cone).toBe(55);
      expect(kept.target.dx).toBe(650);
      expect(kept.target.dy).toBe(320);
      expect(kept.target.elevation).toBe(15);
    });
    test("a spotlight again: its beam and its target's place back", async () => {
      const elev = plain.elevation;
      const t2 = await api.makeSpotlight(plain);
      flush();
      const f2 = plain.flags.penumbra.spot;
      expect(f2.cone).toBe(55);
      expect(f2.dropoff).toBe(7);
      expect(t2.x).toBe(1650);
      expect(t2.y).toBe(1320);
      expect(t2.elevation).toBe(15);
      expect(plain.elevation).toBe(elev);
      expect(plain.flags.penumbra.spotKept).toBeNull();
      await api.makeOrdinary(plain);
      await wait(0);
    });
  });

  // The standalone module's flags still work until migrated; null on the new key wins.
  describe("legacy flags", () => {
    let oldTgt, oldSrc;
    beforeAll(async () => {
      [oldTgt] = await scene.createEmbeddedDocuments("AmbientLight", [{ _id: "oldT", x: 500, y: 500, elevation: 0, config: { bright: 0, dim: 5 }, flags: { "penumbra-spot": { spot: { role: "target" } } } }]);
      [oldSrc] = await scene.createEmbeddedDocuments("AmbientLight", [{ _id: "oldS", x: 200, y: 500, elevation: 60, config: { bright: 1, dim: 2 }, flags: { "penumbra-spot": { spot: { role: "source", targetId: "oldT", cone: 40 } } } }]);
    });
    test("legacy flags[\"penumbra-spot\"].spot still read", () => {
      expect(spot.isTarget(oldTgt)).toBeTruthy();
      expect(spot.isSource(oldSrc)).toBeTruthy();
      expect(oldSrc.object.lightSource.constructor.name).toBe("SpotLightSource");
    });
    test("setTarget on a legacy light keeps its role and beam", async () => {
      await api.setTarget(oldSrc, "plain");
      expect(oldSrc.flags.penumbra.spot.role).toBe("source");
      expect(oldSrc.flags.penumbra.spot.targetId).toBe("plain");
      expect(oldSrc.flags.penumbra.spot.cone).toBe(40);
    });
    test("flags.penumbra.spot = null overrides the legacy flags", () => {
      oldTgt.flags.penumbra = { spot: null };
      expect(spot.isSpotPart(oldTgt)).toBeFalsy();
    });
  });
}
