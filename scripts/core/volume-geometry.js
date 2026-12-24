// Per light, the frame the shader draws in and the polygon that clips it. Point: its lit shape. Spot: the hull of
// the light and its pool. Directional: its parallel lit area over the scene rect.

import { FLAGS, within } from "./flag-schema.js";
import { convexHull, pairs, segDistance } from "./polygon.js";

// In the order they appear on the sheet.
export const ELEMENTS = ["rays", "motes", "mist"];

// Shader codes for the falloff curves.
export const FALLOFF = { constant: 0, linear: 1, smooth: 2, quadratic: 3, inverse: 4, inverseSquare: 5 };

const DEFAULTS = FLAGS.volumes.defaults;
const LIMITS = FLAGS.volumes.limits;

// "#rrggbb" (any case, with or without #, 3 or 6 digits) or null.
export function normalizeTint(v) {
  if (typeof v === "number" && Number.isFinite(v)) return `#${(v & 0xffffff).toString(16).padStart(6, "0")}`;
  const m = String(v ?? "").trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map(c => c + c).join("") : m[1];
  return `#${h.toLowerCase()}`;
}

// "#rrggbb" → [r, g, b] 0–1.
export function tintRGB(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// Shader codes for the light types.
export const LIGHT_TYPE = { point: 0, spot: 1, directional: 2 };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d) => (v !== null && v !== "" && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);

// A light's settings, merged with defaults and clamped. Also reads the first flag shape: rays, motes and mist as
// 0–1 amounts with one speed and scale for all.
export function normalizeVolume(flags, defaultOn = false) {
  const f = flags && typeof flags === "object" ? flags : {};
  const out = {
    enabled: typeof f.enabled === "boolean" ? f.enabled : !!defaultOn,
    brightness: within(f.brightness, LIMITS.brightness, DEFAULTS.brightness),
    falloff: f.falloff in FALLOFF ? f.falloff : DEFAULTS.falloff,
    distance: num(f.distance, null) > 0 ? num(f.distance, null) : null,
    sourceBlur: within(f.sourceBlur, LIMITS.sourceBlur, DEFAULTS.sourceBlur),
    sourceGlow: within(f.sourceGlow, LIMITS.sourceGlow, DEFAULTS.sourceGlow),
    fan: within(f.fan, LIMITS.fan, DEFAULTS.fan)
  };
  for (const key of ELEMENTS) {
    const raw = f[key];
    const legacy = typeof raw === "number" || typeof raw === "string";
    const e = raw && typeof raw === "object" ? raw : {};
    const d = DEFAULTS[key];
    const el = {
      brightness: legacy ? num(raw, d.brightness / 2) * 2 : num(e.brightness, d.brightness),
      density: num(e.density, d.density),
      scale: num(e.scale, num(f.scale, d.scale)),
      drift: num(e.drift, num(f.speed, d.drift))
    };
    for (const [k, [lo, hi]] of Object.entries(LIMITS[key])) el[k] = clamp(el[k], lo, hi);
    el.tint = legacy ? null : normalizeTint(e.tint);
    out[key] = el;
  }
  return out;
}

export const isVisible = v => v.enabled && v.brightness > 0 && ELEMENTS.some(k => v[k].brightness > 0);

// Falloff (1 at the light, 0 at the distance) for k = distance / falloff distance; mirrors the shader.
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

// Falloff distance in px, unless the light sets one: a point light's radius, twice a spotlight's beam.
export function falloffDistance(vol, frame, pxPerUnit) {
  if (vol.distance > 0) return vol.distance * pxPerUnit;
  if (frame.lightType !== LIGHT_TYPE.spot) return frame.length;
  // Twice the reach keeps the pool lit: the light-to-target distance with a 3D beam, else the beam's reach on the floor.
  return 2 * (frame.beam ? frame.beam.dist : frame.length);
}

// A spotlight's 3D cone: h in px above the floor, unit axis light → target (z down negative), inner / outer
// half-angles in radians, dropoff. Null if anything is missing.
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

// Where the vertical line above floor point q runs inside a cone of half-angle acos(c) round `axis`: [t0, t1] or null.
// Units of the light's height: q from the point below the light; t = -1 is the floor, 0 the light.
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

