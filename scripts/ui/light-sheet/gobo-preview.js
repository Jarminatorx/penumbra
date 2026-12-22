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
 *   Rotation; arrow keys: Offset. Snap: offsets in quarter images (kit 1.10.0), Scale onto 1
 *   (spotlight), turns in steps.
 *
 * Targets Foundry v14 only.
 */
import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { typeInForce } from "../../host/scene/lights.js";
import { FLAGS } from "../../core/flag-schema.js";
import { describeLight } from "../../light/descriptor.js";
import { flagData, flagField, ownFlags, readFlag } from "../../host/scene/flags.js";
import { onLightEvent } from "../../host/scene/light-events.js";
import { kit } from "../panel.js";
import * as fx from "../../../node_modules/panel-kit/fx.js";
import { EDGE_BAND, FLAT_SQUARES, coreScale, omniStretch, placedFrame, slideToFloor } from "../../core/gobo/frame.js";
import { blurFraction, preparePixels } from "../../core/gobo/image.js";
import { goboConfig } from "../../light/gobo/config.js";
import { motionAt } from "../../light/gobo/motion.js";
import { goboPixels } from "../../light/gobo/textures.js";
import { directionalGoboFrame, flatFrame, zoomFrame } from "../../light/gobo/values.js";
import { pxPerUnit, gridSize } from "../../host/scene/canvas.js";

const L = k => game.i18n.localize(`PENUMBRA.Gobo.Preview.${k}`);
const KEYS = ["image", "path", "zoom", "scale", "scaleX", "scaleY", "fit", "tile", "projection", "copies", "offsetX", "offsetY", "rotation", "blur", "gain", "strength", ...fx.FX_KEYS.filter(k => k !== "tile")];
const fieldName = k => flagField(FLAGS.gobo, k);
const GOBO_DEFAULTS = FLAGS.gobo.defaults;

/** The gobo as the sheet's fields have it now (blank fields: the saved value, else the default). */
function sheetGobo(ctl) {
  const doc = ctl?.doc;
  const saved = readFlag(doc, FLAGS.gobo) ?? {};
  const g = { ...saved };
  for (const k of KEYS) {
    if (!ctl.field(k)) continue;
    const v = ctl.value(k);
    g[k] = v === null || v === undefined ? (k in saved ? saved[k] : GOBO_DEFAULTS[k] ?? fx.FX_DEFAULTS[k] ?? null) : v;
  }
  return g;
}

/**
 * The light as it is on the canvas now: while Foundry drags it, its drag copy (0.50.26: the original keeps its old
 * place and loses its gobo frame meanwhile, so the card went blank); else the light itself.
 */
function onCanvas(doc) {
  const id = doc?.id;
  const copy = id ? (globalThis.canvas?.lighting?.preview?.children ?? []).find(p => p?.document?.id === id && !p.destroyed && p.lightSource) : null;
  return copy ?? doc?.object ?? null;
}

/** A stand-in for the light's document with the sheet's gobo (the frame helpers read a document). */
function liveDoc(ctl) {
  const doc = ctl?.doc;
  if (!doc) return null;
  const at = onCanvas(doc)?.document ?? doc;
  const flags = { ...(doc.flags ?? {}), ...flagData({ ...ownFlags(doc), [FLAGS.gobo.key]: sheetGobo(ctl) }) };
  return { id: doc.id, x: at.x, y: at.y, elevation: at.elevation, rotation: at.rotation, config: doc.config, flags, documentName: "AmbientLight" };
}

/** Last geometry per light, kept through a step where the light has none (a drag's first frame). */
const lastGeo = new Map();

/**
 * Where this light's gobo lands now: its type, the light's square (L), the image's frame (placed: Offset and
 * Rotation), the area to show (scene px), the light's own outline (a pool polygon, a circle or a patch), the config.
 */
export function goboGeometry(ctl) {
  const d = liveDoc(ctl);
  const geo = d ? geometryOf(d, onCanvas(ctl.doc)?.lightSource, ctl.doc?.object?.lightSource) : null;
  if (geo) { lastGeo.set(d.id, geo); return geo; }
  // No frame this time (the drag copy's first frame, a rebuild): what it showed last, with the sheet's gobo.
  const was = d?.id ? lastGeo.get(d.id) : null;
  const cfg = d ? goboConfig(d) : null;
  return was && cfg ? { ...was, cfg } : null;
}

