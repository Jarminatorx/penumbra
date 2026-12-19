/**
 * Penumbra – Directional (replaces Penumbra – Sun)
 *
 * A directional light: light arriving from one direction across the whole
 * scene, with truly parallel shadows: daylight, moonlight, an off-screen lava field.
 * Any number per scene.
 *
 * Placeable
 * - Modules can't add placeable types, so a directional light is an Ambient
 *   Light with flags.penumbra.directional = { altitude, orbit, speed,
 *   dayLength, epoch, worldEpoch }. A null flag = not directional.
 * - Its Rotation is its direction (0 = light travelling south, like an
 *   emission cone's rotation), so the usual controls turn it (Shift + mouse
 *   wheel, the sheet). Its position only places its icon: an arrow pointing
 *   the way the light travels, filled with the light's tint.
 * - Altitude: degrees above the horizon (90 = straight down, high noon). A
 *   wall with a Wall Height top casts a shadow height / tan(altitude) long
 *   (needs Soft Shadows on for this light: the mask draws it). Walls without
 *   a top cast full shadows.
 * - Orbit (optional): real time (degrees per real minute) or world time (a
 *   full turn per N in-game hours), from the Rotation saved at `epoch`. Each
 *   client derives the current direction from its own clock; nothing is
 *   written while it turns. Saving a change re-anchors the clock.
 * - Colour, intensity, luminosity, animation: the light's own core fields.
 *   Radius, emission angle, attenuation and elevation are ignored.
 *
 * Light source
 * - DirectionalLightSource (a PointLightSource subclass) is swapped in by
 *   wrapping AmbientLight#initializeLightSource (as Spot does). Its data is
 *   rewritten: placed in the scene padding upstream of the scene (so
 *   Foundry's sweep sees every edge, with one-way walls judged from the right
 *   side), radius covering the scene, uniform light.
 * - _createShapes lets the sweep run and replaces the polygon with the
 *   parallel lit area (directional-geometry.js); everything downstream
 *   (meshes, vision, detection) reads source.shape. Then Soft Shadows (if on)
 *   softens it: a bulb far away in the light's direction, its size an angle.
 *
 * Targets Foundry v14 only.
 */

import { projectedShaderFor, projMap, applyProjection, isAnimated, PATTERN_SQUARES } from "./projection.js";
import { goboValues, directionalGoboFrame } from "./gobo.js";
import { parallelLitPolygon } from "./directional-geometry.js";
import { MODULE_ID, makeLogger, flagField, wrapPath, pxPerUnit, softHooks, lightKind, numberedName, renamedFor, visualized, stashRadius, restoreRadius, quality, debugOn, dropLightSource } from "./shared.js";
import { peelLight, unpeelLight, placeIcon } from "./carrier.js";
import { floorOf } from "./compat/enhanced-wall-height.js";

const FEATURE = "directional";
const FLAG_KEY = "directional";
const S = k => `${FEATURE}.${k}`;

/** Settings stored on the light (flags.penumbra.directional). */
export const DEFAULTS = {
  altitude: 45,          // degrees above the horizon (1–90)
  orbit: "off",          // "off" | "realtime" | "worldtime"
  speed: 6,              // degrees per real minute (realtime)
  dayLength: 24,         // world-time hours per full turn (worldtime)
  epoch: 0,              // realtime: Date.now() when the Rotation was saved
  worldEpoch: 0          // worldtime: game.time.worldTime when the Rotation was saved
};

/** How far away the soft-shadow bulb sits, in scene diagonals (far enough that shadows don't visibly fan). */
const BULB_DISTANCE = 100;
/** Steepest altitude used for shadows (tan 90° is infinite). */
const MAX_ALTITUDE = 89;

let debug = false;
const { log } = makeLogger("directional", () => debug);
const L = key => game.i18n.localize(`PENUMBRA.Directional.${key}`);

/* -------------------------------------------- */
/*  Flags and direction                         */
/* -------------------------------------------- */

/** The directional flags object (merged with defaults), or null. */
export function dirFlags(doc) {
  const f = doc?.flags?.[MODULE_ID]?.[FLAG_KEY];
  return f && typeof f === "object" ? { ...DEFAULTS, ...f } : null;
}
export const isDirectional = doc => lightKind(doc) === "directional";

const norm = a => ((a % 360) + 360) % 360;

/**
 * The light's current rotation (degrees, 0 = travelling south), on this
 * client's clock: its saved Rotation, plus how far it has orbited since.
 */
export function currentRotation(doc, f = dirFlags(doc)) {
  let a = Number(doc?.rotation) || 0;
  if (f?.orbit === "realtime") {
    a += (Number(f.speed) || 0) * (Date.now() - (f.epoch || Date.now())) / 60000;
  } else if (f?.orbit === "worldtime" && Number(f.dayLength) > 0) {
    a += 360 * ((game.time.worldTime - (f.worldEpoch ?? 0)) / 3600) / Number(f.dayLength);
  }
  return norm(a);
}

/**
 * Screen angle (degrees, 0 = east, 90 = south) pointing from the scene towards
 * the light: opposite to where it travels. Rotation 0 travels south (90°).
 */
export const toLightAngle = rotation => norm(rotation + 270);

/**
 * Where the light source sits for a direction (`angleDeg` = towards the light): on a ray from the scene centre,
 * as far out as the canvas (scene + padding) allows, scaled by `distance`.
 * The source must stay inside the canvas rectangle, because the shadow sweep
 * treats the canvas edge as a boundary.
 */
function lightPosition(angleDeg, distance) {
  const d = canvas.dimensions;
  const scene = d.sceneRect;
  const outer = d.rect;
  const cx = scene.x + scene.width / 2;
  const cy = scene.y + scene.height / 2;
  const rad = Math.toRadians(angleDeg);
  const dx = Math.cos(rad), dy = Math.sin(rad);

  // Distance from centre to the canvas edge along this ray.
  const margin = d.size * 0.5;
  const tx = dx > 0 ? (outer.right - margin - cx) / dx : dx < 0 ? (outer.x + margin - cx) / dx : Infinity;
  const ty = dy > 0 ? (outer.bottom - margin - cy) / dy : dy < 0 ? (outer.y + margin - cy) / dy : Infinity;
  const maxT = Math.max(0, Math.min(tx, ty));

  // Never put the light inside the scene itself unless distance is ~0:
  // interpolate between the scene edge and the canvas edge.
  const sx = dx > 0 ? (scene.right - cx) / dx : dx < 0 ? (scene.x - cx) / dx : Infinity;
  const sy = dy > 0 ? (scene.bottom - cy) / dy : dy < 0 ? (scene.y - cy) / dy : Infinity;
  const sceneT = Math.min(Math.max(0, Math.min(sx, sy)), maxT);

  const t = sceneT + (maxT - sceneT) * Math.clamp(distance, 0, 1);
  return { x: cx + dx * t, y: cy + dy * t };
}

