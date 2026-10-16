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
 *   source: flat, clipped to that part, scaled down to the lift in its shaders.
 *   Diffuse: no wall sweep and no Soft Shadows mask of its own (it fills its
 *   part, round corners too). Real light sources, so they count for vision.
 * Rebuilt (throttled) when a light re-initializes (moves, orbits, is dragged,
 * sheet edits) or the canvas is drawn; while walls move, nothing until they
 * settle. A bounce light whose area comes out the same is kept as it is.
 *
 * Settings: bounce.enabled (world master toggle, off by default while
 * experimental), bounce.debug (client: log, draw areas and patches).
 * Doesn't import other features: reads Directional's direction off the
 * placeable and wall heights through softHooks.
 */

import { MODULE_ID, makeLogger, readFlag, flagField, wrapPath, lightKind, softHooks, visualized, quality, debugOn } from "./shared.js";
import * as geo from "./bounce-geometry.js";
import { parallelLitPolygon } from "./directional-geometry.js";

const FEATURE = "bounce";
const FLAG_KEY = "bounce";
const S = k => `${FEATURE}.${k}`;
const L = k => game.i18n.localize(`PENUMBRA.Bounce.${k}`);

/** How far an enclosed area may reach (grid squares) before it counts as outdoors. */
const ROOM_REACH = 40;
/**
 * Rebuild at most this often (ms): moving token lights, an orbiting sun and a
 * Slow Doors door sliding all ask many times a second. Follows the Quality
 * setting (400 ms at Lowest to 70 ms at Highest).
 */
const throttle = () => quality().bounceMs;

let active = false;
let debug = false;
const { log } = makeLogger("bounce", () => debug);

export const isActive = () => active;

/*
 * Settings, three levels (each fills in what the one above leaves blank):
 * - world (module settings): the look (strength, toe, floor colour,
 *   saturation) and which kinds of light bounce (directional, spotlights,
 *   point lights, token lights);
 * - scene (flags.penumbra.bounce on the Scene, from its config sheet): any
 *   of the same, blank = the world's;
 * - light (flags.penumbra.bounce on the light): mode "default" (as its kind
 *   does in this scene) / "on" / "off", and, with `override` ticked, its own look.
 */
const LOOK = ["strength", "floorBlend", "toe"];
const KINDS = { directional: "directional", spot: "spot", point: "point", token: "tokens" };
const worldGet = k => { try { return game.settings.get(MODULE_ID, S(k)); } catch { return undefined; } };
const sceneBounce = () => canvas?.scene?.flags?.[MODULE_ID]?.[FLAG_KEY] ?? {};
const given = v => v !== null && v !== undefined && v !== "";

/** The look for this scene: the world's, with the scene's values over it. */
export function sceneLook() {
  const out = { ...geo.DEFAULTS }, sc = sceneBounce();
  for (const k of LOOK) {
    const w = Number(worldGet(k));
    if (Number.isFinite(w)) out[k] = w;
    if (given(sc[k]) && Number.isFinite(Number(sc[k]))) out[k] = Number(sc[k]);
  }
  return out;
}

/** Does this kind of light ("directional", "spot", "point", "token") bounce in this scene, by default? */
function kindBounces(kind) {
  const key = KINDS[kind];
  if (!key) return false;
  const sc = sceneBounce()[key];
  if (sc === true || sc === "on") return true;
  if (sc === false || sc === "off") return false;
  return !!worldGet(key);
}

/** A light's own bounce mode: "default" | "on" | "off" (an old `on` checkbox counts as on / off). */
function modeOf(own) {
  if (["on", "off", "default"].includes(own?.mode)) return own.mode;
  if (own?.on === true) return "on";
  if (own?.on === false) return "off";
  return "default";
}

/** A light's bounce config, resolved: { on, mode, override, strength, floorBlend, toe }. */
export function bounceFlags(doc) {
  const own = readFlag(doc, FLAG_KEY) ?? {};
  const out = sceneLook();
  const mode = modeOf(own);
  const k = lightKind(doc);
  out.mode = mode;
  out.override = !!own.override;
  out.on = mode === "on" || (mode === "default" && kindBounces(k === "target" ? null : k));
  if (out.override) for (const key of LOOK) if (given(own[key]) && Number.isFinite(Number(own[key]))) out[key] = Number(own[key]);
  return out;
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
  for (const [k, def] of [["directional", true], ["spot", true], ["point", false]]) {
    game.settings.register(MODULE_ID, S(k), {
      name: `PENUMBRA.Bounce.Kinds.${k}.Name`, hint: `PENUMBRA.Bounce.Kinds.${k}.Hint`,
      scope: "world", config: true, type: Boolean, default: def,
      onChange: () => { if (active) schedule(); }
    });
  }
  game.settings.register(MODULE_ID, S("tokens"), {
    name: "PENUMBRA.Bounce.Tokens.Name",
    hint: "PENUMBRA.Bounce.Tokens.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => { if (active) schedule(); }
  });
  const range = (k, def, max, step) => game.settings.register(MODULE_ID, S(k), {
    name: `PENUMBRA.Bounce.Default${k[0].toUpperCase()}${k.slice(1)}.Name`,
    hint: `PENUMBRA.Bounce.Default${k[0].toUpperCase()}${k.slice(1)}.Hint`,
    scope: "world", config: true, type: Number, default: def, range: { min: 0, max, step },
    onChange: () => { if (active) schedule(); }
  });
  range("strength", geo.DEFAULTS.strength, 2, 0.05);
  range("toe", geo.DEFAULTS.toe, 1, 0.01);
  range("floorBlend", geo.DEFAULTS.floorBlend, 1, 0.05);
}

