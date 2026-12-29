const LEVEL = { high: "5", medium: "3", low: "1" };

const circle = (cx, cy, r, k = 48) => Array.from({ length: k }, (_, i) => [cx + r * Math.cos(i / k * 2 * Math.PI), cy + r * Math.sin(i / k * 2 * Math.PI)]).flat();
const vol = (extra = {}) => ({ enabled: true, falloff: "linear", rays: { brightness: 1.6 }, motes: { brightness: 1.2 }, mist: { brightness: 1.2 }, ...extra });
const on = (more = {}) => ({ penumbra: { volumes: vol(), ...more } });
const mistOnly = () => ({ penumbra: { volumes: { enabled: true, falloff: "constant", sourceGlow: 0, rays: { brightness: 0 }, motes: { brightness: 0 }, mist: { brightness: 3, density: 3, scale: 3 } } } });

function greenSquare() {
  const square = new PIXI.Graphics();
  square.beginFill(0x00ff00).drawRect(200, 280, 40, 40).endFill();
  return square;
}

const screenPixel = app => app.renderer.extract.pixels(undefined, new PIXI.Rectangle(220, 300, 1, 1));
const indexOfNamed = (box, name) => box.children.findIndex(c => c.name === name);
const uniformsOf = holder => holder.children[1].children.find(c => c.shader).shader.uniforms;

function standInHooks() {
  const hooks = {};
  globalThis.Hooks = {
    on: (k, f) => (hooks[k] ??= []).push(f),
    once: (k, f) => (hooks[k] ??= []).push(f),
    callAll: (k, ...a) => (hooks[k] ?? []).forEach(f => f(...a))
  };
}

// Foundry's Color.from for hex strings and numbers: rgb in 0–1.
function colorFrom(c) {
  const n = typeof c === "string" ? parseInt(c.replace("#", ""), 16) : Number(c);
  return { valid: Number.isFinite(n), rgb: [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255] };
}

function standInUtils() {
  globalThis.foundry = {
    utils: {
      hasProperty: (o, p) => p.split(".").reduce((x, k) => (x && k in x ? x[k] : undefined), o) !== undefined,
      Color: { from: colorFrom }
    }
  };
}

async function standInGame() {
  // Foundry's own Performance Mode, Medium: Quality "auto" reads it (Quality 3).
  const settings = new Map([["performanceMode", 1]]), registered = {}, keybindings = {};
  // Like Foundry: the module's flat dotted keys resolve by name.
  const lang = await (await fetch("/lang/en.json")).json();
  const { wallProfileStub } = await import("../unit/wall-profile-stub.js");
  globalThis.game = {
    i18n: { localize: k => (typeof lang[k] === "string" ? lang[k] : k) },
    settings: {
      register: (m, k, d) => { registered[k] = d; settings.set(k, d.default); },
      get: (m, k) => settings.get(k),
      set: async (m, k, v) => { settings.set(k, v); registered[k]?.onChange?.(v); },
      settings: { get: key => registered[key.replace(/^penumbra\./, "")] }
    },
    keybindings: { register: (m, k, d) => { keybindings[k] = d; } },
    modules: new Map([["penumbra", { active: true, version: "test", api: {} }], ["wall-profile", wallProfileStub()]]),
    user: { isGM: true }
  };
  const toasts = [];
  globalThis.ui = { notifications: { info: m => toasts.push(m), error: m => toasts.push(m), warn: m => toasts.push(m) } };
  return { registered };
}

function makeStage() {
  const app = new PIXI.Application({ width: 1200, height: 600, backgroundColor: 0x15171c, antialias: false, preserveDrawingBuffer: true });
  document.body.appendChild(app.view);
  const stage = app.stage;
  const iface = new PIXI.Container();
  const floor = new PIXI.Graphics();
  floor.beginFill(0x15171c).drawRect(0, 0, 1200, 600).endFill();
  stage.addChild(floor, iface);
  return { app, stage, iface };
}

