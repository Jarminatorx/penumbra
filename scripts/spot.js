/**
 * Penumbra – Spot (feature of the merged module; was penumbra-spot 0.3.4)
 *
 * A 3D spotlight faked in 2D. A light at (x, y, elevation) points at a target
 * at (x, y, elevation). Its cone meets the floor (the plane at the target's
 * elevation) as an oval: a circle straight down, stretching away from the light
 * as it tilts, growing as the light climbs. Maya-style controls: cone angle,
 * penumbra angle, dropoff.
 *
 * Placeables
 * - Foundry doesn't let modules add new placeable types, so a spotlight is a
 *   pair of Ambient Lights linked by flags:
 *     source: flags.penumbra.spot = { role: "source", targetId, cone, ... }
 *     target: flags.penumbra.spot = { role: "target" }
 *   (was flags["penumbra-spot"].spot; still read as a fallback.)
 *   Both are real placeables: select, drag, arrow keys, copy, delete, elevation,
 *   the light config sheet, Foundry's own sync to players.
 * - The source emits the spotlight (its colour, intensity, luminosity and
 *   animation come from its own light config). The target emits nothing.
 * - Several sources may point at one target.
 * - Q / E (light-config.js) raise and lower selected lights, spotlight parts included.
 * - Any Ambient Light can be made a spotlight from its sheet (a target is
 *   created for it), and turned back into an ordinary light.
 *
 * How the look is faked
 * - The source's light source is a SpotLightSource (a PointLightSource
 *   subclass), swapped in by wrapping AmbientLight#initializeLightSource. Its
 *   data (from AmbientLight#_getLightSourceData) is rewritten: uniform light
 *   out to a radius covering the pool, origin at the light's x, y, elevation =
 *   the target's (the floor the pool lands on).
 * - Walls: Foundry's normal sweep from the light's x, y. With Soft Shadows on,
 *   the spotlight gets soft shadows and finite (Wall Height) shadows like any
 *   light: its bulb at the light's height, its floor at the target's.
 * - _createShapes() clips the swept polygon to the pool (outer cone ∩ range),
 *   so rendering, token vision and detection only count the pool as lit.
 * - Each of the light's shaders (background, coloration, illumination) gets a
 *   function that works out, per pixel, the 3D angle between the beam axis and
 *   the line from the light to that floor point, and scales the output: full in
 *   the cone, soft across the penumbra, cos^dropoff, optional physical falloff,
 *   and a fade at the range. The oval appears on its own.
 *
 * Architecture (shared Penumbra conventions)
 * - One flags object per feature (flags.penumbra.spot), written only on
 *   explicit user action (sheet, Q/E, drag, create).
 * - Pure geometry lives in spot-geometry.js (Node-tested).
 * - Elevations are absolute, in scene units.
 *
 * Targets Foundry v14 only.
 */

import { spotGeometry, clipConvex } from "./spot-geometry.js";
import { MODULE_ID, LEGACY_IDS, makeLogger, readFlag, flagField, wrapPath, pxPerUnit, softHooks, lightKind, numberedName, renamedFor, visualized, stashRadius, restoreRadius, debugOn, quality } from "./shared.js";
import { within, worldPos, lightHandles, peelLight, unpeelLight, tintOf } from "./carrier.js";
import { projectSource, projMap, poolFrame, isAnimated, PROJ_UNIFORMS } from "./projection.js";
import { goboValues, zoomFrame } from "./gobo.js";
import { lampOffset, aimFor, hasMotion } from "./motion.js";

const FEATURE = "spot";
const LEGACY_ID = LEGACY_IDS.spot;
const FLAG_KEY = "spot";
const S = k => `${FEATURE}.${k}`;

/** Beam settings stored on the source light (flags.penumbra.spot). */
export const BEAM_DEFAULTS = {
  cone: 30,          // full cone angle, degrees
  penumbra: 6,       // degrees outside (+) or inside (−) the cone edge
  dropoff: 2,        // cos^dropoff towards the edge (0 = flat)
  falloff: 0.5,      // 0 = even pool, 1 = physical (near side brighter)
  range: 300,        // scene units from the point below the light
  pool: "bright",    // legacy: "bright" | "dim" (read when `dim` isn't set)
  dim: null          // true: the pool counts as dim light (game rules: vision, stealth); null = from `pool`
};

/** Live positions of targets being dragged (preview clones), by target id. */
const livePos = new Map();

/* -------------------------------------------- */
/*  Debug logging                               */
/* -------------------------------------------- */

let debug = false;
const { log } = makeLogger("spot", () => debug);

const L = key => game.i18n.localize(`PENUMBRA.Spot.${key}`);

/* -------------------------------------------- */
/*  Flags                                       */
/* -------------------------------------------- */

/** The spot flags object, or null (merged module first, then the standalone module's). */
export function spotFlags(doc) {
  return readFlag(doc, FLAG_KEY, LEGACY_ID) ?? null;
}
export const isSource = doc => spotFlags(doc)?.role === "source";
export const isTarget = doc => spotFlags(doc)?.role === "target";
export const isSpotPart = doc => isSource(doc) || isTarget(doc);

/** Does the pool count as dim light? The checkbox (`dim`), else the old "Pool light" select (`pool`). */
export const isDim = cfg => (typeof cfg?.dim === "boolean" ? cfg.dim : cfg?.pool === "dim");

function beamConfig(doc) {
  return { ...BEAM_DEFAULTS, ...(spotFlags(doc) ?? {}) };
}

/** A target's current position: a dragged preview wins over the saved document. */
function targetPosition(targetId) {
  if (!targetId) return null;
  const live = livePos.get(targetId);
  if (live) return live;
  const doc = canvas.scene?.lights?.get(targetId);
  if (!doc) return null;
  return { x: doc.x, y: doc.y, elevation: Number(doc.elevation) || 0 };
}

/*
 * Sweep (a siren): flags.penumbra.spot.sweep = { speed (° per second; negative
 * turns the other way), epoch (Date.now() when it started) }. The beam turns
 * round the light at the target's distance, on every client from the flag and
 * its own clock: no document writes while it turns. Null: still.
 */
export function sweepAngle(sweep, now = Date.now()) {
  const speed = Number(sweep?.speed) || 0;
  if (!speed) return 0;
  return ((speed * (now - (Number(sweep.epoch) || 0))) / 1000) * Math.PI / 180;
}
/** The target point turned round the light by the sweep. */
function swept(doc, target, sweep) {
  const a = sweepAngle(sweep);
  if (!a) return target;
  const dx = target.x - doc.x, dy = target.y - doc.y, c = Math.cos(a), s = Math.sin(a);
  return { ...target, x: doc.x + dx * c - dy * s, y: doc.y + dx * s + dy * c };
}

/**
 * Everything a source light needs: its beam config, target position and pool
 * geometry (px). `reason` explains a missing pool.
 */
function computeSpot(doc) {
  const cfg = beamConfig(doc);
  const at = targetPosition(cfg.targetId);
  if (!at) return { cfg, target: null, geom: null, reason: "noTarget" };
  // Motions (motion.js): the lamp swings (pendulum), the aim turns (scan) and wanders (search).
  const off = lampOffset(doc);
  const lamp = { x: doc.x + off.x, y: doc.y + off.y };
  const turned = cfg.sweep ? swept(lamp, at, cfg.sweep) : at;
  const target = aimFor(doc, turned, lamp.x, lamp.y);
  const k = pxPerUnit();
  const geom = spotGeometry({
    lx: lamp.x, ly: lamp.y, lz: (Number(doc.elevation) || 0) * k,
    tx: target.x, ty: target.y, tz: target.elevation * k,
    cone: Number(cfg.cone) || BEAM_DEFAULTS.cone,
    penumbra: Number(cfg.penumbra) || 0,
    range: Math.max(1, Number(cfg.range) || BEAM_DEFAULTS.range) * k
  });
  return { cfg, target, lamp, geom, reason: geom ? null : "below" };
}

/* -------------------------------------------- */
/*  Shader patch                                */
/* -------------------------------------------- */

/*
 * Appended to each of the light's fragment shaders. vUvs spans the light's
 * bounding square: (0.5, 0.5) is the source position (below the light), and
 * ±0.5 is ±radius. All lengths below are in units of the source radius.
 */
