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

const sunDoc = { id: "sun", documentName: "AmbientLight", hidden: false, config: { color: "#fff2d0" }, flags: { penumbra: { directional: { altitude: 35 }, bounce: { on: true, strength: 1 } } } };
const sun = Object.assign(new AmbientLight(), { id: "sun", document: sunDoc, isPreview: false, _penumbraDir: { toLight, altitude: L.sun.altitude } });
sun.lightSource = { sourceId: "AmbientLight.sun", object: sun, active: true, data: { elevation: 0 } };
const layerPreview = { children: [] };
// A lamp (point light) in room A, off to the side of the sun strip; its lit area: a sweep that light walls stop.
const lightWalls = () => walls().filter(w => w.kind === "wall" || w.kind === "door");
const lampDoc = { id: "lamp", documentName: "AmbientLight", hidden: false, config: { color: "#ffaa55" }, flags: { penumbra: { bounce: { on: false } } } };
const lamp = Object.assign(new AmbientLight(), { id: "lamp", document: lampDoc, isPreview: false });
const lampAt = (x, y) => { lamp.lightSource = { sourceId: "AmbientLight.lamp", object: lamp, active: true, data: { x, y, bright: 150, dim: 300 }, shape: { points: raySweep({ x, y }, lightWalls(), 300, 360) } }; };
lampAt(3 * g, 5 * g);

let perception = 0;
globalThis.canvas = {
  ready: true, dimensions: { size: g, distance: L.grid.distance, sceneRect: { x: 0, y: 0, width: W, height: H } },
  scene: { id: "s", background: { src: null } }, level: null,
  get edges() { return edges(); },
  lighting: { placeables: [sun, lamp], preview: layerPreview },
  app: { ticker: { add() {}, remove() {} } },
  effects: { lightSources: new Map([["AmbientLight.sun", sun.lightSource]]) },
  perception: { update: () => { perception++; } }
};
globalThis.CONFIG = {
  Canvas: { polygonBackends: { move: { create: (o, cfg) => ({ points: raySweep(o, walls().filter(w => w.kind !== "open"), cfg.radius, 720) }) } } }
};

// Scene#background is a deprecated shim in v14 (it warns): Bounce must never read it.
let sceneBackgroundReads = 0;
Object.defineProperty(canvas.scene, "background", { get() { sceneBackgroundReads++; return { src: null }; } });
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
check(withUv.includes("gl_FragColor *= bounceFactor(vUvs);") && withUv.includes("texture2D(bounceSunMask") && withUv.includes("bounceNearSun"), "shader: lift × form, a halo near the sun patch, shared with the sun's colour (from its mask)");
check(withUv.includes("uniform vec4 bounceWalls[24];") && withUv.includes("uniform vec4 bouncePatches[4];"), "shader: wall and patch uniform arrays");
check(api._test.injectLift("#version 300 es\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }").includes("texture(bounceSunMask"), "shader: GLSL 3 samples with texture()");
check(api._test.injectLift("out vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }").includes("fragColor *= bounceLift;"), "shader: GLSL 3 output");

const ours = () => [...canvas.effects.lightSources.values()].filter(s => String(s.sourceId).startsWith("penumbra.bounce."));

// Built on canvasReady (throttled).
Hooks.callAll("canvasReady", canvas);
await wait(400);
const srcs = ours();
// A, B, D, E: the shade either side of the sun strip; F (courtyard): its shaded band; C: all sun, nothing to lift.
check(srcs.length === 9, `sun not softened: one bounce light per shaded part of each sunny area (${srcs.length})`);
check(srcs.every(s => s.sourceId.startsWith("penumbra.bounce.part.AmbientLight.sun.")), `ids: penumbra.bounce.part.<light>.<n> (${srcs[0]?.sourceId})`);
check(perception > 0, "lighting and vision refreshed");
const lifts = srcs.map(s => s.layers.illumination.shader.uniforms.bounceLift);
const drawn = s => s._penumbraBounce.lift * s._penumbraBounce.cap;
check(srcs.every(s => s._penumbraBounce.cap === geo.FORM.capBright), "the sun's bounce: capped at the bright share of full light");
check(lifts.every((v, i) => Math.abs(v - drawn(srcs[i])) < 1e-9 && v > 0 && v <= geo.FORM.capBright), `brightness: bounceLift = its room's lift × the cap, never past it (${lifts.map(v => v.toFixed(3))})`);
check(srcs.every(s => Math.abs(s.layers.coloration.shader.uniforms.bounceLift - drawn(s) * s._penumbraBounce.alpha) < 1e-9 && s._penumbraBounce.alpha === 0.5),
  "colour: the drawn lift at the light's own colour intensity (no boost: it washed rooms out)");
