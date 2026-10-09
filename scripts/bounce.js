/**
 * Penumbra – Bounce (experimental): where sunlight lands inside an enclosed
 * area (a room it gets into through a window or open door, a courtyard it
 * gets into over low walls), the rest of that area is lifted a little.
 *
 * For each directional light with Bounce on (flags.penumbra.bounce), on the
 * level being viewed (the maths is in bounce-geometry.js):
 * - where the sun lands: the walls that stop light, with their heights (Soft
 *   Shadows' wall bounds: Wall Height, the default wall height), each lower
 *   wall casting a band height ÷ tan(altitude) long;
 * - that lit area cut at every wall that stops movement, each piece looked up
 *   in Foundry's movement sweep from inside it; sweeps that close (not reaching
 *   their limit or the scene's edge) are enclosed areas. Sweeps are kept until
 *   walls change (they don't depend on the sun);
 * - per enclosed area with sun: lift (sunlit share, floor brightness under the
 *   sun, Strength, Toe) and tint (floor colour under the sun, Floor colour
 *   blend, Saturation); its parts NOT in sun each get one client-side light
 *   source: flat, clipped to that part, scaled down to the lift in its shaders,
 *   walls always stopping it fully, softened by Soft Shadows with a bulb the
 *   size of the sun patch. Real light sources, so they count for vision.
 * Rebuilt (throttled) when a directional light re-initializes (moves, orbits,
 * is dragged, sheet edits), walls change or the canvas is drawn; nothing per
 * frame otherwise.
 *
 * Settings: bounce.enabled (world master toggle, off by default while
 * experimental), bounce.debug (client: log, draw areas and patches).
 * Doesn't import other features: reads Directional's direction off the
 * placeable and wall heights through softHooks.
 */

import { MODULE_ID, makeLogger, readFlag, flagField, wrapPath, lightKind, softHooks, visualized } from "./shared.js";
import * as geo from "./bounce-geometry.js";
import { parallelLitPolygon } from "./directional-geometry.js";

const FEATURE = "bounce";
const FLAG_KEY = "bounce";
const S = k => `${FEATURE}.${k}`;
const L = k => game.i18n.localize(`PENUMBRA.Bounce.${k}`);

/** How far an enclosed area may reach (grid squares) before it counts as outdoors. */
const ROOM_REACH = 40;
/** Rebuild at most this often (ms): an orbiting sun re-initializes many times a second. */
const THROTTLE = 200;

let active = false;
let debug = false;
const { log } = makeLogger("bounce", () => debug);

export const isActive = () => active;

/** A light's bounce config (defaults filled in). */
export function bounceFlags(doc) {
  return { ...geo.DEFAULTS, ...(readFlag(doc, FLAG_KEY) ?? {}) };
}

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

export function registerSettings() {
  game.settings.register(MODULE_ID, S("enabled"), {
    name: "PENUMBRA.Bounce.Feature.Name",
    hint: "PENUMBRA.Bounce.Feature.Hint",
    scope: "world", config: true, type: Boolean, default: false, requiresReload: true
  });
  game.settings.register(MODULE_ID, S("debug"), {
    name: "PENUMBRA.Bounce.Debug.Name",
    hint: "PENUMBRA.Bounce.Debug.Hint",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: value => { debug = value; if (active) schedule(); }
  });
}

/* -------------------------------------------- */
/*  Shaders: scale the light down to the lift   */
/* -------------------------------------------- */

/*
 * Each layer's output is scaled by bounceLift × bounceShade(vUvs): its share
 * of the lift (see setLift), and, for the layers Foundry adds up (colour),
 * where the sun itself is (its Soft Shadows mask: bounceSunMask over
 * bounceSunRect, in this light's own vUvs) the bounce fades out by as much,
 * so the sun patch isn't tinted twice. bounceSunOn 0: no fade.
 */
const bounceGlsl = tex => `
uniform float bounceLift;
uniform vec3 bounceTint;
uniform sampler2D bounceSunMask;
uniform vec4 bounceSunRect;
uniform float bounceSunOn;
float bounceShade(vec2 uv) {
  if (bounceSunOn < 0.5) return 1.0;
  vec2 q = (uv - bounceSunRect.xy) / bounceSunRect.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 1.0;
  vec4 m = ${tex}(bounceSunMask, q);
  float sun = (1.0 - m.r) * (1.0 - clamp(2.0 * m.g - 1.0, 0.0, 1.0));
  return 1.0 - sun;
}
`;
const BOUNCE_UNIFORMS = () => ({ bounceLift: 0, bounceTint: new Float32Array([1, 1, 1]), bounceSunMask: globalThis.PIXI?.Texture?.WHITE ?? null, bounceSunRect: new Float32Array([0, 0, 1, 1]), bounceSunOn: 0 });