// How brightly the air above floor point (dx, dy) glows seen from above, 0–1. Mirrors the shader's sum: n samples
// over the column inside the cone, × cos^dropoff, the falloff and 1 / distance; `blur` (px) caps 1 / distance.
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

// Column sums are divided by this (about the cone's width as an angle), so beams of any angle look alike.
export const beamNorm = beam => 2 * Math.tan(beam.outer);
// Soft saturation strength of the beam column.
export const BEAM_GAIN = 2;

// Unit vector a directional light travels along: Rotation 0 travels south, clockwise on screen.
export function travelDirection(rotationDeg) {
  const t = ((Number(rotationDeg) || 0) + 90) * Math.PI / 180;
  return [Math.cos(t), Math.sin(t)];
}

// Bounding box [x, y, w, h] of points, padded.
export function bbox(points, pad = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x; if (y < y0) y0 = y;
    if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  if (!Number.isFinite(x0)) return null;
  return [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
}

// Returns { lightType, origin, axis, length, spread, rect, mask } or null: mask is the flat clip polygon, rect the
// quad to draw [x, y, w, h]. Positions and radius are px; rotation is degrees.
export function volumeFrame(lightType, d) {
  const shape = pairs(d.shape);
  if (shape.length < 3) return null;

  if (lightType === "directional") {
    const r = d.sceneRect;
    if (!r) return null;
    const axis = travelDirection(d.rotation);
    return {
      lightType: LIGHT_TYPE.directional,
      origin: [r[0] + r[2] / 2, r[1] + r[3] / 2],
      axis, length: Math.hypot(r[2], r[3]), spread: 0, icon: d.icon ?? null,
      rect: [r[0], r[1], r[2], r[3]],
      mask: d.shape.slice()
    };
  }

  if (lightType === "spot" && d.target) {
    const dx = d.target.x - d.x, dy = d.target.y - d.y, dist = Math.hypot(dx, dy);
    // A spotlight pointing straight down reads from above as a round pool around the light.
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
        lightType: LIGHT_TYPE.spot, origin: [d.x, d.y], axis, length, spread, beam: normalizeBeam(d.beam),
        rect: bbox(hull, 2), mask: hull.flat()
      };
    }
    let far = 1;
    for (const [px, py] of shape) far = Math.max(far, Math.hypot(px - d.x, py - d.y));
    return {
      lightType: LIGHT_TYPE.point, origin: [d.x, d.y], axis: [1, 0], length: far, spread: 0,
      rect: [d.x - far, d.y - far, 2 * far, 2 * far], mask: d.shape.slice()
    };
  }

  const radius = Number(d.radius) || 0;
  if (radius <= 0) return null;
  return {
    lightType: LIGHT_TYPE.point, origin: [d.x, d.y], axis: [1, 0], length: radius, spread: 0,
    rect: [d.x - radius, d.y - radius, 2 * radius, 2 * radius],
    mask: d.shape.slice()
  };
}

// Two rects [x, y, w, h] intersected, or null.
export function intersectRect(a, b) {
  const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]), y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

// Overall brightness for the scene's darkness: full at night, `daylight` (0–1) at noon.
export function sceneAlpha(darkness, daylight) {
  const dk = clamp(Number(darkness) || 0, 0, 1);
  return clamp(Number(daylight) || 0, 0, 1) + (1 - clamp(Number(daylight) || 0, 0, 1)) * dk;
}

// Directional rays fan from an apex far upstream on the line through the light's arrow (or the scene centre), where
// the scene's diagonal spans `fanDeg`. dist 0 means parallel rays.
export function fanApex(frame, fanDeg) {
  if (frame?.lightType !== LIGHT_TYPE.directional || !(fanDeg > 0)) return { dist: 0, apex: [0, 0] };
  const [cx, cy] = frame.icon ?? frame.origin;
  const diag = Math.hypot(frame.rect[2], frame.rect[3]);
  const dist = diag / (2 * Math.tan((Math.min(fanDeg, LIMITS.fan[1]) * Math.PI / 180) / 2));
  return { dist, apex: [cx - frame.axis[0] * dist, cy - frame.axis[1] * dist] };
}

