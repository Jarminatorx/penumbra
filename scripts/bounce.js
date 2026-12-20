/**
 * Penumbra – Bounce: where light lands inside an enclosed area
 * (a room a directional light gets into through a window or open door, a
 * courtyard it gets into over low walls, a spotlight's pool, a lamp's glow),
 * the rest of that area is lifted a little.
 *
 * For each light with Bounce on, on the level being viewed (the maths is in
 * bounce-geometry.js):
 * - where it lands: a directional light's parallel lit area, with lower walls
 *   (Soft Shadows' wall bounds: Wall Height, the default wall height) each
 *   casting a band height ÷ tan(altitude) long; other lights' own lit area;
 * - that lit area cut at every wall that stops movement, each piece looked up
 *   in Foundry's movement sweep from inside it; sweeps that close (not reaching
 *   their limit or the scene's edge) are enclosed areas. Sweeps are kept until
 *   walls change;
 * - per enclosed area: lift (lit share, floor brightness under the light,
 *   Strength, Lift) and tint (floor colour, Floor colour blend); one
 *   client-side light source per area (or per unlit part, for a directional
 *   light without soft shadows), several lights in one area merged: flat,
 *   clipped to its part, scaled down to the lift in its shaders, with its form
 *   (wall darkening, glow near the patch) baked into a small texture.
 *   Diffuse: no wall sweep and no Soft Shadows mask of its own (it fills its
 *   part, round corners too). Real light sources, so they count for vision.
 * Rebuilt (throttled) when a light re-initializes (moves, orbits, is dragged,
 * sheet edits) or the canvas is drawn; while walls move, nothing until they
 * settle. A bounce light whose area comes out the same is kept as it is.
 *
 * Settings: bounce.enabled (world master toggle,
 * on by default), bounce.debug (client: log, draw areas and patches).
 * Doesn't import other features: reads Directional's direction off the
 * placeable and wall heights through softHooks.
 */

import { MODULE_ID, makeLogger, readFlag, flagField, wrapPath, lightKind, softHooks, visualized, quality, qualityLevel, debugOn, isInteracting, isLookOnly, previewedSetting, liveSwitch, lightBlend, makeCompanion, placeCompanion, brightnessScale, pxPerUnit } from "./shared.js";
import * as geo from "./bounce-geometry.js";
import { parallelLitPolygon } from "./directional-geometry.js";
import { goboTint } from "./gobo.js";
import { airColor } from "./volumes.js";
import { BounceField, fieldLightShader } from "./bounce-field.js";
import { floorOf } from "./compat/enhanced-wall-height.js";
import { strengthCurve, spreadCurve, DEFAULT_SPREAD, SIMPLE, REACH, simpleAreas, simplePlan, planByCells, litCells, areaCells, withinMap, tintLift, simpleLift, simpleBuffers, SEE_GROW, simpleGrid, nearness, nearAtlas, doorOpenness, doorGlows, easeLifts, SIMPLE_VERT, SIMPLE_FRAG, SIMPLE_SEE_FRAG } from "./bounce-simple.js";

const FEATURE = "bounce";
const FLAG_KEY = "bounce";
const S = k => `${FEATURE}.${k}`;
const L = k => game.i18n.localize(`PENUMBRA.Bounce.${k}`);

/*
 * Enclosed areas: a light sweep (a sightline polygon, walls that stop light)
 * from a point in the light, out to ROOM_REACH squares. How enclosed it is
 * (bounce-geometry enclosureWeight: the share of its outline lying on walls)
 * scales its bounce: rooms and caves full, open ground none, gradually in
 * between.
 */
const ROOM_REACH = 40;
const roomReach = () => ROOM_REACH * (canvas.dimensions?.size ?? 100);
/**
 * Rebuild at most this often (ms): moving lights ask many times a second.
 * Follows the Quality setting (400 ms at Lowest to 70 ms at Highest). An
 * orbiting directional light only every orbitBounceMs (1–4 s): its patches
 * creep, and the bounce catches up in steps.
 */
const throttle = () => quality().bounceMs;
const orbitThrottle = () => quality().orbitBounceMs ?? 2000;
const isOrbiting = doc => { const o = doc?.flags?.[MODULE_ID]?.directional?.orbit; return !!o && o !== "off"; };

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
 *   does in this scene) / "on" / "off", and its own look (each blank: the scene's / world's).
 */
const LOOK = ["strength", "floorBlend", "toe", "spread"];
const KINDS = { directional: "directional", spot: "spot", point: "point", token: "tokens" };
// The settings window's unsaved value first (live preview).
const worldGet = k => { try { return previewedSetting(S(k)); } catch { return undefined; } };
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
  // A light's own look applies whenever given (blank: the scene's / world's). Before 0.24.0 a Customize box
  // had to be ticked; a light that had it unticked keeps ignoring the values it had saved then.
  out.override = !(own.override === false || own.override === "false");
  // Counts as dim light (game rules: vision, stealth): on unless switched off.
  out.dim = own.dim !== false;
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
    scope: "world", config: true, type: Boolean, default: true, requiresReload: true
  });
  for (const [k, def] of [["directional", true], ["spot", true], ["point", true]]) {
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
  // How bounce is worked out: a light field on the GPU (0.33, live with doors and turning lights) or the room planner.
  game.settings.register(MODULE_ID, S("method"), {
    name: "PENUMBRA.Bounce.Method.Name", hint: "PENUMBRA.Bounce.Method.Hint",
    scope: "world", config: true, type: String, default: "field",
    choices: { simple: "PENUMBRA.Bounce.Method.Simple", field: "PENUMBRA.Bounce.Method.Field", rooms: "PENUMBRA.Bounce.Method.Rooms" },
    onChange: () => {
      if (!active) return;
      if (!simpleMode()) resetSimple();
      if (fieldMode()) { markFieldDirty(); state.plans = []; state.merged = []; clearSources(); canvas.perception?.update?.({ refreshLighting: true, refreshVision: true }); }
      else { if (fieldState.mesh) fieldState.mesh.visible = false; schedule(0); }
    }
  });
  // Light field look (tuning, 0.33.3; out of the settings window since 0.34: Strength, Colour, Lift and Spread
  // cover it). Kept as hidden world settings to dial in from the console: game.settings.set("penumbra", "bounce.wallGlowColour", 0.8).
  for (const [k, def, min, max, step] of FIELD_SLIDERS) game.settings.register(MODULE_ID, S(k), {
    name: `PENUMBRA.Bounce.Field.${k}.Name`, hint: `PENUMBRA.Bounce.Field.${k}.Hint`,
    scope: "world", config: SHOWN_SLIDERS.has(k), type: Number, default: def, range: { min, max, step },
    onChange: () => { if (active) markFieldDirty(); }
  });
  // Outdoor bounce (directional lights): bright ground and lit wall faces spill a little light into the shade beside them.
  game.settings.register(MODULE_ID, S("outdoor"), {
    name: "PENUMBRA.Bounce.Outdoor.Name", hint: "PENUMBRA.Bounce.Outdoor.Hint",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => { if (active) schedule(); }
  });
  range("strength", geo.DEFAULTS.strength, 1, 0.01);
  range("toe", geo.DEFAULTS.toe, 1, 0.01);
  range("floorBlend", geo.DEFAULTS.floorBlend, 1, 0.05);
  // Light field: how far bounce spreads, × the built-in reaches (the fill's 3 squares, the glow's 1.4).
  range("spread", DEFAULT_SPREAD, 1, 0.01);
  // 0.53.7: Strength and Spread moved to 0–1 (0.53.5) with new defaults (0.5): a world's saved values from before
  // (0.6 and 1) are set to the new defaults once, by the GM.
  game.settings.register(MODULE_ID, S("sliders"), { scope: "world", config: false, type: Number, default: 0 });
  Hooks.once("ready", async () => {
    try {
      if (!game.user?.isGM || game.settings.get(MODULE_ID, S("sliders")) >= 1) return;
      await game.settings.set(MODULE_ID, S("strength"), geo.DEFAULTS.strength);
      await game.settings.set(MODULE_ID, S("spread"), DEFAULT_SPREAD);
      await game.settings.set(MODULE_ID, S("sliders"), 1);
    } catch (err) { console.error(`${MODULE_ID} | bounce | couldn't reset the Strength / Spread defaults`, err); }
  });
}

/* -------------------------------------------- */
/*  Shaders: scale the light down to the lift   */
/* -------------------------------------------- */

/*
 * Each layer's output is scaled by bounceFactor(vUvs): the layer's share of
 * the lift (see setLift) × the area's form, plus the halo.
 * - Form (geo.bakeForm, baked once per bounce light into a small texture over
 *   its bounding square, the same square vUvs spans): darker at the foot of
 *   the area's walls (occlusion; corners get two walls' worth), brighter near
 *   where the light lands (glow). R = form ÷ 2, capped here so lift × form
 *   never passes the cap (the most of full light the bounce may reach).
 * - Halo (brightness layers, a directional light softened by Soft Shadows,
 *   Quality 3+): just outside where the light lands, from how much light its
 *   mask shows within ~a square around the point (8 taps), so it follows the
 *   patch's real shape; faded next to the area's walls (G of the form texture:
 *   light beyond them mustn't leak in). Capped (bounceHaloCap).
 */
const bounceGlsl = tex => `
uniform float bounceLift;
uniform vec3 bounceTint;
uniform sampler2D bounceFormTex;
uniform float bounceCap;
uniform sampler2D bounceLightMask;
uniform vec4 bounceLightRect;
uniform float bounceHalo;       // brightness: halo gain (0 = none)
uniform float bounceHaloCap;
uniform float bounceHaloR;      // inner tap radius, this light's uvs
float bounceLitAt(vec2 uv) {
  vec2 q = (uv - bounceLightRect.xy) / bounceLightRect.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 0.0;
  vec4 m = ${tex}(bounceLightMask, q);
  return (1.0 - m.r) * (1.0 - clamp(2.0 * m.g - 1.0, 0.0, 1.0));
}
float bounceNearLit(vec2 uv) {
  float r = bounceHaloR, d = 1.4142 * bounceHaloR;
  float s = bounceLitAt(uv + vec2(r, 0.0)) + bounceLitAt(uv - vec2(r, 0.0)) + bounceLitAt(uv + vec2(0.0, r)) + bounceLitAt(uv - vec2(0.0, r));
  s += 0.6 * (bounceLitAt(uv + vec2(d, d)) + bounceLitAt(uv - vec2(d, d)) + bounceLitAt(uv + vec2(d, -d)) + bounceLitAt(uv - vec2(d, -d)));
  return s / 6.4;
}
// Dither: a fixed per-pixel noise (interleaved gradient noise) of about one 8-bit step, so a dark, wide
// gradient doesn't break into contour bands.
float bounceDither() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5; }
float bounceFactor(vec2 uv) {
  vec4 f = ${tex}(bounceFormTex, uv);
  float x = bounceLift * min(2.0 * f.r, bounceCap / max(bounceLift, 1e-3));
  if (bounceHalo > 0.0) x = max(x, min(bounceHaloCap, x + bounceHalo * bounceNearLit(uv) * f.g));
  return x;
}
`;
const BOUNCE_UNIFORMS = () => ({ bounceLift: 0, bounceTint: new Float32Array([1, 1, 1]), bounceFormTex: globalThis.PIXI?.Texture?.WHITE ?? null, bounceCap: 1,
  bounceLightMask: globalThis.PIXI?.Texture?.WHITE ?? null, bounceLightRect: new Float32Array([0, 0, 1, 1]), bounceHalo: 0, bounceHaloCap: 0.8, bounceHaloR: 0.01 });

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
  return `${src.slice(0, mainIdx)}${bounceGlsl(es3 ? "texture" : "texture2D")}${src.slice(mainIdx, close)}\n  ${out}.rgb *= bounceTint;\n  ${out} *= ${factor};\n  ${out}.rgb = max(${out}.rgb + bounceDither() * (1.5 / 255.0) * min(1.0, ${out}.a * 64.0), 0.0);\n${src.slice(close)}`;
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

/** The directional light's mask in this bounce light's vUvs (null: not softened, or no halo at this Quality). */
function lightMaskFor(src) {
  const mask = src._penumbraFrom && haloOn() ? softHooks.maskOf?.(src._penumbraFrom) : null;
  if (!mask) return null;
  const r = src.radius || src.data?.dim || 1, x0 = src.data.x - r, y0 = src.data.y - r;
  const [rx, ry, rw, rh] = mask.rect;
  return { texture: mask.texture, rect: [(rx - x0) / (2 * r), (ry - y0) / (2 * r), rw / (2 * r), rh / (2 * r)] };
}
/** The halo costs 8 mask reads per pixel: Quality 3 and up. */
const haloOn = () => qualityLevel() >= 3;

/** Which layer of a source a shader belongs to ("illumination", "coloration", "background"). */
function layerOf(src, shader) {
  for (const [k, l] of Object.entries(src.layers ?? {})) if (l?.shader === shader || l?.mesh?.shader === shader) return k;
  return null;
}

/** Texels per grid square of a bounce light's form texture (it's soft: occlusion reaches a square). */
const FORM_TEXELS_PER_SQUARE = 4;

/**
 * This light's form texture (geo.bakeForm over its bounding square), baked
 * once and kept until its plan or position changes.
 */
