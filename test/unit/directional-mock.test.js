// scripts/directional.js against a small mock of Foundry's light pipeline: class swap, data rewrite, rotation →
// direction, parallel shape, the Soft Shadows protocol (hook, spec), the arrow, orbit (real time, world time,
// re-anchoring), create / convert. The mock cannot prove Foundry behaves the same; it catches our bugs.
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { wallProfileStub } from "./wall-profile-stub.js";
import { iconOf, markOf } from "../../scripts/light/control-icon.js";

const wallProfile = wallProfileStub();

const hooks = {};
globalThis.Hooks = {
  on: (n, f) => (hooks[n] ??= []).push(f),
  once: (n, f) => (hooks[n] ??= []).push(f),
  call: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a))
};
Math.clamp = (v, a, b) => Math.min(Math.max(v, a), b);
Math.toRadians = d => d * Math.PI / 180;
// Foundry's own performance mode (core.performanceMode), which Quality "auto" follows.
const settings = { performanceMode: { value: 1 } };
globalThis.game = {
  user: { isGM: true, id: "u1" },
  time: { worldTime: 0 },
  settings: {
    register: (m, k, o) => { settings[k] = { ...o, value: o.default }; },
    get: (m, k) => settings[k].value,
    set: async (m, k, v) => { settings[k].value = v; settings[k].onChange?.(v); }
  },
  keybindings: { register() {} },
  i18n: { localize: k => k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
  modules: { get: id => (id === "wall-profile" ? wallProfile : {}) }
};
globalThis.CONST = { EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 } };
globalThis.ui = { notifications: { error() {}, info() {}, warn() {} } };

class Graphics {
  constructor() { this.calls = []; this.children = []; this.x = 0; this.y = 0; }
  getGlobalPosition() { return { x: this.x, y: this.y }; }
  clear() { this.calls = []; return this; }
  lineStyle(...a) { this.calls.push(["lineStyle", ...a]); return this; }
  beginFill(...a) { this.calls.push(["beginFill", ...a]); return this; }
  drawPolygon(p) { this.calls.push(["drawPolygon", p]); return this; }
  endFill() { return this; }
  arc(...a) { this.calls.push(["arc", ...a]); return this; }
  moveTo() { return this; } lineTo() { return this; }
  destroy() { this.destroyed = true; }
}
class Container { constructor() { this.children = []; this.x = 0; this.y = 0; } addChild(c) { this.children.push(c); c.parent = this; return c; } getGlobalPosition() { return { x: this.x, y: this.y }; } }
class Circle { constructor(x, y, r) { Object.assign(this, { x, y, radius: r }); } }
class Sprite { constructor(t) { this.texture = t; this.anchor = { set() {} }; this.position = { x: 0, y: 0, set(x, y) { this.x = x; this.y = y; } }; this.rotation = 0; this.alpha = 1; } destroy() { this.destroyed = true; } }
const Texture = { from: path => ({ path }) };
globalThis.PIXI = { Graphics, Container, Circle, Sprite, Texture };
const windowListeners = {};
globalThis.addEventListener = (type, fn, opts) => { (windowListeners[type] ??= []).push({ fn, opts }); };