/** Declare the bounce uniforms before main() and scale the output at the end of main(). */
function injectLift(src) {
  if (typeof src !== "string") return null;
  const mainIdx = src.search(/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/);
  if (mainIdx < 0) return null;
  const open = src.indexOf("{", mainIdx);
  let depth = 0, close = -1;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) { close = i; break; }
  }
  if (close < 0) return null;
  const es3 = /#version\s+300\s+es/.test(src);
  let out = "gl_FragColor";
  if (es3 || !src.includes("gl_FragColor")) {
    const m = src.match(/out\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(\w+)\s*;/);
    if (!m) return null;
    out = m[1];
  }
  const shade = src.includes("vUvs") ? " * bounceShade(vUvs)" : "";
  return `${src.slice(0, mainIdx)}${bounceGlsl(es3 ? "texture" : "texture2D")}${src.slice(mainIdx, close)}\n  ${out}.rgb *= bounceTint;\n  ${out} *= bounceLift${shade};\n${src.slice(close)}`;
}

const liftShaders = new Map();
const shaderFailures = {};

function liftShaderFor(Base) {
  if (!Base || Base.penumbraBounce) return Base;
  if (liftShaders.has(Base)) return liftShaders.get(Base);
  let Derived = Base;
  try {
    const viaCreate = typeof Base._createFragmentShader === "function";
    const src = viaCreate ? Base._createFragmentShader() : Base.fragmentShader;
    const frag = injectLift(src);
    if (frag) {
      Derived = viaCreate
        ? class extends Base {
          static penumbraBounce = true;
          static _createFragmentShader(...args) { const out = super._createFragmentShader(...args); return injectLift(out) ?? out; }
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...BOUNCE_UNIFORMS() }; }
        }
        : class extends Base {
          static penumbraBounce = true;
          static fragmentShader = frag;
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...BOUNCE_UNIFORMS() }; }
        };
      Object.defineProperty(Derived, "name", { value: `PenumbraBounce${Base.name || "Shader"}` });
    } else shaderFailures[Base.name] = "unexpected fragment source";
  } catch (err) {
    shaderFailures[Base?.name] = String(err);
    console.error(`${MODULE_ID} | bounce | failed to patch ${Base?.name}`, err);
  }
  liftShaders.set(Base, Derived);
  return Derived;
}

/** The sun's mask in this bounce light's vUvs (null: not softened, no fade). */
function sunMaskFor(src) {
  const mask = src._penumbraSun ? softHooks.maskOf?.(src._penumbraSun) : null;
  if (!mask) return null;
  const r = src.radius || src.data?.dim || 1, x0 = src.data.x - r, y0 = src.data.y - r;
  const [rx, ry, rw, rh] = mask.rect;
  return { texture: mask.texture, rect: [(rx - x0) / (2 * r), (ry - y0) / (2 * r), rw / (2 * r), rh / (2 * r)] };
}

/**
 * How much of the light each layer gives (the shaders' bounceLift), and
 * whether it fades where the sun is (bounceSunOn):
 * - illumination (brightness): the lift, over the whole area, sun and penumbra
 *   included. Foundry takes the brightest light per point, so the sun patch
 *   isn't lit twice; fading it here left a dark valley mid-penumbra (where
 *   sun and bounce were both at half).
 * - coloration (the tint): Foundry adds these up, so here the bounce fades
 *   where the sun is (no double tint in the sun patch; adding, the fade is
 *   smooth). Stronger than the lift (COLOR_BOOST), or the tint barely shows.
 * - background: as the coloration.
 */
const COLOR_BOOST = 2.5;

/** Which layer of a source a shader belongs to ("illumination", "coloration", "background"). */
function layerOf(src, shader) {
  for (const [k, l] of Object.entries(src.layers ?? {})) if (l?.shader === shader || l?.mesh?.shader === shader) return k;
  return null;
}

