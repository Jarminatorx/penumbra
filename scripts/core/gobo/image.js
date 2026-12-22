export const BUILTIN_GOBOS = ["stained", "window", "leaves", "dots", "grid"];
/** A built-in's size: sharp-edged ones at 1024 (0.50.30: crisp blown up over a spotlight's pool); the soft leaves at 256. */
export const builtinSize = name => (name === "leaves" ? 256 : 1024);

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
      const inX = x - col * cs, inY = y - row * cs;
      const edge = inX < line || inY < line;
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

/** The mean colour of RGBA pixels (sampled on a coarse grid: cheap). */
export function meanColour(px, w, h, step = 4) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const i = (y * w + x) * 4;
    r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
  }
  return n ? [r / n / 255, g / n / 255, b / n / 255] : [1, 1, 1];
}