check(srcs.every(s => Math.abs(s.layers.illumination.shader.uniforms.bounceFormReach[2] - geo.FORM.capBright) < 1e-6), "the shader's form is capped at the same share");
check(srcs.every(s => s.data.attenuation === 0 && s.data.walls === false && s.data.bright === s.data.dim), "flat light, no wall sweep (diffuse: it fills its area)");
// The shape stops at the room.
const inBox = (pts, room) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < room.length; i += 2) { x0 = Math.min(x0, room[i]); x1 = Math.max(x1, room[i]); y0 = Math.min(y0, room[i + 1]); y1 = Math.max(y1, room[i + 1]); }
  for (let i = 0; i < pts.length; i += 2) if (pts[i] < x0 - 1 || pts[i] > x1 + 1 || pts[i + 1] < y0 - 1 || pts[i + 1] > y1 + 1) return false;
  return true;
};
check(srcs.every(s => inBox(s.shape.points, s._penumbraBounce.piece)), "each bounce light's shape is clipped to its shaded part");
check(srcs.every(s => s.constructor.penumbraLiftOnly === true && Math.abs(s._penumbraLift() - drawn(s)) < 1e-9),
  "Soft Shadows' overlay: a bounce light gives only its lift (so it lifts the sun's shadow overlay by that much)");
check(srcs.every(s => s._penumbraFeeds().length === 1 && s._penumbraFeeds()[0] === sun.lightSource), "each bounce light knows the lights it bounces (their shadow covers its area evenly)");
check(srcs.every(s => typeof s._penumbraSoftSpec !== "function" && !s.constructor.penumbraFinishesShapes), "no Soft Shadows mask of its own (walls moving cost it nothing)");
const t0 = srcs[0].data.color;
check(t0 === 0xfff2d0, `no floor image: tinted with the light's colour (${t0.toString(16)})`);

// A directional light re-initializing (orbit, move) rebuilds, throttled.
const before = srcs[0];
sun.initializeLightSource(); sun.initializeLightSource(); sun.initializeLightSource();
await wait(400);
check(!before.destroyed && ours().length === 9 && ours().includes(before), "a re-initialized sun that didn't move: plans again, keeps its shaded parts (same shapes)");

// Dragging the sun: its copy carries on (the light itself is hidden meanwhile).
const copy = Object.assign(new AmbientLight(), { id: "sun", document: sunDoc, isPreview: true, _penumbraDir: { toLight, altitude: L.sun.altitude } });
copy.lightSource = { sourceId: "AmbientLight.sun.preview", object: copy, active: true, data: {} };
sun._penumbraDir = null;   // as while core hides it
canvas.effects.lightSources.set(copy.lightSource.sourceId, copy.lightSource);
copy.initializeLightSource();
await wait(400);
check(ours().length === 9, `while the sun is dragged, bounce stays (from its copy) (${ours().length})`);
canvas.effects.lightSources.delete(copy.lightSource.sourceId);
sun._penumbraDir = { toLight, altitude: L.sun.altitude };

