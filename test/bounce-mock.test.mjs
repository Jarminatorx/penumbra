// Mock-Foundry checks for scripts/bounce.js on the Bounce test scene.
// Run: node test/bounce-mock.test.mjs
// Stand-ins: light sources (initialize → _createShapes → a circle), the
// movement sweep (ray casting), the directional light's lit area (Directional's
// own parallelLitPolygon), hooks and settings.
import { createRequire } from "node:module";
import { L, sceneWalls, raySweep } from "./bounce-geometry.test.mjs";
import * as geo from "../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../scripts/directional-geometry.js";
import { softHooks, installSettingsPreview } from "../scripts/shared.js";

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
    get: (m, k) => settings.get(k), set: async (m, k, v) => settings.set(k, v),
    settings: { get: key => registered[key.replace(/^penumbra\./, "")] }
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

// PIXI: just enough for the baked form texture.
globalThis.PIXI = {
  Texture: { WHITE: { id: "white" }, fromBuffer: (data, width, height, opts) => ({ data, width, height, opts, baseTexture: {}, destroy() { this.destroyed = true; this.baseTexture.destroyed = true; } }) },
  SCALE_MODES: { LINEAR: 1 }, WRAP_MODES: { CLAMP: 33071 }
};

class AmbientLight { initializeLightSource() { this.inits = (this.inits ?? 0) + 1; } }
globalThis.foundry = {
  canvas: { sources: { PointLightSource }, placeables: { AmbientLight }, groups: { EffectsCanvasGroup: class { testInsideLight() { return false; } } } },
  utils: { hasProperty: (o, p) => p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o) !== undefined }
};

// The scene: walls (as the macro builds them), the directional light's lit area, the movement sweep.
const g = L.grid.size, W = L.squares[0] * g, H = L.squares[1] * g;
let doorOpen = true;
const walls = () => sceneWalls(L, { doorOpen });
// As Foundry's canvas.edges: senses per edge (open doors pass everything; windows pass light and sight).
const edges = () => new Map(walls().map((w, i) => [`w${i}`, {
  id: `w${i}`, type: "wall", a: { x: w.ax, y: w.ay }, b: { x: w.bx, y: w.by },
  light: w.kind === "window" || w.kind === "open" ? 0 : 20, move: w.kind === "open" ? 0 : 20, _top: w.top,
  object: { document: { door: w.kind === "door" || w.kind === "open" ? 1 : 0 } }
}]));
// Soft Shadows' wall bounds (Wall Height flags): room walls 1000 ft, courtyard 10 ft.
softHooks.wallBounds = edge => (edge.heightBounds ? { bottom: edge.heightBounds.bottom, top: edge.heightBounds.top ?? Infinity } : { bottom: 0, top: edge._top });
const rot = L.directional.rotation * Math.PI / 180;
const travel = { x: -Math.sin(rot), y: Math.cos(rot) };
const toLight = Math.atan2(-travel.y, -travel.x) * 180 / Math.PI;

const dirDoc = { id: "dir", documentName: "AmbientLight", hidden: false, config: { color: "#fff2d0" }, flags: { penumbra: { directional: { altitude: 35 }, bounce: { on: true, strength: 1 } } } };
const dirLight = Object.assign(new AmbientLight(), { id: "dir", document: dirDoc, isPreview: false, _penumbraDir: { toLight, altitude: L.directional.altitude } });
dirLight.lightSource = { sourceId: "AmbientLight.dir", object: dirLight, active: true, data: { elevation: 0 } };
const layerPreview = { children: [] };
// A lamp (point light) in room A, off to the side of the directional light strip; its lit area: a sweep that light walls stop.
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
  lighting: { placeables: [dirLight, lamp], preview: layerPreview },
  app: { ticker: { add() {}, remove() {} } },
  effects: { lightSources: new Map([["AmbientLight.dir", dirLight.lightSource]]) },
  perception: { update: () => { perception++; } }
};
globalThis.CONFIG = {
  Canvas: { polygonBackends: {
    move: { create: (o, cfg) => ({ points: raySweep(o, walls().filter(w => w.kind !== "open"), cfg.radius, 720) }) },
    light: { create: (o, cfg) => ({ points: raySweep(o, lightWalls(), cfg.radius, 720) }) }
  } }
};

// Scene#background is a deprecated shim in v14 (it warns): Bounce must never read it.
let sceneBackgroundReads = 0;
Object.defineProperty(canvas.scene, "background", { get() { sceneBackgroundReads++; return { src: null }; } });
const bounce = await import("../scripts/bounce.js");
bounce.registerSettings();
check(registered["bounce.enabled"]?.default === true && registered["bounce.enabled"].scope === "world" && registered["bounce.enabled"].requiresReload,
  "world master toggle, on by default, reloads");
// Outdoor bounce off for the counts below (its own checks at the end).
check(registered["bounce.outdoor"]?.default === true && registered["bounce.outdoor"].scope === "world", "Outdoor bounce: a world setting, on by default");
settings.set("bounce.outdoor", false);
// Bounce method: the light field by default (0.33); the checks below are the room planner's (bounce-field.test.mjs
// covers the field on the GPU; its wiring is checked at the end).
check(registered["bounce.method"]?.default === "field" && registered["bounce.method"].scope === "world" && "rooms" in (registered["bounce.method"].choices ?? {}), "Bounce method: a world setting, the light field by default, rooms kept");
settings.set("bounce.method", "rooms");
bounce.init();
const api = bounce.ready();

// Shader patch.
const frag = api._test.injectLift("uniform float x;\nvoid main() {\n  if (x > 0.0) { gl_FragColor = vec4(x); }\n  gl_FragColor = vec4(1.0);\n}\n");
check(frag.includes("uniform float bounceLift;") && /gl_FragColor \*= bounceLift;\n  gl_FragColor.rgb = max\(gl_FragColor.rgb \+ bounceDither\(\)[^\n]*\n}\n$/.test(frag), "shader: output scaled by bounceLift at the end of main(), then dithered");
check(api._test.injectLift("void main() { fragColor = vec4(1.0); }") === null, "shader: unknown output left alone");
{ // 0.50.27: the bounce's colour as the light shows it: Color Intensity 0 is white light, 0.5 and up the full colour.
  const c0 = api._test.colorOf({ config: { color: "#00ff00", alpha: 0 } }), c5 = api._test.colorOf({ config: { color: "#00ff00", alpha: 0.5 } }), c2 = api._test.colorOf({ config: { color: "#00ff00", alpha: 0.25 } });
  check(c0.every(v => v === 1) && c5[0] === 0 && c5[1] === 1 && Math.abs(c2[0] - 0.5) < 1e-9, `bounce colour follows Color Intensity (${c0}, ${c2}, ${c5})`);
}
const withUv = api._test.injectLift("varying vec2 vUvs;\nvoid main() {\n  gl_FragColor = vec4(vUvs, 0.0, 1.0);\n}\n");
check(withUv.includes("gl_FragColor *= bounceFactor(vUvs);") && withUv.includes("texture2D(bounceFormTex, uv)") && withUv.includes("texture2D(bounceLightMask") && withUv.includes("bounceNearLit"),
  "shader: lift × the baked form (one texture read), a halo near the light patch (from its mask)");