function formFor(src) {
  const b = src._penumbraBounce;
  const r = src.radius || src.data?.dim || 1, x0 = (src.data?.x ?? 0) - r, y0 = (src.data?.y ?? 0) - r;
  if (b?.spill) return spillFormFor(src, b, r, x0, y0);
  const key = `${b?.sig}|${b?.patches?.map(p => `${p.x | 0},${p.y | 0},${p.r | 0},${p.w.toFixed(2)}`).join(";")}|${x0}|${y0}|${r}|${b?.disc ? `${b.disc.x | 0},${b.disc.y | 0},${b.disc.r | 0}` : ""}`;
  if (src._penumbraForm?.key === key && !src._penumbraForm.texture?.baseTexture?.destroyed) return src._penumbraForm;
  src._penumbraForm?.texture?.destroy?.(true);
  const g = canvas?.dimensions?.size || 100;
  let reach = 0;
  const o = b?.origin ?? { x: src.data?.x ?? 0, y: src.data?.y ?? 0 };
  for (let i = 0; i < (b?.room?.length ?? 0); i += 2) reach = Math.max(reach, Math.hypot(b.room[i] - o.x, b.room[i + 1] - o.y));
  const F = geo.FORM;
  const n = Math.max(16, Math.min(128, Math.ceil((2 * r / g) * FORM_TEXELS_PER_SQUARE)));
  const data = geo.bakeForm({
    n, x0, y0, span: 2 * r, walls: b?.room ? geo.roomEdges(b.room) : [], patches: b?.patches ?? [], disc: b?.disc ?? null,
    aoReach: F.aoReach * g, glowReach: Math.min(F.glowMax * g, Math.max(F.glowMin * g, F.glowShare * reach))
  });
  let texture = null;
  try { texture = PIXI.Texture.fromBuffer(data, n, n, { scaleMode: PIXI.SCALE_MODES.LINEAR, wrapMode: PIXI.WRAP_MODES.CLAMP }); }
  catch (err) { console.error(`${MODULE_ID} | bounce | form texture failed`, err); }
  src._penumbraForm = { key, texture, n };
  return src._penumbraForm;
}

/** Texels per grid square of the outdoor bounce's field (its reach is about a square). */
const SPILL_TEXELS_PER_SQUARE = 3;
const SPILL_MAX_TEXELS = 384;

/** The outdoor bounce's form: its field (geo.spillField) over its square, R = value ÷ 2 (as the shader reads it). */
function spillFormFor(src, b, r, x0, y0) {
  const key = `spill|${b.spill.key}|${x0 | 0}|${y0 | 0}|${r | 0}`;
  if (src._penumbraForm?.key === key && !src._penumbraForm.texture?.baseTexture?.destroyed) return src._penumbraForm;
  src._penumbraForm?.texture?.destroy?.(true);
  const g = canvas?.dimensions?.size || 100;
  const n = Math.max(16, Math.min(SPILL_MAX_TEXELS, Math.ceil((2 * r / g) * SPILL_TEXELS_PER_SQUARE)));
  const t0 = performance.now();
  const field = geo.spillField({ n, x0, y0, span: 2 * r, lit: b.spill.lit, barriers: b.spill.barriers, zero: b.spill.zero, faces: b.spill.faces, reach: b.spill.reach });
  const data = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) { data[k * 4] = Math.round(Math.min(1, field[k]) * 127.5); data[k * 4 + 1] = 0; data[k * 4 + 3] = 255; }
  let texture = null;
  try {
    texture = PIXI.Texture.fromBuffer(data, n, n, { scaleMode: PIXI.SCALE_MODES.LINEAR, wrapMode: PIXI.WRAP_MODES.CLAMP });
  } catch (err) { console.error(`${MODULE_ID} | bounce | outdoor form failed`, err); }
  state.spillMs = performance.now() - t0;
  src._penumbraForm = { key, texture, n };
  return src._penumbraForm;
}

/** The lift as drawn: a share of full light, from the planned lift and the light's cap (geo.drawnShare). */
function drawnLift(src) {
  const b = src._penumbraBounce;
  return geo.drawnShare(b?.lift ?? 0, Number(b?.cap) || geo.FORM.capBright);
}

/*
 * Each layer's share: the illumination and background layers (Foundry takes
 * the brightest light per point there) get the lift, the halo and the tint
 * (the floor's colour: Foundry's colour layer alone is too subtle); the
 * coloration (added up) gets the lift at the light's own colour intensity
 * (at full strength it washed rooms out past their own light).
 */
function setLift(src, shaders) {
  const lift = drawnLift(src);
  const form = formFor(src);
  const b = src._penumbraBounce;
  const mask = b?.fade ? lightMaskFor(src) : null;
  const cap = Number(b?.cap) || geo.FORM.capBright;
  const list = shaders ?? Object.values(src.layers ?? {}).map(l => l?.shader ?? l?.mesh?.shader).filter(Boolean);
  for (const s of list) {
    const u = s?.uniforms;
    if (!u || !("bounceLift" in u)) continue;
    const layer = layerOf(src, s);
    const brightness = layer === "illumination";
    const maxBlended = brightness || layer === "background";
    // Drawn as bright light whatever it counts as for the rules (Dim light): the lift sets how bright it looks.
    if ("ratio" in u) u.ratio = 1;
    u.bounceLift = maxBlended ? lift : Math.min(1, lift * (Number(b?.alpha) || 0.5));
    // The form (glow near the patch) may go a little past the drawn lift, never past the most a bounce may be.
    u.bounceCap = Math.min(geo.DRAWN_MAX, Math.max(cap, lift * geo.FORM.glowHigh));
    if (form.texture) u.bounceFormTex = form.texture;
    if ("bounceTint" in u) {
      const t = brightness ? (b?.tint ?? [1, 1, 1]) : [1, 1, 1];
      if (u.bounceTint instanceof Float32Array) u.bounceTint.set(t); else u.bounceTint = new Float32Array(t);
    }
    if (!("bounceHalo" in u)) continue;
    u.bounceHalo = mask && maxBlended ? lift * geo.FORM.haloGain : 0;
    u.bounceHaloCap = cap >= geo.FORM.capBright ? geo.FORM.haloCapBright : geo.FORM.haloCapDim;
    if (mask) {
      u.bounceLightMask = mask.texture;
      if (u.bounceLightRect instanceof Float32Array) u.bounceLightRect.set(mask.rect);
      else u.bounceLightRect = new Float32Array(mask.rect);
      const r = src.radius || src.data?.dim || 1;
      u.bounceHaloR = geo.FORM.haloReach * (canvas?.dimensions?.size || 100) / (2 * r);
    }
  }
}

/*
 * The directional light's mask moves with the view (Soft Shadows redraws it
 * on pans, zooms, walls moving, orbit steps): the halo follows it when Soft
 * Shadows says it redrew one (the "penumbraMaskDrawn" hook), not every frame.
 */
function followMasks(source) {
  for (const src of state.sources.values()) {
    if (!src._penumbraBounce?.fade || (source && src._penumbraFrom !== source)) continue;
    try { setLift(src); } catch { /* gone */ }
  }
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
        // Its part of the area, and never into the scene's padding.
        const r = canvas?.dimensions?.sceneRect;
        const clips = r ? [part, [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height]] : [part];
        let pts = this.shape.points;
        for (const c of clips) { if (!pts) break; pts = largestOf(geo.clip("intersection", [pts], [c], globalThis.ClipperLib)); }
        const clipped = pts;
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

/**
 * An area's polygons cut to a box [x0, y0, x1, y1] (0.53.11), kept per area and box (the same triangles next time).
 * The area as it is when it lies inside the box; nothing when it misses it.
 */
const clipMemo = new WeakMap();
function clippedPolys(area, box, Clipper) {
  const b = area?.bbox;
  if (!Clipper || !b || !area.polys) return area?.polys;
  const [x0, y0, x1, y1] = box;
  const [bx0, by0, bx1, by1] = Array.isArray(b) ? b : [b.x, b.y, b.x + b.width, b.y + b.height];
  if (bx0 >= x0 && by0 >= y0 && bx1 <= x1 && by1 <= y1) return area.polys;
  if (bx1 <= x0 || by1 <= y0 || bx0 >= x1 || by0 >= y1) return null;
  const key = box.map(v => Math.round(v)).join(",");
  let m = clipMemo.get(area);
  if (!m) clipMemo.set(area, (m = new Map()));
  if (m.has(key)) return m.get(key);
  if (m.size > 16) m.clear();
  const out = geo.clip("intersection", area.polys, [[x0, y0, x1, y0, x1, y1, x0, y1]], Clipper);
  m.set(key, out);
  return out;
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
  // The field follows walls live (no waiting for them to settle).
  if (fieldMode()) { markFieldDirty(); return; }
  // Simple (0.51.2): replanned as walls and doors move (throttled), its lifts easing between plans: no pop at the end.
  if (simpleMode()) { state.movingUntil = performance.now() + WALLS_SETTLE_MS; schedule(); return; }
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
    forgetRegions();
    schedule();
  }, Math.max(16, wallsBusyFor()) + 20);
}

/**
 * 0.53.7: a light's Bounce look changed on its sheet (Strength, Spread, Colour, Dim light): planned at once and shown
 * at once (no wait, no glide), nothing else rebuilt. Returns false when Bounce isn't running.
 */
export function lookChanged() {
  if (!active) return false;
  if (simpleMode()) simpleState.instant = true;
  schedule(0);
  return true;
}