function setLift(src, shaders) {
  const lift = src._penumbraBounce?.lift ?? 0;
  const sun = src._penumbraBounce?.fade ? sunMaskFor(src) : null;
  const list = shaders ?? Object.values(src.layers ?? {}).map(l => l?.shader ?? l?.mesh?.shader).filter(Boolean);
  for (const s of list) {
    const u = s?.uniforms;
    if (!u || !("bounceLift" in u)) continue;
    const brightness = layerOf(src, s) === "illumination";
    u.bounceLift = brightness ? lift : Math.min(1, lift * COLOR_BOOST);
    // The brightness itself takes the tint (the floor's colour): Foundry's colour layer alone is too subtle.
    if ("bounceTint" in u) {
      const t = brightness ? (src._penumbraBounce?.tint ?? [1, 1, 1]) : [1, 1, 1];
      if (u.bounceTint instanceof Float32Array) u.bounceTint.set(t); else u.bounceTint = new Float32Array(t);
    }
    if (!("bounceSunOn" in u)) continue;
    u.bounceSunOn = sun && !brightness ? 1 : 0;
    if (sun) {
      u.bounceSunMask = sun.texture;
      if (u.bounceSunRect instanceof Float32Array) u.bounceSunRect.set(sun.rect);
      else u.bounceSunRect = new Float32Array(sun.rect);
    }
  }
}

/** The sun's mask moves with the view (Soft Shadows redraws it on pans): follow it every frame while bounce lights exist. */
function followSun() {
  for (const src of state.sources.values()) if (src._penumbraBounce?.fade) { try { setLift(src); } catch { /* gone */ } }
}

/* -------------------------------------------- */
/*  The bounce light source                     */
/* -------------------------------------------- */

const BOUNCE_POTENTIAL = {
  key: "bounce",
  glsl: `
#define PENUMBRA_LIFT_ONLY
uniform float uLift;
float penumbraPotential(vec2 uv) {
  if (length(uv * 2.0 - 1.0) > 1.0) return -1.0;
  return uLift;
}
`,
  uniforms: { uLift: 0 }
};

let BounceLightSource = null;

function getSourceClass() {
  if (BounceLightSource) return BounceLightSource;
  const Base = foundry.canvas.sources.PointLightSource;
  BounceLightSource = class BounceLightSource extends Base {
    /** Soft Shadows: we call finishShapes after clipping to the room. */
    static penumbraFinishesShapes = true;
    /**
     * Soft Shadows' shadow overlay: a bounce light gives its lift where it
     * reaches and never counts as missing light (lift only: no dark circles
     * where it's blocked), so the sun's shadow overlay is lifted by the same
     * share as the lighting, no more.
     */
    static penumbraPotential = BOUNCE_POTENTIAL;
    _penumbraPotentialUniforms() { return { uLift: this._penumbraBounce?.lift ?? 0 }; }

    static get _layers() {
      const layers = super._layers;
      if (!layers || typeof layers !== "object") return layers;
      const out = {};
      for (const [k, v] of Object.entries(layers)) out[k] = v?.defaultShader ? { ...v, defaultShader: liftShaderFor(v.defaultShader) } : v;
      return out;
    }

    _configureShaders() {
      const shaders = super._configureShaders();
      for (const k of Object.keys(shaders ?? {})) shaders[k] = liftShaderFor(shaders[k]);
      return shaders;
    }

    /** Foundry's sweep, clipped to its shaded part of the area; then soft shadows (if on). */
    _createShapes() {
      super._createShapes();
      const part = this._penumbraBounce?.piece;
      if (this.shape?.points && part) {
        const clipped = largestOf(geo.clip("intersection", [this.shape.points], [part], globalThis.ClipperLib));
        replaceShapePoints(this.shape, clipped ?? [this.x, this.y, this.x + 0.5, this.y, this.x, this.y + 0.5]);
      }
      softHooks.finishShapes?.(this);
    }

    /** Soft Shadows: lit area and detection stop at its part of the area too. */
    _penumbraClipShape(flat) {
      const part = this._penumbraBounce?.piece;
      if (!part) return flat;
      return largestOf(geo.clip("intersection", [flat], [part], globalThis.ClipperLib)) ?? flat;
    }

    /** Soft Shadows: walls always stop a bounce light fully (whatever the shadow darkness). */
    _penumbraSoftOverrides() { return { darkness: 1 }; }

    /** Soft Shadows: a bulb the size of the sun patch, so the lift fades round corners. */
    _penumbraSoftSpec(base) {
      const b = this._penumbraBounce;
      return b ? { bulb: Math.min(b.bulb, 0.95 * base.radius) } : {};
    }

    _updateCommonUniforms(shader, ...rest) {
      super._updateCommonUniforms(shader, ...rest);
      try { setLift(this, shader?.uniforms ? [shader] : undefined); } catch { /* not ours */ }
    }

    _drawMesh(layerId, ...rest) {
      const mesh = super._drawMesh(layerId, ...rest);
      try { if (mesh?.shader?.uniforms) setLift(this, [mesh.shader]); } catch { /* not ours */ }
      return mesh;
    }
  };
  return BounceLightSource;
}