check(!/for \(int/.test(withUv) && !withUv.includes("bounceWalls") && (withUv.match(/bounceLitAt\(uv/g) ?? []).length === 8, "shader: no loops over walls or patches; the halo reads the mask 8 times");
check(api._test.injectLift("#version 300 es\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }").includes("texture(bounceFormTex"), "shader: GLSL 3 samples with texture()");
check(api._test.injectLift("out vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }").includes("fragColor *= bounceLift;"), "shader: GLSL 3 output");

const ours = () => [...canvas.effects.lightSources.values()].filter(s => String(s.sourceId).startsWith("penumbra.bounce."));

// Built on canvasReady (throttled).
Hooks.callAll("canvasReady", canvas);
await wait(400);
const srcs = ours();
// A, B, D, E: the shade either side of the directional light strip; F (courtyard): its shaded band; C: all light, nothing to lift.
check(srcs.length === 9, `light not softened: one bounce light per shaded part of each lit area (${srcs.length})`);
check(srcs.every(s => s.sourceId.startsWith("penumbra.bounce.part.AmbientLight.dir.")), `ids: penumbra.bounce.part.<light>.<n> (${srcs[0]?.sourceId})`);
check(perception > 0, "lighting and vision refreshed");
const lifts = srcs.map(s => s.layers.illumination.shader.uniforms.bounceLift);
const drawn = s => geo.drawnShare(s._penumbraBounce.lift, s._penumbraBounce.cap);
check(srcs.every(s => s._penumbraBounce.cap === geo.FORM.capBright), "the directional light's bounce: capped at the bright share of full light");
check(lifts.every((v, i) => Math.abs(v - drawn(srcs[i])) < 1e-9 && v > 0 && v <= geo.DRAWN_MAX), `brightness: bounceLift = drawnShare(lift, cap), never past DRAWN_MAX (${lifts.map(v => v.toFixed(3))})`);
check(srcs.every(s => Math.abs(s.layers.coloration.shader.uniforms.bounceLift - drawn(s) * s._penumbraBounce.alpha) < 1e-9 && s._penumbraBounce.alpha === 0.5),
  "colour: the drawn lift at the light's own colour intensity (no boost: it washed rooms out)");
check(srcs.every(s => { const u = s.layers.illumination.shader.uniforms; return u.bounceCap >= geo.FORM.capBright && u.bounceCap <= geo.DRAWN_MAX; }), "the shader caps the form (the cap, or a touch above the drawn lift; never past DRAWN_MAX)");
check(srcs.every(s => s.data.attenuation === 0 && s.data.walls === false && s.data.dim > 0), "flat light, no wall sweep (diffuse: it fills its area)");
check(srcs.every(s => s.data.bright === 0 && s._penumbraDim === true), "counts as dim light by default (game rules)");
// The shape stops at the room.
const inBox = (pts, room) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < room.length; i += 2) { x0 = Math.min(x0, room[i]); x1 = Math.max(x1, room[i]); y0 = Math.min(y0, room[i + 1]); y1 = Math.max(y1, room[i + 1]); }
  for (let i = 0; i < pts.length; i += 2) if (pts[i] < x0 - 1 || pts[i] > x1 + 1 || pts[i + 1] < y0 - 1 || pts[i + 1] > y1 + 1) return false;
  return true;
};
check(srcs.every(s => inBox(s.shape.points, s._penumbraBounce.piece)), "each bounce light's shape is clipped to its shaded part");
check(srcs.every(s => s._penumbraBounce?.feeds?.length === 1 && s._penumbraBounce.feeds[0] === dirLight.lightSource), "each bounce light knows the lights it bounces");
check(srcs.every(s => typeof s._penumbraSoftSpec !== "function" && !s.constructor.penumbraFinishesShapes), "no Soft Shadows mask of its own (walls moving cost it nothing)");
const t0 = srcs[0].data.color;
check(t0 === 0xfff2d0, `no floor image: tinted with the light's colour (${t0.toString(16)})`);

// A directional light re-initializing (orbit, move) rebuilds, throttled.
const before = srcs[0];
dirLight.initializeLightSource(); dirLight.initializeLightSource(); dirLight.initializeLightSource();
await wait(400);
check(!before.destroyed && ours().length === 9 && ours().includes(before), "a re-initialized light that didn't move: plans again, keeps its shaded parts (same shapes)");

// Dragging the directional light: its copy carries on (the light itself is hidden meanwhile).
const copy = Object.assign(new AmbientLight(), { id: "dir", document: dirDoc, isPreview: true, _penumbraDir: { toLight, altitude: L.directional.altitude } });
copy.lightSource = { sourceId: "AmbientLight.dir.preview", object: copy, active: true, data: {} };
dirLight._penumbraDir = null;   // as while core hides it
canvas.effects.lightSources.set(copy.lightSource.sourceId, copy.lightSource);
copy.initializeLightSource();
await wait(400);
check(ours().length === 9, `while the directional light is dragged, bounce stays (from its copy) (${ours().length})`);
canvas.effects.lightSources.delete(copy.lightSource.sourceId);

