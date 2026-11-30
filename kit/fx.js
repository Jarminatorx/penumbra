/**
 * Panel kit: image motion (fx.js, kit 1.8.0). Pure: no Foundry, no DOM, no PIXI.
 *
 * The motions Penumbra's gobos and Wall Murals' murals share: Pulse, Spin, Drift (+ Direction), Swirl, Ripple, and
 * Tile (off / repeat / mirror). Each module still decides where an image is read (Penumbra: a gobo's map in its light
 * shader; Murals: a mural's image along its wall) and its own placement (Offset, Scale, Rotation, Fit). This file
 * gives the same maths to both, in two halves:
 *
 * 1. fxMove(look, t, size) (CPU, once per frame): Pulse, Spin and Drift together as one 2D affine map in image
 *    space, the same at every pixel. The module composes it with its own placement and sends the result as its
 *    uniforms, so these three cost nothing per pixel.
 * 2. FX_WARP_GLSL (per pixel): the motions that bend the image, Swirl then Ripple, on q after the module's map and
 *    before tiling, then fxTile. With both at 0, one uniform test skips the warp. fxWarp / fxWarpU are its CPU twin
 *    (tests and the preview card); GPU and CPU agree.
 *
 * Image space `q`: 0–1 across one copy of the image (x along it, y down it), its middle (0.5, 0.5), before tiling.
 * `size = { w, h }`: one copy's size in grid squares, so Drift, Ripple's wavelength and the turns read the same on a
 * 5 ft gobo and a 40 ft wall, and turns keep their shape on an image that isn't square. `t`: seconds on the module's
 * own clock (each client its own; fxTime + phaseOf keep neighbours out of step).
 *
 * The order (each on the result of the one before):
 *   (1) the module's placement, then Pulse (scale about the middle), Spin (turn about it), Drift (slide along the
 *       image's own axes as its Rotation sets them, so Spin doesn't steer it): fxMove, one map;
 *   (2) Swirl (a twist growing towards the whole image's middle: the frame's middle, never each copy's);
 *   (3) Ripple (a wobble of where the image is read, and a shimmer: a light multiplier in its troughs);
 *   (4) Tile: off (outside 0–1 is the module's Fill), repeat, or mirror (every other copy flipped: seamless).
 * Directions follow Rotation's: positive turns clockwise on screen (y down), as the image appears.
 */

export const FX_VERSION = 1;
/** Ripple's push at Ripple 1: this many squares per square of wavelength (Murals' old look: 0.02 of an image, 3 waves across it). */
export const RIPPLE_AMP = 0.06;
/** How much the light dims in Ripple's troughs, at Ripple 1. */
export const RIPPLE_SHIMMER = 0.25;
export const TILE_MODES = Object.freeze(["off", "repeat", "mirror"]);
export const PULSE_SHAPES = Object.freeze(["sine", "beat"]);

/** Every control, 0 = off: an image without them looks as it did. */
export const FX_DEFAULTS = Object.freeze({
  spin: 0, drift: 0, driftAngle: 0,
  pulse: 0, pulseSpeed: 0.5, pulseShape: "sine",
  swirl: 0, swirlRadius: 0.8, swirlSpeed: 0,
  ripple: 0, rippleSize: 1, rippleSpeed: 0.12, rippleAngle: null,
  tile: "off"
});
export const FX_KEYS = Object.freeze(Object.keys(FX_DEFAULTS));

/** Ranges for the rows and fxLook's clamps. scale: shown × this (a share shown as %). none: blank has a meaning. */
export const FX_RANGES = Object.freeze({
  spin: { min: -360, max: 360, step: 1, unit: "°/s" },
  drift: { min: 0, max: 10, step: 0.05, unit: "sq/s", mid: 1 },
  driftAngle: { min: 0, max: 360, step: 5, unit: "°" },
  pulse: { min: 0, max: 0.5, step: 0.01, unit: "%", scale: 100 },
  pulseSpeed: { min: 0.05, max: 4, step: 0.05, unit: "/s", mid: 0.5 },
  pulseShape: { options: PULSE_SHAPES },
  swirl: { min: -720, max: 720, step: 5, unit: "°" },
  swirlRadius: { min: 0.05, max: 1.5, step: 0.05, unit: "%", scale: 100 },
  swirlSpeed: { min: -360, max: 360, step: 1, unit: "°/s" },
  ripple: { min: 0, max: 1, step: 0.05, unit: "%", scale: 100 },
  rippleSize: { min: 0.1, max: 10, step: 0.1, unit: "sq", mid: 1 },
  rippleSpeed: { min: 0, max: 2, step: 0.01, unit: "/s" },
  rippleAngle: { min: 0, max: 360, step: 5, unit: "°", none: true },
  tile: { options: TILE_MODES }
});