// The air's noise drifts with performance.now: comparisons hold the clock so their looks compare like with like.
function holdClock() {
  const real = performance.now.bind(performance), held = real();
  performance.now = () => held;
  return () => { performance.now = real; };
}

function measuringTools(app) {
  const gl = app.renderer.gl;
  // The mean brightness of the square of pixels `reach` around a point.
  const px = (x, y, reach = 30) => {
    const buf = new Uint8Array(4 * (2 * reach) * (2 * reach));
    gl.readPixels(x - reach, 600 - y - reach, 2 * reach, 2 * reach, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let s = 0; for (let i = 0; i < buf.length; i += 4) s += (buf[i] + buf[i + 1] + buf[i + 2]) / 3;
    return s / (buf.length / 4);
  };
  // Each tick one frame (16 ms) on from the ticker's latest time: performance.now() + 16 could land behind a time
  // an earlier tick had already set, and that tick then ran as no frame at all (timing-dependent failures).
  const tick = (n = 1) => { for (let i = 0; i < n; i++) app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); };
  const frame = () => { tick(); app.render(); };
  return { px, tick, frame };
}

async function lightMaker() {
  const { setTypeState, recordLightType } = await import("../../scripts/light/descriptor.js");
  // The two types as far as the descriptor reads them.
  recordLightType({ id: "spot", sizeUnit: "px", beam: ({ target, lamp, geom, cfg }) => ({ target, lamp, frameHeight: geom?.frame.h, inner: geom?.inner, outer: geom?.outer, dropoff: cfg?.dropoff }) });
  recordLightType({ id: "directional", sizeUnit: "deg", direction: state => ({ ...state }) });
  const mkLight = ({ id, x, y, flags, shape, radius = 150, doc: docExtra, light: lightExtra, state = {} }) => {
    const doc = { id, name: id, x, y, rotation: 0, hidden: false, config: { color: "#ffaa55", alpha: 0.6 }, flags, ...docExtra };
    const light = { id, document: doc, lightSource: { active: true, x, y, radius, shape: { points: shape }, _flags: { renderSoftEdges: false } }, ...lightExtra };
    doc.object = light;
    for (const [lightType, typeData] of Object.entries(state)) setTypeState(light, lightType, typeData);
    return light;
  };
  return { mkLight };
}

function sceneLights(mkLight) {
  return [
    mkLight({ id: "point", x: 200, y: 300, flags: on(), shape: circle(200, 300, 150), radius: 150 }),
    mkLight({ id: "off", x: 200, y: 300, flags: { penumbra: { volumes: { enabled: false } } }, shape: circle(200, 300, 150) }),
    mkLight({ id: "plain", x: 200, y: 300, flags: {}, shape: circle(200, 300, 150) }),
    mkLight({ id: "spot", x: 450, y: 80, flags: on({ spot: { role: "source", targetId: "target" } }), shape: circle(700, 400, 90), state: { spot: { target: { x: 700, y: 400 }, geom: { frame: { h: 300 }, inner: 0.25, outer: 0.35 } } } }),
    mkLight({ id: "target", x: 700, y: 400, flags: on({ spot: { role: "target" } }), shape: circle(700, 400, 50) }),
    mkLight({ id: "dir", x: 1000, y: 300, flags: on({ directional: { altitude: 45 } }), shape: [900, 0, 1200, 0, 1200, 600, 900, 600], doc: { rotation: -45 }, state: { directional: { rotation: -45 } } }),
    // A light still on the standalone module's flags: read until migrated.
    mkLight({ id: "legacy", x: 400, y: 520, flags: { "penumbra-volumes": { volume: vol() } }, shape: circle(400, 520, 60), radius: 60 })
  ];
}