const SPOT_GLSL = `
uniform float spotEnabled;
uniform vec3 spotLight;       // light position (0, 0, height)
uniform vec3 spotAxis;        // unit vector, light -> target
uniform float spotCosInner;   // cos(inner half-angle): full light inside
uniform float spotCosOuter;   // cos(outer half-angle): dark outside
uniform float spotDropoff;    // cos^dropoff towards the edge
uniform float spotFalloff;    // 0 = even, 1 = physical irradiance
uniform float spotTargetDist; // light-to-target distance
uniform float spotRange;      // max reach from the ground point; fades over the last 10%

float penumbraSpot(vec2 uv) {
  if (spotEnabled < 0.5) return 1.0;
  vec3 p = vec3((uv - 0.5) * 2.0, 0.0);
  vec3 d = p - spotLight;
  float len = max(length(d), 1e-6);
  float c = dot(d / len, spotAxis);
  float f = smoothstep(spotCosOuter, spotCosInner, c);
  f *= pow(max(c, 1e-4), spotDropoff);
  // Irradiance on the floor ~ cos(incidence) / len^2 = height / len^3; 1 at the target.
  float phys = pow(spotTargetDist / len, 3.0);
  f *= mix(1.0, phys, spotFalloff);
  f *= 1.0 - smoothstep(0.9 * spotRange, spotRange, length(p.xy));
  return clamp(f, 0.0, 1.0);
}
`;

/** penumbraSpot (SPOT_GLSL) in JS, at a floor point (px, py) in units of the source radius from the source. */
export function spotIntensity(v, px, py) {
  const [lx, ly, lz] = v.spotLight, [ax, ay, az] = v.spotAxis;
  const dx = px - lx, dy = py - ly, dz = -lz;
  const len = Math.max(Math.hypot(dx, dy, dz), 1e-6);
  const c = (dx * ax + dy * ay + dz * az) / len;
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a || 1e-9))); return t * t * (3 - 2 * t); };
  let f = ss(v.spotCosOuter, v.spotCosInner, c);
  f *= Math.pow(Math.max(c, 1e-4), v.spotDropoff);
  const phys = Math.pow(v.spotTargetDist / len, 3);
  f *= 1 + (phys - 1) * v.spotFalloff;
  f *= 1 - ss(0.9 * v.spotRange, v.spotRange, Math.hypot(px, py));
  return Math.min(1, Math.max(0, f));
}

const SPOT_UNIFORMS = {
  spotEnabled: 0,
  spotLight: [0, 0, 1],
  spotAxis: [0, 0, -1],
  spotCosInner: 0.9,
  spotCosOuter: 0.8,
  spotDropoff: 0,
  spotFalloff: 0,
  spotTargetDist: 1,
  spotRange: 1
};

/**
 * Insert SPOT_GLSL before main() and scale the output at the end of main().
 * Returns null if the source doesn't look like we expect (then the light keeps
 * its normal shader and the pool is hard-edged).
 */
function injectSpot(src) {
  if (typeof src !== "string" || !src.includes("vUvs")) return null;
  const mainIdx = src.search(/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/);
  if (mainIdx < 0) return null;
  const open = src.indexOf("{", mainIdx);
  let depth = 0, close = -1;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) { close = i; break; }
  }
  if (close < 0) return null;
  let out = "gl_FragColor";
  if (!src.includes("gl_FragColor")) {
    const m = src.match(/out\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(\w+)\s*;/);
    if (!m) return null;
    out = m[1];
  }
  return `${src.slice(0, mainIdx)}${SPOT_GLSL}\n${src.slice(mainIdx, close)}\n  ${out} *= penumbraSpot(vUvs);\n${src.slice(close)}`;
}

/** Spot variants of Foundry's light shader classes, built once per class. */
const spotShaders = new Map();
/** Why a shader class couldn't be patched, by class name (for diagnose()). */
const shaderFailures = {};
/** How often the draw-time fallback had to swap a shader (for diagnose()). */
const shaderSwaps = { count: 0 };

/**
 * The fragment source a shader class would build. v14 builds it in the static
 * method _createFragmentShader(); older versions kept it in a static
 * fragmentShader string.
 */
function baseFragment(Base) {
  if (typeof Base._createFragmentShader === "function") return { via: "_createFragmentShader", src: Base._createFragmentShader() };
  if (typeof Base.fragmentShader === "string") return { via: "fragmentShader", src: Base.fragmentShader };
  return { via: "none", src: undefined };
}

function spotShaderFor(Base) {
  if (!Base || Base.penumbraSpot) return Base;
  if (spotShaders.has(Base)) return spotShaders.get(Base);
  let Derived = Base;
  try {
    const { via, src } = baseFragment(Base);
    const frag = injectSpot(projectSource(src));
    if (frag) {
      const name = `PenumbraSpot${Base.name || "Shader"}`;
      const cls = via === "_createFragmentShader"
        ? class extends Base {
          static penumbraSpot = true;
          static _createFragmentShader(...args) {
            const out = super._createFragmentShader(...args);
            return injectSpot(projectSource(out)) ?? out;
          }
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...SPOT_UNIFORMS, ...PROJ_UNIFORMS() }; }
        }
        : class extends Base {
          static penumbraSpot = true;
          static fragmentShader = frag;
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...SPOT_UNIFORMS, ...PROJ_UNIFORMS() }; }
        };
      Object.defineProperty(cls, "name", { value: name });
      Derived = cls;
      log(`shader patched ${Base.name} via ${via}`);
    } else {
      shaderFailures[Base.name] = typeof src === "string"
        ? `unexpected fragment source (via ${via})`
        : `no fragment source (_createFragmentShader: ${typeof Base._createFragmentShader}, fragmentShader: ${typeof Base.fragmentShader})`;
      log(`shader not patched ${Base.name}: ${shaderFailures[Base.name]}`);
    }
  } catch (err) {
    shaderFailures[Base?.name] = String(err);
    console.error(`${MODULE_ID} | spot | failed to patch ${Base?.name}`, err);
  }
  spotShaders.set(Base, Derived);
  return Derived;
}

/** The shaders currently used by a source's layers. */
function layerShaders(src) {
  const out = [];
  for (const layer of Object.values(src?.layers ?? {})) {
    const s = layer?.shader ?? layer?.mesh?.shader;
    if (s?.uniforms) out.push(s);
  }
  return out;
}

/**
 * Push the beam's 3D description into shaders. Called whenever Foundry
 * refreshes a layer's uniforms and whenever a mesh is created, as well as after
 * initialize: shaders can be built after initialize (when the meshes are first
 * drawn), and they start with the spot effect switched off.
 */
function spotUniformValues(src) {
  const spot = src.object?._penumbraSpot;
  const g = spot?.geom;
  const r = src.radius || src.data?.dim || 1;
  if (!g) return { spotEnabled: 0, pnProjOn: 0, pnGoboOn: 0 };
  // An animation is drawn across the pool (see projection.js), not round the point below the lamp.
  const frame = isAnimated(src) && g.outerPts?.length >= 3 && spot.target
    ? poolFrame(g.outerPts, src.data.x, src.data.y, spot.target.x, spot.target.y) : null;
  const proj = frame ? { pnProjOn: 1, ...projMap({ x: src.data.x, y: src.data.y, r }, frame) } : { pnProjOn: 0 };
  // A gobo is one image across the pool (a slide in a projector), turned with the beam.
  const goboFrame = g.outerPts?.length >= 3 && spot.target ? (frame ?? poolFrame(g.outerPts, src.data.x, src.data.y, spot.target.x, spot.target.y)) : null;
  const gobo = goboFrame ? goboValues(src.object?.document, { x: src.data.x, y: src.data.y, r }, zoomFrame(src.object?.document, goboFrame), { tile: false, source: src }) : { pnGoboOn: 0 };
  return {
    ...proj,
    ...gobo,
    spotEnabled: 1,
    spotLight: new Float32Array([0, 0, g.frame.h / r]),
    spotAxis: new Float32Array(g.frame.axis),
    spotCosInner: Math.cos(g.inner),
    spotCosOuter: Math.cos(g.outer),
    spotDropoff: Math.max(0, Number(spot.cfg.dropoff) || 0),
    spotFalloff: Math.clamp(Number(spot.cfg.falloff) || 0, 0, 1),
    spotTargetDist: g.frame.targetDist / r,
    spotRange: g.range / r
  };
}

function applySpotUniforms(src, shaders = layerShaders(src)) {
  const values = spotUniformValues(src);
  for (const shader of shaders) {
    const u = shader?.uniforms;
    if (!u || !("spotEnabled" in u)) continue;
    Object.assign(u, values);
  }
}

/** For the soft-shadow overlay: the spotlight lights only its beam (Soft Shadows' potential protocol). */
const SPOT_POTENTIAL = {
  key: "spot",
  glsl: `${SPOT_GLSL}
float penumbraPotential(vec2 uv) {
  if (length(uv * 2.0 - 1.0) > 1.0) return -1.0;
  return penumbraSpot(uv);
}
`,
  uniforms: SPOT_UNIFORMS
};

/** "on" | "partial" | "off" | "none": whether the source's shaders are patched. */
function shaderState(src) {
  const shaders = layerShaders(src);
  if (!shaders.length) return "none";
  const patched = shaders.filter(s => "spotEnabled" in s.uniforms).length;
  return patched === shaders.length ? "on" : patched ? "partial" : "off";
}