/** English texts for the rows (a module passes its own, localized, to kit.rows.fx). */
export const FX_TEXT = Object.freeze({
  spin: "Spin", spinHint: "Turns the image about its middle, in degrees a second (negative: the other way).",
  drift: "Drift", driftHint: "Slides the image along, in grid squares a second. Only while it tiles.",
  driftAngle: "Direction", driftAngleHint: "Which way Drift slides: 0° along the image, 90° down it (as Rotation turns it).",
  pulse: "Pulse", pulseHint: "The image grows and shrinks about its middle by this much.",
  pulseSpeed: "Pulse speed", pulseSpeedHint: "Pulses a second.",
  pulseShape: "Pulse shape", pulseShapeHint: "Smooth breathing, or a heartbeat (a quick rise, a slow fall).",
  pulseShape_sine: "Breathing", pulseShape_beat: "Heartbeat",
  swirl: "Swirl", swirlHint: "Twists the image towards its middle by this many degrees (none at its edge).",
  swirlRadius: "Swirl size", swirlRadiusHint: "How far the twist reaches, as a share of half the image.",
  swirlSpeed: "Swirl speed", swirlSpeedHint: "Keeps winding the twist, in degrees a second: a whirlpool, a portal.",
  ripple: "Ripple", rippleHint: "Wobbles the image like water or old glass, and dims its troughs a little.",
  rippleSize: "Ripple size", rippleSizeHint: "The length of one wave, in grid squares.",
  rippleSpeed: "Ripple speed", rippleSpeedHint: "Waves a second (0: still, like crown glass).",
  rippleAngle: "Ripple direction", rippleAngleHint: "Waves running one way (a stream, a flag), or standing (both ways) at the far right.",
  rippleAngle_none: "Standing",
  tile: "Tile", tileHint: "Outside the image: nothing, copies of it, or copies flipped in turn (no seams).",
  tile_off: "Off", tile_repeat: "Repeat", tile_mirror: "Mirror"
});

const num = (v, d, lo, hi) => {
  const x = v === null || v === undefined || v === "" || typeof v === "boolean" ? NaN : Number(v);
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d;
};
const RAD = Math.PI / 180, TAU = 2 * Math.PI;
const fract = x => x - Math.floor(x);
const modp = (x, p) => x - p * Math.floor(x / p);   // GLSL's mod (always 0 … p)
const smooth01 = x => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };

/** A Tile setting from anything older: true / "true" / 1 → repeat; false / 0 / blank → off; a mode as it is. */
export function tileOf(v, repeat) {
  if (TILE_MODES.includes(v)) return v;
  if (v === true || v === "true" || v === 1 || v === "1") return "repeat";
  if (v === undefined && (repeat === true || repeat === "true" || repeat === 1)) return "repeat";
  return "off";
}

/** Clamp and fill: every key present, numbers within range, Tile a mode (reads `repeat` / old booleans), rippleAngle null = standing. */
export function fxLook(o = {}) {
  const out = {};
  for (const k of FX_KEYS) {
    const r = FX_RANGES[k], v = o?.[k];
    if (k === "tile") out.tile = tileOf(v, o?.repeat);
    else if (k === "pulseShape") out.pulseShape = PULSE_SHAPES.includes(v) ? v : "sine";
    else if (k === "rippleAngle") out.rippleAngle = v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : modp(Number(v), 360);
    else if (k === "driftAngle") out.driftAngle = Number.isFinite(Number(v)) && v !== "" && v !== null ? modp(Number(v), 360) : 0;
    else out[k] = num(v, FX_DEFAULTS[k], r.min, r.max);   // blank: the default; out of range: its nearest end
  }
  return out;
}

/** Whether anything moves (for a preview's Play and a module's ticker). */
export function fxMoving(o = {}) {
  const L = fxLook(o);
  return !!(L.spin || (L.drift && L.tile !== "off") || L.pulse || L.swirlSpeed || (L.ripple && L.rippleSpeed));
}

