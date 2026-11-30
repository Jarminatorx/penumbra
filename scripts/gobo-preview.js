/**
 * The Gobo tab's preview card and its pop-out window (0.50.25), on the Panel kit's shell (kit.preview, kit 1.7.0).
 * The kit owns the card, the window, the controller (the sheet stays the one source of truth: every gesture sets the
 * sheet's own fields by name) and the handle; Penumbra owns what's drawn and how a gesture becomes fields.
 *
 * - What it draws: where the light lands. A spotlight: its pool (the image placed in it, the pool's edge marked).
 *   A point light: its circle, the image round it (Omni) or repeating (Flat). A directional light: a patch a few
 *   images wide round its arrow. Drawn on the CPU from the same maths as the shader (placedFrame, motionAt, kit
 *   fx.js's warp), from the sheet's values, so it shows what the fields say even with the sheet's Preview off.
 * - The handle: drag moves Offset X / Y (Omni: drag round the light turns Rotation); scroll: Size; Shift + scroll:
 *   Rotation; arrow keys: Offset. Snap: offsets onto 0 (and half images on a repeating pattern), Size onto 1
 *   (spotlight), turns in steps.
 *
 * Targets Foundry v14 only.
 */
import { MODULE_ID, lightKind } from "./shared.js";
import { kit } from "./panel.js";
import * as fx from "../kit/fx.js";
import { goboConfig, placedFrame, motionAt, zoomFrame, directionalGoboFrame, omniStretch, goboPixels, GOBO_DEFAULTS } from "./gobo.js";

const L = k => game.i18n.localize(`PENUMBRA.Gobo.Preview.${k}`);
const KEYS = ["image", "path", "zoom", "scale", "tile", "projection", "copies", "offsetX", "offsetY", "rotation", "strength", ...fx.FX_KEYS.filter(k => k !== "tile")];
const fieldName = k => `flags.${MODULE_ID}.gobo.${k}`;

/** The gobo as the sheet's fields have it now (blank fields: the saved value, else the default). */
function sheetGobo(ctl) {
  const doc = ctl?.doc;
  const saved = doc?.flags?.[MODULE_ID]?.gobo ?? {};
  const g = { ...saved };
  for (const k of KEYS) {
    if (!ctl.field(k)) continue;
    const v = ctl.value(k);
    g[k] = v === null || v === undefined ? (k in saved ? saved[k] : GOBO_DEFAULTS[k] ?? fx.FX_DEFAULTS[k] ?? null) : v;
  }
  return g;
}
/** A stand-in for the light's document with the sheet's gobo (the frame helpers read a document). */
function liveDoc(ctl) {
  const doc = ctl?.doc;
  if (!doc) return null;
  const flags = { ...(doc.flags ?? {}), [MODULE_ID]: { ...(doc.flags?.[MODULE_ID] ?? {}), gobo: sheetGobo(ctl) } };
  return { id: doc.id, x: doc.x, y: doc.y, elevation: doc.elevation, rotation: doc.rotation, config: doc.config, flags, documentName: "AmbientLight" };
}

/**
 * Where this light's gobo lands now: its kind, the light's square (L), the image's frame (placed: Offset and
 * Rotation), the area to show (scene px), the light's own outline (a pool polygon or a circle), the gobo config.
 */