function schedule(gap = throttle()) {
  if (!active) return;
  // Field mode: fed again on the next frame (nothing is planned); a light changing leaves the walls as they are.
  if (fieldMode()) { markFieldDirty(false); return; }
  if (state.timer) {
    // A faster request wins (a light moved while an orbit step waits).
    if (gap >= state.timerGap) return;
    clearTimeout(state.timer);
    state.timer = null;
  }
  // Walls moving: nothing until they settle (then the sweeps are redone once). Simple plans meanwhile.
  if (!simpleMode() && wallsBusyFor() > 0) { waitForWalls(); return; }
  // A light being dragged on its sheet (shared.js): plan once it stops.
  if (!simpleMode() && isInteracting()) { if (!state.interactWait) { state.interactWait = true; Hooks.once("penumbraInteractionEnd", () => { state.interactWait = false; schedule(); }); } return; }
  const wait = Math.max(0, gap - (Date.now() - state.last));
  state.timerGap = gap;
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
  // As the light shows it (0.50.27): Color Intensity tints it (0: white light; 0.5 and up: the full colour), as Volumetrics.
  return airColor([(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255], Number(doc?.config?.alpha ?? doc?.light?.alpha ?? 0.5));
}
const toHex = ([r, g, b]) => (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);

/**
 * The level's walls as segments: those that stop light (with their bottom /
 * top elevations) and those that stop movement. Boundaries and darkness edges
 * aren't walls here. Open doors stop neither (their edge senses are none).
 */
/** The Wall document behind an edge (v14 wall edges: id "wall.<id>", often no `object`), or null. */
function edgeWallDoc(edge) {
  const direct = edge?.object?.document;
  if (direct) return direct;
  const raw = typeof edge?.id === "string" ? edge.id : "";
  const id = raw.startsWith("wall.") ? raw.slice(5) : raw;
  return (id && (canvas.scene?.walls?.get?.(id) ?? canvas.walls?.get?.(id)?.document)) || null;
}

/**
 * An open door's own edge (0.51.5): v14 keeps it, with its senses, and its sweeps skip it because the door is
 * open; Bounce counted it as a shut wall (no light through any open door, no door glows). Slow Doors' doorway
 * edges (edge.heightBounds) are never skipped: they're the parts still in the way while it moves.
 */
export function isOpenDoorEdge(edge) {
  if (edge?.heightBounds && typeof edge.heightBounds === "object") return false;
  const doc = edgeWallDoc(edge);
  const OPEN = CONST.WALL_DOOR_STATES?.OPEN ?? 1;
  return !!doc && Number(doc.door) > 0 && Number(doc.ds) === OPEN;
}

function wallSegments(floorElev) {
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES;
  const NONE = S.NONE ?? 0, DISTANCE = S.DISTANCE ?? 40;
  const light = [], move = [];
  for (const edge of canvas.edges?.values?.() ?? []) {
    if (!edge?.a || !edge?.b || /bound|darkness/i.test(edge.type ?? "")) continue;
    if (isOpenDoorEdge(edge)) continue;
    const seg = { ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y };
    if ((edge.move ?? NONE) !== NONE) move.push(seg);
    const l = edge.light ?? NONE;
    if (l === NONE || l === DISTANCE) continue;
    let b = { bottom: -Infinity, top: Infinity };
    try { b = softHooks.wallBounds?.(edge, floorElev) ?? b; } catch { /* keep full height */ }
    light.push({ ...seg, bottom: b.bottom, top: b.top });
  }
  // Doorways, whatever their state: lit areas are cut at them too, so light through a courtyard's open
  // gate and the courtyard's own light are two pieces (one big piece was looked at from outside only).
  const doorways = [];
  for (const w of canvas.scene?.walls ?? []) {
    if (!(Number(w.door) > 0) || !Array.isArray(w.c) || w.c.length < 4) continue;
    doorways.push({ ax: w.c[0], ay: w.c[1], bx: w.c[2], by: w.c[3] });
  }
  return { light, move, doorways };
}

/**
 * An area: what's in sight from a point, stopped by walls that stop light OR
 * movement (the two sweeps from the same point, intersected: seen past both
 * kinds of wall). Movement alone leaked through closed doors (door modules
 * like Slow Doors keep a door's light-blocking panel as its own edge); light
 * alone leaked out of windows, so a room with windows never counted as one.
 */
function roomFrom(p, radius) {
  const B = CONFIG.Canvas.polygonBackends ?? {};
  const sweep = (Backend, type) => {
    if (!Backend) return null;
    const poly = Backend.create({ x: p.x, y: p.y }, { type, radius });
    return poly?.points?.length >= 6 ? [...poly.points] : null;
  };
  const move = sweep(B.move, "move"), light = sweep(B.light ?? B.sight, "light");
  if (!move || !light) return move ?? light;
  const Clipper = globalThis.ClipperLib;
  if (!Clipper) return move;
  const parts = geo.pieces(geo.clip("intersection", [move], [light], Clipper));
  if (!parts.length) return null;
  return (parts.find(q => geo.pointInPolygon(q.outer, p.x, p.y)) ?? parts.reduce((a, b) => (b.area > a.area ? b : a))).outer;
}

function destroySource(src) {
  try { src._penumbraForm?.texture?.destroy?.(true); src._penumbraForm = null; } catch { /* already gone */ }
  try { src.destroy(); } catch (err) { console.error(MODULE_ID, err); }
  canvas.effects?.lightSources?.delete?.(src.sourceId);
}

function clearSources() {
  for (const src of state.sources.values()) destroySource(src);
  state.sources.clear();
}

const OURS = `${MODULE_ID}.bounce.`;

/**
 * The lights that bounce, on the level being viewed, as emitters:
 * { key, kind, doc, source, light } (kind "directional" | "spot" | "point" | "token").
 * - Ambient lights with Bounce on (their own flag): directional ones (their
 *   parallel lit area), spotlights (their pool), point lights.
 * - Token lights, when the world's "Token lights bounce" is on.
 * A dragged light counts as its copy (core hides the light itself meanwhile).
 */
/**
 * The lights with a Shadow Tint (0.52.0), on the level being viewed, as emitters { key, kind, doc, source, light,
 * tint }: any light (Bounce on or off for it), its preview winning, as emitters().
 */
function tintEmitters() {
  if (typeof softHooks.shadowTintOf !== "function") return [];
  const byKey = new Map();
  for (const source of canvas.effects?.lightSources?.values?.() ?? []) {
    if (!source || String(source.sourceId ?? "").startsWith(OURS)) continue;
    if (source.isGlobal || /global/i.test(source.constructor?.name ?? "")) continue;
    const light = source.object, doc = light?.document;
    if (!doc) continue;
    const key = `${doc.documentName}.${doc.id}`;
    if (!byKey.has(key) || light.isPreview) byKey.set(key, { key, doc, source, light });
  }
  const out = [];
  for (const e of byKey.values()) {
    const { doc, source, light } = e;
    if (source.active === false || source.data?.disabled || doc.hidden) continue;
    const t = tintLift(softHooks.shadowTintOf(source));
    if (!t) continue;
    const kind = doc.documentName === "Token" ? "token" : lightKind(doc);
    if (kind === "target" || (kind === "directional" && !light._penumbraDir)) continue;
    out.push({ ...e, kind, tint: t });
  }
  return out;
}

function emitters() {
  const tokens = kindBounces("token");
  // One source per light: its preview (a drag, the sheet's live preview) wins, even when the preview says off.
  const byKey = new Map();
  for (const source of canvas.effects?.lightSources?.values?.() ?? []) {
    if (!source || String(source.sourceId ?? "").startsWith(OURS)) continue;
    if (source.isGlobal || /global/i.test(source.constructor?.name ?? "")) continue;
    const light = source.object, doc = light?.document;
    if (!doc) continue;
    const key = `${doc.documentName}.${doc.id}`;
    if (!byKey.has(key) || light.isPreview) byKey.set(key, { key, doc, source, light });
  }
  const out = [];
  for (const e of byKey.values()) {
    const { doc, source, light } = e;
    if (source.active === false || source.data?.disabled) continue;
    let kind = null;
    if (doc.documentName === "Token") kind = tokens && !doc.hidden ? "token" : null;
    else if (doc.documentName === "AmbientLight" && !doc.hidden && bounceFlags(doc).on) {
      const k = lightKind(doc);
      kind = k === "directional" ? (light._penumbraDir ? "directional" : null) : k === "spot" ? "spot" : k === "point" ? "point" : null;
    }
    if (kind) out.push({ ...e, kind });
  }
  return out;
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

/**
 * What one emitter contributes: where its light lands (lit), the enclosed
 * areas that holds, and its plan (whole areas, or shaded parts for a
 * directional light without soft shadows). Lamps and token lights: their own lit area as Foundry's
 * walls cut it, its bright part counting fully and its dim ring half.
 */
function planEmitter(e, ctx) {
  const { g, radius, rect, floorElev, walls, pxPerUnit, Clipper } = ctx;
  const cfg = e.kind === "token" ? sceneLook() : bounceFlags(e.doc);
  const conf = { strength: num(cfg.strength, geo.DEFAULTS.strength), floorBlend: num(cfg.floorBlend, 1), toe: num(cfg.toe, geo.DEFAULTS.toe) };
  // A gobo's mean colour tints it (the Light end of Colour: light through stained glass bounces coloured).
  const tint = goboTint(e.doc);
  const lightColor = colorOf(e.doc).map((v, i) => v * tint[i]);
  // Areas are cut and found with the walls that stop light or movement (see roomFrom).
  const lightSegs = walls.lightSegs ??= [...walls.move, ...walls.light.map(({ ax, ay, bx, by }) => ({ ax, ay, bx, by }))];
  let lit, litWalled = null, fade = false, moveWalls = lightSegs, intensityAt = null;
  if (e.kind === "directional") {
    const dir = e.light._penumbraDir;
    lit = geo.directionalLitArea({ rect, toLight: dir.toLight, altitude: Number(dir.altitude) || 45, floor: floorElev, pxPerUnit, segments: walls.light, parallelLit: parallelLitPolygon, Clipper });
    // Every wall full height: light only through openings (what's missing came over walls, from the open sky).
    litWalled = [parallelLitPolygon(rect, dir.toLight, walls.light)];
    fade = !!softHooks.maskOf?.(e.source);
  } else {
    const hard = softHooks.hardShapeOf?.(e.source) ?? e.source.shape?.points;
    if (!(hard?.length >= 6)) return null;
    lit = [[...hard]];
    // Only the walls near this light matter for cutting its lit area apart.
    const box = bboxOf(lit);
    moveWalls = lightSegs.filter(s => segInBox(s, box, g));
    // How much light lands where: a spotlight's beam (cone, dropoff, falloff), a lamp's bright part fully and
    // its dim ring half, fading at its edge.
    if (e.kind === "spot" && typeof e.source._penumbraIntensityAt === "function") intensityAt = (x, y) => e.source._penumbraIntensityAt(x, y);
    else {
      const d = e.source.data ?? {}, bright = Math.max(0, Number(d.bright) || 0), dim = Math.max(bright, Number(d.dim) || 0);
      intensityAt = (x, y) => {
        const r = Math.hypot(x - d.x, y - d.y);
        if (r <= bright) return 1;
        return r >= dim ? 0 : 0.5 * (1 - Math.max(0, (r - 0.85 * dim) / (0.15 * dim)));
      };
    }
  }
  const rooms = geo.litRooms({ lit, walls: [...moveWalls, ...(walls.doorways ?? [])], regions: state.regions, roomFrom: p => roomFrom(p, radius), radius, sceneRect: rect, minArea: g * g / 64, Clipper, allWalls: lightSegs, doorways: walls.doorways ?? [] });
  // Lamps, spotlights and softened directional lights: one bounce light per area (merged with other lights there).
  const whole = e.kind !== "directional" || fade;
  const plan = geo.planBounce({ lit, litWalled, rooms, floorAt, Clipper, minPiece: g * g / 2, lightColor, wholeRooms: whole, cfg: conf, intensityAt, sampleStep: g / 2 });
  // The most it may lift (a share of full light: a bright source more than a dim one), and its colour intensity.
  const dimSource = e.kind === "point" || e.kind === "token" || (e.kind === "spot" && e.source?.data?.bright === 0);
  const cap = dimSource ? geo.FORM.capDim : geo.FORM.capBright;
  const alpha = Math.min(1, Math.max(0, Number(e.doc?.config?.alpha ?? e.doc?.light?.alpha ?? 0.5)));
  // The light's Brightness (Luminosity): bounce in proportion, none at 0 (0.5, Foundry's default, as before).
  const gain = brightnessGain(e.doc);
  if (!(gain > 0)) return { emitter: e.key, kind: e.kind, plan: [], lit, rooms };
  for (const b of plan) scaleEntry(b, gain);
  for (const b of plan) { b.fade = e.kind === "directional" && fade; b.dirSource = b.fade ? e.source : null; b.emitter = e.key; b.feed = e.source; b.cap = cap; b.alpha = alpha; }
  if (e.kind === "directional" && worldGet("outdoor") !== false) {
    const spill = spillEntry(e, ctx, lit, conf, lightColor, plan, lightSegs);
    if (spill) { scaleEntry(spill, gain); spill.emitter = e.key; spill.feed = e.source; spill.cap = cap; spill.alpha = alpha; plan.push(spill); }
  }
  return { emitter: e.key, kind: e.kind, plan, lit, rooms };
}

/** A light's Brightness (Foundry's Luminosity) as a bounce factor: 0 → none, 0.5 (the default) → 1, 1 → 2. */
export function brightnessGain(doc) {
  const lum = Number(doc?.config?.luminosity ?? doc?.light?.luminosity ?? 0.5);
  if (!Number.isFinite(lum)) return brightnessScale(0.5);
  // On Brightness at 0.5's curve too (0.50.11): a light shown dimmer bounces as much less. Without it the fill
  // outshone the light it came from (Brightness at 0.5 below 1), and a mural's light under it was lost.
  return Math.min(2, Math.max(0, lum / 0.5)) * brightnessScale(lum);
}

/** Scale a planned bounce entry by a light's brightness (before areas merge: their sums stay right). */
function scaleEntry(b, gain) {
  if (gain === 1) return;
  if (Number.isFinite(b.raw)) b.raw = Math.min(1, b.raw * gain);
  if (Number.isFinite(b.toe)) b.toe *= gain;
  if (Number.isFinite(b.lift)) b.lift *= gain;
}

/** How far outdoor bounce reaches into the shade (grid squares, the e-folding distance), and how strong it is (× Strength). */
export const SPILL = { reach: 1.1, gain: 0.45 };

/**
 * A directional light's outdoor bounce: one bounce light over the whole scene
 * whose form is the spill field (geo.spillField): bright ground and lit wall
 * faces (geo.litFaces) throw a little light into the shade next to them, never
 * through walls, nothing inside enclosed areas (their own bounce does that).
 * The field is worked out when the light's form is baked (once per plan).
 */
function spillEntry(e, ctx, lit, conf, lightColor, plan, lightSegs) {
  const { g, rect, floorElev, walls, pxPerUnit } = ctx;
  const dir = e.light._penumbraDir;
  const faces = geo.litFaces({ walls: walls.light, toLight: dir.toLight, altitude: Number(dir.altitude) || 45, floor: floorElev, pxPerUnit });
  const zero = state.regions.filter(r => r.weight >= 0.5).map(r => r.poly);
  const piece = [rect.x, rect.y, rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + rect.height, rect.x, rect.y + rect.height];
  const origin = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const radius = Math.hypot(rect.width, rect.height) / 2;
  const tint = plan.find(b => b.tint)?.tint ?? geo.bounceTint(null, lightColor, conf);
  const lift = conf.strength * SPILL.gain;
  if (!(lift > 0.005)) return null;
  const key = [polySig(lit.flat()), faces.length, polySig(faces.flatMap(f => [f.ax, f.ay, f.s * 100])), polySig(zero.flat()), lightSegs.length].join("|");
  return {
    region: `spill.${e.key}`, whole: false, spill: { lit, barriers: lightSegs, zero, faces, reach: SPILL.reach * g, key },
    room: piece, piece, holes: [], origin, radius, bulb: 0, lift, raw: lift, strength: conf.strength, toe: 0, tint,
    floor: null, albedo: 0.5, litArea: 0, roomArea: rect.width * rect.height, patch: null, patches: [], open: 1, weight: 1, disc: null
  };
}

/** The viewed level's floor (compat/enhanced-wall-height.js floorOf). */
const levelBottom = () => floorOf(canvas.level ?? null);

/* -------------------------------------------- */
/*  Field mode (0.33): bounce as a light field  */
/* -------------------------------------------- */

/*
 * World setting "Bounce method": "field" (default) or "rooms" (the planner
 * above, as before 0.33).
 *
 * The field (bounce-field.js) spreads the light landing on the floor over a
 * coarse grid on the GPU, held in by the walls that stop light: closed rooms
 * fill, open ground thins, doors let it through as they open. No rooms are
 * worked out, so nothing switches on or off: a light turning a degree or a
 * door moving a little changes the bounce a little, live.
 * - Fed each frame something changed (a light re-initialized, a wall or edge
 *   moved): every bouncing light's lit shape (directional: its parallel lit
 *   area; lamps: their falloff), its colour × Strength × Brightness, and the
 *   light-blocking walls (a low wall lets half through). Then it spreads for
 *   a while (a few passes a frame) and stops: a still scene costs nothing.
 * - Drawn as one mesh in Foundry's illumination layer (the lights' own
 *   container, blended like a light: the brightest wins), not as a light
 *   source: it lights nothing for the game's rules (vision, dim light; a
 *   scene-wide source would have counted as dim light everywhere). The rules
 *   side may come later.
 */
// 0.35: judged against the user's Maya renders (test/bounce-look.mjs). The fill only lifts the shade (gain 1, was 3:
// it was most of the blobby brightening); lit walls glow onto the floor in front of them (face), as if walls were
// faceHeight squares tall (the glow halves that far out), added to the light and, × color, to its colour layer.
// The 0.33–0.34 short glow field (nearGain, nearReach) is gone: lit walls replace it.
// 0.41: the room layer (bounce-field.js): enclosed places fill evenly (as Rooms did), × room, added to the fill.
export const FIELD_LOOK = { gain: 1, cap: 0.75, hue: 0.7, reach: 3, face: 1.25, faceHeight: 1, color: 0.5, room: 4, roomReach: 14 };
/**
 * The light field's emission × this (0.42, from the user's tuning in Foundry: Strength 1.5 on a directional light and
 * Rooms 4 looked right, at the world's default Strength 0.6). Strength 0.6 now gives what 1.5 gave.
 */
export const FIELD_EMIT = 2.5;
/** Lamps' emission × this (0.44), so the falloff that follows Attenuation lands as much light as before at 0.5. */
export const LAMP_EMIT = 1.33;
/**
 * The tuning values (hidden world settings): [key, default, min, max, step], and which FIELD_LOOK value each
 * sets. Keys whose meaning changed in 0.35 are new keys, so values dialled in for the old method don't carry over
 * (fieldGain → fieldFill, fieldFace → wallGlow, fieldFaceReach → wallGlowHeight; glowGain, glowReach dropped).
 */
const FIELD_SLIDERS = [
  ["fieldFill", 1, 0, 6, 0.05], ["roomFill", 1, 0, 3, 0.05], ["fieldReach", 3, 0.5, 12, 0.25],
  ["fieldCap", 0.75, 0.1, 1, 0.05], ["fieldHue", 0.7, 0, 2, 0.05],
  ["litWalls", 1, 0, 5, 0.05], ["wallGlowHeight", 1, 0.25, 4, 0.05], ["wallGlowColour", 0.5, 0, 2, 0.05], ["fieldRoomReach", 14, 4, 40, 1]
];
const SLIDER_LOOK = { fieldFill: "gain", fieldReach: "reach", fieldCap: "cap", fieldHue: "hue", litWalls: "face", wallGlowHeight: "faceHeight", wallGlowColour: "color", roomFill: "room", fieldRoomReach: "roomReach" };
/** Tuning sliders shown in the settings window for now (the rest stay hidden). */
const SHOWN_SLIDERS = new Set(["fieldFill", "roomFill", "litWalls", "wallGlowHeight"]);
/**
 * Sliders shown on a friendlier scale (0.43): 1 = the tuned default. Rooms 1 = 4 (0.42's default), Lit Walls 1 =
 * 1.25. New keys (fieldRoom → roomFill, wallGlow → litWalls), so values saved on the old scale don't carry over.
 */
const SLIDER_SCALE = { roomFill: 4, litWalls: 1.25 };
/**
 * Resolution and speed by Quality (1–5): cells per grid square (finer: bounce follows thin walls, gaps and
 * pillars more closely), the most cells on the scene's longest side (cells × 320), and passes per frame while
 * it settles. Bounce is drawn only (it never decides what anyone can see), so Quality may sharpen it.
 */
// 0.36 (performance pass, measured on a 144 × 96-square scene): cells 2, 2.5, 3, 3.5, 4 → 2, 2, 2, 2.5, 3. The
// fill's work grows with cells⁴ (cells² texels, each settling over (cells ÷ 2)² as many updates), lit walls' with
// cells³ × directions: Quality 3 is now about 9× cheaper, Quality 5 about 6×. The gentle fade the finer fields
// gave (they settled slowly) comes from `keep` instead. Updates while things keep changing (a drag, a door, an
// orbit) are paced by feedMs, and lit walls by twice that (always worked out once things stop).
export const FIELD_QUALITY = { cells: [2, 2, 2, 2.5, 3], passes: [12, 16, 20, 24, 28], wallDirs: [8, 10, 12, 14, 16], feedMs: [100, 80, 66, 50, 33], keep: 0.85, sidePerCell: 320, settleUpdates: 45 };
function fieldRes() {
  const q = Math.min(5, Math.max(1, qualityLevel() || 3)) - 1;
  const cells = FIELD_QUALITY.cells[q];
  return { cells, maxSide: Math.round(cells * FIELD_QUALITY.sidePerCell), passes: FIELD_QUALITY.passes[q], wallDirs: FIELD_QUALITY.wallDirs[q], feedMs: FIELD_QUALITY.feedMs[q] };
}
/**
 * The field's look now: FIELD_LOOK with the tuning values (the settings window's unsaved ones first), the
 * scene's / world's Spread (× both reaches) and Lift (the dim bounce raised: an exponent, 1 at 0.5).
 */
function fieldLook() {
  const out = { ...FIELD_LOOK };
  for (const [k] of FIELD_SLIDERS) { const v = Number(worldGet(k)); if (Number.isFinite(v)) out[SLIDER_LOOK[k]] = v * (SLIDER_SCALE[k] ?? 1); }
  const look = sceneLook();
  // The light field keeps its own scale: Spread's default (0.53.5: 0.6 on Simple's 0–1 curve) reads as its 1.
  const spread = Math.max(0.2, num(look.spread, DEFAULT_SPREAD) / DEFAULT_SPREAD);
  out.reach *= spread; out.faceHeight *= spread; out.roomReach *= spread;
  out.liftExp = 2 ** (1 - 2 * Math.min(1, Math.max(0, num(look.toe, 0.5))));
  return out;
}
const fieldState = { field: null, key: null, dirty: true, wallsDirty: true, look: null, fedAt: -Infinity, litAt: -Infinity, maskUsers: new Set(), settle: 0, mesh: null, wallMesh: null, colourMesh: null, floorTex: null, floorSrc: null, ms: 0, updates: 0, lights: 0, container: null, colourIn: null, missing: null };
export const fieldMode = () => { const m = worldGet("method"); return m !== "rooms" && m !== "simple"; };
/** Bounce method "simple" (0.51): an even lift per area (bounce-simple.js). */
export const simpleMode = () => worldGet("method") === "simple";

/** The ticker fieldTick runs on (the canvas's, from canvasReady to teardown). */
const fieldTicker = { on: null, remove() { try { this.on?.remove?.(fieldTick); } catch { /* gone */ } this.on = null; } };

/**
 * Something the field depends on changed: fed again on the next frame (paced while changes keep coming).
 * `walls`: the walls changed too (drawn again); lights, masks and settings alone leave them.
 */
function markFieldDirty(walls = true) {
  fieldState.dirty = true;
  if (walls) fieldState.wallsDirty = true;
  fieldState.look = null;
  if (state.sources.size) { clearSources(); try { canvas.perception?.update?.({ refreshLighting: true }); } catch { /* no canvas */ } }
}

function ensureField() {
  const r = canvas?.app?.renderer, rect = canvas?.dimensions?.sceneRect, g = canvas?.dimensions?.size;
  if (!r || !rect || !g || !globalThis.PIXI) return null;
  const { cells, maxSide } = fieldRes();
  const key = `${canvas.scene?.id}|${canvas.level?.id ?? ""}|${rect.x},${rect.y},${rect.width},${rect.height}|${g}|${cells}|${maxSide}`;
  if (fieldState.field && fieldState.key === key) return fieldState.field;
  destroyField();
  try {
    fieldState.field = new BounceField(r, { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, g, { texelsPerSquare: cells, maxSide });
    fieldState.key = key;
    fieldState.field.setKeep(FIELD_QUALITY.keep);
  } catch (err) { console.error(`${MODULE_ID} | bounce | field failed to start`, err); fieldState.field = null; }
  fieldState.dirty = true; fieldState.wallsDirty = true;
  return fieldState.field;
}

function destroyField() {
  for (const k of ["mesh", "wallMesh", "colourMesh"]) { try { fieldState[k]?.destroy({ children: true }); } catch { /* gone */ } }
  try { fieldState.field?.destroy(); } catch { /* gone */ }
  try { fieldState.floorTex?.destroy(true); } catch { /* gone */ }
  try { fieldState.fillCompanion?.parent?.removeChild(fieldState.fillCompanion); } catch { /* gone */ }
  Object.assign(fieldState, { fillCompanion: null, mesh: null, wallMesh: null, colourMesh: null, field: null, floorTex: null, floorSrc: null, key: null, container: null, colourIn: null });
}

/** What each bouncing light gives the field: its lit shape, falloff and colour × Strength × Brightness. */
function fieldLights() {
  const out = [];
  for (const e of emitters()) {
    const cfg = e.kind === "token" ? sceneLook() : bounceFlags(e.doc);
    const k = FIELD_EMIT * num(cfg.strength, geo.DEFAULTS.strength) * brightnessGain(e.doc);
    if (!(k > 0)) continue;
    const tint = goboTint(e.doc);
    const color = colorOf(e.doc).map((v, i) => v * tint[i] * k);
    const floorMix = num(cfg.floorBlend, 1);
    if (e.kind === "directional") {
      // Where it lands with every wall's height: light passes under a raised wall and over a low one or a
      // sliding door's panel (the parallel lit area Directional keeps counts only walls standing on the floor,
      // so a raised wall or a closing door let all of it through until its own wall came back).
      const polys = fieldDirectionalLit(e) ?? (e.source._penumbraLit?.length >= 6 ? [e.source._penumbraLit] : null);
      if (polys?.length) out.push({ kind: "flat", polygons: polys, color, floorMix });
      continue;
    }
    const hard = softHooks.hardShapeOf?.(e.source) ?? e.source.shape?.points;
    if (!(hard?.length >= 6)) continue;
    const d = e.source.data ?? {};
    // Soft Shadows' mask, when the light has one: finite-height walls (raised walls, a sliding door's panels),
    // which Foundry's own shape leaves out, shadow its emission too, softly (a closing door dims it gradually).
    let mask = null;
    try { const m = softHooks.maskOf?.(e.source); if (m?.texture && m.rect?.length === 4) mask = { texture: m.texture, rect: [...m.rect] }; } catch { /* none */ }
    const sourceId = e.source?.sourceId;
    if (e.kind === "spot") {
      // Its beam (0.50.10), as the light is drawn: Soft Shadows' potential for it, over its bounding square. Without
      // one (an older spot class), the pool flat at 0.8, as before.
      const P = e.source.constructor?.penumbraPotential, r = e.source.radius || Math.max(Number(d.bright) || 0, Number(d.dim) || 0);
      let potential = null;
      try { if (P?.glsl && typeof e.source._penumbraPotentialUniforms === "function" && r > 0) potential = { key: P.key, glsl: P.glsl, uniforms: e.source._penumbraPotentialUniforms(), rect: [d.x - r, d.y - r, 2 * r, 2 * r] }; } catch { potential = null; }
      out.push({ kind: "flat", polygons: [hard], color: potential ? color : color.map(v => v * 0.8), floorMix, mask, sourceId, potential });
    }
    // × LAMP_EMIT: 0.44's falloff (Foundry's, with Attenuation) lands about a quarter less light at Attenuation 0.5
    // than the old model did; this keeps a lamp's bounce as strong at the default.
    else out.push({ kind: "lamp", polygons: [hard], x: d.x, y: d.y, bright: Number(d.bright) || 0, dim: Math.max(Number(d.dim) || 0, Number(d.bright) || 0), attenuation: Number(d.attenuation ?? e.doc?.config?.attenuation ?? 0.5), color: color.map(v => v * LAMP_EMIT), floorMix, mask, sourceId });
  }
  return out;
}

/**
 * How much of the bounce a wall stops, by its height above the floor: half up to 4 ft, all from 7 ft, smoothly
 * between. (Before 0.34 anything under 10 ft let half through: a sliding door's panels, 8 ft tall in Slow
 * Doors, let half through until the door's own wall came back as it shut, and the bounce popped off.)
 */
export function wallBlock(heightFt) {
  if (!Number.isFinite(heightFt)) return 1;
  const t = Math.min(1, Math.max(0, (heightFt - 4) / 3));
  return 0.5 + 0.5 * t * t * (3 - 2 * t);
}

/**
 * How much of the bounce gets under a raised wall, by the gap's height: √(gap ÷ 7 ft), so a hairline gap lets a
 * little through (0.1 ft: about 12%), a 6 ft one nearly all, none at 0. (Before 0.34.1 a raised wall blocked
 * the bounce fully whatever its gap.)
 */
export function gapOpen(gapFt) {
  if (!(gapFt > 0)) return 0;
  return Math.sqrt(Math.min(1, gapFt / 7));
}

/** The light-blocking walls for the field (a low wall lets some bounce over it, a raised one under it). */
function fieldWalls(floorElev) {
  const { light } = wallSegments(floorElev);
  return light.map(s => ({ ax: s.ax, ay: s.ay, bx: s.bx, by: s.by,
    block: wallBlock(s.top - floorElev) * (1 - gapOpen((Number.isFinite(s.bottom) ? s.bottom : floorElev) - floorElev)) }));
}

/** Where a directional light lands, every wall's height counted (geo.directionalLitArea), kept while nothing changes. */
const dirLitCache = new Map();
function fieldDirectionalLit(e, { stale = false } = {}) {
  const dir = e.light?._penumbraDir, rect = canvas.dimensions?.sceneRect;
  if (!dir || !rect) return null;
  const floorElev = levelBottom();
  const segs = wallSegments(floorElev).light;
  const altitude = Number(dir.altitude) || 45;
  let h = 0;
  for (const s of segs) h = (h * 31 + s.ax * 7 + s.ay * 13 + s.bx * 17 + s.by * 19 + (Number.isFinite(s.bottom) ? s.bottom : -1) * 23 + (Number.isFinite(s.top) ? s.top : -2) * 29) % 1e9;
  const key = `${dir.toLight}|${altitude}|${floorElev}|${segs.length}|${h}`;
  const hit = dirLitCache.get(e.key ?? e.source?.sourceId);
  if (hit?.key === key) return hit.polys;
  // Walls still moving (Simple, 0.51.9): the last one meanwhile (with thousands of walls this takes a fifth of a
  // second), worked out again once they settle, as long as the light itself hasn't turned.
  if (stale && hit?.polys && hit.ms > 40 && hit.dir === `${dir.toLight}|${altitude}`) { waitForWalls(); return hit.polys; }
  let polys = null;
  const tLit = performance.now();
  try {
    polys = geo.directionalLitArea({ rect, toLight: dir.toLight, altitude, floor: floorElev, pxPerUnit: pxPerUnit(), segments: segs, parallelLit: parallelLitPolygon, Clipper: globalThis.ClipperLib })
      .filter(p => p?.length >= 6);
  } catch (err) { console.warn(`${MODULE_ID} | bounce | field: directional lit area failed`, err); polys = null; }
  if (dirLitCache.size > 16) dirLitCache.clear();
  dirLitCache.set(e.key ?? e.source?.sourceId, { key, polys, dir: `${dir.toLight}|${altitude}`, ms: performance.now() - tLit });
  return polys;
}

/** The floor's colours as a texture over the scene rect (the same small copy the room planner samples). */
function fieldFloor(f) {
  loadFloor();
  if (!floor.data) { f.setFloor(null); return; }
  if (fieldState.floorSrc !== floor.src || !fieldState.floorTex) {
    try { fieldState.floorTex?.destroy(true); } catch { /* gone */ }
    fieldState.floorTex = PIXI.Texture.fromBuffer(new Uint8Array(floor.data.buffer.slice(0)), floor.w, floor.h, { scaleMode: PIXI.SCALE_MODES.LINEAR });
    fieldState.floorSrc = floor.src;
  }
  f.setFloor(fieldState.floorTex);
}

const colorRGB = c => (Array.isArray(c?.rgb) ? c.rgb : typeof c === "number" ? [(c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255] : null);

/**
 * The bounce's meshes, over the scene rect: the fill and lit walls in Foundry's illumination layer (where lights
 * draw: the fill brightest-wins, lit walls added after the lights), and lit walls again in the coloration layer
 * (added: Foundry's illumination stops at full light, so this is what brightens lit ground by a wall in full light).
 * Foundry empties both containers on every lighting refresh; the meshes go back in, last, each frame.
 */
function fieldMesh(f) {
  const container = canvas.effects?.illumination?.lights ?? null;
  if (!container) { fieldState.missing = "no canvas.effects.illumination.lights"; return null; }
  fieldState.missing = null;
  const make = (part, blend, name) => {
    const r = f.rect;
    const geom = new PIXI.Geometry()
      .addAttribute("aVertexPosition", new Float32Array([r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height]), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
      .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    const m = new PIXI.Mesh(geom, fieldLightShader({ uPart: part, uField: f.drawn, uWalls: f.walls, uWallMask: f.wallMask, uFieldTexel: f.texel, uLines: f.lines, uLineTexel: f.lineTexel, uGain: FIELD_LOOK.gain, uCap: FIELD_LOOK.cap, uHue: FIELD_LOOK.hue }));
    m.eventMode = "none";
    m.blendMode = blend;
    m.name = `${MODULE_ID}-bounce-${name}`;
    return m;
  };
  const B = PIXI.BLEND_MODES;
  if (!fieldState.mesh || fieldState.mesh.destroyed) fieldState.mesh = make(0, B.MAX_COLOR ?? B.SCREEN, "field");
  if (!fieldState.wallMesh || fieldState.wallMesh.destroyed) fieldState.wallMesh = make(1, B.ADD, "walls");
  if (!fieldState.colourMesh || fieldState.colourMesh.destroyed) fieldState.colourMesh = make(2, B.SCREEN, "walls-colour");
  // Last in their containers: lit walls are added on top of the lights (a light added after them would otherwise
  // take the brightest of it and the glow, and the glow would vanish there).
  const last = (c, ...ms) => { if (!c?.addChild) return; for (const m of ms) if (m.parent !== c || c.children.at(-1) !== ms.at(-1)) { c.addChild(...ms); break; } };
  last(container, fieldState.mesh, fieldState.wallMesh);
  // Lights adding up (0.49): the fill's companion just before it (adds its share over the lights).
  const adding = lightBlend() > 0;
  if (adding && fieldState.fillCompanion?.target !== fieldState.mesh) { fieldState.fillCompanion?.parent?.removeChild(fieldState.fillCompanion); fieldState.fillCompanion = makeCompanion(fieldState.mesh, "uAdd"); }
  if (fieldState.fillCompanion) placeCompanion(fieldState.fillCompanion, adding);
  const colour = canvas.effects?.coloration?.lights ?? canvas.effects?.coloration ?? null;
  last(colour, fieldState.colourMesh);
  fieldState.container = container;
  fieldState.colourIn = colour ? "coloration" : null;
  return fieldState.mesh;
}

/** Each frame: feed the field if something changed, spread it while it settles, keep its mesh up to date. */
function fieldTick() {
  if (!active || !canvas?.ready) return;
  if (simpleMode()) { placeSimple(); simpleTick(); }
  const on = fieldMode() && worldGet("enabled") !== false;
  if (!on) { if (fieldState.mesh) fieldState.mesh.visible = false; return; }
  const f = ensureField();
  if (!f) return;
  const t0 = performance.now();
  // The look (settings, the scene's Lift and Spread) only changes with something that marks the field dirty.
  const look = fieldState.look ??= fieldLook();
  const res = fieldRes();
  // Paced: while changes keep coming (a drag, a door sliding, an orbit), fed at most every feedMs.
  if (fieldState.dirty && t0 - fieldState.fedAt >= res.feedMs) {
    fieldState.dirty = false;
    fieldState.fedAt = t0;
    try {
      const g = canvas.dimensions?.size ?? 100;
      f.setReach(look.reach, g);
      f.setRoomReach(look.roomReach);
      f.setWallGlow(look.face, look.faceHeight, res.wallDirs);
      fieldFloor(f);
      const lights = fieldLights();
      fieldState.lights = lights.length;
      fieldState.maskUsers = new Set(lights.filter(l => l.mask).map(l => l.sourceId));
      f.setEmission(lights);
      // Walls only when they changed (a light moving leaves them; they're a Graphics of every wall to build).
      if (fieldState.wallsDirty) { fieldState.wallsDirty = false; f.setWalls(fieldWalls(levelBottom())); }
      // Finer cells take more passes to spread as far ((cells ÷ 2)² as many): settle for longer, not more per frame.
      const perSquare = (canvas.dimensions?.size ?? 100) / f.px;
      fieldState.settle = Math.round(FIELD_QUALITY.settleUpdates * Math.min(10, Math.max(1, (perSquare / 2) ** 2)));
    } catch (err) { console.error(`${MODULE_ID} | bounce | field feed failed`, err); }
  }
  // Lit walls (the heaviest pass) at most every other feed while changes keep coming, and always once they stop.
  if (f.wallsStale && (!fieldState.dirty || t0 - fieldState.litAt >= 2 * res.feedMs)) {
    fieldState.litAt = t0;
    try { f.litWalls(); } catch (err) { console.error(`${MODULE_ID} | bounce | lit walls failed`, err); }
  }
  if (fieldState.settle > 0) {
    f.step(res.passes);
    f.resolve(look.room);
    fieldState.settle--;
    fieldState.updates++;
  }
  const mesh = fieldMesh(f);
  if (mesh) {
    const dark = colorRGB(canvas.colors?.ambientDarkness) ?? [0, 0, 0], bright = colorRGB(canvas.colors?.ambientBrightest) ?? [1, 1, 1];
    const show = fieldState.lights > 0 || fieldState.settle > 0;

    for (const m of [fieldState.mesh, fieldState.wallMesh, fieldState.colourMesh]) {
      const u = m.shader.uniforms;
      u.uField = f.drawn; u.uFar = f.far; u.uEmit = f.emissionFine; u.uShown = f.shown; u.uShownOn = m === fieldState.mesh ? 1 : 0; u.uRoom = m === fieldState.mesh ? look.room : 0; u.uWalls = f.wallsTexture; u.uWallMask = f.wallMask; u.uFieldTexel = f.texel; Object.assign(u, f.wallReading);
      u.uGain = m === fieldState.colourMesh ? look.color : look.gain;
      u.uCap = look.cap; u.uHue = look.hue; u.uLiftExp = look.liftExp;
      u.uDark.set(dark); u.uBright.set(bright);
      // Lit walls off: their meshes aren't drawn at all.
      m.visible = show && (m === fieldState.mesh || look.face > 0);
    }
  }
  fieldState.ms = performance.now() - t0;
}

function rebuild() {
  state.plans = [];
  state.merged = [];
  if (!canvas?.ready || !canvas.lighting) { clearSources(); drawDebug(); return; }
  // Switched off (live once started: no reload).
  if (worldGet("enabled") === false) {
    const had = state.sources.size;
    clearSources(); resetSimple(); finish();
    if (had) canvas.perception.update({ refreshLighting: true, refreshVision: true });
    return;
  }
  if (simpleMode()) {
    if (state.sources.size) { clearSources(); canvas.perception.update({ refreshLighting: true, refreshVision: true }); }
    try { rebuildSimple(); } catch (err) { console.error(`${MODULE_ID} | bounce | simple bounce failed`, err); }
    finish();
    return;
  }
  const key = `${canvas.scene?.id}|${canvas.level?.id ?? ""}`;
  if (state.regionsKey !== key) { state.regions = []; state.regionsKey = key; clearSources(); }
  loadFloor();
  const Clipper = globalThis.ClipperLib;
  const list = Clipper ? emitters() : [];
  if (!list.length) { clearSources(); finish(); return; }
  const g = canvas.dimensions.size;
  const floorElev = levelBottom();
  const ctx = {
    g, radius: roomReach(), rect: canvas.dimensions.sceneRect, floorElev, Clipper,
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
  drawDebug();
}

const num = (v, d) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));

/** Same area, new numbers (a light moved in it): uniforms only, no new sweep or shadows. */
function updateSource(src, b) {
  src._penumbraBounce = b;
  src._penumbraFrom = b.dirSource;
  const dim = areaDim(b);
  if (dim !== src._penumbraDim) {
    src._penumbraDim = dim;
    const r = Math.max(b.radius + canvas.dimensions.size / 2, 1);
    try { src.initialize({ bright: dim ? 0 : r, dim: r }); } catch (err) { console.error(`${MODULE_ID} | bounce`, err); }
  }
  setLift(src);
}

/**
 * Does a bounce area count as dim light (game rules)? Yes if any light feeding
 * it says so (each light's Dim light box, on by default; token lights: yes).
 */
function areaDim(b) {
  for (const key of b.emitters ?? []) {
    const [type, id] = String(key).split(".");
    if (type !== "AmbientLight") return true;
    const doc = canvas.scene?.lights?.get(id);
    if (!doc || bounceFlags(doc).dim) return true;
  }
  return false;
}

function addSource(sourceId, b) {
  const Cls = getSourceClass();
  const src = new Cls({ sourceId });
  src._penumbraBounce = b;
  src._penumbraFrom = b.dirSource;
  const r = Math.max(b.radius + canvas.dimensions.size / 2, 1);
  src._penumbraDim = areaDim(b);
  src.initialize({
    x: b.origin.x, y: b.origin.y, elevation: levelBottom(),
    bright: src._penumbraDim ? 0 : r, dim: r, attenuation: 0, angle: 360, rotation: 0,
    color: toHex(b.tint), alpha: 1, luminosity: 0.5,
    walls: false, vision: false, disabled: false
  });
  setLift(src);
  if (typeof src.add === "function") src.add();
  else canvas.effects.lightSources.set(sourceId, src);
  state.sources.set(sourceId, src);
}

/* -------------------------------------------- */
/*  Debug drawing (rooms, light patches)        */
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
 * scene / on / off), Dim light, and the look (Strength, Colour, Lift), each
 * blank = the scene's / world's (shown as the placeholder). Fields named
 * after the flags: live, previewed, reverted like the rest.
 */
/**
 * The settings window: Rooms-only settings (Outdoor bounce) hidden while the light field is the method, shown
 * again as soon as Rooms is picked (before saving).
 */
function roomsOnlySettings(app, element) {
  const root = typeof element?.querySelector === "function" ? element : element?.[0];
  const method = root?.querySelector?.(`[name="${MODULE_ID}.${S("method")}"]`);
  const rows = [S("outdoor")].map(k => root?.querySelector?.(`[name="${MODULE_ID}.${k}"]`)?.closest(".form-group")).filter(Boolean);
  if (!method || !rows.length) return;
  const sync = () => { for (const r of rows) r.hidden = method.value !== "rooms"; };
  method.addEventListener("change", sync);
  sync();
}

export function buildSheetSection(doc, ui) {
  const f = bounceFlags(doc);
  const own = readFlag(doc, FLAG_KEY) ?? {};
  const look = sceneLook();
  const name = k => flagField(`${FLAG_KEY}.${k}`);
  const kind = lightKind(doc);
  const byDefault = kindBounces(kind) ? L("ModeDefaultOn") : L("ModeDefaultOff");
  // Blank: the scene's / world's look (its value greyed). Values saved under an unticked Customize (before
  // 0.24.0) show blank; the hidden override field clears that state on the next save.
  const ownVal = k => (f.override && given(own[k]) ? own[k] : "");
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-bounce";
  fieldset.dataset.pnKey = "pn:bounce";
  fieldset.innerHTML = `<legend><i class="fa-solid fa-sun pn-icon"></i>${L("Section")}</legend>
    <input type="hidden" name="${name("override")}" value="true">
    <div class="pn-grid">
      ${ui.row(L("On"), L("OnHint"), ui.select(name("mode"), f.mode, [["default", byDefault], ["on", L("ModeOn")], ["off", L("ModeOff")]]))}
      ${fieldMode() ? "" : ui.row(L("Dim"), L("DimHint"), `<input type="checkbox" name="${name("dim")}" ${f.dim ? "checked" : ""}>`, { cls: "pn-bounce-dim" })}
      ${ui.row(L("Strength"), L("StrengthHint"), ui.range(name("strength"), ownVal("strength"), 0, 1, 0.01, "", { placeholder: look.strength }), { cls: "pn-bounce-look" })}
      ${simpleMode() ? ui.row(L("Spread"), L("SpreadHint"), ui.range(name("spread"), ownVal("spread"), 0, 1, 0.01, "", { placeholder: look.spread ?? DEFAULT_SPREAD }), { cls: "pn-bounce-look" }) : ""}
      ${simpleMode() ? "" : ui.row(L("FloorBlend"), L("FloorBlendHint"), ui.range(name("floorBlend"), ownVal("floorBlend"), 0, 1, 0.05, "", { placeholder: look.floorBlend, ends: [L("ColourLight"), L("ColourFloor")] }), { cls: "pn-bounce-look" })}
      ${fieldMode() || simpleMode() ? "" : ui.row(L("Toe"), L("ToeHint"), ui.range(name("toe"), ownVal("toe"), 0, 1, 0.01, "", { placeholder: look.toe }), { cls: "pn-bounce-look" })}
    </div>`;
  const mode = fieldset.querySelector(`[name="${name("mode")}"]`);
  const sync = () => {
    const on = mode.value === "on" || (mode.value === "default" && kindBounces(kind));
    for (const r of fieldset.querySelectorAll(".pn-bounce-dim, .pn-bounce-look")) r.classList.toggle("pn-na", !on);
  };
  mode.addEventListener("change", sync);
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
    ${look("spread", L("Spread"), L("SceneLookHint"), 3, 0.05)}
`;
  return box;
}

/* -------------------------------------------- */
/*  Lifecycle                                   */
/* -------------------------------------------- */

export function init() {
  // Tokens in Simple's lifted shade count as lit (0.51.10): Foundry asks this for each token it may show.
  wrapPath("foundry.canvas.groups.EffectsCanvasGroup.prototype.testInsideLight", function (wrapped, point, ...rest) {
    const lit = wrapped(point, ...rest);
    if (lit || !active || !point) return lit;
    try { return simpleLitAt(point.x, point.y); } catch { return lit; }
  }, path => console.warn(`${MODULE_ID} | bounce | ${path} not found: tokens in bounce light aren't revealed`));
  debug = debugOn();
  Hooks.on("penumbraDebug", v => { debug = v; if (active) schedule(); });
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  // A light re-initialized (moved, orbiting, dragged, edited): plan again (throttled).
  wrapPath(`${P}.initializeLightSource`, function (wrapped, ...args) {
    const out = wrapped(...args);
    const doc = this.document;
    // A light sheet slider that changes only the light's look (grading, colour…): the save replans, once.
    if (isLookOnly()) return out;
    if (lightKind(doc) === "directional" && isOrbiting(doc) && !this.isPreview) schedule(orbitThrottle());
    else if (lightKind(doc) === "directional" || bounceFlags(doc).on || state.sources.size) schedule();
    // Shadow Tint (0.52.0): a tinted light (or one that was) replans Simple.
    else if (simpleMode() && (softHooks.shadowTintOf?.(this.lightSource) || simpleState.tintLights?.has(`AmbientLight.${doc.id}`))) schedule();
    return out;
  }, path => console.error(`${MODULE_ID} | bounce | can't patch ${path}: not found`));
  Hooks.on("canvasReady", () => { floor.src = null; forgetRegions(); state.regionsKey = null; schedule(); });
  Hooks.on("canvasTearDown", () => { fieldTicker.remove(); clearTimeout(state.timer); state.timer = null; clearTimeout(state.settleTimer); state.settleTimer = null; state.movingUntil = 0; clearSources(); state.plans = []; state.merged = []; forgetRegions(); state.regionsKey = null; drawDebug(); destroyField(); resetSimple(); simpleState.areas = null; simpleState.grid = null; });
  // Field mode: fed and spread each frame something changed (cheap on the GPU; nothing when the scene is still).
  // On the canvas's own ticker, just before it draws (LOW + 1: after Foundry's perception updates, before the
  // render at LOW), so a frame never shows the field a step behind what was fed.
  Hooks.on("canvasReady", () => {
    fieldTicker.remove();
    fieldTicker.on = canvas?.app?.ticker ?? globalThis.PIXI?.Ticker?.shared ?? null;
    fieldTicker.on?.add?.(fieldTick, null, (globalThis.PIXI?.UPDATE_PRIORITY?.LOW ?? -25) + 1);
  });
  // Foundry empties the illumination layer's container each time it refreshes lighting (any light moved,
  // switched, edited) and puts its lights back: the field's mesh goes straight back in, or that frame was
  // drawn without the bounce (a flicker everywhere it shows; twice for a light switched off and on).
  Hooks.on("lightingRefresh", () => { if (fieldState.field && fieldMode()) fieldMesh(fieldState.field); if (simpleMode()) placeSimple(); });
  // Simple's seeing mesh: back into Foundry's vision whenever it's rebuilt (a new canvas draws a new one).
  Hooks.on("sightRefresh", () => { if (simpleMode()) placeSee(); });
  for (const h of ["createWall", "updateWall", "deleteWall"]) Hooks.on(h, () => wallsMoving());
  // Slow Doors (with its hook): a door's edges change while it slides; areas are re-checked once it stops.
  Hooks.on("slowDoors.edgesChanged", () => wallsMoving());
  for (const h of ["createAmbientLight", "deleteAmbientLight"]) Hooks.on(h, () => schedule());
  Hooks.on("destroyAmbientLight", light => { if (light?.isPreview) schedule(); });
  Hooks.on("updateAmbientLight", (doc, changes) => {
    // Gobo settings that don't change its colour (size, spin, drift, blur…): nothing to replan.
    const flat = foundry.utils.flattenObject?.(changes) ?? changes;
    const keys = Object.keys(flat).filter(k => k !== "_id");
    const goboKey = `flags.${MODULE_ID}.gobo.`;
    if (keys.length && keys.every(k => k.startsWith(goboKey) && !["image", "path", "strength"].includes(k.slice(goboKey.length)))) return;
    const feeds = state.plans.some(p => p.emitter === `AmbientLight.${doc.id}`);
    if (feeds || lightKind(doc) === "directional" || bounceFlags(doc).on || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`) || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.shadows`)) schedule();
  });
  // Token lights: they move with their token (when the world's "Token lights bounce" is on).
  const tokenLit = t => { const l = t?.document?.light; return !!l && ((Number(l.dim) || 0) > 0 || (Number(l.bright) || 0) > 0); };
  const tokensOn = () => kindBounces("token");
  const tokenTinted = t => simpleMode() && (!!softHooks.shadowTintOf?.(t?.light ?? t?.lightSource ?? { object: t }) || simpleState.tintLights?.has(`Token.${t?.document?.id}`));
  Hooks.on("refreshToken", (token, flags) => {
    if ((!tokensOn() || !tokenLit(token)) && !tokenTinted(token)) return;
    if (!flags || flags.refreshPosition || flags.refreshElevation || flags.refreshState) schedule();
  });
  Hooks.on("updateToken", (doc, changes) => { if ((tokensOn() && (doc.light || state.sources.size)) || foundry.utils.hasProperty(changes ?? {}, `flags.${MODULE_ID}.shadows`) || tokenTinted(doc.object)) schedule(); });
  for (const h of ["createToken", "deleteToken"]) Hooks.on(h, () => { if (tokensOn()) schedule(); });
  // The scene's own bounce settings (its config sheet).
  Hooks.on("updateScene", (scene, changes) => {
    if (scene === canvas?.scene && foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)) schedule();
  });
  Hooks.on("penumbraVisualize", () => drawDebug());
  Hooks.on("renderSettingsConfig", roomsOnlySettings);
  // Soft Shadows' Default Wall Height sets how much bounce a wall stops: the field's walls are drawn again.
  const wallHeightKey = key => /softShadows\.wallHeight$/.test(String(key ?? ""));
  // Brightness at 0.5 scales every light's bounce (brightnessGain): fed again, saved or previewed.
  const brightnessKey = key => /general\.brightnessAt$/.test(String(key ?? ""));
  Hooks.on("updateSetting", setting => { if (active && brightnessKey(setting?.key)) { if (fieldMode()) markFieldDirty(false); else schedule(0); } });
  Hooks.on("clientSettingChanged", key => { if (active && brightnessKey(key)) { if (fieldMode()) markFieldDirty(false); else schedule(0); } });
  Hooks.on("penumbraSettingsPreview", key => { if (active && (key === null || brightnessKey(key)) && fieldMode()) markFieldDirty(false); });
  Hooks.on("updateSetting", setting => { if (fieldMode() && wallHeightKey(setting?.key)) markFieldDirty(true); });
  Hooks.on("penumbraSettingsPreview", key => { if (fieldMode() && (key === null || wallHeightKey(key))) markFieldDirty(true); });
  // Live: the settings window's unsaved values, and the world switch without a reload.
  Hooks.on("penumbraSettingsPreview", key => { if (!key || key.startsWith(`${FEATURE}.`)) schedule(0); });
  liveSwitch(FEATURE, () => schedule(0));
  // The halo follows a directional light's mask whenever Soft Shadows redraws it.
  softHooks.onMaskDrawn = source => {
    // The field's emission reads lamps' and spotlights' masks: fed again once one of those is redrawn (a door
    // moving: every frame). Other lights' masks (a directional light's, a light that doesn't bounce) change nothing.
    if (fieldMode() && fieldState.field && fieldState.maskUsers.has(source?.sourceId)) markFieldDirty(false);
    if (state.sources.size) followMasks(source);
  };
  Hooks.on("penumbraQuality", () => { if (active) followMasks(); });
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
        method: simpleMode() ? "simple" : fieldMode() ? "field" : "rooms",
        simple: simpleMode() ? { areas: simpleState.areas?.length ?? null, grid: simpleState.grid ? [simpleState.grid.w, simpleState.grid.h] : null, doors: simpleState.doors ?? [], lifts: simpleState.entries.map(e => ({ light: e.light, lift: +e.lift.toFixed(3), share: +e.share.toFixed(3), squares: Math.round(e.squares) })), lastMs: +simpleState.ms.toFixed(1), timing: simpleState.timing ?? null, drawn: !!simpleState.mesh?.parent, seen: !!simpleState.see?.parent, walls: simpleState.wallStats ?? null } : null,
        field: fieldState.field ? { texels: [fieldState.field.w, fieldState.field.h], pxPerTexel: fieldState.field.px, halfFloat: fieldState.field.precise, lights: fieldState.lights, updates: fieldState.updates, settling: fieldState.settle, lastMs: +fieldState.ms.toFixed(2), drawnIn: fieldState.container ? "illumination" : fieldState.missing, litWallsColourIn: fieldState.colourIn, look: fieldLook(), closedPlaces: fieldState.field.darkInfo ?? [] } : null,
        lights: state.plans.map(p => ({ light: p.emitter, kind: p.kind, areas: p.rooms.length })),
        areas: state.merged.map(b => {
          const c = geo.polygonCentroid(b.room);
          return {
            at: [Math.round(c.x / g), Math.round(c.y / g)], squares: Math.round(b.roomArea / (g * g)), litShare: +(b.litArea / b.roomArea).toFixed(3),
            lift: +b.lift.toFixed(3), raw: +(b.raw ?? 0).toFixed(3), toe: +(b.toe ?? 0).toFixed(3), strength: +(b.strengthMax ?? b.strength ?? 1).toFixed(2),
            patches: (b.patches ?? []).length, dim: areaDim(b), enclosed: +(state.regions.find(r => r.id === b.region)?.weight ?? 1).toFixed(2), openToSky: +(b.open ?? 0).toFixed(2), floor: hex(b.floor), tint: hex(b.tint), lights: b.emitters, whole: b.whole
          };
        })
      };
      // One line to copy (the object view collapses in the console).
      console.log(`${MODULE_ID} | bounce | diagnose ${JSON.stringify(report)}`);
      return report;
    },
    _test: { injectLift, colorOf, planBounce: geo.planBounce, state, followMasks }
  };
}

