import { scaleStep, snapGrid, turn } from "../../../node_modules/panel-kit/lib/snap.js";
import { FLAT_SQUARES } from "../../core/gobo/frame.js";
import { goboGeometry } from "./gobo-geometry.js";

const L = k => game.i18n.localize(`PENUMBRA.Gobo.Preview.${k}`);
const round4 = v => Math.round(v * 1e4) / 1e4;
// Offset snaps in quarters of the image.
const SNAP_STEP = 0.25;
const clampOff = v => Math.min(4, Math.max(-4, v));

const UNIT_FRAME = { a: 1, b: 1, ux: 1, uy: 0 };
const dragFrame = geo => geo?.base ?? geo?.frame ?? UNIT_FRAME;
const floorAxis = b => (b.fdir ? [b.fdir[0], b.fdir[1]] : [b.ux ?? 1, b.uy ?? 0]);

// Omni: the angle the pointer has turned round the light since the drag began.
function turnOmni(ctl, e) {
  const a1 = Math.atan2(e.point.y, e.point.x), a0 = Math.atan2(e.start.y, e.start.x);
  let r = e.state.rot + (a1 - a0) * 180 / Math.PI;
  if (e.snap) r = Math.round(r / 15) * 15;
  r = ((r + 540) % 360) - 180;
  ctl.set({ rotation: round4(r) });
  return { snapText: e.snap && r % 15 === 0 ? `${r}°` : "" };
}

function snapText(sx, sy) {
  if (sx === null && sy === null) return "";
  return sx === 0 && sy === 0 ? L("SnapMiddle") : L("SnapGrid");
}

// Offset is in shares of the scaled image, so a quarter step is 0.25 at any Scale.
function snapped(e, x, y) {
  const S = e.state, near = e.near.scene;
  const sx = snapGrid(x, SNAP_STEP, near / (2 * S.a)), sy = snapGrid(y, SNAP_STEP, near / (2 * S.b));
  return { x: sx === null ? x : sx, y: sy === null ? y : sy, text: snapText(sx, sy) };
}

function slideImage(ctl, e) {
  const S = e.state;
  const x = S.ox + (e.tx * S.ux + e.ty * S.uy) / (2 * S.a);
  const y = S.oy + (-e.tx * S.uy + e.ty * S.ux) / (2 * S.b);
  const to = e.snap ? snapped(e, x, y) : { x, y, text: "" };
  ctl.set({ offsetX: round4(clampOff(to.x)), offsetY: round4(clampOff(to.y)) });
  return { snapText: to.text };
}

// A Flat point light's Scale is FLAT_SQUARES squares at 1, so it snaps onto 1 as a spotlight's does.
const SCALE_RANGE = { spot: [0.05, 8], flat: [0.25 / FLAT_SQUARES, 80 / FLAT_SQUARES], directional: [0.25, 80] };
const SNAPS_ONTO_ONE = ["spot", "flat"];

function stepScale(v, e, form) {
  const [lo, hi] = SCALE_RANGE[form];
  const stepped = scaleStep(Math.abs(v), e.factor, e.snap && SNAPS_ONTO_ONE.includes(form));
  return Math.sign(v || 1) * Math.min(hi, Math.max(lo, stepped));
}

export const handle = {
  begin(ctl) {
    const geo = goboGeometry(ctl);
    const b = dragFrame(geo);
    // A spotlight's frame lies on its slide: scene-px drags go through the slide's scale and its axis's floor direction.
    const k = b.k ?? 1, [ux, uy] = floorAxis(b);
    return { geo, ox: ctl.num("offsetX", 0), oy: ctl.num("offsetY", 0), rot: ctl.num("rotation", 0), a: (Math.abs(b.a) || 1) * k, b: (Math.abs(b.b) || 1) * k, ux, uy };
  },
  drag(ctl, e) {
    if (!e.state?.geo) return null;
    return e.state.geo.form === "omni" ? turnOmni(ctl, e) : slideImage(ctl, e);
  },
  // Scroll scales X and Y by the same factor, each keeping its sign.
  scale(ctl, e) {
    const geo = goboGeometry(ctl);
    if (!geo || geo.form === "omni") return;
    const x = stepScale(geo.cfg.scaleX, e, geo.form);
    const y = geo.cfg.scaleY === geo.cfg.scaleX ? x : stepScale(geo.cfg.scaleY, e, geo.form);
    ctl.set({ scaleX: round4(x), scaleY: round4(y) });
  },
  turn(ctl, e) { ctl.set({ rotation: turn(ctl.num("rotation", 0), e.by, e.snap) }); },
  nudge(ctl, e) {
    const step = e.shift ? 1 : 0.05;
    ctl.set({ offsetX: round4(clampOff(ctl.num("offsetX", 0) + (e.x || 0) * step)), offsetY: round4(clampOff(ctl.num("offsetY", 0) + (e.y || 0) * step)) });
  }
};
