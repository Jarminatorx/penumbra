/**
 * Gobos: an image the light shines through (a stained-glass window, a window's
 * panes, leaves), multiplied into the light where it lands.
 *
 * flags.penumbra.gobo = {
 *   image: "none" | "stained" | "window" | "leaves" | "custom",
 *   path:  a custom image (any web image Foundry can load; downsized to GOBO_MAX),
 *   scale: grid squares one copy of the image covers (directional lights),
 *   zoom:  the image's size across a spotlight's pool (1 fills it; 2 twice as big, cropped),
 *   tile:  a spotlight's image repeats past its frame (directional lights always repeat),
 *   blur:  0–1, out of focus (a few taps in the shader, plus a blurrier mip level),
 *   gain:  brightness of the light coming through (0–4: past 1 it washes towards white, all white at 4),
 *   strength: 0–1 (0 no effect, 1 the image's full colour),
 *   projection: point lights: "around" (a lantern: the image wrapped round the light, `copies` times) |
 *               "flat" (an overhead lamp through a grille: the image `scale` squares wide, repeating, centred on it),
 *   copies: round the light (point lights, around),
 *   spin:  degrees per second (turns the image: round the light, or the frame round its middle),
 *   drift: grid squares per second the image slides (driftAngle: towards, degrees; round the light: outwards),
 * }
 *
 * - Directional light: the image repeats over the scene, its copies `scale`
 *   squares wide, stretched along the light's direction as the light gets
 *   lower (a window's pattern lengthens with a low light). The light only
 *   reaches the floor through openings, so each patch of light shows it.
 * - Spotlight: one image across the pool (a slide in a projector), turned and
 *   stretched with the beam; outside the image, dark.
 * - Point light: round it (a lantern, `copies` times round, plain right at the
 *   bulb) or flat (repeating, centred on it). Its shaders get the gobo here
 *   (installPointGobos), as Spot and Directional do in their own classes.
 * - Spin and drift: every client moves the image from its own clock (no
 *   updates while it moves), one uniform write per moving light per frame.
 *   Drift needs a repeating image (a single slide stays put).
 * - Built-ins are drawn at start-up in a canvas (seamless, the same on every
 *   client): no image files to ship or load.
 *
 * Shader side: projection.js (injectGobo); this file only picks the texture
 * and the map.
 */
import { MODULE_ID, lightKind, wrapPath } from "./shared.js";
import { projMap, goboShaderFor, setGoboUniforms } from "./projection.js";

export const GOBO_MAX = 1024;
export const GOBO_DEFAULTS = { image: "none", path: "", scale: 6, zoom: 1, tile: false, blur: 0, gain: 1, strength: 1, projection: "around", copies: 6, spin: 0, drift: 0, driftAngle: 0 };
export const BUILTIN_GOBOS = ["stained", "window", "leaves", "dots"];

/** A light's gobo settings, or null when it has none. */
export function goboConfig(doc) {
  const g = doc?.flags?.[MODULE_ID]?.gobo;
  if (!g || typeof g !== "object") return null;
  const cfg = { ...GOBO_DEFAULTS, ...g };
  if (!cfg.image || cfg.image === "none") return null;
  if (cfg.image === "custom" && !cfg.path) return null;
  cfg.scale = Math.max(0.25, Number(cfg.scale) || GOBO_DEFAULTS.scale);
  cfg.strength = Math.min(1, Math.max(0, Number(cfg.strength ?? 1)));
  cfg.zoom = Math.min(8, Math.max(0.1, Number(cfg.zoom) || 1));
  cfg.tile = cfg.tile === true || cfg.tile === "true";
  cfg.blur = Math.min(1, Math.max(0, Number(cfg.blur) || 0));
  const gain = Number(cfg.gain);
  cfg.gain = Number.isFinite(gain) ? Math.min(4, Math.max(0, gain)) : 1;
  cfg.projection = cfg.projection === "flat" ? "flat" : "around";
  cfg.copies = Math.min(48, Math.max(1, Math.round(Number(cfg.copies) || GOBO_DEFAULTS.copies)));
  cfg.spin = Number(cfg.spin) || 0;
  cfg.drift = Number(cfg.drift) || 0;
  cfg.driftAngle = Number(cfg.driftAngle) || 0;
  if (!(cfg.strength > 0)) return null;
  return cfg;
}

/* -------------------------------------------- */
/*  Built-in images                             */
/* -------------------------------------------- */