function standInCanvas({ app, stage, iface, lights }) {
  globalThis.canvas = {
    ready: true, app, stage, interface: iface,
    dimensions: { size: 100, distance: 5, distancePixels: 20, sceneRect: { x: 0, y: 0, width: 1200, height: 600 } },
    lighting: { placeables: lights, preview: new PIXI.Container() },
    scene: { lights: new Map(lights.map(l => [l.id, l.document])) },
    environment: { darknessLevel: 1 },
    visibility: { tokenVision: false }
  };
}

// A pessimistic <range-picker>: its inner slider's events don't leave it, and
// its own value only commits on release. The tab must still follow the slider.
function defineRangePicker() {
  customElements.define("range-picker", class extends HTMLElement {
    connectedCallback() {
      if (this._r) return;
      const r = this._r = document.createElement("input");
      r.type = "range";
      for (const a of ["min", "max", "step", "value"]) if (this.hasAttribute(a)) r.setAttribute(a, this.getAttribute(a));
      r.addEventListener("input", e => e.stopPropagation());
      r.addEventListener("change", e => { e.stopPropagation(); this._v = r.value; });
      this.append(r);
    }
    get value() { return this._v ?? this.getAttribute("value"); }
    set value(v) { this._v = String(v); if (this._r) this._r.value = String(v); }
  });
}

async function startVolumetrics({ r, registered }) {
  const shared = { ...await import("../../scripts/host/settings/values.js"), ...await import("../../scripts/host/settings/quality.js"), ...await import("../../scripts/host/scene/canvas.js") };
  const V = await import("../../scripts/effects/volumes/index.js");
  const { airColor } = await import("../../scripts/core/light-color.js");
  const { host } = await import("../../scripts/host/index.js");
  (await import("../../scripts/host/settings/general.js")).feature.registerSettings();
  V.feature.registerSettings();
  V.feature.init(host);
  const tab = await import("../../scripts/ui/sections/volumes.js");
  tab.installVolumesTab();
  const running = new Set(["spot", "directional"]);
  for (const id of ["spot", "directional"]) (await import("../../scripts/host/lifecycle/feature.js")).defineFeature({ id, isActive: () => running.has(id) });
  const api = V.feature.ready();
  r.settingKeys = Object.keys(registered);
  r.enabledSetting = { scope: registered["volumes.enabled"].scope, requiresReload: registered["volumes.enabled"].requiresReload };
  r.api = { refresh: typeof api.refresh, getVolume: typeof api.getVolume, active: V.feature.isActive() };
  return { shared, V, airColor, running, api, diag: id => api.diagnose().lights.find(l => l.id === id && l.drawn) };
}

// The air's colour as Foundry treats a light's colour: black or none untinted; Color Intensity tints, never dims.
function airColours({ r, airColor }) {
  const blue = [0, 0.48, 1];
  r.air = { none: airColor(null, 0.5), black: airColor([0, 0, 0], 0.5), blackFull: airColor([0, 0, 0], 1),
    blue05: airColor(blue, 0.5), blue1: airColor(blue, 1), blue025: airColor(blue, 0.25), blue0: airColor(blue, 0) };
}

function layerParts(holder) {
  const c = holder.children[1].children;
  return c.length === 2 ? { n: 2, texture: !!c[0].shader?.uniforms.uAir, motes: c[1].shader.program.fragmentSrc.includes("#define PART_MOTES 1") } : { n: c.length };
}

function firstFrames({ r, app, iface, api, registered, shared }) {
  Hooks.callAll("canvasReady");
  const rootC = iface.children[0];
  for (let i = 0; i < 3; i++) app.ticker.update(performance.now() + i * 500);
  app.render();
  r.ids = api.diagnose().lights.filter(l => l.drawn).map(l => l.id).sort();
  r.masked = rootC.children.map(h => h.children[1].mask === h.children[0]);
  r.defaultQuality = { setting: registered["general.quality"].default, level: shared.qualityLevel(), layers: rootC.children.map(layerParts) };
  return { rootC };
}