/** Radius that reaches the furthest scene corner from (x, y). */
function coverRadius(x, y) {
  const r = canvas.dimensions.sceneRect;
  const corners = [[r.x, r.y], [r.right, r.y], [r.x, r.bottom], [r.right, r.bottom]];
  const far = Math.max(...corners.map(([px, py]) => Math.hypot(px - x, py - y)));
  return far + canvas.dimensions.size;
}


/* -------------------------------------------- */
/*  Edges                                       */
/* -------------------------------------------- */

/**
 * Convert the edges that should shade a directional light into segments for
 * parallelLitPolygon. Prefers the edge set Foundry's own sweep chose for this
 * source (so door states, one-way edges, darkness sources and any module that
 * mutates canvas.edges — Slow Doors included — are already accounted for),
 * falling back to reading the source level's edges directly.
 *
 * @returns {{segments: object[], used: object[], from: "sweep"|"canvas"}}
 *   `used` holds the edge behind each segment (for the debug log).
 */
function collectSegments(shape, angleDeg, levelEdges = canvas.edges, { heightEdges = false, floor = 0 } = {}) {
  const SENSE = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? {};
  const NONE = SENSE.NONE ?? 0, LIMITED = SENSE.LIMITED ?? 10, DISTANCE = SENSE.DISTANCE ?? 40;
  const rad = Math.toRadians(angleDeg);
  const sx = Math.cos(rad), sy = Math.sin(rad);      // towards the light

  const toSegment = (edge, checkDirection) => {
    if (!edge?.a || !edge?.b) return null;
    if (/bound/i.test(edge.type ?? "")) return null;   // canvas / scene / sweep boundaries
    // Slow Doors' doorway edges (edge.heightBounds) aren't full-height walls: Soft Shadows' mask draws their finite
    // shadows. Without soft shadows (heightEdges), those standing on the floor count as walls (a moving door's
    // panels: else it cast nothing until its own wall came back); raised ones and glass still pass.
    if (edge.heightBounds) {
      const b = Number(edge.heightBounds.bottom);
      if (!heightEdges || edge.lightFilter || !(Number.isFinite(b) && b <= floor + 0.01)) return null;
    }
    const light = edge.light ?? NONE;                  // the edge's light sense
    if (light === NONE || light === DISTANCE) return null;  // a distant light passes "distance" senses
    if (checkDirection && edge.direction && typeof edge.orientPoint === "function") {
      // One-way edges: skip those facing away from the light (same test as the sweep).
      const mx = (edge.a.x + edge.b.x) / 2, my = (edge.a.y + edge.b.y) / 2;
      const side = edge.orientPoint({ x: mx + sx * 1e7, y: my + sy * 1e7 });
      if (side === edge.direction) return null;
    }
    return { ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y, limited: light === LIMITED };
  };
  const pick = (items, checkDirection) => {
    const segments = [], used = [];
    for (const item of items) {
      const edge = Array.isArray(item) ? item[1] : item;
      const seg = toSegment(edge, checkDirection);
      if (seg) { segments.push(seg); used.push(edge); }
    }
    return { segments, used };
  };

  const sweepEdges = shape?.edges;
  // Height-carrying edges are never in the sweep (Slow Doors keeps them out): added from the level when wanted.
  const extra = [];
  if (heightEdges && levelEdges?.values) for (const e of levelEdges.values()) if (e?.heightBounds && !sweepEdges?.has?.(e)) extra.push(e);
  // In v14 each Level has its own edges; canvas.edges is only the viewed level's.
  const canvasEdges = () => (levelEdges?.values ? [...levelEdges.values()] : []);
  if (sweepEdges && typeof sweepEdges[Symbol.iterator] === "function") {
    const r = pick([...sweepEdges, ...extra], false);
    // An empty sweep set while the canvas has blocking edges means the sweep
    // didn't keep its edges; use the canvas instead.
    if (r.segments.length || !pick(canvasEdges(), false).segments.length) return { ...r, from: "sweep" };
  }
  return { ...pick(canvasEdges(), true), from: "canvas" };
}

/** Debug only: how many of the level's edges would shade a directional light at this angle. */
function collectSegmentsFromCanvasCount(angleDeg, levelEdges) {
  return collectSegments(null, angleDeg, levelEdges).segments.length;
}

/**
 * One-line summary of the edges behind a shape, for the debug log. "synthetic"
 * edges have no WallDocument behind them (e.g. Slow Doors' animated door edges);
 * their ids are listed so they can be matched against Slow Doors' own log.
 */
function describeEdges(used) {
  const synthetic = used.filter(e => !e?.object?.document);
  const doors = used.filter(e => (e?.object?.document?.door ?? 0) > 0).length;
  const ids = synthetic.slice(0, 6).map(e => e?.id ?? "?").join(",");
  const more = synthetic.length > 6 ? ",…" : "";
  return `segments=${used.length} doors=${doors} synthetic=${synthetic.length}${synthetic.length ? ` [${ids}${more}]` : ""}`;
}


/* -------------------------------------------- */
/*  Light source                                */
/* -------------------------------------------- */

/** Flat points of the scene rectangle. */
function sceneRectPoints() {
  const r = canvas.dimensions.sceneRect;
  return [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height];
}

/** The floor of a light's level (compat/enhanced-wall-height.js floorOf; 0 if unknown). */
function levelBase(source) {
  return floorOf(source?.level ?? canvas.level ?? null);
}