class PointLightSource {
  constructor({ object } = {}) { this.object = object; }
  initialize(data) {
    this.data = data;
    this.radius = Math.max(data.bright, data.dim);
    this.x = data.x; this.y = data.y;
    this._createShapes();
  }
  // Like Foundry's sweep: a circle around the source, edges = everything it considered.
  _createShapes() {
    const pts = [];
    for (let i = 0; i < 32; i++) { const t = 2 * Math.PI * i / 32; pts.push(this.x + this.radius * Math.cos(t), this.y + this.radius * Math.sin(t)); }
    this.shape = { points: pts, edges: new Set(canvas.edges.values()), getBounds: () => ({}) };
  }
  _couldShapesChange() { return false; }
  destroy() { this.destroyed = true; }
}
let inits = 0;
class AmbientLight {
  constructor(doc) { this.document = doc; this.id = doc.id; doc.object = this; this.children = []; this.field = new Container(); this.field.visible = true; }
  get isPreview() { return false; }
  getGlobalPosition() { return { x: this.x ?? 0, y: this.y ?? 0 }; }
  _getTooltipText() { return `${this.document.elevation ?? 0} ft`; }
  addChild(c) { this.children.push(c); c.parent = this; return c; }
  initializeLightSource() {
    inits++;
    if (this._isLightSourceDisabled()) { this.lightSource?.destroy(); this.lightSource = undefined; return; }
    this.lightSource ??= new CONFIG.Canvas.lightSourceClass({ object: this });
    this.lightSource.initialize(this._getLightSourceData());
  }
  _getLightSourceData() {
    const d = this.document;
    return { x: d.x, y: d.y, bright: d.config.bright * 20, dim: d.config.dim * 20, elevation: d.elevation ?? 0, walls: true, angle: 360, rotation: d.rotation };
  }
  _isLightSourceDisabled() { return !(this.document.config.dim > 0); }
  control() {}
  // A drag copy: a fresh object over a copy of the document, with core's radius circle as a child of its own.
  clone() { const c = new AmbientLight({ ...this.document }); c.radiusCircle = c.addChild(new Container()); return c; }
}
globalThis.CONFIG = { Canvas: { lightSourceClass: PointLightSource } };

const getProperty = (o, path) => path.split(".").reduce((a, k) => (a && typeof a === "object" && k in a ? a[k] : undefined), o);
const setProperty = (o, path, v) => { const ks = path.split("."); let x = o; for (const k of ks.slice(0, -1)) x = (x[k] ??= {}); x[ks.at(-1)] = v; };
let idn = 0;
globalThis.foundry = {
  utils: { hasProperty: (o, p) => getProperty(o, p) !== undefined, getProperty, setProperty, randomID: () => `id${++idn}` },
  canvas: { placeables: { AmbientLight }, sources: { PointLightSource } }
};

const lights = new Map();
const scene = {
  grid: { distance: 5, units: "ft" },
  lights: { get: id => lights.get(id), get size() { return lights.size; }, get contents() { return [...lights.values()]; } },
  async updateEmbeddedDocuments(type, updates) {
    for (const { _id, ...u } of updates) await lights.get(_id).update(u);
  },
  async createEmbeddedDocuments(type, docs) {
    return docs.map(d => {
      const doc = { ...d, id: d._id ?? foundry.utils.randomID(), parent: scene, flags: d.flags ?? {} };
      doc.update = async u => {
        const changes = {};
        for (const [p, v] of Object.entries(u)) setProperty(changes, p, v);
        Hooks.call("preUpdateAmbientLight", doc, changes);
        const flat = (o, pre = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? flat(v, `${pre}${k}.`) : [[`${pre}${k}`, v]]));
        for (const [p, v] of flat(changes)) setProperty(doc, p, v);
        Hooks.call("updateAmbientLight", doc, changes);
        // Like core: changing anything but flags re-initializes the light and refreshes it.
        if (Object.keys(changes).some(k => k !== "flags")) { doc.object.initializeLightSource(); Hooks.call("refreshAmbientLight", doc.object); }
      };
      lights.set(doc.id, doc);
      const light = new AmbientLight(doc);
      canvas.lighting.placeables.push(light);
      light.initializeLightSource();
      Hooks.call("drawAmbientLight", light);
      return doc;
    });
  }
};
const tickers = [];
globalThis.canvas = {
  ready: true, scene, level: null,
  dimensions: {
    size: 100, distance: 5, distancePixels: 20,
    sceneRect: { x: 0, y: 0, width: 1000, height: 1000, right: 1000, bottom: 1000 },
    rect: { x: -500, y: -500, width: 2000, height: 2000, right: 1500, bottom: 1500 }
  },
  stage: { pivot: { x: 500, y: 500 }, toLocal: p => p },
  app: { ticker: { add: f => tickers.push(f), remove: f => { const i = tickers.indexOf(f); if (i >= 0) tickers.splice(i, 1); }, addOnce: f => f() } },
  perception: { update() {} },
  edges: new Map([["w1", { id: "w1", type: "wall", a: { x: 400, y: 500 }, b: { x: 600, y: 500 }, light: 20 }]]),
  lighting: { placeables: [], preview: new Container(), controlled: [], active: true, get: id => canvas.lighting.placeables.find(p => p.id === id), activate() {} }
};

