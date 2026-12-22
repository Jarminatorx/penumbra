import { projMap } from "../../core/frame-map.js";
import { UNIT, coreZoom } from "../../core/gobo/frame.js";
import { gridSize } from "../../host/scene/canvas.js";
import { layerShaders } from "../../host/render/shader-patch.js";
import * as fx from "../../../node_modules/panel-kit/fx.js";

/*
 * Motion (0.50.25, kit fx.js): Pulse, Spin and Drift as one map a frame on the CPU, composed with the gobo's own
 * (its frame, placed by Offset and Rotation); Swirl and Ripple per pixel (the warp's uniforms). One copy's size in
 * grid squares, so speeds and Ripple's wavelength read the same on any light.
 */
/** A frame's image map (light square → image) as fx.js's { a, b, c, d, tx, ty }. */
function frameMap(L, frame) {
  const m = projMap(L, frame);
  return { a: m.pnProjA[0], c: m.pnProjA[1], b: m.pnProjA[2], d: m.pnProjA[3], tx: m.pnProjB[0], ty: m.pnProjB[1] };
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

/** Moving gobos: light source → what moves it. */
const animated = new Map();
/** Seconds on this client's clock since the page loaded, plus the light's phase (kit fx.js: neighbours out of step). */
export const nowSeconds = (id = null) => fx.fxTime({ id });

/** Each frame: move the moving gobos (their light's layer shaders). */
export function animate() {
  if (!animated.size) return;
  for (const [src, a] of animated) {
    if (!src || src.destroyed || !src.layers) { animated.delete(src); continue; }
    const v = motionAt(a, nowSeconds(a.id));
    for (const { uniforms: u } of layerShaders(src)) {
      if (!("pnGoboOn" in u) || !(u.pnGoboOn > 0)) continue;
      for (const [k, val] of Object.entries(v)) {
        if (!(k in u)) continue;
        if (typeof val === "number") u[k] = val;
        else if (u[k] instanceof Float32Array && u[k].length === val.length) u[k].set(val); else u[k] = new Float32Array(val);
      }
    }
  }
}

/** A light's gobo moves by `a` from now on, or (still) stops being moved. */
export function setMoving(source, a) {
  if (fx.fxMoving(a.cfg.fx)) animated.set(source, a);
  else animated.delete(source);
}

export function stopMoving(source) {
  animated.delete(source);
}

export function forgetMotion() {
  animated.clear();
  clocks.clear();
}