/* -------------------------------------------- */
/*  Shaders: scale the light down to the lift   */
/* -------------------------------------------- */

/*
 * Each layer's output is scaled by bounceFactor(vUvs) (bounceLift × form, halo, sun share): its share
 * of the lift (see setLift), and, for the layers Foundry adds up (colour),
 * where the sun itself is (its Soft Shadows mask: bounceSunMask over
 * bounceSunRect, in this light's own vUvs) the bounce fades out by as much,
 * so the sun patch isn't tinted twice. bounceSunOn 0: no fade.
 */
/*
 * The bounce's form (bounceForm(vUvs), same maths as geo.formAt): darker at
 * the foot of the area's walls (occlusion; corners get two walls' worth), and
 * brighter near where the light lands (glow), dimmer far from it. All in this
 * light's own vUvs: walls as segments (a.xy, b.xy), patches as circles
 * (centre.xy, radius, weight), bounceFormReach = (occlusion reach, glow reach,
 * cap: the most of full light the bounce may reach).
 */
const FORM_GLSL = `
uniform vec4 bounceWalls[${geo.MAX_WALLS}];
uniform float bounceWallCount;
uniform vec4 bouncePatches[${geo.MAX_PATCHES}];
uniform float bouncePatchCount;
uniform vec3 bounceFormReach;
float bounceFormD(vec2 uv, float lift, out float dWall) {
  float occ = 1.0;
  dWall = 1e9;
  if (bounceFormReach.x > 0.0) {
    for (int i = 0; i < ${geo.MAX_WALLS}; i++) {
      if (float(i) >= bounceWallCount) break;
      vec4 w = bounceWalls[i];
      vec2 ab = w.zw - w.xy;
      float t = clamp(dot(uv - w.xy, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
      float d = length(uv - w.xy - ab * t);
      dWall = min(dWall, d);
      occ *= 1.0 - ${geo.FORM.aoDepth.toFixed(3)} * (1.0 - smoothstep(0.0, bounceFormReach.x, d));
    }
  }
  float glow = 1.0;
  if (bouncePatchCount > 0.5 && bounceFormReach.y > 0.0) {
    float g = 0.0;
    for (int i = 0; i < ${geo.MAX_PATCHES}; i++) {
      if (float(i) >= bouncePatchCount) break;
      vec4 p = bouncePatches[i];
      g = max(g, p.w * (1.0 - smoothstep(0.0, bounceFormReach.y, max(0.0, length(uv - p.xy) - p.z))));
    }
    glow = ${geo.FORM.glowLow.toFixed(3)} + ${(geo.FORM.glowHigh - geo.FORM.glowLow).toFixed(3)} * g;
  }
  return min(occ * glow, bounceFormReach.z / max(lift, 1e-3));
}
float bounceForm(vec2 uv, float lift) { float d; return bounceFormD(uv, lift, d); }
`;
const FORM_UNIFORMS = () => ({
  bounceWalls: new Float32Array(4 * geo.MAX_WALLS), bounceWallCount: 0,
  bouncePatches: new Float32Array(4 * geo.MAX_PATCHES), bouncePatchCount: 0,
  bounceFormReach: new Float32Array([0, 0, 1])
});

/*
 * Where the bounce meets the sun patch (lights softened by Soft Shadows):
 * - Colour (added up by Foundry): the bounce adds only what the sun's own
 *   colour doesn't already give there, max(sun, bounce) instead of a fade by
 *   the mask (that fade dipped below both in the outer penumbra: a dark line
 *   round the patch once Strength went up). A little stays inside the patch
 *   (FORM.sunKeep: it glows a touch).
 * - Brightness (brightest light wins): a halo just outside the patch, from how
 *   much sun the mask shows within ~a square around the point (16 taps), so it
 *   follows the patch's real shape; faded next to the area's walls (sun beyond
 *   them mustn't leak in). Capped (bounceHaloCap).
 */
