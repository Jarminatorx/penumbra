// Smoke test: loads scripts/directional.js against a small mock of Foundry's
// light pipeline and checks the wiring: class swap, data rewrite, rotation →
// direction, parallel shape, the Soft Shadows protocol (hook, spec), the
// arrow, orbit (real time, world time, re-anchoring), create / convert.
// It cannot prove Foundry behaves like the mock; it catches our bugs.
// Run: node test/directional-mock.test.mjs
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };

/* ---------- mocks ---------- */
const hooks = {};
globalThis.Hooks = {
  on: (n, f) => (hooks[n] ??= []).push(f),
  once: (n, f) => (hooks[n] ??= []).push(f),
  call: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a))
};
Math.clamp = (v, a, b) => Math.min(Math.max(v, a), b);
Math.toRadians = d => d * Math.PI / 180;
const settings = {};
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
  modules: { get: () => ({}) }
};
globalThis.CONST = { EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 } };
globalThis.ui = { notifications: { error() {}, info() {}, warn() {} } };

class Graphics {
  constructor() { this.calls = []; this.children = []; }
  clear() { this.calls = []; return this; }
  lineStyle(...a) { this.calls.push(["lineStyle", ...a]); return this; }
  beginFill(...a) { this.calls.push(["beginFill", ...a]); return this; }
  drawPolygon(p) { this.calls.push(["drawPolygon", p]); return this; }
  endFill() { return this; }
  arc(...a) { this.calls.push(["arc", ...a]); return this; }
  moveTo() { return this; } lineTo() { return this; }
  destroy() { this.destroyed = true; }
}
class Container { constructor() { this.children = []; this.x = 0; this.y = 0; } addChild(c) { this.children.push(c); c.parent = this; return c; } }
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
  stage: { pivot: { x: 500, y: 500 } },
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

/* ---------- run ---------- */
const dir = await import("../scripts/directional.js");
const { softHooks } = await import("../scripts/shared.js");
dir.registerSettings();
dir.init();
const api = dir.ready();
check(typeof api.create === "function" && typeof api.makeDirectional === "function", "api built");
check(settings["directional.enabled"]?.scope === "world" && settings["directional.enabled"].requiresReload, "master toggle directional.enabled (world, reload)");

let hookCalls = 0;
softHooks.finishShapes = () => { hookCalls++; };
const doc = await api.create({ rotation: 0, altitude: 60, color: "#fff1d0" });
const light = doc.object, src = light.lightSource;
check(doc.name === "PENUMBRA.Directional.Name (1)", `named like core's lights, numbered (${doc.name})`);
{
  const plain = await api.create({});
  check(plain.config.color === undefined && plain.config.alpha === undefined && plain.config.luminosity === undefined && plain.name === "PENUMBRA.Directional.Name (2)",
    `no colour given: core's defaults (no tint), like a new ordinary light (${JSON.stringify(plain.config)})`);
  lights.delete(plain.id);
  canvas.lighting.placeables = canvas.lighting.placeables.filter(l => l.document !== plain);
}
check(src?.constructor?.name === "DirectionalLightSource" && src.constructor.penumbraFinishesShapes && src.constructor.penumbraSizeUnit === "deg", "a DirectionalLightSource (finishes its own shapes; size in degrees)");
check(CONFIG.Canvas.lightSourceClass === PointLightSource, "CONFIG light class restored");
check(doc.flags.penumbra.directional.altitude === 60 && doc.flags.penumbra.directional.orbit === "off", "flags.penumbra.directional on the light");
// Rotation 0: the light travels south, so it comes from the north: the source sits north of the scene, in the padding.
check(src.data.y < 0 && Math.abs(src.data.x - 500) < 1 && src.data.angle === 360 && src.data.bright === src.data.dim && src.data.dim > 1400,
  `source placed upstream (north) in the padding, radius covering the scene (${Math.round(src.data.x)}, ${Math.round(src.data.y)}, r ${Math.round(src.data.dim)})`);
check(!inside(src.shape.points, 500, 700) && inside(src.shape.points, 500, 300) && inside(src.shape.points, 200, 700),
  "rotation 0: the wall shades the floor south of it (parallel shadow), not north or beside it");
check(hookCalls >= 1, "Soft Shadows hook called after the parallel shape");