/**
 * How strongly it lights a point (the potential protocol; Bounce's emission reads it): a flat potential (a directional light lights the
 * whole scene evenly) that stops at the scene's edge: the padding gets nothing
 * from it (no light, no parallel shadows), as with Foundry's own lights.
 * uSceneUv: the scene rect in the light's bounding square (vUvs convention).
 */
const FLAT_POTENTIAL = {
  key: "flat-scene",
  glsl: `
uniform vec4 uSceneUv;
float penumbraPotential(vec2 uv) {
  vec2 q = (uv - uSceneUv.xy) / uSceneUv.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return -1.0;
  return 1.0;
}
`,
  uniforms: { uSceneUv: new Float32Array([0, 0, 1, 1]) }
};

let DirectionalLightSource = null;

function getSourceClass() {
  if (DirectionalLightSource) return DirectionalLightSource;
  const Base = CONFIG.Canvas.lightSourceClass ?? foundry.canvas.sources.PointLightSource;
  DirectionalLightSource = class DirectionalLightSource extends Base {
    /** Soft Shadows: we call softHooks.finishShapes after building the parallel shape. */
    static penumbraFinishesShapes = true;
    /** Soft Shadows: the bulb size is an angle (degrees). */
    static penumbraSizeUnit = "deg";
    /** How strongly it lights a point: evenly over the scene. */
    static penumbraPotential = FLAT_POTENTIAL;

    /** Layer table (v14: each layer's defaultShader): projected variants, so an animation can be drawn round the arrow. */
    static get _layers() {
      const layers = super._layers;
      if (!layers || typeof layers !== "object") return layers;
      const out = {};
      for (const [k, v] of Object.entries(layers)) out[k] = v?.defaultShader ? { ...v, defaultShader: projectedShaderFor(v.defaultShader) } : v;
      return out;
    }

    _configureShaders() {
      const shaders = super._configureShaders();
      for (const k of Object.keys(shaders ?? {})) shaders[k] = projectedShaderFor(shaders[k]);
      return shaders;
    }

    /**
     * An animation is drawn on a disc of PATTERN_SQUARES grid squares round the
     * light's arrow, turned with its direction (projection.js), instead of being
     * stretched over the whole scene.
     */
    _penumbraProjection() {
      const dir = this.object?._penumbraDir, doc = this.object?.document;
      if (!dir || !doc) return { pnProjOn: 0, pnGoboOn: 0 };
      const R = this.radius || Math.max(this.data?.bright ?? 0, this.data?.dim ?? 0) || 1;
      const L = { x: this.data.x, y: this.data.y, r: R };
      // A gobo repeats over the scene (a window's pattern on every patch of light), stretched along the light's direction.
      this._pnGoboBase = { L, dir };   // for the Gobo tab's preview card (gobo-preview.js)
      const gobo = goboValues(doc, L, directionalGoboFrame(doc, dir), { tile: true, source: this });
      if (!isAnimated(this)) return { pnProjOn: 0, ...gobo };
      const t = dir.toLight * Math.PI / 180, size = PATTERN_SQUARES * (canvas?.dimensions?.size || 100);
      return { pnProjOn: 1, ...projMap(L, { cx: doc.x, cy: doc.y, ux: -Math.cos(t), uy: -Math.sin(t), a: size, b: size }), ...gobo };
    }

    _updateCommonUniforms(shader, ...rest) {
      super._updateCommonUniforms(shader, ...rest);
      try { applyProjection(this, this._penumbraProjection()); } catch { /* not ready */ }
    }

    _drawMesh(layerId, ...rest) {
      const mesh = super._drawMesh(layerId, ...rest);
      try { applyProjection(this, this._penumbraProjection()); } catch { /* not ready */ }
      return mesh;
    }

    /** The normal sweep (its edge set is reused), then the parallel lit area, then soft shadows (if on). */
    _createShapes() {
      const dir = this.object?._penumbraDir;
      // 0.53.9: the same light, walls and view height as last time: last time's shapes. A directional light sees every
      // wall in the scene, so its sweep and its parallel, reach and low-wall shapes were ~60 ms on 3000 walls, redone
      // each time Wall Height rebuilds every light (a token selected, a height changed) though nothing had moved.
      const key = dir ? this._penumbraShapeKey(dir) : null;
      const kept = key && this.object?._penumbraShapes;
      if (kept && kept.key === key) {
        this.shape = kept.shape;
        this._penumbraLit = kept.lit;
        this._penumbraReach = kept.reach;
        this._penumbraHoles = kept.holes;
        this._penumbraSegments = kept.segments;
        softHooks.finishShapes?.(this);
        return;
      }
      super._createShapes();
      if (this.shape && dir) {
        try {
          const t0 = performance.now();
          const levelEdges = this.level?.edges ?? canvas.edges;
          const soft = softHooks.isSoft?.(this) ?? false;
          const { segments, used, from } = collectSegments(this.shape, dir.toLight, levelEdges, { heightEdges: !soft, floor: levelBase(this) });
          const lit = parallelLitPolygon(canvas.dimensions.sceneRect, dir.toLight, segments);
          replaceShapePoints(this.shape, lit);
          // Kept for Bounce: Soft Shadows may replace the shape with the whole scene.
          this._penumbraLit = lit;
          // Where some of the light reaches (0.50.38): its lit area from the edges of its disc too (± its angular size).
          // What tokens see as lit: the hard area alone cut the vision off in the middle of every soft edge.
          this._penumbraReach = soft ? reachPolygon(this, dir, levelEdges, lit) : null;
          // 0.52.4: low walls' own short shadows (from the light's direction), left out of what counts as lit.
          this._penumbraHoles = soft ? lowWallShadows(this, dir, levelEdges) : null;
          this._penumbraSegments = segments;
          if (key && this.object) this.object._penumbraShapes = { key, shape: this.shape, lit, reach: this._penumbraReach, holes: this._penumbraHoles, segments };
          if (debug) {
            const canvasCount = from === "sweep" ? ` canvas=${collectSegmentsFromCanvasCount(dir.toLight, levelEdges)}` : "";
            log(`reshape light=${this.object?.id} toLight=${dir.toLight.toFixed(1)} altitude=${dir.altitude} level=${this.level?.id ?? "none"} edges=${from} ${describeEdges(used)}${canvasCount} ms=${(performance.now() - t0).toFixed(1)}`);
          }
        } catch (err) {
          // Keep the swept shape rather than breaking the light.
          console.error(`${MODULE_ID} | directional | failed to build the parallel shape`, err);
        }
      }
      softHooks.finishShapes?.(this);
    }

    /** What its shapes depend on (null: always build them). */
    _penumbraShapeKey(dir) {
      const walls = softHooks.wallsKey?.(this.level?.edges ?? canvas.edges);
      if (!walls) return null;
      const d = this.data ?? {}, r = canvas.dimensions.sceneRect;
      const deg = softHooks.bulbOf?.(this)?.deg ?? 0;
      const viewer = globalThis.WallHeight?.currentTokenElevation ?? "";
      return `${walls}|${dir.toLight}|${dir.altitude}|${deg}|${softHooks.isSoft?.(this) ? 1 : 0}|${levelBase(this)}|${this.level?.id ?? ""}|${d.x},${d.y},${d.radius},${d.walls}|${r.x},${r.y},${r.width},${r.height}|${viewer}`;
    }

    /** Its potential's uniforms: the scene rect in this light's bounding square. */
    _penumbraPotentialUniforms() {
      const d = this.data ?? {}, R = this.radius || Math.max(d.bright ?? 0, d.dim ?? 0) || 1;
      const r = canvas.dimensions.sceneRect, x0 = (d.x ?? 0) - R, y0 = (d.y ?? 0) - R;
      return { uSceneUv: new Float32Array([(r.x - x0) / (2 * R), (r.y - y0) / (2 * R), r.width / (2 * R), r.height / (2 * R)]) };
    }

    /** Always rebuild: the direction can change (orbit) while the light's data stays the same. */
    _couldShapesChange() {
      return true;
    }

    /**
     * Soft Shadows: a bulb far upstream (BULB_DISTANCE scene diagonals), its
     * radius from the angular size, its height from the altitude; the mask
     * covers the scene; the light lights the whole scene.
     */
    _penumbraSoftSpec(base, cfg) {
      const dir = this.object?._penumbraDir;
      if (!dir) return {};
      const r = canvas.dimensions.sceneRect;
      const diag = Math.hypot(r.width, r.height);
      const D = BULB_DISTANCE * diag;
      const t = dir.toLight * Math.PI / 180;
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      const alt = Math.min(MAX_ALTITUDE, Math.max(1, Number(dir.altitude) || DEFAULTS.altitude));
      const floor = levelBase(this);
      const size = Math.min(20, Math.max(0, Number(cfg.size) || 0));
      return {
        x: cx + D * Math.cos(t), y: cy + D * Math.sin(t),
        // Parallel rays, as the hard shape: the same direction and distance from every point.
        farDir: [Math.cos(t), Math.sin(t), D],
        bulb: D * Math.tan(size * Math.PI / 180),
        range: D + 2 * diag,
        heights: { z: floor + D * Math.tan(alt * Math.PI / 180) / pxPerUnit(), floor, elev: floor, on: true, isToken: false, tokenHeight: null, levelBase: floor },
        rect: [r.x, r.y, r.width, r.height],
        lit: sceneRectPoints(), detect: "hard", hull: true, skipBounds: true,
        // The mask follows the view: a scene-wide one is blurry ("ropy") on big scenes.
        followView: true
      };
    }
  };
  return DirectionalLightSource;
}

