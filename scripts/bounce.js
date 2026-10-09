/**
 * Penumbra – Bounce (experimental): sunlight coming in through a window lifts
 * the room it lands in.
 *
 * For each directional light with Bounce on (flags.penumbra.bounce), on the
 * level being viewed:
 * - its lit area (the parallel shape Directional builds, source._penumbraLit)
 *   and the walls that let light through but not people (windows) or are open
 *   doors give the openings the sun comes in by;
 * - the room behind each one is Foundry's own movement sweep from just inside
 *   it (windows stop it, open doors don't), kept only if it closes (outdoors
 *   reaches the sweep's limit);
 * - lit share of the room × floor brightness × Strength = the lift; the
 *   floor's colour under the sun patch (sampled from the scene background) tints it
 *   (bounce-geometry.js planBounce);
 * - each room gets one client-side light source: centred on the sun patch,
 *   reaching the whole room, clipped to it, flat, scaled down to the lift in
 *   its shaders, and softened by Soft Shadows with a bulb the size of the patch
 *   (so it fades round corners instead of stopping on a line). It's a real
 *   light source, so it counts for vision.
 * Rebuilt (throttled) when the light re-initializes (moves, orbits, sheet
 * edits), walls change or the canvas is drawn; nothing per frame otherwise.
 *
 * Settings: bounce.enabled (world master toggle, off by default while
 * experimental), bounce.debug (client: log, draw rooms and patches).
 * Doesn't import other features: reads Directional's data off the source.
 */

import { MODULE_ID, makeLogger, readFlag, flagField, wrapPath, lightKind, softHooks, visualized } from "./shared.js";
import * as geo from "./bounce-geometry.js";

const FEATURE = "bounce";
const FLAG_KEY = "bounce";
const S = k => `${FEATURE}.${k}`;
const L = k => game.i18n.localize(`PENUMBRA.Bounce.${k}`);

/** How far a room may reach from its window (grid squares) before it counts as outdoors. */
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

const BOUNCE_GLSL = "\nuniform float bounceLift;\n";

/** Declare bounceLift before main() and scale the output by it at the end of main(). */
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
  let out = "gl_FragColor";
  if (!src.includes("gl_FragColor")) {
    const m = src.match(/out\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(\w+)\s*;/);
    if (!m) return null;
    out = m[1];
  }
  return `${src.slice(0, mainIdx)}${BOUNCE_GLSL}${src.slice(mainIdx, close)}\n  ${out} *= bounceLift;\n${src.slice(close)}`;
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
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), bounceLift: 0 }; }
        }
        : class extends Base {
          static penumbraBounce = true;
          static fragmentShader = frag;
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), bounceLift: 0 }; }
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

function setLift(src, shaders) {
  const lift = src._penumbraBounce?.lift ?? 0;
  const list = shaders ?? Object.values(src.layers ?? {}).map(l => l?.shader ?? l?.mesh?.shader).filter(Boolean);
  for (const s of list) if (s?.uniforms && "bounceLift" in s.uniforms) s.uniforms.bounceLift = lift;
}

/* -------------------------------------------- */
/*  The bounce light source                     */
/* -------------------------------------------- */

