/**
 * Gobos: an image the light shines through (a stained-glass window, a window's
 * panes, leaves), multiplied into the light where it lands.
 *
 * flags.penumbra.gobo = {
 *   image: "none" | "stained" | "window" | "leaves" | "dots" | "grid" | "custom",
 *   path:  a custom image (any web image Foundry can load; downsized to GOBO_MAX),
 *   scaleX, scaleY: Scale (0.50.26, kit rows.placement): a spotlight's image × its pool (1 fills it); other lights'
 *          grid squares one copy covers (6 by default). Negative flips it. Blank: the old Size (`zoom` for a
 *          spotlight, `scale` for the others), read in their place, so older lights and presets look the same.
 *   fit:   "stretch" (the image stretched to its frame) | "fit" (its own shape, inside the frame) | "cover" (its own
 *          shape, covering the frame): only a custom image that isn't square looks different,
 *   tile:  "off" | "repeat" | "mirror" (kit fx.js; directional and Omni always tile: their Off reads as Repeat),
 *   blur:  0–1, out of focus: a box blur baked into the image (up to 30% of its width), not taps per pixel,
 *   gain:  Brightness of the image (0–4: past 1 it washes towards white, all white at 4),
 *   strength: 0–1, how much of the gobo applies at all (0 none, whatever the Brightness; 1 the image as it is),
 *   projection: point lights: "omni" (the image round the light, `copies` times; was "around") |
 *               "flat" (an overhead lamp through a grille: the image `scale` squares wide, repeating, centred on it),
 *   copies: round the light (Omni),
 *   spin:  degrees per second (turns the image: round the light, or the frame round its middle),
 *   drift: grid squares per second the image slides along itself (driftAngle: towards, degrees; Omni: outwards),
 * }
 * The light's Saturation and Contrast (Advanced Options) are baked into the image too.
 *
 * - Directional light: the image repeats over the scene, its copies `scale`
 *   squares wide, stretched along the light's direction as the light gets
 *   lower (a window's pattern lengthens with a low light), turning round the
 *   light's arrow. The light only reaches the floor through openings, so each
 *   patch of light shows it.
 * - Spotlight: one image across the pool (a slide in a projector), turned and
 *   stretched with the beam; outside the image, dark.
 * - Point light: Omni (round it, `copies` times, stretched towards the edge as
 *   light thrown from its height; its mean colour right at the bulb) or flat
 *   (repeating, centred on it). Its shaders get the gobo here
 *   (installPointGobos), as Spot and Directional do in their own classes.
 * - Spin and drift: every client moves the image from its own clock (no
 *   updates while it moves), one uniform write per moving light per frame.
 *   Drift needs a repeating image (a single slide stays put).
 * - Built-ins are drawn at start-up in a canvas (seamless, the same on every
 *   client): no image files to ship or load. Each light gets a prepared copy
 *   (blurred, saturation, contrast), made once on the CPU and shared by every
 *   light with the same settings: one texture read per pixel in the shader.
 *
 * Shader side: projection.js (injectGobo); this file only picks the texture
 * and the map.
 */
import { MODULE_ID, lightKind, wrapPath, softHooks, applyFilterLevel } from "./shared.js";
import { projMap, goboShaderFor, setGoboUniforms } from "./projection.js";
import * as fx from "../kit/fx.js";
import { kit } from "./panel.js";
import { goboPreview, setPanelRows } from "./gobo-preview.js";

/** The preview card's definition (made on first use), guarded: a sheet without it still works. */
const previewApi = () => { try { return goboPreview(); } catch (err) { console.error(`${MODULE_ID} | gobo preview`, err); return null; } };
// The preview window's side panel: the Gobo tab's rows for the light it follows (the sheet's values).
setPanelRows(ctl => {
  const doc = ctl?.doc, kind = lightKind(doc);
  const r = goboRows(kit.ui, kind === "target" ? "spot" : kind, { ...(doc?.flags?.[MODULE_ID]?.gobo ?? {}) });
  // 0.50.30: the sheet's own layout: Image (with Blur, Brightness, Strength), Placement, Motion.
  return `${r.imageSub}${kit.ui.sub("pn:gobo:place", L("Placement"), r.place, { cls: "pn-gobo-place" })}${r.motion}`;
});

export const GOBO_MAX = 1024;
export const GOBO_DEFAULTS = { image: "none", path: "", scale: 6, zoom: 1, scaleX: null, scaleY: null, fit: "stretch", tile: false, blur: 0, gain: 1, strength: 1, projection: "omni", copies: 6, spin: 0, drift: 0, driftAngle: 0, offsetX: 0, offsetY: 0, rotation: 0 };
export const BUILTIN_GOBOS = ["stained", "window", "leaves", "dots", "grid"];
/** A Flat point light's image at Scale 1, in grid squares (0.50.28, kit 1.10.0: the user's "Scale 1 = today's 8"). */
export const FLAT_SQUARES = 8;
/** Tile Off (0.50.30): half the width of the image's soft edge (centred on it), × the blur's radius. */
export const EDGE_BAND = 1;

/**
 * A gobo's Tile on this kind of light: directional lights and Omni always tile (Off reads as Repeat); a Flat point
 * light always did until 0.50.26, so one never set to Off (no string saved) still repeats; a spotlight as saved.
 */
export function tileFor(g, kind) {
  const t = fx.tileOf(g?.tile);
  if (kind === "directional" || (kind === "point" && g?.projection !== "flat")) return t === "off" ? "repeat" : t;
  if (kind === "point" && typeof g?.tile !== "string") return "repeat";
  return t;
}

/**
 * Scale X / Y as the light shows them (0.50.26): each the field's value, else the old Size (a spotlight's `zoom`,
 * × its pool; the others' `scale`, squares per copy). Kept off 0 (its sign flips the image).
 */
export function scaleOf(g, kind) {
  const spot = kind === "spot" || kind === "target";
  // A Flat point light (0.50.28, kit 1.10.0): Scale 1 = FLAT_SQUARES squares (its default); an older one's `scale`
  // (squares) is read in those units. Directional lights keep squares.
  const flat = kind === "point" && g?.projection === "flat";
  const lo = spot ? 0.05 : flat ? 0.25 / FLAT_SQUARES : 0.25, hi = spot ? 8 : flat ? 80 / FLAT_SQUARES : 80;
  const old = spot ? Math.min(8, Math.max(0.1, Number(g?.zoom) || 1))
    : flat ? (g?.scale != null && Number(g.scale) > 0 ? Math.max(0.25, Number(g.scale)) / FLAT_SQUARES : 1)
    : Math.max(0.25, Number(g?.scale) || GOBO_DEFAULTS.scale);
  const one = v => {
    const n = v === null || v === undefined || v === "" ? NaN : Number(v);
    if (!Number.isFinite(n) || n === 0) return old;
    return Math.sign(n) * Math.min(hi, Math.max(lo, Math.abs(n)));
  };
  return { scaleX: one(g?.scaleX), scaleY: one(g?.scaleY) };
}

/**
 * Half extents of one copy of the image in a frame `a` × `b` (half lengths), by Fit and the image's own shape
 * (w / h), then Scale X / Y. Stretch: the frame's own shape.
 */
export function fittedHalves(a, b, cfg, aspect = 1) {
  let x = a, y = b;
  const ar = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  if (cfg?.fit === "fit" || cfg?.fit === "cover") {
    const wide = a / b > ar;   // the frame is wider than the image
    if ((cfg.fit === "fit") === wide) x = b * ar; else y = a / ar;
  }
  return { a: x * (cfg?.scaleX ?? 1), b: y * (cfg?.scaleY ?? 1) };
}

