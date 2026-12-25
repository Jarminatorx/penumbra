import { projMap } from "../../core/frame-map.js";
import { UNIT, coreZoom } from "../../core/gobo/frame.js";
import { gridSize } from "../../host/scene/canvas.js";
import { layerShaders } from "../../host/render/shader-patch.js";
import * as fx from "../../../node_modules/panel-kit/lib/motion.js";

// Pulse, Spin and Drift are one map per frame on the CPU, composed with the gobo's frame; Swirl and Ripple warp per pixel.
// Light square → image, as fx.js's { a, b, c, d, tx, ty }.
function frameMap(L, frame) {
  const m = projMap(L, frame);
  return { a: m.pnProjA[0], c: m.pnProjA[1], b: m.pnProjA[2], d: m.pnProjA[3], tx: m.pnProjB[0], ty: m.pnProjB[1] };
}

// Each light keeps a time per motion, rescaled when its speed changes, so the image carries on from where it is.
const SPEED_OF = { spin: "spin", drift: "drift", pulse: "pulseSpeed", ripple: "rippleSpeed", swirl: "swirlSpeed" };
const clocks = new Map();
// Seconds; with no key every motion gets t.
export function motionTimes(key, look, t) {
  const out = {};
  let c = key === null || key === undefined ? null : clocks.get(key);
  if (!c && key !== null && key !== undefined) { c = {}; clocks.set(key, c); }
  for (const [m, field] of Object.entries(SPEED_OF)) {
    if (!c) { out[m] = t; continue; }
    const sp = Number(look?.[field]) || 0;
    let e = c[m];
    if (!e) e = c[m] = { s: sp, tau: t, t }; // first seen: the light's own phase
    else {
      const tau = e.tau + (t - e.t);
      e.tau = sp === e.s ? tau : sp && e.s ? e.s * tau / sp : 0;
      e.s = sp; e.t = t;
    }
    out[m] = e.tau;
  }
  return out;
}
// Pulse, Spin and Drift each run at their own time.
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
function warpUniforms(look, T, size, map) {
  const U = fx.fxUniforms(look, T.ripple, size, map);
  const flow = fx.swirlFlow(look, T.swirl);
  U.D = [flow.a, flow.b, flow.mix, flow.on ? 1 : 0];
  return U;
}

export function motionAt(a, t) {
  const g = gridSize();
  const T = motionTimes(a.clock ?? a.id ?? null, a.cfg.fx, t);
  if (a.polar) {
    const look = a.cfg.fx, r = Math.max(1, a.L.r);
    // One copy is the circle's share across and the radius up, in grid squares so speeds read the same on any light.
    const size = { w: 2 * Math.PI * r / Math.max(1, a.cfg.copies) / g, h: r / g };
    const turn = (((look.spin * T.spin + (a.cfg.rotation || 0)) / 360) * a.cfg.copies) % Math.max(1, a.cfg.copies);
    const outRaw = (look.drift * g * T.drift) / r;
    const out = outRaw % 1;
    const U = warpUniforms({ ...look, swirl: 0, swirlSpeed: 0 }, { ...T, swirl: 0 }, size, null);
    // Two turns of the twist crossfade, so the vortex turns for ever without winding up.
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
  // A spotlight's slide: the image map follows the projective one, and the shader divides by w.
  let A4 = [m.a, m.c, m.b, m.d], B2 = [m.tx, m.ty], W3 = [0, 0, 0];   // w − 1 (0: flat)
  if (P) {
    const qx = [0, 1, 2].map(i => m.a * P.s[i] + m.c * P.t[i] + m.tx * P.w[i]);
    const qy = [0, 1, 2].map(i => m.b * P.s[i] + m.d * P.t[i] + m.ty * P.w[i]);
    A4 = [qx[0], qx[1], qy[0], qy[1]]; B2 = [qx[2], qy[2]]; W3 = [P.w[0], P.w[1], P.w[2] - 1];
  }
  return { pnGoboA: new Float32Array(A4), pnGoboB: new Float32Array(B2), pnGoboP: new Float32Array(W3), pnGoboFlow: new Float32Array(4),
    pnGoboFxA: new Float32Array(U.A), pnGoboFxB: new Float32Array(U.B), pnGoboFxC: new Float32Array(U.C), pnGoboFxD: new Float32Array(U.D), pnGoboFxTile: fx.tileIndex(a.cfg.fx.tile) };
}

// light source → what moves its gobo
const animated = new Map();
// fx.js adds the light's phase so neighbours run out of step.
export const nowSeconds = (id = null) => fx.fxTime({ id });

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