export function goboGeometry(ctl) {
  const d = liveDoc(ctl);
  const src = ctl?.doc?.object?.lightSource;
  const cfg = d ? goboConfig(d) : null;
  if (!d || !src || !cfg) return null;
  const kind = lightKind(d);
  const grid = canvas?.dimensions?.size ?? 100;
  if (kind === "spot") {
    const base = src._pnGoboBase;
    if (!base?.frame) return null;
    const frame = placedFrame(zoomFrame(d, base.frame), cfg);
    const pts = base.pool ?? [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    if (!Number.isFinite(x0)) return null;
    return { kind, cfg, L: base.L, frame, polar: false, area: [x0, y0, x1 - x0, y1 - y0], outline: { poly: pts }, base: zoomFrame(d, base.frame) };
  }
  if (kind === "directional") {
    const base = src._pnGoboBase;
    if (!base?.dir) return null;
    const f = directionalGoboFrame(d, base.dir);
    const frame = placedFrame(f, cfg), half = 1.5 * Math.max(f.a, f.b);
    return { kind, cfg, L: base.L, frame, polar: false, area: [f.cx - half, f.cy - half, 2 * half, 2 * half], outline: null, base: f };
  }
  const r = src.radius || src.data?.dim || 1;
  const Lq = { x: src.data?.x ?? d.x, y: src.data?.y ?? d.y, r };
  const area = [Lq.x - r, Lq.y - r, 2 * r, 2 * r];
  if (cfg.projection === "flat") {
    const half = cfg.scale * grid / 2, f = { cx: Lq.x, cy: Lq.y, ux: 1, uy: 0, a: half, b: half };
    return { kind: "flat", cfg, L: Lq, frame: placedFrame(f, cfg), polar: false, area, outline: { circle: [Lq.x, Lq.y, r] }, base: f };
  }
  return { kind: "omni", cfg, L: Lq, frame: null, polar: true, area, outline: { circle: [Lq.x, Lq.y, r] }, stretch: omniStretch(r, src.data?.elevation ?? d.elevation), base: null };
}

const smooth01 = x => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
const wrap1 = x => x - Math.floor(x);
const mirror1 = x => 1 - Math.abs((x - 2 * Math.floor(x / 2)) - 1);

/** The card's picture: the image where the light lands (ImageData, w × h, of the area). */
function paint(geo, w, h, t, id) {
  const img = goboPixels(geo.cfg);
  const out = new ImageData(w, h);
  if (!img?.px) return { data: out, loading: !img };
  const [ax, ay, aw, ah] = geo.area, L0 = geo.L, R2 = 2 * L0.r;
  const a = { cfg: geo.cfg, L: L0, frame: geo.frame, polar: geo.polar, id };
  const u = motionAt(a, t);
  const U = { A: [...u.pnGoboFxA], B: [...u.pnGoboFxB], C: [...u.pnGoboFxC] };
  const tile = geo.polar ? Math.max(1, fx.tileIndex(geo.cfg.fx.tile)) : fx.tileIndex(geo.cfg.fx.tile);
  const px = img.px, iw = img.w, ih = img.h;
  const A = u.pnGoboA, B = u.pnGoboB;
  const copies = geo.cfg.copies, k = geo.stretch ?? 0;
  const radial = dd => (k > 0.01 ? Math.atan(k * dd) / Math.atan(k) : dd);
  const om = u.pnGoboOmni, mv = u.pnGoboMove;
  let o = 0;
  for (let j = 0; j < h; j++) {
    const sy = ay + (j + 0.5) / h * ah, v = (sy - (L0.y - L0.r)) / R2;
    for (let i = 0; i < w; i++, o += 4) {
      const sx = ax + (i + 0.5) / w * aw, uu = (sx - (L0.x - L0.r)) / R2;
      let gx, gy;
      if (geo.polar) {
        const cx = (uu - 0.5) * 2, cy = (v - 0.5) * 2, r = Math.hypot(cx, cy);
        const tw = om[1] ? om[1] * (1 - smooth01(r / Math.max(om[2], 1e-4))) : 0;
        gx = (Math.atan2(cy, cx) + tw) / (2 * Math.PI) * copies + mv[0];
        gy = radial(r / Math.max(om[0], 0.05)) - mv[1];
      } else {
        gx = A[0] * uu + A[1] * v + B[0]; gy = A[2] * uu + A[3] * v + B[1];
      }
      const q = fx.fxWarpU({ x: gx, y: gy }, U);
      let qx = q.x, qy = q.y;
      if (tile === 0) { if (qx < 0 || qy < 0 || qx > 1 || qy > 1) continue; }
      else if (tile === 2) { qx = mirror1(qx); qy = mirror1(qy); }
      else { qx = wrap1(qx); qy = wrap1(qy); }
      const ti = (Math.min(ih - 1, Math.floor(qy * ih)) * iw + Math.min(iw - 1, Math.floor(qx * iw))) * 4;
      out.data[o] = px[ti] * q.k; out.data[o + 1] = px[ti + 1] * q.k; out.data[o + 2] = px[ti + 2] * q.k; out.data[o + 3] = 255;
    }
  }
  return { data: out, loading: false };
}

const scratch = typeof document !== "undefined" ? document.createElement("canvas") : null;
const fmt = v => (Math.round(v * 10) / 10).toString();

/** The draw contract (kit.preview): the canvas drawn, the subject's box and scale, the marks, the readout. */
function draw(canvas, ctx) {
  const W = Math.max(1, Math.round(ctx.width)), H = Math.max(1, Math.round(ctx.height));
  canvas.width = W; canvas.height = H;
  const g2 = canvas.getContext("2d");
  g2.fillStyle = "#101114"; g2.fillRect(0, 0, W, H);
  const geo = goboGeometry(ctx.ctl);
  if (!geo) return { inner: { x: 0, y: 0, w: W, h: H }, scale: 1, note: L("NoLight") };
  const pad = 40;
  const [ax, ay, aw, ah] = geo.area;
  const s = Math.max(1e-6, Math.min((W - 2 * pad) / aw, (H - 2 * pad) / ah));
  const ox = W / 2 - (ax + aw / 2) * s, oy = H / 2 - (ay + ah / 2) * s;
  const X = x => ox + x * s, Y = y => oy + y * s;
  // The picture at a fraction of the canvas while something moves (cheap), at full size once it settles.
  const res = ctx.draft ? 0.5 : 1;
  const pw = Math.max(1, Math.round(aw * s * res)), ph = Math.max(1, Math.round(ah * s * res));
  const t = ctx.now !== null && ctx.now !== undefined ? fx.fxTime({ id: ctx.ctl?.doc?.id ?? null }) : 0;
  const pic = paint(geo, pw, ph, t, ctx.ctl?.doc?.id ?? null);
  if (scratch) {
    scratch.width = pw; scratch.height = ph;
    scratch.getContext("2d").putImageData(pic.data, 0, 0);
    g2.imageSmoothingEnabled = true;
    const path = new Path2D();
    if (geo.outline?.poly) geo.outline.poly.forEach(([x, y], i) => (i ? path.lineTo(X(x), Y(y)) : path.moveTo(X(x), Y(y))));
    else if (geo.outline?.circle) { const [cx, cy, r] = geo.outline.circle; path.arc(X(cx), Y(cy), r * s, 0, 2 * Math.PI); }
    // Outside the light: the pattern faintly (where it would land with more light); inside: as it is.
    g2.globalAlpha = geo.outline ? 0.22 : 1;
    g2.drawImage(scratch, X(ax), Y(ay), aw * s, ah * s);
    if (geo.outline) {
      g2.save(); g2.clip(path); g2.globalAlpha = 1; g2.drawImage(scratch, X(ax), Y(ay), aw * s, ah * s); g2.restore();
    }
    g2.globalAlpha = 1;
  }
  if (pic.loading) setTimeout(() => ctx.ctl?.changed?.(), 300);
  const f = geo.frame;
  const inner = { x: X(ax), y: Y(ay), w: aw * s, h: ah * s };
  const grid = globalThis.canvas?.dimensions?.size ?? 100;
  const units = globalThis.canvas?.scene?.grid?.units || "";
  const per = (globalThis.canvas?.dimensions?.size ?? 100) / (globalThis.canvas?.dimensions?.distance || 5);
  const size = geo.kind === "spot" ? game.i18n.format("PENUMBRA.Gobo.Preview.SizeSpot", { w: fmt(aw / per), h: fmt(ah / per), units })
    : geo.kind === "omni" ? game.i18n.format("PENUMBRA.Gobo.Preview.SizeOmni", { n: geo.cfg.copies })
    : game.i18n.format("PENUMBRA.Gobo.Preview.SizeTile", { n: fmt(2 * Math.abs(geo.base?.a ?? 0) / grid) });
  const look = geo.cfg.fx;
  const marks = ({ px = 1 } = {}) => {
    const P = (x, y) => `${(X(x) * px).toFixed(1)},${(Y(y) * px).toFixed(1)}`;
    let svg = "";
    if (geo.outline?.poly) svg += `<polygon points="${geo.outline.poly.map(([x, y]) => P(x, y)).join(" ")}" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.2" stroke-dasharray="4 3"/>`;
    if (geo.outline?.circle) { const [cx, cy, r] = geo.outline.circle; svg += `<circle cx="${(X(cx) * px).toFixed(1)}" cy="${(Y(cy) * px).toFixed(1)}" r="${(r * s * px).toFixed(1)}" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.2" stroke-dasharray="4 3"/>`; }
    // Drift's way, from the image's middle (along the image's axes as Rotation turns them).
    if (look.drift && look.tile !== "off" && f) {
      const ang = Math.atan2(f.uy, f.ux) + look.driftAngle * Math.PI / 180, len = 0.25 * Math.min(aw, ah);
      const x2 = f.cx + Math.cos(ang) * len, y2 = f.cy + Math.sin(ang) * len;
      svg += `<line x1="${(X(f.cx) * px).toFixed(1)}" y1="${(Y(f.cy) * px).toFixed(1)}" x2="${(X(x2) * px).toFixed(1)}" y2="${(Y(y2) * px).toFixed(1)}" stroke="rgba(255,210,120,0.9)" stroke-width="2" marker-end="url(#pn-gobo-arrow)"/>`;
      svg = `<defs><marker id="pn-gobo-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="rgba(255,210,120,0.9)"/></marker></defs>` + svg;
    }
    return svg;
  };
  return { inner, scale: s, marks, size, moving: fx.fxMoving(look), note: pic.loading ? L("Loading") : (!goboPixels(geo.cfg)?.px && goboPixels(geo.cfg) ? L("Unreadable") : "") };
}

/* ---------- the handle: gestures → the gobo's fields ---------- */
const round4 = v => Math.round(v * 1e4) / 1e4;
const clampOff = v => Math.min(4, Math.max(-4, v));
const sizeKey = geo => (geo?.kind === "spot" ? "zoom" : "scale");

const handle = {
  begin(ctl) {
    const geo = goboGeometry(ctl);
    const b = geo?.base ?? geo?.frame ?? { a: 1, b: 1, ux: 1, uy: 0 };
    return { geo, ox: ctl.num("offsetX", 0), oy: ctl.num("offsetY", 0), rot: ctl.num("rotation", 0), a: Math.abs(b.a) || 1, b: Math.abs(b.b) || 1, ux: b.ux ?? 1, uy: b.uy ?? 0 };
  },
  drag(ctl, e) {
    const S = e.state;
    if (!S?.geo) return null;
    if (S.geo.kind === "omni") {
      // Round the light: the angle the pointer has turned round it, since the start.
      const a1 = Math.atan2(e.point.y, e.point.x), a0 = Math.atan2(e.start.y, e.start.x);
      let d = (a1 - a0) * 180 / Math.PI;
      let r = S.rot + d;
      if (e.snap) r = Math.round(r / 15) * 15;
      r = ((r + 540) % 360) - 180;
      ctl.set({ rotation: round4(r) });
      return { snapText: e.snap && r % 15 === 0 ? `${r}°` : "" };
    }
    let x = S.ox + (e.tx * S.ux + e.ty * S.uy) / (2 * S.a);
    let y = S.oy + (-e.tx * S.uy + e.ty * S.ux) / (2 * S.b);
    let text = "";
    if (e.snap) {
      const repeating = S.geo.cfg.fx.tile !== "off";
      const tx = repeating ? [Math.round(x * 2) / 2] : [0];
      const ty = repeating ? [Math.round(y * 2) / 2] : [0];
      const thx = (e.near?.scene ?? 6) / (2 * S.a), thy = (e.near?.scene ?? 6) / (2 * S.b);
      const sx = kit.preview.snapTo(x, tx, thx), sy = kit.preview.snapTo(y, ty, thy);
      if (sx !== null) x = sx;
      if (sy !== null) y = sy;
      if (sx !== null || sy !== null) text = sx === 0 && sy === 0 ? L("SnapMiddle") : L("SnapGrid");
    }
    ctl.set({ offsetX: round4(clampOff(x)), offsetY: round4(clampOff(y)) });
    return { snapText: text };
  },
  scale(ctl, e) {
    const geo = goboGeometry(ctl);
    const k = sizeKey(geo);
    const lo = k === "zoom" ? 0.25 : 1, hi = k === "zoom" ? 4 : 40;
    const v = ctl.num(k, k === "zoom" ? 1 : GOBO_DEFAULTS.scale);
    const n = Math.min(hi, Math.max(lo, kit.preview.scaleStep(v, e.factor, e.snap && k === "zoom")));
    ctl.set({ [k]: round4(n) });
  },
  turn(ctl, e) { ctl.set({ rotation: kit.preview.turn(ctl.num("rotation", 0), e.by, e.snap) }); },
  nudge(ctl, e) {
    const step = e.shift ? 1 : 0.05;
    ctl.set({ offsetX: round4(clampOff(ctl.num("offsetX", 0) + (e.x || 0) * step)), offsetY: round4(clampOff(ctl.num("offsetY", 0) + (e.y || 0) * step)) });
  }
};

/** The window's side panel: the Gobo tab's rows, the same field names (gobo.js builds them). */
var panelRows = null;   // var: set from gobo.js while this module may still be loading (no TDZ)
export function setPanelRows(fn) { panelRows = fn; }

const TEXT_KEYS = ["tip", "cardTip", "popOut", "play", "pause", "playHint", "following", "pinned", "pin", "unpin", "empty", "emptyHint", "cardLabel"];
let defined = null;
/** The one definition (made on first use: game.i18n is ready by then). */
export function goboPreview() {
  if (defined) return defined;
  const text = {};
  for (const k of TEXT_KEYS) {
    const key = `PENUMBRA.Gobo.Preview.${k}`;
    if (game.i18n.has?.(key, false) ?? game.i18n.localize(key) !== key) text[k] = vars => game.i18n.format(key, vars ?? {});
  }
  defined = kit.preview.define({
    id: "pn-gobo-preview", storeKey: `${MODULE_ID}.goboPreview`,
    title: () => L("Title"), label: ctl => ctl?.doc?.name || ctl?.doc?.id || "",
    text,
    views: [{ id: "snap", label: L("Snap"), icon: "fa-solid fa-magnet", default: true }],
    panel: ctl => (panelRows ? panelRows(ctl) : ""),
    draw, handle
  });
  return defined;
}

/** Light sheets bound to the preview, by light id (an outside change redraws their card). */
const bound = new Map();
/** Bind the light sheet's Gobo section (every render of the panel). */
export function bindGoboPreview(app, section) {
  const doc = app?.document ?? app?.object;
  if (!section || !doc || !game.user?.isGM) return null;
  const ctl = goboPreview().bind(app, {
    root: section, name: fieldName, defaults: { ...GOBO_DEFAULTS, ...fx.FX_DEFAULTS },
    live: () => !!goboConfig(liveDoc(ctlOf(app)) ?? doc)
  });
  if (doc.id) bound.set(doc.id, ctl);
  return ctl;
}
const ctlOf = app => defined?.control?.(app) ?? null;

let hooked = false;
/** The light moved or changed on the canvas: its card redraws (once a frame, the kit's pacing). */
export function installGoboPreview() {
  if (hooked) return;
  hooked = true;
  Hooks.on("refreshAmbientLight", light => {
    const ctl = bound.get(light?.document?.id);
    if (!ctl) return;
    if (!ctl.alive) { bound.delete(light.document.id); return; }
    ctl.changed();
  });
}

/** For tests. */
export const _test = { draw, handle, goboGeometry, sheetGobo, paint };