function geometryOf(d, src, fallback) {
  const cfg = goboConfig(d);
  if (!cfg) return null;
  const lightType = typeInForce(d);
  const kept = source => (source ? describeLight(source).goboBase : null);
  const baseOf = () => kept(src) ?? kept(fallback);
  if (lightType === "spot") {
    const base = baseOf();
    if (!base?.frame) return null;
    const sized = zoomFrame(d, base.frame);
    const frame = placedFrame(sized, cfg);
    const pts = base.pool ?? [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    if (!Number.isFinite(x0)) return null;
    return { form: lightType, cfg, L: base.L, frame, polar: false, area: [x0, y0, x1 - x0, y1 - y0], outline: { poly: pts }, base: sized };
  }
  if (lightType === "directional") {
    const base = baseOf();
    if (!base?.dir) return null;
    const f = directionalGoboFrame(d, base.dir);
    const frame = placedFrame(f, cfg), half = 1.5 * Math.max(Math.abs(f.a), Math.abs(f.b));
    const area = [f.cx - half, f.cy - half, 2 * half, 2 * half];
    return { form: lightType, cfg, L: base.L, frame, polar: false, area, outline: { rect: area }, base: f };
  }
  const s = src ?? fallback;
  if (!s) return null;
  const r = s.radius || s.data?.dim || 1;
  const Lq = { x: s.data?.x ?? d.x, y: s.data?.y ?? d.y, r };
  const area = [Lq.x - r, Lq.y - r, 2 * r, 2 * r];
  if (cfg.projection === "flat") {
    const f = flatFrame(cfg, Lq);
    return { form: "flat", cfg, L: Lq, frame: placedFrame(f, cfg), polar: false, area, outline: { circle: [Lq.x, Lq.y, r] }, base: f };
  }
  return { form: "omni", cfg, L: Lq, frame: null, polar: true, area, outline: { circle: [Lq.x, Lq.y, r] }, stretch: omniStretch(r, s.data?.elevation ?? d.elevation, pxPerUnit()), base: null };
}

const smooth01 = x => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };

/**
 * The image as the shader reads it (0.50.26): Blur, and the light's Saturation and Contrast, baked in (cached).
 * wrap false (Tile Off, 0.50.28): blurred into black at its edges, as the shader's single slide.
 */
const blurred = new Map();
function preparedImage(cfg, wrap = true) {
  const img = goboPixels(cfg);
  if (!img?.px) return img;
  const frac = blurFraction(cfg.blur);
  const key = [cfg.image === "custom" ? cfg.path : cfg.image, frac.toFixed(4), cfg.saturation || 0, cfg.contrast || 0, wrap ? 1 : 0].join("|");
  let e = blurred.get(key);
  if (!e) {
    const out = preparePixels(img.px, img.w, img.h, { frac, wrap, saturation: cfg.saturation, contrast: cfg.contrast });
    e = { px: out.px, w: out.w, h: out.h };
    if (blurred.size > 8) blurred.delete(blurred.keys().next().value);
    blurred.set(key, e);
  }
  return e;
}

/**
 * The light's colour (0–1 RGB): its tint by Color Intensity (0.50.30: 0 is white, as on the canvas; was the full
 * colour whatever the intensity), else white. The sheet's fields when it has them (as typed), else the light's.
 */
function lightColour(doc, ctl = null) {
  const field = k => { const el = ctl?.scope?.querySelector?.(`[name="config.${k}"]`); return el ? el.value : undefined; };
  const c = field("color") ?? doc?.config?.color;
  if (c === null || c === undefined || c === "") return [1, 1, 1];
  const col = foundry.utils.Color.from(c);
  if (!col.valid) return [1, 1, 1];
  const raw = Number(field("alpha") ?? doc?.config?.alpha);
  const alpha = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0.5;
  return col.rgb.map(v => 1 + (v - 1) * alpha);
}