// Inside each light, and a dark spot outside every mask.
function litAndDark({ r, px }) {
  const bg = px(600, 560);
  const pointV = px(230, 300), spotV = px(640, 330), dirV = px(1050, 300);
  Object.assign(r, { bg, pointV, spotV, dirV });
}

// Walls stop a spotlight's beam in the air (Foundry's edges; heights unknown here: full height).
function wallAcrossBeam({ r, api, px, frame }) {
  globalThis.CONST ??= { EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 } };
  const nearLamp = () => px(495, 150, 12);
  const wall = light => new Map([["wall.w1", { id: "wall.w1", type: "wall", light, a: { x: 395, y: 319 }, b: { x: 695, y: 91 } }]]);
  const releaseClock = holdClock();
  api.refresh(); frame();
  const before = { far: px(640, 330), near: nearLamp() };
  canvas.edges = wall(20);
  api.refresh(); frame();
  const walled = { far: px(640, 330), near: nearLamp(), walls: api.diagnose().lights.find(l => l.id === "spot").beamWalls };
  canvas.edges = wall(0);
  api.refresh(); frame();
  const open = px(640, 330);
  releaseClock();
  delete canvas.edges;
  api.refresh(); frame();
  r.wall = { before, walled, open };
}

// With token vision, volumes show within the tokens' lines of sight (not only where the floor is lit).
function tokenVision({ r, app, px, frame }) {
  canvas.visibility.tokenVision = true;
  canvas.effects = { visionSources: new Map([["t", { active: true, los: { points: [0, 0, 400, 0, 400, 600, 0, 600] }, shape: { points: [0, 0, 50, 0, 50, 50, 0, 50] } }]]) };
  Hooks.callAll("sightRefresh"); frame();
  const seen = { point: px(230, 300), spot: px(640, 330) };
  canvas.effects.visionSources = new Map();
  Hooks.callAll("sightRefresh"); app.render();
  const gmNone = px(230, 300);
  game.user.isGM = false;
  Hooks.callAll("sightRefresh"); app.render();
  const blind = px(230, 300);
  game.user.isGM = true;
  canvas.visibility.tokenVision = false; delete canvas.effects;
  Hooks.callAll("sightRefresh"); frame();
  const back = px(640, 330);
  r.vision = { seen, blind, gmNone, back };
}

// A token's art drawn after the Volumetrics layer (in its parent): the layer moves after it, so the air
// is over the token; a token layer before it leaves it where it is.
function tokenMeshAfterAir({ r, app, iface, api, frame }) {
  const tokensLayer = new PIXI.Container(); tokensLayer.name = "TokenLayer";
  const tok = greenSquare();
  tokensLayer.addChild(tok);
  iface.addChild(tokensLayer);
  canvas.tokens = { placeables: [{ mesh: tok }] };
  Hooks.callAll("createToken");
  frame();
  const order = api.diagnose().order;
  const rootAt = indexOfNamed(iface, "penumbra-volumes");
  const green = screenPixel(app);
  r.tokenMesh = { moved: order.moved, after: order.after, rootAt, layerAt: iface.children.indexOf(tokensLayer), green: green[0] };
  tokensLayer.destroy({ children: true }); delete canvas.tokens;
}

// Foundry's token layer in the interface group (it draws token parts over the art): the air goes after it.
function tokenLayerInInterface({ r, app, iface, api, frame }) {
  const layer = new PIXI.Container(); layer.name = "TokenLayer";
  layer.addChild(greenSquare()); layer.placeables = [{ mesh: null }];
  iface.addChild(layer);
  canvas.tokens = layer;
  Hooks.callAll("drawToken");
  frame();
  const order = api.diagnose().order;
  const rootAt = indexOfNamed(iface, "penumbra-volumes");
  const sightAt = indexOfNamed(iface, "penumbra-volumes-sight");
  const p = screenPixel(app);
  r.tokenLayer = { after: order.after, rootAt, layerAt: iface.children.indexOf(layer), sightAt, red: p[0] };
  iface.removeChild(layer); layer.destroy({ children: true }); delete canvas.tokens;
}

