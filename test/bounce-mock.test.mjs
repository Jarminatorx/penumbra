// Mock-Foundry checks for scripts/bounce.js on the Bounce test scene.
// Run: node test/bounce-mock.test.mjs
// Stand-ins: light sources (initialize → _createShapes → a circle), the
// movement sweep (ray casting), the directional light's lit area (Directional's
// own parallelLitPolygon), hooks and settings.
import { createRequire } from "node:module";
import { L, sceneWalls, raySweep } from "./bounce-geometry.test.mjs";
import * as geo from "../scripts/bounce-geometry.js";
import { softHooks } from "../scripts/shared.js";

const require = createRequire(import.meta.url);
globalThis.ClipperLib = require("clipper-lib");

let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const wait = ms => new Promise(r => setTimeout(r, ms));

// Hooks and settings.
const hooks = {};
globalThis.Hooks = {
  on: (k, f) => (hooks[k] ??= []).push(f), once: (k, f) => (hooks[k] ??= []).push(f),
  call: (k, ...a) => { for (const f of hooks[k] ?? []) f(...a); return true; },
  callAll: (k, ...a) => { for (const f of hooks[k] ?? []) f(...a); return true; }
};
const settings = new Map(), registered = {};
globalThis.game = {
  settings: {
    register: (m, k, cfg) => { registered[k] = cfg; settings.set(k, cfg.default); },
    get: (m, k) => settings.get(k), set: async (m, k, v) => settings.set(k, v)
  },
  i18n: { localize: k => k }, user: { isGM: true }
};
// v14: EDGE_SENSE_TYPES (WALL_SENSE_TYPES is a deprecated alias that warns when read).
const CONST_ = {
  EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20 }, WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
  WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 }
};
let deprecatedReads = 0;
Object.defineProperty(CONST_, "WALL_SENSE_TYPES", { get() { deprecatedReads++; return CONST_.EDGE_SENSE_TYPES; } });
globalThis.CONST = CONST_;

// Light sources: initialize → shapes (a circle of the light's radius) → layers with a shader.
class PointLightSource {
  constructor({ sourceId } = {}) { this.sourceId = sourceId; this.layers = {}; }
  static get _layers() { return {}; }
  initialize(data) {
    this.data = { ...data }; this.x = data.x; this.y = data.y; this.radius = data.dim;
    this._createShapes();
    const shaders = this._configureShaders();
    for (const [k, S] of Object.entries(shaders)) this.layers[k] = { shader: { uniforms: { ...S.defaultUniforms }, constructor: S } };
    for (const l of Object.values(this.layers)) this._updateCommonUniforms(l.shader);
    return this;
  }
  _createShapes() {
    const pts = [];
    for (let i = 0; i < 64; i++) { const t = 2 * Math.PI * i / 64; pts.push(this.x + this.radius * Math.cos(t), this.y + this.radius * Math.sin(t)); }
    this.shape = { points: pts, getBounds: () => null };
  }
  _configureShaders() { return { illumination: Illum, coloration: Illum, background: Illum }; }
  _updateCommonUniforms() {}
  _drawMesh() { return null; }
  add() { canvas.effects.lightSources.set(this.sourceId, this); }
  destroy() { canvas.effects.lightSources.delete(this.sourceId); this.destroyed = true; }
}
class Illum { static _createFragmentShader() { return "uniform float x;\nvoid main() {\n  gl_FragColor = vec4(1.0);\n}\n"; } static get defaultUniforms() { return { x: 0 }; } }

class AmbientLight { initializeLightSource() { this.inits = (this.inits ?? 0) + 1; } }
globalThis.foundry = {
  canvas: { sources: { PointLightSource }, placeables: { AmbientLight } },
  utils: { hasProperty: (o, p) => p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o) !== undefined }
};

// The scene: walls (as the macro builds them), the sun's lit area, the movement sweep.
const g = L.grid.size, W = L.squares[0] * g, H = L.squares[1] * g;
let doorOpen = true;
const walls = () => sceneWalls(L, { doorOpen });
// As Foundry's canvas.edges: senses per edge (open doors pass everything; windows pass light and sight).
const edges = () => new Map(walls().map((w, i) => [`w${i}`, {
  id: `w${i}`, type: "wall", a: { x: w.ax, y: w.ay }, b: { x: w.bx, y: w.by },
  light: w.kind === "window" || w.kind === "open" ? 0 : 20, move: w.kind === "open" ? 0 : 20, _top: w.top
}]));
// Soft Shadows' wall bounds (Wall Height flags): room walls 1000 ft, courtyard 10 ft.
softHooks.wallBounds = edge => ({ bottom: 0, top: edge._top });
const rot = L.sun.rotation * Math.PI / 180;
const travel = { x: -Math.sin(rot), y: Math.cos(rot) };
const toLight = Math.atan2(-travel.y, -travel.x) * 180 / Math.PI;