const bounceGlsl = tex => `
${FORM_GLSL}
uniform float bounceLift;
uniform vec3 bounceTint;
uniform sampler2D bounceSunMask;
uniform vec4 bounceSunRect;
uniform float bounceSunOn;      // colour layers: share with the sun's colour
uniform float bounceSunAlpha;   // the sun's colour intensity
uniform float bounceSunDark;    // the sun's shadow darkness
uniform float bounceHalo;       // brightness: halo gain (0 = none)
uniform float bounceHaloCap;
uniform float bounceHaloR;      // inner tap radius, this light's uvs
float bounceSunAt(vec2 uv) {
  vec2 q = (uv - bounceSunRect.xy) / bounceSunRect.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 0.0;
  vec4 m = ${tex}(bounceSunMask, q);
  return (1.0 - m.r) * (1.0 - clamp(2.0 * m.g - 1.0, 0.0, 1.0));
}
float bounceNearSun(vec2 uv) {
  float s = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398 + 0.3927;
    vec2 d = vec2(cos(a), sin(a)) * bounceHaloR;
    s += bounceSunAt(uv + d) + 0.6 * bounceSunAt(uv + 2.0 * d);
  }
  return s / 12.8;
}
float bounceFactor(vec2 uv) {
  float dWall;
  float x = bounceLift * bounceFormD(uv, bounceLift, dWall);
  if (bounceHalo > 0.0) {
    float fade = bounceFormReach.x > 0.0 ? smoothstep(0.15 * bounceFormReach.x, bounceFormReach.x, dWall) : 1.0;
    x = max(x, min(bounceHaloCap, x + bounceHalo * bounceNearSun(uv) * fade));
  }
  if (bounceSunOn > 0.5) {
    float sun = 1.0 - bounceSunDark * (1.0 - bounceSunAt(uv));
    x *= max(${geo.FORM.sunKeep.toFixed(3)}, 1.0 - bounceSunAlpha * sun / max(x, 1e-3));
  }
  return x;
}
`;
const BOUNCE_UNIFORMS = () => ({ ...FORM_UNIFORMS(), bounceLift: 0, bounceTint: new Float32Array([1, 1, 1]), bounceSunMask: globalThis.PIXI?.Texture?.WHITE ?? null,
  bounceSunRect: new Float32Array([0, 0, 1, 1]), bounceSunOn: 0, bounceSunAlpha: 0.5, bounceSunDark: 1, bounceHalo: 0, bounceHaloCap: 0.8, bounceHaloR: 0.01 });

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
  const factor = src.includes("vUvs") ? "bounceFactor(vUvs)" : "bounceLift";
  return `${src.slice(0, mainIdx)}${bounceGlsl(es3 ? "texture" : "texture2D")}${src.slice(mainIdx, close)}\n  ${out}.rgb *= bounceTint;\n  ${out} *= ${factor};\n${src.slice(close)}`;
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
  return { texture: mask.texture, rect: [(rx - x0) / (2 * r), (ry - y0) / (2 * r), rw / (2 * r), rh / (2 * r)], darkness: mask.darkness };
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
 *   smooth), keeping a little inside it (FORM.sunKeep: the patch glows a
 *   touch). At the lights' own colour intensity (their Intensity / alpha):
 *   adding it at full strength washed rooms out past their own light.
 * - background: as the coloration.
 */

/** Which layer of a source a shader belongs to ("illumination", "coloration", "background"). */
function layerOf(src, shader) {
  for (const [k, l] of Object.entries(src.layers ?? {})) if (l?.shader === shader || l?.mesh?.shader === shader) return k;
  return null;
}

/**
 * This light's form uniforms (walls of its area, patches, reaches) in its own
 * vUvs; cached on the source until its plan or position changes.
 */
function formFor(src) {
  const b = src._penumbraBounce;
  const r = src.radius || src.data?.dim || 1, x0 = (src.data?.x ?? 0) - r, y0 = (src.data?.y ?? 0) - r, k = 1 / (2 * r);
  const key = `${b?.cap}|${b?.room?.length}|${b?.patches?.map(p => `${p.x | 0},${p.y | 0},${p.r | 0},${p.w.toFixed(2)}`).join(";")}|${x0}|${y0}|${r}`;
  if (src._penumbraForm?.key === key) return src._penumbraForm;
  const g = canvas?.dimensions?.size || 100;
  const walls = b?.room ? geo.roomEdges(b.room) : [];
  const W = new Float32Array(4 * geo.MAX_WALLS);
  walls.forEach(([ax, ay, bx, by], i) => W.set([(ax - x0) * k, (ay - y0) * k, (bx - x0) * k, (by - y0) * k], 4 * i));
  const patches = b?.patches ?? [];
  const P = new Float32Array(4 * geo.MAX_PATCHES);
  patches.forEach((p, i) => P.set([(p.x - x0) * k, (p.y - y0) * k, p.r * k, p.w], 4 * i));
  let reach = 0;
  const o = b?.origin ?? { x: src.data?.x ?? 0, y: src.data?.y ?? 0 };
  for (let i = 0; i < (b?.room?.length ?? 0); i += 2) reach = Math.max(reach, Math.hypot(b.room[i] - o.x, b.room[i + 1] - o.y));
  const F = geo.FORM;
  const glowReach = Math.min(F.glowMax * g, Math.max(F.glowMin * g, F.glowShare * reach));
  src._penumbraForm = {
    key, bounceWalls: W, bounceWallCount: walls.length, bouncePatches: P, bouncePatchCount: patches.length,
    bounceFormReach: new Float32Array([F.aoReach * g * k, glowReach * k, Number(b?.cap) || F.capBright])
  };
  return src._penumbraForm;
}
const FORM_KEYS = ["bounceWalls", "bounceWallCount", "bouncePatches", "bouncePatchCount", "bounceFormReach"];

/** The lift as drawn: the planned lift (0–1) scaled to the light's cap (never past that share of full light). */
function drawnLift(src) {
  const b = src._penumbraBounce;
  return (b?.lift ?? 0) * (Number(b?.cap) || geo.FORM.capBright);
}