// Close E's door: a smaller room, a little more lift there.
const eLift = () => ours().map(s => s._penumbraBounce).find(b => b.origin.x > 50 * g && b.origin.x < 56 * g)?.lift;
const open = eLift();
doorOpen = false;
Hooks.callAll("updateWall", {}, { ds: 0 });
await wait(700);
check(eLift() > open, `closing the door rebuilds: room E alone lifts a bit more (${open?.toFixed(3)} → ${eLift()?.toFixed(3)})`);
doorOpen = true;
// Slow Doors' hook: while a door slides the bounce lights stay as they are (no rebuild every frame);
// once the walls have been still for a moment, the areas are worked out again.
{
  const before = new Set(ours());
  const regionsObj = api._test.state.regions;
  for (let i = 0; i < 6; i++) { Hooks.callAll("slowDoors.edgesChanged"); await wait(60); }
  check(ours().length === before.size && ours().every(s => before.has(s)) && api._test.state.regions === regionsObj,
    "a door sliding: the same bounce lights and areas while it moves (no rebuild every frame)");
  await wait(700);
  check(api._test.state.regions !== regionsObj, "…and the areas are worked out again once the walls are still");
  { const keptN = ours().filter(s => before.has(s)).length;
    check(keptN > 0 && keptN < before.size, `…replacing only the lights of the areas the door changed (kept ${keptN} of ${before.size})`); }
}
// Any module moving edges in place (no hook): Soft Shadows notices the edge moving, and bounce waits the same way.
{
  let movedAt = performance.now();
  softHooks.edgesMovedAt = () => movedAt;
  const regionsObj = api._test.state.regions;
  for (let i = 0; i < 6; i++) { movedAt = performance.now(); sun.initializeLightSource(); await wait(60); }
  check(api._test.state.regions === regionsObj, "edges moving (seen by Soft Shadows): no planning while they move");
  await wait(700);
  check(api._test.state.regions !== regionsObj, "…planned again once they've been still for a moment");
  softHooks.edgesMovedAt = null;
}

// Bounce off on the light: nothing.
sunDoc.flags.penumbra.bounce.on = false;
Hooks.callAll("updateAmbientLight", sunDoc, { flags: { penumbra: { bounce: { on: false } } } });
await wait(400);
check(ours().length === 0, "Bounce unticked: its lights are gone");
sunDoc.flags.penumbra.bounce.on = true;
api.refresh();
check(ours().length === 9, "api.refresh() builds at once");
let d = api.diagnose();
check(d.lights.length === 1 && d.lights[0].areas === 6 && d.areas.length === 9 && d.areas.every(r => r.lift > 0 && r.sunShare > 0), `diagnose: lights, areas with lift and sun share (${d.areas.length})`);
// A light's own look only counts with Override ticked.
sunDoc.flags.penumbra.bounce.toe = 0.9;
api.refresh();
check(ours().some(s => s._penumbraBounce.lift < 0.9), "a light's own toe without Override: ignored (the scene's / world's look)");
sunDoc.flags.penumbra.bounce.override = true;
api.refresh();
check(ours().every(s => s._penumbraBounce.lift >= 0.9), "with Override: the light's own toe (every bounce at least that bright)");
sunDoc.flags.penumbra.bounce.toe = null;   // back to the scene's / world's
check(bounce.bounceFlags(sunDoc).toe === geo.DEFAULTS.toe, "a value an overriding light doesn't set comes from the world's default");
sunDoc.flags.penumbra.bounce.override = false;

// World → scene → light: which kinds bounce, and the look.
const plainSun = { ...sunDoc, flags: { penumbra: { directional: { altitude: 35 } } } };
const plainLamp = { ...lampDoc, flags: {} };
check(bounce.bounceFlags(plainSun).on === true && bounce.bounceFlags(plainLamp).on === false, "world defaults: directional lights bounce, point lights don't");
check(bounce.bounceFlags({ ...plainLamp, flags: { penumbra: { bounce: { mode: "on" } } } }).on === true
  && bounce.bounceFlags({ ...plainSun, flags: { penumbra: { directional: { altitude: 35 }, bounce: { mode: "off" } } } }).on === false, "a light's On / Off beats the default");