/** Pulse's scale at t (1: as placed). sine: smooth; beat: a quick rise, a slow fall. */
export function pulseScale(o, t = 0) {
  const L = o && "pulseShape" in o && "tile" in o ? o : fxLook(o);
  if (!L.pulse) return 1;
  const u = fract(L.pulseSpeed * t);
  let w;
  if (L.pulseShape === "beat") {
    const k = 0.15;   // the rise: the first 15% of each beat
    const v = u < k ? Math.sin(Math.PI / 2 * u / k) : ((1 - u) / (1 - k)) ** 3;
    w = 2 * v - 1;
  } else w = Math.sin(TAU * u);
  return Math.max(0.05, 1 + L.pulse * w);
}

/** Swirl's falloff at distance r of a reach `radius` (the same units): 1 at the middle, 0 at the reach and past it, smooth. */
export function swirlFalloff(r, radius) { return radius > 0 ? 1 - smooth01(r / radius) : 0; }

/** A stable share 0–1 for an id (a light's, a wall's): adding phaseOf(id) × a span keeps neighbours out of step. */
export function phaseOf(id) {
  let h = 2166136261;
  for (const ch of String(id ?? "")) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return (h >>> 0) / 4294967296;
}

/**
 * Seconds for the motions: since `epoch` (ms, this client's own clock; default: since the page loaded), plus the id's
 * phase (up to `span` seconds). Keep t small: Swirl speed winds the twist without end, and a shader's 32-bit floats
 * hold it to about 0.0005 of an image after an hour of t (tested), coarser after days. Never pass Date.now() since
 * 1970 as t; Spin, Drift, Pulse and Ripple are wrapped on the CPU and don't mind.
 */
export function fxTime({ now = globalThis.performance?.now?.() ?? Date.now(), epoch = 0, id = null, span = 600 } = {}) {
  return (now - epoch) / 1000 + (id === null ? 0 : phaseOf(id) * span);
}

/**
 * Pulse, Spin and Drift at t, as one affine map in image space, for sampling: the module computes q from its own
 * placement as now, then reads the image at
 *   q' = (a·q.x + c·q.y + tx,  b·q.x + d·q.y + ty)   (map.apply(q))
 * which shows the image pulsed, spun about its middle and drifted. (The PIXI Matrix layout: a b c d tx ty.) Drift
 * only while it tiles, wrapped to one copy (two with mirror), so numbers stay small. A module that moves its
 * placement instead (Murals' animatedLook) can read the parts: scale, angle (degrees), shift ({ x, y }, shares).
 * center: where the frame's middle reads the image (for the warp's Swirl, which stays on it whatever Drift does).
 */
export function fxMove(o, t = 0, size = { w: 1, h: 1 }) {
  const L = fxLook(o);
  const w = Number(size?.w) > 0 ? Number(size.w) : 1, h = Number(size?.h) > 0 ? Number(size.h) : 1;
  const p = pulseScale(L, t);
  const deg = L.spin ? modp(L.spin * t + 180, 360) - 180 : 0;
  const th = deg * RAD, cs = Math.cos(th), sn = Math.sin(th);
  let sx = 0, sy = 0;
  if (L.drift && L.tile !== "off") {
    const dist = L.drift * t, a = L.driftAngle * RAD, period = L.tile === "mirror" ? 2 : 1;
    sx = modp(Math.cos(a) * dist / w, period); sy = modp(Math.sin(a) * dist / h, period);
  }
  // Sampling: q' = m + (1/p) · S⁻¹ R(−θ) S · (q − m − shift), S = diag(w, h) (turns keep their shape).
  const a = cs / p, c = sn * (h / w) / p, b = -sn * (w / h) / p, d = cs / p;
  const mx = 0.5 + sx, my = 0.5 + sy;
  const tx = 0.5 - (a * mx + c * my), ty = 0.5 - (b * mx + d * my);
  const map = {
    a, b, c, d, tx, ty, scale: p, angle: deg, shift: { x: sx, y: sy },
    center: { x: a * 0.5 + c * 0.5 + tx, y: b * 0.5 + d * 0.5 + ty },
    moving: !!(L.spin || L.pulse || (L.drift && L.tile !== "off")),
    apply(q) { const x = q.x ?? q[0], y = q.y ?? q[1]; return { x: a * x + c * y + tx, y: b * x + d * y + ty }; },
    /** This map after the module's own (another { a, b, c, d, tx, ty } giving q): one map to send as uniforms. */
    after(m) { return { a: a * m.a + c * m.b, b: b * m.a + d * m.b, c: a * m.c + c * m.d, d: b * m.c + d * m.d, tx: a * m.tx + c * m.ty + tx, ty: b * m.tx + d * m.ty + ty }; }
  };
  return map;
}