const tileQ = (x, mode) => (mode === 2 ? 1 - Math.abs((x - 2 * Math.floor(x / 2)) - 1) : mode === 1 ? x - Math.floor(x) : x);

/**
 * The card's picture: what the light gives where it lands, for the scene rectangle `rect` ([x, y, w, h]) at w × h
 * pixels, as the shader does (0.50.26): the image (blurred as Blur), read twice and mixed while Swirl speed turns
 * it, tiled, × Ripple's shimmer, by Brightness and Strength, on the light's colour.
 */
function paint(geo, w, h, t, id, rect = geo.area, colour = [1, 1, 1], clock = null) {
  const tile = geo.polar ? Math.max(1, fx.tileIndex(geo.cfg.fx.tile)) : fx.tileIndex(geo.cfg.fx.tile);
  const img = preparedImage(geo.cfg, tile !== 0);
  const out = new ImageData(w, h);
  if (!img?.px) return { data: out, loading: !img };
  const [ax, ay, aw, ah] = rect, L0 = geo.L, R2 = 2 * L0.r;
  const a = { cfg: geo.cfg, L: L0, frame: geo.frame, polar: geo.polar, id: null, clock, k: geo.stretch ?? 0 };
  const u = motionAt(a, t);
  const U = { A: [...u.pnGoboFxA], B: [...u.pnGoboFxB], C: [...u.pnGoboFxC], D: [...(u.pnGoboFxD ?? [0, 0, 0, 0])] };
  // Tile Off (0.50.30): a soft edge as wide as its blur, centred on the image's edge (the shader's pnGoboInside).
  const band = tile === 0 ? Math.max(0.0015, EDGE_BAND * blurFraction(geo.cfg.blur)) : 0;
  const edge = x => smooth01((x + band) / (2 * band));
  const insideOf = q => (tile !== 0 ? 1 : edge(q.x) * edge(1 - q.x) * edge(q.y) * edge(1 - q.y));
  // Omni's core (the shader's pnGoboCore): the image laid flat at the bulb, turning as the copies do.
  const coreK = geo.polar ? coreScale(geo.cfg.copies, geo.stretch ?? 0) : 0;
  const c3 = [0, 0, 0];
  const px = img.px, iw = img.w, ih = img.h;
  const A = u.pnGoboA, B = u.pnGoboB, Pw = u.pnGoboP ?? [0, 0, 0];
  const copies = geo.cfg.copies, k = geo.stretch ?? 0;
  const radial = dd => (k > 0.01 ? Math.atan(k * dd) / Math.atan(k) : dd);
  const om = u.pnGoboOmni, mv = u.pnGoboMove, flow = u.pnGoboFlow ?? [0, 0, 0, 0];
  const gain = geo.cfg.gain, strength = geo.cfg.strength;
  const polarAt = (uu, v, extra) => {
    const cx = (uu - 0.5) * 2, cy = (v - 0.5) * 2, r = Math.hypot(cx, cy);
    const tw0 = om[1] + extra;
    const tw = tw0 ? tw0 * (1 - smooth01(r / Math.max(om[2], 1e-4))) : 0;
    return { x: (Math.atan2(cy, cx) + tw) / (2 * Math.PI) * copies + mv[0], y: radial(r / Math.max(om[0], 0.05)) - mv[1] };
  };
  const read = (qx, qy, rgb) => {
    const x = tileQ(qx, tile), y = tileQ(qy, tile);
    const ti = (Math.min(ih - 1, Math.max(0, Math.floor(y * ih))) * iw + Math.min(iw - 1, Math.max(0, Math.floor(x * iw)))) * 4;
    rgb[0] = px[ti] / 255; rgb[1] = px[ti + 1] / 255; rgb[2] = px[ti + 2] / 255;
  };
  const c1 = [0, 0, 0], c2 = [0, 0, 0], c4 = [0, 0, 0];
  const cz = u.pnGoboCoreZ ?? [0, 0];
  const coreRead = (qx, qy, rgb) => { const w2 = fx.fxWarpU({ x: qx + 0.5, y: qy + 0.5 }, U); read(w2.x, w2.y, rgb); return w2.k; };
  const coreAt = (uu, v, dd, extra, rgb) => {
    const tw0 = om[1] + extra;
    const tw = tw0 ? tw0 * (1 - smooth01(dd / Math.max(om[2], 1e-4))) : 0;
    const ang = 2 * Math.PI * mv[0] / Math.max(copies, 1) + tw, s2 = coreK / Math.max(om[0], 0.05);
    const px0 = (uu - 0.5) * 2 * s2, py0 = (v - 0.5) * 2 * s2;
    const qx = Math.cos(ang) * px0 - Math.sin(ang) * py0, qy = Math.sin(ang) * px0 + Math.cos(ang) * py0;
    if (!(cz[1] > 0.5)) return coreRead(qx, qy, rgb);
    const f0 = cz[0], f1 = (f0 + 0.5) % 1, wB = 1 - Math.abs(2 * f1 - 1);
    const kA = coreRead(qx * 2 ** -f0, qy * 2 ** -f0, rgb), kB = coreRead(qx * 2 ** -f1, qy * 2 ** -f1, c4);
    for (let n = 0; n < 3; n++) rgb[n] += (c4[n] - rgb[n]) * wB;
    return kA + (kB - kA) * wB;
  };
  let o = 0;
  for (let j = 0; j < h; j++) {
    const sy = ay + (j + 0.5) / h * ah, v = (sy - (L0.y - L0.r)) / R2;
    for (let i = 0; i < w; i++, o += 4) {
      const sx = ax + (i + 0.5) / w * aw, uu = (sx - (L0.x - L0.r)) / R2;
      let g;
      if (geo.polar) g = polarAt(uu, v, flow[3] > 0.5 ? flow[0] : 0);
      else {
        // A spotlight's slide in perspective (0.50.27): divided by w, as the shader does.
        const w = Pw[0] * uu + Pw[1] * v + Pw[2] + 1;
        g = w > 1e-5 ? { x: (A[0] * uu + A[1] * v + B[0]) / w, y: (A[2] * uu + A[3] * v + B[1]) / w } : { x: -64, y: -64 };
      }
      const q = fx.fxWarpU(g, U);
      const inside = insideOf(q);
      read(q.x, q.y, c1);
      if (q.flow) { read(q.x2, q.y2, c2); for (let n = 0; n < 3; n++) c1[n] += (c2[n] - c1[n]) * q.mix; }
      else if (geo.polar && flow[3] > 0.5) {
        const g2 = polarAt(uu, v, flow[1]), q2 = fx.fxWarpU(g2, U);
        read(q2.x, q2.y, c2); for (let n = 0; n < 3; n++) c1[n] += (c2[n] - c1[n]) * flow[2];
      }
      let kk = q.k;
      if (geo.polar) {
        const dd = Math.hypot(uu - 0.5, v - 0.5) * 2, wgt = smooth01((dd - 0.06) / 0.26);
        if (wgt < 1) {
          // 0.50.30 (the shader's pnGoboCoreAt): turned by Spin and Swirl, rippled, zoomed out with Drift.
          const kc = coreAt(uu, v, dd, flow[3] > 0.5 ? flow[0] : 0, c3);
          for (let n = 0; n < 3; n++) c1[n] = c3[n] + (c1[n] - c3[n]) * wgt;
          kk = kc + (kk - kc) * wgt;
        }
      }
      for (let n = 0; n < 3; n++) {
        let c = c1[n] * gain;
        if (gain > 1) c = Math.min(1, c) + (1 - Math.min(1, c)) * Math.min(1, (gain - 1) / 3);
        const f = 1 + (c * inside * kk - 1) * strength;
        out.data[o + n] = 255 * Math.min(1, Math.max(0, colour[n] * f));
      }
      out.data[o + 3] = 255;
    }
  }
  return { data: out, loading: false };
}