/** Small seeded RNG (mulberry32): the same image on every client. */
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A built-in gobo as RGBA pixels (size × size), seamless (it repeats without
 * a join). Exported for tests.
 */
export function builtinPixels(name, size = 256) {
  const px = new Uint8ClampedArray(size * size * 4);
  const put = (i, r, g, b) => { px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; };
  const rand = rng(name.length * 7919 + name.charCodeAt(0));
  if (name === "stained") {
    // Voronoi cells of jewel colours, lead between them; distances wrap round (seamless).
    const palette = [[220, 40, 40], [40, 80, 220], [235, 190, 40], [40, 170, 80], [150, 50, 200], [235, 120, 30], [60, 190, 210]];
    const n = 28, seeds = [];
    for (let i = 0; i < n; i++) {
      const c = palette[Math.floor(rand() * palette.length)];
      const k = 0.8 + 0.25 * rand();
      seeds.push({ x: rand() * size, y: rand() * size, c: c.map(v => Math.min(255, v * k)) });
    }
    const lead = size * 0.012;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let d1 = Infinity, d2 = Infinity, best = null;
      for (const s of seeds) {
        let dx = Math.abs(x - s.x), dy = Math.abs(y - s.y);
        dx = Math.min(dx, size - dx); dy = Math.min(dy, size - dy);
        const d = Math.hypot(dx, dy);
        if (d < d1) { d2 = d1; d1 = d; best = s; } else if (d < d2) d2 = d;
      }
      const i = (y * size + x) * 4;
      // Anti-aliased lead (a pixel's worth of blend): no stair-steps when the image is blown up.
      const glass = Math.min(1, Math.max(0, (d2 - d1 - lead) / 1.5 + 0.5));
      const shade = 0.88 + 0.12 * Math.min(1, (d2 - d1) / (size * 0.08));
      put(i, 18 + (best.c[0] * shade - 18) * glass, 14 + (best.c[1] * shade - 14) * glass, 10 + (best.c[2] * shade - 10) * glass);
    }
  } else if (name === "window") {
    // Four panes and a frame: clear glass, dark wood (a mullion and transom through the middle).
    const bar = Math.round(size * 0.06);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      // Distance (px) into the glass from the nearest bar; blended over a pixel (anti-aliased).
      const cx = x + 0.5, cy = y + 0.5;
      const dEdge = Math.min(cx, size - cx, cy, size - cy) - bar / 2;
      const dMid = Math.min(Math.abs(cx - size / 2), Math.abs(cy - size / 2)) - bar / 2;
      const glass = Math.min(1, Math.max(0, Math.min(dEdge, dMid) + 0.5));
      put((y * size + x) * 4, 10 + 245 * glass, 10 + 242 * glass, 10 + 230 * glass);
    }
  } else if (name === "leaves") {
    // Dappled light through a canopy: soft bright gaps in dark leaf cover (wrapping blobs).
    const blobs = [];
    for (let i = 0; i < 160; i++) {
      // Irregular gaps: clusters of overlapping, stretched blobs.
      const cx = rand() * size, cy = rand() * size;
      for (let k = 0; k < 3; k++) blobs.push({ x: cx + (rand() - 0.5) * size * 0.06, y: cy + (rand() - 0.5) * size * 0.06, r: size * (0.012 + 0.035 * rand() * rand()), sx: 0.6 + 0.8 * rand() });
    }
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let v = 0;
      for (const b of blobs) {
        let dx = Math.abs(x - b.x), dy = Math.abs(y - b.y);
        dx = Math.min(dx, size - dx); dy = Math.min(dy, size - dy);
        const t = 1 - Math.hypot(dx * b.sx, dy / b.sx) / b.r;
        if (t > 0) v = Math.max(v, Math.min(1, t * 3));
      }
      const l = 0.18 + 0.82 * v;
      put((y * size + x) * 4, 255 * l, 250 * l, 225 * l);
    }
  } else if (name === "dots") {
    // A mirror ball's reflections: small soft bright spots on black, a few tinted (wrapping).
    for (let i = 0; i < px.length; i += 4) put(i, 0, 0, 0);
    const spots = [];
    for (let i = 0; i < 90; i++) {
      const t = rand();
      spots.push({ x: rand() * size, y: rand() * size, r: size * (0.008 + 0.012 * rand()), c: t < 0.7 ? [255, 255, 255] : t < 0.8 ? [255, 120, 200] : t < 0.9 ? [120, 200, 255] : [255, 230, 120] });
    }
    for (const sp of spots) {
      const R = Math.ceil(sp.r * 1.6);
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const v = Math.max(0, 1 - Math.hypot(dx, dy) / (sp.r * 1.6));
        if (!(v > 0)) continue;
        const x = ((Math.round(sp.x) + dx) % size + size) % size, y = ((Math.round(sp.y) + dy) % size + size) % size;
        const i = (y * size + x) * 4, k = Math.min(1, v * 1.8);
        put(i, Math.max(px[i], sp.c[0] * k), Math.max(px[i + 1], sp.c[1] * k), Math.max(px[i + 2], sp.c[2] * k));
      }
    }
  } else {
    for (let i = 0; i < px.length; i += 4) put(i, 255, 255, 255);
  }
  return px;
}