/**
 * A directional light's lit area widened to where any of its disc reaches (0.50.38): the union of its parallel lit
 * area from the light's direction turned by ± its angular size (Soft Shadows' bulb), counting only walls as tall as
 * the sky (0.52.3). Kept while the light's direction, size and those walls stay the same. Null without ClipperLib.
 */
function reachPolygon(source, dir, levelEdges, lit) {
  const C = globalThis.ClipperLib;
  const deg = Math.max(0, Number(softHooks.bulbOf?.(source)?.deg) || 0);
  if (!C || !(lit?.length >= 6)) return null;
  // 0.52.3: only walls as tall as the sky stop it here. A wall with a top (Wall Height) casts a finite shadow, which
  // Soft Shadows' mask draws; counted here it cut what tokens see off in a long strip behind it, out to the scene's
  // edge (seen only where Bounce's lift happened to show it). As Wall Height's own rule: a light above a wall's top
  // isn't stopped by it.
  const floor = levelBase(source);
  const full = edge => {
    const b = softHooks.wallBounds?.(edge, floor);
    return !b || (b.bottom <= floor + 1e-6 && !Number.isFinite(b.top));
  };
  const angles = deg > 0.01 ? [dir.toLight, dir.toLight - deg, dir.toLight + deg] : [dir.toLight];
  const sets = angles.map(a => {
    const { segments, used } = collectSegments(source.shape, a, levelEdges, { floor });
    return segments.filter((_, i) => full(used[i]));
  });
  let h = 0;
  for (const s of sets[0]) h = (h * 31 + Math.round(s.ax * 4 + s.ay * 7 + s.bx * 11 + s.by * 13)) | 0;
  const key = `${dir.toLight}|${deg}|${sets[0].length}|${h}`;
  if (source._penumbraReachKey === key) return source._penumbraReachCached;
  const S = 100, path = pts => { const p = []; for (let i = 0; i + 1 < pts.length; i += 2) p.push({ X: Math.round(pts[i] * S), Y: Math.round(pts[i + 1] * S) }); if (!C.Clipper.Orientation(p)) p.reverse(); return p; };
  const paths = [];
  angles.forEach((a, i) => {
    const poly = parallelLitPolygon(canvas.dimensions.sceneRect, a, sets[i]);
    if (poly?.length >= 6) paths.push(path(poly));
  });
  let res = null;
  if (paths.length === 1) res = paths[0].flatMap(q => [q.X / S, q.Y / S]);
  else if (paths.length) {
    const out = new C.Paths(), c = new C.Clipper();
    c.AddPaths(paths, C.PolyType.ptSubject, true);
    c.Execute(C.ClipType.ctUnion, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    let best = null, area = 0;
    for (const p of out) { const a = Math.abs(C.Clipper.Area(p)); if (a > area) { area = a; best = p; } }
    res = best ? best.flatMap(q => [q.X / S, q.Y / S]) : null;
  }
  source._penumbraReachKey = key;
  source._penumbraReachCached = res;
  return res;
}

/**
 * The short shadows of walls that don't reach the sky (0.52.4), along the light's own direction: each a quad from
 * the wall, height ÷ tan(altitude) long (a raised wall's starts where light passes under it), with its bounding box.
 * What counts as lit for the rules (a token seen) leaves them out, as drawn; the reach (reachPolygon) only knows the
 * walls as tall as the sky. A cheat: only the light's own direction, so a point in a short shadow's soft edge counts
 * as unlit.
 */
function lowWallShadows(source, dir, levelEdges) {
  const floor = levelBase(source);
  const { segments, used } = collectSegments(source.shape, dir.toLight, levelEdges, { floor });
  const t = dir.toLight * Math.PI / 180, tx = -Math.cos(t), ty = -Math.sin(t);
  const alt = Math.min(MAX_ALTITUDE, Math.max(1, Number(dir.altitude) || DEFAULTS.altitude));
  const tanAlt = Math.tan(alt * Math.PI / 180), ppu = pxPerUnit();
  const r = canvas.dimensions.sceneRect, long = 2 * Math.hypot(r.width, r.height);
  const out = [];
  segments.forEach((sg, i) => {
    const b = softHooks.wallBounds?.(used[i], floor);
    if (!b) return;
    const bottom = Number.isFinite(b.bottom) ? b.bottom : -Infinity, top = Number.isFinite(b.top) ? b.top : Infinity;
    if (top <= floor || (bottom <= floor + 1e-6 && top === Infinity)) return;
    const near = Math.max(0, bottom - floor) * ppu / tanAlt, far = top === Infinity ? long : (top - floor) * ppu / tanAlt;
    if (!(far > near + 0.5)) return;
    const q = [sg.ax + tx * near, sg.ay + ty * near, sg.bx + tx * near, sg.by + ty * near, sg.bx + tx * far, sg.by + ty * far, sg.ax + tx * far, sg.ay + ty * far];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < 8; k += 2) { x0 = Math.min(x0, q[k]); x1 = Math.max(x1, q[k]); y0 = Math.min(y0, q[k + 1]); y1 = Math.max(y1, q[k + 1]); }
    // 0.52.7: the shadow's top falls by `slope` (elevation per px) from the wall's top, its bottom (a raised wall:
    // light passes under) from the wall's bottom, with distance along the light (d, px from the wall's line).
    out.push({ q, box: [x0, y0, x1, y1], ax: sg.ax, ay: sg.ay, ex: sg.bx - sg.ax, ey: sg.by - sg.ay, tx, ty, slope: tanAlt / ppu, top, bottom });
  });
  return out.length ? out : null;
}