dirLight._penumbraDir = { toLight, altitude: L.directional.altitude };
// A preview that says Bounce off (the sheet's live preview, a drag) wins over the light it previews.
{
  const offDoc = { ...dirDoc, flags: { penumbra: { directional: { altitude: 35 }, bounce: { mode: "off" } } } };
  const prev = Object.assign(new AmbientLight(), { id: "dir", document: offDoc, isPreview: true, _penumbraDir: { toLight, altitude: L.directional.altitude } });
  prev.lightSource = { sourceId: "AmbientLight.dir.preview", object: prev, active: true, data: {} };
  canvas.effects.lightSources.set(prev.lightSource.sourceId, prev.lightSource);
  api.refresh();
  check(ours().length === 0, `a preview with Bounce off: its bounce goes at once (the light itself doesn't count meanwhile) (${ours().length})`);
  canvas.effects.lightSources.delete(prev.lightSource.sourceId);
  api.refresh();
}
// The light's Brightness (Luminosity): bounce in proportion (0.5, the default, as is); none at 0.
{
  const sorted = () => ours().map(s => s._penumbraBounce.lift).sort((a, b) => a - b);
  const lift0 = sorted(), keep = dirDoc.config;
  dirDoc.config = { ...(keep ?? {}), luminosity: 0.25 };
  api.refresh();
  const half = sorted();
  check(half.length === lift0.length && half.every((v, i) => Math.abs(v - lift0[i] * 0.5) < 1e-9), `Brightness 0.25: half the bounce (${lift0.map(v => v.toFixed(3))} → ${half.map(v => v.toFixed(3))})`);
  dirDoc.config = { ...(keep ?? {}), luminosity: 0 };
  api.refresh();
  check(ours().length === 0, `Brightness 0: no bounce (${ours().length})`);
  dirDoc.config = keep;
  api.refresh();
  check(ours().length === lift0.length, "back to its Brightness: the bounce comes back");
  // Brightness at 0.5 (0.50.11): a light shown at 0.3 bounces 0.3 as much (the fill never outshines it).
  const was = settings.get("general.brightnessAt");
  settings.set("general.brightnessAt", 0.3);
  api.refresh();
  const dim = sorted();
  check(dim.length === lift0.length && dim.every((v, i) => Math.abs(v - lift0[i] * 0.3) < 1e-6), `Brightness at 0.5 = 0.3: 0.3 of the bounce (${lift0.map(v => v.toFixed(3))} → ${dim.map(v => v.toFixed(3))})`);
  settings.set("general.brightnessAt", was);
  api.refresh();
}
check(ours().every(s => { for (let i = 0; i < s.shape.points.length; i += 2) { const x = s.shape.points[i], y = s.shape.points[i + 1]; if (x < -0.5 || y < -0.5 || x > W + 0.5 || y > H + 0.5) return false; } return true; }),
  "bounce lights stop at the scene's edge (never into the padding)");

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
  for (let i = 0; i < 6; i++) { movedAt = performance.now(); dirLight.initializeLightSource(); await wait(60); }
  check(api._test.state.regions === regionsObj, "edges moving (seen by Soft Shadows): no planning while they move");
  await wait(700);
  check(api._test.state.regions !== regionsObj, "…planned again once they've been still for a moment");
  softHooks.edgesMovedAt = null;
}

// Bounce off on the light: nothing.
dirDoc.flags.penumbra.bounce.on = false;
Hooks.callAll("updateAmbientLight", dirDoc, { flags: { penumbra: { bounce: { on: false } } } });
await wait(400);
check(ours().length === 0, "Bounce unticked: its lights are gone");
dirDoc.flags.penumbra.bounce.on = true;
api.refresh();
check(ours().length === 9, "api.refresh() builds at once");
let d = api.diagnose();
check(d.lights.length === 1 && d.lights[0].areas === 6 && d.areas.length === 9 && d.areas.every(r => r.lift > 0 && r.litShare > 0), `diagnose: lights, areas with lift and light share (${d.areas.length})`);
// A light's own look counts whenever given (0.24.0: no Customize box); a light saved with Customize unticked ignores it.
dirDoc.flags.penumbra.bounce.toe = 0.9;
dirDoc.flags.penumbra.bounce.override = false;
api.refresh();
check(ours().some(s => s._penumbraBounce.lift < 0.9), "a light's own toe saved under an unticked Customize (before 0.24.0): ignored (the scene's / world's look)");
delete dirDoc.flags.penumbra.bounce.override;
api.refresh();
check(ours().every(s => { const b = s._penumbraBounce; return b.lift >= (b.weight ?? 1) * 0.9 * Math.min(1, b.litArea / (geo.TOE_FULL * b.roomArea)) - 1e-9; }) && ours().some(s => s._penumbraBounce.lift >= 0.9 * (s._penumbraBounce.weight ?? 1)),
  "a light's own Lift applies (each bounce at least that, scaled by how much of its area is lit up to TOE_FULL, and by how enclosed it is)");
dirDoc.flags.penumbra.bounce.toe = null;   // back to the scene's / world's
check(bounce.bounceFlags(dirDoc).toe === geo.DEFAULTS.toe, "a value a light doesn't set comes from the world's default");

// World → scene → light: which kinds bounce, and the look.
const plainDir = { ...dirDoc, flags: { penumbra: { directional: { altitude: 35 } } } };
const plainLamp = { ...lampDoc, flags: {} };
check(bounce.bounceFlags(plainDir).on === true && bounce.bounceFlags(plainLamp).on === true, "world defaults: directional lights and point lights bounce (0.52.3)");
check(bounce.bounceFlags({ ...plainLamp, flags: { penumbra: { bounce: { mode: "off" } } } }).on === false
  && bounce.bounceFlags({ ...plainDir, flags: { penumbra: { directional: { altitude: 35 }, bounce: { mode: "off" } } } }).on === false, "a light's On / Off beats the default");
canvas.scene.flags = { penumbra: { bounce: { point: "off", directional: "off", strength: 0.4, toe: "" } } };
check(bounce.bounceFlags(plainLamp).on === false && bounce.bounceFlags(plainDir).on === false, "scene: kinds switched on / off in this scene");
check(bounce.bounceFlags(plainLamp).strength === 0.4 && bounce.bounceFlags(plainLamp).toe === geo.DEFAULTS.toe, "scene look: a value it sets wins, a blank one is the world's");
await game.settings.set("penumbra", "bounce.toe", 0.2);
check(bounce.bounceFlags(plainLamp).toe === 0.2, "world look: used where the scene is blank");
await game.settings.set("penumbra", "bounce.toe", geo.DEFAULTS.toe);
canvas.scene.flags = {};

// Form: baked once per bounce light into a small texture over its bounding square (walls darker, glow near the patch).
{
  const src = ours()[0];
  const u = src.layers.illumination.shader.uniforms, tex = u.bounceFormTex;
  const n = tex?.width;
  check(tex?.data instanceof Uint8Array && n >= 16 && n <= 128 && tex.height === n && tex.opts?.scaleMode === 1,
    `form: a small smoothed texture (${n}×${tex?.height})`);
  check(ours().every(s => s.layers.coloration.shader.uniforms.bounceFormTex === s.layers.illumination.shader.uniforms.bounceFormTex), "form: one texture per bounce light, every layer reads it");
  let lo = 255, hi = 0; for (let i = 0; i < tex.data.length; i += 4) { lo = Math.min(lo, tex.data[i]); hi = Math.max(hi, tex.data[i]); }
  check(hi - lo > 20, `form: shaded by walls and patches, not flat (${lo}–${hi})`);
  const before = tex;
  src._penumbraBounce = { ...src._penumbraBounce };   // same plan: same key
  api._test.followMasks();
  check(src.layers.illumination.shader.uniforms.bounceFormTex === before && !before.destroyed, "form: baked once, kept while the area and patches stay the same");
}

// The directional light softened (its mask available): one bounce light per area, the whole area, fading by the directional light's mask.
const dirMask = { texture: { id: "dirMaskTex" }, rect: new Float32Array([0, 0, W, H]) };
softHooks.maskOf = src => (src === dirLight.lightSource ? dirMask : null);
api.refresh();
const faded = ours();
check(faded.length === 5, `light softened: one bounce light per lit area that has shade (A, B, D, E, F) (${faded.length})`);
const u = faded[0].layers.coloration.shader.uniforms;
check(faded.every(s => s.layers.illumination.shader.uniforms.bounceHalo > 0 && s.layers.coloration.shader.uniforms.bounceHalo === 0
  && s.layers.illumination.shader.uniforms.bounceHaloR > 0),
  "a halo round the light patch in the brightness (from the directional light's mask), not the colour");