/* -------------------------------------------- */
/*  Textures                                    */
/* -------------------------------------------- */

const textures = new Map();   // key → { texture, loading }

/**
 * Repeating, with mipmaps (Blur reads a blurrier level; also no shimmer when the image is small on screen), or
 * without (round a point light: the angle's seam would pick the blurriest level along a line).
 */
function repeat(texture, mip = true) {
  const base = texture?.baseTexture;
  if (base) { base.wrapMode = PIXI.WRAP_MODES.REPEAT; base.mipmap = mip ? (PIXI.MIPMAP_MODES?.ON ?? 1) : (PIXI.MIPMAP_MODES?.OFF ?? 0); base.update?.(); }
  return texture;
}
/** Its own texture of the same pixels (a separate base texture: mipmaps are per base texture). */
function twin(texture, mip) {
  const src = texture?.baseTexture?.resource?.source;
  if (!src || !PIXI.BaseTexture) return texture;
  return repeat(new PIXI.Texture(new PIXI.BaseTexture(src)), mip);
}
/** The nearest power of two (mipmaps and repeat on any GPU). */
const pow2 = v => 2 ** Math.max(0, Math.round(Math.log2(Math.max(1, v))));

function canvasTexture(draw, w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"));
  return repeat(PIXI.Texture.from(c));
}

/** Once an image has loaded: lighting again, so lights pick it up. */
function refreshLights() {
  try { canvas?.perception?.update?.({ initializeLighting: true }); } catch { /* no canvas */ }
}

async function loadCustom(path) {
  const loader = foundry?.canvas?.loadTexture ?? globalThis.loadTexture;
  let tex = loader ? await loader(path) : await PIXI.Assets.load(path);
  const src = tex?.baseTexture?.resource?.source;
  const w = tex?.width ?? 0, h = tex?.height ?? 0;
  if (!tex || !(w > 0)) throw new Error(`could not load ${path}`);
  // Downsized past GOBO_MAX (a gobo is soft light; a huge image costs memory for nothing). Our own copy either way,
  // so its wrap mode doesn't change Foundry's cached texture.
  const k = Math.min(1, GOBO_MAX / Math.max(w, h));
  // Power-of-two sides (mipmaps for Blur; a slight stretch of a light pattern doesn't show).
  const W = Math.min(GOBO_MAX, pow2(w * k)), H = Math.min(GOBO_MAX, pow2(h * k));
  if (src) return canvasTexture(ctx => ctx.drawImage(src, 0, 0, W, H), W, H);
  return repeat(tex);
}

/* -------------------------------------------- */
/*  Average colour (Bounce)                     */
/* -------------------------------------------- */

const averages = new Map();   // texture key → [r, g, b] (0–1)

/** The mean colour of RGBA pixels (sampled on a coarse grid: cheap). */
export function meanColour(px, w, h, step = 4) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const i = (y * w + x) * 4;
    r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
  }
  return n ? [r / n / 255, g / n / 255, b / n / 255] : [1, 1, 1];
}

/**
 * The colour a gobo gives a light's bounce: the image's mean hue (its brightest
 * channel scaled to 1, so the bounce isn't dimmed twice), by Strength. Light
 * through stained glass bounces off the floor in a mix of its colours. White
 * while a custom image loads.
 */
export function goboTint(doc) {
  const cfg = goboConfig(doc);
  if (!cfg) return [1, 1, 1];
  goboTexture(cfg);
  const mean = averages.get(cfg.image === "custom" ? `custom:${cfg.path}` : cfg.image);
  if (!mean) return [1, 1, 1];
  const top = Math.max(...mean, 1e-6);
  return mean.map(v => 1 + (v / top - 1) * cfg.strength);
}