/** The biggest outer ring of a Clipper result (null if none). */
function largestOf(polys) {
  const ps = geo.pieces(polys);
  return ps.length ? ps.reduce((a, b) => (b.area > a.area ? b : a)).outer : null;
}

function replaceShapePoints(shape, points) {
  shape.points = points;
  if ("_isPositive" in shape) shape._isPositive = undefined;
  if ("bounds" in shape) shape.bounds = shape.getBounds();
}

/* -------------------------------------------- */
/*  Floor colour                                */
/* -------------------------------------------- */

const floor = { src: null, loading: null, data: null, w: 0, h: 0, error: null };

/** The viewed level's background image (v14 keeps backgrounds per level; the scene's own is a shim). */
function backgroundSrc() {
  const lvl = canvas.level ?? canvas.scene?.initialLevel ?? canvas.scene?.firstLevel;
  return lvl?.background?.src || canvas.scene?.background?.src || null;
}

/** Load the scene's background into a small pixel buffer (once per image). */
function loadFloor() {
  const src = backgroundSrc();
  if (!src) { Object.assign(floor, { src: null, data: null, error: "no background image" }); return; }
  if (floor.src === src && (floor.data || floor.loading || floor.error)) return;
  Object.assign(floor, { src, data: null, error: null });
  floor.loading = new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        if (floor.src === src) Object.assign(floor, { data: ctx.getImageData(0, 0, w, h).data, w, h });
        log(`floor image ${src} sampled at ${w}x${h}`);
      } catch (err) { floor.error = `unreadable: ${err.message}`; log(`floor image ${floor.error}`); }
      floor.loading = null;
      schedule();
      resolve();
    };
    img.onerror = () => { floor.error = "failed to load"; log(`floor image failed to load: ${src}`); floor.loading = null; resolve(); };
    img.src = src;
  });
}

/** Average floor colour [r, g, b] (0–1) over polygons (with holes; null if unknown). */
function floorAt(polys) {
  if (!floor.data || !polys?.length) return null;
  const r = canvas.dimensions.sceneRect;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const patch of polys) for (let i = 0; i < patch.length; i += 2) {
    x0 = Math.min(x0, patch[i]); x1 = Math.max(x1, patch[i]); y0 = Math.min(y0, patch[i + 1]); y1 = Math.max(y1, patch[i + 1]);
  }
  const sum = [0, 0, 0];
  let n = 0;
  const N = 12;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = x0 + (i + 0.5) / N * (x1 - x0), y = y0 + (j + 0.5) / N * (y1 - y0);
    if (!geo.pointInPolygons(polys, x, y)) continue;
    const u = Math.floor((x - r.x) / r.width * floor.w), v = Math.floor((y - r.y) / r.height * floor.h);
    if (u < 0 || v < 0 || u >= floor.w || v >= floor.h) continue;
    const o = (v * floor.w + u) * 4;
    sum[0] += floor.data[o]; sum[1] += floor.data[o + 1]; sum[2] += floor.data[o + 2]; n++;
  }
  return n ? sum.map(s => s / n / 255) : null;
}

/* -------------------------------------------- */
/*  Planning and building                       */
/* -------------------------------------------- */

const state = { sources: new Map(), plans: [], timer: null, last: 0, gfx: null, regions: [], regionsKey: null };

/** Sweeps depend only on walls: forget them when walls (or the scene / level) change. */
function forgetRegions() { state.regions = []; state.regionsKey = null; }