canvas.scene.flags = { penumbra: { bounce: { point: "on", directional: "off", strength: 0.4, toe: "" } } };
check(bounce.bounceFlags(plainLamp).on === true && bounce.bounceFlags(plainSun).on === false, "scene: kinds switched on / off in this scene");
check(bounce.bounceFlags(plainLamp).strength === 0.4 && bounce.bounceFlags(plainLamp).toe === geo.DEFAULTS.toe, "scene look: a value it sets wins, a blank one is the world's");
await game.settings.set("penumbra", "bounce.toe", 0.2);
check(bounce.bounceFlags(plainLamp).toe === 0.2, "world look: used where the scene is blank");
await game.settings.set("penumbra", "bounce.toe", geo.DEFAULTS.toe);
canvas.scene.flags = {};

// Form: each bounce light knows its area's walls and where light lands, in its own uvs.
{
  const src = ours()[0];
  const u = src.layers.illumination.shader.uniforms;
  check(u.bounceWallCount >= 4 && u.bounceWallCount <= geo.MAX_WALLS,
    `form: the area's walls reach the shader (${u.bounceWallCount} walls)`);
  check(u.bouncePatchCount >= 1 && u.bouncePatches[3] === 1 && u.bounceFormReach[0] > 0 && u.bounceFormReach[1] > u.bounceFormReach[0],
    `form: patches (the strongest weight 1) and reaches (${u.bouncePatchCount} patches, reach ${[...u.bounceFormReach].map(v => v.toFixed(3))})`);
}

// The sun softened (its mask available): one bounce light per area, the whole area, fading by the sun's mask.
const sunMask = { texture: { id: "sunMaskTex" }, rect: new Float32Array([0, 0, W, H]) };
softHooks.maskOf = src => (src === sun.lightSource ? sunMask : null);
api.refresh();
const faded = ours();
check(faded.length === 5, `sun softened: one bounce light per sunny area that has shade (A, B, D, E, F) (${faded.length})`);
const u = faded[0].layers.coloration.shader.uniforms;
check(faded.every(s => s.layers.illumination.shader.uniforms.bounceHalo > 0 && s.layers.coloration.shader.uniforms.bounceHalo === 0
  && s.layers.illumination.shader.uniforms.bounceHaloR > 0 && s.layers.coloration.shader.uniforms.bounceSunAlpha === 0.5),
  "a halo round the sun patch in the brightness (from its mask), not the colour; the colour shares with the sun's");
check(faded.every(s => { const b = s.layers.background.shader.uniforms, i = s.layers.illumination.shader.uniforms; return b.bounceSunOn === 0 && b.bounceLift === i.bounceLift && b.bounceHalo === i.bounceHalo; }),
  "the background layer (brightest light wins, like the brightness): its full lift and the halo, no share with the sun (that left a dark band)");
check(faded.every(s => s.layers.illumination.shader.uniforms.bounceSunOn === 0 && s.layers.coloration.shader.uniforms.bounceSunOn === 0),
  "the whole area lifted, sun and penumbra included; no layer fades by the sun (the colour share left a dark border)");
const r0 = faded[0].radius, x0 = faded[0].data.x - r0, y0 = faded[0].data.y - r0;
check(u.bounceSunMask === sunMask.texture && Math.abs(u.bounceSunRect[0] - (0 - x0) / (2 * r0)) < 1e-6 && Math.abs(u.bounceSunRect[2] - W / (2 * r0)) < 1e-6,
  "the sun's mask and its rect (in the bounce light's own uvs) reach the shaders (for the halo)");
check(faded.every(s => inBox(s.shape.points, s._penumbraBounce.room)), "each covers its whole area");
sunMask.rect = new Float32Array([100, 0, W, H]);
api._test.followSun();
check(Math.abs(u.bounceSunRect[0] - (100 - x0) / (2 * r0)) < 1e-6, "follows the sun's mask when it moves (every frame)");
// The sun moving a little (same areas): the same bounce lights, new numbers only.
const keep = new Set(faded);
sun.initializeLightSource();
await wait(400);
check(ours().length === 5 && ours().every(s => keep.has(s)), "same areas: the same bounce lights are kept (no new sweeps or shadows), only their numbers change");

