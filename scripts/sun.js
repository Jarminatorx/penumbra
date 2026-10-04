/**
 * Penumbra – Sun (feature of the merged module; was penumbra-sun 0.3.2)
 *
 * Foundry has no directional lights, so this feature approximates one: a point
 * light placed far out in the scene padding with a radius large enough to cover
 * the whole scene, whose shape is replaced by a truly parallel lit area.
 *
 * Architecture
 * - The sun's config is one object in scene flags: flags.penumbra.sun (was
 *   flags["penumbra-sun"].sun, before that .config; both still read as a
 *   fallback). It is written only when the GM saves the dialog or calls
 *   api.sun.setConfig; nothing is written while the sun moves.
 * - Every client derives the current angle from that config plus its own clock
 *   (none, real time, or world time) and moves its own client-side
 *   PointLightSource. All clients therefore agree without per-frame syncing.
 * - Moves are throttled (angle step + minimum interval), because each move
 *   re-runs the shadow sweep against every edge in the scene.
 * - Scene Levels (v14): the sun lives on the viewed level (canvas.level) and is
 *   shaded by that level's edges. Its elevation is left to Foundry, which since
 *   v14.359 defaults a source's origin to its level's base elevation.
 * - No third-party dependencies yet. Height-aware shadows will read wall height
 *   only through a compat adapter (see NOTES.md, "Sun").
 *
 * Parallel shadows
 * - The sun uses SunLightSource, a PointLightSource subclass whose
 *   _createShapes() lets the normal sweep run and then replaces the resulting
 *   polygon's points. Everything downstream (meshes, vision, light detection)
 *   consumes `source.shape`, so the light behaves like any other light.
 * - "Parallel" (default) builds the lit area for light arriving from one
 *   direction, so shadows never fan out. "Point" keeps the far point light;
 *   "Strip" is the test shape used to prove the approach.
 *
 * Targets Foundry v14 only.
 */

import { MODULE_ID, LEGACY_IDS, makeLogger } from "./shared.js";

const FEATURE = "sun";
const S = k => `${FEATURE}.${k}`;
const LEGACY_ID = LEGACY_IDS.sun;
const SOURCE_ID = `${MODULE_ID}.sun`;
const FLAG_KEY = "sun";            // flags.penumbra.sun holds the whole config

const DEFAULTS = {
  enabled: false,
  mode: "manual",        // "manual" | "realtime" | "worldtime"
  angle: 135,            // degrees; 0 = east, 90 = south (screen y points down)
  speed: 6,              // degrees per real minute (realtime mode)
  dayLength: 24,         // world-time hours per full orbit (worldtime mode)
  epoch: 0,              // realtime: Date.now() when `angle` was recorded
  worldEpoch: 0,         // worldtime: game.time.worldTime when `angle` was recorded
  distance: 1,           // 0–1 fraction of the available padding
  color: "#fff1d0",
  colorAlpha: 0.15,
  luminosity: 0.5
};

/** Runtime state for the current canvas. */
const state = {
  source: null,
  config: null,
  angle: null,           // angle the source was last built for
  lastAngle: null,
  lastUpdate: 0,
  ticker: null,
  outline: null,         // debug PIXI.Graphics
  debugSegments: null,   // segments used for the last parallel shape (debug)
  reason: "rebuild",     // why the next reshape happens (debug log only)
  errored: false
};

/** Guards against the config dialog opening twice. */
let configOpen = false;

/* -------------------------------------------- */
/*  Debug logging                               */
/* -------------------------------------------- */

/** Mirrors the client "sun.debug" setting. */
let debug = false;
const { log } = makeLogger("sun", () => debug);

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

export function registerSettings() {
  game.settings.register(MODULE_ID, S("enabled"), {
    name: "PENUMBRA.Sun.Feature.Name",
    hint: "PENUMBRA.Sun.Feature.Hint",
    scope: "world", config: true, type: Boolean, default: true, requiresReload: true
  });
  game.settings.register(MODULE_ID, S("updateStep"), {
    name: "PENUMBRA.Sun.UpdateStep.Name",
    hint: "PENUMBRA.Sun.UpdateStep.Hint",
    scope: "client", config: true, type: Number, default: 0.5,
    range: { min: 0.1, max: 5, step: 0.1 }
  });
  game.settings.register(MODULE_ID, S("updateInterval"), {
    name: "PENUMBRA.Sun.UpdateInterval.Name",
    hint: "PENUMBRA.Sun.UpdateInterval.Hint",
    scope: "client", config: true, type: Number, default: 100,
    range: { min: 16, max: 2000, step: 16 }
  });
  // How the sun's light shape is built. World scope so every client matches.
  game.settings.register(MODULE_ID, S("shadowShape"), {
    name: "PENUMBRA.Sun.ShadowShape.Name",
    hint: "PENUMBRA.Sun.ShadowShape.Hint",
    scope: "world", config: true, type: String, default: "parallel",
    choices: {
      parallel: "PENUMBRA.Sun.ShadowShape.Parallel",
      point: "PENUMBRA.Sun.ShadowShape.Point",
      strip: "PENUMBRA.Sun.ShadowShape.Strip"
    },
    onChange: () => { if (active) rebuild(); }
  });
  game.settings.register(MODULE_ID, S("debug"), {
    name: "PENUMBRA.Sun.Debug.Name",
    hint: "PENUMBRA.Sun.Debug.Hint",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: value => { debug = value; if (active) drawOutline(); }
  });
}