function schedule() {
  if (!active || state.timer) return;
  const wait = Math.max(0, THROTTLE - (Date.now() - state.last));
  state.timer = setTimeout(() => {
    state.timer = null;
    state.last = Date.now();
    try { rebuild(); } catch (err) { console.error(`${MODULE_ID} | bounce | failed to build bounce light`, err); }
  }, wait);
}

function colorOf(doc) {
  const c = doc?.config?.color;
  if (c === null || c === undefined || c === "") return [1, 1, 1];
  const n = typeof c === "number" ? c : typeof c === "string" ? Number.parseInt(c.replace("#", ""), 16) : Number(c);
  if (!Number.isFinite(n)) return [1, 1, 1];
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}
const toHex = ([r, g, b]) => (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);

/**
 * The level's walls as segments: those that stop light (with their bottom /
 * top elevations) and those that stop movement. Boundaries and darkness edges
 * aren't walls here. Open doors stop neither (their edge senses are none).
 */
function wallSegments(floorElev) {
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES;
  const NONE = S.NONE ?? 0, DISTANCE = S.DISTANCE ?? 40;
  const light = [], move = [];
  for (const edge of canvas.edges?.values?.() ?? []) {
    if (!edge?.a || !edge?.b || /bound|darkness/i.test(edge.type ?? "")) continue;
    const seg = { ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y };
    if ((edge.move ?? NONE) !== NONE) move.push(seg);
    const l = edge.light ?? NONE;
    if (l === NONE || l === DISTANCE) continue;
    let b = { bottom: -Infinity, top: Infinity };
    try { b = softHooks.wallBounds?.(edge, floorElev) ?? b; } catch { /* keep full height */ }
    light.push({ ...seg, bottom: b.bottom, top: b.top });
  }
  return { light, move };
}

function roomFrom(p, radius) {
  const Backend = CONFIG.Canvas.polygonBackends?.move;
  if (!Backend) return null;
  const poly = Backend.create({ x: p.x, y: p.y }, { type: "move", radius });
  return poly?.points ? [...poly.points] : null;
}

function clearSources() {
  canvas?.app?.ticker?.remove?.(followSun);
  for (const src of state.sources.values()) {
    try { src.destroy(); } catch (err) { console.error(MODULE_ID, err); }
    canvas.effects?.lightSources?.delete?.(src.sourceId);
  }
  state.sources.clear();
}

/** Directional lights with Bounce on: the dragged copy of a light rather than the light itself, while it's dragged. */
function bounceLights() {
  const byId = new Map();
  const layer = canvas.lighting;
  for (const light of [...(layer?.placeables ?? []), ...(layer?.preview?.children ?? [])]) {
    const doc = light?.document;
    if (!doc || lightKind(doc) !== "directional" || doc.hidden || !bounceFlags(doc).on || !light._penumbraDir) continue;
    if (!byId.has(doc.id) || light.isPreview) byId.set(doc.id, light);
  }
  return [...byId.values()];
}

const levelBottom = () => Number(canvas.level?.elevation?.bottom ?? 0) || 0;