/* -------------------------------------------- */
/*  Light source                                */
/* -------------------------------------------- */

let SpotLightSource = null;

function getSourceClass() {
  if (SpotLightSource) return SpotLightSource;
  const Base = CONFIG.Canvas.lightSourceClass ?? foundry.canvas.sources.PointLightSource;
  SpotLightSource = class SpotLightSource extends Base {
    /** Soft Shadows: we call softHooks.finishShapes after clipping to the pool. */
    static penumbraFinishesShapes = true;
    /** Soft Shadows overlay: how strongly the beam lights a point. */
    static penumbraPotential = SPOT_POTENTIAL;

    /**
     * Layer table (v14: each layer's defaultShader). Swap in the spot variants,
     * for code that picks shaders from here rather than _configureShaders().
     */
    static get _layers() {
      const layers = super._layers;
      if (!layers || typeof layers !== "object") return layers;
      const out = {};
      for (const [k, v] of Object.entries(layers)) {
        out[k] = v?.defaultShader ? { ...v, defaultShader: spotShaderFor(v.defaultShader) } : v;
      }
      return out;
    }

    /** Swap each layer's shader for its spot variant. */
    _configureShaders() {
      const shaders = super._configureShaders();
      for (const k of Object.keys(shaders ?? {})) shaders[k] = spotShaderFor(shaders[k]);
      return shaders;
    }

    /** Normal sweep from below the light, then clip to the pool, then soft shadows (if on). */
    _createShapes() {
      super._createShapes();
      this._clipToPool();
      softHooks.finishShapes?.(this);
    }

    /** Soft Shadows: lit area and detection stop at the pool too. */
    _penumbraClipShape(flat) {
      const g = this.object?._penumbraSpot?.geom;
      if (!g) return flat;
      const pts = [];
      for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
      const out = clipConvex(pts, g.outerPts);
      return out.length >= 3 ? out.flat() : [this.x, this.y, this.x + 0.5, this.y, this.x, this.y + 0.5];
    }

    /**
     * Soft Shadows: the bulb is at the light's height, its shadows fall on the
     * target's floor, and the mask covers only the pool (the light's square is
     * much bigger: it's centred below the light, the pool off to one side), so
     * its texels go where the light is.
     */
    _penumbraSoftSpec(base) {
      const doc = this.object?.document, spot = this.object?._penumbraSpot;
      if (!doc || !spot?.target) return {};
      const z = Number(doc.elevation) || 0, floor = Number(spot.target.elevation) || 0;
      const out = { heights: { ...base.heights, z: z > floor ? z : null, floor, elev: z, on: z > floor } };
      const pts = spot.geom?.outerPts;
      if (pts?.length >= 3) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        const pad = 2;
        out.rect = [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
      }
      return out;
    }

    _penumbraPotentialUniforms() { return spotUniformValues(this); }

    /** How strongly the beam lights a floor point (0–1): penumbraSpot in JS (for Bounce: how much light lands where). */
    _penumbraIntensityAt(x, y) {
      const v = spotUniformValues(this);
      if (!v.spotEnabled) return 1;
      return spotIntensity(v, (x - this.data.x) / (this.radius || this.data?.dim || 1), (y - this.data.y) / (this.radius || this.data?.dim || 1));
    }

    _clipToPool() {
      const spot = this.object?._penumbraSpot;
      if (!this.shape || !spot?.geom) return;
      try {
        const t0 = performance.now();
        const flat = this.shape.points;
        const swept = [];
        for (let i = 0; i < flat.length; i += 2) swept.push([flat[i], flat[i + 1]]);
        let pts = clipConvex(swept, spot.geom.outerPts);
        // Pool entirely in shadow: keep a sub-pixel sliver so the mesh stays valid.
        if (pts.length < 3) pts = [[this.x, this.y], [this.x + 0.5, this.y], [this.x, this.y + 0.5]];
        replaceShapePoints(this.shape, pts.flat());
        if (debug) {
          const k = pxPerUnit(), g = spot.geom;
          log(`reshape light=${this.object?.id}${this.object?.isPreview ? "(preview)" : ""}`
            + ` height=${(g.frame.h / k).toFixed(1)} tilt=${(g.frame.tilt * 180 / Math.PI).toFixed(1)}`
            + ` pool=${(g.length / k).toFixed(1)}x${(g.width / k).toFixed(1)} swept=${swept.length} points=${pts.length}`
            + ` shader=${shaderState(this)} ms=${(performance.now() - t0).toFixed(1)}`);
        }
      } catch (err) {
        console.error(`${MODULE_ID} | spot | failed to clip the spotlight to its pool`, err);
      }
    }

    /** Always reshape: the target can move while this light's data stays the same. */
    _couldShapesChange() {
      return true;
    }

    _updateCommonUniforms(shader, ...rest) {
      super._updateCommonUniforms(shader, ...rest);
      try { applySpotUniforms(this, shader?.uniforms ? [shader] : undefined); }
      catch (err) { console.error(`${MODULE_ID} | spot | failed to set spotlight uniforms`, err); }
    }

    /**
     * Last resort: if a mesh still got an unpatched shader, replace it with the
     * spot variant of the same class (copying its uniform values), then set the
     * spot uniforms.
     */
    _drawMesh(layerId, ...rest) {
      const mesh = super._drawMesh(layerId, ...rest);
      try {
        const s = mesh?.shader;
        if (s?.uniforms && !("spotEnabled" in s.uniforms)) {
          const Cls = spotShaderFor(s.constructor);
          if (Cls !== s.constructor && typeof Cls.create === "function") {
            const ns = Cls.create();
            for (const [k, v] of Object.entries(s.uniforms)) if (k in ns.uniforms) ns.uniforms[k] = v;
            mesh.shader = ns;
            const layer = typeof layerId === "string" ? this.layers?.[layerId] : null;
            if (layer && "shader" in layer) layer.shader = ns;
            shaderSwaps.count++;
            log(`shader swapped at draw: ${s.constructor.name} -> ${Cls.name} (layer ${layerId})`);
          }
        }
        if (mesh?.shader?.uniforms) applySpotUniforms(this, [mesh.shader]);
      } catch (err) {
        console.error(`${MODULE_ID} | spot | failed to set spotlight uniforms`, err);
      }
      return mesh;
    }
  };
  return SpotLightSource;
}

/** Swap a source polygon's points in place (keeps its class, origin and config). */
function replaceShapePoints(shape, points) {
  shape.points = points;
  if ("_isPositive" in shape) shape._isPositive = undefined;
  if ("bounds" in shape) shape.bounds = shape.getBounds();
}

/* -------------------------------------------- */
/*  Settings and AmbientLight wrappers          */
/* -------------------------------------------- */

export function registerSettings() {
  game.settings.register(MODULE_ID, S("enabled"), {
    name: "PENUMBRA.Spot.Feature.Name",
    hint: "PENUMBRA.Spot.Feature.Hint",
    scope: "world", config: true, type: Boolean, default: true, requiresReload: true
  });
  // No longer used (Visualize is per light now, from its sheet); kept so the
  // migration from the standalone module has somewhere to write.
  game.settings.register(MODULE_ID, S("visualize"), {
    scope: "client", config: false, type: Boolean, default: false
  });
}

let active = false;
export const isActive = () => active;

/**
 * The light's radius only has to cover the pool, but a new radius rebuilds
 * the light's geometry, so while a target is dragged it changed every frame.
 * Keep the last radius while it still covers the pool and isn't over twice
 * what's needed; otherwise take what's needed plus a quarter, rounded up to
 * half a grid square. The beam's shader works in units of the radius and the
 * light is clipped to the pool, so a larger radius looks the same.
 */
function steadyRadius(light, needed) {
  const prev = light._penumbraRadius;
  if (prev && needed <= prev && needed >= prev / 2) return prev;
  const step = (canvas.dimensions?.size ?? 100) / 2;
  const r = Math.ceil((needed * 1.25) / step) * step;
  try { light._penumbraRadius = r; } catch { /* sealed */ }
  return r;
}