/** The texture for a gobo config, or null while it loads (lights refresh when it arrives). mip false: no mipmaps. */
export function goboTexture(cfg, mip = true) {
  if (!cfg || !globalThis.PIXI) return null;
  const key = cfg.image === "custom" ? `custom:${cfg.path}` : cfg.image;
  const known = textures.get(key);
  if (known && !mip) return known.texture ? (known.flat ??= twin(known.texture, false)) : null;
  if (known) return known.texture;
  if (!mip) { goboTexture(cfg, true); return textures.get(key)?.texture ? goboTexture(cfg, false) : null; }
  if (BUILTIN_GOBOS.includes(cfg.image)) {
    // Sharp-edged ones at 512 (less blocky blown up); the soft leaves are fine at 256.
    const size = cfg.image === "leaves" ? 256 : 512, px = builtinPixels(cfg.image, size);
    const texture = canvasTexture(ctx => ctx.putImageData(new ImageData(px, size, size), 0, 0), size, size);
    textures.set(key, { texture });
    averages.set(key, meanColour(px, size, size));
    return texture;
  }
  if (cfg.image === "custom") {
    const entry = { texture: null, loading: true };
    textures.set(key, entry);
    loadCustom(cfg.path).then(t => {
      entry.texture = t; entry.loading = false;
      try {
        // Its mean colour, from a 32 × 32 copy.
        const src = t?.baseTexture?.resource?.source;
        if (src) {
          const c = document.createElement("canvas"); c.width = c.height = 32;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(src, 0, 0, 32, 32);
          averages.set(key, meanColour(ctx.getImageData(0, 0, 32, 32).data, 32, 32, 1));
        }
      } catch { /* a tainted image: no tint */ }
      refreshLights();
    })
      .catch(err => {
        entry.loading = false;
        console.error(`${MODULE_ID} | gobo | couldn't load ${cfg.path}`, err);
        ui?.notifications?.warn?.(game.i18n.format("PENUMBRA.Gobo.LoadError", { path: cfg.path }));
      });
  }
  return null;
}

/* -------------------------------------------- */
/*  Placement                                   */
/* -------------------------------------------- */

/**
 * A directional light's gobo frame: centred on the scene, one copy `scale`
 * squares across, stretched along the light's direction by 1 / sin(altitude)
 * (at most ×3) – a window's pattern lengthens as the light gets lower.
 */
export function directionalGoboFrame(doc, dir) {
  const cfg = goboConfig(doc);
  const g = canvas?.dimensions?.size ?? 100, r = canvas?.dimensions?.sceneRect ?? { x: 0, y: 0, width: 0, height: 0 };
  const t = (Number(dir?.toLight) || 0) * Math.PI / 180;
  const alt = Math.min(90, Math.max(1, Number(dir?.altitude) || 45)) * Math.PI / 180;
  const stretch = Math.min(3, 1 / Math.sin(alt));
  const half = (cfg?.scale ?? GOBO_DEFAULTS.scale) * g / 2;
  return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, ux: Math.cos(t), uy: Math.sin(t), a: half * stretch, b: half };
}

/**
 * Uniform values for a light's gobo: `L` the light's square (x, y, r: what its
 * vUvs spans), `frame` where one copy of the image goes (projection.js frame:
 * centre, axis, half extents), `tile` repeat it or not. `source`: the light
 * source, so a spinning / drifting image is moved each frame (animate).
 */
export function goboValues(doc, L, frame, { tile = false, source = null } = {}) {
  const cfg = goboConfig(doc);
  if (!cfg || !frame) { if (source) animated.delete(source); return { pnGoboOn: 0 }; }
  const texture = goboTexture(cfg);
  if (!texture) return { pnGoboOn: 0 };
  const tiled = tile || cfg.tile;
  const m = projMap(L, frame);
  if (source) {
    if (cfg.spin || (cfg.drift && tiled)) animated.set(source, { cfg, L, frame, tiled, polar: false });
    else animated.delete(source);
  }
  return { pnGoboOn: cfg.strength, pnGobo: texture, pnGoboA: m.pnProjA, pnGoboB: m.pnProjB, pnGoboTile: tiled ? 1 : 0,
    pnGoboFx: new Float32Array([cfg.blur, cfg.gain]), pnGoboMode: 0 };
}