const scratch = typeof document !== "undefined" ? document.createElement("canvas") : null;
const fmt = v => (Math.round(v * 10) / 10).toString();

/** How the gobo's area sits in the card: the scale, scene → card coordinates, and the scene rect the card shows. */
function fitToCard(geo, W, H, frame) {
  // The kit's margin round the light (ctx.frame, 1.9.0): the overscan, where the image shows faintly past the light.
  const pad = Math.max(0, Math.min(Number(frame ?? 12) || 0, Math.min(W, H) / 2 - 1));
  const [ax, ay, aw, ah] = geo.area;
  const s = Math.max(1e-6, Math.min((W - 2 * pad) / aw, (H - 2 * pad) / ah));
  const ox = W / 2 - (ax + aw / 2) * s, oy = H / 2 - (ay + ah / 2) * s;
  // The whole canvas (light and overscan), at the canvas's own size: the kit drafts when drawing is slow.
  return { s, X: x => ox + x * s, Y: y => oy + y * s, view: [-ox / s, -oy / s, W / s, H / s] };
}

function outlinePath(outline, { s, X, Y }) {
  const path = new Path2D();
  if (outline?.poly) outline.poly.forEach(([x, y], i) => (i ? path.lineTo(X(x), Y(y)) : path.moveTo(X(x), Y(y))));
  else if (outline?.circle) { const [cx, cy, r] = outline.circle; path.arc(X(cx), Y(cy), r * s, 0, 2 * Math.PI); }
  else if (outline?.rect) { const [x, y, w, h] = outline.rect; path.rect(X(x), Y(y), w * s, h * s); }
  return path;
}