const inside = (pts, x, y) => {
  let c = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const tick = () => new Promise(r => setTimeout(r, 0));

let dir, softHooks, api, doc, light, src, hookCalls = 0;

beforeAll(async () => {
  dir = await import("../../scripts/directional.js");
  const shared = await import("../../scripts/shared.js");
  softHooks = shared.softHooks;
  shared.registerGeneralSettings();
  dir.registerSettings();
  dir.init();
  api = dir.ready();
  softHooks.finishShapes = () => { hookCalls++; };
  doc = await api.create({ rotation: 0, altitude: 60, color: "#fff1d0" });
  light = doc.object;
  src = light.lightSource;
});

describe("creating a directional light", () => {
  test("api built", () => {
    expect(api.create).toBeTypeOf("function");
    expect(api.makeDirectional).toBeTypeOf("function");
  });
  test("master toggle directional.enabled (world, reload)", () => {
    expect(settings["directional.enabled"].scope).toBe("world");
    expect(settings["directional.enabled"].requiresReload).toBeTruthy();
  });
  test("named like core's lights, numbered", () => {
    expect(doc.name).toBe("PENUMBRA.Directional.Name (1)");
  });
  test("no colour given: core's defaults (no tint), like a new ordinary light", async () => {
    const plain = await api.create({});
    const { config, name } = plain;
    lights.delete(plain.id);
    canvas.lighting.placeables = canvas.lighting.placeables.filter(l => l.document !== plain);
    expect(config.color).toBeUndefined();
    expect(config.alpha).toBeUndefined();
    expect(config.luminosity).toBeUndefined();
    expect(name).toBe("PENUMBRA.Directional.Name (2)");
  });
  test("a DirectionalLightSource (finishes its own shapes; size in degrees)", () => {
    expect(src.constructor.name).toBe("DirectionalLightSource");
    expect(src.constructor.penumbraFinishesShapes).toBeTruthy();
    expect(src.constructor.penumbraSizeUnit).toBe("deg");
  });
  test("CONFIG light class restored", () => {
    expect(CONFIG.Canvas.lightSourceClass).toBe(PointLightSource);
  });
  test("flags.penumbra.directional on the light", () => {
    expect(doc.flags.penumbra.directional.altitude).toBe(60);
    expect(doc.flags.penumbra.directional.orbit).toBe("off");
  });
  test("source placed upstream (north) in the padding, radius covering the scene", () => {
    // Rotation 0: the light travels south, so it comes from the north: the source sits north of the scene, in the padding.
    expect(src.data.y).toBeLessThan(0);
    expect(Math.abs(src.data.x - 500)).toBeLessThan(1);
    expect(src.data.angle).toBe(360);
    expect(src.data.bright).toBe(src.data.dim);
    expect(src.data.dim).toBeGreaterThan(1400);
  });
  test("rotation 0: the wall shades the floor south of it (parallel shadow), not north or beside it", () => {
    expect(inside(src.shape.points, 500, 700), "south of the wall").toBe(false);
    expect(inside(src.shape.points, 500, 300), "north of the wall").toBe(true);
    expect(inside(src.shape.points, 200, 700), "beside the wall").toBe(true);
  });
  test("Soft Shadows hook called after the parallel shape", () => {
    expect(hookCalls).toBeGreaterThanOrEqual(1);
  });
});

describe("Soft Shadows spec", () => {
  // A bulb far to the north, radius from the angular size, height from the altitude.
  let spec;
  const diag = Math.hypot(1000, 1000);
  beforeAll(() => { spec = src._penumbraSoftSpec({ heights: {} }, { size: 1 }); });
  test("soft spec: bulb far north, radius tan(1°)·distance", () => {
    expect(Math.abs(spec.x - 500)).toBeLessThan(1e-6);
    expect(spec.y).toBeLessThan(-100 * diag + 600);
    expect(Math.abs(spec.bulb - 100 * diag * Math.tan(Math.PI / 180))).toBeLessThan(1);
  });
  test("soft spec: height = distance·tan(altitude)", () => {
    const D = 100 * diag;
    expect(Math.abs(spec.heights.z * 20 - D * Math.tan(60 * Math.PI / 180))).toBeLessThan(1);
    expect(spec.heights.floor).toBe(0);
  });
  test("soft spec: mask over the scene, hull coverage, scene bounds skipped, lit area = the scene", () => {
    expect(spec.hull).toBeTruthy();
    expect(spec.skipBounds).toBeTruthy();
    expect(spec.detect).toBe("hard");
    expect(JSON.stringify(spec.rect)).toBe("[0,0,1000,1000]");
    expect(spec.lit).toHaveLength(8);
  });
  test("potential: flat over the scene", () => {
    expect(src.constructor.penumbraPotential.key).toBe("flat-scene");
  });
  // Animated: the animation is drawn on a disc of PATTERN_SQUARES round the arrow, not stretched over the scene.
  test("no animation: no projection", () => {
    expect(src._penumbraProjection().pnProjOn).toBe(0);
  });
  test("animated: centred on the arrow, 8 grid squares to the disc's edge", () => {
    src.data.animation = { type: "wave" };
    try {
      const v = src._penumbraProjection(), R = src.radius || Math.max(src.data.bright ?? 0, src.data.dim ?? 0);
      const ld = src.object.document, u = (ld.x - (src.data.x - R)) / (2 * R), w = (ld.y - (src.data.y - R)) / (2 * R);
      const pu = v.pnProjA[0] * u + v.pnProjA[1] * w + v.pnProjB[0], pw = v.pnProjA[2] * u + v.pnProjA[3] * w + v.pnProjB[1];
      const scale = Math.hypot(v.pnProjA[0], v.pnProjA[1]) / (2 * R);   // projected units per px
      const g = canvas.dimensions.size;
      expect(v.pnProjOn).toBe(1);
      expect(Math.abs(pu - 0.5)).toBeLessThan(1e-6);
      expect(Math.abs(pw - 0.5)).toBeLessThan(1e-6);
      expect(Math.abs(scale - 0.5 / (8 * g))).toBeLessThan(1e-9);
    } finally {
      src.data.animation = { type: null };
    }
  });
  test("…stopping at the scene's edge: the padding gets no light and no shadow from it", () => {
    const u = src._penumbraPotentialUniforms().uSceneUv, R = src.radius || Math.max(src.data.bright ?? 0, src.data.dim ?? 0);
    const x0 = src.data.x - R, y0 = src.data.y - R;
    expect(Math.abs(x0 + u[0] * 2 * R)).toBeLessThan(1e-3);
    expect(Math.abs(y0 + u[1] * 2 * R)).toBeLessThan(1e-3);
    expect(Math.abs(u[2] * 2 * R - 1000)).toBeLessThan(1e-3);
    expect(Math.abs(u[3] * 2 * R - 1000)).toBeLessThan(1e-3);
  });
  test("…outside the scene the potential discards", () => {
    expect(src.constructor.penumbraPotential.glsl).toMatch(/q\.x < 0\.0 \|\| q\.y < 0\.0 \|\| q\.x > 1\.0 \|\| q\.y > 1\.0\) return -1\.0/);
  });
});