const sunDoc = { id: "sun", hidden: false, config: { color: "#fff2d0" }, flags: { penumbra: { directional: { altitude: 35 }, bounce: { on: true, strength: 1 } } } };
const sun = Object.assign(new AmbientLight(), { id: "sun", document: sunDoc, isPreview: false, _penumbraDir: { toLight, altitude: L.sun.altitude } });
sun.lightSource = { active: true, data: { elevation: 0 } };
const lamp = Object.assign(new AmbientLight(), { id: "lamp", document: { id: "lamp", flags: {}, config: {} }, isPreview: false });
const layerPreview = { children: [] };

let perception = 0;
globalThis.canvas = {
  ready: true, dimensions: { size: g, distance: L.grid.distance, sceneRect: { x: 0, y: 0, width: W, height: H } },
  scene: { id: "s", background: { src: null } }, level: null,
  get edges() { return edges(); },
  lighting: { placeables: [sun, lamp], preview: layerPreview },
  effects: { lightSources: new Map() },
  perception: { update: () => { perception++; } }
};
globalThis.CONFIG = {
  Canvas: { polygonBackends: { move: { create: (o, cfg) => ({ points: raySweep(o, walls().filter(w => w.kind !== "open"), cfg.radius, 720) }) } } }
};

const bounce = await import("../scripts/bounce.js");
bounce.registerSettings();
check(registered["bounce.enabled"]?.default === false && registered["bounce.enabled"].scope === "world" && registered["bounce.enabled"].requiresReload,
  "world master toggle, off by default (experimental), reloads");
bounce.init();
const api = bounce.ready();

// Shader patch.
const frag = api._test.injectLift("uniform float x;\nvoid main() {\n  if (x > 0.0) { gl_FragColor = vec4(x); }\n  gl_FragColor = vec4(1.0);\n}\n");
check(frag.includes("uniform float bounceLift;") && /gl_FragColor \*= bounceLift;\n}\n$/.test(frag), "shader: output scaled by bounceLift at the end of main()");
check(api._test.injectLift("void main() { fragColor = vec4(1.0); }") === null, "shader: unknown output left alone");
const withUv = api._test.injectLift("varying vec2 vUvs;\nvoid main() {\n  gl_FragColor = vec4(vUvs, 0.0, 1.0);\n}\n");
check(withUv.includes("gl_FragColor *= bounceLift * bounceShade(vUvs);") && withUv.includes("texture2D(bounceSunMask"), "shader: fades where the sun's mask says the sun is");
check(api._test.injectLift("#version 300 es\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }").includes("texture(bounceSunMask"), "shader: GLSL 3 samples with texture()");
check(api._test.injectLift("out vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }").includes("fragColor *= bounceLift;"), "shader: GLSL 3 output");

// Built on canvasReady (throttled).
Hooks.callAll("canvasReady", canvas);
await wait(260);
const srcs = [...canvas.effects.lightSources.values()];
// A, B, D, E: the shade either side of the sun strip; F (courtyard): its shaded band; C: all sun, nothing to lift.
check(srcs.length === 9, `one bounce light per shaded part of each sunny area (${srcs.length})`);
check(srcs.every(s => s.sourceId.startsWith("penumbra.bounce.sun.")), "ids: penumbra.bounce.<light>.<n>");
check(perception > 0, "lighting and vision refreshed");
const lifts = srcs.map(s => s.layers.illumination.shader.uniforms.bounceLift);
check(lifts.every((v, i) => Math.abs(v - srcs[i]._penumbraBounce.lift) < 1e-9 && v > 0 && v < 1), `brightness: bounceLift = its room's lift (${lifts.map(v => v.toFixed(3))})`);
check(srcs.every(s => Math.abs(s.layers.coloration.shader.uniforms.bounceLift - Math.min(1, s._penumbraBounce.lift * 2.5)) < 1e-9), "colour: a stronger share, so the tint shows");
check(srcs.every(s => s.data.attenuation === 0 && s.data.walls === true && s.data.bright === s.data.dim), "flat light, walls on");
// The shape stops at the room.
const inBox = (pts, room) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < room.length; i += 2) { x0 = Math.min(x0, room[i]); x1 = Math.max(x1, room[i]); y0 = Math.min(y0, room[i + 1]); y1 = Math.max(y1, room[i + 1]); }
  for (let i = 0; i < pts.length; i += 2) if (pts[i] < x0 - 1 || pts[i] > x1 + 1 || pts[i + 1] < y0 - 1 || pts[i + 1] > y1 + 1) return false;
  return true;
};
check(srcs.every(s => inBox(s.shape.points, s._penumbraBounce.piece)), "each bounce light's shape is clipped to its shaded part");
check(srcs.every(s => s._penumbraSoftOverrides().darkness === 1), "walls stop bounce lights fully, whatever the shadow darkness");
check(srcs.every(s => s._penumbraSoftSpec({ radius: s.radius }).bulb > 0), "Soft Shadows gets a bulb the size of the sun patch");
check(srcs.every(s => s.constructor.penumbraPotential?.key === "bounce" && s._penumbraPotentialUniforms().uLift === s._penumbraBounce.lift),
  "Soft Shadows' overlay: a bounce light would give only its lift (so it lifts the sun's shadow overlay by that much)");
// Tint: the light's colour (warm) through the floor (none known here: the light's own colour).
const t0 = srcs[0].data.color;
check(t0 === 0xfff2d0, `no floor image: tinted with the light's colour (${t0.toString(16)})`);