const BOUNCE_POTENTIAL = {
  key: "bounce",
  glsl: `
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
     * Soft Shadows' shadow overlay: a bounce light "would give" only its lift
     * (not a full light), so where it reaches, the sun's shadow overlay is
     * lifted by the same share as the lighting, no more.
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

    /** Foundry's sweep from the patch, clipped to the room; then soft shadows (if on). */
    _createShapes() {
      super._createShapes();
      const room = this._penumbraBounce?.room;
      if (this.shape?.points && room) {
        const clipped = geo.largest(geo.intersect(this.shape.points, room, globalThis.ClipperLib));
        replaceShapePoints(this.shape, clipped ?? [this.x, this.y, this.x + 0.5, this.y, this.x, this.y + 0.5]);
      }
      softHooks.finishShapes?.(this);
    }

    /** Soft Shadows: lit area and detection stop at the room too. */
    _penumbraClipShape(flat) {
      const room = this._penumbraBounce?.room;
      if (!room) return flat;
      return geo.largest(geo.intersect(flat, room, globalThis.ClipperLib)) ?? flat;
    }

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

function replaceShapePoints(shape, points) {
  shape.points = points;
  if ("_isPositive" in shape) shape._isPositive = undefined;
  if ("bounds" in shape) shape.bounds = shape.getBounds();
}

/* -------------------------------------------- */
/*  Floor colour                                */
/* -------------------------------------------- */

const floor = { src: null, loading: null, data: null, w: 0, h: 0 };

function backgroundSrc() {
  return canvas.level?.background?.src ?? canvas.scene?.background?.src ?? null;
}

/** Load the scene's background into a small pixel buffer (once per image). */
function loadFloor() {
  const src = backgroundSrc();
  if (!src) { floor.src = null; floor.data = null; return; }
  if (floor.src === src && (floor.data || floor.loading)) return;
  floor.src = src; floor.data = null;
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
      } catch (err) { log(`floor image unreadable: ${err.message}`); }
      floor.loading = null;
      schedule();
      resolve();
    };
    img.onerror = () => { log(`floor image failed to load: ${src}`); floor.loading = null; resolve(); };
    img.src = src;
  });
}

/** Average floor colour [r, g, b] (0–1) over a flat polygon (null if unknown). */
function floorAt(patch) {
  if (!floor.data) return null;
  const r = canvas.dimensions.sceneRect;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < patch.length; i += 2) {
    x0 = Math.min(x0, patch[i]); x1 = Math.max(x1, patch[i]); y0 = Math.min(y0, patch[i + 1]); y1 = Math.max(y1, patch[i + 1]);
  }
  const sum = [0, 0, 0];
  let n = 0;
  const N = 8;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = x0 + (i + 0.5) / N * (x1 - x0), y = y0 + (j + 0.5) / N * (y1 - y0);
    if (!geo.pointInPolygon(patch, x, y)) continue;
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

const state = { sources: new Map(), plans: [], timer: null, last: 0, gfx: null };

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

/** Walls the sun may come in through, on the level being viewed: windows and open doors. */
function openingSegments() {
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S, D = CONST.WALL_DOOR_TYPES, DS = CONST.WALL_DOOR_STATES;
  const out = [];
  for (const wall of canvas.walls?.placeables ?? []) {
    const d = wall.document;
    if (typeof d.includedInLevel === "function" && canvas.level && !d.includedInLevel(canvas.level)) continue;
    const door = (d.door ?? D.NONE) !== D.NONE;
    const window = !door && d.light === S.NONE && d.move !== M.NONE;
    const openDoor = door && d.ds === DS.OPEN;
    if (!window && !openDoor) continue;
    const [ax, ay, bx, by] = d.c;
    out.push({ ax, ay, bx, by, id: d.id });
  }
  return out;
}

function roomFrom(p, radius) {
  const Backend = CONFIG.Canvas.polygonBackends?.move;
  if (!Backend) return null;
  const poly = Backend.create({ x: p.x, y: p.y }, { type: "move", radius });
  return poly?.points ? [...poly.points] : null;
}

function clearSources() {
  for (const src of state.sources.values()) {
    try { src.destroy(); } catch (err) { console.error(MODULE_ID, err); }
    canvas.effects?.lightSources?.delete?.(src.sourceId);
  }
  state.sources.clear();
}

function rebuild() {
  clearSources();
  state.plans = [];
  if (!canvas?.ready || !canvas.lighting) { drawDebug(); return; }
  loadFloor();
  const g = canvas.dimensions.size;
  const radius = ROOM_REACH * g;
  const openings = openingSegments();
  for (const light of canvas.lighting.placeables ?? []) {
    const doc = light.document;
    if (lightKind(doc) !== "directional" || doc.hidden) continue;
    const cfg = bounceFlags(doc);
    if (!cfg.on) continue;
    const src = light.lightSource, dir = light._penumbraDir;
    const lit = src?._penumbraLit;
    if (!src || src.active === false || !lit?.length || !dir) { log(`light=${light.id} no lit area yet`); continue; }
    const t = dir.toLight * Math.PI / 180;
    const travel = { x: -Math.cos(t), y: -Math.sin(t) };
    const t0 = performance.now();
    const plan = geo.planBounce({
      lit, travel, openings, radius, Clipper: globalThis.ClipperLib,
      roomFrom: p => roomFrom(p, radius), floorAt,
      cfg: { strength: Number(cfg.strength) || 0, tint: cfg.tint }, lightColor: colorOf(doc)
    });
    state.plans.push({ light: light.id, plan });
    log(`light=${light.id} openings=${openings.length} rooms=${plan.length} ${plan.map(b => `lift=${b.lift.toFixed(3)} sun=${(100 * b.litArea / b.roomArea).toFixed(0)}%`).join(" ")} ms=${(performance.now() - t0).toFixed(1)}`);
    plan.forEach((b, i) => addSource(light, b, i));
  }
  canvas.perception.update({ refreshLighting: true, refreshVision: true });
  drawDebug();
}

function addSource(light, b, i) {
  const Cls = getSourceClass();
  const sourceId = `${MODULE_ID}.bounce.${light.id}.${i}`;
  const src = new Cls({ sourceId });
  src._penumbraBounce = b;
  const r = Math.max(b.radius + canvas.dimensions.size / 2, 1);
  src.initialize({
    x: b.origin.x, y: b.origin.y, elevation: Number(light.lightSource?.data?.elevation) || 0,
    bright: r, dim: r, attenuation: 0, angle: 360, rotation: 0,
    color: toHex(b.tint), alpha: 0.5, luminosity: 0.5,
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
    for (const b of plan) {
      gx.lineStyle(w, 0x00d0ff, 0.9).drawPolygon(b.room);
      gx.lineStyle(w, 0xffe600, 0.9).beginFill(toHex(b.tint), 0.25).drawPolygon(b.patch).endFill();
      gx.lineStyle(0).beginFill(0xffffff, 0.9).drawCircle(b.origin.x, b.origin.y, w * 2).endFill();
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
      ${ui.row(L("Tint"), L("TintHint"), ui.select(name("tint"), f.tint, [["floor", L("TintFloor")], ["light", L("TintLight")]]))}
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
    if (!this.isPreview && lightKind(this.document) === "directional") schedule();
    return out;
  }, path => console.error(`${MODULE_ID} | bounce | can't patch ${path}: not found`));
  Hooks.on("canvasReady", () => { floor.src = null; schedule(); });
  Hooks.on("canvasTearDown", () => { clearTimeout(state.timer); state.timer = null; clearSources(); state.plans = []; drawDebug(); });
  for (const h of ["createWall", "updateWall", "deleteWall", "deleteAmbientLight"]) Hooks.on(h, () => schedule());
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
    /** What was built: per light, its rooms with lift, sun share, tint and the windows it came in by. */
    diagnose: () => {
      const out = state.plans.map(({ light, plan }) => ({
        light, rooms: plan.map(b => ({
          lift: +b.lift.toFixed(3), sunShare: +(b.litArea / b.roomArea).toFixed(3), albedo: +b.albedo.toFixed(2),
          tint: `#${toHex(b.tint).toString(16).padStart(6, "0")}`, floor: b.floor ? `#${toHex(b.floor).toString(16).padStart(6, "0")}` : null,
          origin: [Math.round(b.origin.x), Math.round(b.origin.y)], openings: b.openings
        }))
      }));
      const report = { sources: state.sources.size, floor: { src: floor.src, sampled: !!floor.data }, shaderFailures: { ...shaderFailures }, lights: out };
      console.log(`${MODULE_ID} | bounce`, report);
      return report;
    },
    _test: { injectLift, planBounce: geo.planBounce, state }
  };
}