// Soft Shadows spec: a bulb far to the north, radius from the angular size, height from the altitude.
{
  const spec = src._penumbraSoftSpec({ heights: {} }, { size: 1 });
  const diag = Math.hypot(1000, 1000);
  check(Math.abs(spec.x - 500) < 1e-6 && spec.y < -100 * diag + 600 && Math.abs(spec.bulb - 100 * diag * Math.tan(Math.PI / 180)) < 1,
    `soft spec: bulb ${Math.round(500 - spec.y)} px north, radius tan(1°)·distance`);
  const D = 100 * diag;
  check(Math.abs(spec.heights.z * 20 - D * Math.tan(60 * Math.PI / 180)) < 1 && spec.heights.floor === 0, "soft spec: height = distance·tan(altitude)");
  check(spec.hull && spec.skipBounds && spec.detect === "hard" && JSON.stringify(spec.rect) === "[0,0,1000,1000]" && spec.lit.length === 8, "soft spec: mask over the scene, hull coverage, scene bounds skipped, lit area = the scene");
  check(src.constructor.penumbraPotential?.key === "flat-scene", "potential: flat over the scene");
  {
    // Animated: the animation is drawn on a disc of PATTERN_SQUARES round the arrow, not stretched over the scene.
    check(src._penumbraProjection().pnProjOn === 0, "no animation: no projection");
    src.data.animation = { type: "wave" };
    const v = src._penumbraProjection(), R = src.radius || Math.max(src.data.bright ?? 0, src.data.dim ?? 0);
    const doc = src.object.document, u = (doc.x - (src.data.x - R)) / (2 * R), w = (doc.y - (src.data.y - R)) / (2 * R);
    const pu = v.pnProjA[0] * u + v.pnProjA[1] * w + v.pnProjB[0], pw = v.pnProjA[2] * u + v.pnProjA[3] * w + v.pnProjB[1];
    const scale = Math.hypot(v.pnProjA[0], v.pnProjA[1]) / (2 * R);   // projected units per px
    const g = canvas.dimensions.size;
    check(v.pnProjOn === 1 && Math.abs(pu - 0.5) < 1e-6 && Math.abs(pw - 0.5) < 1e-6 && Math.abs(scale - 0.5 / (8 * g)) < 1e-9,
      `animated: centred on the arrow, ${8} grid squares to the disc's edge (${pu.toFixed(3)}, ${pw.toFixed(3)}, ${(0.5 / scale / g).toFixed(2)} squares)`);
    src.data.animation = { type: null };
  }
  {
    const u = src._penumbraPotentialUniforms().uSceneUv, R = src.radius || Math.max(src.data.bright ?? 0, src.data.dim ?? 0);
    const x0 = src.data.x - R, y0 = src.data.y - R;
    check(Math.abs(x0 + u[0] * 2 * R) < 1e-3 && Math.abs(y0 + u[1] * 2 * R) < 1e-3 && Math.abs(u[2] * 2 * R - 1000) < 1e-3 && Math.abs(u[3] * 2 * R - 1000) < 1e-3,
      `…stopping at the scene's edge: the padding gets no light and no shadow from it (scene in its uvs ${[...u].map(v => v.toFixed(3))})`);
    check(/q\.x < 0\.0 \|\| q\.y < 0\.0 \|\| q\.x > 1\.0 \|\| q\.y > 1\.0\) return -1\.0/.test(src.constructor.penumbraPotential.glsl), "…outside the scene the potential discards");
  }
}

// Rotation 180: travels north; shadow north of the wall.
await doc.update({ rotation: 180 });
check(!inside(light.lightSource.shape.points, 500, 300) && inside(light.lightSource.shape.points, 500, 700), "rotation 180: shadow north of the wall");
// Rotation 90: travels west (rotation 0 = south, turning clockwise on screen).
await doc.update({ rotation: 90 });
check(light.lightSource.data.x > 1000, `rotation 90: light comes from the east (source x ${Math.round(light.lightSource.data.x)})`);

