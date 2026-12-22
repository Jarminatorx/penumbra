import * as fx from "../../../node_modules/panel-kit/fx.js";
import { EDGE_BAND, coreScale } from "../../core/gobo/frame.js";
import { blurFraction, preparePixels } from "../../core/gobo/image.js";
import { motionAt } from "../../light/gobo/motion.js";
import { goboPixels } from "../../light/gobo/textures.js";

const smooth01 = x => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };

const blurred = new Map();
const BLURRED_MAX = 8;

function imageKey(cfg, frac, wrap) {
  return [cfg.image === "custom" ? cfg.path : cfg.image, frac.toFixed(4), cfg.saturation || 0, cfg.contrast || 0, wrap ? 1 : 0].join("|");
}

// Matches the shader: Blur, Saturation and Contrast are baked in; wrap false blurs into black at the edges.
function preparedImage(cfg, wrap) {
  const img = goboPixels(cfg);
  if (!img?.px) return img;
  const frac = blurFraction(cfg.blur);
  const key = imageKey(cfg, frac, wrap);
  if (blurred.has(key)) return blurred.get(key);
  const out = preparePixels(img.px, img.w, img.h, { frac, wrap, saturation: cfg.saturation, contrast: cfg.contrast });
  const entry = { px: out.px, w: out.w, h: out.h };
  if (blurred.size > BLURRED_MAX) blurred.delete(blurred.keys().next().value);
  blurred.set(key, entry);
  return entry;
}

const tileQ = (x, mode) => (mode === 2 ? 1 - Math.abs((x - 2 * Math.floor(x / 2)) - 1) : mode === 1 ? x - Math.floor(x) : x);

function texelReader(img, tile) {
  const px = img.px, iw = img.w, ih = img.h;
  return (qx, qy, rgb) => {
    const x = tileQ(qx, tile), y = tileQ(qy, tile);
    const ti = (Math.min(ih - 1, Math.max(0, Math.floor(y * ih))) * iw + Math.min(iw - 1, Math.max(0, Math.floor(x * iw)))) * 4;
    rgb[0] = px[ti] / 255; rgb[1] = px[ti + 1] / 255; rgb[2] = px[ti + 2] / 255;
  };
}

// Tile Off: a soft edge as wide as the blur, centred on the image's edge (the shader's pnGoboInside).
function edgeFade(cfg, tile) {
  if (tile !== 0) return () => 1;
  const band = Math.max(0.0015, EDGE_BAND * blurFraction(cfg.blur));
  const edge = x => smooth01((x + band) / (2 * band));
  return q => edge(q.x) * edge(1 - q.x) * edge(q.y) * edge(1 - q.y);
}

function tileMode(geo) {
  const tile = fx.tileIndex(geo.cfg.fx.tile);
  return geo.polar ? Math.max(1, tile) : tile;
}

// One frame's values for every pixel.
function frameState(geo, img, tile, { t, clock }) {
  const stretch = geo.polar ? geo.stretch : 0;
  const u = motionAt({ cfg: geo.cfg, L: geo.L, frame: geo.frame, polar: geo.polar, id: null, clock, k: stretch }, t);
  const swirls = u.pnGoboFlow[3] > 0.5;
  return {
    geo, stretch, u,
    firstTwist: swirls ? u.pnGoboFlow[0] : 0,
    twoTwists: geo.polar && swirls,
    warp: { A: [...u.pnGoboFxA], B: [...u.pnGoboFxB], C: [...u.pnGoboFxC], D: [...u.pnGoboFxD] },
    read: texelReader(img, tile),
    inside: edgeFade(geo.cfg, tile),
    // Omni's core (the shader's pnGoboCore): the image laid flat at the bulb, turning as the copies do.
    coreK: geo.polar ? coreScale(geo.cfg.copies, stretch) : 0
  };
}

// Scratch colours, reused for every pixel.
const secondTwist = [0, 0, 0], core = [0, 0, 0], zoomedOut = [0, 0, 0];

const mix3 = (into, other, share) => { for (let n = 0; n < 3; n++) into[n] += (other[n] - into[n]) * share; };

function twistAt(s, extra, r) {
  const om = s.u.pnGoboOmni, tw0 = om[1] + extra;
  return tw0 ? tw0 * (1 - smooth01(r / Math.max(om[2], 1e-4))) : 0;
}

const radial = (k, dd) => (k > 0.01 ? Math.atan(k * dd) / Math.atan(k) : dd);

function polarAt(s, { uu, v }, extra) {
  const om = s.u.pnGoboOmni, mv = s.u.pnGoboMove;
  const cx = (uu - 0.5) * 2, cy = (v - 0.5) * 2, r = Math.hypot(cx, cy);
  const tw = twistAt(s, extra, r);
  return { x: (Math.atan2(cy, cx) + tw) / (2 * Math.PI) * s.geo.cfg.copies + mv[0], y: radial(s.stretch, r / Math.max(om[0], 0.05)) - mv[1] };
}