/** A gobo image's shape (width / height): 1 for the built-ins and while a custom image loads. */
export function imageAspect(cfg) {
  if (!cfg || cfg.image !== "custom") return 1;
  try {
    const ar = textures.get(`custom:${cfg.path}`)?.aspect;
    return ar > 0 && Number.isFinite(ar) ? ar : 1;
  } catch { return 1; }
}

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
  cfg.blur = Math.min(1, Math.max(0, Number(cfg.blur) || 0));
  const gain = Number(cfg.gain);
  cfg.gain = Number.isFinite(gain) ? Math.min(4, Math.max(0, gain)) : 1;
  cfg.projection = cfg.projection === "flat" ? "flat" : "omni";
  cfg.copies = Math.min(48, Math.max(1, Math.round(Number(cfg.copies) || GOBO_DEFAULTS.copies)));
  // Motion (0.50.25, kit fx.js): Pulse, Spin, Drift (+ Direction), Swirl, Ripple and Tile (off / repeat / mirror),
  // clamped to fx.js's ranges. Directional lights and point lights always repeat: their Off reads as Repeat.
  // 0.50.26: a Flat point light may have Tile off (one image, untiled); Omni's copies always go round.
  const look = fx.fxLook({ ...g, tile: tileFor(g, lightKind(doc)) });
  cfg.fx = look;
  cfg.tile = look.tile;
  cfg.spin = look.spin; cfg.drift = look.drift; cfg.driftAngle = look.driftAngle;
  // Placement (0.50.23): Offset X / Y in shares of one image (1 = a whole image's width / height), Rotation in degrees.
  const off = v => Math.min(4, Math.max(-4, Number(v) || 0));
  cfg.offsetX = off(cfg.offsetX); cfg.offsetY = off(cfg.offsetY);
  cfg.rotation = ((Number(cfg.rotation) || 0) % 360 + 540) % 360 - 180;
  // Scale X / Y (0.50.26): blank reads the old Size (a spotlight's `zoom`, the others' `scale`).
  Object.assign(cfg, scaleOf(g, lightKind(doc)));
  cfg.fit = ["fit", "cover"].includes(cfg.fit) ? cfg.fit : "stretch";
  // The light's own Saturation and Contrast (Advanced Options) apply to the image too.
  const adj = v => Math.min(1, Math.max(-1, Number(v) || 0));
  cfg.saturation = adj(doc?.config?.saturation);
  cfg.contrast = adj(doc?.config?.contrast);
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
    const half = size / 2;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      // Squared distances (0.50.30: at 1024 px, square roots only for the nearest two).
      let q1 = Infinity, q2 = Infinity, best = null;
      for (let k = 0; k < n; k++) {
        const s = seeds[k];
        let dx = x > s.x ? x - s.x : s.x - x, dy = y > s.y ? y - s.y : s.y - y;
        if (dx > half) dx = size - dx;
        if (dy > half) dy = size - dy;
        const q = dx * dx + dy * dy;
        if (q < q1) { q2 = q1; q1 = q; best = s; } else if (q < q2) q2 = q;
      }
      const d1 = Math.sqrt(q1), d2 = Math.sqrt(q2);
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
  } else if (name === "grid") {
    // A test card for lining gobos up: 8 × 8 cells numbered 1–64 from the top left, each column its own
    // hue, darker to lighter down the rows, dark lines between (wrapping, so copies join).
    const cells = 8, cs = size / cells, ds = Math.max(1, Math.floor(cs / 20));
    const ink = new Uint8Array(size * size);   // 0 none, 1 outline, 2 digit
    for (let n = 1; n <= cells * cells; n++) {
      const col = (n - 1) % cells, row = Math.floor((n - 1) / cells);
      const text = String(n), w = text.length * 5 * ds + (text.length - 1) * ds, h = 7 * ds;
      const ox = Math.round(col * cs + (cs - w) / 2), oy = Math.round(row * cs + (cs - h) / 2);
      [...text].forEach((ch, k) => {
        const rows = DIGITS[ch];
        for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) {
          if (rows[y][x] !== "1") continue;
          for (let yy = 0; yy < ds; yy++) for (let xx = 0; xx < ds; xx++) {
            const px0 = ox + k * 6 * ds + x * ds + xx, py0 = oy + y * ds + yy;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const X = px0 + dx, Y = py0 + dy;
              if (X < 0 || Y < 0 || X >= size || Y >= size) continue;
              const j = Y * size + X;
              ink[j] = Math.max(ink[j], dx === 0 && dy === 0 ? 2 : 1);
            }
          }
        }
      });
    }
    const line = Math.max(1, Math.round(cs / 32));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4, col = Math.floor(x / cs), row = Math.floor(y / cs);
      const fx = x - col * cs, fy = y - row * cs;
      const edge = fx < line || fy < line;
      let [r, g, b] = hslRgb(col / cells, 0.7, 0.3 + 0.35 * row / (cells - 1));
      if (edge) [r, g, b] = [20, 20, 20];
      const k = ink[y * size + x];
      if (k === 2) [r, g, b] = [255, 255, 255];
      else if (k === 1) [r, g, b] = [15, 15, 15];
      put(i, r, g, b);
    }
  } else {
    for (let i = 0; i < px.length; i += 4) put(i, 255, 255, 255);
  }
  return px;
}

/** 5 × 7 digits for the grid test card. */
const DIGITS = {
  0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  6: ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  9: ["01110", "10001", "10001", "01111", "00001", "00010", "01100"]
};

/** HSL (0–1 each) to RGB (0–255). */
function hslRgb(h, s, l) {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const ch = t => {
    t = ((t % 1) + 1) % 1;
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255);
  };
  return [ch(h + 1 / 3), ch(h), ch(h - 1 / 3)];
}

/* -------------------------------------------- */
/*  Preparing an image: blur, saturation, contrast */
/* -------------------------------------------- */

/**
 * Blur 0–1 as a box radius, a share of the image's width (up to 30%). 0.50.30: 0 is no blur at all (was a 0.15% touch,
 * which softened every image: the built-ins are drawn smooth already, and mipmaps smooth a small one).
 */
export const blurFraction = blur => 0.3 * Math.max(0, Math.min(1, Number(blur) || 0)) ** 1.6;

/**
 * An image's pixels prepared for a light: Saturation and Contrast (as Foundry's,
 * -1–1), then a box blur (two passes, so it reads smooth) of `frac` of its
 * width, wrapping round (a repeating image) or, for a single slide, with its own
 * edge colours carried on past the edge (0.50.30; was into black, which left a dark
 * rim inside the edge: the shader fades the edge itself). A big blur needs no detail: it's done on a smaller copy (at most
 * 256, or 128 px), which also keeps it quick. Returns { px, w, h, mean }.
 * Exported for tests.
 */
export function preparePixels(src, w, h, { frac = 0, wrap = true, saturation = 0, contrast = 0 } = {}) {
  // A smaller copy for big blurs (whole-texel factors: the sizes are powers of two).
  const side = Math.max(w, h), want = frac >= 0.04 ? 128 : frac >= 0.012 ? 256 : side;
  const f = Math.max(1, Math.floor(side / Math.max(1, want)));
  const W = Math.max(1, Math.floor(w / f)), H = Math.max(1, Math.floor(h / f));
  const c = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0;
    for (let yy = 0; yy < f; yy++) for (let xx = 0; xx < f; xx++) {
      const i = ((y * f + yy) * w + x * f + xx) * 4;
      r += src[i]; g += src[i + 1]; b += src[i + 2];
    }
    const k = 1 / (255 * f * f), o = (y * W + x) * 3;
    let R = r * k, G = g * k, B = b * k;
    if (saturation || contrast) {
      const l = 0.2126 * R + 0.7152 * G + 0.0722 * B, sat = 1 + saturation, con = 1 + contrast;
      R = (l + (R - l) * sat - 0.5) * con + 0.5; G = (l + (G - l) * sat - 0.5) * con + 0.5; B = (l + (B - l) * sat - 0.5) * con + 0.5;
    }
    c[o] = Math.min(1, Math.max(0, R)); c[o + 1] = Math.min(1, Math.max(0, G)); c[o + 2] = Math.min(1, Math.max(0, B));
  }
  // Two box passes per axis (a box of radius r twice is close to a smooth bell); 0.75 r each ≈ one box of r.
  const rx = Math.round(frac * W * 0.75), ry = Math.round(frac * H * 0.75);
  for (let pass = 0; pass < 2; pass++) {
    if (rx > 0) boxPass(c, W, H, rx, wrap, true);
    if (ry > 0) boxPass(c, W, H, ry, wrap, false);
  }
  const px = new Uint8ClampedArray(W * H * 4);
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0, j = 0; i < c.length; i += 3, j += 4) {
    px[j] = c[i] * 255; px[j + 1] = c[i + 1] * 255; px[j + 2] = c[i + 2] * 255; px[j + 3] = 255;
    mr += c[i]; mg += c[i + 1]; mb += c[i + 2];
  }
  const n = W * H;
  return { px, w: W, h: H, mean: [mr / n, mg / n, mb / n] };
}