check(faded.every(s => { const b = s.layers.background.shader.uniforms, i = s.layers.illumination.shader.uniforms; return b.bounceLift === i.bounceLift && b.bounceHalo === i.bounceHalo; }),
  "the background layer (brightest light wins, like the brightness): its full lift and the halo");
const r0 = faded[0].radius, x0 = faded[0].data.x - r0, y0 = faded[0].data.y - r0;
check(u.bounceLightMask === dirMask.texture && Math.abs(u.bounceLightRect[0] - (0 - x0) / (2 * r0)) < 1e-6 && Math.abs(u.bounceLightRect[2] - W / (2 * r0)) < 1e-6,
  "the directional light's mask and its rect (in the bounce light's own uvs) reach the shaders (for the halo)");
check(faded.every(s => inBox(s.shape.points, s._penumbraBounce.room)), "each covers its whole area");
dirMask.rect = new Float32Array([100, 0, W, H]);
softHooks.onMaskDrawn?.({ other: true });
check(Math.abs(u.bounceLightRect[0] - (0 - x0) / (2 * r0)) < 1e-6, "another light's mask redrawn: the halo left alone");
softHooks.onMaskDrawn?.(dirLight.lightSource);
check(Math.abs(u.bounceLightRect[0] - (100 - x0) / (2 * r0)) < 1e-6, "follows the directional light's mask when Soft Shadows redraws it (not every frame)");
await game.settings.set("penumbra", "general.quality", 2);
api._test.followMasks();
check(faded.every(s => s.layers.illumination.shader.uniforms.bounceHalo === 0), "Quality 1–2: no halo (it reads the mask 8 times a pixel)");
await game.settings.set("penumbra", "general.quality", "auto");
api._test.followMasks();
// The directional light moving a little (same areas): the same bounce lights, new numbers only.
const keep = new Set(faded);
dirLight.initializeLightSource();
await wait(400);
check(ours().length === 5 && ours().every(s => keep.has(s)), "same areas: the same bounce lights are kept (no new sweeps or shadows), only their numbers change");

// A lamp in room A, Bounce on: merged with the directional light's bounce there into ONE light.
const roomA = () => ours().find(s => s._penumbraBounce.origin.x < 10 * g);
const aDir = roomA()._penumbraBounce.lift;
lampDoc.flags.penumbra.bounce.on = true;
canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
Hooks.callAll("updateAmbientLight", lampDoc, { flags: { penumbra: { bounce: { on: true } } } });
await wait(400);
const a1 = roomA();
check(ours().length === 5 && a1._penumbraBounce.emitters.length === 2 && a1._penumbraBounce.emitters.includes("AmbientLight.lamp"),
  `a lamp in a lit room: one bounce light there, fed by both (${a1?._penumbraBounce.emitters})`);
check(a1._penumbraBounce.lift > aDir && keep.has(a1), `more light in the room: more lift, same bounce light (${aDir.toFixed(3)} → ${a1._penumbraBounce.lift.toFixed(3)})`);
check(a1.layers.illumination.shader.uniforms.bounceTint[2] < a1.layers.illumination.shader.uniforms.bounceTint[0], "the lamp's warm colour mixes into the tint");
// The lamp moves within the room: same bounce light, new numbers.
lampAt(3.5 * g, 5.5 * g);
canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
lamp.initializeLightSource();
await wait(400);
check(roomA() === a1, "a lamp moving inside its room: the same bounce light (numbers only)");
// Only the lamp (no light bounce): the room still lifts, from the lamp alone.
dirDoc.flags.penumbra.bounce.on = false;
api.refresh();
check(ours().length === 1 && ours()[0]._penumbraBounce.emitters.join() === "AmbientLight.lamp", `the lamp alone lifts its room (${ours().map(s => s._penumbraBounce.emitters)})`);
dirDoc.flags.penumbra.bounce.on = true;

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
check(d.lights.some(l => l.kind === "token") && d.lights.some(l => l.kind === "point") && d.lights.some(l => l.kind === "directional"), "diagnose lists the directional light, the lamp and the torch");
softHooks.maskOf = null;

check(sceneBackgroundReads === 0, `never reads the deprecated Scene#background (${sceneBackgroundReads} reads)`);

// An orbiting directional light: its bounce catches up in steps (orbitBounceMs), not at every orbit step.
{
  await wait(500);
  dirDoc.flags.penumbra.directional.orbit = "realtime";
  const last = api._test.state.last;
  for (let i = 0; i < 5; i++) { dirLight.initializeLightSource(); await wait(100); }
  check(api._test.state.last === last, "orbiting: no replanning at each orbit step (the bounce Quality pace would have replanned)");
  await wait(2200);
  check(api._test.state.last !== last, "…it catches up after orbitBounceMs (2 s at Quality 3)");
  dirDoc.flags.penumbra.directional.orbit = "off";
}

// Outdoor bounce: one more bounce light per directional light, over the scene, its form the spill field.
{
  const before = ours().length;
  await game.settings.set("penumbra", "bounce.outdoor", true);
  api.refresh();
  const spill = ours().filter(s => s._penumbraBounce?.spill);
  const one = spill[0];
  const f = one?._penumbraForm;
  const vals = f?.texture?.data ? [...f.texture.data].filter((_, i) => i % 4 === 0) : [];
  check(spill.length === 1 && ours().length === before + 1 && f?.n >= 16 && vals.some(v => v > 0) && vals.some(v => v === 0) && Math.max(...vals) <= 128,
    `outdoor bounce: one scene-wide bounce light for the directional light, its form the spill field (${spill.length}, n ${f?.n}, max ${Math.max(...vals)})`);
  await game.settings.set("penumbra", "bounce.outdoor", false);
  api.refresh();
  check(ours().length === before, "outdoor bounce off: gone");
}