/**
 * Is (x, y) in one of these low-wall shadows? With `z` (an elevation: a token's eye, 0.52.7) only if it's below the
 * shadow's top there (and above its bottom, under a raised wall): a token whose eyes clear the shadow is lit. Without
 * z: anywhere in its footprint on the floor.
 */
export function inLowWallShadow(holes, x, y, z) {
  for (const h of holes ?? []) {
    const { q, box } = h;
    if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue;
    let c = false;
    for (let i = 0, j = 6; i < 8; j = i, i += 2) {
      const xi = q[i], yi = q[i + 1], xj = q[j], yj = q[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    if (!c) continue;
    if (Number.isFinite(z) && Number.isFinite(h.slope)) {
      const den = h.ex * h.ty - h.ey * h.tx;
      const d = Math.abs(den) > 1e-9 ? (h.ex * (y - h.ay) - h.ey * (x - h.ax)) / den : 0;
      const ceil = h.top - d * h.slope, base = Number.isFinite(h.bottom) ? h.bottom - d * h.slope : -Infinity;
      if (z >= ceil || z < base) continue;
    }
    return true;
  }
  return false;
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
    name: "PENUMBRA.Directional.Feature.Name",
    hint: "PENUMBRA.Directional.Feature.Hint",
    scope: "world", config: true, type: Boolean, default: true, requiresReload: true
  });
}

let active = false;
export const isActive = () => active;

/** The feature is on for this world: install everything (called during init). */
export function init() {
  softHooks.inLowWallShadow = inLowWallShadow;
  debug = debugOn();
  Hooks.on("penumbraDebug", v => { debug = v; if (active) refreshAllMarks(); });
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  const missing = path => console.error(`${MODULE_ID} | directional | can't patch ${path}: not found`);

  // Directional lights get a DirectionalLightSource; anything else gets the normal class.
  wrapPath(`${P}.initializeLightSource`, function (wrapped, ...args) {
    const want = isDirectional(this.document) && !this.document.config?.negative;
    const has = DirectionalLightSource && this.lightSource instanceof DirectionalLightSource;
    if (this.lightSource && want !== has) dropLightSource(this);
    if (!want) return wrapped(...args);
    const prev = CONFIG.Canvas.lightSourceClass;
    CONFIG.Canvas.lightSourceClass = getSourceClass();
    try {
      return wrapped(...args);
    } finally {
      CONFIG.Canvas.lightSourceClass = prev;
      const src = this.lightSource;
      if (src && !(src instanceof DirectionalLightSource)) log(`light=${this.id} did not get a DirectionalLightSource (class swap failed)`);
    }
  }, missing);

  // Directional lights: rewrite the light data around the direction.
  wrapPath(`${P}._getLightSourceData`, function (wrapped, ...args) {
    const data = wrapped(...args);
    const doc = this.document;
    if (!isDirectional(doc) || doc.config?.negative) {
      this._penumbraDir = null;
      return data;
    }
    const f = dirFlags(doc);
    const rotation = currentRotation(doc, f);
    const toLight = toLightAngle(rotation);
    this._penumbraDir = { rotation, toLight, altitude: Number(f.altitude) || DEFAULTS.altitude };
    const { x, y } = lightPosition(toLight, 1);
    const radius = coverRadius(x, y);
    // Bright to the full radius with no falloff: uniform light over the scene.
    return { ...data, x, y, bright: radius, dim: radius, attenuation: 0, angle: 360, rotation: 0, walls: true };
  }, missing);

  // Core's tooltip shows a light's elevation; a directional light's is meaningless: its altitude instead.
  wrapPath(`${P}._getTooltipText`, function (wrapped, ...args) {
    const text = wrapped(...args);   // always chain (libWrapper requires it)
    return isDirectional(this.document) ? altitudeText(this.document) : text;
  }, () => log("no AmbientLight#_getTooltipText in this version: tooltip left as core's"));

  installHooks();
  active = true;
}