// Black tokens, so a pixel over one is the air alone.
function tokenMaker({ app, stage }) {
  const white = new PIXI.Graphics(); white.beginFill(0xffffff).drawRect(0, 0, 4, 4).endFill();
  const tex = app.renderer.generateTexture(white);
  const mk = (x, y, elevation) => {
    const m = new PIXI.Sprite(tex); m.tint = 0x000000; m.width = m.height = 40; m.position.set(x - 20, y - 20);
    stage.addChildAt(m, 1);
    return { mesh: m, center: { x, y }, document: { elevation, height: 1 }, visible: true };
  };
  return { mk, tex };
}

// Over a token the air is lessened by its silhouette: 15% of a token in the air shows through; a token
// above a spotlight's beam has none of it.
function tokensInAir(t) {
  const { r, app, stage, px, tick } = t;
  const { mk, tex } = tokenMaker(t);
  const releaseClock = holdClock();
  const air = (x, y) => { tick(3); app.render(); return px(x, y, 6); };
  const tp = mk(230, 300, 0), ts = mk(640, 330, 0);
  const full = { point: air(230, 300), spot: air(640, 330) };
  canvas.tokens = { placeables: [tp, ts] };
  const inAir = { point: air(230, 300), spot: air(640, 330) };
  ts.document.elevation = 200;
  const over = air(640, 330);
  delete canvas.tokens;
  const back = air(640, 330);
  for (const token of [tp, ts]) stage.removeChild(token.mesh);
  releaseClock();
  r.tokenAir = { full, inAir, over, back };
  // A white token in the air is lit by it (brighter than the air over a black one).
  const tw = mk(230, 300, 0); tw.mesh.tint = 0xffffff;
  canvas.tokens = { placeables: [tw] };
  const litW = air(230, 300);
  delete canvas.tokens; stage.removeChild(tw.mesh);
  tokenEdges(t, tw);
  r.tokenLit = { litW, black: inAir.point };
  tex.destroy(true);
}

// The air alone over a white token's left edge (its art stays off the stage) at the default, reduced quality: how many
// pixels the air takes to get from the token to the open air. And over art that is almost clear, which should add almost nothing.
function tokenEdges({ r, app, tick }, tw) {
  const releaseClock = holdClock();
  const row = () => { tick(3); app.render(); const p = app.renderer.extract.pixels(undefined, new PIXI.Rectangle(200, 300, 20, 1)); return Array.from({ length: 20 }, (_, i) => p[i * 4]); };
  const open = row();
  canvas.tokens = { placeables: [tw] };
  const token = row();
  const faintArt = new PIXI.Graphics().beginFill(0xffffff, 0.06).drawRect(0, 0, 4, 4).endFill();
  const keep = tw.mesh.texture, faintTex = tw.mesh.texture = app.renderer.generateTexture(faintArt);
  tw.mesh.width = tw.mesh.height = 40;
  const faint = row();
  tw.mesh.texture = keep;
  delete canvas.tokens;
  releaseClock();
  const inside = token[19] - open[19];
  const between = token.filter((v, i) => { const share = (v - open[i]) / inside; return share > 0.1 && share < 0.9; }).length;
  r.tokenEdge = { inside, between, faint: (faint[17] - open[17]) / inside };
  faintTex.destroy(true);
}

// Under a beam (it passes over the token's head): the air over it; in it: the same; above it: none.
async function beamOverToken({ r, shared }) {
  const e = { beam: { inner: 0.2, outer: 0.3, axis: [0, 0, -1], h: 400 }, floorZ: 0, origin: [0, 0] };
  const ppu = shared.pxPerUnit();
  const geo = await import("../../scripts/core/volume-geometry.js");
  const lampFt = 400 / ppu;
  const under = geo.beamOver(e, 60, 0, lampFt * 0.3, ppu), aside = geo.beamOver(e, 400, 0, lampFt * 0.3, ppu), inside = geo.beamCoverage(e, 0, 0, 0, lampFt * 0.3, ppu);
  r.beamOver = { under, aside, inside };
}