// Settings window: Bounce switched off there shows at once (before Save), and comes back when it closes unsaved;
// once started, the switch needs no reload.
{
  installSettingsPreview();
  const handlers = [];
  const root = { dataset: {}, addEventListener: (t, f) => handlers.push(f) };
  Hooks.callAll("renderSettingsConfig", {}, root);
  const box = { type: "checkbox", checked: false, getAttribute: () => "penumbra.bounce.enabled" };
  box.closest = () => box;
  const before = ours().length;
  handlers[0]({ target: box });
  await wait(300);
  const during = ours().length;
  Hooks.callAll("closeSettingsConfig", {});
  await wait(300);
  check(before > 0 && during === 0 && ours().length === before, `settings window: Bounce off previews live, back when closed unsaved (${before} → ${during} → ${ours().length})`);
  check(registered["bounce.enabled"].requiresReload === false && typeof registered["bounce.enabled"].onChange === "function", "started: the Bounce switch needs no reload");
}
// 0.49.2: Lights add up previews live from the settings window too (it's a general setting).
{
  const { lightBlend } = await import("../scripts/shared.js");
  const handlers = [], heard = [];
  Hooks.on("penumbraSettingsPreview", k => heard.push(k));
  const root = { dataset: {}, addEventListener: (t, f) => handlers.push(f) };
  Hooks.callAll("renderSettingsConfig", {}, root);
  const slider = { type: "range", value: "0.6", getAttribute: () => "penumbra.general.lightBlend" };
  slider.closest = () => slider;
  const before = lightBlend();
  handlers[0]({ target: slider });
  const during = lightBlend();
  Hooks.callAll("closeSettingsConfig", {});
  check(before === 0 && during === 0.6 && heard.includes("general.lightBlend") && lightBlend() === 0, `settings window: Lights add up previews live (${before} → ${during} → ${lightBlend()})`);
}

// Field mode (0.33): switching to it drops the room planner's lights; the field's inputs come from the same lights
// and walls (its GPU side: bounce-field.test.mjs).
{
  const before = ours().length;
  await game.settings.set("penumbra", "bounce.method", "field");
  registered["bounce.method"].onChange?.("field");
  const after = ours().length;
  const lights = bounce._field.fieldLights();
  const dirL = lights.find(l => l.kind === "flat");
  const lamps = lights.filter(l => l.kind === "lamp");
  check(before > 0 && after === 0, `field mode: the room planner's bounce lights go (${before} → ${after})`);
  check(dirL && dirL.polygons[0].length >= 6 && dirL.color.every(v => v > 0) && lamps.every(l => l.dim >= l.bright && l.polygons[0].length >= 6),
    `field mode: each bouncing light gives its lit shape and colour × Strength (${lights.map(l => l.kind).join(", ")})`);
  const ws = bounce._field.fieldWalls(0);
  check(ws.length > 0 && ws.every(w => w.block === 1 || w.block === 0.5), `field mode: the light-blocking walls (${ws.length}), a low one letting half through`);
  // Brightness 0: that light gives nothing.
  const keep = dirDoc.config;
  dirDoc.config = { ...(keep ?? {}), luminosity: 0 };
  check(!bounce._field.fieldLights().some(l => l.kind === "flat"), "field mode: a light at Brightness 0 gives no bounce");
  dirDoc.config = keep;
  // A light changing marks the field to be fed again (no planning, no waiting for walls).
  bounce._field.fieldState.dirty = false;
  dirLight.initializeLightSource();
  Hooks.callAll("slowDoors.edgesChanged");
  check(bounce._field.fieldState.dirty === true && ours().length === 0, "field mode: a light re-initialized or an edge moving marks the field dirty at once");
  // 0.36: a light changing leaves the walls (not drawn again); a wall or edge changing draws them again. A redrawn
  // mask marks the field only for lights whose emission reads it (lamps, spotlights), not a directional light's.
  {
    const fs = bounce._field.fieldState;
    fs.dirty = false; fs.wallsDirty = false;
    dirLight.initializeLightSource();
    const lightOnly = fs.dirty && !fs.wallsDirty;
    fs.dirty = false; fs.wallsDirty = false;
    Hooks.callAll("slowDoors.edgesChanged");
    const walls = fs.dirty && fs.wallsDirty;
    fs.dirty = false;
    const keepField = fs.field;
    fs.field ??= { stub: true };
    fs.maskUsers = new Set(["AmbientLight.lamp"]);
    softHooks.onMaskDrawn?.(dirLight.lightSource);
    const dirMask = fs.dirty;
    softHooks.onMaskDrawn?.({ sourceId: "AmbientLight.lamp" });
    const lampMask = fs.dirty;
    check(lightOnly && walls && !dirMask && lampMask, `field mode: lights alone don't redraw the walls; edges do; only lamps' and spotlights' masks refeed it (${JSON.stringify({ lightOnly, walls, dirMask, lampMask })})`);
    fs.maskUsers = new Set();
    fs.field = keepField;
  }
  // Foundry empties the illumination container on every lighting refresh: the field's mesh goes straight back in
  // (else that frame is drawn without the bounce: a flicker whenever any light changes, even one that's off).
  {
    const fs = bounce._field.fieldState, keepFs = { field: fs.field, mesh: fs.mesh, wallMesh: fs.wallMesh, colourMesh: fs.colourMesh };
    const box = () => ({ children: [], addChild(...cs) { for (const c of cs) { c.parent?.children && (c.parent.children = c.parent.children.filter(x => x !== c)); c.parent = this; this.children.push(c); } }, removeChildren() { for (const c of this.children) c.parent = null; this.children = []; } });
    const container = box(), coloration = box();
    canvas.effects.illumination = { lights: container };
    canvas.effects.coloration = coloration;
    fs.field = { rect: { x: 0, y: 0, width: 10, height: 10 } };
    fs.mesh = { destroyed: false, parent: null, name: "fill" };
    fs.wallMesh = { destroyed: false, parent: null, name: "walls" };
    fs.colourMesh = { destroyed: false, parent: null, name: "walls-colour" };
    container.addChild(fs.mesh);
    container.removeChildren(); coloration.removeChildren();
    Hooks.callAll("lightingRefresh");
    check(fs.mesh.parent === container && container.children.includes(fs.mesh), "field mode: after Foundry refreshes lighting, the field's mesh is back in the illumination layer at once");
    // A light added after them: lit walls go back on top (they're added to the lights, not brightest-wins).
    const lamp = { name: "a light" };
    container.addChild(lamp);
    Hooks.callAll("lightingRefresh");
    check(container.children.at(-1) === fs.wallMesh && coloration.children.includes(fs.colourMesh),
      `field mode: lit walls last in the illumination layer, and in the colour layer (${container.children.map(c => c.name).join(", ")} | ${coloration.children.map(c => c.name).join(", ")})`);
    Object.assign(fs, keepFs);
    delete canvas.effects.illumination; delete canvas.effects.coloration;
  }
  // Tuning sliders: defaults are the built-in look; a changed one is used and marks the field dirty.
  {
    const L0 = bounce._field.fieldLook();
    check(L0.gain === 1 && L0.reach === 3 && L0.cap === 0.75 && L0.hue === 0.7 && L0.face === 1.25 && L0.faceHeight === 1 && L0.color === 0.5 && !("nearGain" in L0),
      `field look: 0.35 defaults (fill 1, lit walls 1.25, 1 square tall, 0.5 on lit ground; no short glow field) (${JSON.stringify(L0)})`);
    await game.settings.set("penumbra", "bounce.toe", 0.5);
    await game.settings.set("penumbra", "bounce.spread", 1);   // 0.53.6: twice the default (0.5)
    const L1 = bounce._field.fieldLook();
    check(L1.liftExp === 1 && L1.reach === 6 && L1.faceHeight === 2, `field look: Lift 0.5 leaves it as is; Spread twice its default doubles the fill's reach and the lit walls' height (${JSON.stringify(L1)})`);
    await game.settings.set("penumbra", "bounce.toe", 1);
    check(bounce._field.fieldLook().liftExp === 0.5, "field look: Lift 1 raises the dim bounce (exponent 0.5)");
    await game.settings.set("penumbra", "bounce.spread", 1);
    await game.settings.set("penumbra", "bounce.toe", geo.DEFAULTS.toe);
    check(bounce.wallBlock(8) === 1 && bounce.wallBlock(2) === 0.5 && bounce.wallBlock(Infinity) === 1 && bounce.wallBlock(5.5) > 0.5 && bounce.wallBlock(5.5) < 1,
      "field walls: an 8 ft door blocks all the bounce (no pop when its own wall comes back), a 2 ft wall half, smoothly between");
    check(bounce.gapOpen(0) === 0 && Math.abs(bounce.gapOpen(0.1) - 0.12) < 0.01 && bounce.gapOpen(7) === 1 && bounce.gapOpen(6) > 0.9,
      "field walls: a raised wall lets bounce under it by its gap (none at 0, about 12% at 0.1 ft, all at 7 ft)");
    {
      // A raised wall: where a directional light lands changes smoothly with the gap under it (no pop at 0).
      const rect = { x: 0, y: 0, width: 1000, height: 1000 };
      const area = bottom => geo.directionalLitArea({ rect, toLight: 0, altitude: 45, floor: 0, pxPerUnit: 20,
        segments: [{ ax: 500, ay: 100, bx: 500, by: 900, bottom, top: Infinity }], parallelLit: parallelLitPolygon, Clipper: globalThis.ClipperLib })
        .reduce((a, q) => a + Math.abs(geo.polygonArea(q)), 0);
      const a0 = area(0), a01 = area(0.1), a6 = area(6);
      check(a01 - a0 < 0.01 * a0 && a6 > a01, `directional lit area: a 0.1 ft gap under a wall lets a sliver through, 6 ft more (${a0.toFixed(0)}, ${a01.toFixed(0)}, ${a6.toFixed(0)})`);
    }
    const res = bounce._field.fieldRes();
    check(res.cells >= 2 && res.cells <= 4 && res.maxSide === Math.round(res.cells * 320) && res.wallDirs >= 8 && res.wallDirs <= 24, `field resolution from Quality (${JSON.stringify(res)})`);
    bounce._field.fieldState.dirty = false;
    check(bounce._field.fieldLook().face === 1.25 && bounce._field.fieldLook().room === 4, `field sliders: Lit Walls 1 = 1.25, Rooms 1 = 4 (${JSON.stringify(bounce._field.fieldLook())})`);
    await game.settings.set("penumbra", "bounce.litWalls", 2);
    registered["bounce.litWalls"].onChange?.(2);
    check(bounce._field.fieldLook().face === 2.5 && bounce._field.fieldState.dirty, "field sliders: a change is used (on its scale) and refeeds the field");
    await game.settings.set("penumbra", "bounce.litWalls", 1);
    check(!registered["bounce.glowGain"] && !registered["bounce.fieldGain"] && !registered["bounce.fieldFace"] && !registered["bounce.wallGlow"] && !registered["bounce.fieldRoom"], "field sliders: the old keys are gone (values dialled in on an old scale don't carry over)");
  }
  await game.settings.set("penumbra", "bounce.method", "rooms");
  registered["bounce.method"].onChange?.("rooms");
  await wait(400);
  check(ours().length > 0, "back to rooms: the planner's lights come back");
}