// The icon (0.38): the arrows picture, turned the way the light travels; the altitude arc kept in the marker.
{
  const ic = light._penumbraIcon, m = light._penumbraMark;
  check(light.field.visible === false && ic && /light-directional\.webp$/.test(ic.texture?.path) && Math.abs(ic.rotation - Math.PI / 2) < 1e-9 && ic.alpha === 0.85,
    `arrows icon at 85%, turned to rotation 90 (travelling west) (${ic?.texture?.path}, ${ic?.rotation})`);
  check(m?.calls.some(c => c[0] === "arc") && !m.calls.some(c => c[0] === "drawPolygon"), "altitude arc kept; the drawn arrow is gone");
  await doc.update({ rotation: 180 });
  Hooks.call("refreshAmbientLight", light);
  check(Math.abs(light._penumbraIcon.rotation - Math.PI) < 1e-9, "the icon turns with the light");
  await doc.update({ rotation: 90 });
  // A drag copy: shown at once (0.41: 0.39's unrendered-until-tidied copy stayed invisible in Foundry), its radius
  // circle hidden even before its controls are laid out; a part hidden before it could be told apart comes back.
  const shared = await import("../scripts/shared.js"), carrier = await import("../scripts/carrier.js");
  shared.running.add("directional");
  carrier.installLightIcons();
  const copy = light.clone();
  const shownAtFirst = copy.renderable !== false;
  const ctl = copy.controls; copy.controls = null;
  Hooks.call("drawAmbientLight", copy);
  const ctlHidden = ctl ? ctl.visible === false : true;
  copy.controls = ctl;
  Hooks.call("refreshAmbientLight", copy);
  check(shownAtFirst && copy.radiusCircle.visible === false && copy._penumbraIcon && (!ctl || ctl.visible !== false) && ctlHidden,
    `drag copy: rendered from the start, radius circle hidden, its controls back once known (${shownAtFirst}, ${copy.radiusCircle.visible}, ${ctlHidden}, ${ctl?.visible})`);
}

// Orbit, real time: speed 60°/min, anchored 30 s ago → 30° further on.
{
  await doc.update({ "flags.penumbra.directional.orbit": "realtime", "flags.penumbra.directional.speed": 60 });
  const f = doc.flags.penumbra.directional;
  check(Math.abs(f.epoch - Date.now()) < 1000, "switching on the orbit anchors its clock");
  doc.flags.penumbra.directional.epoch = Date.now() - 30000;
  check(Math.abs(api.getRotation(doc) - ((doc.rotation + 30) % 360)) < 0.5, `real time: rotation + speed × minutes (${api.getRotation(doc).toFixed(1)})`);
  check(tickers.length === 1, "an orbit ticker runs while a light orbits in real time");
  const n0 = inits;
  tickers[0]();
  check(inits > n0 && Math.abs(light._penumbraDir.rotation - api.getRotation(doc)) < 0.5, "the ticker moves the light (re-initialized at its new rotation)");
  // Changing the speed keeps the light where it is: rotation re-anchored at its current value.
  const now = api.getRotation(doc);
  await doc.update({ "flags.penumbra.directional.speed": 10 });
  check(Math.abs(doc.rotation - now) < 0.5 && Math.abs(doc.flags.penumbra.directional.epoch - Date.now()) < 1000, `changing the speed re-anchors at the current rotation (${doc.rotation} ≈ ${now.toFixed(1)})`);
  await doc.update({ "flags.penumbra.directional.orbit": "off" });
  check(tickers.length === 0, "no ticker once nothing orbits in real time");
}

// Orbit, world time: a full turn per 24 h; six hours later → +90°.
{
  await doc.update({ rotation: 0, "flags.penumbra.directional.orbit": "worldtime", "flags.penumbra.directional.dayLength": 24 });
  game.time.worldTime = doc.flags.penumbra.directional.worldEpoch + 6 * 3600;
  const n0 = inits;
  Hooks.call("updateWorldTime");
  check(inits > n0 && Math.abs(light._penumbraDir.rotation - 90) < 0.01, `world time: six hours = a quarter turn (${light._penumbraDir.rotation})`);
}

// Convert: back to ordinary, and an ordinary light to directional.
{
  await api.makeOrdinary(doc);
  check(doc.flags.penumbra.directional === null && light.lightSource?.constructor?.name === "PointLightSource" && !light._penumbraMark && light.field.visible === true,
    "makeOrdinary: flags null, ordinary light source, arrow gone, radius circle back");
  check(/light-point\.webp$/.test(light._penumbraIcon?.texture?.path) && light._penumbraIcon.rotation === 0, `makeOrdinary: the point light's icon (${light._penumbraIcon?.texture?.path})`);
  doc.config.bright = 30; doc.config.dim = 60;   // made big while ordinary
  await api.makeDirectional(doc, { altitude: 30 });
  check(doc.config.dim === 10 && doc.config.bright === 5 && doc.flags.penumbra.pointRadius?.dim === 60, `directional again: placeholder radius, the light's own kept (${doc.config.bright}/${doc.config.dim})`);
  check(light.lightSource?.constructor?.name === "DirectionalLightSource" && doc.flags.penumbra.directional.altitude === 30 && !!light._penumbraMark, "makeDirectional: directional again");
  {
  await api.makeOrdinary(doc);
  check(doc.config.dim === 60 && doc.config.bright === 30 && doc.flags.penumbra.pointRadius === null, `ordinary again: its own radius back (${doc.config.bright}/${doc.config.dim})`);
  await api.makeDirectional(doc);
  check(doc.flags.penumbra.directional.altitude === 30 && doc.flags.penumbra.directionalKept === null, `directional again: its altitude back (${doc.flags.penumbra.directional.altitude})`);
}
check(dir.dirFlags({ flags: { penumbra: { directional: null } } }) === null && !dir.isDirectional({ flags: {} }), "dirFlags / isDirectional on non-directional lights");
}