/** One box-blur pass along rows (horizontal) or columns, radius r texels: running sums, wrapping or held at the edge. */
function boxPass(c, W, H, r, wrap, horizontal) {
  const len = horizontal ? W : H, lines = horizontal ? H : W, span = 2 * r + 1;
  const line = new Float32Array(len * 3);
  for (let l = 0; l < lines; l++) {
    const at = k => (horizontal ? (l * W + k) : (k * W + l)) * 3;
    for (let k = 0; k < len; k++) { const o = at(k); line[k * 3] = c[o]; line[k * 3 + 1] = c[o + 1]; line[k * 3 + 2] = c[o + 2]; }
    const get = (k, ch) => {
      if (k < 0 || k >= len) k = wrap ? ((k % len) + len) % len : Math.min(len - 1, Math.max(0, k));
      return line[k * 3 + ch];
    };
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += get(k, ch);
      for (let k = 0; k < len; k++) {
        c[at(k) + ch] = sum / span;
        sum += get(k + r + 1, ch) - get(k - r, ch);
      }
    }
  }
}

/* -------------------------------------------- */
/*  Textures                                    */
/* -------------------------------------------- */

/** The images themselves: key ("stained", "custom:<path>") → { texture, px, w, h, loading }. */
const textures = new Map();
/** Prepared copies: key (image + blur + saturation + contrast + mipmaps + wrap) → { texture, mean, used }. */
const prepared = new Map();
/** Which prepared copy each light source shows (copies in use are never freed). */
const inUse = new Map();
/** Prepared copies kept before the least recently used ones not in use are freed. */
const PREPARED_MAX = 24;

/**
 * Repeating, with mipmaps (no shimmer when the image is small on screen), or
 * without (round a point light: the angle's seam would pick the blurriest level along a line).
 */
function repeat(texture, mip = true, mirror = false, clamp = false) {
  const base = texture?.baseTexture;
  // Mirror tile (0.50.25): the texture's own mirrored wrap (seamless, and no mipmap seam a fract() in the shader would leave).
  // 0.50.30: a single slide (Tile Off) clamps at its edge (a wrapping one blended the far side into its edge: a dark
  // line round it); anisotropic filtering, so a slide thrown at a slant stays sharp across it.
  if (base) {
    const W = PIXI.WRAP_MODES;
    base.wrapMode = clamp ? W.CLAMP : mirror ? (W.MIRRORED_REPEAT ?? W.REPEAT) : W.REPEAT;
    base.mipmap = mip ? (PIXI.MIPMAP_MODES?.ON ?? 1) : (PIXI.MIPMAP_MODES?.OFF ?? 0);
    if (mip && "anisotropicLevel" in base) base.anisotropicLevel = 8;
    base.update?.();
  }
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

function canvasTexture(draw, w, h, mip = true, mirror = false, clamp = false) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"));
  return repeat(PIXI.Texture.from(c), mip, mirror, clamp);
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
  // so its wrap mode doesn't change Foundry's cached texture. Power-of-two sides (mipmaps; a slight stretch of a
  // light pattern doesn't show).
  const k = Math.min(1, GOBO_MAX / Math.max(w, h));
  const W = Math.min(GOBO_MAX, pow2(w * k)), H = Math.min(GOBO_MAX, pow2(h * k));
  if (!src) return { texture: repeat(tex), px: null, w, h, aspect: w / h };
  let px = null;
  const texture = canvasTexture(ctx => {
    ctx.drawImage(src, 0, 0, W, H);
    // Its pixels, to prepare copies from (a tainted image can't be read: it's shown as it is).
    try { px = ctx.getImageData(0, 0, W, H).data; } catch { px = null; }
  }, W, H);
  // Its own shape (Fit, 0.50.26): the copy is stretched to powers of two.
  return { texture, px, w: W, h: H, aspect: w / h };
}

/** The image entry for a gobo config (built-ins at once; a custom image starts loading). */
function imageOf(cfg) {
  const key = cfg.image === "custom" ? `custom:${cfg.path}` : cfg.image;
  const known = textures.get(key);
  if (known) return known;
  if (BUILTIN_GOBOS.includes(cfg.image)) {
    const size = builtinSize(cfg.image), px = builtinPixels(cfg.image, size);
    const texture = canvasTexture(ctx => ctx.putImageData(new ImageData(px, size, size), 0, 0), size, size);
    const entry = { texture, px, w: size, h: size };
    textures.set(key, entry);
    averages.set(key, meanColour(px, size, size));
    return entry;
  }
  if (cfg.image !== "custom") return null;
  const entry = { texture: null, px: null, loading: true };
  textures.set(key, entry);
  loadCustom(cfg.path).then(got => {
    Object.assign(entry, got, { loading: false });
    try {
      // Its mean colour, from a 32 × 32 copy.
      const src = got.texture?.baseTexture?.resource?.source;
      if (src) {
        const c = document.createElement("canvas"); c.width = c.height = 32;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(src, 0, 0, 32, 32);
        averages.set(key, meanColour(ctx.getImageData(0, 0, 32, 32).data, 32, 32, 1));
      }
    } catch { /* a tainted image: no tint */ }
    refreshLights();
  }).catch(err => {
    entry.loading = false;
    console.error(`${MODULE_ID} | gobo | couldn't load ${cfg.path}`, err);
    ui?.notifications?.warn?.(game.i18n.format("PENUMBRA.Gobo.LoadError", { path: cfg.path }));
  });
  return entry;
}

/** A built-in's size: sharp-edged ones at 1024 (0.50.30: crisp blown up over a spotlight's pool); the soft leaves at 256. */
export const builtinSize = name => (name === "leaves" ? 256 : 1024);

/** A gobo's image pixels ({ px, w, h }; null while a custom image loads, px null when it can't be read): the preview card. */
const builtinPx = new Map();
export function goboPixels(cfg) {
  if (!cfg) return null;
  // Built-ins straight from their pixels (no texture needed for the card).
  if (BUILTIN_GOBOS.includes(cfg.image)) {
    const size = builtinSize(cfg.image);
    if (!builtinPx.has(cfg.image)) builtinPx.set(cfg.image, { px: builtinPixels(cfg.image, size), w: size, h: size });
    return builtinPx.get(cfg.image);
  }
  const img = imageOf(cfg);
  return img && !img.loading ? img : null;
}

/** Free the least recently used prepared copies past PREPARED_MAX that no light shows. */
function prune() {
  if (prepared.size <= PREPARED_MAX) return;
  for (const [src] of inUse) if (!src || src.destroyed) inUse.delete(src);
  const shown = new Set([...inUse.values()].flat());
  const old = [...prepared].filter(([k]) => !shown.has(k)).sort((a, b) => a[1].used - b[1].used);
  for (const [k, e] of old.slice(0, prepared.size - PREPARED_MAX)) {
    prepared.delete(k);
    try { e.texture?.destroy?.(true); } catch { /* already gone */ }
  }
}