// Simple method (0.51): an even lift per area, one mesh in the illumination layer; the planner's lights go.
{
  const earcut = require("earcut");
  class Geometry { constructor() { this.attrs = {}; } addAttribute(k, v, n) { this.attrs[k] = { v, n }; return this; } addIndex(i) { this.index = i; return this; } getBuffer(k) { const a = this.attrs[k]; return { data: a.v, update: d => { a.v = d; a.updated = true; } }; } destroy() { this.destroyed = true; } }
  class Mesh { constructor(geometry, shader) { this.geometry = geometry; this.shader = shader; } destroy() { this.destroyed = true; } }
  Object.assign(PIXI, { Geometry, Mesh, Shader: { from: (v, f, u) => ({ uniforms: u, v, f }) }, BLEND_MODES: { MAX_COLOR: 30, SCREEN: 3, ADD: 1 }, utils: { earcut: typeof earcut === "function" ? earcut : earcut.default } });
  const box = { children: [], addChild(m) { if (m.parent) m.parent.removeChild(m); this.children.push(m); m.parent = this; return m; }, removeChild(m) { this.children = this.children.filter(c => c !== m); m.parent = null; }, addChildAt(m, i) { if (m.parent) m.parent.removeChild(m); this.children.splice(i, 0, m); m.parent = this; } };
  canvas.effects.illumination = { lights: box };
  canvas.scene.walls = walls().map((w, i) => ({ id: `w${i}`, door: w.kind === "door" || w.kind === "open" ? 1 : 0, c: [w.ax, w.ay, w.bx, w.by] }));
  const aw = bounce._simple.areaWalls();
  check(aw.doors.length > 0 && aw.walls.length === walls().length, `simple: areas cut at plain walls and every doorway (${aw.walls.length} walls, ${aw.doors.length} doors)`);
  // Edges no wall document claims (another module's): kept, unless they're a door's panel (along a doorway, or hinged at its end).
  {
    const d0 = aw.doors[0], keepEdges = Object.getOwnPropertyDescriptor(canvas, "edges");
    const extra = [
      { id: "x1", type: "wall", a: { x: d0.ax, y: d0.ay }, b: { x: (d0.ax + d0.bx) / 2, y: (d0.ay + d0.by) / 2 }, light: 20, move: 20 },
      { id: "x2", type: "wall", a: { x: d0.ax, y: d0.ay }, b: { x: d0.ax + 30, y: d0.ay + 30 }, light: 20, move: 20 },
      { id: "x3", type: "wall", a: { x: 5, y: 5 }, b: { x: 500, y: 5 }, light: 20, move: 20 }
    ];
    Object.defineProperty(canvas, "edges", { configurable: true, get() { const m = edges(); for (const e of extra) m.set(e.id, e); return m; } });
    const a2 = bounce._simple.areaWalls();
    check(a2.stats.doorPanels === 2 && a2.stats.other === 1 && a2.walls.length === aw.walls.length + 1, `simple: door panels don't cut areas, other modules' walls do (${JSON.stringify(a2.stats)})`);
    Object.defineProperty(canvas, "edges", keepEdges);
  }
  const seeBox = { ...box, children: [] };
  canvas.visibility = { vision: { light: seeBox } };
  canvas.masks = { vision: { renderDirty: false } };
  check(registered["bounce.method"].choices.simple, "Bounce method: Simple offered");
  await game.settings.set("penumbra", "bounce.method", "simple");
  registered["bounce.method"].onChange?.("simple");
  await wait(400);
  api.refresh();
  const st = bounce._simple.simpleState;
  check(ours().length === 0, "simple: the room planner's lights are gone");
  check(st.areas?.length > 2 && st.entries.length > 0, `simple: areas and lifts (${st.areas?.length} areas, ${st.entries.length} lifts)`);
  check(st.mesh && box.children.includes(st.mesh) && st.mesh.blendMode === 30, "simple: one mesh in the illumination layer, brightest wins");
  check(st.entries.every(e => e.lift > 0 && e.lift <= 0.6 && (e.door ? e.share === 0 : e.share > 0 && e.share <= 1)) && st.entries.some(e => e.door), `simple: lifts in range (${st.entries.map(e => e.lift.toFixed(2)).join(", ")})`);
  const n = st.mesh.geometry.attrs.aVertexPosition.v.length / 2;
  check(n > 0 && st.mesh.geometry.attrs.aLift.v.length === n && st.mesh.geometry.index.length % 3 === 0, "simple: mesh buffers line up");
  check(st.see && seeBox.children.includes(st.see) && canvas.masks.vision.renderDirty && st.see.geometry !== st.mesh.geometry && st.see.geometry.attrs.aLift.v.length > 0, "simple: drawn into Foundry's vision too, the same areas grown back to the walls (players see the lifted shade, right up to each wall)");
  // Easing: everything starts at 0 and glides to its target.
  const shownVals = () => [...st.shown.values()];
  check(shownVals().every(x => x.cur === 0 && x.target > 0), "simple: new lifts start from nothing");
  for (let i = 0; i < 40; i++) { bounce._simple.simpleTick(); await wait(10); }
  check(shownVals().every(x => x.cur === x.target), "simple: …and reach their targets");
  check(st.mesh.geometry.attrs.aLift.v.some(v => v > 0) && st.mesh.geometry.attrs.aLift.updated, "simple: the mesh shows the eased lifts");
  check(st.nearMaps.size > 0 && st.nearTex, `simple: a reach map per light, in one texture (${st.nearMaps.size})`);
  // 0.51.7: Slow Doors' wall over an open doorway (raised, light passes under) doesn't shut the door.
  {
    const before = JSON.stringify(api.diagnose().simple.doors);
    const keepEdges = Object.getOwnPropertyDescriptor(canvas, "edges");
    const lintels = bounce._simple.areaWalls().doors.map((d, i) => ({ id: `lintel${i}`, type: "wall", a: { x: d.ax, y: d.ay }, b: { x: d.bx, y: d.by }, light: 20, move: 0, heightBounds: { bottom: 8, top: null } }));
    Object.defineProperty(canvas, "edges", { configurable: true, get() { const m = edges(); for (const e of lintels) m.set(e.id, e); return m; } });
    api.refresh();
    const after = JSON.stringify(api.diagnose().simple.doors);
    Object.defineProperty(canvas, "edges", keepEdges);
    api.refresh();
    check(before === after && /"open":1/.test(after), `simple: a raised wall over a doorway leaves it open (${after})`);
  }
  // A light's own Spread: its lifts reach that much further (1 ÷ Spread to the shader).
  const m1 = st.nearMaps.get("AmbientLight.dir");
  const far1 = (() => { let n = 0; for (let i = 0; i < m1.data.length; i += 4) if (m1.data[i] > 0) n++; return n; })();
  // 0.53.5: Spread is 0–1 on a curve (s²): 1 is the furthest (× 1), the default 0.5 (× 0.25; 0.53.6).
  dirDoc.flags.penumbra.bounce.spread = 1;
  api.refresh();
  { const m2 = st.nearMaps.get("AmbientLight.dir"); let n = 0; for (let i = 0; i < m2.data.length; i += 4) if (m2.data[i] > 0) n++;
    check(m2 !== m1 && n >= far1, `simple: Spread 1 reaches at least as far as the default (${far1} → ${n} cells)`); }
  {
    const m2 = st.nearMaps.get("AmbientLight.dir");
    check(st.entries.filter(e => e.light === "AmbientLight.dir").every(e => e.spread === 1 && e.nearMap === m2), "simple: a light's own Spread, in its own reach map (on its curve)");
  }
  delete dirDoc.flags.penumbra.bounce.spread;
  // 0.53.7: a sheet's Bounce slider (lookChanged): planned and shown at once, no glide.
  {
    dirDoc.flags.penumbra.bounce.strength = 0.9;
    bounce.lookChanged();
    await new Promise(r => setTimeout(r, 30));
    const mine = [...st.shown.values()].filter(v => v.entry.light === "AmbientLight.dir");
    check(mine.length > 0 && mine.every(v => v.cur === v.target), `a sheet's Bounce slider shows at once (${mine.map(v => `${v.cur.toFixed(3)}/${v.target.toFixed(3)}`).join(" ")})`);
    delete dirDoc.flags.penumbra.bounce.strength;
  }
  api.refresh();
  check(api.diagnose().simple.doors.length === aw.doors.length, `simple: diagnose lists the doors and how open (${JSON.stringify(api.diagnose().simple.doors)})`);
  check(api.diagnose().simple?.seen === true, "simple: diagnose says it's seen");
  // 0.51.10: Dim light is rules only. A point the directional light's bounce lifts (its own lit ground, in an area it
  // lifts) counts as lit for Foundry's light test (tokens there are seen); with Dim light off it doesn't, and the
  // look (drawn and seen) stays the same.
  {
    const EG = foundry.canvas.groups.EffectsCanvasGroup, eg = new EG();
    const grid = st.grid, ids = st.ids, map = st.nearMaps.get("AmbientLight.dir");
    const dirAreas = new Set(st.entries.filter(e => e.light === "AmbientLight.dir").map(e => e.area));
    let pt = null;
    for (let c = 0; c < grid.w * grid.h && !pt; c++) if (map.data[c * 4] === 255 && dirAreas.has(st.areas[ids[c] - 1])) pt = { x: grid.rect.x + (c % grid.w + 0.5) * grid.cell, y: grid.rect.y + (Math.floor(c / grid.w) + 0.5) * grid.cell };
    const far = { x: -1e6, y: -1e6 };
    const litOn = !!pt && eg.testInsideLight(pt, 0), farLit = eg.testInsideLight(far, 0);
    const flagsOn = [...st.mesh.geometry.attrs.aFlags.v];
    dirDoc.flags.penumbra.bounce.dim = false;
    api.refresh();
    // (other lights may lift the same spot: count only this light's part)
    const onlyDir = st.entries.filter(e => e.area && e.light !== "AmbientLight.dir" && e.dim).every(e => !dirAreas.has(e.area));
    const litOff = !!pt && eg.testInsideLight(pt, 0);
    const seenAll = (v => v.filter((x, i) => i % 4 === 1).every(x => x === 1))(st.mesh.geometry.attrs.aFlags.v);
    check(litOn && !farLit && !litOff && seenAll && flagsOn.filter((x, i) => i % 4 === 1).every(x => x === 1),
      `simple: tokens in bounce light count as lit (Foundry's light test), not with Dim light off; the look the same either way (${JSON.stringify({ pt: !!pt, litOn, farLit, litOff, onlyDir, seenAll })})`);
    delete dirDoc.flags.penumbra.bounce.dim;
    api.refresh();
  }
  check(st.see && seeBox.children.includes(st.see), "simple: seen (after the Dim light round)");
  seeBox.children = []; st.see.parent = null;
  Hooks.callAll("sightRefresh");
  check(seeBox.children.includes(st.see), "simple: back into a vision Foundry rebuilt");
  box.children = []; st.mesh.parent = null;
  Hooks.callAll("lightingRefresh");
  check(box.children.includes(st.mesh), "simple: back in after Foundry empties the layer");
  check(api.diagnose().simple?.lifts?.length === st.entries.length, "simple: diagnose reports the lifts");
  // 0.53.11: a lamp's bounce is cut to its radius and reach (no further than the light could lift).
  {
    const lamps = st.entries.filter(e => e.own?.[3] > 0 && e.polys?.length);
    const ok = lamps.every(e => {
      const [x, y, , r] = e.own, half = 4 * canvas.dimensions.size * (e.spread ?? 1), R = r + 8 * half + 1;
      return e.polys.every(p => { for (let i = 0; i < p.length; i += 2) if (Math.abs(p[i] - x) > R || Math.abs(p[i + 1] - y) > R) return false; return true; });
    });
    check(lamps.length > 0 && ok, `simple: a lamp's bounce stays within its radius and reach (${lamps.length} lifts)`);
  }
  await game.settings.set("penumbra", "bounce.method", "rooms");
  registered["bounce.method"].onChange?.("rooms");
  check(!st.mesh && !box.children.length && !st.see && !seeBox.children.length, "simple off: its meshes go");
  delete canvas.visibility; delete canvas.masks; delete canvas.scene.walls;
  await wait(400);
  check(ours().length > 0, "back to rooms again: the planner's lights come back");
}