let active = false;
export const isActive = () => active;

/** The feature is on for this world: install everything (called during init). */
export function init() {
  debug = game.settings.get(MODULE_ID, S("debug"));
  installHooks();
  active = true;
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

function installHooks() {
  Hooks.on("canvasReady", () => rebuild());
  // The canvas is being dismantled: no perception refresh (nothing left to draw).
  Hooks.on("canvasTearDown", () => teardown({ refresh: false }));

  Hooks.on("updateScene", (scene, changes) => {
    if (scene !== canvas.scene) return;
    const touched = path => foundry.utils.hasProperty(changes, path);
    if (touched(`flags.${MODULE_ID}.${FLAG_KEY}`) || touched(`flags.${MODULE_ID}.-=${FLAG_KEY}`)
      || touched(`flags.${LEGACY_ID}`) || touched(`flags.-=${LEGACY_ID}`)
      || "padding" in changes) rebuild();
  });

  Hooks.on("updateWorldTime", () => {
    if (state.config?.mode === "worldtime") tick(true);
  });

  /*
   * Foundry re-initializes light sources when edges change (doors, walls, and
   * modules such as Slow Doors that mutate canvas.edges). It only re-initializes
   * sources that belong to placeables, so the sun must reshape itself here or its
   * shadows go stale until it next moves. Put it back in the collection if it was
   * dropped, then rebuild its shape against the current edges. No perception
   * refresh is needed: this hook runs inside Foundry's own perception update,
   * which refreshes lighting and vision afterwards.
   */
  Hooks.on("initializeLightSources", () => {
    if (!state.source || state.angle === null) return;
    try {
      if (!canvas.effects?.lightSources?.has(SOURCE_ID)) state.source.add();
      state.reason = "edges";
      initializeSource(state.source, state.angle);
      drawOutline();
    } catch (err) {
      console.error(`${MODULE_ID} | sun | failed to reshape the sun after an edge change`, err);
    }
  });

  Hooks.on("getSceneControlButtons", controls => {
    if (!game.user.isGM || !controls?.lighting?.tools) return;
    controls.lighting.tools["penumbra-sun"] = {
      name: "penumbra-sun",
      title: "PENUMBRA.Sun.Tool",
      icon: "fa-solid fa-sun",
      button: true,
      order: 100,
      // onChange only: also defining the legacy onClick made both fire,
      // which opened two dialogs.
      onChange: () => openConfig()
    };
  });
}

/* -------------------------------------------- */
/*  Config                                      */
/* -------------------------------------------- */

/**
 * The scene's stored sun config: flags.penumbra.sun, else the standalone
 * module's flags (read raw: getFlag throws for an inactive module's scope).
 */
function storedConfig(scene) {
  const flags = scene?.flags ?? {};
  const own = flags[MODULE_ID]?.[FLAG_KEY];
  if (own !== undefined && own !== null) return own;
  return flags[LEGACY_ID]?.sun ?? flags[LEGACY_ID]?.config ?? {};
}

function getConfig(scene = canvas.scene) {
  return { ...DEFAULTS, ...storedConfig(scene) };
}

/** Write the whole config object (GM only; only on explicit user action). */
async function writeConfig(scene, cfg) {
  await scene.setFlag(MODULE_ID, FLAG_KEY, cfg);
}

/** Current sun angle in degrees for a config, on this client's clock. */
function currentAngle(cfg) {
  let a = Number(cfg.angle) || 0;
  if (cfg.mode === "realtime") {
    const minutes = (Date.now() - (cfg.epoch || Date.now())) / 60000;
    a += cfg.speed * minutes;
  } else if (cfg.mode === "worldtime") {
    const hours = (game.time.worldTime - (cfg.worldEpoch ?? 0)) / 3600;
    if (cfg.dayLength > 0) a += 360 * (hours / cfg.dayLength);
  }
  return ((a % 360) + 360) % 360;
}

/* -------------------------------------------- */
/*  Geometry                                    */
/* -------------------------------------------- */

/**
 * Where the sun sits for a given angle: on a ray from the scene centre,
 * as far out as the canvas (scene + padding) allows, scaled by `distance`.
 * The source must stay inside the canvas rectangle, because the shadow sweep
 * treats the canvas edge as a boundary.
 */
function sunPosition(angleDeg, distance) {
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

  // Never put the sun inside the scene itself unless distance is ~0:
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

/**
 * Spike test shape: the whole scene rectangle with a two-grid-wide "shadow"
 * strip cut from the scene centre out to the scene edge, pointing exactly away
 * from the sun at any angle. It is a single simple polygon (no holes), like a
 * real parallel-shadow polygon will be, and it rotates smoothly with the sun so
 * the update path is tested too. Returns a flat [x0, y0, x1, y1, ...] array,
 * clockwise on screen.
 */
function notchShapePoints(angleDeg) {
  const r = canvas.dimensions.sceneRect;
  const g = canvas.dimensions.size;
  const x0 = r.x, y0 = r.y, x1 = r.right, y1 = r.bottom;
  const W = x1 - x0, H = y1 - y0, P = 2 * (W + H);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const h = Math.min(g, W / 4, H / 4);           // half-width of the strip

  // Direction the shadow points (away from the sun), and its perpendicular.
  const rad = Math.toRadians(angleDeg + 180);
  const ax = Math.cos(rad), ay = Math.sin(rad);
  const px = -ay, py = ax;

  // Where a ray from (ox, oy) along (ax, ay) leaves the scene rectangle.
  const exit = (ox, oy) => {
    const tx = ax > 1e-9 ? (x1 - ox) / ax : ax < -1e-9 ? (x0 - ox) / ax : Infinity;
    const ty = ay > 1e-9 ? (y1 - oy) / ay : ay < -1e-9 ? (y0 - oy) / ay : Infinity;
    const t = Math.min(tx, ty);
    return [Math.clamp(ox + ax * t, x0, x1), Math.clamp(oy + ay * t, y0, y1)];
  };
  // Position of a boundary point measured clockwise around the rectangle from
  // the top-left corner.
  const perim = ([x, y]) => {
    const e = 1e-6;
    if (Math.abs(y - y0) < e) return x - x0;                  // top
    if (Math.abs(x - x1) < e) return W + (y - y0);            // right
    if (Math.abs(y - y1) < e) return W + H + (x1 - x);        // bottom
    return 2 * W + H + (y1 - y);                              // left
  };

  // The strip's two long sides start either side of the centre.
  const inA = [cx + px * h, cy + py * h], inB = [cx - px * h, cy - py * h];
  const outA = exit(...inA), outB = exit(...inB);
  const pA = perim(outA), pB = perim(outB);

  // Going clockwise, the strip's mouth is the short arc between its two exit
  // points. Name its ends so that start → end runs clockwise across the mouth.
  const aFirst = (pB - pA + P) % P <= P / 2;
  const [start, end] = aFirst ? [[outA, inA, pA], [outB, inB, pB]] : [[outB, inB, pB], [outA, inA, pA]];

  // Walk clockwise from the end of the mouth, round the rectangle's corners,
  // back to the start of the mouth, then in along the strip and out again.
  const span = (start[2] - end[2] + P) % P;
  const corners = [[x0, y0, 0], [x1, y0, W], [x1, y1, W + H], [x0, y1, 2 * W + H]]
    .map(([x, y, q]) => ({ pt: [x, y], off: (q - end[2] + P) % P }))
    .filter(c => c.off > 1e-6 && c.off < span - 1e-6)
    .sort((a, b) => a.off - b.off)
    .map(c => c.pt);

  return [end[0], ...corners, start[0], start[1], end[1]].flat();
}

/**
 * Swap the points of an existing source polygon in place. Keeping the polygon
 * object (rather than building a new one) keeps its class, origin and config,
 * which other code may read.
 */
function replaceShapePoints(shape, points) {
  shape.points = points;
  // Foundry caches orientation and bounds on its polygons; invalidate them.
  if ("_isPositive" in shape) shape._isPositive = undefined;
  if ("bounds" in shape) shape.bounds = shape.getBounds();
}

/* -------------------------------------------- */
/*  Parallel shadows                            */
/* -------------------------------------------- */

/**
 * The lit area for a light arriving from one direction (a sun at infinity).
 *
 * Work in sun-aligned coordinates: u runs along the light (increasing away from
 * the sun), v runs across it. Along each line v = const, the scene is lit from
 * where the line enters the scene up to the first segment that blocks it, and
 * dark after that. So the lit area is {entry(v) ≤ u ≤ min(exit(v), block(v))} —
 * one polygon with no holes. Between "breakpoints" in v (segment endpoints,
 * crossings between segments, crossings with the scene edge, scene corners) the
 * order of all lines is fixed, so each slab between breakpoints is a trapezoid
 * we can read off at its midpoint.
 *
 * Segments anywhere count, including in the padding upstream of the scene.
 * Limited segments follow Foundry's light rule: light passes the first limited
 * segment on its path and is stopped by the second.
 *
 * PURE: no Foundry globals (not even Math.clamp / Math.toRadians), no DOM, no
 * canvas. Inputs are plain numbers and segments, output a flat point array. Keep
 * it that way: it is meant to move to a shared geometry file used by penumbra
 * and heightmap-elevation (the sun-aligned sweep is the same shape of problem
 * as a heightmap line-of-sight / shadow raycast). See NOTES.md "Sun".
 *
 * @param {{x:number, y:number, width:number, height:number}} rect  Scene rectangle.
 * @param {number} angleDeg  Sun angle (0 = east, 90 = south).
 * @param {{ax:number, ay:number, bx:number, by:number, limited:boolean}[]} segments
 * @param {object} [options]
 * @param {number} [options.sliver=0.5]  Minimum lit depth kept where a line is
 *   shadowed right at the scene edge, so the polygon stays one connected piece.
 * @returns {number[]}  Flat [x0, y0, x1, y1, ...], positive (clockwise on screen).
 */
export function parallelLitPolygon(rect, angleDeg, segments, { sliver = 0.5 } = {}) {
  const rad = angleDeg * Math.PI / 180;
  const dx = -Math.cos(rad), dy = -Math.sin(rad);    // direction the light travels
  const nx = -dy, ny = dx;                           // across the light
  const U = (x, y) => x * dx + y * dy;
  const V = (x, y) => x * nx + y * ny;

  const scale = Math.max(1, Math.abs(rect.x) + rect.width, Math.abs(rect.y) + rect.height);
  const EPS = 1e-9 * scale;

  /** A segment seen as u = f(v) over [v1, v2]. Null if it is parallel to the light. */
  const makeLine = (ax, ay, bx, by, extra) => {
    let u1 = U(ax, ay), v1 = V(ax, ay), u2 = U(bx, by), v2 = V(bx, by);
    if (Math.abs(v2 - v1) <= EPS) return null;
    if (v2 < v1) [u1, v1, u2, v2] = [u2, v2, u1, v1];
    const k = (u2 - u1) / (v2 - v1);
    return { u1, v1, u2, v2, k, at: v => u1 + (v - v1) * k, ...extra };
  };

  // The scene rectangle.
  const X0 = rect.x, Y0 = rect.y, X1 = rect.x + rect.width, Y1 = rect.y + rect.height;
  const cornersXY = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]];
  const cornerV = cornersXY.map(([x, y]) => V(x, y));
  const vmin = Math.min(...cornerV), vmax = Math.max(...cornerV);
  const rectLines = cornersXY
    .map(([x, y], i) => makeLine(x, y, ...cornersXY[(i + 1) % 4]))
    .filter(Boolean);

  // Segments as lines, clipped in v to the scene's extent (only that range can shade it).
  const lines = [];
  for (const s of segments) {
    const L = makeLine(s.ax, s.ay, s.bx, s.by, { limited: !!s.limited });
    if (!L || L.v2 <= vmin || L.v1 >= vmax) continue;
    lines.push(L);
  }
  lines.sort((a, b) => a.v1 - b.v1);

  // Breakpoints in v.
  const breaks = [vmin, vmax, ...cornerV];
  const within = v => v > vmin && v < vmax;
  for (const w of lines) {
    if (within(w.v1)) breaks.push(w.v1);
    if (within(w.v2)) breaks.push(w.v2);
  }
  const crossing = (a, b) => {
    if (a.k === b.k) return;
    const v = (b.u1 - a.u1 + a.v1 * a.k - b.v1 * b.k) / (a.k - b.k);
    if (v > Math.max(a.v1, b.v1) && v < Math.min(a.v2, b.v2) && within(v)) breaks.push(v);
  };
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i];
    for (let j = i + 1; j < lines.length && lines[j].v1 < a.v2; j++) crossing(a, lines[j]);
    for (const r of rectLines) crossing(a, r);
  }
  breaks.sort((a, b) => a - b);
  const vs = [];
  for (const v of breaks) {
    const c = Math.min(Math.max(v, vmin), vmax);
    if (!vs.length || c - vs[vs.length - 1] > EPS) vs.push(c);
  }

  // Sweep the slabs, keeping the segments that span each one.
  const lower = [], upper = [];                      // [u, v] pairs, v ascending
  let active = [], next = 0;
  for (let i = 0; i < vs.length - 1; i++) {
    const a = vs[i], b = vs[i + 1], m = (a + b) / 2;
    while (next < lines.length && lines[next].v1 < m) active.push(lines[next++]);
    active = active.filter(w => w.v2 > m);

    // Scene entry and exit along this slab.
    let entry = null, exit = null;
    for (const r of rectLines) {
      if (r.v1 > m || r.v2 < m) continue;
      if (!entry || r.at(m) < entry.at(m)) entry = r;
      if (!exit || r.at(m) > exit.at(m)) exit = r;
    }
    if (!entry) continue;

    // First blocker: the nearest normal segment, or the second limited one.
    let block = null, firstLimited = null, secondLimited = null;
    for (const w of active) {
      const u = w.at(m);
      if (!w.limited) { if (!block || u < block.at(m)) block = w; continue; }
      if (!firstLimited || u < firstLimited.at(m)) { secondLimited = firstLimited; firstLimited = w; }
      else if (!secondLimited || u < secondLimited.at(m)) secondLimited = w;
    }
    if (secondLimited && (!block || secondLimited.at(m) < block.at(m))) block = secondLimited;

    const top = block && block.at(m) < exit.at(m) ? block : exit;
    const empty = top.at(m) <= entry.at(m);
    for (const v of [a, b]) {
      const lo = entry.at(v), ex = exit.at(v);
      let hi = empty ? lo : Math.max(lo, top.at(v));
      hi = Math.min(Math.max(hi, lo + sliver), Math.max(lo, ex));
      lower.push([lo, v]);
      upper.push([hi, v]);
    }
  }

  // Lower chain forwards, upper chain backwards, back to sun space.
  const ring = [...lower, ...upper.reverse()].map(([u, v]) => [u * dx + v * nx, u * dy + v * ny]);

  // Drop repeated and collinear points.
  const pts = [];
  for (const p of ring) {
    const q = pts[pts.length - 1];
    if (q && Math.abs(q[0] - p[0]) <= EPS && Math.abs(q[1] - p[1]) <= EPS) continue;
    pts.push(p);
  }
  if (pts.length > 1) {
    const f = pts[0], l = pts[pts.length - 1];
    if (Math.abs(f[0] - l[0]) <= EPS && Math.abs(f[1] - l[1]) <= EPS) pts.pop();
  }
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const p = pts[(i + pts.length - 1) % pts.length], q = pts[i], r = pts[(i + 1) % pts.length];
      const cross = (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
      const dot = (q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1]);
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) * Math.hypot(r[0] - q[0], r[1] - q[1]);
      if (Math.abs(cross) <= 1e-9 * len && dot > 0) { pts.splice(i, 1); changed = true; i--; }
    }
  }

  // Positive orientation, like the polygons Foundry builds.
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    area += x1 * y2 - x2 * y1;
  }
  if (area < 0) pts.reverse();
  return pts.flat();
}

