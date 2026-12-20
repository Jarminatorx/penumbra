/**
 * Penumbra – Volumetrics: pure geometry (no Foundry, no PIXI; Node-tested).
 * (Merged from the standalone penumbra-volumes 0.5.0, unchanged.)
 *
 * Works out, per light, the frame the shader draws in and the polygon that
 * clips it:
 * - point:       origin = the light, length = its radius, mask = its lit shape
 *                (so walls cut the rays and mist exactly as they cut the light).
 * - spot:        origin = the light, axis = towards the target, mask = hull of
 *                the light and its pool (the beam is in the air above walls),
 *                spread = the hull's half-angle at the light, length = how far
 *                the pool reaches along the axis.
 * - directional: axis = the way the light travels, mask = its parallel lit
 *                area, rect = the scene.
 */

/** The three kinds of particle, in the order they appear on the sheet. */
export const ELEMENTS = ["rays", "motes", "mist"];

/** Falloff curves (shader codes). */
export const FALLOFF = { constant: 0, linear: 1, smooth: 2, quadratic: 3, inverse: 4, inverseSquare: 5 };

/** Per-element settings: brightness 0–5, density 0–3, scale 0.1–8, drift 0–10. Density = how many, scale = how big. */
const ELEMENT_DEFAULTS = {
  rays: { brightness: 1, density: 0.5, scale: 1, drift: 1 },
  motes: { brightness: 0.8, density: 0.5, scale: 1, drift: 1 },
  mist: { brightness: 0.7, density: 0.5, scale: 1, drift: 1 }
};

/** Per-light settings (flags.penumbra.volumes). */
export const DEFAULTS = {
  enabled: null,          // null = the world default (setting defaultOn)
  brightness: 1,          // overall, 0–3
  falloff: "quadratic",   // see FALLOFF
  distance: null,         // scene units; null = auto (point: its radius; spotlight: twice the beam)
  sourceBlur: 0.5,        // grid units: rays soften to an even glow within this radius of the light
  sourceGlow: 0.5,        // a soft hot spot at the light (0 = off)
  fan: 2,                 // directional: degrees the rays spread across the scene (0 = parallel)
  ...structuredClone(ELEMENT_DEFAULTS)
};

const LIMITS = { brightness: [0, 5], density: [0, 3], scale: [0.02, 8], drift: [0, 10] };

/** "#rrggbb" (any case, with or without #, 3 or 6 digits) or null. */
export function normalizeTint(v) {
  if (typeof v === "number" && Number.isFinite(v)) return `#${(v & 0xffffff).toString(16).padStart(6, "0")}`;
  const m = String(v ?? "").trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map(c => c + c).join("") : m[1];
  return `#${h.toLowerCase()}`;
}