describe("rotation", () => {
  // Rotation 0 = south, turning clockwise on screen.
  test("rotation 180: shadow north of the wall", async () => {
    await doc.update({ rotation: 180 });
    expect(inside(light.lightSource.shape.points, 500, 300), "north of the wall").toBe(false);
    expect(inside(light.lightSource.shape.points, 500, 700), "south of the wall").toBe(true);
  });
  test("rotation 90: light comes from the east", async () => {
    await doc.update({ rotation: 90 });
    expect(light.lightSource.data.x).toBeGreaterThan(1000);
  });
});

describe("icon (0.38)", () => {
  // The arrows picture, turned the way the light travels; the altitude arc kept in the marker.
  test("arrows icon at 85%, turned to rotation 90 (travelling west)", () => {
    const ic = iconOf(light);
    expect(light.field.visible).toBe(false);
    expect(ic).toBeTruthy();
    expect(ic.texture.path).toMatch(/light-directional\.webp$/);
    expect(Math.abs(ic.rotation - Math.PI / 2)).toBeLessThan(1e-9);
    expect(ic.alpha).toBe(0.85);
  });
  test("altitude arc kept; the drawn arrow is gone", () => {
    const m = markOf(light);
    expect(m.calls.some(c => c[0] === "arc")).toBe(true);
    expect(m.calls.some(c => c[0] === "drawPolygon")).toBe(false);
  });
  test("the icon turns with the light", async () => {
    await doc.update({ rotation: 180 });
    Hooks.call("refreshAmbientLight", light);
    expect(Math.abs(iconOf(light).rotation - Math.PI)).toBeLessThan(1e-9);
  });
  test("drag copy: rendered from the start, radius circle hidden, its controls back once known", async () => {
    await doc.update({ rotation: 90 });
    // 0.41: 0.39's unrendered-until-tidied copy stayed invisible in Foundry. The radius circle is hidden even before
    // the controls are laid out; a part hidden before it could be told apart comes back.
    const shared = await import("../../scripts/shared.js"), carrier = await import("../../scripts/light/control-icon.js");
    shared.running.add("directional");
    carrier.installLightIcons();
    const copy = light.clone();
    const shownAtFirst = copy.renderable !== false;
    const ctl = copy.controls; copy.controls = null;
    Hooks.call("drawAmbientLight", copy);
    const ctlHidden = ctl ? ctl.visible === false : true;
    copy.controls = ctl;
    Hooks.call("refreshAmbientLight", copy);
    expect(shownAtFirst, "rendered at first").toBe(true);
    expect(copy.radiusCircle.visible).toBe(false);
    expect(iconOf(copy)).toBeTruthy();
    if (ctl) expect(ctl.visible).not.toBe(false);
    expect(ctlHidden, "controls hidden until known").toBe(true);
  });
});