/** The feature is on for this world: install everything (called during init). */
export function init() {
  debug = debugOn();
  Hooks.on("penumbraDebug", v => { debug = v; });

  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  const missing = path => console.error(`${MODULE_ID} | spot | can't patch ${path}: not found`);

  // Spot sources get a SpotLightSource; anything else gets the normal class.
  wrapPath(`${P}.initializeLightSource`, function (wrapped, ...args) {
    const want = isSource(this.document) && !this.document.config?.negative;
    const has = SpotLightSource && this.lightSource instanceof SpotLightSource;
    if (this.lightSource && want !== has) {
      try { this.lightSource.destroy(); } catch (err) { console.error(MODULE_ID, err); }
      try { this.lightSource = undefined; } catch { /* read-only in this version */ }
    }
    if (!want) return wrapped(...args);
    const prev = CONFIG.Canvas.lightSourceClass;
    CONFIG.Canvas.lightSourceClass = getSourceClass();
    try {
      return wrapped(...args);
    } finally {
      CONFIG.Canvas.lightSourceClass = prev;
      const src = this.lightSource;
      if (src && !(src instanceof SpotLightSource)) log(`light=${this.id} did not get a SpotLightSource (class swap failed)`);
      if (src) applySpotUniforms(src);
      scheduleOverlay();
    }
  }, missing);

  // Spot sources: rewrite the light data around the pool.
  wrapPath(`${P}._getLightSourceData`, function (wrapped, ...args) {
    const data = wrapped(...args);
    const doc = this.document;
    if (!isSource(doc) || doc.config?.negative) {
      this._penumbraSpot = null;
      return data;
    }
    const spot = computeSpot(doc);
    this._penumbraSpot = spot;
    if (!spot.geom) return { ...data, disabled: true };
    // Never past the canvas's diagonal (maxR): Foundry caps a light's sweep there, so a longer radius left the
    // light's mesh and Penumbra's maths on two different scales (shadows drawn shrunk toward the lamp, seen with
    // long pools at steep tilts). Nothing is lost: from a lamp on the canvas, maxR reaches all of it.
    const maxR = canvas.dimensions?.maxR || Infinity;
    const radius = Math.min(steadyRadius(this, spot.geom.radius + canvas.dimensions.size / 2), maxR);
    return {
      ...data,
      ...(spot.lamp ? { x: spot.lamp.x, y: spot.lamp.y } : {}),
      bright: isDim(spot.cfg) ? 0 : radius,
      dim: radius,
      attenuation: 0,
      angle: 360,
      rotation: 0,
      // The pool lies on the target's floor; keeps the light on that level.
      elevation: spot.target.elevation
    };
  }, missing);

  // Targets emit no light.
  wrapPath(`${P}._isLightSourceDisabled`, function (wrapped, ...args) {
    const disabled = wrapped(...args);   // always chain (libWrapper requires it)
    return isTarget(this.document) || disabled;
  }, missing);

  installHooks();
  active = true;
}

/* -------------------------------------------- */
/*  Keeping sources in step with targets        */
/* -------------------------------------------- */

/** Source placeables (saved and dragged previews) that point at a target. */
function sourcesFor(targetId) {
  const layer = canvas.lighting;
  if (!layer) return [];
  const all = [...(layer.placeables ?? []), ...(layer.preview?.children ?? [])];
  return all.filter(l => isSource(l.document) && spotFlags(l.document).targetId === targetId);
}

/*
 * Re-aim queue: at most one pass per canvas ticker frame.
 *
 * `now`: re-aim at once. Used from refresh hooks (a dragged target, a moving
 * token), which run while the canvas applies its render flags, before
 * perception and the render. Queued for the ticker instead, the re-aim ran
 * after perception had been applied for that frame: the light's source was
 * rebuilt but lighting refreshed a frame later, every frame of the drag, so
 * the pool flickered and its shadows jumped.
 */
const pendingTargets = new Set();
let reaimScheduled = false;

function reaimFor(targetId, now = false) {
  pendingTargets.add(targetId);
  if (now) { flushReaim(); return; }
  if (reaimScheduled || !canvas?.app?.ticker) return;
  reaimScheduled = true;
  canvas.app.ticker.addOnce(flushReaim);
}

function flushReaim() {
  reaimScheduled = false;
  if (!pendingTargets.size) return;
  let n = 0;
  for (const id of pendingTargets) {
    for (const light of sourcesFor(id)) {
      try { light.initializeLightSource(); peelAmbientLight(light); n++; }
      catch (err) { console.error(`${MODULE_ID} | spot | failed to re-aim light ${light.id}`, err); }
    }
  }
  pendingTargets.clear();
  if (n) canvas.perception.update({ refreshLighting: true, refreshVision: true });
  scheduleOverlay();
}

/*
 * Sweeping spotlights: one ticker callback while any exists, re-aiming them at
 * the Quality setting's motion pace (every frame at Highest).
 */
const sweep = { ticker: null, last: 0 };
function sweepingLights() {
  return (canvas.lighting?.placeables ?? []).filter(l => !l.isPreview && isSource(l.document) && (Number(spotFlags(l.document)?.sweep?.speed) || hasMotion(l.document)));
}
function sweepTick() {
  const now = performance.now();
  if (now - sweep.last < quality().motionMs) return;
  sweep.last = now;
  const lights = sweepingLights();
  if (!lights.length) { stopSweeps(); return; }
  for (const light of lights) {
    try { light.initializeLightSource(); peelAmbientLight(light); }
    catch (err) { console.error(`${MODULE_ID} | spot | failed to sweep light ${light.id}`, err); }
  }
  canvas.perception.update({ refreshLighting: true, refreshVision: true });
  scheduleOverlay();
}
function updateSweeps() {
  if (sweepingLights().length) {
    if (!sweep.ticker && canvas?.app?.ticker) { sweep.ticker = sweepTick; canvas.app.ticker.add(sweep.ticker); }
  } else stopSweeps();
}
function stopSweeps() {
  if (sweep.ticker) canvas?.app?.ticker?.remove?.(sweep.ticker);
  sweep.ticker = null;
}

/**
 * Spotlight parts don't use the light's radius: hide its field (the radius
 * circle) and the resize handle (carrier.js). Targets get a crosshair; a
 * source gets a triangle in its tint, its tip at the light and its wide side
 * towards the target (a disc when the target is straight below it).
 */
/** A pie slice: tip at (x, y), pointing at `angle`, `len` long, ±`half` radians, its far side an arc. */
function beamPoints(x, y, angle, len, half, steps = 12) {
  const pts = [x, y];
  for (let i = 0; i <= steps; i++) {
    const t = angle - half + (2 * half * i) / steps;
    pts.push(x + len * Math.cos(t), y + len * Math.sin(t));
  }
  return pts;
}

function peelAmbientLight(light) {
  try {
    const g = canvas.dimensions?.size ?? 100;
    const r = g * 0.3;
    const doc = light.document;
    let draw, beamGrab = null;
    if (isTarget(doc)) {
      draw = (m, cx, cy) => {
        m.lineStyle(Math.max(2, r / 8), 0x00d0ff, 1).drawCircle(cx, cy, r * 0.7)
          .moveTo(cx - r * 1.3, cy).lineTo(cx - r * 0.35, cy).moveTo(cx + r * 0.35, cy).lineTo(cx + r * 1.3, cy)
          .moveTo(cx, cy - r * 1.3).lineTo(cx, cy - r * 0.35).moveTo(cx, cy + r * 0.35).lineTo(cx, cy + r * 1.3);
      };
    } else {
      const t0 = targetPosition(spotFlags(doc).targetId), sw = spotFlags(doc).sweep;
      const t = t0 && sw ? swept(doc, t0, sw) : t0;
      const dx = t ? t.x - doc.x : 0, dy = t ? t.y - doc.y : 0, d = Math.hypot(dx, dy);
      // The whole beam grabs the light (world coordinates), with a little slack.
      if (d >= g * 0.05) beamGrab = beamPoints(doc.x, doc.y, Math.atan2(dy, dx), g * 0.85, Math.atan2(0.36, 0.75));
      draw = (m, cx, cy) => {
        m.lineStyle(Math.max(2, g / 30), 0x000000, 0.85).beginFill(tintOf(doc), 0.95);
        if (d < g * 0.05) m.drawCircle(cx, cy, g * 0.22);
        else {
          // A beam: tip at the light, 0.75 grid long, its far side an arc facing the target.
          m.drawPolygon(beamPoints(cx, cy, Math.atan2(dy, dx), g * 0.75, Math.atan2(0.3, 0.75)));
        }
        m.endFill();
      };
    }
    // A following target's marker sits under its token while the move isn't saved yet.
    const live = isTarget(doc) && !light.isPreview && spotFlags(doc)?.follow && !draggingTargets.has(doc.id) ? livePos.get(doc.id) : null;
    // The whole marker grabs the light, not just its centre dot.
    const grab = isTarget(doc) ? r * 1.3 : beamGrab ? { radius: g * 0.3, polygon: beamGrab } : g * 0.3;
    peelLight(light, draw, { grab, at: live ?? undefined });
  } catch (err) {
    console.error(`${MODULE_ID} | spot | failed to tidy a spotlight's light controls`, err);
  }
}