// 0.52.0: Shadow Tint. A light's tint (through Soft Shadows' config: here a stand-in reading its flag) fills, look
// only, where it reaches: the directional light's areas, the lamp within its radius round walls. Not lit for the rules.
{
  const st = bounce._simple.simpleState;
  const box = { children: [], addChild(m) { if (m.parent) m.parent.removeChild(m); this.children.push(m); m.parent = this; return m; }, removeChild(m) { this.children = this.children.filter(c => c !== m); m.parent = null; } };
  canvas.effects.illumination = { lights: box };
  canvas.scene.walls = walls().map((w, i) => ({ id: `w${i}`, door: w.kind === "door" || w.kind === "open" ? 1 : 0, c: [w.ax, w.ay, w.bx, w.by] }));
  softHooks.shadowTintOf = src => src?.object?.document?.flags?.penumbra?.shadows?.tint ?? "";
  await game.settings.set("penumbra", "bounce.method", "simple");
  registered["bounce.method"].onChange?.("simple");
  lampDoc.flags.penumbra.bounce = { on: false };
  lampDoc.flags.penumbra.shadows = { tint: "#336699" };
  canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
  api.refresh();
  const lampTint = st.entries.filter(e => e.light === "tint.AmbientLight.lamp");
  check(lampTint.length >= 1 && lampTint.every(e => e.isTint && !e.dim && Math.abs(e.lift - 0.6) < 1e-9 && e.tint[2] === 1 && e.nearMap) && st.nearMaps.has("tint.AmbientLight.lamp"),
    `shadow tint: a lamp (Bounce off for it) fills where it reaches, its colour as lift and hue, within its radius (${lampTint.length})`);
  const m = st.nearMaps.get("tint.AmbientLight.lamp"), x = lamp.lightSource.data.x, y = lamp.lightSource.data.y;
  check(m.at(x, y) === 1 && !bounce._simple.simpleLitAt(x + 1, y + 1) || st.entries.some(e => !e.isTint && e.dim && e.area === lampTint[0].area), "shadow tint: look only (not lit for the rules)");
  dirDoc.flags.penumbra.shadows = { tint: "#202020" };
  api.refresh();
  const dirTint = st.entries.filter(e => e.light === "tint.AmbientLight.dir");
  check(dirTint.length > 0 && dirTint.every(e => e.near === 0 && Math.abs(e.lift - 0x20 / 255) < 1e-9), `shadow tint: a directional light's in every area it lands in, flat (${dirTint.length})`);
  delete dirDoc.flags.penumbra.shadows; delete lampDoc.flags.penumbra.shadows;
  api.refresh();
  check(!st.entries.some(e => e.isTint), "shadow tint: gone when cleared");
  await game.settings.set("penumbra", "bounce.method", "rooms");
  registered["bounce.method"].onChange?.("rooms");
  softHooks.shadowTintOf = null;
  delete canvas.effects.illumination; delete canvas.scene.walls;
}