/**
 * The texture a light shows for a gobo config, or null while it loads (lights
 * refresh when it arrives): the image prepared with the config's Blur,
 * Saturation and Contrast (shared by every light with the same settings).
 * mip false: no mipmaps (Omni); slide: blurred into black at its edges (a
 * single slide), else round them. `source`: the light showing it (kept while shown).
 */
export function goboTexture(cfg, mip = true, { slide = false, source = null, soften = 0, slot = 0 } = {}) {
  return preparedOf(cfg, mip, slide, source, soften, slot)?.texture ?? null;
}

/*
 * The bulb's blur (0.38): a light with a big bulb (Soft Shadows' Bulb Size, or a directional light's angular size)
 * casts a softer pattern, as it casts softer shadows. A share of the blur its shadows get, over the image's size
 * on the floor, is added to the gobo's own Blur (in quadrature, as two blurs add). Directional lights: their
 * shadow's soft edge DIRECTIONAL_DEPTH squares from what casts it (a window a couple of squares up).
 * Lamps and spotlights (0.39): sharper near the light, softer towards its edge, as a shadow's penumbra widens with
 * distance. Two images (BULB_BLUR_NEAR at the light, BULB_BLUR_FAR at its edge), mixed by distance in the shader.
 * Directional light is parallel, so it keeps one (BULB_BLUR).
 */
export const BULB_BLUR = 0.35;
export const BULB_BLUR_NEAR = 0.2;
export const BULB_BLUR_FAR = 0.6;
export const DIRECTIONAL_DEPTH = 3;
/** The gobo a little brighter near the light (0.39): × (1 + this) at the bulb, fading out by half the radius. */
export const GOBO_NEAR_GAIN = 0.4;

/**
 * How much of the image the bulb blurs (a share of its width, as blurFraction), for an image `spanPx` across on
 * the floor. Stepped (about 18% apart), so a slider or a breath doesn't prepare a new image every step. 0 when the
 * light's shadows aren't soft.
 */
export function bulbSoften(bulb, spanPx, grid = canvas?.dimensions?.size ?? 100, share = BULB_BLUR) {
  if (!bulb || !(spanPx > 0)) return 0;
  const width = bulb.deg != null ? 2 * DIRECTIONAL_DEPTH * grid * Math.tan(Math.min(80, Math.max(0, bulb.deg)) * Math.PI / 180) : 2 * Math.max(0, bulb.px || 0);
  const f = share * width / spanPx;
  if (!(f >= 0.002)) return 0;
  return Math.min(0.3, Math.exp(Math.round(Math.log(f) * 6) / 6));
}
const softenOf = (source, spanPx, share = BULB_BLUR) => { try { return bulbSoften(softHooks.bulbOf?.(source), spanPx, undefined, share); } catch { return 0; } };

/*
 * A lamp's gobo and its bulb (0.50.34, the user: "the core in focus, blurry to the edges", no new controls). As a
 * real pattern in front of a bulb: sharp where the light falls straight down (under the lamp), softer further out,
 * by how much further the light travels there than straight down. The blur's width d out from under the lamp:
 *   bulb diameter × (√(h² + d²) ÷ h − 1)   (h: the lamp's height above its floor)
 * 0 under the lamp, about 0.4 × the bulb one height out, 1.2 × two heights out. Faked with two images, sharp (only
 * the gobo's own Blur) and blurred as at the light's edge, crossfaded along that same curve (pnGoboFarK, R ÷ h).
 * A lamp with no height counts as GOBO_MIN_HEIGHT squares up. (0.39–0.50.33: both images blurred, 0.2 and 0.6 of the
 * bulb, mixed straight by distance: the middle was soft too.)
 */
export const GOBO_MIN_HEIGHT = 1;
/** How much of that width the image's box blur takes (the box blur reads wider than a penumbra of the same width). */
export const GOBO_BULB_SHARE = 0.7;
/**
 * The bulb's blur for a lamp's gobo (0.50.36): [B, k], B the bulb's width over one image's (× GOBO_BULB_SHARE), k the
 * light's radius ÷ its height. The shader blurs each point by B × (√(1 + (k·d)²) − 1) (d: 0–1 of the radius), reading a
 * coarser mipmap. (0.50.34 crossfaded a sharp and one blurred copy: the sharp lines showed through until the blurred
 * one had all but taken over, and every Bulb Size hit the blurred copy's cap: no change with the bulb.)
 */
export function lampBlur(bulb, radiusPx, spanPx, grid = canvas?.dimensions?.size ?? 100) {
  if (!bulb?.px || !(radiusPx > 0) || !(spanPx > 0)) return [0, 0];
  const h = Math.max(bulb.h ?? 0, GOBO_MIN_HEIGHT * grid);
  return [GOBO_BULB_SHARE * 2 * bulb.px / spanPx, radiusPx / h];
}
/** The blur (image widths) at d (0–1 of the radius) for lampBlur's [B, k]: the shader's curve. */
export function lampBlurAt([B, k], d) { return Math.min(0.5, B * (Math.sqrt(1 + (k * d) ** 2) - 1)); }

/** A lamp's image (0.50.36): sharp (only the gobo's own Blur), with mipmaps; the bulb's blur is read from them. */
function nearFar(cfg, mip, slide, source, spanPx, radiusPx) {
  let bulb = null;
  try { bulb = softHooks.bulbOf?.(source); } catch { /* none */ }
  const B = lampBlur(bulb, radiusPx, spanPx);
  const near = preparedOf(cfg, mip || B[0] > 0, slide, source, 0, 0);
  if (source) { const keys = inUse.get(source); if (keys?.length > 1) inUse.set(source, keys.slice(0, 1)); }
  return { near, far: null, k: 0, bulb: B };
}
/** 1 when the near (and far) image's own wrap does what Tile says (0.50.30: read as it is, no seam). */
const hwOf = (nf, tile) => (nf?.near?.wrap === tile && (!nf.far || nf.far.wrap === tile) ? 1 : 0);
/** The near / far uniforms (0.39): the far image, whether to read it, and the brightness lift near the light. */
const nearFarUniforms = (far, nearLift, k = 0, bulb = [0, 0]) => ({ pnGoboFar: far?.texture ?? null, pnGoboFarOn: far?.texture ? 1 : 0, pnGoboNear: nearLift, pnGoboFarK: k, pnGoboBulb: new Float32Array(bulb) });

function preparedOf(cfg, mip, slide, source, soften = 0, slot = 0) {
  if (!cfg || !globalThis.PIXI) return null;
  const img = imageOf(cfg);
  if (!img?.texture) return null;
  // An image that can't be read (another site's) is shown as it is: its texture repeats.
  if (!img.px) return { texture: mip ? img.texture : (img.flat ??= twin(img.texture, false)), mean: averages.get(cfg.image === "custom" ? `custom:${cfg.path}` : cfg.image) ?? [1, 1, 1], wrap: "repeat" };
  // The gobo's own Blur and its bulb's (0.38), added as two blurs add.
  const frac = Math.min(0.3, Math.hypot(blurFraction(cfg.blur), soften || 0));
  const mirror = !slide && cfg.tile === "mirror";
  const key = [cfg.image === "custom" ? `custom:${cfg.path}` : cfg.image, frac.toFixed(4), cfg.saturation || 0, cfg.contrast || 0, mip ? 1 : 0, slide ? 0 : 1, mirror ? "m" : ""].join("|");
  let e = prepared.get(key);
  if (!e) {
    const out = preparePixels(img.px, img.w, img.h, { frac, wrap: !slide, saturation: cfg.saturation, contrast: cfg.contrast });
    // How its own wrap tiles (the shader reads it as it is when that's what Tile says: pnGoboHw).
    const wrap = slide ? "off" : mirror ? "mirror" : "repeat";
    e = { texture: canvasTexture(ctx => ctx.putImageData(new ImageData(out.px, out.w, out.h), 0, 0), out.w, out.h, mip, mirror, slide), mean: out.mean, used: 0, frac, wrap };
    prepared.set(key, e);
  }
  e.used = Date.now();
  // A light can show two images (near and far, 0.39): both kept while it does.
  if (source) { const was = inUse.get(source) ?? []; const keys = [...was]; keys[slot] = key; inUse.set(source, keys); }
  prune();
  return e;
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
  imageOf(cfg);
  const mean = averages.get(cfg.image === "custom" ? `custom:${cfg.path}` : cfg.image);
  if (!mean) return [1, 1, 1];
  const top = Math.max(...mean, 1e-6);
  return mean.map(v => 1 + (v / top - 1) * cfg.strength);
}