/** A point light's gobo: round it (a lantern) or flat (centred on it, repeating). */
export function pointGoboValues(doc, source) {
  const cfg = goboConfig(doc);
  const r = source?.radius || source?.data?.dim || 1;
  const L = { x: source?.data?.x ?? doc.x, y: source?.data?.y ?? doc.y, r };
  if (!cfg) { animated.delete(source); return { pnGoboOn: 0 }; }
  if (cfg.projection === "flat") {
    const half = cfg.scale * (canvas?.dimensions?.size ?? 100) / 2;
    return goboValues(doc, L, { cx: L.x, cy: L.y, ux: 1, uy: 0, a: half, b: half }, { tile: true, source });
  }
  const texture = goboTexture(cfg, false);
  if (!texture) return { pnGoboOn: 0 };
  // One image height from the bulb to the light's edge.
  const polar = new Float32Array([cfg.copies, 1]);
  if (cfg.spin || cfg.drift) animated.set(source, { cfg, L, polar: true });
  else animated.delete(source);
  return { pnGoboOn: cfg.strength, pnGobo: texture, pnGoboTile: 1, pnGoboFx: new Float32Array([cfg.blur, cfg.gain]),
    pnGoboMode: 1, pnGoboPolar: polar, pnGoboMove: new Float32Array(polarMove(cfg, L, nowSeconds())) };
}

/* -------------------------------------------- */
/*  Spin and drift                              */
/* -------------------------------------------- */

/** Moving gobos: light source → what moves it. */
const animated = new Map();
const nowSeconds = () => Date.now() / 1000;

/** Round the light: [spin in copies' widths, drift outwards in image heights], each wrapped to 0–1. */
function polarMove(cfg, L, t) {
  const turn = ((cfg.spin * t / 360) * cfg.copies) % 1;
  const out = ((cfg.drift * (canvas?.dimensions?.size ?? 100) * t) / Math.max(1, L.r)) % 1;
  return [turn, out];
}

/**
 * A frame turned by spin and slid by drift at time t (seconds): the frame's
 * axes turn round its middle; the slide (world px) is wrapped to one copy of
 * the image along each axis, so numbers stay small.
 */
export function movedFrame(frame, cfg, t, tiled = true, grid = canvas?.dimensions?.size ?? 100) {
  const ang = (cfg.spin || 0) * t * Math.PI / 180;
  const c = Math.cos(ang), s = Math.sin(ang);
  const ux = frame.ux * c - frame.uy * s, uy = frame.ux * s + frame.uy * c;
  let cx = frame.cx, cy = frame.cy;
  if (tiled && cfg.drift) {
    const d = cfg.drift * grid * t, da = (cfg.driftAngle || 0) * Math.PI / 180;
    const dx = Math.cos(da) * d, dy = Math.sin(da) * d;
    const vx = -uy, vy = ux;
    const along = ((dx * ux + dy * uy) % (2 * frame.a)), across = ((dx * vx + dy * vy) % (2 * frame.b));
    cx += along * ux + across * vx; cy += along * uy + across * vy;
  }
  return { ...frame, ux, uy, cx, cy };
}

/** Each frame: move the moving gobos (their light's layer shaders). */
function animate() {
  if (!animated.size) return;
  const t = nowSeconds();
  for (const [src, a] of animated) {
    if (!src || src.destroyed || !src.layers) { animated.delete(src); continue; }
    let v;
    if (a.polar) v = { pnGoboMove: polarMove(a.cfg, a.L, t) };
    else { const m = projMap(a.L, movedFrame(a.frame, a.cfg, t, a.tiled)); v = { pnGoboA: m.pnProjA, pnGoboB: m.pnProjB }; }
    for (const layer of Object.values(src.layers)) {
      const u = (layer?.shader ?? layer?.mesh?.shader)?.uniforms;
      if (!u || !("pnGoboOn" in u) || !(u.pnGoboOn > 0)) continue;
      for (const [k, val] of Object.entries(v)) { if (u[k] instanceof Float32Array) u[k].set(val); else u[k] = new Float32Array(val); }
    }
  }
}

/* -------------------------------------------- */
/*  Point lights                                */
/* -------------------------------------------- */

const isPointLight = src => {
  const doc = src?.object?.document;
  return doc?.documentName === "AmbientLight" && lightKind(doc) === "point";
};