/**
 * The warp's uniforms at t: three vec4s for FX_WARP_GLSL's fxWarp (and fxWarpU).
 *   A = (twist, swirlRadius, ripple, rippleSize): twist in radians at the middle (Swirl + Swirl speed × t; not
 *       wrapped, as a wrap would jump: keep t small, see fxTime);
 *   B = (ripple phase in radians, cos, sin of Ripple's direction, mode: −1 no warp, 0 standing waves, 1 travelling);
 *   C = (centre x, centre y, w, h): the frame's middle as fxMove reads it, and one copy's size in squares.
 * Pass the frame's map (fxMove's) so the twist stays on the frame's middle; without it, the image's middle.
 */
export function fxUniforms(o, t = 0, size = { w: 1, h: 1 }, map = null) {
  const L = fxLook(o);
  const w = Number(size?.w) > 0 ? Number(size.w) : 1, h = Number(size?.h) > 0 ? Number(size.h) : 1;
  const twist = (L.swirl + L.swirlSpeed * t) * RAD;
  const ripple = L.ripple;
  const on = twist !== 0 || ripple > 0;
  const travel = L.rippleAngle !== null;
  const ra = (L.rippleAngle ?? 0) * RAD;
  const centre = map?.center ?? { x: 0.5, y: 0.5 };
  return {
    A: [twist, L.swirlRadius, ripple, L.rippleSize],
    B: [TAU * fract(L.rippleSpeed * t), Math.cos(ra), Math.sin(ra), on ? (travel ? 1 : 0) : -1],
    C: [centre.x, centre.y, w, h]
  };
}

/** One frame's worth: the move map, the warp's uniforms, and whether anything moves. */
export function fxFrame(o, t = 0, size = { w: 1, h: 1 }) {
  const map = fxMove(o, t, size);
  return { map, uniforms: fxUniforms(o, t, size, map), moving: fxMoving(o) };
}

/**
 * The warp on the CPU, on packed uniforms, step for step as FX_WARP_GLSL's fxWarp: Swirl, then Ripple.
 * q: { x, y } after the module's map. → { x, y, k } (k: Ripple's shimmer, multiply the light by it). Tile after it.
 */
export function fxWarpU(q, U) {
  let x = q.x ?? q[0], y = q.y ?? q[1];
  const [A0, A1, A2, A3] = U.A, [B0, B1, B2, B3] = U.B, [C0, C1, C2, C3] = U.C;
  if (B3 < -0.5) return { x, y, k: 1 };
  if (A0 !== 0) {
    const vx = x - C0, vy = y - C1;
    const rho = Math.hypot(vx * 2, vy * 2) / Math.max(A1, 1e-4);
    const ang = A0 * (1 - smooth01(rho));
    const cs = Math.cos(ang), sn = Math.sin(ang);
    const wx = vx * C2, wy = vy * C3;
    x = C0 + (cs * wx + sn * wy) / C2; y = C1 + (-sn * wx + cs * wy) / C3;
  }
  let k = 1;
  if (A2 !== 0) {
    const X = x * C2, Y = y * C3, kw = TAU / Math.max(A3, 1e-4), amp = RIPPLE_AMP * A3 * A2;
    let dx, dy;
    if (B3 < 0.5) {
      dx = amp * Math.sin(kw * Y + B0);
      dy = amp * Math.sin(kw * (4 / 3) * X - 0.7 * B0);
      k = 1 - RIPPLE_SHIMMER * A2 * (0.5 + 0.5 * Math.sin(kw * (5 / 3) * X + B0) * Math.sin(kw * (4 / 3) * Y - 0.7 * B0));
    } else {
      const wv = Math.sin(kw * (X * B1 + Y * B2) - B0);
      dx = -B2 * amp * wv; dy = B1 * amp * wv;
      k = 1 - RIPPLE_SHIMMER * A2 * (0.5 + 0.5 * wv);
    }
    x += dx / C2; y += dy / C3;
  }
  return { x, y, k };
}