// The token art drawn into a texture (a group not rendered in place) that a sprite later in the interface shows:
// the layer goes after that sprite.
function artThroughRenderTexture({ r, stage, iface, api, tick }) {
  const group = new PIXI.Container(); group.name = "PrimaryLike"; group.renderable = false;
  const tok = greenSquare();
  group.addChild(tok);
  group.renderTexture = PIXI.RenderTexture.create({ width: 1200, height: 600 });
  stage.addChildAt(group, 0);
  const show = new PIXI.Sprite(group.renderTexture); show.name = "ShowsPrimary";
  iface.addChild(show);
  canvas.tokens = { placeables: [{ mesh: tok }] };
  Hooks.callAll("createToken");
  tick();
  const order = api.diagnose().order;
  const rootAt = indexOfNamed(iface, "penumbra-volumes");
  r.renderTexture = { moved: order.moved, after: order.after, rootAt, showAt: iface.children.indexOf(show), stage: api.diagnose().stage };
  iface.removeChild(show); show.destroy(); stage.removeChild(group); group.renderTexture.destroy(true); group.destroy({ children: true }); delete canvas.tokens;
}

// Foundry's vision parts (canvas.visibility.vision): the air shows within the sight lines whether lit or not,
// and not where another module cut the vision (a strip behind a low wall drawn black into `light`).
function sightAsFoundryDraws({ r, app, api, px, tick }) {
  const host = new PIXI.Container(), vision = new PIXI.Container(), light = new PIXI.Container();
  const losMask = new PIXI.Graphics(); losMask.beginFill(0xffffff).drawRect(0, 0, 10, 10).endFill();   // Foundry's own (screen-space here): replaced while drawn
  light.mask = losMask;
  const strip = new PIXI.Graphics(); strip.beginFill(0x000000).drawRect(150, 250, 100, 100).endFill();
  light.addChild(strip);
  vision.light = light; vision.addChild(light); host.addChild(vision);
  canvas.dimensions.rect = { x: 0, y: 0, width: 1200, height: 600 };
  canvas.visibility = { tokenVision: true, vision };
  canvas.effects = { visionSources: new Map([["t", { active: true, los: { points: [0, 0, 400, 0, 400, 600, 0, 600] } }]]) };
  Hooks.callAll("sightRefresh"); tick(2); app.render();
  const seen = { open: px(100, 300, 8), strip: px(200, 300, 8), outside: px(640, 330, 8), tex: api.diagnose().sightTexture };
  const restored = light.mask === losMask && light.children.length === 1;
  canvas.visibility = { tokenVision: false }; delete canvas.effects; delete canvas.dimensions.rect;
  Hooks.callAll("sightRefresh"); tick(2); app.render();
  const back = px(200, 300, 8);
  r.sight = { seen, restored, back };
}

// Spotlights and Directional not running: those lights are drawn as point lights.
function typesNotRunning({ r, api, running }) {
  running.clear();
  api.refresh();
  r.lightTypes = api.diagnose().lights.filter(l => l.drawn).map(l => l.lightType);
  running.add("spot").add("directional");
  api.refresh();
}

const isLookUnderTest = u => u.uLightType === 0 && Math.abs(u.uRays[0] - 2) < 1e-6;