/**
 * Point lights' shaders get the gobo (off unless the light has one: one
 * uniform test per pixel), and their uniforms from pointGoboValues. Spot and
 * Directional set their own (their classes inject it already). Also starts
 * the spin / drift ticker.
 */
export function installPointGobos() {
  const P = "foundry.canvas.sources.PointLightSource.prototype";
  wrapPath(`${P}._configureShaders`, function (wrapped, ...args) {
    const shaders = wrapped(...args);
    for (const k of Object.keys(shaders ?? {})) shaders[k] = goboShaderFor(shaders[k]);
    return shaders;
  });
  // v14 creates layer shaders when it draws the meshes: make sure each can take a gobo.
  wrapPath(`${P}._drawMesh`, function (wrapped, layerId, ...args) {
    const mesh = wrapped(layerId, ...args);
    try {
      const sh = mesh?.shader;
      if (sh?.uniforms && !("pnGoboOn" in sh.uniforms)) {
        const Cls = goboShaderFor(sh.constructor);
        if (Cls !== sh.constructor && typeof Cls.create === "function") {
          const ns = Cls.create();
          for (const [k, v] of Object.entries(sh.uniforms)) if (k in ns.uniforms) ns.uniforms[k] = v;
          mesh.shader = ns;
          const layer = typeof layerId === "string" ? this.layers?.[layerId] : null;
          if (layer && "shader" in layer) layer.shader = ns;
        }
      }
      if (isPointLight(this) && mesh?.shader?.uniforms) setGoboUniforms(mesh.shader.uniforms, pointGoboValues(this.object.document, this));
    } catch (err) { console.error(`${MODULE_ID} | gobo | point light mesh`, err); }
    return mesh;
  });
  wrapPath(`${P}._updateCommonUniforms`, function (wrapped, shader, ...args) {
    const out = wrapped(shader, ...args);
    try { if (isPointLight(this) && shader?.uniforms && "pnGoboOn" in shader.uniforms) setGoboUniforms(shader.uniforms, pointGoboValues(this.object.document, this)); }
    catch (err) { console.error(`${MODULE_ID} | gobo | point light uniforms`, err); }
    return out;
  });
  // Flag changes don't re-initialize a light on their own.
  Hooks.on("updateAmbientLight", (doc, changes) => {
    if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.gobo`) || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.-=gobo`)) doc.object?.initializeLightSource?.();
  });
  Hooks.on("canvasTearDown", () => animated.clear());
  const ticker = globalThis.PIXI?.Ticker?.shared;
  ticker?.add?.(animate);
}

/** A spotlight's pool frame scaled by its gobo's Zoom (2: the image twice as big, cropped by the pool). */
export function zoomFrame(doc, frame) {
  const cfg = goboConfig(doc);
  if (!frame || !cfg || cfg.zoom === 1) return frame;
  return { ...frame, a: frame.a * cfg.zoom, b: frame.b * cfg.zoom };
}

/* -------------------------------------------- */
/*  Light sheet                                 */
/* -------------------------------------------- */

const L = k => game.i18n.localize(`PENUMBRA.Gobo.${k}`);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * The Gobo section (point lights, spotlights and directional lights). Fields are named after
 * the flags, so the sheet previews and saves them like its own.
 * @param {object} ui  light-config's section helpers (row, select, range)
 */