// 0.51.5: an open door's own edge (v14 keeps it, senses and all) isn't a wall; a shut one is; Slow Doors' doorway edges always are.
{
  const keepWalls = canvas.scene.walls;
  const docs = { D1: { door: 1, ds: 1 }, D2: { door: 1, ds: 0 }, W1: { door: 0, ds: 0 } };
  canvas.scene.walls = { get: id => docs[id] };
  const e = id => ({ id: `wall.${id}`, a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, light: 20 });
  check(bounce.isOpenDoorEdge(e("D1")) && !bounce.isOpenDoorEdge(e("D2")) && !bounce.isOpenDoorEdge(e("W1")) && !bounce.isOpenDoorEdge({ ...e("D1"), heightBounds: { bottom: 0, top: 8 } }),
    "an open door's edge is no wall (found by its id 'wall.<id>'); shut doors, walls and Slow Doors' doorway edges are");
  canvas.scene.walls = keepWalls;
}

// Teardown clears.
Hooks.callAll("canvasTearDown", canvas);
check(ours().length === 0, "canvas tear-down removes the bounce lights");

check(deprecatedReads === 0, `no deprecated CONST.WALL_SENSE_TYPES reads (${deprecatedReads})`);
console.log(fails ? `bounce mock: ${fails} FAILED` : `bounce mock: ${passes} passed`);
process.exit(fails ? 1 : 0);