function rebuild() {
  clearSources();
  state.plans = [];
  if (!canvas?.ready || !canvas.lighting) { drawDebug(); return; }
  const key = `${canvas.scene?.id}|${canvas.level?.id ?? ""}`;
  if (state.regionsKey !== key) { state.regions = []; state.regionsKey = key; }
  loadFloor();
  const g = canvas.dimensions.size;
  const radius = ROOM_REACH * g;
  const rect = canvas.dimensions.sceneRect;
  const floorElev = levelBottom();
  const Clipper = globalThis.ClipperLib;
  const lights = bounceLights();
  if (!lights.length || !Clipper) { drawDebug(); return; }
  const walls = wallSegments(floorElev);
  const pxPerUnit = g / (Number(canvas.dimensions.distance) || 5);
  for (const light of lights) {
    const doc = light.document, dir = light._penumbraDir, cfg = bounceFlags(doc);
    const t0 = performance.now();
    const before = state.regions.length;
    const lit = geo.sunLitArea({ rect, toLight: dir.toLight, altitude: Number(dir.altitude) || 45, floor: floorElev, pxPerUnit, segments: walls.light, parallelLit: parallelLitPolygon, Clipper });
    const rooms = geo.sunnyRooms({ lit, walls: walls.move, regions: state.regions, roomFrom: p => roomFrom(p, radius), radius, sceneRect: rect, minArea: g * g / 8, Clipper });
    // The sun softened: one bounce light per area, fading where the sun is (its mask: soft edges match).
    // Not softened: one per shaded part, clipped to it (hard edges, as the sun's).
    const fade = !!softHooks.maskOf?.(light.lightSource);
    // Every wall full height: the sun only through openings (what's missing from it came over walls, from the open sky).
    const litWalled = [parallelLitPolygon(rect, dir.toLight, walls.light)];
    const plan = geo.planBounce({
      lit, litWalled, rooms, floorAt, Clipper, minPiece: g * g / 2, lightColor: colorOf(doc), wholeRooms: fade,
      cfg: { strength: num(cfg.strength, geo.DEFAULTS.strength), floorBlend: num(cfg.floorBlend, 1), saturation: num(cfg.saturation, 1), toe: num(cfg.toe, geo.DEFAULTS.toe) }
    });
    for (const b of plan) { b.fade = fade; b.sun = light.lightSource; }
    state.plans.push({ light: doc.id, plan, lit, rooms });
    log(`light=${doc.id}${light.isPreview ? " (dragged)" : ""} walls=${walls.light.length}/${walls.move.length} areas=${rooms.length} parts=${plan.length} sweeps=${state.regions.length - before} ${rooms.map(r => r.poly.length / 2).join(",")} ms=${(performance.now() - t0).toFixed(1)}`);
    plan.forEach((b, i) => addSource(light, b, i));
  }
  if ([...state.sources.values()].some(s => s._penumbraBounce?.fade)) canvas.app?.ticker?.add?.(followSun);
  canvas.perception.update({ refreshLighting: true, refreshVision: true });
  drawDebug();
}

const num = (v, d) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));

function addSource(light, b, i) {
  const Cls = getSourceClass();
  const sourceId = `${MODULE_ID}.bounce.${light.document.id}.${i}`;
  const src = new Cls({ sourceId });
  src._penumbraBounce = b;
  src._penumbraSun = b.sun;
  const r = Math.max(b.radius + canvas.dimensions.size / 2, 1);
  src.initialize({
    x: b.origin.x, y: b.origin.y, elevation: levelBottom(),
    bright: r, dim: r, attenuation: 0, angle: 360, rotation: 0,
    color: toHex(b.tint), alpha: 1, luminosity: 0.5,
    walls: true, vision: false, disabled: false
  });
  setLift(src);
  if (typeof src.add === "function") src.add();
  else canvas.effects.lightSources.set(sourceId, src);
  state.sources.set(sourceId, src);
}

/* -------------------------------------------- */
/*  Debug drawing (rooms, sun patches)          */
/* -------------------------------------------- */

function drawDebug() {
  const want = debug || state.plans.some(p => visualized.has(p.light));
  if (!want || !canvas?.interface) {
    state.gfx?.parent?.removeChild(state.gfx);
    state.gfx?.destroy();
    state.gfx = null;
    return;
  }
  if (!state.gfx || state.gfx.destroyed) { state.gfx = new PIXI.Graphics(); state.gfx.eventMode = "none"; canvas.interface.addChild(state.gfx); }
  const gx = state.gfx.clear();
  const w = Math.max(2, canvas.dimensions.size / 25);
  for (const { light, plan } of state.plans) {
    if (!debug && !visualized.has(light)) continue;
    const drawn = new Set();
    for (const b of plan) {
      if (!drawn.has(b.room)) {
        drawn.add(b.room);
        gx.lineStyle(w, 0x00d0ff, 0.9).drawPolygon(b.room);
        if (b.patch) gx.lineStyle(w, 0xffe600, 0.9).drawPolygon(b.patch);
      }
      gx.lineStyle(0).beginFill(toHex(b.tint), 0.3).drawPolygon(b.piece).endFill();
      gx.beginFill(0xffffff, 0.9).drawCircle(b.origin.x, b.origin.y, w * 2).endFill();
    }
  }
}

/* -------------------------------------------- */
/*  Sheet section (directional lights)          */
/* -------------------------------------------- */