/* -------------------------------------------- */
/*  Simple method (0.51): an even lift per area */
/* -------------------------------------------- */

const simpleState = { areas: null, grid: null, key: null, entries: [], shown: new Map(), mesh: null, companion: null, see: null, nearMaps: new Map(), nearTex: null, nearRect: new Float32Array([0, 0, 1, 1]), nearSize: new Float32Array([1, 1]), nearAtlas: new Float32Array([1, 1, 1]), ranges: [], order: [], lastTick: 0, easing: false, ms: 0 };

/**
 * The walls areas are cut at (0.51.2): the level's walls as laid out, not where a door's panel is mid-swing, so
 * areas stay put while a door moves. Edges of plain walls (not doors) that stop light or movement, and every
 * doorway (open or shut) from the scene's door walls. Other modules' extra edges don't count.
 */
function areaWalls() {
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES;
  const NONE = S.NONE ?? 0;
  const byId = new Map();
  for (const w of canvas.scene?.walls ?? []) if (w?.id) byId.set(w.id, w);
  const doors = [];
  for (const w of byId.values()) {
    if (!(Number(w.door) > 0) || !Array.isArray(w.c) || w.c.length < 4) continue;
    doors.push({ id: w.id, ax: w.c[0], ay: w.c[1], bx: w.c[2], by: w.c[3] });
  }
  // An edge no wall document claims, lying along a doorway or hinged at one of its ends no longer than it: a
  // door module's panel (it mustn't cut areas, or they'd change as the door moves).
  const doorLike = e => doors.some(d => {
    const len = Math.hypot(d.bx - d.ax, d.by - d.ay);
    if (doorOpenness(d, [e]) < 0.999) return true;
    const elen = Math.hypot(e.bx - e.ax, e.by - e.ay);
    if (elen > len + 3) return false;
    const near = (x, y, px, py) => Math.hypot(x - px, y - py) <= 3;
    return near(e.ax, e.ay, d.ax, d.ay) || near(e.ax, e.ay, d.bx, d.by) || near(e.bx, e.by, d.ax, d.ay) || near(e.bx, e.by, d.bx, d.by);
  });
  const out = [], stats = { documents: 0, other: 0, doorPanels: 0 };
  for (const edge of canvas.edges?.values?.() ?? []) {
    if (!edge?.a || !edge?.b || /bound|darkness/i.test(edge.type ?? "")) continue;
    if ((edge.move ?? NONE) === NONE && (edge.light ?? NONE) === NONE && !(edge.object?.document ?? byId.get(edge.id))) continue;
    const seg = { ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y };
    const doc = edge.object?.document ?? byId.get(edge.id) ?? byId.get(String(edge.id ?? "").split(".").pop()) ?? null;
    if (doc) {
      if (Number(doc.door) > 0) continue;
      stats.documents++;
    } else {
      if (doorLike(seg)) { stats.doorPanels++; continue; }
      stats.other++;
    }
    out.push(seg);
  }
  for (const d of doors) out.push({ ax: d.ax, ay: d.ay, bx: d.bx, by: d.by });
  return { walls: out, doors, stats };
}