/* -------------------------------------------- */
/*  Placement                                   */
/* -------------------------------------------- */

/**
 * A directional light's gobo frame: centred on the light's arrow (spin turns
 * the image round it; the scene's middle if it has no position), one copy
 * `scale` squares across, stretched along the light's direction by
 * 1 / sin(altitude) (at most ×3) – a window's pattern lengthens as the light gets lower.
 */
export function directionalGoboFrame(doc, dir) {
  const cfg = goboConfig(doc);
  const g = canvas?.dimensions?.size ?? 100, r = canvas?.dimensions?.sceneRect ?? { x: 0, y: 0, width: 0, height: 0 };
  const t = (Number(dir?.toLight) || 0) * Math.PI / 180;
  const alt = Math.min(90, Math.max(1, Number(dir?.altitude) || 45)) * Math.PI / 180;
  const stretch = Math.min(3, 1 / Math.sin(alt));
  // One grid square, by Fit and Scale X / Y (0.50.26: Scale X / Y = the old Size in squares).
  const h = cfg ? fittedHalves(g / 2, g / 2, cfg, imageAspect(cfg)) : { a: GOBO_DEFAULTS.scale * g / 2, b: GOBO_DEFAULTS.scale * g / 2 };
  const at = Number.isFinite(doc?.x) && Number.isFinite(doc?.y) ? { x: doc.x, y: doc.y } : { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  return { cx: at.x, cy: at.y, ux: Math.cos(t), uy: Math.sin(t), a: h.a * stretch, b: h.b };
}

/**
 * Where the image is placed in its frame (0.50.23): moved by Offset X / Y (shares of one image, along the frame's
 * own axes: X along `u`, Y across it) and turned by Rotation round its new middle. Spin and Drift then move it from
 * there (motionAt, kit fx.js). Unchanged when all three are 0.
 */
export function placedFrame(frame, cfg) {
  if (!frame || !cfg || (!cfg.offsetX && !cfg.offsetY && !cfg.rotation)) return frame;
  const vx = -frame.uy, vy = frame.ux;
  const cx = frame.cx + cfg.offsetX * 2 * frame.a * frame.ux + cfg.offsetY * 2 * frame.b * vx;
  const cy = frame.cy + cfg.offsetX * 2 * frame.a * frame.uy + cfg.offsetY * 2 * frame.b * vy;
  const r = (cfg.rotation || 0) * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  return { ...frame, cx, cy, ux: frame.ux * c - frame.uy * sn, uy: frame.ux * sn + frame.uy * c };
}

/**
 * Uniform values for a light's gobo: `L` the light's square (x, y, r: what its
 * vUvs spans), `frame` where one copy of the image goes (projection.js frame:
 * centre, axis, half extents), `tile` repeat it or not. `source`: the light
 * source, so a spinning / drifting image is moved each frame (animate).
 */
export function goboValues(doc, L, frame, { tile = false, source = null } = {}) {
  const cfg = goboConfig(doc);
  if (!cfg) { if (source) { animated.delete(source); inUse.delete(source); lastGood.delete(source); } return { pnGoboOn: 0 }; }
  // The light still has a gobo but its frame or image isn't there this time (a step of a drag, an image
  // reloading): keep what it showed (switching it off for a frame was a flicker).
  if (!frame) return keep(source);
  frame = placedFrame(frame, cfg);
  if (tile && cfg.fx.tile === "off") cfg.fx = { ...cfg.fx, tile: "repeat" };
  const tiled = cfg.fx.tile !== "off";
  // The image's size on the floor: the frame's narrower side. A directional light (parallel): one image. A lamp or
  // spotlight: sharper near it, softer towards its edge (two images, mixed by distance), a little brighter near it.
  const span = 2 * Math.min(Math.abs(frame.a), Math.abs(frame.b)) * (frame.k ?? 1);
  const parallel = lightKind(doc) === "directional";
  const tcfg = { ...cfg, tile: cfg.fx.tile };
  // 0.50.30: a spotlight's slide is focused, as a projector's: its bulb doesn't blur it (only Blur does). It blurred
  // more the smaller the pool, so the Penumbra angle changed how sharp the image was.
  const nf = frame.persp ? { near: preparedOf(tcfg, true, !tiled, source, 0, 0), far: null }
    : parallel ? { near: preparedOf(tcfg, true, !tiled, source, softenOf(source, span), 0), far: null } : nearFar(tcfg, true, !tiled, source, span, L?.r);
  if (frame.persp && source) { const keys = inUse.get(source); if (keys?.length > 1) inUse.set(source, keys.slice(0, 1)); }
  const texture = nf.near?.texture ?? null;
  if (!texture) return keep(source);
  const a = { cfg, L, frame, polar: false, id: doc?.id ?? null };
  const moving = fx.fxMoving(cfg.fx);
  if (source) {
    if (moving) animated.set(source, a);
    else animated.delete(source);
  }
  // Tile Off (0.50.30): a soft edge as wide as the image's blur, centred on its edge, so a slide's edge is as soft as
  // its picture.
  const band = tiled ? 0 : EDGE_BAND * Math.max(nf.near?.frac ?? 0, nf.far?.frac ?? 0, blurFraction(cfg.blur));
  const out = { pnGoboOn: cfg.strength, pnGobo: texture, pnGoboTile: tiled ? 1 : 0, pnGoboHw: hwOf(nf, cfg.fx.tile),
    pnGoboFx: new Float32Array([band, cfg.gain]), pnGoboMode: 0, ...nearFarUniforms(nf.far, parallel ? 0 : GOBO_NEAR_GAIN, nf.k ?? 0, nf.bulb), ...motionAt(a, nowSeconds(a.id)) };
  if (source) lastGood.set(source, out);
  return out;
}

/*
 * Motion (0.50.25, kit fx.js): Pulse, Spin and Drift as one map a frame on the CPU, composed with the gobo's own
 * (its frame, placed by Offset and Rotation); Swirl and Ripple per pixel (the warp's uniforms). One copy's size in
 * grid squares, so speeds and Ripple's wavelength read the same on any light.
 */
const gridSize = () => canvas?.dimensions?.size ?? 100;
/** A frame's image map (light square → image) as fx.js's { a, b, c, d, tx, ty }. */
function frameMap(L, frame) {
  const m = projMap(L, frame);
  return { a: m.pnProjA[0], c: m.pnProjA[1], b: m.pnProjA[2], d: m.pnProjA[3], tx: m.pnProjB[0], ty: m.pnProjB[1] };
}
/*
 * A spotlight's slide (0.50.27): the image sits in the beam, square to it, and is thrown onto the floor: nearer the
 * lamp its copies land smaller, further off bigger, as a real projector's. A projective map, light square → slide:
 * the slide's coordinates (σ, the cone's edge at ±1) are the floor point's direction from the lamp across the beam
 * over along it (tan of its angle off the axis, by the cone's). Its frame in σ: the cone's circle, radius 1; `k` is
 * px per σ at the pool's middle (for speeds, blur and the card's drags), `fdir` the floor direction of its X axis.
 */
const UNIT = { x: 0.5, y: 0.5, r: 0.5 };
export function slideFrame(geom, L, k = 1) {
  const A = geom?.frame?.axis, h = geom?.frame?.h, n = geom?.frame?.targetDist;
  if (!A || !(h > 0) || !(n > 0) || !L?.r) return null;
  // The slide's edge (0.50.28, kit 1.10.0): the middle of the beam's soft edge, (inner + outer) / 2 = the cone's edge
  // + half the Penumbra angle, so a negative Penumbra angle shrinks the image as a positive one grows it (it only
  // grew it: `outer` is the cone's edge for any angle below 0). Cone and Penumbra angle scale it about the beam's axis.
  const edge = Number.isFinite(geom.inner) ? (geom.inner + geom.outer) / 2 : geom.outer;
  const tan = Math.tan(Math.min(Math.PI / 2 - 0.01, Math.max(0.005, edge)));
  let fx = A[0], fy = A[1];
  const fl = Math.hypot(fx, fy);
  if (fl < 1e-6) { fx = 1; fy = 0; } else { fx /= fl; fy /= fl; }
  const V = [-fy, fx, 0];
  const U = [A[1] * V[2] - A[2] * V[1], A[2] * V[0] - A[0] * V[2], A[0] * V[1] - A[1] * V[0]];
  const row = (X, div) => [2 * L.r * X[0] / div, 2 * L.r * X[1] / div, (-L.r * X[0] - L.r * X[1] - h * X[2]) / div];
  const persp = { s: row(U, tan * n), t: row(V, tan * n), w: row(A, n), lx: L.x, ly: L.y, h, A, U, V, tan };
  return { cx: 0, cy: 0, ux: 1, uy: 0, a: 1, b: 1, k, fdir: [fx, fy], persp };
}
/** A point on the slide (σ) where it lands on the floor (scene px), or null (it never does: at or past the horizon). */
export function slideToFloor(persp, x, y) {
  const { A, U, V, tan, h, lx, ly } = persp;
  const d = [0, 1, 2].map(i => A[i] + tan * (x * U[i] + y * V[i]));
  if (!(d[2] < -1e-6)) return null;
  const t = h / -d[2];
  return { x: lx + t * d[0], y: ly + t * d[1] };
}

/*
 * Motion clocks (0.50.30). Every motion's place is its speed × time; with one clock since the page loaded, a new
 * speed put the image somewhere else entirely (Spin from 0 to 1°/s turned it half a turn, scrubbing the slider threw
 * it about). Each light keeps a time per motion instead: when that motion's speed changes, its time is rescaled so
 * the image carries on from where it is (from 0, its placed spot, when it starts from or stops at 0). The card keeps
 * its own clocks (its values can differ from the light's while you edit).
 */
const SPEED_OF = { spin: "spin", drift: "drift", pulse: "pulseSpeed", ripple: "rippleSpeed", swirl: "swirlSpeed" };
const clocks = new Map();
/** Each motion's own time for this clock key at t (seconds); no key: t for all. */
export function motionTimes(key, look, t) {
  const out = {};
  let c = key === null || key === undefined ? null : clocks.get(key);
  if (!c && key !== null && key !== undefined) { c = {}; clocks.set(key, c); }
  for (const [m, field] of Object.entries(SPEED_OF)) {
    if (!c) { out[m] = t; continue; }
    const sp = Number(look?.[field]) || 0;
    let e = c[m];
    if (!e) e = c[m] = { s: sp, tau: t, t };   // first seen: the light's own phase, as before
    else {
      const tau = e.tau + (t - e.t);
      e.tau = sp === e.s ? tau : sp && e.s ? e.s * tau / sp : 0;
      e.s = sp; e.t = t;
    }
    out[m] = e.tau;
  }
  return out;
}
/** A move map from fx.js with Pulse, Spin and Drift each at its own time (one call when they're the same). */
function moveMap(look, T, size) {
  if (T.spin === T.drift && T.drift === T.pulse) return fx.fxMove(look, T.spin, size);
  const only = o => ({ ...look, spin: 0, drift: 0, pulse: 0, ...o });
  const P = fx.fxMove(only({ pulse: look.pulse }), T.pulse, size);
  const S = fx.fxMove(only({ spin: look.spin }), T.spin, size);
  const D = fx.fxMove(only({ drift: look.drift }), T.drift, size);
  const m = P.after(S.after(D));
  return { ...m, center: { x: m.a * 0.5 + m.c * 0.5 + m.tx, y: m.b * 0.5 + m.d * 0.5 + m.ty },
    after(n) { return { a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b, c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d, tx: m.a * n.tx + m.c * n.ty + m.tx, ty: m.b * n.tx + m.d * n.ty + m.ty }; } };
}
/** The warp's uniforms (fx.js) with Ripple and Swirl speed each at its own time. */
function warpUniforms(look, T, size, map) {
  const U = fx.fxUniforms(look, T.ripple, size, map);
  const flow = fx.swirlFlow(look, T.swirl);
  U.D = [flow.a, flow.b, flow.mix, flow.on ? 1 : 0];
  return U;
}
/** Omni's core zoom with Drift (0.50.30): doublings per image height drifted out, near the bulb (a fifth of the radius). */
export const coreZoom = (outImages, k) => outImages * (k > 0.01 ? Math.atan(k) / k : 1) / (0.2 * Math.LN2);
/** Omni's core: images per radius laid flat (the shader's pnGoboCore). */
export const coreScale = (copies, k) => Math.sqrt(Math.max(copies, 1) / 1.2566 * (k > 0.01 ? k / Math.atan(k) : 1)) * Math.max(1, (Math.max(copies, 1) / 5) ** 0.44);

/** The uniforms a moving (or still) gobo needs at time t (a.clock ?? a.id: its motion clocks, motionTimes). */
export function motionAt(a, t) {
  const g = gridSize();
  const T = motionTimes(a.clock ?? a.id ?? null, a.cfg.fx, t);
  if (a.polar) {
    const look = a.cfg.fx, r = Math.max(1, a.L.r);
    // Round the light: one copy is the circle's share across and the radius up.
    const size = { w: 2 * Math.PI * r / Math.max(1, a.cfg.copies) / g, h: r / g };
    const turn = (((look.spin * T.spin + (a.cfg.rotation || 0)) / 360) * a.cfg.copies) % Math.max(1, a.cfg.copies);
    const outRaw = (look.drift * g * T.drift) / r;
    const out = outRaw % 1;
    const U = warpUniforms({ ...look, swirl: 0, swirlSpeed: 0 }, { ...T, swirl: 0 }, size, null);
    // Swirl speed (kit fx.js 1.9.0): two turns of the twist, crossfaded, so the vortex turns for ever without winding up.
    const flow = fx.swirlFlow(look, T.swirl);
    const z = look.drift ? coreZoom(outRaw, a.k ?? 0) : 0;
    return { pnGoboMove: new Float32Array([turn, out]), pnGoboOmni: new Float32Array([fx.pulseScale(look, T.pulse), look.swirl * Math.PI / 180, look.swirlRadius]),
      pnGoboFlow: new Float32Array([flow.a, flow.b, flow.mix, flow.on ? 1 : 0]), pnGoboCoreZ: new Float32Array([z - Math.floor(z), look.drift ? 1 : 0]),
      pnGoboFxA: new Float32Array(U.A), pnGoboFxB: new Float32Array(U.B), pnGoboFxC: new Float32Array(U.C), pnGoboFxD: new Float32Array(U.D), pnGoboFxTile: fx.tileIndex(look.tile) };
  }
  const k = a.frame.k ?? 1, P = a.frame.persp;
  const size = { w: 2 * Math.abs(a.frame.a) * k / g, h: 2 * Math.abs(a.frame.b) * k / g };
  const map = moveMap(a.cfg.fx, T, size);
  const m = map.after(frameMap(P ? UNIT : a.L, a.frame));
  const U = warpUniforms(a.cfg.fx, T, size, map);
  // A spotlight's slide (0.50.27): the image map after the projective one (homogeneous: the shader divides by w).
  let A4 = [m.a, m.c, m.b, m.d], B2 = [m.tx, m.ty], W3 = [0, 0, 0];   // w − 1 (0: flat)
  if (P) {
    const qx = [0, 1, 2].map(i => m.a * P.s[i] + m.c * P.t[i] + m.tx * P.w[i]);
    const qy = [0, 1, 2].map(i => m.b * P.s[i] + m.d * P.t[i] + m.ty * P.w[i]);
    A4 = [qx[0], qx[1], qy[0], qy[1]]; B2 = [qx[2], qy[2]]; W3 = [P.w[0], P.w[1], P.w[2] - 1];
  }
  return { pnGoboA: new Float32Array(A4), pnGoboB: new Float32Array(B2), pnGoboP: new Float32Array(W3), pnGoboFlow: new Float32Array(4),
    pnGoboFxA: new Float32Array(U.A), pnGoboFxB: new Float32Array(U.B), pnGoboFxC: new Float32Array(U.C), pnGoboFxD: new Float32Array(U.D), pnGoboFxTile: fx.tileIndex(a.cfg.fx.tile) };
}

/** The gobo values a light source last showed (kept through a step with no frame or image). */
const lastGood = new WeakMap();
const keep = source => (source && lastGood.get(source)) || { pnGoboOn: 0 };

/**
 * Omni's perspective: the light's reach over its height above the floor (a
 * lamp low over the floor throws the image out at a slant, stretched towards
 * the edge; a high one evenly). 3 when it has no height.
 */
export function omniStretch(radiusPx, elevation, pxPerUnit = (canvas?.dimensions?.size ?? 100) / (canvas?.dimensions?.distance || 5)) {
  const h = (Number(elevation) || 0) * pxPerUnit;
  if (!(h > 1) || !(radiusPx > 0)) return 3;
  return Math.min(8, Math.max(0.25, radiusPx / h));
}

/** A Flat point light's frame: one copy, centred on the light (FLAT_SQUARES grid squares at Scale 1, by Fit and Scale X / Y). */
export function flatFrame(cfg, L) {
  const g = (canvas?.dimensions?.size ?? 100) * FLAT_SQUARES;
  const h = fittedHalves(g / 2, g / 2, cfg, imageAspect(cfg));
  return { cx: L.x, cy: L.y, ux: 1, uy: 0, a: h.a, b: h.b };
}

/** A point light's gobo: Omni (round it, a lantern) or flat (centred on it, repeating). */
export function pointGoboValues(doc, source) {
  const cfg = goboConfig(doc);
  const r = source?.radius || source?.data?.dim || 1;
  const L = { x: source?.data?.x ?? doc.x, y: source?.data?.y ?? doc.y, r };
  if (!cfg) { animated.delete(source); inUse.delete(source); if (source) lastGood.delete(source); return { pnGoboOn: 0 }; }
  if (cfg.projection === "flat") {
    return goboValues(doc, L, flatFrame(cfg, L), { tile: false, source });
  }
  // Round the light, one image height runs from the bulb to the light's edge.
  const nf = nearFar(cfg, false, false, source, r, r);
  const prep = nf.near;
  if (!prep?.texture) return keep(source);
  // One image height from the bulb to the light's edge, stretched towards the edge by the light's height.
  const polar = new Float32Array([cfg.copies, omniStretch(r, source?.data?.elevation ?? doc.elevation)]);
  const a = { cfg, L, polar: true, id: doc?.id ?? null, k: polar[1] };
  if (fx.fxMoving(cfg.fx)) animated.set(source, a);
  else animated.delete(source);
  const out = { pnGoboOn: cfg.strength, pnGobo: prep.texture, pnGoboTile: 1, pnGoboHw: hwOf(nf, cfg.fx.tile), pnGoboFx: new Float32Array([0, cfg.gain]),
    pnGoboMode: 1, pnGoboPolar: polar, pnGoboMean: new Float32Array(prep.mean ?? [1, 1, 1]),
    ...nearFarUniforms(nf.far, GOBO_NEAR_GAIN, nf.k ?? 0, nf.bulb), ...motionAt(a, nowSeconds(a.id)) };
  if (source) lastGood.set(source, out);
  return out;
}

/* -------------------------------------------- */
/*  Spin and drift                              */
/* -------------------------------------------- */

/** Moving gobos: light source → what moves it. */
const animated = new Map();
/** Seconds on this client's clock since the page loaded, plus the light's phase (kit fx.js: neighbours out of step). */
const nowSeconds = (id = null) => fx.fxTime({ id });

/** Each frame: move the moving gobos (their light's layer shaders). */
function animate() {
  if (!animated.size) return;
  for (const [src, a] of animated) {
    if (!src || src.destroyed || !src.layers) { animated.delete(src); continue; }
    const v = motionAt(a, nowSeconds(a.id));
    for (const layer of Object.values(src.layers)) {
      const u = (layer?.shader ?? layer?.mesh?.shader)?.uniforms;
      if (!u || !("pnGoboOn" in u) || !(u.pnGoboOn > 0)) continue;
      for (const [k, val] of Object.entries(v)) {
        if (!(k in u)) continue;
        if (typeof val === "number") u[k] = val;
        else if (u[k] instanceof Float32Array && u[k].length === val.length) u[k].set(val); else u[k] = new Float32Array(val);
      }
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
    // Every kind of light (spotlights and directional lights call this first): the background layer's gobo by Brightness.
    try { if (shader?.uniforms && "pnGoboCut" in shader.uniforms) applyFilterLevel(this, [shader]); }
    catch (err) { console.error(`${MODULE_ID} | gobo | level`, err); }
    return out;
  });
  // Flag changes don't re-initialize a light on their own: its gobo uniforms are written again (no rebuild).
  Hooks.on("updateAmbientLight", (doc, changes) => {
    if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.gobo`) || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.-=gobo`)) refreshGobo(doc);
  });
  Hooks.on("canvasTearDown", () => { animated.clear(); inUse.clear(); clocks.clear(); });
  const ticker = globalThis.PIXI?.Ticker?.shared;
  // Before the canvas renders (high priority): a frame never shows a moving gobo where it was.
  ticker?.add?.(animate, null, globalThis.PIXI?.UPDATE_PRIORITY?.HIGH ?? 25);
}