export function buildSheetSection(doc, ui, kind) {
  const g = { ...GOBO_DEFAULTS, ...(doc.flags?.[MODULE_ID]?.gobo ?? {}) };
  const name = k => `flags.${MODULE_ID}.gobo.${k}`;
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-gobo";
  fieldset.dataset.pnKey = "pn:gobo";
  const choices = [["none", L("None")], ["stained", L("Stained")], ["window", L("Window")], ["leaves", L("Leaves")], ["dots", L("Dots")], ["custom", L("Custom")]];
  const pathControl = `<div class="pn-gobo-path" style="display:flex;gap:4px;align-items:center;width:100%">
    <input type="text" name="${name("path")}" value="${esc(g.path)}" placeholder="${esc(L("PathPlaceholder"))}" style="flex:1">
    <button type="button" class="pn-gobo-browse" data-tooltip="${esc(L("Browse"))}" style="flex:0 0 auto;width:28px"><i class="fas fa-file-import"></i></button></div>`;
  const point = kind === "point";
  // Scale: directional and flat point lights in squares per copy; a spotlight's across its pool.
  const scaleRow = kind === "spot" ? ui.row(L("Scale"), L("ZoomHint"), ui.range(name("zoom"), g.zoom, 0.25, 4, 0.05, "×"))
    : ui.row(L("Scale"), L("ScaleHint"), ui.range(name("scale"), g.scale, 1, 40, 0.5, L("ScaleUnit")), { cls: point ? "pn-gobo-flat" : "" });
  fieldset.innerHTML = `<legend><i class="fas fa-shapes pn-icon"></i>${L("Section")}</legend>
    <div class="pn-grid">
      ${ui.row(L("Image"), L("ImageHint"), ui.select(name("image"), g.image, choices))}
      ${ui.row(L("Path"), L("PathHint"), pathControl, { cls: "pn-gobo-custom" })}
      ${point ? ui.row(L("Projection"), L("ProjectionHint"), ui.select(name("projection"), g.projection === "flat" ? "flat" : "around", [["around", L("Around")], ["flat", L("Flat")]])) : ""}
      ${point ? ui.row(L("Copies"), L("CopiesHint"), ui.range(name("copies"), g.copies, 1, 24, 1, "×"), { cls: "pn-gobo-around" }) : ""}
      ${scaleRow}
      ${kind === "spot" ? ui.row(L("Tile"), L("TileHint"), `<input type="checkbox" name="${name("tile")}" ${g.tile === true || g.tile === "true" ? "checked" : ""}>`) : ""}
      ${ui.row(L("Spin"), L("SpinHint"), ui.range(name("spin"), g.spin, -180, 180, 1, "°/s"))}
      ${ui.row(L("Drift"), L("DriftHint"), ui.range(name("drift"), g.drift, 0, 4, 0.05, L("DriftUnit")), { cls: "pn-gobo-drift" })}
      ${ui.row(L("DriftAngle"), L("DriftAngleHint"), ui.range(name("driftAngle"), g.driftAngle, 0, 360, 5, "°"), { cls: "pn-gobo-drift-angle" })}
      ${ui.row(L("Blur"), L("BlurHint"), ui.range(name("blur"), g.blur, 0, 1, 0.05))}
      ${ui.row(L("Brightness"), L("BrightnessHint"), ui.range(name("gain"), g.gain, 0, 4, 0.05))}
      ${ui.row(L("Strength"), L("StrengthHint"), ui.range(name("strength"), g.strength, 0, 1, 0.05))}
    </div>`;
  const image = fieldset.querySelector(`[name="${name("image")}"]`);
  const path = fieldset.querySelector(`[name="${name("path")}"]`);
  const projection = fieldset.querySelector(`[name="${name("projection")}"]`);
  const tile = fieldset.querySelector(`[name="${name("tile")}"]`);
  const sync = () => {
    fieldset.querySelector(".pn-gobo-custom")?.classList.toggle("pn-na", image.value !== "custom");
    for (const el of fieldset.querySelectorAll(".pn-grid > :not(:first-child)")) if (!el.classList.contains("pn-gobo-custom")) el.classList.toggle("pn-na", image.value === "none");
    if (image.value === "none") return;
    const around = point && projection?.value !== "flat";
    fieldset.querySelector(".pn-gobo-around")?.classList.toggle("pn-na", !around);
    fieldset.querySelector(".pn-gobo-flat")?.classList.toggle("pn-na", around);
    // Drift slides a repeating image (a single slide stays put); round a lamp it runs outwards (no direction).
    const repeats = kind !== "spot" || !!tile?.checked;
    fieldset.querySelector(".pn-gobo-drift")?.classList.toggle("pn-na", !repeats);
    fieldset.querySelector(".pn-gobo-drift-angle")?.classList.toggle("pn-na", !repeats || around);
  };
  projection?.addEventListener("change", sync);
  tile?.addEventListener("change", sync);
  image.addEventListener("change", sync);
  sync();
  fieldset.querySelector(".pn-gobo-browse")?.addEventListener("click", () => {
    const FP = foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) return;
    new FP({
      type: "image", current: path.value,
      callback: p => {
        path.value = p;
        if (image.value !== "custom") { image.value = "custom"; image.dispatchEvent(new Event("change", { bubbles: true })); }
        path.dispatchEvent(new Event("input", { bubbles: true }));
        path.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }).browse?.(path.value);
  });
  return fieldset;
}