/** Plan every bouncing light's lifts (and door glows); they ease to their new values (simpleTick). */
function rebuildSimple() {
  const Clipper = globalThis.ClipperLib;
  const list = Clipper ? emitters() : [];
  const tinted = Clipper ? tintEmitters() : [];
  const t0 = performance.now();
  simpleState.tintLights = new Set(tinted.map(e => e.key));
  if (!list.length && !tinted.length) { setTargets([]); simpleState.ms = 0; return; }
  const g = canvas.dimensions.size, rect = canvas.dimensions.sceneRect, floorElev = levelBottom();
  const aw = areaWalls();
  const maxCells = quality().reachCells;
  const key = `${canvas.scene?.id}|${canvas.level?.id ?? ""}|${rect.width}x${rect.height}|${maxCells}|${polySig(aw.walls.flatMap(w => [w.ax, w.ay, w.bx, w.by]))}`;
  if (!simpleState.areas || simpleState.key !== key) {
    simpleState.areas = simpleAreas({ rect, walls: aw.walls, Clipper });
    simpleState.grid = simpleGrid({ rect, walls: aw.walls, g, maxCells });
    simpleState.ids = areaCells(simpleState.grid, simpleState.areas);
    simpleState.key = key;
    simpleState.wallStats = { ...aw.stats, doors: aw.doors.length };
  }
  const areas = simpleState.areas, areaIndex = new Map(areas.map((a, i) => [a, i]));
  // Where light lands: the walls as they are now (a door's panels included).
  const walls = wallSegments(floorElev);
  const ppu = g / (Number(canvas.dimensions.distance) || 5);
  const entries = [];
  const tm = { areas: performance.now() - t0, lit: 0, plan: 0, near: 0 };
  for (const e of list) {
    try {
      const cfg = e.kind === "token" ? sceneLook() : bounceFlags(e.doc);
      const strength = strengthCurve(num(cfg.strength, geo.DEFAULTS.strength));
      const gain = brightnessGain(e.doc);
      if (!(strength > 0 && gain > 0)) continue;
      const tint = goboTint(e.doc);
      const color = colorOf(e.doc).map((v, i) => v * tint[i]);
      let lit, circle = null, own = [0, 0, 0, 0];
      let tk = performance.now();
      if (e.kind === "directional") {
        // Kept while the light and walls stay the same (0.51.9: a lamp moving replanned it every time).
        lit = fieldDirectionalLit(e, { stale: wallsBusyFor() > 0 }) ?? [];
      } else {
        const hard = softHooks.hardShapeOf?.(e.source) ?? e.source.shape?.points;
        if (!(hard?.length >= 6)) continue;
        lit = [[...hard]];
        const d = e.source.data ?? {};
        const r = Math.max(Number(d.dim) || 0, Number(d.bright) || 0, Number(d.radius) || 0);
        if (!(r > 0)) continue;
        circle = { x: d.x, y: d.y, r };
        // A lamp (not a spotlight: its pool isn't round it): its bright and dim zones, for the cap (0.53.4).
        if (lightKind(e.doc) !== "spot") own = [d.x, d.y, Number(d.bright) || 0, r];
      }
      const litC = litCells(simpleState.grid, lit);
      // 0.53.5: a lamp's or spotlight's short-wall shadows aren't lit ground (its hard shape goes over short walls):
      // Spread then fades the lift into them from their edges, and the lit share counts them out. A directional
      // light's lit area already leaves them out.
      if (e.kind !== "directional") unlitShadows(simpleState.grid, litC, softHooks.lowShadowTest?.(e.source));
      tm.lit += performance.now() - tk; tk = performance.now();
      // This light's own reach map (0.51.8), at its Spread, out to where it's as good as nothing (8 halvings).
      const half = REACH.half * g * spreadOf(cfg);
      const nearMap = nearness(simpleState.grid, null, half, simpleState.ids, 8 * half, litC);
      simpleState.nearMaps.set(e.key, nearMap);
      tm.near += performance.now() - tk; tk = performance.now();
      const plan = planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC, circle });
      tm.plan += performance.now() - tk;
      // 0.53.11: a lamp's or spotlight's bounce reaches no further than its radius and its reach map (8 halvings):
      // its area is cut to that square. Measured live (3000 walls): three lamps each drew over the whole scene's open
      // area, ~11 ms of the graphics card a frame.
      const reachBox = circle ? [circle.x - circle.r - 8 * half, circle.y - circle.r - 8 * half, circle.x + circle.r + 8 * half, circle.y + circle.r + 8 * half] : null;
      for (const p of plan) {
        const lift = simpleLift(p.share, strength, gain);
        if (!(lift > 0.003)) continue;
        const polys = reachBox ? clippedPolys(p.area, reachBox, Clipper) : p.polys;
        if (!polys?.length) continue;
        // 0.53.6: a lamp's or spotlight's lift fades into its short-wall shadows faster than a directional light's
        // (the user: edges first, not the shadow's core).
        entries.push({ key: `${e.key}|${areaIndex.get(p.area)}`, light: e.key, dim: cfg.dim !== false, near: e.kind === "directional" ? 1 : SIMPLE.edgeFirst, nearMap, spread: spreadOf(cfg), areaId: areaIndex.get(p.area) + 1, polys, share: p.share, lift, tint: color,
          own, cap: SIMPLE.relCap * gain,
          fade: [0, 0, 0, 0], area: p.area, squares: p.area.area / (g * g) });
      }
    } catch (err) { console.error(`${MODULE_ID} | bounce | failed to plan ${e.key}`, err); }
  }
  // Shadow Tint (0.52.0): a flat colour in the places a light reaches (a directional light: the areas it lands in; a
  // lamp: within its radius, round walls). Look only (not lit for the rules), no door glows.
  for (const e of tinted) {
    try {
      let tk = performance.now();
      if (e.kind === "directional") {
        const lit = fieldDirectionalLit(e, { stale: wallsBusyFor() > 0 }) ?? [];
        const litC = litCells(simpleState.grid, lit);
        for (const p of planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC })) {
          const i = areaIndex.get(p.area);
          entries.push({ key: `tint|${e.key}|${i}`, light: `tint.${e.key}`, isTint: true, dim: false, near: 0, areaId: i + 1, polys: p.polys, share: p.share, lift: e.tint.lift, tint: e.tint.tint, fade: [0, 0, 0, 0], area: p.area, squares: p.area.area / (g * g) });
        }
      } else {
        const d = e.source.data ?? {};
        const r = Math.max(Number(d.dim) || 0, Number(d.bright) || 0, Number(d.radius) || 0, e.source.radius || 0);
        if (!(r > 0)) continue;
        const hard = softHooks.hardShapeOf?.(e.source) ?? e.source.shape?.points;
        const litC = hard?.length >= 6 ? litCells(simpleState.grid, [[...hard]]) : null;
        // A spotlight (0.52.2): only its beam's pool (its range covered the whole map).
        const mask = typeof e.source._penumbraPool === "function" ? poolMask(simpleState.grid, e.source, d.x, d.y, r) : null;
        const m = withinMap(simpleState.grid, d.x, d.y, r, simpleState.ids, litC, mask);
        simpleState.nearMaps.set(`tint.${e.key}`, m);
        for (const id of m.areas) {
          const a = areas[id - 1];
          if (!a) continue;
          entries.push({ key: `tint|${e.key}|${id - 1}`, light: `tint.${e.key}`, isTint: true, dim: false, near: 1, nearMap: m, areaId: id, polys: a.polys, share: 0, lift: e.tint.lift, tint: e.tint.tint, fade: [0, 0, 0, 0], area: a, squares: a.area / (g * g) });
        }
      }
      tm.tint = (tm.tint ?? 0) + performance.now() - tk;
    } catch (err) { console.error(`${MODULE_ID} | bounce | shadow tint failed for ${e.key}`, err); }
  }
  // Open doors: some of the lift on one side glows into the area behind.
  // tints: Shadow Tint's fills instead of the bounce (0.52.2: a tint glows through an open door too, look only).
  const liftAt = (area, x, y, tints = false) => {
    let lift = 0, spread = 0; const tint = [0, 0, 0];
    for (const e of entries) {
      if (e.area !== area || !e.isTint !== !tints) continue;
      let b = e.lift;
      if (e.fade[2] > 0) { const t = Math.hypot(x - e.fade[0], y - e.fade[1]) / e.fade[2]; const f = Math.min(1, Math.max(0, (t - e.fade[3]) / (1 - e.fade[3]))); b *= 1 - f * f * (3 - 2 * f); }
      if (e.nearMap) b *= e.nearMap.at(x, y);
      lift += b; spread += b * (e.spread ?? 1); for (let k = 0; k < 3; k++) tint[k] += b * e.tint[k];
    }
    return lift > 0 ? { lift: Math.min(SIMPLE.cap, lift), tint: tint.map(v => v / lift), spread: spread / lift } : null;
  };
  // Only what stands on the floor closes a doorway (0.51.7): Slow Doors' wall over an open doorway (its lintel,
  // raised: light passes under it) lies along the doorway too, and counted as shutting every door.
  const lightEdges = walls.light.filter(w => !(Number.isFinite(w.bottom) && w.bottom > floorElev + 0.01)).map(({ ax, ay, bx, by }) => ({ ax, ay, bx, by }));
  const doors = aw.doors.map(d => ({ ...d, open: doorOpenness(d, lightEdges.filter(s => segInBox(s, [Math.min(d.ax, d.bx), Math.min(d.ay, d.by), Math.max(d.ax, d.bx), Math.max(d.ay, d.by)], 4))) }));
  const glows = doorGlows({ areas, doors, liftAt, Clipper, g }).map(x => ({ ...x, light: `door.${x.door}`, dim: true, share: 0, squares: geo.polysArea(x.polys) / (g * g) }));
  if (tinted.length) {
    for (const x of doorGlows({ areas, doors, liftAt: (a, px, py) => liftAt(a, px, py, true), Clipper, g })) {
      glows.push({ ...x, key: `tint|${x.key}`, light: `doortint.${x.door}`, isTint: true, dim: false, share: 0, squares: geo.polysArea(x.polys) / (g * g) });
    }
  }
  simpleState.doors = doors.map(d => ({ id: d.id, open: +d.open.toFixed(2) }));
  let tb = performance.now();
  setTargets([...entries, ...glows]);
  simpleState.ms = performance.now() - t0;
  simpleState.timing = Object.fromEntries(Object.entries({ ...tm, other: tb - t0 - tm.areas - tm.lit - tm.near - tm.plan - (tm.tint ?? 0), build: performance.now() - tb }).map(([k, v]) => [k, +v.toFixed(1)]));
  log(`simple: lights=${list.length} areas=${areas.length} lifts=${entries.length} doors=${glows.length} ms=${simpleState.ms.toFixed(1)}`);
}