// A lamp in room A, Bounce on: merged with the sun's bounce there into ONE light.
const roomA = () => ours().find(s => s._penumbraBounce.origin.x < 10 * g);
const aSun = roomA()._penumbraBounce.lift;
lampDoc.flags.penumbra.bounce.on = true;
canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
Hooks.callAll("updateAmbientLight", lampDoc, { flags: { penumbra: { bounce: { on: true } } } });
await wait(400);
const a1 = roomA();
check(ours().length === 5 && a1._penumbraBounce.emitters.length === 2 && a1._penumbraBounce.emitters.includes("AmbientLight.lamp"),
  `a lamp in a sunny room: one bounce light there, fed by both (${a1?._penumbraBounce.emitters})`);
check(a1._penumbraBounce.lift > aSun && keep.has(a1), `more light in the room: more lift, same bounce light (${aSun.toFixed(3)} → ${a1._penumbraBounce.lift.toFixed(3)})`);
check(a1.layers.illumination.shader.uniforms.bounceTint[2] < a1.layers.illumination.shader.uniforms.bounceTint[0], "the lamp's warm colour mixes into the tint");
// The lamp moves within the room: same bounce light, new numbers.
lampAt(3.5 * g, 5.5 * g);
canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
lamp.initializeLightSource();
await wait(400);
check(roomA() === a1, "a lamp moving inside its room: the same bounce light (numbers only)");
// Only the lamp (no sun bounce): the room still lifts, from the lamp alone.
sunDoc.flags.penumbra.bounce.on = false;
api.refresh();
check(ours().length === 1 && ours()[0]._penumbraBounce.emitters.join() === "AmbientLight.lamp", `the lamp alone lifts its room (${ours().map(s => s._penumbraBounce.emitters)})`);
sunDoc.flags.penumbra.bounce.on = true;

// Token lights: when the world says so, with the world's defaults; a torch-bearer in room B.
const tokDoc = { id: "tok", documentName: "Token", hidden: false, light: { dim: 6, bright: 3, color: "#ff8800" } };
const tok = { document: tokDoc, isPreview: false };
const torchAt = (x, y) => ({ sourceId: "Token.tok", object: tok, active: true, data: { x, y, bright: 60, dim: 120 }, shape: { points: raySweep({ x, y }, lightWalls(), 120, 360) } });
canvas.effects.lightSources.set("Token.tok", torchAt(16 * g, 6 * g));
api.refresh();
check(!ours().some(s => s._penumbraBounce.emitters.includes("Token.tok")), "token lights don't bounce until the world says so");
await game.settings.set("penumbra", "bounce.tokens", true);
Hooks.callAll("refreshToken", tok, { refreshPosition: true });
await wait(400);
const b1 = ours().find(s => s._penumbraBounce.emitters.includes("Token.tok"));
check(b1 && b1._penumbraBounce.origin.x > 13 * g && b1._penumbraBounce.origin.x < 25 * g, "a torch-bearer lifts the hall it's in");
canvas.effects.lightSources.set("Token.tok", torchAt(17 * g, 7 * g));
Hooks.callAll("refreshToken", tok, { refreshPosition: true });
await wait(400);
check(ours().find(s => s._penumbraBounce.emitters.includes("Token.tok")) === b1, "the token walking within the hall: the same bounce light (numbers only)");
d = api.diagnose();
check(d.lights.some(l => l.kind === "token") && d.lights.some(l => l.kind === "point") && d.lights.some(l => l.kind === "sun"), "diagnose lists the sun, the lamp and the torch");
softHooks.maskOf = null;

check(sceneBackgroundReads === 0, `never reads the deprecated Scene#background (${sceneBackgroundReads} reads)`);

// Teardown clears.
Hooks.callAll("canvasTearDown", canvas);
check(ours().length === 0, "canvas tear-down removes the bounce lights");

check(deprecatedReads === 0, `no deprecated CONST.WALL_SENSE_TYPES reads (${deprecatedReads})`);
console.log(fails ? `bounce mock: ${fails} FAILED` : `bounce mock: ${passes} passed`);
process.exit(fails ? 1 : 0);