/** "#rrggbb" → [r, g, b] 0–1. */
export function tintRGB(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Shader kind codes. */
export const KIND = { point: 0, spot: 1, directional: 2 };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d) => (v !== null && v !== "" && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * A light's settings, merged with defaults and clamped. `defaultOn` fills a
 * missing `enabled`. Reads 0.1.0 flags too (rays/motes/mist as 0–1 amounts,
 * one speed and scale for all).
 */
export function normalizeVolume(flags, defaultOn = false) {
  const f = flags && typeof flags === "object" ? flags : {};
  const out = {
    enabled: typeof f.enabled === "boolean" ? f.enabled : !!defaultOn,
    brightness: clamp(num(f.brightness, DEFAULTS.brightness), 0, 5),
    falloff: f.falloff in FALLOFF ? f.falloff : DEFAULTS.falloff,
    distance: num(f.distance, null) > 0 ? num(f.distance, null) : null,
    sourceBlur: clamp(num(f.sourceBlur, DEFAULTS.sourceBlur), 0, 10),
    sourceGlow: clamp(num(f.sourceGlow, DEFAULTS.sourceGlow), 0, 5),
    fan: clamp(num(f.fan, DEFAULTS.fan), 0, 30)
  };
  for (const key of ELEMENTS) {
    const raw = f[key];
    const legacy = typeof raw === "number" || typeof raw === "string";
    const e = raw && typeof raw === "object" ? raw : {};
    const d = ELEMENT_DEFAULTS[key];
    const el = {
      brightness: legacy ? num(raw, d.brightness / 2) * 2 : num(e.brightness, d.brightness),
      density: num(e.density, d.density),
      scale: num(e.scale, num(f.scale, d.scale)),
      drift: num(e.drift, num(f.speed, d.drift))
    };
    for (const [k, [lo, hi]] of Object.entries(LIMITS)) el[k] = clamp(el[k], lo, hi);
    el.tint = legacy ? null : normalizeTint(e.tint);
    out[key] = el;
  }
  return out;
}

/** Does this config draw anything? */
export const isVisible = v => v.enabled && v.brightness > 0 && ELEMENTS.some(k => v[k].brightness > 0);

/**
 * Falloff (1 at the light, 0 at the distance) for k = distance / falloff
 * distance. The same curves as the shader, for tests and the sheet's preview.
 */
export function falloffValue(mode, k) {
  const x = clamp(k, 0, 1);
  switch (FALLOFF[mode] ?? FALLOFF.quadratic) {
    case 0: return 1 - smooth(0.92, 1, x);
    case 1: return 1 - x;
    case 2: return 1 - x * x * (3 - 2 * x);
    case 3: return (1 - x) ** 2;
    case 4: return (1 / (1 + 8 * x) - 1 / 9) * 9 / 8;
    default: return (1 / (1 + 16 * x * x) - 1 / 17) * 17 / 16;
  }
}
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * Falloff distance in px. Point: the light's radius; spotlight: twice the
 * beam's length (so the pool is still lit); unless the light sets one.
 */
export function falloffDistance(vol, frame, pxPerUnit) {
  if (vol.distance > 0) return vol.distance * pxPerUnit;
  if (frame.kind !== KIND.spot) return frame.length;
  // With the 3D beam: twice the light-to-target distance; else twice the beam's reach on the floor.
  return 2 * (frame.beam ? frame.beam.dist : frame.length);
}

/**
 * A spotlight's 3D cone, from Penumbra's spot geometry (light._penumbraSpot):
 * height above the floor (px), unit axis (light → target, z down negative),
 * inner / outer half-angles (rad), dropoff. Null if anything is missing.
 */
export function normalizeBeam(b) {
  if (!b) return null;
  const h = Number(b.h), axis = b.axis;
  if (!(h > 0) || !(axis?.length === 3)) return null;
  const [ax, ay, az] = Array.from(axis).map(Number);
  const n = Math.hypot(ax, ay, az);
  if (!(n > 0)) return null;
  const inner = Math.max(1e-4, Number(b.inner) || 0.3);
  const outer = Math.max(inner + 1e-4, Number(b.outer) || inner + 0.1);
  return {
    h, axis: [ax / n, ay / n, az / n], inner, outer,
    dropoff: Math.max(0, Number(b.dropoff) || 0),
    dist: Number(b.dist) > 0 ? Number(b.dist) : h / Math.max(0.05, -az / n)
  };
}

/**
 * Where the vertical line above floor point q (in units of the light's
 * height, relative to the point below the light) runs inside a cone of
 * half-angle acos(c) around `axis` (light at height 1): [t0, t1] with t the
 * height relative to the light (-1 = floor, 0 = the light), or null.
 * Exact: the cone is a quadric, the line meets it in at most two points; the
 * forward half-space (in front of the light) picks the nappe.
 */
export function coneSpan(qx, qy, axis, c) {
  const az = Math.min(axis[2], -1e-4);
  const p = qx * axis[0] + qy * axis[1];
  const r2 = qx * qx + qy * qy;
  const A = az * az - c * c, B = 2 * p * az, C = p * p - c * c * r2;
  const lo = -1, hi = Math.min(0, p / -az);
  if (hi <= lo) return null;
  let t0, t1;
  if (Math.abs(A) < 1e-7) {
    if (Math.abs(B) < 1e-12) { if (C < 0) return null; t0 = lo; t1 = hi; }
    else { const r = -C / B; if (B > 0) { t0 = Math.max(lo, r); t1 = hi; } else { t0 = lo; t1 = Math.min(hi, r); } }
  } else {
    const disc = B * B - 4 * A * C;
    if (disc < 0) { if (A < 0) return null; t0 = lo; t1 = hi; }
    else {
      const sq = Math.sqrt(disc);
      const r1 = (-B - sq) / (2 * A), r2 = (-B + sq) / (2 * A);
      const a = Math.min(r1, r2), b = Math.max(r1, r2);
      if (A < 0) { t0 = Math.max(lo, a); t1 = Math.min(hi, b); }
      else {
        // Outside [a, b]; the backward nappe lies beyond `hi` already.
        if (Math.min(hi, a) > lo) { t0 = lo; t1 = Math.min(hi, a); }
        else { t0 = Math.max(lo, b); t1 = hi; }
      }
    }
  }
  return t1 > t0 ? [t0, t1] : null;
}

/**
 * How brightly the air above floor point (dx, dy) px (relative to the point
 * below the light) glows, looking straight down: the light scattered along
 * the part of the vertical column inside the cone. Same sum as the shader:
 * n samples spread over exactly that part (no gaps between samples), closer
 * together towards the light, each
 * full inside the inner cone, fading across the penumbra, times cos^dropoff,
 * the falloff (by 3D distance from the light) and 1 / distance (the same
 * beam is a smaller target further away: brightest at the source). `blur`
 * (px) caps 1 / distance near the light. 0–1 after a soft saturation.
 */
export function beamColumn(beam, dx, dy, falloff = () => 1, { blur = 0, n = 8 } = {}) {
  const H = beam.h;
  const qx = dx / H, qy = dy / H;
  const ci = Math.cos(beam.inner), co = Math.cos(beam.outer);
  const span = coneSpan(qx, qy, beam.axis, co);
  if (!span) return 0;
  const delta = span[1] - span[0];
  const rb = Math.max(blur, 1) / H;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    // Closer together towards the light (span[1]): t = t1 - delta (u + u²) / 2.
    const u = (i + 0.5) / n;
    const t = span[1] - delta * 0.5 * (u + u * u);
    const dt = delta * (0.5 + u) / n;
    const len = Math.hypot(qx, qy, t);
    const c = (qx * beam.axis[0] + qy * beam.axis[1] + t * beam.axis[2]) / Math.max(len, 1e-9);
    const k = Math.min(1, Math.max(0, (c - co) / (ci - co)));
    const s = k * k * (3 - 2 * k) * Math.max(c, 1e-4) ** beam.dropoff * falloff(len * H);
    acc += s * dt / Math.max(len, rb);
  }
  return 1 - Math.exp(-BEAM_GAIN * acc / beamNorm(beam));
}