/** The warp on the CPU from a look (fxWarpU with fxFrame's uniforms). */
export function fxWarp(q, o, t = 0, size = { w: 1, h: 1 }) {
  return fxWarpU(q, fxFrame(o, t, size).uniforms);
}

/** Tile on q: "off" (as it is: outside 0–1 is the module's Fill), "repeat", "mirror". mode: a name or 0 / 1 / 2. */
export function fxTile(q, mode) {
  const m = typeof mode === "number" ? mode : Math.max(0, TILE_MODES.indexOf(mode));
  const x = q.x ?? q[0], y = q.y ?? q[1];
  if (m === 1) return { x: fract(x), y: fract(y) };
  if (m === 2) return { x: 1 - Math.abs(modp(x, 2) - 1), y: 1 - Math.abs(modp(y, 2) - 1) };
  return { x, y };
}
/** Tile's number for the shader's fxTile (0 off, 1 repeat, 2 mirror). */
export const tileIndex = mode => Math.max(0, TILE_MODES.indexOf(tileOf(mode)));

/**
 * The warp and Tile in GLSL (ES 1.00 and 3.00 alike): include it once in a shader, call it once per sample.
 *   float k; vec2 q2 = fxTile(fxWarp(q, uFxA, uFxB, uFxC, k), uFxTile);   // k: multiply the light by it
 * Declare the uniforms yourself (any names; fxUniformsGlsl("uFx") writes them) and send fxUniforms(…).A / .B / .C
 * and tileIndex(look.tile). One uniform test skips everything when Swirl and Ripple are 0.
 */
export const FX_WARP_GLSL = `
// Panel kit fx v${FX_VERSION} (fx.js): Swirl, then Ripple, then Tile. Keep in step with fxWarpU.
vec2 fxWarp(vec2 q, vec4 fxA, vec4 fxB, vec4 fxC, out float shimmer) {
  shimmer = 1.0;
  if (fxB.w < -0.5) return q;
  if (fxA.x != 0.0) {
    vec2 v = q - fxC.xy;
    float rho = length(v * 2.0) / max(fxA.y, 1e-4);
    float ang = fxA.x * (1.0 - smoothstep(0.0, 1.0, rho));
    float cs = cos(ang), sn = sin(ang);
    vec2 w = v * fxC.zw;
    q = fxC.xy + vec2(cs * w.x + sn * w.y, -sn * w.x + cs * w.y) / fxC.zw;
  }
  if (fxA.z != 0.0) {
    vec2 P = q * fxC.zw;
    float kw = 6.283185307179586 / max(fxA.w, 1e-4);
    float amp = ${RIPPLE_AMP.toFixed(4)} * fxA.w * fxA.z;
    vec2 d;
    if (fxB.w < 0.5) {
      d = amp * vec2(sin(kw * P.y + fxB.x), sin(kw * (4.0 / 3.0) * P.x - 0.7 * fxB.x));
      shimmer = 1.0 - ${RIPPLE_SHIMMER.toFixed(4)} * fxA.z * (0.5 + 0.5 * sin(kw * (5.0 / 3.0) * P.x + fxB.x) * sin(kw * (4.0 / 3.0) * P.y - 0.7 * fxB.x));
    } else {
      float wv = sin(kw * (P.x * fxB.y + P.y * fxB.z) - fxB.x);
      d = amp * wv * vec2(-fxB.z, fxB.y);
      shimmer = 1.0 - ${RIPPLE_SHIMMER.toFixed(4)} * fxA.z * (0.5 + 0.5 * wv);
    }
    q += d / fxC.zw;
  }
  return q;
}
vec2 fxTile(vec2 q, float mode) {
  if (mode > 1.5) return 1.0 - abs(mod(q, 2.0) - 1.0);
  if (mode > 0.5) return fract(q);
  return q;
}
`;

/** Uniform declarations for the warp: uFxA, uFxB, uFxC (vec4) and uFxTile (float), under any prefix. */
export const fxUniformsGlsl = (name = "uFx") => `uniform vec4 ${name}A;\nuniform vec4 ${name}B;\nuniform vec4 ${name}C;\nuniform float ${name}Tile;\n`;