// A spotlight's slide is in perspective: divide by w, as the shader does.
function slideAt(s, { uu, v }) {
  const A = s.u.pnGoboA, B = s.u.pnGoboB, Pw = s.u.pnGoboP;
  const w = Pw[0] * uu + Pw[1] * v + Pw[2] + 1;
  return w > 1e-5 ? { x: (A[0] * uu + A[1] * v + B[0]) / w, y: (A[2] * uu + A[3] * v + B[1]) / w } : { x: -64, y: -64 };
}

function coreRead(s, qx, qy, into) {
  const w2 = fx.fxWarpU({ x: qx + 0.5, y: qy + 0.5 }, s.warp);
  s.read(w2.x, w2.y, into);
  return w2.k;
}

// Drift zooms the core out: two zoom levels crossfade.
function coreZoomed(s, qx, qy, into) {
  const f0 = s.u.pnGoboCoreZ[0], f1 = (f0 + 0.5) % 1, wB = 1 - Math.abs(2 * f1 - 1);
  const kA = coreRead(s, qx * 2 ** -f0, qy * 2 ** -f0, into), kB = coreRead(s, qx * 2 ** -f1, qy * 2 ** -f1, zoomedOut);
  mix3(into, zoomedOut, wB);
  return kA + (kB - kA) * wB;
}

// The shader's pnGoboCoreAt: turned by Spin and Swirl, rippled, zoomed out with Drift.
function coreAt(s, { uu, v }, dd, into) {
  const om = s.u.pnGoboOmni, mv = s.u.pnGoboMove;
  const tw = twistAt(s, s.firstTwist, dd);
  const ang = 2 * Math.PI * mv[0] / Math.max(s.geo.cfg.copies, 1) + tw, s2 = s.coreK / Math.max(om[0], 0.05);
  const px0 = (uu - 0.5) * 2 * s2, py0 = (v - 0.5) * 2 * s2;
  const qx = Math.cos(ang) * px0 - Math.sin(ang) * py0, qy = Math.sin(ang) * px0 + Math.cos(ang) * py0;
  return s.u.pnGoboCoreZ[1] > 0.5 ? coreZoomed(s, qx, qy, into) : coreRead(s, qx, qy, into);
}

// Swirl crossfades two turns of the twist: the kit's own pair, or Omni's.
function blendSecondTwist(s, at, q, into) {
  if (q.flow) { s.read(q.x2, q.y2, secondTwist); mix3(into, secondTwist, q.mix); return; }
  if (!s.twoTwists) return;
  const q2 = fx.fxWarpU(polarAt(s, at, s.u.pnGoboFlow[1]), s.warp);
  s.read(q2.x, q2.y, secondTwist);
  mix3(into, secondTwist, s.u.pnGoboFlow[2]);
}

function blendCore(s, at, k, into) {
  const dd = Math.hypot(at.uu - 0.5, at.v - 0.5) * 2, wgt = smooth01((dd - 0.06) / 0.26);
  if (!(wgt < 1)) return k;
  const kc = coreAt(s, at, dd, core);
  for (let n = 0; n < 3; n++) into[n] = core[n] + (into[n] - core[n]) * wgt;
  return kc + (k - kc) * wgt;
}

// The image's colour at a point of the light's square, with the edge fade and the warp's gain.
function shade(s, at, into) {
  const polar = s.geo.polar;
  const q = fx.fxWarpU(polar ? polarAt(s, at, s.firstTwist) : slideAt(s, at), s.warp);
  s.read(q.x, q.y, into);
  blendSecondTwist(s, at, q, into);
  return { inside: s.inside(q), k: polar ? blendCore(s, at, q.k, into) : q.k };
}

function pixelWriter(cfg, colour, data) {
  const gain = cfg.gain, strength = cfg.strength;
  return (o, rgb, { inside, k }) => {
    for (let n = 0; n < 3; n++) {
      let c = rgb[n] * gain;
      if (gain > 1) c = Math.min(1, c) + (1 - Math.min(1, c)) * Math.min(1, (gain - 1) / 3);
      const f = 1 + (c * inside * k - 1) * strength;
      data[o + n] = 255 * Math.min(1, Math.max(0, colour[n] * f));
    }
    data[o + 3] = 255;
  };
}

// The card's picture for scene rect [x, y, w, h], drawn on the CPU from the shader's maths and the sheet's values.
export function paint(geo, { w, h, t, rect = geo.area, colour = [1, 1, 1], clock = null }) {
  const tile = tileMode(geo);
  const img = preparedImage(geo.cfg, tile !== 0);
  const out = new ImageData(w, h);
  if (!img?.px) return { data: out, loading: !img };
  const s = frameState(geo, img, tile, { t, clock });
  const write = pixelWriter(geo.cfg, colour, out.data);
  const [ax, ay, aw, ah] = rect, L0 = geo.L, R2 = 2 * L0.r;
  const rgb = [0, 0, 0], at = { uu: 0, v: 0 };
  let o = 0;
  for (let j = 0; j < h; j++) {
    const sy = ay + (j + 0.5) / h * ah;
    at.v = (sy - (L0.y - L0.r)) / R2;
    for (let i = 0; i < w; i++, o += 4) {
      const sx = ax + (i + 0.5) / w * aw;
      at.uu = (sx - (L0.x - L0.r)) / R2;
      write(o, rgb, shade(s, at, rgb));
    }
  }
  return { data: out, loading: false };
}