/* -------------------------------------------- */
/*  Canvas: arrow, orbit                        */
/* -------------------------------------------- */

/**
 * Q / E on directional lights: altitude down / up by `step` degrees (1–90).
 * Returns true if any selected light was a directional light.
 */
export function nudgeAltitude(docs, step) {
  const dirs = docs.filter(isDirectional);
  if (!dirs.length) return false;
  const updates = dirs.map(d => ({
    _id: d.id,
    [`flags.${MODULE_ID}.${FLAG_KEY}.altitude`]: Math.min(90, Math.max(1, Math.round((Number(dirFlags(d)?.altitude) || DEFAULTS.altitude) + step)))
  }));
  canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => console.error(MODULE_ID, err));
  return true;
}

/*
 * Mouse wheel over the canvas with Ctrl (15°) or Shift (45°): rotate the
 * selected directional lights (or the hovered one). Core doesn't rotate
 * Ambient Lights; caught before the canvas sees it, so the view doesn't zoom.
 */
function onWheel(event) {
  if (!(event.ctrlKey || event.metaKey || event.shiftKey) || !canvas?.ready || !canvas.lighting?.active) return;
  if (event.target !== canvas.app?.view) return;
  let lights = (canvas.lighting.controlled ?? []).filter(l => isDirectional(l.document));
  if (!lights.length) lights = (canvas.lighting.placeables ?? []).filter(l => l.hover && isDirectional(l.document));
  if (!lights.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const delta = event.deltaY || event.deltaX;
  if (!delta) return;
  const snap = event.shiftKey ? 45 : 15;
  const dir = Math.sign(delta);
  const updates = lights.map(l => {
    const r = currentRotation(l.document);
    // Snap to the step in the direction turned (from an off-step angle, to the next step).
    const next = dir > 0 ? Math.floor(r / snap + 1e-6) * snap + snap : Math.ceil(r / snap - 1e-6) * snap - snap;
    return { _id: l.id, rotation: norm(next) };
  });
  canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => console.error(MODULE_ID, err));
}

/** All directional light placeables (saved and dragged previews). */
function directionalLights() {
  const layer = canvas.lighting;
  if (!layer) return [];
  return [...(layer.placeables ?? []), ...(layer.preview?.children ?? [])].filter(l => isDirectional(l.document));
}


/** Altitude, 0–90°. */
function altitudeOf(doc) {
  return Math.min(90, Math.max(0, Number(dirFlags(doc)?.altitude) || 0));
}
const altitudeText = doc => `${Math.round(altitudeOf(doc))}°`;

/**
 * Hide the radius circle and resize handle, and draw the arrow: pointing the
 * way the light travels, filled with its tint. Debug: also the parallel
 * shape's outline and the walls it used.
 */
function markLight(light) {
  try {
    const doc = light.document;
    const rotation = light._penumbraDir?.rotation ?? currentRotation(doc);
    const g = (canvas.dimensions?.size ?? 100);
    // The whole arrow and altitude arc grab the light, not just its centre dot.
    peelLight(light, (m, cx, cy) => {
      // Altitude as a small arc: a sliver of a circle, full at 90°. (The arrows are the light's icon, 0.38.)
      const alt = altitudeOf(doc);
      m.lineStyle(Math.max(2, g / 25), 0xffe600, 0.9).arc(cx, cy, g * 0.55, -Math.PI / 2, -Math.PI / 2 + (alt / 90) * Math.PI);
      const segs = debug || visualized.has(doc.id) ? light.lightSource?._penumbraSegments : null;
      if (segs && light.lightSource?.shape?.points) {
        const w = Math.max(2, g / 20);
        m.lineStyle(w, 0xff8800, 1).drawPolygon(light.lightSource.shape.points.map((v, i) => v - (i % 2 ? doc.y - cy : doc.x - cx)));
        for (const s of segs) m.lineStyle(s.limited ? w : w * 1.5, 0x00d0ff, 1)
          .moveTo(s.ax - doc.x + cx, s.ay - doc.y + cy).lineTo(s.bx - doc.x + cx, s.by - doc.y + cy);
      }
    }, { grab: g * 0.6 });
    // The icon: arrows pointing the way the light travels (unturned they point down: rotation 0, south).
    placeIcon(light, "directional", { rotation: rotation * Math.PI / 180 });
    // Core's tooltip (the light's elevation, meaningless here) shows the altitude instead.
    if (light.tooltip && !light.tooltip.destroyed) light.tooltip.text = altitudeText(doc);
  } catch (err) {
    console.error(`${MODULE_ID} | directional | failed to draw a directional light's arrow`, err);
  }
}

function refreshAllMarks() {
  for (const light of directionalLights()) markLight(light);
}

/*
 * Orbit: one ticker callback while any light orbits in real time. A light
 * moves once it has turned at least the update step and the update interval
 * has passed (each move recomputes its shadows).
 */
const orbit = { ticker: null, last: new Map() };

function orbiting(mode) {
  return directionalLights().filter(l => !l.isPreview && dirFlags(l.document)?.orbit === mode);
}

function moveLights(lights, force) {
  const now = performance.now();
  const { orbitStep: step, orbitMs: interval } = quality();
  let n = 0;
  for (const light of lights) {
    const prev = orbit.last.get(light.id) ?? { rotation: light._penumbraDir?.rotation ?? 0, at: -Infinity };
    if (!force && now - prev.at < interval) continue;
    const rotation = currentRotation(light.document);
    const delta = Math.abs(((rotation - prev.rotation + 540) % 360) - 180);
    if (delta < step && !force) continue;
    orbit.last.set(light.id, { rotation, at: now });
    try { light.initializeLightSource(); markLight(light); n++; }
    catch (err) { console.error(`${MODULE_ID} | directional | failed to move light ${light.id}`, err); }
  }
  if (n) canvas.perception.update({ refreshLighting: true, refreshVision: true });
  return n;
}