/** A spotlight's pool per grid cell (0–1, at the cells' middles; only those within r of the lamp), or null. */
function poolMask(grid, source, x, y, r) {
  const at = source._penumbraPool();
  if (!at) return null;
  const n = grid.w * grid.h, out = new Float32Array(n), c = grid.cell;
  const i0 = Math.max(0, Math.floor((x - r - grid.rect.x) / c)), i1 = Math.min(grid.w - 1, Math.ceil((x + r - grid.rect.x) / c));
  const j0 = Math.max(0, Math.floor((y - r - grid.rect.y) / c)), j1 = Math.min(grid.h - 1, Math.ceil((y + r - grid.rect.y) / c));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const v = at(grid.rect.x + (i + 0.5) * c, grid.rect.y + (j + 0.5) * c);
    out[j * grid.w + i] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

/** A light's Spread for Simple (its own, else the scene's / world's): 0.1 to 3. */
/** Clear the lit cells whose middle is in a light's short-wall shadow (test(x, y): softHooks.lowShadowTest). */
export function unlitShadows(grid, litC, test) {
  if (!test || !litC) return 0;
  const { rect, cell, w, h } = grid;
  let n = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const c = j * w + i;
    if (litC[c] && test(rect.x + (i + 0.5) * cell, rect.y + (j + 0.5) * cell)) { litC[c] = 0; n++; }
  }
  return n;
}
const spreadOf = cfg => spreadCurve(num(cfg?.spread, DEFAULT_SPREAD));