/** The Bounce section of a directional light's sheet. Fields named after the flags: live, previewed, reverted like the rest. */
export function buildSheetSection(doc, ui) {
  const f = bounceFlags(doc);
  const name = k => flagField(`${FLAG_KEY}.${k}`);
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-bounce";
  fieldset.dataset.pnKey = "pn:bounce";
  fieldset.innerHTML = `<legend><i class="fa-solid fa-sun pn-icon"></i>${L("Section")}</legend>
    <div class="pn-grid">
      ${ui.row(L("On"), L("OnHint"), `<input type="checkbox" name="${name("on")}" ${f.on ? "checked" : ""}>`)}
      ${ui.row(L("Strength"), L("StrengthHint"), ui.range(name("strength"), f.strength, 0, 2, 0.05, ""))}
      ${ui.row(L("FloorBlend"), L("FloorBlendHint"), ui.range(name("floorBlend"), f.floorBlend, 0, 1, 0.05, ""))}
      ${ui.row(L("Saturation"), L("SaturationHint"), ui.range(name("saturation"), f.saturation, 0, 3, 0.05, ""))}
      ${ui.row(L("Toe"), L("ToeHint"), ui.range(name("toe"), f.toe, 0, 1, 0.01, ""))}
    </div>`;
  const box = fieldset.querySelector(`[name="${name("on")}"]`);
  const sync = () => fieldset.querySelectorAll(".pn-row:not(:first-child)").forEach(r => r.classList.toggle("pn-na", !box.checked));
  box.addEventListener("change", sync);
  sync();
  return fieldset;
}

/* -------------------------------------------- */
/*  Lifecycle                                   */
/* -------------------------------------------- */

export function init() {
  debug = game.settings.get(MODULE_ID, S("debug"));
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  // A directional light re-initialized (moved, orbiting, edited): plan again (throttled).
  wrapPath(`${P}.initializeLightSource`, function (wrapped, ...args) {
    const out = wrapped(...args);
    if (lightKind(this.document) === "directional") schedule();
    return out;
  }, path => console.error(`${MODULE_ID} | bounce | can't patch ${path}: not found`));
  Hooks.on("canvasReady", () => { floor.src = null; forgetRegions(); schedule(); });
  Hooks.on("canvasTearDown", () => { clearTimeout(state.timer); state.timer = null; clearSources(); state.plans = []; forgetRegions(); drawDebug(); });
  for (const h of ["createWall", "updateWall", "deleteWall"]) Hooks.on(h, () => { forgetRegions(); schedule(); });
  Hooks.on("deleteAmbientLight", () => schedule());
  // A dragged directional light's copy goes away on drop / cancel.
  Hooks.on("destroyAmbientLight", light => { if (light?.isPreview && lightKind(light.document) === "directional") schedule(); });
  Hooks.on("updateAmbientLight", (doc, changes) => {
    if (lightKind(doc) === "directional" || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)) schedule();
  });
  Hooks.on("penumbraVisualize", () => drawDebug());
  active = true;
}

export function ready() {
  return {
    /** Plan and build again now (normally automatic). */
    refresh: () => { clearTimeout(state.timer); state.timer = null; rebuild(); },
    /** What was built: per light, its enclosed areas (size, sun share, lift, floor and tint colours) and how many shaded parts got light. */
    diagnose: () => {
      const hex = c => (c ? `#${toHex(c).toString(16).padStart(6, "0")}` : null);
      const g = canvas.dimensions?.size ?? 100;
      const out = state.plans.map(({ light, plan, rooms }) => ({
        light, areas: rooms.length,
        rooms: [...new Set(plan.map(b => b.room))].map(room => {
          const parts = plan.filter(b => b.room === room), b = parts[0];
          const c = geo.polygonCentroid(room);
          return {
            at: [Math.round(c.x / g), Math.round(c.y / g)], squares: Math.round(b.roomArea / (g * g)), sunShare: +(b.litArea / b.roomArea).toFixed(3),
            lift: +b.lift.toFixed(3), openToSky: +(b.open ?? 0).toFixed(2), albedo: +b.albedo.toFixed(2), floor: hex(b.floor), tint: hex(b.tint), shadedParts: parts.length
          };
        })
      }));
      const report = { sources: state.sources.size, regions: state.regions.length, floor: { src: floor.src, sampled: !!floor.data, error: floor.error }, shaderFailures: { ...shaderFailures }, lights: out };
      console.log(`${MODULE_ID} | bounce`, report);
      return report;
    },
    _test: { injectLift, planBounce: geo.planBounce, state, followSun }
  };
}