function installHooks() {
  Hooks.on("drawAmbientLight", light => { if (isSpotPart(light.document)) peelAmbientLight(light); });

  Hooks.on("refreshAmbientLight", (light, flags) => {
    const doc = light.document;
    if (!isSpotPart(doc)) return;
    peelAmbientLight(light);
    if (light.isPreview && isTarget(doc) && (flags?.refreshPosition || flags?.refreshElevation || flags?.refreshState)) {
      draggingTargets.add(doc.id);
      const p = { x: doc.x, y: doc.y, elevation: Number(doc.elevation) || 0 };
      const was = livePos.get(doc.id);
      // Refreshes come for other reasons too (hover, state): re-aim only on a move.
      if (!was || was.x !== p.x || was.y !== p.y || was.elevation !== p.elevation) {
        livePos.set(doc.id, p);
        reaimFor(doc.id, true);
      }
    }
    scheduleOverlay();
  });

  Hooks.on("destroyAmbientLight", light => {
    if (light.isPreview) draggingTargets.delete(light.document?.id);
    if (light.isPreview && livePos.has(light.document?.id)) {
      livePos.delete(light.document.id);
      reaimFor(light.document.id);
    }
    scheduleOverlay();
  });

  Hooks.on("updateAmbientLight", (doc, changes, options, userId) => {
    if (isTarget(doc)) {
      const moved = "x" in changes || "y" in changes || "elevation" in changes;
      if (moved) livePos.delete(doc.id);
      if (moved) reaimFor(doc.id);
      // Moved by hand while following a token: it stops following (it stays where it was put).
      if (moved && !options?.penumbraSnap && userId === game.user.id && spotFlags(doc)?.follow && game.user.isGM) {
        doc.update({ [flagField(`${FLAG_KEY}.follow`)]: null }).catch(err => console.error(MODULE_ID, err));
        ui.notifications?.info(L("FollowStopped"));
      }
    }
    // Flags-only updates (beam settings, re-linking, conversion) don't re-initialize the light.
    if ((foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)
      || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.-=${FLAG_KEY}`)) && doc.object) {
      doc.object.initializeLightSource();
      // A light that became (or stopped being) a spotlight part: redraw its controls.
      if (isSpotPart(doc)) peelAmbientLight(doc.object);
      else if (lightKind(doc) === "point") unpeelLight(doc.object);
      try { doc.object.renderFlags?.set?.({ refresh: true }); } catch { /* not in this version */ }
      canvas.perception.update({ refreshLighting: true, refreshVision: true });
    }
    scheduleOverlay();
  });

  Hooks.on("createAmbientLight", () => { scheduleOverlay(); updateSweeps(); });
  Hooks.on("updateAmbientLight", () => updateSweeps());
  Hooks.on("deleteAmbientLight", () => updateSweeps());
  Hooks.on("canvasReady", () => { livePos.clear(); scheduleOverlay(); updateSweeps(); });
  Hooks.on("canvasTearDown", () => { livePos.clear(); draggingTargets.clear(); draggedTokens.clear(); clearOverlay(); stopSweeps(); });

  /*
   * Deleting a source also deletes its target, unless another source still
   * points at it. Deleting a target leaves its sources dark (Visualize says so).
   */
  Hooks.on("deleteAmbientLight", (doc, options, userId) => {
    livePos.delete(doc.id);
    scheduleOverlay();
    if (userId !== game.user.id || !isSource(doc)) return;
    deleteTargetIfUnused(doc.parent, spotFlags(doc).targetId, doc.id);
  });

  Hooks.on("penumbraVisualize", () => scheduleOverlay());
  installFollowHooks();
  Hooks.on("canvasTearDown", () => endPlacement());

  Hooks.on("getSceneControlButtons", controls => {
    if (!game.user.isGM || !controls?.lighting?.tools) return;
    controls.lighting.tools["penumbra-spot-add"] = {
      name: "penumbra-spot-add",
      title: "PENUMBRA.Spot.Tools.Add",
      icon: "penumbra-icon penumbra-icon-spot",
      button: true,
      order: 101,
      onChange: () => armPlacement()
    };
  });
}

/* -------------------------------------------- */
/*  Placing a spotlight: click, drag, release   */
/* -------------------------------------------- */

/*
 * After the Add spotlight tool: press on the canvas where the light goes,
 * drag to where it points, release (target there). A click without a drag
 * aims it four squares east. Escape or right click cancels. Pointer events
 * are caught (capture phase, on window) before the canvas sees them, so core
 * doesn't start its own light drag.
 */
const placing = { armed: false, start: null, preview: null, abort: null };

function clientToCanvas(ev) {
  if (typeof canvas.canvasCoordinatesFromClient === "function") return canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY });
  const view = canvas.app.view, r = view.getBoundingClientRect();
  const p = { x: (ev.clientX - r.left) * (canvas.app.renderer.screen.width / r.width), y: (ev.clientY - r.top) * (canvas.app.renderer.screen.height / r.height) };
  return canvas.stage.worldTransform.applyInverse(p);
}

function drawPlacement(a, b) {
  let g = placing.preview;
  if (!g || g.destroyed) {
    g = placing.preview = new PIXI.Graphics();
    g.eventMode = "none";
    canvas.interface?.addChild(g);
  }
  const size = canvas.dimensions.size, w = Math.max(2, size / 25);
  g.clear();
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  if (d > size * 0.25) {
    const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d, len = size * 0.75, half = size * 0.3;
    g.lineStyle(w * 0.6, 0x00d0ff, 0.9).moveTo(a.x, a.y).lineTo(b.x, b.y);
    g.lineStyle(w * 0.6, 0x000000, 0.85).beginFill(0xffffff, 0.9)
      .drawPolygon(beamPoints(a.x, a.y, Math.atan2(uy, ux), len, Math.atan2(half, len))).endFill();
    g.lineStyle(w * 0.75, 0x00d0ff, 1).drawCircle(b.x, b.y, size * 0.2);
  } else {
    g.lineStyle(w * 0.6, 0x000000, 0.85).beginFill(0xffffff, 0.9).drawCircle(a.x, a.y, size * 0.2).endFill();
  }
}

function endPlacement() {
  placing.abort?.abort();
  placing.preview?.parent?.removeChild(placing.preview);
  placing.preview?.destroy();
  Object.assign(placing, { armed: false, start: null, preview: null, abort: null });
}

/** Arm click-drag-release placement (GM, Lighting layer). */
export function armPlacement() {
  if (!game.user.isGM || !canvas?.ready) return;
  endPlacement();
  if (canvas.lighting && !canvas.lighting.active) canvas.lighting.activate();
  placing.armed = true;
  const abort = placing.abort = new AbortController();
  const opts = { capture: true, signal: abort.signal };
  const onCanvas = ev => ev.target === canvas.app?.view;
  const swallow = ev => { ev.preventDefault(); ev.stopImmediatePropagation(); };
  globalThis.addEventListener("pointerdown", ev => {
    if (!onCanvas(ev)) return;
    swallow(ev);
    if (ev.button !== 0) { endPlacement(); return; }
    placing.start = clientToCanvas(ev);
    drawPlacement(placing.start, placing.start);
  }, opts);
  globalThis.addEventListener("pointermove", ev => {
    if (!placing.start) return;
    swallow(ev);
    drawPlacement(placing.start, clientToCanvas(ev));
  }, opts);
  globalThis.addEventListener("pointerup", ev => {
    if (!placing.start) return;
    swallow(ev);
    const a = placing.start, b = clientToCanvas(ev);
    endPlacement();
    const g = canvas.dimensions.size;
    const dragged = Math.hypot(b.x - a.x, b.y - a.y) > g * 0.25;
    const target = dragged ? b : { x: a.x + 4 * g, y: a.y };
    createSpotlight({ x: a.x, y: a.y, targetX: target.x, targetY: target.y }).catch(err => {
      console.error(`${MODULE_ID} | spot | failed to create a spotlight`, err);
      ui.notifications.error(L("Error"));
    });
  }, opts);
  globalThis.addEventListener("keydown", ev => { if (ev.key === "Escape") { swallow(ev); endPlacement(); } }, opts);
  globalThis.addEventListener("contextmenu", ev => { if (onCanvas(ev)) { swallow(ev); endPlacement(); } }, opts);
  ui.notifications?.info(L("PlaceHint"));
}

/** Delete a target light unless a source other than `exceptId` still points at it. */
function deleteTargetIfUnused(scene, targetId, exceptId) {
  if (!targetId || !scene?.lights?.has(targetId)) return;
  const stillUsed = scene.lights.some(l => l.id !== exceptId && isSource(l) && spotFlags(l).targetId === targetId);
  if (!stillUsed) scene.deleteEmbeddedDocuments("AmbientLight", [targetId]).catch(err => console.error(MODULE_ID, err));
}

/* -------------------------------------------- */
/*  Creating spotlights                         */
/* -------------------------------------------- */

/** The beam defaults, overridden by any of `options`. */
function beamFrom(options = {}) {
  const beam = {};
  for (const k of Object.keys(BEAM_DEFAULTS)) beam[k] = options[k] ?? BEAM_DEFAULTS[k];
  return beam;
}

/** Create Ambient Lights on the viewed level (retrying without levels if this scene refuses them). */
async function createLights(scene, docs) {
  const level = canvas.level?.id;
  try {
    return await scene.createEmbeddedDocuments("AmbientLight",
      level ? docs.map(d => ({ ...d, levels: [level] })) : docs, { keepId: true });
  } catch (err) {
    if (!level) throw err;
    log(`create with levels failed (${err.message}); retrying without`);
    return scene.createEmbeddedDocuments("AmbientLight", docs, { keepId: true });
  }
}

/** A target light's data. */
function targetData(id, x, y, elevation, unit, name = L("TargetName")) {
  return {
    _id: id, name, x, y, elevation, walls: false, vision: false,
    // Non-zero radius so the placeable has a normal size; it emits nothing.
    config: { bright: 0, dim: unit },
    flags: { [MODULE_ID]: { [FLAG_KEY]: { role: "target" } } }
  };
}

/**
 * Create a spotlight: a source light and its target. Defaults: target at the
 * centre of the view on the floor (elevation 0), light four squares west of it
 * at twelve squares up.
 */
async function createSpotlight(options = {}) {
  if (!game.user.isGM) {
    console.warn(`${MODULE_ID} | spot | createSpotlight is GM only`);
    return null;
  }
  const scene = canvas.scene;
  const g = canvas.dimensions.size;
  const unit = Number(scene.grid.distance) || 5;
  const view = canvas.stage.pivot;
  const tx = Math.round(options.targetX ?? view.x), ty = Math.round(options.targetY ?? view.y);
  const sx = Math.round(options.x ?? tx - 4 * g), sy = Math.round(options.y ?? ty);
  const tz = options.targetElevation ?? 0;
  const sz = options.elevation ?? tz + 12 * unit;

  const sourceId = foundry.utils.randomID(), targetId = foundry.utils.randomID();
  // Numbered like core's lights: "Spotlight (12)", "Spotlight target (13)".
  const sourceName = numberedName(scene, L("SourceName"));
  const targetName = numberedName(scene, L("TargetName"), [sourceName]);
  // Colour, intensity and the rest: core's defaults, as for any new light
  // (options.color etc. override). Radius is only a placeholder: the
  // spotlight sizes itself to its pool.
  const config = { bright: unit, dim: 2 * unit };
  for (const k of ["color", "alpha", "luminosity"]) if (options[k] !== undefined) config[k] = options[k];
  const docs = [
    {
      _id: sourceId, name: sourceName, x: sx, y: sy, elevation: sz, walls: true, vision: false, config,
      flags: { [MODULE_ID]: { [FLAG_KEY]: { role: "source", targetId, ...beamFrom(options) } } }
    },
    targetData(targetId, tx, ty, tz, unit, targetName)
  ];
  const created = await createLights(scene, docs);
  if (canvas.lighting && !canvas.lighting.active) canvas.lighting.activate();
  canvas.lighting?.get(sourceId)?.control({ releaseOthers: true });
  return created;
}

/**
 * Turn an existing Ambient Light into a spotlight: create a target two grid
 * squares east of it on the floor below, and raise the light to at least six
 * squares above that floor. Its colour, animation and the rest stay as they are.
 */
export async function makeSpotlight(lightDoc, options = {}) {
  const doc = lightDoc?.document ?? lightDoc;
  if (!game.user.isGM || !doc || lightKind(doc) !== "point") return null;
  const scene = doc.parent;
  const g = canvas.dimensions?.size ?? 100;
  const unit = Number(scene?.grid?.distance) || 5;
  // Was it a spotlight before? Its beam, and its target where it was (relative to the light), come back.
  const kept = doc.flags?.[MODULE_ID]?.[KEPT_KEY] ?? null;
  const floor = options.targetElevation ?? kept?.target?.elevation ?? 0;
  const tx = options.targetX ?? (kept?.target ? doc.x + kept.target.dx : doc.x + 2 * g);
  const ty = options.targetY ?? (kept?.target ? doc.y + kept.target.dy : doc.y);
  const targetId = foundry.utils.randomID();
  const target = targetData(targetId, Math.round(tx), Math.round(ty), floor, unit, numberedName(scene, L("TargetName")));
  if (kept?.target?.follow) target.flags[MODULE_ID][FLAG_KEY].follow = kept.target.follow;
  await createLights(scene, [target]);
  const elevation = kept ? (Number(doc.elevation) || 0) : Math.max(Number(doc.elevation) || 0, floor + 6 * unit);
  const name = renamedFor(doc, "spot");
  await doc.update({
    elevation,
    ...(name ? { name } : {}),
    ...stashRadius(doc),
    [flagField(FLAG_KEY)]: { role: "source", targetId, ...beamFrom({ ...(kept?.beam ?? {}), ...options }) },
    ...(kept ? { [flagField(KEPT_KEY)]: null } : {})
  });
  return scene.lights.get(targetId) ?? null;
}

/*
 * A spotlight turned into another kind keeps what it was in
 * flags.penumbra.spotKept: { beam, target: { dx, dy, elevation, follow } }
 * (the target's place relative to the light), so turning it back into a
 * spotlight restores its beam and puts its target back.
 */
const KEPT_KEY = "spotKept";

/**
 * Turn a spotlight back into an ordinary light: its spot flags become null
 * (so the standalone module's old flags, if any, aren't read either), what
 * it was is kept (spotKept), and its target is deleted unless another
 * spotlight points at it.
 */
export async function makeOrdinary(lightDoc) {
  const doc = lightDoc?.document ?? lightDoc;
  if (!game.user.isGM || !isSource(doc)) return;
  const f = spotFlags(doc);
  const targetId = f.targetId;
  const t = doc.parent?.lights?.get(targetId);
  const beam = {};
  for (const k of Object.keys(BEAM_DEFAULTS)) if (f[k] !== undefined) beam[k] = f[k];
  const kept = {
    beam,
    target: t ? { dx: t.x - doc.x, dy: t.y - doc.y, elevation: Number(t.elevation) || 0, follow: spotFlags(t)?.follow ?? null } : null
  };
  const name = renamedFor(doc, "point");
  await doc.update({ ...(name ? { name } : {}), ...restoreRadius(doc), [flagField(FLAG_KEY)]: null, [flagField(KEPT_KEY)]: kept });
  deleteTargetIfUnused(doc.parent, targetId, doc.id);
}

/* -------------------------------------------- */
/*  Visualize overlay (GM only, this client)    */
/* -------------------------------------------- */

const overlay = { container: null, scheduled: false };

function clearOverlay() {
  if (!overlay.container) return;
  overlay.container.parent?.removeChild(overlay.container);
  overlay.container.destroy({ children: true });
  overlay.container = null;
}

function scheduleOverlay() {
  if (overlay.scheduled || !canvas?.app?.ticker) return;
  overlay.scheduled = true;
  canvas.app.ticker.addOnce(() => {
    overlay.scheduled = false;
    try { drawOverlay(); } catch (err) { console.error(`${MODULE_ID} | spot | overlay failed`, err); }
  });
}

function makeText(text, size, color) {
  const Precise = foundry.canvas?.containers?.PreciseText ?? globalThis.PreciseText;
  const style = Precise?.getTextStyle?.({ fontSize: size, fill: color, strokeThickness: Math.max(2, size / 6) })
    ?? { fontSize: size, fill: color, stroke: 0x000000, strokeThickness: Math.max(2, size / 6) };
  const t = Precise ? new Precise(text, style) : new PIXI.Text(text, style);
  t.anchor?.set?.(0.5, 0);
  return t;
}

/**
 * For each spotlight: orange = final lit shape (pool after walls), yellow =
 * outer pool, pale yellow = inner (full-strength) pool, cyan line = light to
 * target, elevations at both ends, and a readout under the target.
 */
function drawOverlay() {
  clearOverlay();
  if (!canvas?.ready || !game.user.isGM || !visualized.size) return;
  const layer = canvas.lighting;
  if (!layer) return;
  const root = new PIXI.Container();
  root.eventMode = "none";
  const g = new PIXI.Graphics();
  root.addChild(g);
  const size = canvas.dimensions.size;
  const w = Math.max(2, size / 25);
  const font = Math.max(12, size / 4);
  const units = canvas.scene.grid.units || "";
  const k = pxPerUnit();
  const fmt = v => `${Math.round(v * 10) / 10} ${units}`.trim();

  // Visualized sources (per light, from the sheet); a dragged preview follows its light.
  const sources = [...(layer.placeables ?? []), ...(layer.preview?.children ?? [])].filter(l => isSource(l.document) && visualized.has(l.document.id));
  for (const light of sources) {
    const doc = light.document;
    const spot = light._penumbraSpot ?? computeSpot(doc);
    const a = { x: doc.x, y: doc.y };
    const alpha = light.isPreview ? 0.6 : 1;

    if (spot.geom) {
      const shape = light.lightSource?.shape?.points;
      if (shape?.length) g.lineStyle(w, 0xff8800, alpha).drawPolygon(shape);
      g.lineStyle(w * 0.75, 0xffe600, alpha).drawPolygon(spot.geom.outerPts.flat());
      if (spot.geom.innerPts.length) g.lineStyle(w * 0.5, 0xfff7a0, alpha).drawPolygon(spot.geom.innerPts.flat());
    }
    const t = spot.target;
    if (t) {
      const ok = !!spot.geom;
      g.lineStyle(w * 0.6, ok ? 0x00d0ff : 0xff3030, alpha).moveTo(a.x, a.y).lineTo(t.x, t.y);
      g.lineStyle(w * 0.75, ok ? 0x00d0ff : 0xff3030, alpha)
        .moveTo(t.x - w * 5, t.y).lineTo(t.x + w * 5, t.y)
        .moveTo(t.x, t.y - w * 5).lineTo(t.x, t.y + w * 5)
        .drawCircle(t.x, t.y, w * 3);
      const tLabel = makeText(fmt(t.elevation), font, 0x9be9ff);
      tLabel.position.set(t.x, t.y + size * 0.45);
      root.addChild(tLabel);
      let info;
      if (ok) {
        const tilt = (spot.geom.frame.tilt * 180 / Math.PI).toFixed(0);
        info = game.i18n.format("PENUMBRA.Spot.Readout", {
          tilt, length: (spot.geom.length / k).toFixed(0), width: (spot.geom.width / k).toFixed(0), units
        });
        const state = light.lightSource ? shaderState(light.lightSource) : "none";
        if (state !== "on") info += ` · ${game.i18n.format("PENUMBRA.Spot.ShaderState", { state })}`;
      } else info = L("ReadoutBelow");
      const infoLabel = makeText(info, font * 0.8, ok ? 0xffffff : 0xff8080);
      infoLabel.position.set(t.x, t.y + size * 0.45 + font * 1.2);
      root.addChild(infoLabel);
    } else {
      const label = makeText(L("ReadoutNoTarget"), font * 0.8, 0xff8080);
      label.position.set(a.x, a.y + size * 0.45 + font * 1.2);
      root.addChild(label);
    }
    const sLabel = makeText(fmt(Number(doc.elevation) || 0), font, 0xffe600);
    sLabel.position.set(a.x, a.y + size * 0.45);
    root.addChild(sLabel);
  }
  // Targets nobody points at.
  for (const light of layer.placeables ?? []) {
    if (!isTarget(light.document) || sourcesFor(light.id).length) continue;
    const label = makeText(L("OrphanTarget"), font * 0.8, 0xff8080);
    label.position.set(light.document.x, light.document.y + size * 0.45);
    root.addChild(label);
  }
  canvas.interface.addChild(root);
  overlay.container = root;
}

/* -------------------------------------------- */
/*  Light config sheet                          */
/* -------------------------------------------- */

/** Core Ambient Light fields a spotlight source ignores (dimmed on its sheet). */
export const SOURCE_IGNORED_FIELDS = ["config.bright", "config.dim", "config.angle", "config.attenuation", "rotation"];

/**
 * The Spotlight section of a spotlight source's Ambient Light sheet, in the
 * compact Penumbra style (see light-config.js), as a fieldset element: its
 * beam fields, named after the flags so the sheet saves and previews them
 * like its own fields. (Converting a light, and the note on targets, are in
 * the panel's Light type section.)
 * @param {object} ui  helpers from light-config.js ({ row, select, number, range })
 */
export function buildSheetSection(doc, ui) {
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-spot";
  fieldset.dataset.pnKey = "pn:spot";
  const cfg = beamConfig(doc);
  const name = key => flagField(`${FLAG_KEY}.${key}`);
  const units = canvas.scene?.grid?.units || "";
  fieldset.innerHTML = `<legend><i class="penumbra-icon penumbra-icon-spot pn-icon"></i>${L("Section")}</legend>
    <input type="hidden" name="${name("role")}" value="source">
    <input type="hidden" name="${name("targetId")}" value="${cfg.targetId ?? ""}">
    <div class="pn-grid">
      ${ui.row(L("Cone"), L("ConeHint"), ui.range(name("cone"), cfg.cone, 2, 170, 1, "°"))}
      ${ui.row(L("Penumbra"), L("PenumbraHint"), ui.range(name("penumbra"), cfg.penumbra, -30, 30, 0.5, "°"))}
      ${ui.row(L("Dropoff"), L("DropoffHint"), ui.range(name("dropoff"), cfg.dropoff, 0, 30, 0.5))}
      ${ui.row(L("Falloff"), L("FalloffHint"), ui.range(name("falloff"), cfg.falloff, 0, 1, 0.05))}
      ${ui.row(L("Range"), L("RangeHint"), ui.number(name("range"), cfg.range, { min: 1, step: "any", unit: units }))}
      ${ui.row(L("Dim"), L("DimHint"), `<input type="checkbox" name="${name("dim")}" ${isDim(cfg) ? "checked" : ""}>`)}
    </div>`;
  return fieldset;
}

/**
 * A target's sheet section: which token (if any) it follows. Following, the
 * target sits under the token's centre at its elevation, moving with it live
 * (drags and movement animation) and saved when the token's move is saved.
 * Also takes a token dropped onto it (from the Token HUD / sidebar drag data).
 */
export function buildTargetSection(doc, ui) {
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-target";
  fieldset.dataset.pnKey = "pn:target";
  const current = spotFlags(doc)?.follow ?? "";
  const tokens = [...(doc.parent?.tokens ?? [])].map(t => [t.id, t.name || t.id]).sort((a, b) => a[1].localeCompare(b[1]));
  if (current && !tokens.some(([id]) => id === current)) tokens.unshift([current, L("FollowMissing")]);
  fieldset.innerHTML = `<legend><i class="fa-solid fa-person-walking-arrow-right pn-icon"></i>${L("Follow")}</legend>
    <div class="pn-grid">
      ${ui.row(L("FollowToken"), L("FollowHint"), ui.select(flagField(`${FLAG_KEY}.follow`), current, [["", L("FollowNone")], ...tokens]))}
    </div>
    <p class="pn-note pn-drop-note"><i class="fa-solid fa-hand-pointer"></i>${L("FollowDrop")}</p>`;
  const select = fieldset.querySelector("select");
  const apply = async id => {
    select.value = id ?? "";
    await doc.update({ [flagField(`${FLAG_KEY}.follow`)]: id || null });
    if (id) snapToToken(doc);
  };
  select.addEventListener("change", ev => { ev.stopPropagation(); apply(select.value).catch(err => console.error(MODULE_ID, err)); });
  fieldset.addEventListener("dragover", ev => ev.preventDefault());
  fieldset.addEventListener("drop", ev => {
    ev.preventDefault();
    let data;
    try { data = JSON.parse(ev.dataTransfer?.getData("text/plain") || "{}"); } catch { return; }
    const id = tokenIdFromDrop(data, doc.parent);
    if (!id) return ui.notifyError?.(L("FollowDropBad"));
    if (!select.querySelector(`option[value="${id}"]`)) select.insertAdjacentHTML("beforeend", `<option value="${id}">${doc.parent.tokens.get(id)?.name ?? id}</option>`);
    apply(id).catch(err => console.error(MODULE_ID, err));
  });
  return fieldset;
}

/** A token id in `scene` from drag data: a Token (uuid or id), or an Actor with exactly one token here. */
function tokenIdFromDrop(data, scene) {
  if (!scene?.tokens) return null;
  if (data?.type === "Token") {
    const id = data.uuid ? String(data.uuid).split(".").pop() : data.id ?? data._id;
    return scene.tokens.get(id) ? id : null;
  }
  if (data?.type === "Actor") {
    const actorId = data.uuid ? String(data.uuid).split(".").pop() : data.id;
    const mine = [...scene.tokens].filter(t => t.actorId === actorId);
    return mine.length === 1 ? mine[0].id : null;
  }
  return null;
}

/* Following: targets under tokens. */

/** Where a token is now: its placeable while it moves (drag preview, animation), else its document. */
function tokenSpot(token, tokenDoc) {
  const d = tokenDoc ?? token?.document;
  const size = canvas.dimensions?.size ?? 100;
  const w = token?.w ?? (Number(d?.width) || 1) * size, h = token?.h ?? (Number(d?.height) || 1) * size;
  const x = Number.isFinite(token?.x) ? token.x : d.x, y = Number.isFinite(token?.y) ? token.y : d.y;
  return { x: Math.round(x + w / 2), y: Math.round(y + h / 2), elevation: Number(d?.elevation) || 0 };
}

/** Targets following this token id. */
function followersOf(tokenId) {
  return [...(canvas.scene?.lights ?? [])].filter(l => isTarget(l) && spotFlags(l)?.follow === tokenId);
}

const snapTimers = new Map();
/** Targets being dragged by hand right now (a token's moves don't pull them meanwhile). */
const draggingTargets = new Set();
/** Tokens being dragged (a preview exists): their followers follow the preview only. */
const draggedTokens = new Set();

/**
 * Save a following target's position under its token (GM; debounced per
 * target, so a moving token's animation ends in one write, where it stopped).
 * Marked penumbraSnap: a move of ours, not the user's (see updateAmbientLight).
 */
function snapToToken(targetDoc) {
  if (!game.user.isGM) return;
  clearTimeout(snapTimers.get(targetDoc.id));
  snapTimers.set(targetDoc.id, setTimeout(() => {
    snapTimers.delete(targetDoc.id);
    const tokenDoc = canvas.scene?.tokens?.get(spotFlags(targetDoc)?.follow);
    if (!tokenDoc || draggingTargets.has(targetDoc.id) || !canvas.scene?.lights?.get(targetDoc.id)) return;
    const at = tokenSpot(tokenDoc.object ?? null, tokenDoc);
    if (at.x === targetDoc.x && at.y === targetDoc.y && at.elevation === (Number(targetDoc.elevation) || 0)) {
      // Already there: drop any stale live position (a cancelled drag).
      if (livePos.has(targetDoc.id)) resyncTarget(targetDoc);
      return;
    }
    targetDoc.update({ x: at.x, y: at.y, elevation: at.elevation }, { penumbraSnap: true }).catch(err => console.error(MODULE_ID, err));
  }, 150));
}

/** Forget a target's live position and re-aim at its saved one. */
function resyncTarget(targetDoc) {
  livePos.delete(targetDoc.id);
  reaimFor(targetDoc.id);
  if (targetDoc.object) peelAmbientLight(targetDoc.object);
}

function installFollowHooks() {
  // Live: while a token is dragged or animates, its targets (marker and light)
  // follow on every client; the GM saves where it ends up.
  Hooks.on("refreshToken", token => {
    const id = token.document?.id;
    if (!id) return;
    const followers = followersOf(id);
    if (!followers.length) return;
    // While a token is dragged (its preview moving with the ruler), the real
    // token still refreshes (hover, state…) where it stands; following both
    // made the light jump between them. Only the preview counts meanwhile.
    if (token.isPreview) draggedTokens.add(id);
    else if (draggedTokens.has(id)) return;
    const p = tokenSpot(token);
    for (const t of followers) {
      if (draggingTargets.has(t.id)) continue;
      // Refreshes come for many reasons (hover, targeting…): act only on a move.
      const was = targetPosition(t.id);
      if (was && was.x === p.x && was.y === p.y && was.elevation === p.elevation) continue;
      livePos.set(t.id, p);
      reaimFor(t.id, true);
      if (t.object) peelAmbientLight(t.object);
      // A drag preview isn't where the token is yet: save only real moves (animation).
      if (!token.isPreview) snapToToken(t);
    }
  });
  // A token drag that ends without a move (cancelled): back to where the token really is.
  Hooks.on("destroyToken", token => {
    if (!token.isPreview || !token.document?.id) return;
    draggedTokens.delete(token.document.id);
    for (const t of followersOf(token.document.id)) {
      const real = canvas.scene?.tokens?.get(token.document.id);
      if (!real) continue;
      const p = tokenSpot(real.object ?? null, real);
      livePos.set(t.id, p);
      reaimFor(t.id);
      if (t.object) peelAmbientLight(t.object);
      snapToToken(t);
    }
  });
  // A saved token move (also covers moves this client didn't animate).
  Hooks.on("updateToken", (tokenDoc, changes) => {
    if (!("x" in changes || "y" in changes || "elevation" in changes || "width" in changes || "height" in changes)) return;
    for (const t of followersOf(tokenDoc.id)) snapToToken(t);
  });
  Hooks.on("deleteToken", tokenDoc => {
    if (!game.user.isGM) return;
    for (const t of followersOf(tokenDoc.id)) t.update({ [flagField(`${FLAG_KEY}.follow`)]: null }).catch(err => console.error(MODULE_ID, err));
  });
}

/* -------------------------------------------- */
/*  API                                         */
/* -------------------------------------------- */

/** Console helper: what the selected (or first) spotlight's shaders look like. */
function diagnose(light) {
  light ??= canvas.lighting?.controlled?.find(l => isSource(l.document))
    ?? canvas.lighting?.placeables?.find(l => isSource(l.document));
  if (!light) return console.log(`${MODULE_ID} | spot | no spotlight source found`);
  const src = light.lightSource;
  const out = {
    light: light.id,
    sourceClass: src?.constructor?.name ?? "none",
    isSpotSource: !!(SpotLightSource && src instanceof SpotLightSource),
    shader: src ? shaderState(src) : "none",
    pool: light._penumbraSpot?.geom ? "yes" : (light._penumbraSpot?.reason ?? "unknown"),
    failures: { ...shaderFailures },
    layers: {}
  };
  out.drawSwaps = shaderSwaps.count;
  const describe = o => o ? `${o.constructor?.name}(children=${o.children?.length ?? 0}, visible=${o.visible}, eventMode=${o.eventMode}, holdsIcon=${within(o, light.controlIcon)})` : "none";
  out.display = { field: describe(light.field), controls: describe(light.controls), controlIcon: describe(light.controlIcon) };
  const kids = o => (o?.children ?? []).map(c => ({
    cls: c.constructor?.name, name: c.name ?? null, visible: c.visible, eventMode: c.eventMode,
    x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0), children: c.children?.length ?? 0
  }));
  out.display.controlsChildren = kids(light.controls);
  out.display.lightChildren = kids(light);
  out.display.handles = lightHandles(light).map(h => {
    const p = worldPos(h);
    return { dx: Math.round(p.x - light.document.x), dy: Math.round(p.y - light.document.y), visible: h.visible, eventMode: h.eventMode, hiddenByUs: !!h._penumbraHidden };
  });
  out.display.controlsProps = light.controls ? Object.keys(light.controls).filter(k => !k.startsWith("_") && typeof light.controls[k] === "object").slice(0, 30) : [];
  try {
    out.layerTable = Object.fromEntries(Object.entries(SpotLightSource?._layers ?? {})
      .map(([k, v]) => [k, v?.defaultShader?.name ?? typeof v?.defaultShader]));
  } catch (err) { out.layerTable = String(err); }
  for (const [name, layer] of Object.entries(src?.layers ?? {})) {
    const s = layer?.shader ?? layer?.mesh?.shader;
    const u = s?.uniforms ?? {};
    const base = s?.constructor?.penumbraSpot ? Object.getPrototypeOf(s.constructor) : s?.constructor;
    let frag;
    try { frag = base ? baseFragment(base).src : undefined; } catch (err) { frag = String(err); }
    out.layers[name] = {
      shaderClass: s?.constructor?.name ?? "none",
      layerKeys: Object.keys(layer ?? {}).join(","),
      fragType: typeof frag,
      fragHas: typeof frag === "string"
        ? { vUvs: frag.includes("vUvs"), main: /void\s+main/.test(frag), glFragColor: frag.includes("gl_FragColor"), outVec4: (frag.match(/out\s+(?:\w+\s+)?vec4\s+\w+/) ?? [null])[0], length: frag.length }
        : null,
      patched: "spotEnabled" in u,
      spotEnabled: u.spotEnabled,
      cosInner: u.spotCosInner,
      cosOuter: u.spotCosOuter,
      dropoff: u.spotDropoff
    };
  }
  console.log(`${MODULE_ID} | spot | diagnose`, out);
  console.log(JSON.stringify(out));
  return out;
}

/** The feature's API: game.modules.get("penumbra").api.spot. */
export function ready() {
  return {
    /** Create a source + target pair. Options: x, y, elevation, targetX, targetY, targetElevation, and beam settings. */
    createSpotlight,
    /** Turn an Ambient Light (placeable or document) into a spotlight; returns the new target. */
    makeSpotlight,
    /** Turn a spotlight back into an ordinary light (deletes its target if unused). */
    makeOrdinary,
    /** Beam config of a source light (placeable or document). */
    getBeam: light => beamConfig(light?.document ?? light),
    /** Pool geometry (px) of a source light placeable, as last computed on this client. */
    getSpot: light => light?._penumbraSpot ?? null,
    /** Point a source at another target light. */
    setTarget: (source, target) => {
      const doc = source?.document ?? source;
      // The whole object, so a light still on the standalone module's flags keeps its role.
      return doc.update({ [flagField(FLAG_KEY)]: { ...(spotFlags(doc) ?? {}), targetId: (target?.document ?? target)?.id ?? target } });
    },
    /** Print and return shader diagnostics for the selected (or first) spotlight. */
    diagnose
  };
}