/** Past the light: the image faintly (where it would land with more light); in it: as it is. */
function showPicture(g2, pic, path) {
  if (!scratch) return;
  scratch.width = g2.canvas.width; scratch.height = g2.canvas.height;
  scratch.getContext("2d").putImageData(pic.data, 0, 0);
  g2.globalAlpha = 0.22;
  g2.drawImage(scratch, 0, 0);
  g2.save(); g2.clip(path); g2.globalAlpha = 1; g2.drawImage(scratch, 0, 0); g2.restore();
  g2.globalAlpha = 1;
}

function sizeText(geo) {
  const [, , aw, ah] = geo.area;
  const grid = gridSize();
  const units = globalThis.canvas?.scene?.grid?.units || "";
  const per = pxPerUnit();
  return geo.form === "spot" ? game.i18n.format("PENUMBRA.Gobo.Preview.SizeSpot", { w: fmt(aw / per), h: fmt(ah / per), units })
    : geo.form === "omni" ? game.i18n.format("PENUMBRA.Gobo.Preview.SizeOmni", { n: geo.cfg.copies })
    : game.i18n.format("PENUMBRA.Gobo.Preview.SizeTile", { n: fmt(2 * Math.abs(geo.base?.a ?? 0) / grid) });
}

/** A point of the image's frame in the scene (a spotlight's slide: thrown onto the floor). */
const frameToScene = (f, x, y) => (f?.persp ? slideToFloor(f.persp, x, y) : { x, y });

/** The outline and Drift's arrow as SVG, at `px` card pixels per unit. */
function marksSvg(geo, { s, X, Y }, px) {
  const f = geo.frame, look = geo.cfg.fx;
  const [, , aw, ah] = geo.area;
  const toScene = (x, y) => frameToScene(f, x, y);
  const P = (x, y) => `${(X(x) * px).toFixed(1)},${(Y(y) * px).toFixed(1)}`;
  let svg = "";
  if (geo.outline?.poly) svg += `<polygon points="${geo.outline.poly.map(([x, y]) => P(x, y)).join(" ")}" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.2" stroke-dasharray="4 3"/>`;
  if (geo.outline?.circle) { const [cx, cy, r] = geo.outline.circle; svg += `<circle cx="${(X(cx) * px).toFixed(1)}" cy="${(Y(cy) * px).toFixed(1)}" r="${(r * s * px).toFixed(1)}" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.2" stroke-dasharray="4 3"/>`; }
  // Drift's way, from the image's middle (along the image's axes as Rotation turns them).
  const p0 = f ? toScene(f.cx, f.cy) : null;
  if (look.drift && look.tile !== "off" && f && p0) {
    const ang = Math.atan2(f.uy, f.ux) + look.driftAngle * Math.PI / 180, len = 0.25 * Math.min(aw, ah) / (f.k ?? 1);
    const p2 = toScene(f.cx + Math.cos(ang) * len, f.cy + Math.sin(ang) * len) ?? p0;
    svg += `<line x1="${(X(p0.x) * px).toFixed(1)}" y1="${(Y(p0.y) * px).toFixed(1)}" x2="${(X(p2.x) * px).toFixed(1)}" y2="${(Y(p2.y) * px).toFixed(1)}" stroke="rgba(255,210,120,0.9)" stroke-width="2" marker-end="url(#pn-gobo-arrow)"/>`;
    svg = `<defs><marker id="pn-gobo-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="rgba(255,210,120,0.9)"/></marker></defs>` + svg;
  }
  return svg;
}