// A light's look as the shader gets it.
function shaderLooks({ r, lights, rootC, tick }) {
  const plain = lights[2].document;
  const lookOf = look => {
    plain.flags = { penumbra: { volumes: { enabled: true, useDefaults: false, rays: { brightness: 2, density: 2.5 }, motes: { scale: 6 }, sourceBlur: 1.5, ...look } } };
    Hooks.callAll("updateAmbientLight", plain, { flags: plain.flags }, {});
    tick();
    return rootC.children.map(uniformsOf).find(isLookUnderTest);
  };
  // An element too faint to see is sent as 0 (its noise is skipped).
  const fu = lookOf({ mist: { brightness: 0.005 } });
  r.invisible = fu ? { mist0: fu.uMist[0] } : null;
  const pu = lookOf({ mist: { brightness: 1.5 } });
  r.shaderLook = pu ? { blur: pu.uBlur, raysDensity: pu.uRays[1], motesScale: pu.uMotes[2] } : null;
  const tu = lookOf({ mist: { brightness: 1.5, tint: "#0000ff" } });
  r.mistTint = tu ? { mist: [...tu.uTintF].join(), raysAlpha: tu.uTintR[3] } : null;
  plain.flags = {};
  Hooks.callAll("updateAmbientLight", plain, { flags: {} }, {});
  tick();
}

// A drag clone with no light of its own: drawn as a proxy, the saved light's shape moved to the clone.
function dragWithoutPreviewLight({ r, lights, tick, diag }) {
  const point = lights[0];
  const ghost = Object.assign(new PIXI.Container(), { document: { ...point.document, x: 260, y: 330 }, isPreview: true, _original: point, lightSource: null });
  canvas.lighting.preview.addChild(ghost);
  Hooks.callAll("refreshAmbientLight", ghost);
  tick();
  r.proxy = diag("point");
  canvas.lighting.preview.removeChildren(); Hooks.callAll("destroyAmbientLight", ghost); tick();
  r.proxyGone = diag("point");
}

// Foundry's mesher for a rectangle [x0, y0, x1, y0, x1, y1, x0, y1]: depth 0 on its outline, 1 at `offset` inside.
function standInMesher() {
  foundry.canvas = { geometry: { PolygonMesher: class {
    constructor(points, { offset }) { Object.assign(this, { points, o: -offset }); }
    triangulate(g) {
      const [x0, y0, x1, , , y1] = this.points, o = this.o;
      g.getBuffer("aVertexPosition").update(new Float32Array([...this.points, x0 + o, y0 + o, x1 - o, y0 + o, x1 - o, y1 - o, x0 + o, y1 - o]));
      g.getBuffer("aDepthValue").update(new Float32Array([0, 0, 0, 0, 1, 1, 1, 1]));
      g.getIndex().update(new Uint16Array([0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7]));
      return g;
    }
  } } };
}

// Foundry's soft edge: the air fades over the same width as the light.
async function softEdges({ r, lights, mkLight, api, px, frame }) {
  standInMesher();
  class SoftSource { static EDGE_OFFSET = -8; }
  const boxed = mkLight({ id: "boxed", x: 100, y: 300, flags: mistOnly(), shape: [-60, 220, 180, 220, 180, 380, -60, 380], radius: 400 });
  boxed.lightSource = Object.assign(new SoftSource(), boxed.lightSource);
  canvas.dimensions.sceneRect = { x: 40, y: 0, width: 1160, height: 600 };
  const saved = [...lights];
  lights.splice(0, lights.length, boxed);
  const releaseClock = holdClock();
  const look = soft => {
    boxed.lightSource._flags.renderSoftEdges = soft;
    api.refresh(); frame();
    const back = px(300, 500, 1);
    return { rim: px(178, 300, 1) - back, middle: px(175, 300, 1) - back, within: px(160, 300, 1) - back, past: px(184, 300, 1) - back, offScene: px(20, 300, 1) - back };
  };
  r.softEdge = {};
  for (const q of ["high", "medium"]) {
    await game.settings.set("penumbra", "general.quality", LEVEL[q]);
    r.softEdge[q] = { hard: look(false), soft: look(true), hardAgain: look(false) };
  }
  releaseClock();
  canvas.dimensions.sceneRect = { x: 0, y: 0, width: 1200, height: 600 };
  lights.splice(0, lights.length, ...saved);
}