// Q / E: altitude in 5° steps, 1–90.
{
  const a0 = doc.flags.penumbra.directional.altitude;
  check(dir.nudgeAltitude([doc], 5) === true, "nudgeAltitude handles a directional light");
  await new Promise(r => setTimeout(r, 0));
  check(doc.flags.penumbra.directional.altitude === a0 + 5, `E: altitude +5° (${a0} → ${doc.flags.penumbra.directional.altitude})`);
  for (let i = 0; i < 30; i++) dir.nudgeAltitude([doc], 5);
  await new Promise(r => setTimeout(r, 0));
  check(doc.flags.penumbra.directional.altitude === 90, "altitude stops at 90°");
  check(dir.nudgeAltitude([{ flags: {} }], 5) === false, "nudgeAltitude ignores ordinary lights");
}

// Ctrl / Shift + wheel: rotate the selected directional light, snapping; the canvas never sees the event.
{
  const wheel = windowListeners.wheel?.[0];
  check(!!wheel && wheel.opts?.capture === true && wheel.opts.passive === false, "wheel listener: window, capture phase, not passive");
  const view = {};
  canvas.app.view = view;
  const ev = o => ({ target: view, deltaY: 100, ctrlKey: false, shiftKey: false, metaKey: false, prevented: 0, stopped: 0,
    preventDefault() { this.prevented++; }, stopImmediatePropagation() { this.stopped++; }, ...o });
  await doc.update({ rotation: 10, [`flags.penumbra.directional.orbit`]: "off" });
  canvas.lighting.controlled = [light];
  const e1 = ev({ ctrlKey: true });
  wheel.fn(e1);
  await new Promise(r => setTimeout(r, 0));
  check(e1.prevented && e1.stopped && doc.rotation === 15, `Ctrl+wheel: next 15° step (10 → ${doc.rotation}), event swallowed`);
  wheel.fn(ev({ shiftKey: true, deltaY: -100 }));
  await new Promise(r => setTimeout(r, 0));
  check(doc.rotation === 0, `Shift+wheel up: previous 45° step (15 → ${doc.rotation})`);
  const e3 = ev({});
  wheel.fn(e3);
  check(!e3.prevented && doc.rotation === 0, "plain wheel: left to the canvas (zoom)");
  canvas.lighting.controlled = [];
  const e4 = ev({ ctrlKey: true });
  wheel.fn(e4);
  check(!e4.prevented, "nothing selected or hovered: left to core");
  light.hover = true;
  wheel.fn(ev({ ctrlKey: true }));
  await new Promise(r => setTimeout(r, 0));
  check(doc.rotation === 15, "a hovered directional light turns too");
  light.hover = false;
}

// The whole arrow grabs the light: the centre handle's hit area grows; an ordinary light gets its own back.
{
  const handle = { x: doc.x, y: doc.y, eventMode: "static", visible: true, hitArea: "own" };
  const far = { x: doc.x + 400, y: doc.y, eventMode: "static", visible: true };
  light.controls = { children: [handle, far] };
  Hooks.call("refreshAmbientLight", light);
  check(handle.hitArea instanceof Circle && handle.hitArea.radius === 60 && far.visible === false, `centre handle hit area: ${handle.hitArea?.radius}px circle; resize handle hidden`);
  await api.makeOrdinary(doc);
  check(handle.hitArea === "own" && far.visible === true, "ordinary again: handle's own hit area back");
  await api.makeDirectional(doc);
  light.controls = null;
}

// Core's tooltip: a directional light shows its altitude, not its elevation; other lights keep core's.
{
  const dirLight = canvas.lighting.placeables.find(l => dir.isDirectional?.(l.document) ?? l.document.flags?.penumbra?.directional);
  const plain = new AmbientLight({ id: "plainTip", elevation: 20, flags: {}, config: {} });
  const alt = dirLight?.document?.flags?.penumbra?.directional?.altitude;
  check(dirLight && dirLight._getTooltipText() === `${Math.round(alt)}°`, `directional tooltip shows the altitude (${dirLight?._getTooltipText()}, altitude ${alt})`);
  check(plain._getTooltipText() === "20 ft", `other lights keep core's elevation tooltip (${plain._getTooltipText()})`);
}

