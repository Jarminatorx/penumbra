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
 * - Q / E raise and lower the elevation of selected spotlight parts.
 * - Any Ambient Light can be made a spotlight from its sheet (a target is
 *   created for it), and turned back into an ordinary light.
 *
 * How the look is faked
 * - The source's light source is a SpotLightSource (a PointLightSource
 *   subclass), swapped in by wrapping AmbientLight#initializeLightSource. Its
 *   data (from AmbientLight#_getLightSourceData) is rewritten: uniform light
 *   out to a radius covering the pool, origin at the light's x, y, elevation =
 *   the target's (the floor the pool lands on).
 * - Walls: Foundry's normal sweep from the light's x, y; walls are treated as
 *   infinitely tall (finite shadows are a separate Penumbra feature).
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
import { MODULE_ID, LEGACY_IDS, makeLogger, readFlag, flagField, wrapPath, pxPerUnit } from "./shared.js";

const FEATURE = "spot";
const LEGACY_ID = LEGACY_IDS.spot;
const FLAG_KEY = "spot";
const S = k => `${FEATURE}.${k}`;

/** Beam settings stored on the source light (flags.penumbra.spot). */
const BEAM_DEFAULTS = {
  cone: 30,          // full cone angle, degrees
  penumbra: 6,       // degrees outside (+) or inside (−) the cone edge
  dropoff: 2,        // cos^dropoff towards the edge (0 = flat)
  falloff: 0.5,      // 0 = even pool, 1 = physical (near side brighter)
  range: 300,        // scene units from the point below the light
  pool: "bright"     // "bright" | "dim"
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

/**
 * Everything a source light needs: its beam config, target position and pool
 * geometry (px). `reason` explains a missing pool.
 */
function computeSpot(doc) {
  const cfg = beamConfig(doc);
  const target = targetPosition(cfg.targetId);
  if (!target) return { cfg, target: null, geom: null, reason: "noTarget" };
  const k = pxPerUnit();
  const geom = spotGeometry({
    lx: doc.x, ly: doc.y, lz: (Number(doc.elevation) || 0) * k,
    tx: target.x, ty: target.y, tz: target.elevation * k,
    cone: Number(cfg.cone) || BEAM_DEFAULTS.cone,
    penumbra: Number(cfg.penumbra) || 0,
    range: Math.max(1, Number(cfg.range) || BEAM_DEFAULTS.range) * k
  });
  return { cfg, target, geom, reason: geom ? null : "below" };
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
    const frag = injectSpot(src);
    if (frag) {
      const name = `PenumbraSpot${Base.name || "Shader"}`;
      const cls = via === "_createFragmentShader"
        ? class extends Base {
          static penumbraSpot = true;
          static _createFragmentShader(...args) {
            const out = super._createFragmentShader(...args);
            return injectSpot(out) ?? out;
          }
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...SPOT_UNIFORMS }; }
        }
        : class extends Base {
          static penumbraSpot = true;
          static fragmentShader = frag;
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...SPOT_UNIFORMS }; }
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
function applySpotUniforms(src, shaders = layerShaders(src)) {
  const spot = src.object?._penumbraSpot;
  const g = spot?.geom;
  const r = src.radius || src.data?.dim || 1;
  for (const shader of shaders) {
    const u = shader?.uniforms;
    if (!u || !("spotEnabled" in u)) continue;
    if (!g) { u.spotEnabled = 0; continue; }
    u.spotEnabled = 1;
    u.spotLight = new Float32Array([0, 0, g.frame.h / r]);
    u.spotAxis = new Float32Array(g.frame.axis);
    u.spotCosInner = Math.cos(g.inner);
    u.spotCosOuter = Math.cos(g.outer);
    u.spotDropoff = Math.max(0, Number(spot.cfg.dropoff) || 0);
    u.spotFalloff = Math.clamp(Number(spot.cfg.falloff) || 0, 0, 1);
    u.spotTargetDist = g.frame.targetDist / r;
    u.spotRange = g.range / r;
  }
}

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
    /** Penumbra's own light: Soft Shadows leaves it alone. */
    static penumbraOwn = true;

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

    /** Normal sweep from below the light, then clip to the pool. */
    _createShapes() {
      super._createShapes();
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
  game.settings.register(MODULE_ID, S("visualize"), {
    scope: "client", config: false, type: Boolean, default: false,
    onChange: () => scheduleOverlay()
  });
  game.settings.register(MODULE_ID, S("debug"), {
    name: "PENUMBRA.Spot.Debug.Name",
    hint: "PENUMBRA.Spot.Debug.Hint",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: value => { debug = value; }
  });
}

let active = false;
export const isActive = () => active;

/** The feature is on for this world: install everything (called during init). */
export function init() {
  debug = game.settings.get(MODULE_ID, S("debug"));

  // Q / E: lower / raise selected spotlight parts. Only acts on spotlight
  // lights; otherwise passes the key on to anything else bound to it.
  const precedence = CONST.KEYBINDING_PRECEDENCE?.PRIORITY;
  game.keybindings.register(MODULE_ID, "spotRaise", {
    name: "PENUMBRA.Spot.Keys.Raise.Name",
    hint: "PENUMBRA.Spot.Keys.Raise.Hint",
    editable: [{ key: "KeyE" }],
    repeat: true,
    precedence,
    onDown: () => nudgeElevation(+1)
  });
  game.keybindings.register(MODULE_ID, "spotLower", {
    name: "PENUMBRA.Spot.Keys.Lower.Name",
    hint: "PENUMBRA.Spot.Keys.Lower.Hint",
    editable: [{ key: "KeyQ" }],
    repeat: true,
    precedence,
    onDown: () => nudgeElevation(-1)
  });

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
    const radius = spot.geom.radius + canvas.dimensions.size / 2;
    return {
      ...data,
      bright: spot.cfg.pool === "dim" ? 0 : radius,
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

/* Re-aim queue: at most one pass per canvas ticker frame. */
const pendingTargets = new Set();
let reaimScheduled = false;

function reaimFor(targetId) {
  pendingTargets.add(targetId);
  if (reaimScheduled || !canvas?.app?.ticker) return;
  reaimScheduled = true;
  canvas.app.ticker.addOnce(flushReaim);
}

function flushReaim() {
  reaimScheduled = false;
  let n = 0;
  for (const id of pendingTargets) {
    for (const light of sourcesFor(id)) {
      try { light.initializeLightSource(); n++; }
      catch (err) { console.error(`${MODULE_ID} | spot | failed to re-aim light ${light.id}`, err); }
    }
  }
  pendingTargets.clear();
  if (n) canvas.perception.update({ refreshLighting: true, refreshVision: true });
  scheduleOverlay();
}

/** True if `node` is `ancestor` or sits somewhere inside it. */
function within(ancestor, node) {
  for (let n = node; n; n = n.parent) if (n === ancestor) return true;
  return false;
}

/** Hide a display object, or, if it holds the control icon, only its other children. */
function hideAround(obj, icon) {
  if (!obj) return;
  if (!icon || !within(obj, icon)) {
    obj.visible = false;
    obj.eventMode = "none";
    return;
  }
  for (const child of obj.children ?? []) {
    if (child === icon) continue;
    if (within(child, icon)) hideAround(child, icon);
    else { child.visible = false; child.eventMode = "none"; }
  }
}

/** World (canvas) position of a display object. */
function worldPos(obj) {
  try {
    if (typeof obj.getGlobalPosition === "function" && canvas.stage?.toLocal) {
      return canvas.stage.toLocal(obj.getGlobalPosition());
    }
  } catch { /* fall through */ }
  return { x: obj.x ?? 0, y: obj.y ?? 0 };
}

/**
 * The shape-control handles of a v14 light: interactive descendants of
 * `light.controls`, or failing that the children of its passive container
 * (0.3.3's diagnose: controls = [outline (none), container (passive, 2 children)]).
 */
function lightHandles(light) {
  const controls = light.controls;
  if (!controls) return [];
  const found = [];
  const walk = (o, depth) => {
    for (const c of o.children ?? []) {
      if (c.eventMode === "static" || c.eventMode === "dynamic" || c._penumbraHidden) found.push(c);
      else if (depth < 3) walk(c, depth + 1);
    }
  };
  walk(controls, 0);
  if (found.length) return found;
  return (controls.children ?? []).filter(c => c.eventMode === "passive").flatMap(c => c.children ?? []);
}

/**
 * Spotlight parts don't use the light's radius: hide its field (the radius
 * circle) and the resize handle, i.e. every shape-control handle that isn't at
 * the light's centre. The centre (move) handle stays: in v14 lights are dragged
 * through it. Targets get a crosshair at their position.
 */
function peelAmbientLight(light) {
  try {
    hideAround(light.field, light.controlIcon);
    const doc = light.document;
    const near = (canvas.dimensions?.size ?? 100) / 4;
    for (const h of lightHandles(light)) {
      const p = worldPos(h);
      const offCentre = Math.hypot(p.x - doc.x, p.y - doc.y) > near;
      if (offCentre) { h.visible = false; h.eventMode = "none"; h._penumbraHidden = true; }
      else if (h._penumbraHidden) { h.visible = true; h.eventMode = "static"; h._penumbraHidden = false; }
    }

    const wantMark = isTarget(doc);
    if (wantMark) {
      let m = light._penumbraMark;
      if (!m || m.destroyed) {
        m = new PIXI.Graphics();
        m.eventMode = "none";
        light.addChild(m);
        light._penumbraMark = m;
      }
      const r = (canvas.dimensions?.size ?? 100) * 0.3;
      // The light's children are drawn in canvas coordinates (0.3.3's diagnose:
      // its tooltip sits at the light's x, y), so draw at the document position.
      const lp = worldPos(light);
      const cx = doc.x - lp.x, cy = doc.y - lp.y;
      m.clear();
      m.lineStyle(Math.max(2, r / 8), 0x00d0ff, 1).drawCircle(cx, cy, r * 0.7)
        .moveTo(cx - r * 1.3, cy).lineTo(cx - r * 0.35, cy).moveTo(cx + r * 0.35, cy).lineTo(cx + r * 1.3, cy)
        .moveTo(cx, cy - r * 1.3).lineTo(cx, cy - r * 0.35).moveTo(cx, cy + r * 0.35).lineTo(cx, cy + r * 1.3);
    } else if (light._penumbraMark) {
      light._penumbraMark.destroy();
      light._penumbraMark = null;
    }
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
      livePos.set(doc.id, { x: doc.x, y: doc.y, elevation: Number(doc.elevation) || 0 });
      reaimFor(doc.id);
    }
    scheduleOverlay();
  });

  Hooks.on("destroyAmbientLight", light => {
    if (light.isPreview && livePos.has(light.document?.id)) {
      livePos.delete(light.document.id);
      reaimFor(light.document.id);
    }
    scheduleOverlay();
  });

  Hooks.on("updateAmbientLight", (doc, changes) => {
    if (isTarget(doc)) {
      livePos.delete(doc.id);
      if ("x" in changes || "y" in changes || "elevation" in changes) reaimFor(doc.id);
    }
    // Flags-only updates (beam settings, re-linking, conversion) don't re-initialize the light.
    if ((foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)
      || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.-=${FLAG_KEY}`)) && doc.object) {
      doc.object.initializeLightSource();
      // A light that became (or stopped being) a spotlight part: redraw its controls.
      try { doc.object.renderFlags?.set?.({ refresh: true }); } catch { /* not in this version */ }
      canvas.perception.update({ refreshLighting: true, refreshVision: true });
    }
    scheduleOverlay();
  });

  Hooks.on("createAmbientLight", () => scheduleOverlay());
  Hooks.on("canvasReady", () => { livePos.clear(); scheduleOverlay(); });
  Hooks.on("canvasTearDown", () => { livePos.clear(); clearOverlay(); });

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

  Hooks.on("getSceneControlButtons", controls => {
    if (!game.user.isGM || !controls?.lighting?.tools) return;
    controls.lighting.tools["penumbra-spot-add"] = {
      name: "penumbra-spot-add",
      title: "PENUMBRA.Spot.Tools.Add",
      icon: "fa-solid fa-bullseye",
      button: true,
      order: 101,
      onChange: () => createSpotlight().catch(err => {
        console.error(`${MODULE_ID} | spot | failed to create a spotlight`, err);
        ui.notifications.error(L("Error"));
      })
    };
    controls.lighting.tools["penumbra-spot-visualize"] = {
      name: "penumbra-spot-visualize",
      title: "PENUMBRA.Spot.Tools.Visualize",
      icon: "fa-solid fa-draw-polygon",
      toggle: true,
      active: game.settings.get(MODULE_ID, S("visualize")),
      order: 102,
      onChange: (event, active) => game.settings.set(MODULE_ID, S("visualize"), !!active)
    };
  });
}

/** Delete a target light unless a source other than `exceptId` still points at it. */
function deleteTargetIfUnused(scene, targetId, exceptId) {
  if (!targetId || !scene?.lights?.has(targetId)) return;
  const stillUsed = scene.lights.some(l => l.id !== exceptId && isSource(l) && spotFlags(l).targetId === targetId);
  if (!stillUsed) scene.deleteEmbeddedDocuments("AmbientLight", [targetId]).catch(err => console.error(MODULE_ID, err));
}

/* -------------------------------------------- */
/*  Q / E elevation                             */
/* -------------------------------------------- */

function nudgeElevation(direction) {
  if (!canvas?.ready || !canvas.lighting?.active) return false;
  const docs = (canvas.lighting.controlled ?? []).map(l => l.document).filter(isSpotPart);
  if (!docs.length) return false;
  const step = Number(canvas.scene.grid.distance) || 1;
  const updates = docs.map(d => ({ _id: d.id, elevation: Math.round(((Number(d.elevation) || 0) + direction * step) * 100) / 100 }));
  canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => console.error(MODULE_ID, err));
  return true;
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
function targetData(id, x, y, elevation, unit) {
  return {
    _id: id, name: L("TargetName"), x, y, elevation, walls: false, vision: false,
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
  const docs = [
    {
      _id: sourceId, name: L("SourceName"), x: sx, y: sy, elevation: sz, walls: true, vision: false,
      // Radius here is only a placeholder: the spotlight sizes itself to its pool.
      config: { bright: unit, dim: 2 * unit, color: "#fff6e0", alpha: 0.25, luminosity: 0.5 },
      flags: { [MODULE_ID]: { [FLAG_KEY]: { role: "source", targetId, ...beamFrom(options) } } }
    },
    targetData(targetId, tx, ty, tz, unit)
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
async function makeSpotlight(lightDoc, options = {}) {
  const doc = lightDoc?.document ?? lightDoc;
  if (!game.user.isGM || !doc || isSpotPart(doc)) return null;
  const scene = doc.parent;
  const g = canvas.dimensions?.size ?? 100;
  const unit = Number(scene?.grid?.distance) || 5;
  const floor = options.targetElevation ?? 0;
  const targetId = foundry.utils.randomID();
  await createLights(scene, [targetData(targetId, Math.round(options.targetX ?? doc.x + 2 * g), Math.round(options.targetY ?? doc.y), floor, unit)]);
  const elevation = Math.max(Number(doc.elevation) || 0, floor + 6 * unit);
  await doc.update({
    elevation,
    [flagField(FLAG_KEY)]: { role: "source", targetId, ...beamFrom(options) }
  });
  return scene.lights.get(targetId) ?? null;
}

/**
 * Turn a spotlight back into an ordinary light: its spot flags become null
 * (so the standalone module's old flags, if any, aren't read either), and its
 * target is deleted unless another spotlight points at it.
 */
async function makeOrdinary(lightDoc) {
  const doc = lightDoc?.document ?? lightDoc;
  if (!game.user.isGM || !isSource(doc)) return;
  const targetId = spotFlags(doc).targetId;
  await doc.update({ [flagField(FLAG_KEY)]: null });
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
  if (!canvas?.ready || !game.user.isGM || !game.settings.get(MODULE_ID, S("visualize"))) return;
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

  const sources = [...(layer.placeables ?? []), ...(layer.preview?.children ?? [])].filter(l => isSource(l.document));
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
 * The Spotlight section of the Ambient Light sheet, in the compact Penumbra
 * style (see light-config.js), as a fieldset element:
 * - a source: its beam fields, named after the flags so the sheet saves and
 *   previews them like its own fields, plus "Make ordinary light";
 * - a target: what it is;
 * - any other light: "Make spotlight".
 * The two buttons write at once (they create or delete the target light).
 * @param {object} ui  helpers from light-config.js ({ row, select, number, range, button })
 */
export function buildSheetSection(doc, ui) {
  const role = isSource(doc) ? "source" : isTarget(doc) ? "target" : "none";
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-spot";
  fieldset.dataset.pnKey = "pn:spot";
  fieldset.dataset.pnRole = role;
  const head = `<legend><i class="fa-solid fa-bullseye pn-icon"></i>${L("Section")}</legend>`;
  if (role === "target") {
    fieldset.innerHTML = `${head}<p class="pn-note">${L("TargetSheetHint")}</p>`;
    return fieldset;
  }
  if (role === "none") {
    fieldset.innerHTML = `${head}
      <div class="pn-actions">
        ${ui.button("pn-spot-make", "fa-solid fa-bullseye", L("Make"), L("MakeHint"))}
      </div>`;
    fieldset.querySelector(".pn-spot-make").addEventListener("click", async ev => {
      ev.preventDefault();
      ev.currentTarget.disabled = true;
      try { await makeSpotlight(doc); rerenderSheet(doc); }
      catch (err) { console.error(`${MODULE_ID} | spot | failed to make a spotlight`, err); ui.notifyError?.(L("Error")); }
    });
    return fieldset;
  }
  const cfg = beamConfig(doc);
  const name = key => flagField(`${FLAG_KEY}.${key}`);
  const units = canvas.scene?.grid?.units || "";
  fieldset.innerHTML = `${head}
    <input type="hidden" name="${name("role")}" value="source">
    <input type="hidden" name="${name("targetId")}" value="${cfg.targetId ?? ""}">
    <div class="pn-grid">
      ${ui.row(L("Cone"), L("ConeHint"), ui.range(name("cone"), cfg.cone, 2, 170, 1, "°"))}
      ${ui.row(L("Penumbra"), L("PenumbraHint"), ui.range(name("penumbra"), cfg.penumbra, -30, 30, 0.5, "°"))}
      ${ui.row(L("Dropoff"), L("DropoffHint"), ui.range(name("dropoff"), cfg.dropoff, 0, 30, 0.5))}
      ${ui.row(L("Falloff"), L("FalloffHint"), ui.range(name("falloff"), cfg.falloff, 0, 1, 0.05))}
      ${ui.row(L("Range"), L("RangeHint"), ui.number(name("range"), cfg.range, { min: 1, step: "any", unit: units }))}
      ${ui.row(L("Pool"), L("PoolHint"), ui.select(name("pool"), cfg.pool === "dim" ? "dim" : "bright", [["bright", L("PoolBright")], ["dim", L("PoolDim")]]))}
    </div>
    <p class="pn-note">${L("SourceSheetHint")}</p>
    <div class="pn-actions">
      ${ui.button("pn-spot-unmake", "fa-solid fa-lightbulb", L("Unmake"), L("UnmakeHint"))}
    </div>`;
  fieldset.querySelector(".pn-spot-unmake").addEventListener("click", async ev => {
    ev.preventDefault();
    ev.currentTarget.disabled = true;
    try { await makeOrdinary(doc); rerenderSheet(doc); }
    catch (err) { console.error(`${MODULE_ID} | spot | failed to make an ordinary light`, err); }
  });
  return fieldset;
}

/** Re-render the light's open sheet so its Spotlight section follows the conversion (harmless if core already does). */
function rerenderSheet(doc) {
  try { if (doc.sheet?.rendered) doc.sheet.render(); } catch { /* sheet closing */ }
}

/** Replace "Ambient Light" in the sheet's window title and submit button. */
export function renameSheet(app, root, doc) {
  const titleEl = app.window?.title ?? root.querySelector(".window-title");
  const button = root.querySelector('button[type="submit"]');
  // Remember core's wording, to put it back when a spotlight becomes an ordinary light.
  if (titleEl && titleEl.dataset.pnCore === undefined) titleEl.dataset.pnCore = titleEl.textContent;
  if (button && button.dataset.pnCore === undefined) button.dataset.pnCore = button.innerHTML;
  if (!isSpotPart(doc)) {
    if (titleEl?.dataset.pnRenamed) { titleEl.textContent = titleEl.dataset.pnCore; delete titleEl.dataset.pnRenamed; }
    if (button?.dataset.pnRenamed) { button.innerHTML = button.dataset.pnCore; delete button.dataset.pnRenamed; }
    return;
  }
  const what = L(isTarget(doc) ? "TargetName" : "SourceName");
  if (titleEl) {
    titleEl.textContent = doc.name && doc.name !== what ? `${what}: ${doc.name}` : what;
    titleEl.dataset.pnRenamed = "1";
  }
  if (button) {
    const icon = button.querySelector("i");
    button.replaceChildren(...(icon ? [icon, " "] : []), game.i18n.format("PENUMBRA.Spot.UpdateButton", { what }));
    button.dataset.pnRenamed = "1";
  }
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