// A directional light re-initializing (orbit, move) rebuilds, throttled.
const before = srcs[0];
sun.initializeLightSource(); sun.initializeLightSource(); sun.initializeLightSource();
await wait(260);
const after = [...canvas.effects.lightSources.values()];
check(before.destroyed && after.length === 9 && after[0] !== before, "a re-initialized sun rebuilds its bounce (old lights removed)");

// Dragging the sun: its copy carries on (the light itself is hidden meanwhile).
const copy = Object.assign(new AmbientLight(), { id: "sun", document: sunDoc, isPreview: true, _penumbraDir: { toLight, altitude: L.sun.altitude } });
sun._penumbraDir = null;   // as while core hides it
layerPreview.children.push(copy);
copy.initializeLightSource();
await wait(260);
check(canvas.effects.lightSources.size === 9, `while the sun is dragged, bounce stays (from its copy) (${canvas.effects.lightSources.size})`);
layerPreview.children.length = 0;
sun._penumbraDir = { toLight, altitude: L.sun.altitude };

// Close E's door: a smaller room, a little more lift there.
const eLift = () => [...canvas.effects.lightSources.values()].map(s => s._penumbraBounce).find(b => b.origin.x > 50 * g && b.origin.x < 56 * g)?.lift;
const open = eLift();
doorOpen = false;
Hooks.callAll("updateWall", {}, { ds: 0 });
await wait(260);
check(eLift() > open, `closing the door rebuilds: room E alone lifts a bit more (${open?.toFixed(3)} → ${eLift()?.toFixed(3)})`);
doorOpen = true;

// Bounce off on the light: nothing.
sunDoc.flags.penumbra.bounce.on = false;
Hooks.callAll("updateAmbientLight", sunDoc, { flags: { penumbra: { bounce: { on: false } } } });
await wait(260);
check(canvas.effects.lightSources.size === 0, "Bounce unticked: its lights are gone");
sunDoc.flags.penumbra.bounce.on = true;
api.refresh();
Hooks.callAll("updateWall", {}, { ds: 1 });
api.refresh();
check(canvas.effects.lightSources.size === 9, "api.refresh() builds at once");
const d = api.diagnose();
check(d.lights[0].areas === 6 && d.lights[0].rooms.length === 5 && d.lights[0].rooms.every(r => r.lift > 0 && r.sunShare > 0), `diagnose lists areas with lift and sun share (${JSON.stringify(d.lights[0].rooms.map(r => r.at))})`);
// Toe and strength reach the lift.
sunDoc.flags.penumbra.bounce.toe = 0.3;
api.refresh();
check([...canvas.effects.lightSources.values()].every(s => s._penumbraBounce.lift >= 0.3), "toe: every bounce at least that bright");

// The sun softened (its mask available): one bounce light per area, the whole area, fading by the sun's mask.
const sunMask = { texture: { id: "sunMaskTex" }, rect: new Float32Array([0, 0, W, H]) };
softHooks.maskOf = src => (src === sun.lightSource ? sunMask : null);
sunDoc.flags.penumbra.bounce.toe = 0;
api.refresh();
const faded = [...canvas.effects.lightSources.values()];
check(faded.length === 5, `sun softened: one bounce light per sunny area that has shade (A, B, D, E, F) (${faded.length})`);
const u = faded[0].layers.coloration.shader.uniforms;
check(faded.every(s => s.layers.illumination.shader.uniforms.bounceSunOn === 0 && s.layers.coloration.shader.uniforms.bounceSunOn === 1),
  "brightness lifts the whole area, sun and penumbra included (no dark valley: Foundry takes the brighter); only the colour fades where the sun is");
const r0 = faded[0].radius, x0 = faded[0].data.x - r0, y0 = faded[0].data.y - r0;
check(u.bounceSunOn === 1 && u.bounceSunMask === sunMask.texture && Math.abs(u.bounceSunRect[0] - (0 - x0) / (2 * r0)) < 1e-6 && Math.abs(u.bounceSunRect[2] - W / (2 * r0)) < 1e-6,
  "the sun's mask and its rect (in the bounce light's own uvs) reach the shaders");
check(faded.every(s => inBox(s.shape.points, s._penumbraBounce.room)), "each covers its whole area (the sun patch fades out in the shader)");
sunMask.rect = new Float32Array([100, 0, W, H]);   // the view moved: Soft Shadows redrew the sun's mask elsewhere
api._test.followSun();
check(Math.abs(u.bounceSunRect[0] - (100 - x0) / (2 * r0)) < 1e-6, "follows the sun's mask when it moves (every frame)");
softHooks.maskOf = null;

// Teardown clears.
Hooks.callAll("canvasTearDown", canvas);
check(canvas.effects.lightSources.size === 0, "canvas tear-down removes the bounce lights");

check(deprecatedReads === 0, `no deprecated CONST.WALL_SENSE_TYPES reads (${deprecatedReads})`);
console.log(fails ? `bounce mock: ${fails} FAILED` : `bounce mock: ${passes} passed`);
process.exit(fails ? 1 : 0);