describe("orbit, real time", () => {
  // Speed 60°/min, anchored 30 s ago → 30° further on.
  test("switching on the orbit anchors its clock", async () => {
    await doc.update({ "flags.penumbra.directional.orbit": "realtime", "flags.penumbra.directional.speed": 60 });
    expect(Math.abs(doc.flags.penumbra.directional.epoch - Date.now())).toBeLessThan(1000);
  });
  test("real time: rotation + speed × minutes", () => {
    doc.flags.penumbra.directional.epoch = Date.now() - 30000;
    expect(Math.abs(api.getRotation(doc) - ((doc.rotation + 30) % 360))).toBeLessThan(0.5);
  });
  test("an orbit ticker runs while a light orbits in real time", () => {
    expect(tickers).toHaveLength(1);
  });
  test("the ticker moves the light (re-initialized at its new rotation)", () => {
    const n0 = inits;
    tickers[0]();
    expect(inits).toBeGreaterThan(n0);
    expect(Math.abs(light._penumbraDir.rotation - api.getRotation(doc))).toBeLessThan(0.5);
  });
  test("changing the speed re-anchors at the current rotation", async () => {
    // The light stays where it is: rotation re-anchored at its current value.
    const now = api.getRotation(doc);
    await doc.update({ "flags.penumbra.directional.speed": 10 });
    expect(Math.abs(doc.rotation - now)).toBeLessThan(0.5);
    expect(Math.abs(doc.flags.penumbra.directional.epoch - Date.now())).toBeLessThan(1000);
  });
  test("no ticker once nothing orbits in real time", async () => {
    await doc.update({ "flags.penumbra.directional.orbit": "off" });
    expect(tickers).toHaveLength(0);
  });
});