function syncOrbitTicker() {
  const want = canvas?.ready && orbiting("realtime").length > 0;
  const ticker = canvas?.app?.ticker;
  if (want && !orbit.ticker && ticker) {
    orbit.ticker = () => moveLights(orbiting("realtime"), false);
    ticker.add(orbit.ticker);
  } else if (!want && orbit.ticker) {
    ticker?.remove(orbit.ticker);
    orbit.ticker = null;
  }
}

function installHooks() {
  Hooks.on("drawAmbientLight", light => { if (isDirectional(light.document)) markLight(light); });
  Hooks.on("refreshAmbientLight", light => { if (isDirectional(light.document)) markLight(light); });

  Hooks.on("updateAmbientLight", (doc, changes) => {
    const touched = foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)
      || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.-=${FLAG_KEY}`);
    const light = doc.object;
    if (light) {
      // Flags-only updates (altitude, orbit, conversion) don't re-initialize the light.
      if (touched) {
        light.initializeLightSource();
        canvas.perception.update({ refreshLighting: true, refreshVision: true });
      }
      if (isDirectional(doc)) markLight(light);
      else if (touched && lightKind(doc) === "point") unpeelLight(light);
      orbit.last.delete(doc.id);
    }
    syncOrbitTicker();
  });

  /*
   * Orbiting lights: re-anchor the clock whenever the direction or the orbit
   * settings change, so the light carries on from where it is. Runs on the
   * client making the change (changes are already diffed).
   */
  Hooks.on("preUpdateAmbientLight", (doc, changes) => {
    const incoming = foundry.utils.getProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`);
    if (!isDirectional(doc) && !incoming) return;
    const before = dirFlags(doc) ?? DEFAULTS;
    const after = { ...before, ...(incoming ?? {}) };
    const orbitChanged = ["orbit", "speed", "dayLength"].some(k => incoming && k in incoming && incoming[k] !== before[k]);
    if (!("rotation" in changes) && !orbitChanged) return;
    if (!("rotation" in changes) && before.orbit !== "off") {
      // Keep the light where it is now (not where it was at the last anchor).
      changes.rotation = Math.round(currentRotation(doc, before) * 100) / 100;
    }
    if (after.orbit !== "off" || before.orbit !== "off") {
      foundry.utils.setProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}.epoch`, Date.now());
      foundry.utils.setProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}.worldEpoch`, game.time.worldTime);
    }
  });

  Hooks.on("updateWorldTime", () => { if (canvas?.ready) moveLights(orbiting("worldtime"), false); });
  Hooks.on("createAmbientLight", () => syncOrbitTicker());
  Hooks.on("deleteAmbientLight", doc => { orbit.last.delete(doc.id); syncOrbitTicker(); });
  Hooks.on("canvasReady", () => { orbit.last.clear(); syncOrbitTicker(); });
  Hooks.on("canvasTearDown", () => {
    canvas?.app?.ticker?.remove(orbit.ticker);
    orbit.ticker = null;
    orbit.last.clear();
  });

  Hooks.on("penumbraVisualize", id => { const l = canvas.lighting?.get?.(id); if (l && isDirectional(l.document)) markLight(l); });

  // Capture phase on window: runs before the canvas's own wheel handler (zoom).
  globalThis.addEventListener?.("wheel", onWheel, { capture: true, passive: false });

  Hooks.on("getSceneControlButtons", controls => {
    if (!game.user.isGM || !controls?.lighting?.tools) return;
    controls.lighting.tools["penumbra-directional-add"] = {
      name: "penumbra-directional-add",
      title: "PENUMBRA.Directional.Tools.Add",
      // Our own icon (icons/directional.svg, as a CSS mask): an arrow under the sky.
      icon: "penumbra-icon penumbra-icon-directional",
      button: true,
      order: 100,
      onChange: () => createDirectional().catch(err => {
        console.error(`${MODULE_ID} | directional | failed to create a directional light`, err);
        ui.notifications.error(L("Error"));
      })
    };
  });
}

/* -------------------------------------------- */
/*  Creating and converting                     */
/* -------------------------------------------- */

/** The flags for a new directional light (clock anchored now). */
function newFlags(options = {}) {
  const f = {};
  for (const k of ["altitude", "orbit", "speed", "dayLength"]) f[k] = options[k] ?? DEFAULTS[k];
  f.epoch = options.epoch ?? Date.now();
  f.worldEpoch = options.worldEpoch ?? game.time?.worldTime ?? 0;
  return f;
}

/**
 * Create a directional light at the centre of the view (or options.x, y).
 * Options: rotation, altitude, orbit, speed, dayLength, color, alpha, luminosity.
 */
export async function createDirectional(options = {}) {
  if (!game.user.isGM) {
    console.warn(`${MODULE_ID} | directional | createDirectional is GM only`);
    return null;
  }
  const scene = options.scene ?? canvas.scene;
  const view = canvas.stage?.pivot ?? { x: 0, y: 0 };
  const unit = Number(scene.grid?.distance) || 5;
  const data = {
    name: numberedName(scene, L("Name")),
    x: Math.round(options.x ?? view.x), y: Math.round(options.y ?? view.y),
    rotation: norm(options.rotation ?? 45), walls: true, vision: false,
    // Radius is only a placeholder (non-zero so the light is enabled): it covers the scene itself.
    // Colour, intensity and the rest: core's defaults, as for any new light.
    config: { bright: unit, dim: 2 * unit, ...Object.fromEntries(["color", "alpha", "luminosity"].filter(k => options[k] !== undefined).map(k => [k, options[k]])) },
    flags: { [MODULE_ID]: { [FLAG_KEY]: newFlags(options) } }
  };
  // On every level by default: an empty levels list means "every level" in v14
  // (CanvasDocument#includedInLevel), so a directional light lights each floor with that
  // floor's walls, without a copy per level. options.levels: a list to limit it.
  const levels = Array.isArray(options.levels) ? options.levels : [];
  let created;
  try {
    created = await scene.createEmbeddedDocuments("AmbientLight", [canvas.level ? { ...data, levels } : data]);
  } catch (err) {
    if (!canvas.level) throw err;
    created = await scene.createEmbeddedDocuments("AmbientLight", [data]);
  }
  if (scene === canvas.scene) {
    if (canvas.lighting && !canvas.lighting.active) canvas.lighting.activate();
    canvas.lighting?.get(created[0]?.id)?.control({ releaseOthers: true });
  }
  return created[0];
}