function setLift(src, shaders) {
  const lift = drawnLift(src);
  const form = formFor(src);
  const sun = src._penumbraBounce?.fade ? sunMaskFor(src) : null;
  const list = shaders ?? Object.values(src.layers ?? {}).map(l => l?.shader ?? l?.mesh?.shader).filter(Boolean);
  for (const s of list) {
    const u = s?.uniforms;
    if (!u || !("bounceLift" in u)) continue;
    // Foundry takes the brightest light per point in the illumination and background layers, and adds up
    // (screens) the coloration: only the colour shares with the sun's; the other two keep their lift (a fade
    // there left a dark band round the patch, where neither light was at full).
    const layer = layerOf(src, s);
    const brightness = layer === "illumination";
    const maxBlended = brightness || layer === "background";
    u.bounceLift = maxBlended ? lift : Math.min(1, lift * (Number(src._penumbraBounce?.alpha) || 0.5));
    if ("bounceWalls" in u) for (const k of FORM_KEYS) u[k] = form[k];
    // The brightness itself takes the tint (the floor's colour): Foundry's colour layer alone is too subtle.
    if ("bounceTint" in u) {
      const t = brightness ? (src._penumbraBounce?.tint ?? [1, 1, 1]) : [1, 1, 1];
      if (u.bounceTint instanceof Float32Array) u.bounceTint.set(t); else u.bounceTint = new Float32Array(t);
    }
    if (!("bounceSunOn" in u)) continue;
    // No share with the sun's colour any more: Foundry's colour layer doesn't add up the simple way that share
    // assumed, and it still left a dark border with directional lights (spotlights, which never shared, had none).
    u.bounceSunOn = 0;
    const b = src._penumbraBounce;
    const bright = (Number(b?.cap) || geo.FORM.capBright) >= geo.FORM.capBright;
    // Halo: brightness only, where the sun's mask is there to show the patch.
    u.bounceHalo = sun && maxBlended ? lift * geo.FORM.haloGain : 0;
    u.bounceHaloCap = bright ? geo.FORM.haloCapBright : geo.FORM.haloCapDim;
    if (sun) {
      u.bounceSunMask = sun.texture;
      if (u.bounceSunRect instanceof Float32Array) u.bounceSunRect.set(sun.rect);
      else u.bounceSunRect = new Float32Array(sun.rect);
      u.bounceSunDark = sun.darkness ?? 1;
      u.bounceSunAlpha = Number(b?.sunAlpha) || 0.5;
      const r = src.radius || src.data?.dim || 1;
      u.bounceHaloR = geo.FORM.haloReach * (canvas?.dimensions?.size || 100) / (2 * r);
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

let BounceLightSource = null;

/*
 * A bounce light is diffuse: it fills its area (wrapping round corners, as
 * bounced light does) and needs no shadows of its own. So it never sweeps
 * walls (walls: false; its lit area is its part of the area) and has no Soft
 * Shadows mask: walls moving cost it nothing, and it is only replaced when its
 * area changes, once the walls have settled.
 */
function getSourceClass() {
  if (BounceLightSource) return BounceLightSource;
  const Base = foundry.canvas.sources.PointLightSource;
  BounceLightSource = class BounceLightSource extends Base {
    /** Soft Shadows' shadow overlay: lifts its area by this share (never counts as missing light). */
    static penumbraLiftOnly = true;
    _penumbraLift() { return drawnLift(this); }
    /** The lights it bounces (their shadow overlay covers its whole area evenly, as a sun's does). */
    _penumbraFeeds() { return this._penumbraBounce?.feeds ?? []; }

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

    /** Its part of the area (no wall sweep: walls: false gives the plain circle). */
    _createShapes() {
      super._createShapes();
      const part = this._penumbraBounce?.piece;
      if (this.shape?.points && part) {
        const clipped = largestOf(geo.clip("intersection", [this.shape.points], [part], globalThis.ClipperLib));
        replaceShapePoints(this.shape, clipped ?? [this.x, this.y, this.x + 0.5, this.y, this.x, this.y + 0.5]);
      }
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
  // Never Scene#background: deprecated in v14 (a shim that warns), and a level always has its own.
  return lvl?.background?.src || null;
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

const state = { sources: new Map(), plans: [], merged: [], timer: null, last: 0, gfx: null, regions: [], regionsKey: null };

/** Sweeps depend only on walls: forget them when walls change. Bounce lights whose area comes out the same are kept. */
function forgetRegions() { state.regions = []; }

/*
 * Walls moving, whatever moves them (a door module, animated walls, a macro,
 * wall edits): the bounce lights stay exactly as they are while it lasts (no
 * planning, no new lights, no lighting refresh), and areas are worked out
 * again once the walls have been still for WALLS_SETTLE_MS. Two signals, both
 * generic: wall documents changing (hooks), and Soft Shadows noticing an edge
 * that moved or appeared (any module that changes edges in place).
 */
const WALLS_SETTLE_MS = 300;
function wallsMoving() {
  state.movingUntil = performance.now() + WALLS_SETTLE_MS;
  waitForWalls();
}
/** How long until the walls count as still (0: still now). */
function wallsBusyFor(now = performance.now()) {
  const moved = softHooks.edgesMovedAt?.() ?? -Infinity;
  return Math.max(0, (state.movingUntil ?? 0) - now, moved + WALLS_SETTLE_MS - now);
}
/** Re-check once the walls should have settled; then forget the sweeps and plan again. */
function waitForWalls() {
  if (state.settleTimer) return;
  state.settleTimer = setTimeout(() => {
    state.settleTimer = null;
    if (wallsBusyFor() > 0) { waitForWalls(); return; }
    state.movingUntil = 0;
    state.wallsDirty = false;
    forgetRegions();
    schedule();
  }, Math.max(16, wallsBusyFor()) + 20);
}

function schedule() {
  if (!active || state.timer) return;
  // Walls moving: nothing until they settle (then the sweeps are redone once).
  if (wallsBusyFor() > 0) { state.wallsDirty = true; waitForWalls(); return; }
  const wait = Math.max(0, throttle() - (Date.now() - state.last));
  state.timer = setTimeout(() => {
    state.timer = null;
    state.last = Date.now();
    try { rebuild(); } catch (err) { console.error(`${MODULE_ID} | bounce | failed to build bounce light`, err); }
  }, wait);
}

function colorOf(doc) {
  const c = doc?.config?.color ?? doc?.light?.color;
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

function destroySource(src) {
  try { src.destroy(); } catch (err) { console.error(MODULE_ID, err); }
  canvas.effects?.lightSources?.delete?.(src.sourceId);
}

function clearSources() {
  canvas?.app?.ticker?.remove?.(followSun);
  for (const src of state.sources.values()) destroySource(src);
  state.sources.clear();
}

const OURS = `${MODULE_ID}.bounce.`;

/**
 * The lights that bounce, on the level being viewed, as emitters:
 * { key, kind, doc, source, light } (kind "sun" | "spot" | "point" | "token").
 * - Ambient lights with Bounce on (their own flag): directional ones (the sun
 *   model), spotlights (their pool), point lights.
 * - Token lights, when the world's "Token lights bounce" is on.
 * A dragged light counts as its copy (core hides the light itself meanwhile).
 */
function emitters() {
  const tokens = kindBounces("token");
  const byKey = new Map();
  for (const source of canvas.effects?.lightSources?.values?.() ?? []) {
    if (!source || String(source.sourceId ?? "").startsWith(OURS)) continue;
    if (source.isGlobal || /global/i.test(source.constructor?.name ?? "")) continue;
    if (source.active === false || source.data?.disabled) continue;
    const light = source.object, doc = light?.document;
    if (!doc) continue;
    let kind = null;
    if (doc.documentName === "Token") kind = tokens && !doc.hidden ? "token" : null;
    else if (doc.documentName === "AmbientLight" && !doc.hidden && bounceFlags(doc).on) {
      const k = lightKind(doc);
      kind = k === "directional" ? (light._penumbraDir ? "sun" : null) : k === "spot" ? "spot" : k === "point" ? "point" : null;
    }
    if (!kind) continue;
    const key = `${doc.documentName}.${doc.id}`;
    if (!byKey.has(key) || light.isPreview) byKey.set(key, { key, kind, doc, source, light });
  }
  return [...byKey.values()];
}

/** Bounding box of flat polygons: [x0, y0, x1, y1]. */
function bboxOf(polys) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (let i = 0; i < p.length; i += 2) {
    x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
  }
  return [x0, y0, x1, y1];
}
/** A short signature of a flat polygon (rounded to half a pixel). */
function polySig(p) {
  if (!p?.length) return "0";
  let h1 = p.length, h2 = 7;
  for (let i = 0; i < p.length; i++) { const v = Math.round(p[i] * 2); h1 = (h1 * 31 + v) | 0; h2 = (h2 * 131 + v + i) % 2147483647; }
  return `${p.length}:${(h1 >>> 0).toString(36)}:${h2.toString(36)}`;
}
const segInBox = (s, [x0, y0, x1, y1], pad) => Math.max(s.ax, s.bx) >= x0 - pad && Math.min(s.ax, s.bx) <= x1 + pad && Math.max(s.ay, s.by) >= y0 - pad && Math.min(s.ay, s.by) <= y1 + pad;

/** A circle as a flat polygon. */
function circle(x, y, r, n = 48) {
  const out = [];
  for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n; out.push(x + r * Math.cos(t), y + r * Math.sin(t)); }
  return out;
}

/**
 * What one emitter contributes: where its light lands (lit), the enclosed
 * areas that holds, and its plan (whole areas, or shaded parts for an
 * unsoftened sun). Lamps and token lights: their own lit area as Foundry's
 * walls cut it, its bright part counting fully and its dim ring half.
 */
function planEmitter(e, ctx) {
  const { g, radius, rect, floorElev, walls, pxPerUnit, Clipper } = ctx;
  const cfg = e.kind === "token" ? sceneLook() : bounceFlags(e.doc);
  const conf = { strength: num(cfg.strength, geo.DEFAULTS.strength), floorBlend: num(cfg.floorBlend, 1), toe: num(cfg.toe, geo.DEFAULTS.toe) };
  const lightColor = colorOf(e.doc);
  let lit, litWalled = null, fade = false, moveWalls = walls.move;
  if (e.kind === "sun") {
    const dir = e.light._penumbraDir;
    lit = geo.sunLitArea({ rect, toLight: dir.toLight, altitude: Number(dir.altitude) || 45, floor: floorElev, pxPerUnit, segments: walls.light, parallelLit: parallelLitPolygon, Clipper });
    // Every wall full height: the sun only through openings (what's missing came over walls, from the open sky).
    litWalled = [parallelLitPolygon(rect, dir.toLight, walls.light)];
    fade = !!softHooks.maskOf?.(e.source);
  } else {
    const hard = softHooks.hardShapeOf?.(e.source) ?? e.source.shape?.points;
    if (!(hard?.length >= 6)) return null;
    lit = [[...hard]];
    // Only the walls near this light matter for cutting its lit area apart.
    const box = bboxOf(lit);
    moveWalls = walls.move.filter(s => segInBox(s, box, g));
    // A lamp's dim ring counts half: scale its strength by how much of its lit area is bright.
    if (e.kind !== "spot") {
      const d = e.source.data ?? {}, bright = Number(d.bright) || 0;
      const total = geo.polysArea(lit);
      const brightArea = bright > 0 ? geo.polysArea(geo.clip("intersection", lit, [circle(d.x, d.y, bright)], Clipper)) : 0;
      if (total > 0) conf.strength *= 0.5 + 0.5 * Math.min(1, brightArea / total);
    }
  }
  const rooms = geo.sunnyRooms({ lit, walls: moveWalls, regions: state.regions, roomFrom: p => roomFrom(p, radius), radius, sceneRect: rect, minArea: g * g / 8, Clipper });
  // Lamps, spotlights and softened suns: one bounce light per area (merged with other lights there).
  const whole = e.kind !== "sun" || fade;
  const plan = geo.planBounce({ lit, litWalled, rooms, floorAt, Clipper, minPiece: g * g / 2, lightColor, wholeRooms: whole, cfg: conf });
  // The most it may lift (a share of full light: a bright source more than a dim one), and its colour intensity.
  const dimSource = e.kind === "point" || e.kind === "token" || (e.kind === "spot" && e.source?.data?.bright === 0);
  const cap = dimSource ? geo.FORM.capDim : geo.FORM.capBright;
  const alpha = Math.min(1, Math.max(0, Number(e.doc?.config?.alpha ?? e.doc?.light?.alpha ?? 0.5)));
  for (const b of plan) { b.fade = e.kind === "sun" && fade; b.sun = e.kind === "sun" ? e.source : null; b.sunAlpha = e.kind === "sun" ? alpha : undefined; b.emitter = e.key; b.feed = e.source; b.cap = cap; b.alpha = alpha; }
  return { emitter: e.key, kind: e.kind, plan, lit, rooms };
}

const levelBottom = () => Number(canvas.level?.elevation?.bottom ?? 0) || 0;

function rebuild() {
  state.plans = [];
  state.merged = [];
  if (!canvas?.ready || !canvas.lighting) { clearSources(); drawDebug(); return; }
  const key = `${canvas.scene?.id}|${canvas.level?.id ?? ""}`;
  if (state.regionsKey !== key) { state.regions = []; state.regionsKey = key; clearSources(); }
  loadFloor();
  const Clipper = globalThis.ClipperLib;
  const list = Clipper ? emitters() : [];
  if (!list.length) { clearSources(); finish(); return; }
  const g = canvas.dimensions.size;
  const floorElev = levelBottom();
  const ctx = {
    g, radius: ROOM_REACH * g, rect: canvas.dimensions.sceneRect, floorElev, Clipper,
    walls: wallSegments(floorElev), pxPerUnit: g / (Number(canvas.dimensions.distance) || 5)
  };
  const t0 = performance.now();
  const before = state.regions.length;
  for (const e of list) {
    try {
      const p = planEmitter(e, ctx);
      if (p) state.plans.push(p);
    } catch (err) { console.error(`${MODULE_ID} | bounce | failed to plan ${e.key}`, err); }
  }
  state.merged = geo.mergeByRoom(state.plans.flatMap(p => p.plan));
  // Keep the bounce lights whose area is the same; only their lift and tint change (no new sweep, no new shadows).
  // Keyed by the area's shape (not its index): a door that changed one room leaves the others' lights alone.
  for (const b of state.merged) b.sig = `${polySig(b.room)}|${polySig(b.piece)}`;
  const want = new Map();
  for (const b of state.merged) {
    let id = b.whole ? `${OURS}area.${b.sig}` : `${OURS}part.${b.emitters[0]}.${b.sig}`;
    for (let n = 2; want.has(id); n++) id = `${id}~${n}`;
    want.set(id, b);
  }
  let kept = 0, made = 0, removed = 0;
  for (const [id, src] of state.sources) {
    const b = want.get(id);
    if (b && src._penumbraBounce?.sig === b.sig) continue;
    destroySource(src);
    state.sources.delete(id);
    removed++;
  }
  for (const [id, b] of want) {
    const src = state.sources.get(id);
    if (src) { updateSource(src, b); kept++; }
    else { addSource(id, b); made++; }
  }
  log(`emitters=${list.length} (${list.map(e => e.kind).join(",")}) areas=${state.merged.length} kept=${kept} new=${made} sweeps=${state.regions.length - before} ms=${(performance.now() - t0).toFixed(1)}`);
  if (made || removed) canvas.perception.update({ refreshLighting: true, refreshVision: true });
  finish();
}

function finish() {
  canvas?.app?.ticker?.remove?.(followSun);
  if ([...state.sources.values()].some(s => s._penumbraBounce?.fade)) canvas.app?.ticker?.add?.(followSun);
  drawDebug();
}

const num = (v, d) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));

/** Same area, new numbers (a light moved in it, the sun moved): uniforms only, no new sweep or shadows. */
function updateSource(src, b) {
  src._penumbraBounce = b;
  src._penumbraSun = b.sun;
  setLift(src);
}

function addSource(sourceId, b) {
  const Cls = getSourceClass();
  const src = new Cls({ sourceId });
  src._penumbraBounce = b;
  src._penumbraSun = b.sun;
  const r = Math.max(b.radius + canvas.dimensions.size / 2, 1);
  src.initialize({
    x: b.origin.x, y: b.origin.y, elevation: levelBottom(),
    bright: r, dim: r, attenuation: 0, angle: 360, rotation: 0,
    color: toHex(b.tint), alpha: 1, luminosity: 0.5,
    walls: false, vision: false, disabled: false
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
  const want = debug || state.plans.some(p => visualized.has(p.emitter.split(".")[1]));
  if (!want || !canvas?.interface) {
    state.gfx?.parent?.removeChild(state.gfx);
    state.gfx?.destroy();
    state.gfx = null;
    return;
  }
  if (!state.gfx || state.gfx.destroyed) { state.gfx = new PIXI.Graphics(); state.gfx.eventMode = "none"; canvas.interface.addChild(state.gfx); }
  const gx = state.gfx.clear();
  const w = Math.max(2, canvas.dimensions.size / 25);
  const shown = b => debug || b.emitters.some(k => visualized.has(k.split(".")[1]));
  for (const b of state.merged) {
    if (!shown(b)) continue;
    gx.lineStyle(w, 0x00d0ff, 0.9).drawPolygon(b.room);
    gx.lineStyle(0).beginFill(toHex(b.tint), 0.25).drawPolygon(b.piece).endFill();
    gx.beginFill(0xffffff, 0.9).drawCircle(b.origin.x, b.origin.y, w * 2).endFill();
  }
  for (const p of state.plans) {
    if (!debug && !visualized.has(p.emitter.split(".")[1])) continue;
    for (const b of p.plan) if (b.patch) gx.lineStyle(w, 0xffe600, 0.9).drawPolygon(b.patch);
  }
}

/* -------------------------------------------- */
/*  Sheet section (directional lights)          */
/* -------------------------------------------- */

/**
 * The Bounce section of a light's sheet: Bounce (default for its kind in this
 * scene / on / off) and "Override look"; the look's sliders show the values
 * in use and are only editable (and saved) with Override ticked. Fields named
 * after the flags: live, previewed, reverted like the rest.
 */
export function buildSheetSection(doc, ui) {
  const f = bounceFlags(doc);
  const name = k => flagField(`${FLAG_KEY}.${k}`);
  const kind = lightKind(doc);
  const byDefault = kindBounces(kind) ? L("ModeDefaultOn") : L("ModeDefaultOff");
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-bounce";
  fieldset.dataset.pnKey = "pn:bounce";
  fieldset.innerHTML = `<legend><i class="fa-solid fa-sun pn-icon"></i>${L("Section")}</legend>
    <div class="pn-grid">
      ${ui.row(L("On"), L("OnHint"), ui.select(name("mode"), f.mode, [["default", byDefault], ["on", L("ModeOn")], ["off", L("ModeOff")]]))}
      ${ui.row(L("Override"), L("OverrideHint"), `<input type="checkbox" name="${name("override")}" ${f.override ? "checked" : ""}>`, { cls: "pn-bounce-override" })}
      ${ui.row(L("Strength"), L("StrengthHint"), ui.range(name("strength"), f.strength, 0, 2, 0.05, ""), { cls: "pn-bounce-look" })}
      ${ui.row(L("FloorBlend"), L("FloorBlendHint"), ui.range(name("floorBlend"), f.floorBlend, 0, 1, 0.05, "", { ends: [L("ColourLight"), L("ColourFloor")] }), { cls: "pn-bounce-look" })}
      ${ui.row(L("Toe"), L("ToeHint"), ui.range(name("toe"), f.toe, 0, 1, 0.01, ""), { cls: "pn-bounce-look" })}
    </div>`;
  const mode = fieldset.querySelector(`[name="${name("mode")}"]`);
  const over = fieldset.querySelector(`[name="${name("override")}"]`);
  const sync = () => {
    const on = mode.value === "on" || (mode.value === "default" && kindBounces(kind));
    fieldset.querySelector(".pn-bounce-override")?.classList.toggle("pn-na", !on);
    for (const r of fieldset.querySelectorAll(".pn-bounce-look")) {
      // Without Customize the sliders are hidden (the scene's / world's look applies): not saved either.
      r.hidden = !over.checked;
      r.classList.toggle("pn-na", !on);
      for (const el of r.querySelectorAll("input, select")) el.disabled = !over.checked;
    }
  };
  mode.addEventListener("change", sync);
  over.addEventListener("change", sync);
  sync();
  return fieldset;
}

/** The Bounce part of a scene's config sheet: which kinds bounce here, and the look, each blank = the world's. */
export function buildSceneSection(scene, ui) {
  const sc = scene?.flags?.[MODULE_ID]?.[FLAG_KEY] ?? {};
  const name = k => flagField(`${FLAG_KEY}.${k}`);
  const world = k => worldGet(k);
  const triState = (key, label, hint) => {
    const v = sc[key] === true || sc[key] === "on" ? "on" : sc[key] === false || sc[key] === "off" ? "off" : "";
    const w = world(key) ? L("ModeOn") : L("ModeOff");
    return ui.row(label, hint, ui.select(name(key), v, [["", `${L("SceneWorld")} (${w})`], ["on", L("ModeOn")], ["off", L("ModeOff")]]));
  };
  const look = (key, label, hint, max, step) => ui.row(label, hint, ui.number(name(key), given(sc[key]) ? sc[key] : "", { min: 0, max, step, placeholder: world(key) }));
  const box = document.createElement("div");
  box.className = "pn-grid pn-scene-bounce";
  box.innerHTML = `
    ${triState("directional", L("Kinds.directional.Name"), L("SceneKindHint"))}
    ${triState("spot", L("Kinds.spot.Name"), L("SceneKindHint"))}
    ${triState("point", L("Kinds.point.Name"), L("SceneKindHint"))}
    ${triState("tokens", L("Tokens.Name"), L("SceneKindHint"))}
    ${look("strength", L("Strength"), L("SceneLookHint"), 2, 0.05)}
    ${look("toe", L("Toe"), L("SceneLookHint"), 1, 0.01)}
    ${look("floorBlend", L("FloorBlend"), L("SceneLookHint"), 1, 0.05)}
`;
  return box;
}

/* -------------------------------------------- */
/*  Lifecycle                                   */
/* -------------------------------------------- */

export function init() {
  debug = debugOn();
  Hooks.on("penumbraDebug", v => { debug = v; if (active) schedule(); });
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  // A light re-initialized (moved, orbiting, dragged, edited): plan again (throttled).
  wrapPath(`${P}.initializeLightSource`, function (wrapped, ...args) {
    const out = wrapped(...args);
    if (lightKind(this.document) === "directional" || bounceFlags(this.document).on || state.sources.size) schedule();
    return out;
  }, path => console.error(`${MODULE_ID} | bounce | can't patch ${path}: not found`));
  Hooks.on("canvasReady", () => { floor.src = null; forgetRegions(); state.regionsKey = null; schedule(); });
  Hooks.on("canvasTearDown", () => { clearTimeout(state.timer); state.timer = null; clearTimeout(state.settleTimer); state.settleTimer = null; state.movingUntil = 0; clearSources(); state.plans = []; state.merged = []; forgetRegions(); state.regionsKey = null; drawDebug(); });
  for (const h of ["createWall", "updateWall", "deleteWall"]) Hooks.on(h, () => wallsMoving());
  // Slow Doors (with its hook): a door's edges change while it slides; areas are re-checked once it stops.
  Hooks.on("slowDoors.edgesChanged", () => wallsMoving());
  for (const h of ["createAmbientLight", "deleteAmbientLight"]) Hooks.on(h, () => schedule());
  Hooks.on("destroyAmbientLight", light => { if (light?.isPreview) schedule(); });
  Hooks.on("updateAmbientLight", (doc, changes) => {
    if (lightKind(doc) === "directional" || bounceFlags(doc).on || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)) schedule();
  });
  // Token lights: they move with their token (when the world's "Token lights bounce" is on).
  const tokenLit = t => { const l = t?.document?.light; return !!l && ((Number(l.dim) || 0) > 0 || (Number(l.bright) || 0) > 0); };
  const tokensOn = () => kindBounces("token");
  Hooks.on("refreshToken", (token, flags) => {
    if (!tokensOn() || !tokenLit(token)) return;
    if (!flags || flags.refreshPosition || flags.refreshElevation || flags.refreshState) schedule();
  });
  Hooks.on("updateToken", doc => { if (tokensOn() && (doc.light || state.sources.size)) schedule(); });
  for (const h of ["createToken", "deleteToken"]) Hooks.on(h, () => { if (tokensOn()) schedule(); });
  // The scene's own bounce settings (its config sheet).
  Hooks.on("updateScene", (scene, changes) => {
    if (scene === canvas?.scene && foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)) schedule();
  });
  Hooks.on("penumbraVisualize", () => drawDebug());
  active = true;
}

export function ready() {
  return {
    /** Plan and build again now (normally automatic). */
    refresh: () => { clearTimeout(state.timer); state.timer = null; rebuild(); },
    /** What was built: the lights that bounce, and per enclosed area its size, lift, colours and which lights feed it. */
    diagnose: () => {
      const hex = c => (c ? `#${toHex(c).toString(16).padStart(6, "0")}` : null);
      const g = canvas.dimensions?.size ?? 100;
      const report = {
        sources: state.sources.size, regions: state.regions.length, updateMs: throttle(),
        floor: { src: floor.src, sampled: !!floor.data, error: floor.error }, shaderFailures: { ...shaderFailures },
        lights: state.plans.map(p => ({ light: p.emitter, kind: p.kind, areas: p.rooms.length })),
        areas: state.merged.map(b => {
          const c = geo.polygonCentroid(b.room);
          return {
            at: [Math.round(c.x / g), Math.round(c.y / g)], squares: Math.round(b.roomArea / (g * g)), sunShare: +(b.litArea / b.roomArea).toFixed(3),
            lift: +b.lift.toFixed(3), openToSky: +(b.open ?? 0).toFixed(2), floor: hex(b.floor), tint: hex(b.tint), lights: b.emitters, whole: b.whole
          };
        })
      };
      console.log(`${MODULE_ID} | bounce`, report);
      return report;
    },
    _test: { injectLift, planBounce: geo.planBounce, state, followSun }
  };
}