/** The draw contract (kit.preview): the canvas drawn, the subject's box and scale, the marks, the readout. */
function draw(canvas, ctx) {
  const W = Math.max(1, Math.round(ctx.width)), H = Math.max(1, Math.round(ctx.height));
  canvas.width = W; canvas.height = H;
  const g2 = canvas.getContext("2d");
  g2.fillStyle = "#101114"; g2.fillRect(0, 0, W, H);
  const geo = goboGeometry(ctx.ctl);
  if (!geo) return { inner: { x: 0, y: 0, w: W, h: H }, scale: 1, note: L("NoLight") };
  const fit = fitToCard(geo, W, H, ctx.frame);
  const { s, X, Y } = fit;
  // Playing: the card's own motion clocks (light/gobo/motion.js motionTimes: a new speed carries on from where the image is).
  const playing = ctx.now !== null && ctx.now !== undefined;
  const id = ctx.ctl?.doc?.id ?? null;
  const t = playing ? fx.fxTime({ id }) : 0;
  const pic = paint(geo, W, H, t, id, fit.view, lightColour(ctx.ctl?.doc, ctx.ctl), playing ? `card:${id}` : null);
  showPicture(g2, pic, outlinePath(geo.outline, fit));
  if (pic.loading) setTimeout(() => ctx.ctl?.changed?.(), 300);
  const f = geo.frame;
  const [ax, ay, aw, ah] = geo.area;
  const inner = { x: X(ax), y: Y(ay), w: aw * s, h: ah * s };
  const marks = ({ px = 1 } = {}) => marksSvg(geo, fit, px);
  // The turning point (kit 1.9.0 marks it): the image's own middle; Omni: the light.
  const mid = f ? frameToScene(f, f.cx, f.cy) : null;
  const axis = mid ? { x: X(mid.x), y: Y(mid.y) } : { x: X(geo.L.x), y: Y(geo.L.y) };
  return { inner, scale: s, marks, size: sizeText(geo), axis, moving: fx.fxMoving(geo.cfg.fx), note: pic.loading ? L("Loading") : (!goboPixels(geo.cfg)?.px && goboPixels(geo.cfg) ? L("Unreadable") : "") };
}

/* ---------- the handle: gestures → the gobo's fields ---------- */
const round4 = v => Math.round(v * 1e4) / 1e4;
/** Offset snaps in quarters of the image (kit 1.10.0). */
const SNAP_STEP = 0.25;
const clampOff = v => Math.min(4, Math.max(-4, v));