/**
 * A light's gobo changed (its sheet, a flag): write its shaders' uniforms again
 * through Foundry's own uniform update (which every kind of light hooks), with
 * no rebuild of the light. Rebuilding on every slider step (shape, masks, Bounce
 * planning) made the image flicker before it settled. Falls back to a rebuild
 * if the light has no shaders yet.
 */
export function refreshGobo(doc) {
  const light = doc?.object, src = light?.lightSource;
  const shaders = Object.values(src?.layers ?? {}).map(l => l?.shader ?? l?.mesh?.shader).filter(sh => sh?.uniforms);
  if (!src || !shaders.length || typeof src._updateCommonUniforms !== "function") { light?.initializeLightSource?.(); return; }
  try { for (const sh of shaders) src._updateCommonUniforms(sh); }
  catch (err) { console.error(`${MODULE_ID} | gobo | refresh`, err); light.initializeLightSource?.(); }
}

/** A spotlight's pool frame for its image: by Fit, then Scale X / Y (2: twice as big, cropped by the pool). */
export function zoomFrame(doc, frame) {
  const cfg = goboConfig(doc);
  if (!frame || !cfg) return frame;
  // A spotlight's Scale (its own blank: the old Zoom), whatever kind the document reads as.
  const h = fittedHalves(frame.a, frame.b, { ...cfg, ...scaleOf(doc?.flags?.[MODULE_ID]?.gobo, "spot") }, imageAspect(cfg));
  return h.a === frame.a && h.b === frame.b ? frame : { ...frame, a: h.a, b: h.b };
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
/**
 * The Gobo section's rows (also the preview window's side panel): `image` / `imageSub` (Image and its path, their
 * own sub-group above Placement since kit 1.10.1), `place` (beside the preview card: Projection, Copies, Fit, Tile,
 * Scale, Offset, Rotation), `rest` (Blur, Brightness, Strength) and `motion` (kit
 * fx.js's rows, a collapsible sub-group). values: the gobo's flags (the sheet's, for the window).
 */
export function goboRows(ui, kind, gIn) {
  const g = { ...GOBO_DEFAULTS, ...(gIn ?? {}) };
  const name = k => `flags.${MODULE_ID}.gobo.${k}`;
  const choices = [["none", L("None")], ["stained", L("Stained")], ["window", L("Window")], ["leaves", L("Leaves")], ["dots", L("Dots")], ["grid", L("Grid")], ["custom", L("Custom")]];
  const pathControl = `<div class="pn-gobo-path" style="display:flex;gap:4px;align-items:center;width:100%">
    <input type="text" name="${name("path")}" value="${esc(g.path)}" placeholder="${esc(L("PathPlaceholder"))}" style="flex:1">
    <button type="button" class="pn-gobo-browse" data-tooltip="${esc(L("Browse"))}" style="flex:0 0 auto;width:28px"><i class="fas fa-file-import"></i></button></div>`;
  const point = kind === "point";
  // Directional lights and Omni always tile (their Off reads as Repeat); a Flat point light and a spotlight may not.
  const fxValues = { ...g, tile: tileFor(gIn ?? {}, kind) };
  const fxText = k => { const key = `PENUMBRA.Gobo.Fx.${k}`; const t = game.i18n.localize(key); return t === key ? null : t; };
  // Placement (0.50.26): the kit's rows, as Wall Murals' (Fit, Tile, Scale X / Y linked, Offset X / Y, Rotation), plain
  // numbers. Scale: a spotlight's × its pool, the others' squares per copy; blank shows the old Size.
  const sc = scaleOf(g, kind);
  const placeText = k => {
    const own = k === "scaleHint" ? (kind === "spot" ? "ScaleHintSpot" : kind === "point" ? "ScaleHintFlat" : "ScaleHintSquares") : `Place.${k}`;
    const key = `PENUMBRA.Gobo.${own}`; const t = game.i18n.localize(key); return t === key ? null : t;
  };
  const old = (kind === "spot" ? gIn?.zoom : gIn?.scale) != null;   // an older light's Size: shown in the boxes
  const placement = kit.rows.placement(`flags.${MODULE_ID}.gobo.`, { ...fxValues, scaleX: g.scaleX ?? (old ? sc.scaleX : null), scaleY: g.scaleY ?? (old ? sc.scaleY : null), offsetX: g.offsetX, offsetY: g.offsetY, rotation: g.rotation, fit: g.fit },
    { only: ["fit", "tile", "scale", "offset", "rotation"], fits: ["stretch", "fit", "cover"], text: placeText,
      defaults: { scaleX: kind === "directional" ? GOBO_DEFAULTS.scale : 1, scaleY: kind === "directional" ? GOBO_DEFAULTS.scale : 1 } });
  // Kit 1.10.1: Image and Custom image in their own sub-group above Placement (as the mural's Image); 0.50.30: with
  // Blur, Brightness and Strength (how the image looks) under them.
  const image = `${ui.row(L("Image"), L("ImageHint"), ui.select(name("image"), g.image, choices), { cls: "pn-gobo-image" })}
      ${ui.row(L("Path"), L("PathHint"), pathControl, { cls: "pn-gobo-custom pn-row-sub" })}`;
  const place = `${point ? ui.row(L("Projection"), L("ProjectionHint"), ui.select(name("projection"), g.projection === "flat" ? "flat" : "omni", [["omni", L("Omni")], ["flat", L("Flat")]])) : ""}
      ${point ? ui.row(L("Copies"), L("CopiesHint"), ui.range(name("copies"), g.copies, 1, 24, 1, "×"), { cls: "pn-gobo-around pn-row-sub" }) : ""}
      ${placement}`;
  const rest = `${ui.row(L("Blur"), L("BlurHint"), ui.range(name("blur"), g.blur, 0, 1, 0.05))}
      ${ui.row(L("Brightness"), L("BrightnessHint"), ui.range(name("gain"), g.gain, 0, 4, 0.05))}
      ${ui.row(L("Strength"), L("StrengthHint"), ui.range(name("strength"), g.strength, 0, 1, 0.05))}`;
  const imageSub = ui.sub("pn:gobo:image", L("Image"), `${image}${rest}`, { cls: "pn-gobo-imagesub" });
  const motion = ui.sub("pn:gobo:motion", L("Motion"), kit.rows.fx(`flags.${MODULE_ID}.gobo.`, fxValues, { only: ["spin", "drift", "driftAngle", "pulse", "pulseSpeed", "pulseShape", "swirl", "swirlRadius", "swirlSpeed", "ripple", "rippleSize", "rippleSpeed", "rippleAngle", "rippleTint"], text: fxText }), { hint: L("MotionHint"), cls: "pn-gobo-motion" });
  return { image, imageSub, place, rest, motion };
}

/**
 * The Gobo section (point lights, spotlights and directional lights). Fields are named after
 * the flags, so the sheet previews and saves them like its own. 0.50.25: the preview card (kit.preview, a GM's
 * sheet) beside Projection, Scale, Offset and Rotation, under the Image sub-group; bound by light-config.js on every render (gobo-preview.js).
 * @param {object} ui  light-config's section helpers (row, select, range)
 */
export function buildSheetSection(doc, ui, kind) {
  const name = k => `flags.${MODULE_ID}.gobo.${k}`;
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-gobo";
  fieldset.dataset.pnKey = "pn:gobo";
  const point = kind === "point";
  const rows = goboRows(ui, kind, doc.flags?.[MODULE_ID]?.gobo);
  const card = game.user?.isGM && previewApi?.() ? ui.sub("pn:gobo:place", L("Placement"), previewApi().cardHtml({ side: rows.place, sideGrid: true }), { grid: false, cls: "pn-gobo-place" }) : `<div class="pn-grid">${rows.place}</div>`;
  fieldset.innerHTML = `<legend><i class="fas fa-shapes pn-icon"></i>${L("Section")}</legend>
    ${rows.imageSub}
    ${card}
    ${rows.motion}`;
  const image = fieldset.querySelector(`[name="${name("image")}"]`);
  const path = fieldset.querySelector(`[name="${name("path")}"]`);
  const projection = fieldset.querySelector(`[name="${name("projection")}"]`);
  // Drift and its Direction dim while Tile is off (the kit's rule); then ours on top (Omni: no Direction, no Offset).
  const follow = kit.followSelect(fieldset, fieldset, () => fieldset.querySelector(`[name="${name("tile")}"]`));
  const sync = () => {
    fieldset.querySelector(".pn-gobo-custom")?.classList.toggle("pn-na", image.value !== "custom");
    const none = image.value === "none";
    for (const el of fieldset.querySelectorAll(".pn-row")) if (!el.classList.contains("pn-gobo-custom") && !el.classList.contains("pn-gobo-image")) el.classList.toggle("pn-na", none);
    fieldset.querySelector(".pn-gobo-motion")?.classList.toggle("pn-na", none);
    if (none) return;
    // 0.50.30: Tile's dimming again (the loop above had just undone it: Drift never greyed out with Tile Off).
    follow?.();
    const around = point && projection?.value !== "flat";   // Omni
    fieldset.querySelector(".pn-gobo-around")?.classList.toggle("pn-na", !around);
    // Round a lamp (Omni) the image has no place to move to, nor a frame to fit or scale to: Rotation turns it round the
    // light; it drifts outwards.
    for (const el of fieldset.querySelectorAll(".pn-place-offset, .pn-place-scale, .pn-place-fit")) el.classList.toggle("pn-na", around);
    if (around) fieldset.querySelector(".pn-fx-driftAngle")?.classList.add("pn-na");
  };
  fieldset.addEventListener("change", sync);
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