describe("orbit, world time", () => {
  test("world time: six hours = a quarter turn", async () => {
    // A full turn per 24 h; six hours later → +90°.
    await doc.update({ rotation: 0, "flags.penumbra.directional.orbit": "worldtime", "flags.penumbra.directional.dayLength": 24 });
    game.time.worldTime = doc.flags.penumbra.directional.worldEpoch + 6 * 3600;
    const n0 = inits;
    Hooks.call("updateWorldTime");
    expect(inits).toBeGreaterThan(n0);
    expect(Math.abs(light._penumbraDir.rotation - 90)).toBeLessThan(0.01);
  });
});

describe("convert", () => {
  // Back to ordinary, and an ordinary light to directional.
  test("makeOrdinary: flags null, ordinary light source, arrow gone, radius circle back", async () => {
    await api.makeOrdinary(doc);
    expect(doc.flags.penumbra.directional).toBeNull();
    expect(light.lightSource.constructor.name).toBe("PointLightSource");
    expect(markOf(light)).toBeFalsy();
    expect(light.field.visible).toBe(true);
  });
  test("makeOrdinary: the point light's icon", () => {
    expect(iconOf(light).texture.path).toMatch(/light-point\.webp$/);
    expect(iconOf(light).rotation).toBe(0);
  });
  test("directional again: placeholder radius, the light's own kept", async () => {
    doc.config.bright = 30; doc.config.dim = 60;   // made big while ordinary
    await api.makeDirectional(doc, { altitude: 30 });
    expect(doc.config.dim).toBe(10);
    expect(doc.config.bright).toBe(5);
    expect(doc.flags.penumbra.pointRadius.dim).toBe(60);
  });
  test("makeDirectional: directional again", () => {
    expect(light.lightSource.constructor.name).toBe("DirectionalLightSource");
    expect(doc.flags.penumbra.directional.altitude).toBe(30);
    expect(markOf(light)).toBeTruthy();
  });
  test("ordinary again: its own radius back", async () => {
    await api.makeOrdinary(doc);
    expect(doc.config.dim).toBe(60);
    expect(doc.config.bright).toBe(30);
    expect(doc.flags.penumbra.pointRadius).toBeNull();
  });
  test("directional again: its altitude back", async () => {
    await api.makeDirectional(doc);
    expect(doc.flags.penumbra.directional.altitude).toBe(30);
    expect(doc.flags.penumbra.directionalKept).toBeNull();
  });
  test("dirFlags / isDirectional on non-directional lights", () => {
    expect(dir.dirFlags({ flags: { penumbra: { directional: null } } })).toBeNull();
    expect(dir.isDirectional({ flags: {} })).toBeFalsy();
  });
});

describe("Q / E: altitude in 5° steps, 1–90", () => {
  let a0;
  test("nudgeAltitude handles a directional light", () => {
    a0 = doc.flags.penumbra.directional.altitude;
    expect(dir.nudgeAltitude([doc], 5)).toBe(true);
  });
  test("E: altitude +5°", async () => {
    await tick();
    expect(doc.flags.penumbra.directional.altitude).toBe(a0 + 5);
  });
  test("altitude stops at 90°", async () => {
    for (let i = 0; i < 30; i++) dir.nudgeAltitude([doc], 5);
    await tick();
    expect(doc.flags.penumbra.directional.altitude).toBe(90);
  });
  test("nudgeAltitude ignores ordinary lights", () => {
    expect(dir.nudgeAltitude([{ flags: {} }], 5)).toBe(false);
  });
});