/**
 * The lights' reach maps as one texture (an atlas: a tile per light still shown), built with the mesh. Each shown
 * lift gets its light's tile (`tile`); lights no longer shown drop their maps.
 */
function setNearTexture(order) {
  const grid = simpleState.grid, maps = simpleState.nearMaps;
  const lights = [...new Set(order.map(x => x.entry.light).filter(k => maps.has(k)))];
  for (const k of [...maps.keys()]) if (!lights.includes(k)) maps.delete(k);
  try { simpleState.nearTex?.destroy(true); } catch { /* gone */ }
  simpleState.nearTex = null;
  const tiles = new Map(lights.map((k, i) => [k, i]));
  if (!grid || !lights.length) return tiles;
  const maxSide = canvas?.app?.renderer?.gl?.getParameter?.(canvas.app.renderer.gl.MAX_TEXTURE_SIZE) ?? 4096;
  const atlas = nearAtlas(lights.map(k => maps.get(k).data), grid, maxSide);
  simpleState.nearTex = PIXI.Texture.fromBuffer(atlas.data, atlas.w, atlas.h, { scaleMode: PIXI.SCALE_MODES.NEAREST, wrapMode: PIXI.WRAP_MODES.CLAMP, alphaMode: PIXI.ALPHA_MODES?.NPM ?? 0 });
  simpleState.nearRect.set([grid.rect.x, grid.rect.y, grid.w * grid.cell, grid.h * grid.cell]);
  simpleState.nearSize.set([grid.w, grid.h]);
  simpleState.nearAtlas.set([atlas.w, atlas.h, atlas.cols]);
  return tiles;
}