/** Column sums are divided by this (about the cone's width as an angle), so beams of any angle look alike. */
export const beamNorm = beam => 2 * Math.tan(beam.outer);
/** Soft saturation strength of the beam column. */
export const BEAM_GAIN = 2;

/**
 * Unit vector the light travels along for a directional light's Rotation
 * (Penumbra's convention: 0 = travelling south, clockwise on screen).
 */
export function travelDirection(rotationDeg) {
  const t = ((Number(rotationDeg) || 0) + 90) * Math.PI / 180;
  return [Math.cos(t), Math.sin(t)];
}

/** Flat [x0, y0, x1, y1, …] → [[x, y], …]. */
export function pairs(flat) {
  const out = [];
  for (let i = 0; i + 1 < (flat?.length ?? 0); i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

/** Convex hull (monotone chain), counter-clockwise, no repeated last point. */
export function convexHull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

/** Bounding box [x, y, w, h] of points, padded. */
export function bbox(points, pad = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x; if (y < y0) y0 = y;
    if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  if (!Number.isFinite(x0)) return null;
  return [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
}

/**
 * Everything the renderer needs for one light, or null (nothing to draw).
 * @param {"point"|"spot"|"directional"} kind
 * @param {object} d
 *   x, y        light position (px)
 *   radius      point: light radius (px)
 *   shape       the light source's lit polygon (flat points)
 *   target      spot: {x, y}
 *   beam        spot: Penumbra's 3D cone {h, axis, inner, outer, dropoff, dist} (optional)
 *   rotation    directional: degrees
 *   sceneRect   directional: [x, y, w, h]
 * @returns {{kind, origin, axis, length, spread, rect, mask}|null}
 *   mask: flat points of the clip polygon; rect: the quad to draw [x, y, w, h].
 */
export function volumeFrame(kind, d) {
  const shape = pairs(d.shape);
  if (shape.length < 3) return null;

  if (kind === "directional") {
    const r = d.sceneRect;
    if (!r) return null;
    const axis = travelDirection(d.rotation);
    return {
      kind: KIND.directional,
      origin: [r[0] + r[2] / 2, r[1] + r[3] / 2],
      axis, length: Math.hypot(r[2], r[3]), spread: 0, icon: d.icon ?? null,
      rect: [r[0], r[1], r[2], r[3]],
      mask: d.shape.slice()
    };
  }

  if (kind === "spot" && d.target) {
    const dx = d.target.x - d.x, dy = d.target.y - d.y, dist = Math.hypot(dx, dy);
    // Pointing straight down: seen from above it's a round pool around the light.
    if (dist > 1) {
      const axis = [dx / dist, dy / dist];
      const hull = convexHull([[d.x, d.y], ...shape]);
      let length = 1, spread = 0;
      for (const [px, py] of hull) {
        const vx = px - d.x, vy = py - d.y;
        const along = vx * axis[0] + vy * axis[1];
        const across = -vx * axis[1] + vy * axis[0];
        length = Math.max(length, along);
        if (along > 1e-6) spread = Math.max(spread, Math.abs(Math.atan2(across, along)));
      }
      spread = Math.min(Math.max(spread, 0.02), Math.PI / 2);
      return {
        kind: KIND.spot, origin: [d.x, d.y], axis, length, spread, beam: normalizeBeam(d.beam),
        rect: bbox(hull, 2), mask: hull.flat()
      };
    }
    let far = 1;
    for (const [px, py] of shape) far = Math.max(far, Math.hypot(px - d.x, py - d.y));
    return {
      kind: KIND.point, origin: [d.x, d.y], axis: [1, 0], length: far, spread: 0,
      rect: [d.x - far, d.y - far, 2 * far, 2 * far], mask: d.shape.slice()
    };
  }

  const radius = Number(d.radius) || 0;
  if (radius <= 0) return null;
  return {
    kind: KIND.point, origin: [d.x, d.y], axis: [1, 0], length: radius, spread: 0,
    rect: [d.x - radius, d.y - radius, 2 * radius, 2 * radius],
    mask: d.shape.slice()
  };
}

/** Two rects [x, y, w, h] intersected, or null. */
export function intersectRect(a, b) {
  const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]), y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

/**
 * Overall brightness for the scene's darkness: full at night, `daylight`
 * (0–1) at noon, times the client's strength.
 */
export function sceneAlpha(darkness, daylight, strength) {
  const dk = clamp(Number(darkness) || 0, 0, 1);
  return clamp(Number(strength) || 0, 0, 3) * (clamp(Number(daylight) || 0, 0, 1) + (1 - clamp(Number(daylight) || 0, 0, 1)) * dk);
}

/**
 * Directional rays fanning `fanDeg` degrees across the scene: they spread
 * from an apex far upstream on the line through the light's arrow (frame.icon,
 * or the scene centre), at the distance where the scene's diagonal spans that
 * angle. Returns { dist, apex } (dist 0 = parallel rays).
 */
export function fanApex(frame, fanDeg) {
  if (frame?.kind !== KIND.directional || !(fanDeg > 0)) return { dist: 0, apex: [0, 0] };
  const [cx, cy] = frame.icon ?? frame.origin;
  const diag = Math.hypot(frame.rect[2], frame.rect[3]);
  const dist = diag / (2 * Math.tan((Math.min(fanDeg, 30) * Math.PI / 180) / 2));
  return { dist, apex: [cx - frame.axis[0] * dist, cy - frame.axis[1] * dist] };
}

/**
 * How many beam samples a spotlight gets: from how long its beam looks on
 * screen (light-to-target distance in screen px, after zoom and the render
 * resolution), 3 to `max`. `current` adds hysteresis: the count only changes
 * when the new value is clearly different, so zooming doesn't make it flicker.
 */
export function beamSamples(screenLength, max, current = null) {
  const raw = Math.min(max, Math.max(3, screenLength / 40));
  if (current !== null && Math.abs(raw - current) < 0.75) return Math.min(current, max);
  return Math.min(max, Math.max(3, Math.round(raw)));
}

/**
 * Do motes need their neighbouring cells checked? Specks sit 0.25–0.75 into
 * their cell, wobbling ±0.12: at least 0.13 of a cell from its edge. Bigger
 * specks than that can spill over.
 */
export function motesWide(grid, density, scale) {
  const cell = grid / (1 + 4 * density);
  const maxRadius = Math.max(grid * 0.035 * scale * 1.6, 1.5);
  return maxRadius > 0.13 * cell;
}

/** Quality levels: render resolution of the soft part, beam sample cap, mist noise layers. */
export const QUALITY = {
  low: { resolution: 0.25, maxSamples: 4, octaves: 2 },
  medium: { resolution: 0.5, maxSamples: 8, octaves: 3 },
  high: { resolution: 1, maxSamples: 16, octaves: 3 }
};

/**
 * The walls a spotlight's beam is stopped by (0.50.13), for the shader (volume-shader.js MAX_WALLS): those crossing
 * the beam's rect, nearest the lamp first, at most `max`. `walls`: { ax, ay, bx, by, bottom, top } (px; elevations
 * in scene units, ±Infinity for none). `lamp`: { x, y, z } (z its elevation), `height`: the lamp above the floor
 * (scene units). Returns { seg: [ax, ay, bx, by] relative to the lamp ×n, z: [bottom, top] in the beam's height
 * units (0 the lamp, −1 the floor; ±1e4 for none) ×n, count }. A wall entirely above the lamp is left out (light
 * goes down), as is one entirely below the floor.
 */
export function beamWalls(walls, lamp, height, rect, max = 16, hull = null) {
  const poly = hull?.length >= 6 ? pairs(hull) : null;
  const H = Math.max(1e-6, Number(height) || 0);
  const [rx, ry, rw, rh] = rect ?? [-Infinity, -Infinity, Infinity, Infinity];
  const out = [];
  for (const w of walls ?? []) {
    const bottom = Number.isFinite(w.bottom) ? w.bottom : -Infinity;
    const top = Number.isFinite(w.top) ? w.top : Infinity;
    if (bottom >= lamp.z) continue;
    if (top <= lamp.z - H) continue;
    if (Math.max(w.ax, w.bx) < rx || Math.min(w.ax, w.bx) > rx + rw || Math.max(w.ay, w.by) < ry || Math.min(w.ay, w.by) > ry + rh) continue;
    // 0.50.15: only walls that cross the beam itself (its hull); the rect round it also took in walls well off
    // to the side, and with doors nearby (a revolving door is many edges) those filled the slots first.
    if (poly && !segmentMeetsConvex(w.ax, w.ay, w.bx, w.by, poly)) continue;
    const dist = segDistance(lamp.x, lamp.y, w.ax, w.ay, w.bx, w.by);
    const zb = Number.isFinite(bottom) ? Math.max(-1e4, (bottom - lamp.z) / H) : -1e4;
    const zt = Number.isFinite(top) ? Math.min(1e4, (top - lamp.z) / H) : 1e4;
    out.push({ dist, id: w.id ?? null, s: [w.ax - lamp.x, w.ay - lamp.y, w.bx - lamp.x, w.by - lamp.y], z: [zb, zt] });
  }
  // The same edge twice (a wall and an edge on top of it): once.
  const seen = new Set();
  for (let i = out.length - 1; i >= 0; i--) {
    const k = out[i].s.map(v => Math.round(v)).join(",") + "|" + out[i].z.join(",");
    if (seen.has(k)) out.splice(i, 1); else seen.add(k);
  }
  out.sort((a, b) => a.dist - b.dist);
  const n = Math.min(out.length, max);
  const seg = new Float32Array(4 * max), z = new Float32Array(2 * max);
  for (let i = 0; i < n; i++) { seg.set(out[i].s, 4 * i); z.set(out[i].z, 2 * i); }
  return { seg, z, count: n, ids: out.slice(0, n).map(o => o.id) };
}

function segDistance(px, py, ax, ay, bx, by) {
  const ex = bx - ax, ey = by - ay, L2 = ex * ex + ey * ey;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / L2)) : 0;
  return Math.hypot(px - ax - t * ex, py - ay - t * ey);
}

/** Does segment a–b touch a convex polygon ([[x, y], …], either winding)? */
export function segmentMeetsConvex(ax, ay, bx, by, poly) {
  const n = poly.length;
  if (n < 3) return true;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % n];
    const cr = (x1 - x0) * (poly[(i + 2) % n][1] - y0) - (y1 - y0) * (poly[(i + 2) % n][0] - x0);
    if (Math.abs(cr) > 1e-9) { sign = Math.sign(cr); break; }
  }
  if (!sign) return true;
  const inside = (px, py) => poly.every(([x0, y0], i) => {
    const [x1, y1] = poly[(i + 1) % n];
    return sign * ((x1 - x0) * (py - y0) - (y1 - y0) * (px - x0)) >= -1e-6;
  });
  if (inside(ax, ay) || inside(bx, by)) return true;
  const cross = (ox, oy, px, py, qx, qy) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox);
  for (let i = 0; i < n; i++) {
    const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % n];
    const d1 = cross(ax, ay, bx, by, x0, y0), d2 = cross(ax, ay, bx, by, x1, y1);
    const d3 = cross(x0, y0, x1, y1, ax, ay), d4 = cross(x0, y0, x1, y1, bx, by);
    if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) return true;
  }
  return false;
}