describe("Ctrl / Shift + wheel", () => {
  // Rotate the selected directional light, snapping; the canvas never sees the event.
  let wheel, ev;
  beforeAll(async () => {
    wheel = windowListeners.wheel[0];
    const view = {};
    canvas.app.view = view;
    ev = o => ({ target: view, deltaY: 100, ctrlKey: false, shiftKey: false, metaKey: false, prevented: 0, stopped: 0,
      preventDefault() { this.prevented++; }, stopImmediatePropagation() { this.stopped++; }, ...o });
    await doc.update({ rotation: 10, [`flags.penumbra.directional.orbit`]: "off" });
    canvas.lighting.controlled = [light];
  });
  test("wheel listener: window, capture phase, not passive", () => {
    expect(wheel).toBeTruthy();
    expect(wheel.opts.capture).toBe(true);
    expect(wheel.opts.passive).toBe(false);
  });
  test("Ctrl+wheel: next 15° step, event swallowed", async () => {
    const e1 = ev({ ctrlKey: true });
    wheel.fn(e1);
    await tick();
    expect(e1.prevented).toBeTruthy();
    expect(e1.stopped).toBeTruthy();
    expect(doc.rotation).toBe(15);
  });
  test("Shift+wheel up: previous 45° step", async () => {
    wheel.fn(ev({ shiftKey: true, deltaY: -100 }));
    await tick();
    expect(doc.rotation).toBe(0);
  });
  test("plain wheel: left to the canvas (zoom)", () => {
    const e3 = ev({});
    wheel.fn(e3);
    expect(e3.prevented).toBeFalsy();
    expect(doc.rotation).toBe(0);
  });
  test("nothing selected or hovered: left to core", () => {
    canvas.lighting.controlled = [];
    const e4 = ev({ ctrlKey: true });
    wheel.fn(e4);
    expect(e4.prevented).toBeFalsy();
  });
  test("a hovered directional light turns too", async () => {
    light.hover = true;
    wheel.fn(ev({ ctrlKey: true }));
    await tick();
    light.hover = false;
    expect(doc.rotation).toBe(15);
  });
});

describe("centre handle", () => {
  // The whole arrow grabs the light: the centre handle's hit area grows; an ordinary light gets its own back.
  let handle, far;
  beforeAll(() => {
    handle = Object.assign(new Container(), { x: doc.x, y: doc.y, eventMode: "static", visible: true, hitArea: "own" });
    far = Object.assign(new Container(), { x: doc.x + 400, y: doc.y, eventMode: "static", visible: true });
    light.controls = { children: [handle, far] };
    Hooks.call("refreshAmbientLight", light);
  });
  test("centre handle hit area: a 60px circle; resize handle hidden", () => {
    expect(handle.hitArea).toBeInstanceOf(Circle);
    expect(handle.hitArea.radius).toBe(60);
    expect(far.visible).toBe(false);
  });
  test("ordinary again: handle's own hit area back", async () => {
    try {
      await api.makeOrdinary(doc);
      expect(handle.hitArea).toBe("own");
      expect(far.visible).toBe(true);
    } finally {
      await api.makeDirectional(doc);
      light.controls = null;
    }
  });
});

describe("tooltip", () => {
  // A directional light shows its altitude, not its elevation; other lights keep core's.
  test("directional tooltip shows the altitude", () => {
    const dirLight = canvas.lighting.placeables.find(l => dir.isDirectional(l.document));
    expect(dirLight).toBeTruthy();
    const alt = dirLight.document.flags.penumbra.directional.altitude;
    expect(dirLight._getTooltipText()).toBe(`${Math.round(alt)}°`);
  });
  test("other lights keep core's elevation tooltip", () => {
    const plain = new AmbientLight({ id: "plainTip", elevation: 20, flags: {}, config: {} });
    expect(plain._getTooltipText()).toBe("20 ft");
  });
});