// A spotlight's beam samples, 3 to `max`, from the beam's length in screen px. `current` adds hysteresis, so
// zooming leaves the count steady.
export function beamSamples(screenLength, max, current = null) {
  const raw = Math.min(max, Math.max(3, screenLength / 40));
  if (current !== null && Math.abs(raw - current) < 0.75) return Math.min(current, max);
  return Math.min(max, Math.max(3, Math.round(raw)));
}

// Specks sit 0.25–0.75 into their cell and wobble ±0.12, so only specks wider than 0.13 of a cell reach a neighbour.
export function motesWide(grid, density, scale) {
  const cell = grid / (1 + 4 * density);
  const maxRadius = Math.max(grid * 0.035 * scale * 1.6, 1.5);
  return maxRadius > 0.13 * cell;
}

// The walls crossing a spotlight's beam, nearest the lamp first, at most `max` (the shader's MAX_WALLS). Returns seg
// relative to the lamp and z in beam height units (0 the lamp, −1 the floor, ±1e4 for none).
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
    // Only walls crossing the beam's hull take a slot; walls beside it would fill the slots first.
    if (poly && !segmentMeetsConvex(w.ax, w.ay, w.bx, w.by, poly)) continue;
    const dist = segDistance(lamp.x, lamp.y, w.ax, w.ay, w.bx, w.by);
    const zb = Number.isFinite(bottom) ? Math.max(-1e4, (bottom - lamp.z) / H) : -1e4;
    const zt = Number.isFinite(top) ? Math.min(1e4, (top - lamp.z) / H) : 1e4;
    out.push({ dist, id: w.id ?? null, s: [w.ax - lamp.x, w.ay - lamp.y, w.bx - lamp.x, w.by - lamp.y], z: [zb, zt] });
  }
  // A wall and an edge on top of it count once.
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

// Does segment a–b touch a convex polygon ([[x, y], …], either winding)?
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

// How much of a spotlight's beam is at (x, y) at a height (scene units): 0 outside its cone, 1 inside its inner cone.
function beamAt({ beam, origin, floorZ = 0 }, x, y, height, pxPerUnit) {
  const cosInner = Math.cos(beam.inner), cosOuter = Math.cos(beam.outer);
  const z = (height - floorZ) * pxPerUnit - beam.h;   // below the lamp: negative
  const vx = x - origin[0], vy = y - origin[1], len = Math.hypot(vx, vy, z) || 1;
  const c = (vx * beam.axis[0] + vy * beam.axis[1] + z * beam.axis[2]) / len;
  return clamp((c - cosOuter) / Math.max(cosInner - cosOuter, 1e-4), 0, 1);
}

const BEAM_STEPS = 8;

// How much of a token's height, `bottom` to `top` at its centre, is inside a spotlight's beam, 0–1. An entry with no
// beam covers it all.
export function beamCoverage(entry, x, y, bottom, top, pxPerUnit) {
  if (!entry.beam) return 1;
  let sum = 0;
  for (let i = 0; i < BEAM_STEPS; i++) sum += beamAt(entry, x, y, bottom + (top - bottom) * (i + 0.5) / BEAM_STEPS, pxPerUnit);
  return Math.min(1, sum / BEAM_STEPS * 1.5);   // most of a token in the beam: fully in
}

// Whether a spotlight's beam passes over a token, between its top and the lamp, 0–1.
export function beamOver(entry, x, y, top, pxPerUnit) {
  if (!entry.beam) return 0;
  const lamp = (entry.floorZ ?? 0) + entry.beam.h / pxPerUnit;
  if (!(lamp > top)) return 0;
  let most = 0;
  for (let i = 0; i < BEAM_STEPS; i++) most = Math.max(most, beamAt(entry, x, y, top + (lamp - top) * (i + 0.5) / BEAM_STEPS, pxPerUnit));
  return most;
}

// `v` rounded up to a multiple of `step`, and at least one step.
export const roundUp = (v, step) => Math.max(step, Math.ceil(v / step) * step);