/** Turn an ordinary Ambient Light into a directional light (keeps its rotation, colour, animation). */
export async function makeDirectional(lightDoc, options = {}) {
  const doc = lightDoc?.document ?? lightDoc;
  if (!game.user.isGM || !doc || lightKind(doc) !== "point") return null;
  const name = renamedFor(doc, "directional");
  // Was it a directional light before? Its altitude and orbit come back (flags.penumbra.directionalKept).
  const kept = doc.flags?.[MODULE_ID]?.directionalKept ?? null;
  await doc.update({
    ...(name ? { name } : {}), ...stashRadius(doc),
    [flagField(FLAG_KEY)]: newFlags({ ...(kept ?? {}), ...options }),
    ...(kept ? { [flagField("directionalKept")]: null } : {})
  });
  return doc;
}

/** Turn a directional light back into an ordinary light (flags null). */
export async function makeOrdinary(lightDoc) {
  const doc = lightDoc?.document ?? lightDoc;
  if (!game.user.isGM || !isDirectional(doc)) return;
  const name = renamedFor(doc, "point");
  const f = dirFlags(doc) ?? {};
  const kept = Object.fromEntries(["altitude", "orbit", "speed", "dayLength"].filter(k => f[k] !== undefined).map(k => [k, f[k]]));
  await doc.update({ ...(name ? { name } : {}), ...restoreRadius(doc), [flagField(FLAG_KEY)]: null, [flagField("directionalKept")]: kept });
}

/* -------------------------------------------- */
/*  Light config sheet                          */
/* -------------------------------------------- */

/** Core Ambient Light fields a directional light ignores (dimmed on its sheet). */
export const IGNORED_FIELDS = ["config.bright", "config.dim", "config.angle", "config.attenuation", "elevation"];

/**
 * The Directional section of a directional light's Ambient Light sheet, in the
 * compact Penumbra style (see light-config.js): altitude and orbit. Fields are
 * named after the flags, so the sheet saves and previews them like its own;
 * the clock anchors are hidden fields so a save keeps them (preUpdate re-anchors).
 * @param {object} ui  helpers from light-config.js ({ row, select, number, range })
 */
export function buildSheetSection(doc, ui) {
  const f = dirFlags(doc) ?? DEFAULTS;
  const name = k => flagField(`${FLAG_KEY}.${k}`);
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-directional";
  fieldset.dataset.pnKey = "pn:directional";
  fieldset.innerHTML = `<legend><i class="penumbra-icon penumbra-icon-directional pn-icon"></i>${L("Section")}</legend>
    <input type="hidden" name="${name("epoch")}" value="${Number(f.epoch) || 0}">
    <input type="hidden" name="${name("worldEpoch")}" value="${Number(f.worldEpoch) || 0}">
    <div class="pn-grid">
      ${ui.row(L("Altitude"), L("AltitudeHint"), ui.range(name("altitude"), f.altitude, 1, 90, 1, "°"))}
      ${ui.row(L("Orbit"), L("OrbitHint"), ui.select(name("orbit"), f.orbit, [["off", L("OrbitOff")], ["realtime", L("OrbitRealtime")], ["worldtime", L("OrbitWorldtime")]]))}
      ${ui.row(L("Speed"), L("SpeedHint"), ui.number(name("speed"), f.speed, { step: 0.1, unit: L("SpeedUnit") }), { cls: "pn-orbit-realtime" })}
      ${ui.row(L("DayLength"), L("DayLengthHint"), ui.number(name("dayLength"), f.dayLength, { min: 0.01, step: 0.01, unit: L("DayLengthUnit") }), { cls: "pn-orbit-worldtime" })}
    </div>`;
  // Dim the orbit rows that don't apply to the chosen mode.
  const mode = fieldset.querySelector(`[name="${name("orbit")}"]`);
  const sync = () => {
    fieldset.querySelector(".pn-orbit-realtime")?.classList.toggle("pn-na", mode.value !== "realtime");
    fieldset.querySelector(".pn-orbit-worldtime")?.classList.toggle("pn-na", mode.value !== "worldtime");
  };
  mode.addEventListener("change", sync);
  sync();
  return fieldset;
}

/** On every level: no levels listed (v14: an empty list means every level). */
export function onAllLevels(doc) {
  const l = doc?.levels;
  return !l || (l.size ?? l.length ?? 0) === 0;
}


/* -------------------------------------------- */
/*  API                                         */
/* -------------------------------------------- */

/** Console helper: a directional light's state. Prints a JSON line to copy. */
function diagnose(light) {
  light ??= canvas.lighting?.controlled?.find(l => isDirectional(l.document)) ?? directionalLights()[0];
  if (!light) return console.log(`${MODULE_ID} | directional | no directional light found`);
  const src = light.lightSource;
  const out = {
    light: light.id, flags: dirFlags(light.document), rotation: light.document.rotation,
    current: light._penumbraDir ?? null,
    sourceClass: src?.constructor?.name ?? "none",
    isDirectionalSource: !!(DirectionalLightSource && src instanceof DirectionalLightSource),
    source: src ? { x: Math.round(src.data?.x), y: Math.round(src.data?.y), radius: Math.round(src.radius ?? 0), shapePoints: (src.shape?.points?.length ?? 0) / 2, segments: src._penumbraSegments?.length ?? null } : null,
    orbitTicker: !!orbit.ticker
  };
  console.log(`${MODULE_ID} | directional | diagnose`, out);
  console.log(JSON.stringify(out));
  return out;
}

/** The feature's API: game.modules.get("penumbra").api.directional. */
export function ready() {
  return {
    /** Create a directional light. Options: x, y, rotation, altitude, orbit, speed, dayLength, color, alpha, luminosity. */
    create: createDirectional,
    /** Turn an Ambient Light (placeable or document) into a directional light. */
    makeDirectional,
    /** Turn a directional light back into an ordinary light. */
    makeOrdinary,
    /** A directional light's current rotation on this client (0 = travelling south). */
    getRotation: light => currentRotation(light?.document ?? light),
    /** Print and return the state of the selected (or first) directional light. */
    diagnose
  };
}