describe("levels", () => {
  // New directional lights light every level (an empty levels list, v14's "every level").
  let dirLight;
  beforeAll(async () => {
    canvas.level = { id: "lvl1" };
    dirLight = await api.create({});
  });
  afterAll(() => {
    canvas.level = null;
    lights.delete(dirLight.id);
    canvas.lighting.placeables = canvas.lighting.placeables.filter(l => l.document !== dirLight);
  });
  test("a new directional light is on every level", () => {
    expect(Array.isArray(dirLight.levels)).toBe(true);
    expect(dirLight.levels).toHaveLength(0);
    expect(dir.onAllLevels(dirLight)).toBe(true);
  });
  test("onAllLevels: empty list = every level", () => {
    expect(dir.onAllLevels({ levels: ["lvl1"] })).toBe(false);
    expect(dir.onAllLevels({ levels: [] })).toBe(true);
  });
});

describe("0.52.3: what tokens see", () => {
  // The reach is stopped only by walls as tall as the sky. A 12 ft wall's long shadow strip, out to the scene's edge,
  // was never seen (Bounce off), though its soft shadow is short.
  let was, holes;
  const reachAt = async (top, size) => {
    canvas.edges.get("w1").object = { document: { testBounds: { bottom: 0, top } } };
    softHooks.bulbOf = () => ({ deg: size });
    await doc.update({ rotation: (doc.rotation + 360) % 720 === 0 ? 360 : 0 });
    return light.lightSource._penumbraReach;
  };
  beforeAll(() => {
    globalThis.ClipperLib ??= createRequire(import.meta.url)("clipper-lib");
    was = { isSoft: softHooks.isSoft, bulbOf: softHooks.bulbOf };
    softHooks.isSoft = () => true;
    softHooks.bulbOf = () => ({ deg: 1 });
    doc.flags.penumbra.directional.altitude = 45;
  });
  afterAll(() => { Object.assign(softHooks, was); delete canvas.edges.get("w1").object; });

  // 0.52.4
  test("a low wall's own short shadow is left out of what counts as lit", async () => {
    // The 12 ft wall's own shadow (240 px long at 45°) isn't lit for the rules; past it is.
    await reachAt(12, 1);
    holes = light.lightSource._penumbraHoles;
    expect(holes).toHaveLength(1);
    expect(dir.inLowWallShadow(holes, 500, 600), "inside the shadow").toBe(true);
    expect(dir.inLowWallShadow(holes, 500, 900), "past the shadow").toBe(false);
    expect(dir.inLowWallShadow(holes, 500, 400), "before the wall").toBe(false);
  });
  // 0.52.7
  test("eye height: hidden only with its eyes under the shadow's top there (none given: anywhere in it)", () => {
    // 100 px behind the 12 ft wall at 45° (20 px a ft) the shadow is 7 ft tall, 200 px: 2 ft.
    const z = (y, e) => dir.inLowWallShadow(holes, 500, y, e);
    expect(z(600, 6), "600, eyes 6").toBe(true);
    expect(z(600, 8), "600, eyes 8").toBe(false);
    expect(z(700, 6), "700, eyes 6").toBe(false);
    expect(z(700, 1), "700, eyes 1").toBe(true);
    expect(z(600, undefined), "600, no eye height").toBe(true);
  });
  test("a wall as tall as the sky: no hole (the reach already stops at it)", async () => {
    await reachAt(Infinity, 1);
    expect(light.lightSource._penumbraHoles).toBeFalsy();
  });
  for (const size of [0, 1]) {
    describe(`angular size ${size}`, () => {
      let low, tall;
      beforeAll(async () => {
        low = await reachAt(12, size);
        tall = await reachAt(Infinity, size);
      });
      test(`angular size ${size}: a 12 ft wall leaves the floor behind it seen (its finite shadow is the mask's)`, () => {
        expect(low).toBeTruthy();
        expect(inside(low, 500, 900), "behind the wall").toBe(true);
        expect(inside(low, 500, 520), "beside the wall").toBe(true);
      });
      test(`angular size ${size}: a wall as tall as the sky still stops it`, () => {
        expect(tall).toBeTruthy();
        expect(inside(tall, 500, 900)).toBe(false);
      });
    });
  }
});

test("diagnose reports the source and the walls it used", () => {
  const d = api.diagnose(light);
  expect(d.isDirectionalSource).toBeTruthy();
  expect(d.source.segments).toBe(1);
});