const handle = {
  begin(ctl) {
    const geo = goboGeometry(ctl);
    const b = geo?.base ?? geo?.frame ?? { a: 1, b: 1, ux: 1, uy: 0 };
    // A spotlight's slide (0.50.27): its frame is on the slide; drags in scene px through its scale there and the
    // floor direction of its axis.
    const k = b.k ?? 1, ux = b.fdir ? b.fdir[0] : (b.ux ?? 1), uy = b.fdir ? b.fdir[1] : (b.uy ?? 0);
    return { geo, ox: ctl.num("offsetX", 0), oy: ctl.num("offsetY", 0), rot: ctl.num("rotation", 0), a: (Math.abs(b.a) || 1) * k, b: (Math.abs(b.b) || 1) * k, ux, uy };
  },
  drag(ctl, e) {
    const S = e.state;
    if (!S?.geo) return null;
    if (S.geo.form === "omni") {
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
      // Quarter steps of the image as it shows (kit 1.10.0, snapGrid): Offset is already in shares of the scaled
      // image, so a quarter is 0.25 at any Scale.
      const thx = (e.near?.scene ?? 6) / (2 * S.a), thy = (e.near?.scene ?? 6) / (2 * S.b);
      const sx = kit.preview.snapGrid(x, SNAP_STEP, thx), sy = kit.preview.snapGrid(y, SNAP_STEP, thy);
      if (sx !== null) x = sx;
      if (sy !== null) y = sy;
      if (sx !== null || sy !== null) text = sx === 0 && sy === 0 ? L("SnapMiddle") : L("SnapGrid");
    }
    ctl.set({ offsetX: round4(clampOff(x)), offsetY: round4(clampOff(y)) });
    return { snapText: text };
  },
  // Scroll: Scale X and Y together, by the same factor, each keeping its sign (Snap: a spotlight's onto 1).
  scale(ctl, e) {
    const geo = goboGeometry(ctl);
    if (!geo || geo.form === "omni") return;
    // A Flat point light's Scale is FLAT_SQUARES squares at 1 (0.50.28): snaps onto 1 as a spotlight's does.
    const spot = geo.form === "spot", flat = geo.form === "flat";
    const lo = spot ? 0.05 : flat ? 0.25 / FLAT_SQUARES : 0.25, hi = spot ? 8 : flat ? 80 / FLAT_SQUARES : 80;
    const one = v => Math.sign(v || 1) * Math.min(hi, Math.max(lo, kit.preview.scaleStep(Math.abs(v), e.factor, e.snap && (spot || flat))));
    const x = one(geo.cfg.scaleX), y = geo.cfg.scaleY === geo.cfg.scaleX ? x : one(geo.cfg.scaleY);
    ctl.set({ scaleX: round4(x), scaleY: round4(y) });
  },
  turn(ctl, e) { ctl.set({ rotation: kit.preview.turn(ctl.num("rotation", 0), e.by, e.snap) }); },
  nudge(ctl, e) {
    const step = e.shift ? 1 : 0.05;
    ctl.set({ offsetX: round4(clampOff(ctl.num("offsetX", 0) + (e.x || 0) * step)), offsetY: round4(clampOff(ctl.num("offsetY", 0) + (e.y || 0) * step)) });
  }
};

/**
 * What the light sheet gives the window (installGoboPreview). rows: the side panel, the Gobo tab's rows under the same
 * field names (sections/gobo.js builds them). defaultOf: the right-click Reset to default (0.50.30: it reset nothing on
 * a select, Image among them), the sheet's own defaults (field-menu.js defaultFor) for the light the window follows.
 */
let sheet = null, panelCtl = null;
function fromSheet() {
  if (!sheet) throw new Error("gobo-preview: the Gobo window was used before installGoboPreview({ rows, defaultOf }) ran");
  return sheet;
}
const menuDefault = el => {
  try {
    const d = fromSheet().defaultOf(panelCtl?.doc, el.getAttribute("name"), el);
    return d ? (d.value ?? "") : undefined;
  } catch (err) { errorOnce("gobo-preview.default", "the Gobo panel couldn't find a field's default; its menu offers none", err); return undefined; }
};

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
    panel: ctl => { panelCtl = ctl; return fromSheet().rows(ctl); },
    menu: { defaultOf: menuDefault },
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

/** Takes the sheet's rows and defaults. The light moved or changed on the canvas: its card redraws (once a frame, the kit's pacing). */
export function installGoboPreview({ rows, defaultOf }) {
  if (sheet) return;
  sheet = { rows, defaultOf };
  onLightEvent("refreshAmbientLight", "goboPreview.handle", light => {
    const ctl = bound.get(light?.document?.id);
    if (!ctl) return;
    if (!ctl.alive) { bound.delete(light.document.id); return; }
    ctl.changed();
  });
}

/** For tests. */
export const _test = { draw, handle, goboGeometry, sheetGobo, paint };