// New directional lights light every level (an empty levels list, v14's "every level").
{
  canvas.level = { id: "lvl1" };
  const dirLight = await api.create({});
  check(Array.isArray(dirLight.levels) && dirLight.levels.length === 0 && dir.onAllLevels(dirLight), `a new directional light is on every level (levels ${JSON.stringify(dirLight.levels)})`);
  check(!dir.onAllLevels({ levels: ["lvl1"] }) && dir.onAllLevels({ levels: [] }), "onAllLevels: empty list = every level");
  canvas.level = null;
  lights.delete(dirLight.id);
  canvas.lighting.placeables = canvas.lighting.placeables.filter(l => l.document !== dirLight);
}

// 0.52.3: what tokens see (the reach) is stopped only by walls as tall as the sky. A 12 ft wall's long shadow strip,
// out to the scene's edge, was never seen (Bounce off), though its soft shadow is short.
{
  const { createRequire } = await import("node:module");
  globalThis.ClipperLib ??= createRequire(import.meta.url)("clipper-lib");
  const was = { isSoft: softHooks.isSoft, bulbOf: softHooks.bulbOf, wallBounds: softHooks.wallBounds };
  softHooks.isSoft = () => true;
  softHooks.bulbOf = () => ({ deg: 1 });
  const reachAt = async (top, size) => {
    softHooks.wallBounds = () => ({ bottom: 0, top });
    softHooks.bulbOf = () => ({ deg: size });
    await doc.update({ rotation: (doc.rotation + 360) % 720 === 0 ? 360 : 0 });
    return light.lightSource._penumbraReach;
  };
  doc.flags.penumbra.directional.altitude = 45;
  {
    // 0.52.4: the 12 ft wall's own shadow (240 px long at 45°) isn't lit for the rules; past it is.
    await reachAt(12, 1);
    const holes = light.lightSource._penumbraHoles;
    check(holes?.length === 1 && dir.inLowWallShadow(holes, 500, 600) && !dir.inLowWallShadow(holes, 500, 900) && !dir.inLowWallShadow(holes, 500, 400),
      `a low wall's own short shadow is left out of what counts as lit (${holes?.length})`);
    // 0.52.7: by eye height. 100 px behind the 12 ft wall at 45° (20 px a ft) the shadow is 7 ft tall, 200 px: 2 ft.
    const z = (y, e) => dir.inLowWallShadow(holes, 500, y, e);
    check(z(600, 6) && !z(600, 8) && !z(700, 6) && z(700, 1) && z(600, undefined),
      "eye height: hidden only with its eyes under the shadow's top there (none given: anywhere in it)");
    await reachAt(Infinity, 1);
    check(!light.lightSource._penumbraHoles, "a wall as tall as the sky: no hole (the reach already stops at it)");
  }
  for (const size of [0, 1]) {
    const low = await reachAt(12, size), tall = await reachAt(Infinity, size);
    check(low && inside(low, 500, 900) && inside(low, 500, 520),
      `angular size ${size}: a 12 ft wall leaves the floor behind it seen (its finite shadow is the mask's)`);
    check(tall && !inside(tall, 500, 900), `angular size ${size}: a wall as tall as the sky still stops it`);
  }
  Object.assign(softHooks, was);
}

// 0.53.9: rebuilt with nothing changed (Wall Height rebuilds every light): last time's shapes, no sweep.
{
  let sweeps = 0;
  const base = PointLightSource.prototype._createShapes;
  PointLightSource.prototype._createShapes = function () { sweeps++; return base.call(this); };
  let walls = "w1";
  softHooks.wallsKey = () => walls;
  light.initializeLightSource();
  const first = light.lightSource.shape, s1 = sweeps;
  light.lightSource = undefined; light.initializeLightSource();   // a new source, as v14's rebuild
  const kept = light.lightSource.shape === first && sweeps === s1;
  walls = "w2"; light.lightSource = undefined; light.initializeLightSource();
  const rebuilt = light.lightSource.shape !== first && sweeps === s1 + 1;
  softHooks.wallsKey = null;
  PointLightSource.prototype._createShapes = base;
  check(s1 === 1 && kept && rebuilt, `nothing changed: the shapes kept, no sweep; a wall changed: built again (${s1} ${kept} ${rebuilt})`);
}

const d = api.diagnose(light);
check(d.isDirectionalSource && d.source.segments === 1, "diagnose reports the source and the walls it used");

console.log(fails ? `${fails} FAILED` : "directional mock checks passed");
process.exit(fails ? 1 : 0);