/**
 * Convert the edges that should shade the sun into segments for
 * parallelLitPolygon. Prefers the edge set Foundry's own sweep chose for this
 * source (so door states, one-way edges, darkness sources and any module that
 * mutates canvas.edges — Slow Doors included — are already accounted for),
 * falling back to reading the source level's edges directly.
 *
 * @returns {{segments: object[], used: object[], from: "sweep"|"canvas"}}
 *   `used` holds the edge behind each segment (for the debug log).
 */
function collectSegments(shape, angleDeg, levelEdges = canvas.edges) {
  const SENSE = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? {};
  const NONE = SENSE.NONE ?? 0, LIMITED = SENSE.LIMITED ?? 10, DISTANCE = SENSE.DISTANCE ?? 40;
  const rad = Math.toRadians(angleDeg);
  const sx = Math.cos(rad), sy = Math.sin(rad);      // towards the sun

  const toSegment = (edge, checkDirection) => {
    if (!edge?.a || !edge?.b) return null;
    if (/bound/i.test(edge.type ?? "")) return null;   // canvas / scene / sweep boundaries
    const light = edge.light ?? NONE;                  // the edge's light sense
    if (light === NONE || light === DISTANCE) return null;  // a distant sun passes "distance" senses
    if (checkDirection && edge.direction && typeof edge.orientPoint === "function") {
      // One-way edges: skip those facing away from the sun (same test as the sweep).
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
  // In v14 each Level has its own edges; canvas.edges is only the viewed level's.
  const canvasEdges = () => (levelEdges?.values ? [...levelEdges.values()] : []);
  if (sweepEdges && typeof sweepEdges[Symbol.iterator] === "function") {
    const r = pick(sweepEdges, false);
    // An empty sweep set while the canvas has blocking edges means the sweep
    // didn't keep its edges; use the canvas instead.
    if (r.segments.length || !pick(canvasEdges(), false).segments.length) return { ...r, from: "sweep" };
  }
  return { ...pick(canvasEdges(), true), from: "canvas" };
}

/** Debug only: how many of the level's edges would shade the sun at this angle. */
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

/** PointLightSource subclass whose shape Penumbra can replace. Built lazily. */
let SunLightSource = null;

function getSourceClass() {
  if (SunLightSource) return SunLightSource;
  const Base = foundry.canvas.sources.PointLightSource;
  SunLightSource = class SunLightSource extends Base {
    /** Penumbra's own light: Soft Shadows leaves it alone. */
    static penumbraOwn = true;

    /**
     * Let the normal sweep build the shape (its edge set is reused), then
     * replace the polygon according to the "shadow shape" setting.
     */
    _createShapes() {
      super._createShapes();
      state.debugSegments = null;
      if (!this.shape || state.angle === null) return;
      const mode = game.settings.get(MODULE_ID, S("shadowShape"));
      const reason = state.reason;
      state.reason = "other";
      try {
        const t0 = performance.now();
        if (mode === "parallel") {
          const levelEdges = this.level?.edges ?? canvas.edges;
          const { segments, used, from } = collectSegments(this.shape, state.angle, levelEdges);
          state.debugSegments = segments;
          replaceShapePoints(this.shape, parallelLitPolygon(canvas.dimensions.sceneRect, state.angle, segments));
          if (debug) {
            // Compare against canvas.edges so missing edges in the sweep set show up.
            const canvasCount = from === "sweep" ? ` canvas=${collectSegmentsFromCanvasCount(state.angle, levelEdges)}` : "";
            log(`reshape reason=${reason} shape=parallel angle=${state.angle.toFixed(1)} level=${this.level?.id ?? "none"} edges=${from} ${describeEdges(used)}${canvasCount} ms=${(performance.now() - t0).toFixed(1)}`);
          }
        } else {
          if (mode === "strip") replaceShapePoints(this.shape, notchShapePoints(state.angle));
          log(`reshape reason=${reason} shape=${mode} angle=${state.angle.toFixed(1)}`);
        }
      } catch (err) {
        // Keep the swept (point-light) shape rather than breaking the light.
        console.error(`${MODULE_ID} | sun | failed to build the ${mode} sun shape`, err);
      }
    }

    /**
     * Always rebuild the shape when initialized. We only initialize the sun when
     * it moves or when edges changed; in the second case the source data is
     * identical, so Foundry's own change test would skip the rebuild.
     */
    _couldShapesChange() {
      return true;
    }
  };
  return SunLightSource;
}

function sourceData(angle) {
  const cfg = state.config;
  const { x, y } = sunPosition(angle, cfg.distance);
  const radius = coverRadius(x, y);
  const data = {
    x, y,
    // No elevation: since v14.359 Foundry defaults a source's origin to its
    // level's base elevation (absolute). Forcing 0 put the sun below the floor
    // of any level whose base is above 0.
    // Bright to the full radius with no falloff: uniform sunlight.
    bright: radius,
    dim: radius,
    attenuation: 0,
    luminosity: cfg.luminosity,
    color: cfg.color ? foundry.utils.Color.from(cfg.color) : null,
    alpha: cfg.colorAlpha,
    walls: true,
    vision: false,
    disabled: false
  };
  // The sun belongs to the viewed level (design: NOTES.md "Sun").
  const levelId = canvas.level?.id;
  if (levelId) data.level = levelId;
  return data;
}

/** (Re)initialize the source for an angle; `state.angle` is read by _createShapes. */
function initializeSource(src, angle) {
  state.angle = angle;
  src.initialize(sourceData(angle));
}

function createSource() {
  const Cls = getSourceClass();
  const src = new Cls({ object: null, sourceId: SOURCE_ID });
  initializeSource(src, currentAngle(state.config));
  src.add();
  return src;
}

/**
 * After the sun's shape changes outside Foundry's own perception update:
 * - refreshLighting redraws the light meshes from the new shape;
 * - refreshVision is needed too, because what tokens can see depends on which
 *   areas are lit (tested in the spike: without it, vision lags the light).
 * No initialize* flags: our source is already re-initialized by the caller.
 */
function refreshPerception() {
  canvas.perception.update({ refreshLighting: true, refreshVision: true });
}

function rebuild(config) {
  teardown();
  if (!canvas?.ready || !canvas.scene) return;
  state.config = config ?? getConfig();
  if (!state.config.enabled) return;

  try {
    state.reason = "rebuild";
    state.source = createSource();
  } catch (err) {
    console.error(`${MODULE_ID} | sun | failed to create sun light source`, err);
    if (!state.errored) ui.notifications.error(game.i18n.localize("PENUMBRA.Sun.Error"));
    state.errored = true;
    state.source = null;
    return;
  }
  state.lastAngle = state.angle;
  state.lastUpdate = performance.now();
  log(`rebuild scene=${canvas.scene.id} level=${state.source.level?.id ?? "none"} elevation=${state.source.elevation ?? "?"} mode=${state.config.mode} angle=${state.angle.toFixed(1)}`);
  refreshPerception();
  drawOutline();

  if (state.config.mode === "realtime") {
    state.ticker = () => tick(false);
    canvas.app.ticker.add(state.ticker);
  }
}

/** @param {{refresh?: boolean}} [options]  refresh: redraw perception after removing the sun. */
function teardown({ refresh = true } = {}) {
  if (state.ticker) {
    canvas?.app?.ticker?.remove(state.ticker);
    state.ticker = null;
  }
  clearOutline();
  if (state.source) {
    try {
      state.source.destroy();   // also removes it from canvas.effects.lightSources
    } catch (err) {
      console.error(MODULE_ID, err);
      canvas.effects?.lightSources?.delete(SOURCE_ID);
    }
    state.source = null;
    // The sun's light is gone; redraw lighting and vision without it.
    if (refresh && canvas?.ready) refreshPerception();
  }
  state.angle = null;
  state.lastAngle = null;
}

/** Move the sun if it has travelled far enough and enough time has passed. */
function tick(force) {
  if (!state.source || !state.config) return;
  const now = performance.now();
  if (!force && now - state.lastUpdate < game.settings.get(MODULE_ID, S("updateInterval"))) return;

  const angle = currentAngle(state.config);
  const step = game.settings.get(MODULE_ID, S("updateStep"));
  const delta = Math.abs(((angle - state.lastAngle + 540) % 360) - 180);
  if (delta < step) return;

  state.reason = "tick";
  initializeSource(state.source, angle);
  state.lastAngle = angle;
  state.lastUpdate = now;
  refreshPerception();
  drawOutline();
}

/* -------------------------------------------- */
/*  Debug outline                               */
/* -------------------------------------------- */

function clearOutline() {
  if (!state.outline) return;
  state.outline.parent?.removeChild(state.outline);
  state.outline.destroy();
  state.outline = null;
}

/** Draw the sun's current light polygon (and origin) on top of the canvas. */
function drawOutline() {
  clearOutline();
  if (!canvas?.ready || !state.source?.shape) return;
  if (!debug) return;
  const g = new PIXI.Graphics();
  const w = Math.max(2, canvas.dimensions.size / 20);
  g.lineStyle(w, 0xff8800, 1).drawPolygon(state.source.shape.points);
  // Segments the parallel shape used, in blue (limited ones thinner).
  for (const s of state.debugSegments ?? []) {
    g.lineStyle(s.limited ? w : w * 1.5, 0x00d0ff, 1).moveTo(s.ax, s.ay).lineTo(s.bx, s.by);
  }
  g.beginFill(0xff8800, 1).drawCircle(state.source.x, state.source.y, w * 4).endFill();
  g.eventMode = "none";
  canvas.interface.addChild(g);
  state.outline = g;
}

/* -------------------------------------------- */
/*  GM dialog                                   */
/* -------------------------------------------- */

async function openConfig(scene = canvas.scene) {
  if (!scene || configOpen) return;
  configOpen = true;
  try {
    await showConfigDialog(scene);
  } finally {
    configOpen = false;
  }
}

/** Read the config dialog's form into a config object (clock anchors excluded). */
function readForm(form) {
  const f = form.elements;
  return {
    enabled: f.enabled.checked,
    mode: f.mode.value,
    angle: ((Number(f.angle.value) || 0) % 360 + 360) % 360,
    speed: Number(f.speed.value) || 0,
    dayLength: Math.max(0.01, Number(f.dayLength.value) || 24),
    distance: Math.clamp(Number(f.distance.value) || 0, 0, 1),
    color: f.color.value,
    colorAlpha: Math.clamp(Number(f.colorAlpha.value) || 0, 0, 1),
    luminosity: Math.clamp(Number(f.luminosity.value) || 0, -1, 1)
  };
}

/** Anchor a config's clocks to now, so the sun continues from its `angle`. */
function anchored(data) {
  return { ...data, epoch: Date.now(), worldEpoch: game.time.worldTime };
}

/* Live preview: applies dialog edits to this client's sun only (nothing is
 * written), coalesced to at most one update per canvas ticker frame. */
const dialogPreview = { pending: null, config: null };

function schedulePreview(data) {
  dialogPreview.config = anchored(data);
  if (dialogPreview.pending) return;
  dialogPreview.pending = () => {
    dialogPreview.pending = null;
    applyConfig(dialogPreview.config);
  };
  canvas.app.ticker.addOnce(dialogPreview.pending);
}

function cancelPreview() {
  if (dialogPreview.pending) canvas?.app?.ticker?.remove(dialogPreview.pending);
  dialogPreview.pending = null;
  dialogPreview.config = null;
}

/** Apply a config to this client without writing it: move the sun in place if possible. */
function applyConfig(cfg) {
  const prev = state.config;
  const structural = !state.source || !prev || prev.enabled !== cfg.enabled || prev.mode !== cfg.mode;
  if (structural) return rebuild(cfg);
  state.config = cfg;
  state.reason = "preview";
  initializeSource(state.source, currentAngle(cfg));
  state.lastAngle = state.angle;
  state.lastUpdate = performance.now();
  refreshPerception();
  drawOutline();
}

async function showConfigDialog(scene) {
  const cfg = getConfig(scene);
  const liveAngle = Math.round(currentAngle(cfg) * 10) / 10;
  const L = k => game.i18n.localize(`PENUMBRA.Sun.${k}`);
  const opt = (v, k) => `<option value="${v}" ${cfg.mode === v ? "selected" : ""}>${L(k)}</option>`;
  const isLive = scene === canvas.scene;

  const content = `
    <div class="form-group"><label>${L("Enabled")}</label>
      <input type="checkbox" name="enabled" ${cfg.enabled ? "checked" : ""}></div>
    <div class="form-group"><label>${L("Mode")}</label>
      <select name="mode">${opt("manual", "ModeManual")}${opt("realtime", "ModeRealtime")}${opt("worldtime", "ModeWorldtime")}</select></div>
    <div class="form-group"><label>${L("Angle")}</label>
      <div class="form-fields">
        <input type="range" name="angleSlider" value="${liveAngle}" min="0" max="360" step="0.5">
        <input type="number" name="angle" value="${liveAngle}" step="0.1" style="flex: 0 0 5em">
      </div>
      <p class="hint">${L("AngleHint")}</p></div>
    <div class="form-group"><label>${L("Speed")}</label>
      <input type="number" name="speed" value="${cfg.speed}" step="0.1"></div>
    <div class="form-group"><label>${L("DayLength")}</label>
      <input type="number" name="dayLength" value="${cfg.dayLength}" min="0.01" step="0.01"></div>
    <div class="form-group"><label>${L("Distance")}</label>
      <input type="number" name="distance" value="${cfg.distance}" min="0" max="1" step="0.05">
      <p class="hint">${L("DistanceHint")}</p></div>
    <div class="form-group"><label>${L("Color")}</label>
      <input type="color" name="color" value="${cfg.color}"></div>
    <div class="form-group"><label>${L("ColorAlpha")}</label>
      <input type="number" name="colorAlpha" value="${cfg.colorAlpha}" min="0" max="1" step="0.05"></div>
    <div class="form-group"><label>${L("Luminosity")}</label>
      <input type="number" name="luminosity" value="${cfg.luminosity}" min="-1" max="1" step="0.05"></div>
    ${isLive ? `<p class="hint">${L("PreviewHint")}</p>` : ""}`;

  /** Wire live preview into the rendered dialog. */
  const render = (event, dialog) => {
    if (!isLive) return;
    const root = dialog?.element ?? dialog;
    const form = root?.querySelector?.("form") ?? root;
    if (!form?.elements) return;
    const onEdit = ev => {
      const f = form.elements;
      // Keep the slider and the number box in step.
      if (ev.target === f.angleSlider) f.angle.value = f.angleSlider.value;
      else if (ev.target === f.angle) f.angleSlider.value = ((Number(f.angle.value) || 0) % 360 + 360) % 360;
      schedulePreview(readForm(form));
    };
    form.addEventListener("input", onEdit);
    form.addEventListener("change", onEdit);
  };

  const DialogV2 = foundry.applications.api.DialogV2;
  let data = null;
  try {
    data = await DialogV2.prompt({
      window: { title: L("Title"), icon: "fa-solid fa-sun" },
      content,
      rejectClose: false,
      render,
      ok: {
        label: game.i18n.localize("Save"),
        callback: (event, button) => readForm(button.form)
      }
    });
  } finally {
    cancelPreview();
  }

  if (!data) {
    // Closed without saving: drop the preview and go back to the saved sun.
    if (isLive) rebuild();
    return;
  }
  // Saving triggers updateScene → rebuild on every client, including this one.
  await writeConfig(scene, anchored(data));
}

/* -------------------------------------------- */
/*  API                                         */
/* -------------------------------------------- */

/** The feature's API: game.modules.get("penumbra").api.sun. */
export function ready() {
  return {
    /** Open the GM config dialog for the current scene. */
    openConfig,
    /** Current sun angle on this client. */
    getAngle: () => (state.config ? currentAngle(state.config) : null),
    /** The live sun light source on this client (for debugging). */
    getSource: () => state.source,
    /** Merge a partial config into the scene flags (GM only: writes a document). */
    async setConfig(partial, scene = canvas.scene) {
      if (!game.user.isGM) {
        console.warn(`${MODULE_ID} | sun | setConfig is GM only`);
        return;
      }
      const cfg = { ...getConfig(scene), ...partial };
      if ("angle" in partial || "mode" in partial) {
        cfg.epoch = Date.now();
        cfg.worldEpoch = game.time.worldTime;
      } else {
        // Keep the sun where it is when only other fields change.
        cfg.angle = currentAngle(getConfig(scene));
        cfg.epoch = Date.now();
        cfg.worldEpoch = game.time.worldTime;
      }
      return writeConfig(scene, cfg);
    }
  };
}