/** New targets: each lift (by its key) eases from what's shown to its new value; gone ones ease out. */
function setTargets(list) {
  simpleState.entries = list;
  const shown = simpleState.shown, keys = new Set();
  // 0.53.7: a sheet's Bounce slider shows at once (no glide: it read as a second's lag); lights and doors still glide.
  const now = simpleState.instant; simpleState.instant = false;
  for (const e of list) {
    keys.add(e.key);
    const s = shown.get(e.key);
    if (s) { s.entry = e; s.target = e.lift; s.span = e.lift - s.cur; if (now) { s.cur = e.lift; s.span = 0; } }
    else shown.set(e.key, { cur: now ? e.lift : 0, target: e.lift, span: now ? 0 : e.lift, entry: e });
  }
  for (const [k, s] of shown) if (!keys.has(k)) { s.target = 0; s.span = -s.cur; if (now) s.cur = 0; if (s.cur <= 0) shown.delete(k); }
  buildSimple();
}

/** The mesh from what's shown (each lift at its current value; ranges kept for easing). */
function buildSimple() {
  const shown = simpleState.shown;
  if (!shown.size) { destroySimple(); return; }
  const order = [...shown.values()];
  const tiles = setNearTexture(order);
  // A lift whose light has no map (a door's glow): no reach fade.
  const list = order.map(s => ({ ...s.entry, lift: s.cur, near: tiles.has(s.entry.light) ? s.entry.near : 0, tile: tiles.get(s.entry.light) ?? 0 }));
  const b = simpleBuffers(list, PIXI.utils.earcut);
  if (!b.index.length) { destroySimple(); return; }
  const geometryOf = x => new PIXI.Geometry()
    .addAttribute("aVertexPosition", x.position, 2)
    .addAttribute("aTint", x.tint, 3)
    .addAttribute("aLift", x.lift, 1)
    .addAttribute("aFade", x.fade, 4)
    .addAttribute("aFlags", x.flags, 4)
    .addAttribute("aOwn", x.own, 4)
    .addAttribute("aCap", x.cap, 1)
    .addIndex(x.index);
  const geom = geometryOf(b);
  // Seeing (0.52.5): the same areas grown back out to the walls (SEE_GROW), so no strip along a wall goes unseen.
  const bs = simpleBuffers(list, PIXI.utils.earcut, { grow: SEE_GROW });
  const seeGeom = geometryOf(bs);
  const near = simpleState.nearTex ?? PIXI.Texture.WHITE;
  const old = simpleState.mesh, oldSee = simpleState.see;
  const shader = old?.shader ?? PIXI.Shader.from(SIMPLE_VERT, SIMPLE_FRAG, { uDark: new Float32Array([0, 0, 0]), uBright: new Float32Array([1, 1, 1]), uAdd: 0, uNear: near, uNearRect: simpleState.nearRect, uNearSize: simpleState.nearSize, uNearAtlas: simpleState.nearAtlas });
  const seeShader = oldSee?.shader ?? PIXI.Shader.from(SIMPLE_VERT, SIMPLE_SEE_FRAG, { uNear: near, uNearRect: simpleState.nearRect, uNearSize: simpleState.nearSize, uNearAtlas: simpleState.nearAtlas });
  shader.uniforms.uNear = near; seeShader.uniforms.uNear = near;
  const mesh = new PIXI.Mesh(geom, shader);
  mesh.eventMode = "none";
  mesh.blendMode = PIXI.BLEND_MODES.MAX_COLOR ?? PIXI.BLEND_MODES.SCREEN;
  mesh.name = `${MODULE_ID}-bounce-simple`;
  // Seeing: into Foundry's vision (aFlags.y: the light's Dim light box).
  const see = new PIXI.Mesh(seeGeom, seeShader);
  see.eventMode = "none";
  see.blendMode = PIXI.BLEND_MODES.MAX_COLOR ?? PIXI.BLEND_MODES.ADD;
  see.name = `${MODULE_ID}-bounce-simple-see`;
  if (old) { simpleState.companion?.parent?.removeChild(simpleState.companion); simpleState.companion = null; old.parent?.removeChild(old); }
  if (oldSee) oldSee.parent?.removeChild(oldSee);
  const oldGeom = old?.geometry, oldSeeGeom = oldSee?.geometry;
  try { old?.destroy(); oldSee?.destroy(); oldGeom?.destroy(); if (oldSeeGeom !== oldGeom) oldSeeGeom?.destroy(); } catch { /* gone */ }
  simpleState.mesh = mesh; simpleState.see = see;
  simpleState.order = order; simpleState.ranges = b.ranges; simpleState.seeRanges = bs.ranges;
  placeSimple();
  if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
  // What players see and explore follows (once per plan; easing marks the vision dirty each frame).
  try { canvas.perception?.update?.({ refreshVision: true }); } catch { /* no canvas */ }
}

/** Each frame: ease the shown lifts toward their targets (only the lift numbers change). */
function simpleTick() {
  const now = performance.now(), dt = simpleState.lastTick ? Math.min(100, now - simpleState.lastTick) : 16;
  simpleState.lastTick = now;
  if (!simpleState.mesh || simpleState.mesh.destroyed) return;
  if (!easeLifts(simpleState.shown, dt)) {
    if (simpleState.easing) {
      simpleState.easing = false;
      // Settled: drop the ones that eased out, and let Foundry's fog record what's seen now.
      if ([...simpleState.shown.values()].some(s => s.cur <= 0 && s.target <= 0)) {
        for (const [k, s] of simpleState.shown) if (s.cur <= 0 && s.target <= 0) simpleState.shown.delete(k);
        buildSimple();
      } else try { canvas.perception?.update?.({ refreshVision: true }); } catch { /* no canvas */ }
    }
    return;
  }
  simpleState.easing = true;
  const ease = (geom, ranges) => {
    const buf = geom?.getBuffer?.("aLift");
    if (!buf) return;
    const data = buf.data;
    simpleState.order.forEach((s, i) => { const r = ranges?.[i]; if (r) data.fill(s.cur, r.start, r.start + r.count); });
    buf.update(data);
  };
  ease(simpleState.mesh.geometry, simpleState.ranges);
  if (simpleState.see && !simpleState.see.destroyed) ease(simpleState.see.geometry, simpleState.seeRanges);
  if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
}

/**
 * Is this point lit by Simple's bounce, for the game's rules (0.51.10)? Tokens standing in lifted shade are seen
 * (Foundry's light test, testInsideLight). Only lights with Dim light on count; the look doesn't depend on it.
 * Lit where the lift is enough to be seen (as the seeing mesh: 1/80 and up, half seen).
 */
export const SEEN_LIFT = 1 / 80;
function simpleLitAt(x, y) {
  const grid = simpleState.grid, ids = simpleState.ids;
  if (!simpleMode() || !grid || !ids || !simpleState.entries.length) return false;
  const i = Math.floor((x - grid.rect.x) / grid.cell), j = Math.floor((y - grid.rect.y) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return false;
  const area = simpleState.areas?.[ids[j * grid.w + i] - 1];
  if (!area) return false;
  let b = 0;
  for (const e of simpleState.entries) {
    if (!e.dim || e.area !== area) continue;
    let v = e.lift;
    const f = e.fade;
    if (f?.[2] > 0) { const t = Math.min(1, Math.max(0, (Math.hypot(x - f[0], y - f[1]) / f[2] - f[3]) / (1 - f[3]))); v *= 1 - t * t * (3 - 2 * t); }
    if (e.nearMap) v *= e.nearMap.at(x, y);
    b += v;
    if (b >= SEEN_LIFT) return true;
  }
  return false;
}

/** Into Foundry's vision (its lights' part, under the sight mask), once per vision Foundry builds. */
function placeSee() {
  const s = simpleState.see, light = canvas?.visibility?.vision?.light;
  if (!s || s.destroyed || !light || light.destroyed || s.parent === light) return;
  light.addChild(s);
  if (canvas.masks?.vision) canvas.masks.vision.renderDirty = true;
}

/** Into Foundry's illumination layer, last (Foundry empties it on each lighting refresh); its colours follow the scene's darkness. */
function placeSimple() {
  const m = simpleState.mesh;
  if (!m || m.destroyed) return;
  placeSee();
  const box = canvas.effects?.illumination?.lights;
  if (!box) return;
  if (m.parent !== box || box.children.at(-1) !== m) box.addChild(m);
  const u = m.shader.uniforms;
  u.uDark.set(colorRGB(canvas.colors?.ambientDarkness) ?? [0, 0, 0]);
  u.uBright.set(colorRGB(canvas.colors?.ambientBrightest) ?? [1, 1, 1]);
  // Lights adding up (0.49): a companion just before it adds its share over the lights.
  const adding = lightBlend() > 0;
  if (adding && simpleState.companion?.target !== m) { simpleState.companion?.parent?.removeChild(simpleState.companion); simpleState.companion = makeCompanion(m, "uAdd"); }
  if (simpleState.companion) placeCompanion(simpleState.companion, adding);
}

function destroySimple() {
  const had = !!simpleState.see;
  simpleState.companion?.parent?.removeChild(simpleState.companion);
  simpleState.companion = null;
  const m = simpleState.mesh, s = simpleState.see, geom = m?.geometry, seeGeom = s?.geometry;
  simpleState.mesh = null; simpleState.see = null; simpleState.order = []; simpleState.ranges = []; simpleState.seeRanges = [];
  for (const x of [m, s]) if (x && !x.destroyed) { x.parent?.removeChild(x); try { x.destroy(); } catch { /* gone */ } }
  try { geom?.destroy(); if (seeGeom !== geom) seeGeom?.destroy(); } catch { /* gone */ }
  if (had) {
    if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
    try { canvas.perception?.update?.({ refreshVision: true }); } catch { /* no canvas */ }
  }
}

/** Switching away from Simple, or a new canvas: everything shown goes at once. */
function resetSimple() {
  simpleState.shown.clear();
  simpleState.entries = [];
  destroySimple();
  try { simpleState.nearTex?.destroy(true); } catch { /* gone */ }
  simpleState.nearTex = null; simpleState.nearMaps.clear();
}

/** For tests: the field mode's inputs and state. */
export const _field = { fieldLights, fieldWalls, fieldState, markFieldDirty, fieldTick, fieldLook, fieldRes };
/** For tests: the Simple method's state. */
export const _simple = { simpleState, rebuildSimple, placeSimple, simpleTick, areaWalls, simpleLitAt };