// The left half of a circle, its straight side the wall's line.
function halfCircle() {
  const half = [];
  for (let i = 0; i <= 32; i++) { const a = Math.PI / 2 + Math.PI * i / 32; half.push(480 + 90 * Math.cos(a), 300 + 90 * Math.sin(a)); }
  return half;
}

// A light cut by a straight wall stays sharp at every Quality level.
async function qualityLevels({ r, app, lights, mkLight, px, tick, diag }) {
  lights.splice(0, lights.length, ...lights.filter(l => l.id !== "legacy"));
  const wallLight = mkLight({ id: "wall", x: 440, y: 300, flags: mistOnly(), shape: halfCircle(), radius: 90 });
  // Alone, so nothing else overlaps the wall line.
  const saved = [...lights];
  lights.splice(0, lights.length, wallLight);
  const edge = () => { app.render(); return { inside: px(477, 300, 1), outside: px(483, 300, 1), bg: px(360, 420, 1) }; };
  r.levels = {};
  for (const q of ["high", "medium", "low"]) {
    await game.settings.set("penumbra", "general.quality", LEVEL[q]);
    tick(2);
    r.levels[q] = { edge: edge(), texture: diag("wall").texture };
  }
  lights.splice(0, lights.length, ...saved);
  await game.settings.set("penumbra", "general.quality", "auto");
  tick(2);
}

// The view rect follows a pan at once (stage position / scale / pivot), not a frame late (worldTransform).
function viewRectNow({ r, app, stage, V }) {
  const keep = { px: stage.pivot.x, py: stage.pivot.y, sx: stage.scale.x, sy: stage.scale.y, x: stage.position.x, y: stage.position.y };
  stage.pivot.set(keep.px + 300, keep.py + 100); stage.scale.set(2, 2);   // panned and zoomed, not rendered yet
  const vr = V._test.viewRect(), scr = app.renderer.screen;
  const want = [keep.px + 300 - keep.x / 2, keep.py + 100 - keep.y / 2, scr.width / 2, scr.height / 2];
  r.viewRect = { vr, want };
  stage.pivot.set(keep.px, keep.py); stage.scale.set(keep.sx, keep.sy);
}

function tearDown({ r, iface, V }) {
  const held = [...V._test.entries()].map(([, e]) => e.rt).filter(Boolean);
  const scenewide = V._test.sceneTargets().filter(Boolean);
  r.targets = { entries: held.length, scenewide: scenewide.length, steps: held.every(target => target.width % 16 === 0 && target.height % 16 === 0), res: held.every(target => target.resolution === 1) };
  Hooks.callAll("canvasTearDown");
  r.targets.destroyed = [...held, ...scenewide].every(target => target.destroyed === true);
  r.tearDown = iface.children.length;
}

// Each script is imported only after the stand-ins it reads exist.
async function setUp() {
  const t = { r: {} };
  standInHooks();
  standInUtils();
  Object.assign(t, await standInGame(), makeStage());
  Object.assign(t, measuringTools(t.app), await lightMaker());
  t.lights = sceneLights(t.mkLight);
  standInCanvas(t);
  defineRangePicker();
  Object.assign(t, await startVolumetrics(t));
  return t;
}

export async function run() {
  const t = await setUp();
  airColours(t);
  Object.assign(t, firstFrames(t));
  litAndDark(t);
  wallAcrossBeam(t);
  tokenVision(t);
  tokenMeshAfterAir(t);
  tokenLayerInInterface(t);
  tokensInAir(t);
  await beamOverToken(t);
  artThroughRenderTexture(t);
  sightAsFoundryDraws(t);
  typesNotRunning(t);
  shaderLooks(t);
  dragWithoutPreviewLight(t);
  await softEdges(t);
  await qualityLevels(t);
  viewRectNow(t);
  const dataUrl = t.app.view.toDataURL("image/png");
  tearDown(t);
  return { r: t.r, dataUrl };
}
