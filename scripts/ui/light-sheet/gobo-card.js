import * as fx from "../../../node_modules/panel-kit/lib/motion.js";
import { slideToFloor } from "../../core/gobo/frame.js";
import { goboPixels } from "../../light/gobo/textures.js";
import { pxPerUnit, gridSize } from "../../host/scene/canvas.js";
import { blank } from "./form-values.js";
import { goboGeometry } from "./gobo-geometry.js";
import { paint } from "./gobo-picture.js";

const L = k => game.i18n.localize(`PENUMBRA.Gobo.Preview.${k}`);
const F = (k, data) => game.i18n.format(`PENUMBRA.Gobo.Preview.${k}`, data);

const sheetConfig = (ctl, k) => { const el = ctl.scope?.querySelector(`[name="config.${k}"]`); return el ? el.value : ctl.doc.config[k]; };

// Color Intensity 0 gives white, as on the canvas.
function lightColour(ctl) {
  const c = sheetConfig(ctl, "color");
  if (blank(c)) return [1, 1, 1];
  const col = foundry.utils.Color.from(c);
  if (!col.valid) return [1, 1, 1];
  const raw = Number(sheetConfig(ctl, "alpha"));
  const alpha = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0.5;
  return col.rgb.map(v => 1 + (v - 1) * alpha);
}

const scratch = typeof document !== "undefined" ? document.createElement("canvas") : null;
const fmt = v => (Math.round(v * 10) / 10).toString();

// The scale, the scene → card transforms, and the scene rect the card shows.
function fitToCard(geo, W, H, frame) {
  // pad is the kit's margin round the light, where the image shows faintly.
  const pad = Math.max(0, Math.min(Number(frame ?? 12) || 0, Math.min(W, H) / 2 - 1));
  const [ax, ay, aw, ah] = geo.area;
  const s = Math.max(1e-6, Math.min((W - 2 * pad) / aw, (H - 2 * pad) / ah));
  const ox = W / 2 - (ax + aw / 2) * s, oy = H / 2 - (ay + ah / 2) * s;
  return { s, X: x => ox + x * s, Y: y => oy + y * s, view: [-ox / s, -oy / s, W / s, H / s] };
}

function outlinePath(outline, { s, X, Y }) {
  const path = new Path2D();
  if (outline.poly) outline.poly.forEach(([x, y], i) => (i ? path.lineTo(X(x), Y(y)) : path.moveTo(X(x), Y(y))));
  else if (outline.circle) { const [cx, cy, r] = outline.circle; path.arc(X(cx), Y(cy), r * s, 0, 2 * Math.PI); }
  else if (outline.rect) { const [x, y, w, h] = outline.rect; path.rect(X(x), Y(y), w * s, h * s); }
  return path;
}

// Past the light's outline the image shows faintly; inside it, at full strength.
function showPicture(g2, pic, path) {
  if (!scratch) return;
  scratch.width = g2.canvas.width; scratch.height = g2.canvas.height;
  scratch.getContext("2d").putImageData(pic.data, 0, 0);
  g2.globalAlpha = 0.22;
  g2.drawImage(scratch, 0, 0);
  g2.save(); g2.clip(path); g2.globalAlpha = 1; g2.drawImage(scratch, 0, 0); g2.restore();
  g2.globalAlpha = 1;
}

const sceneUnits = () => globalThis.canvas?.scene?.grid?.units || "";

function sizeText(geo) {
  if (geo.form === "omni") return F("SizeOmni", { n: geo.cfg.copies });
  if (geo.form !== "spot") return F("SizeTile", { n: fmt(2 * Math.abs(geo.base.a) / gridSize()) });
  const [, , aw, ah] = geo.area, per = pxPerUnit();
  return F("SizeSpot", { w: fmt(aw / per), h: fmt(ah / per), units: sceneUnits() });
}

// A point of the image's frame in the scene; a spotlight's slide is thrown onto the floor.
const frameToScene = (f, x, y) => (f.persp ? slideToFloor(f.persp, x, y) : { x, y });

const DASHES = 'fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.2" stroke-dasharray="4 3"';

function outlineSvg(outline, { s, X, Y }, px) {
  const n = v => (v * px).toFixed(1);
  if (outline.poly) return `<polygon points="${outline.poly.map(([x, y]) => `${n(X(x))},${n(Y(y))}`).join(" ")}" ${DASHES}/>`;
  if (!outline.circle) return "";
  const [cx, cy, r] = outline.circle;
  return `<circle cx="${n(X(cx))}" cy="${n(Y(cy))}" r="${n(r * s)}" ${DASHES}/>`;
}

const ARROW_HEAD = `<defs><marker id="pn-gobo-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="rgba(255,210,120,0.9)"/></marker></defs>`;
const drifts = look => !!look.drift && look.tile !== "off";

// Drift's arrow starts at the image's middle and follows the image's axes as Rotation turns them.
function driftArrowSvg(geo, { X, Y }, px) {
  const f = geo.frame;
  if (!f || !drifts(geo.cfg.fx)) return "";
  const p0 = frameToScene(f, f.cx, f.cy);
  if (!p0) return "";
  const [, , aw, ah] = geo.area;
  const ang = Math.atan2(f.uy, f.ux) + geo.cfg.fx.driftAngle * Math.PI / 180, len = 0.25 * Math.min(aw, ah) / (f.k ?? 1);
  const p2 = frameToScene(f, f.cx + Math.cos(ang) * len, f.cy + Math.sin(ang) * len) ?? p0;
  const n = v => (v * px).toFixed(1);
  return `<line x1="${n(X(p0.x))}" y1="${n(Y(p0.y))}" x2="${n(X(p2.x))}" y2="${n(Y(p2.y))}" stroke="rgba(255,210,120,0.9)" stroke-width="2" marker-end="url(#pn-gobo-arrow)"/>`;
}

// The outline and Drift's arrow as SVG, at px card pixels per unit.
function marksSvg(geo, fit, px) {
  const outline = outlineSvg(geo.outline, fit, px), arrow = driftArrowSvg(geo, fit, px);
  return arrow ? ARROW_HEAD + outline + arrow : outline;
}

function cardPicture(geo, fit, ctx, [w, h]) {
  // The card runs its own motion clocks, so a new speed carries on from where the image is.
  const playing = ctx.now !== null && ctx.now !== undefined;
  const id = ctx.ctl.doc.id;
  return paint(geo, { w, h, t: playing ? fx.fxTime({ id }) : 0, rect: fit.view, colour: lightColour(ctx.ctl), clock: playing ? `card:${id}` : null });
}

// The turning point is the image's middle; for Omni, the light.
function turningPoint(geo, { X, Y }) {
  const f = geo.frame;
  const mid = f ? frameToScene(f, f.cx, f.cy) : null;
  return mid ? { x: X(mid.x), y: Y(mid.y) } : { x: X(geo.L.x), y: Y(geo.L.y) };
}

function noteFor(geo, pic) {
  if (pic.loading) return L("Loading");
  const img = goboPixels(geo.cfg);
  return img && !img.px ? L("Unreadable") : "";
}

// The kit.preview draw contract: the canvas drawn, the subject's box and scale, the marks, the readout.
export function draw(canvas, ctx) {
  const W = Math.max(1, Math.round(ctx.width)), H = Math.max(1, Math.round(ctx.height));
  canvas.width = W; canvas.height = H;
  const g2 = canvas.getContext("2d");
  g2.fillStyle = "#101114"; g2.fillRect(0, 0, W, H);
  const geo = goboGeometry(ctx.ctl);
  if (!geo) return { inner: { x: 0, y: 0, w: W, h: H }, scale: 1, note: L("NoLight") };
  const fit = fitToCard(geo, W, H, ctx.frame);
  const { s, X, Y } = fit;
  const pic = cardPicture(geo, fit, ctx, [W, H]);
  showPicture(g2, pic, outlinePath(geo.outline, fit));
  if (pic.loading) setTimeout(() => ctx.ctl.changed(), 300);
  const [ax, ay, aw, ah] = geo.area;
  const inner = { x: X(ax), y: Y(ay), w: aw * s, h: ah * s };
  const marks = ({ px = 1 } = {}) => marksSvg(geo, fit, px);
  return { inner, scale: s, marks, size: sizeText(geo), axis: turningPoint(geo, fit), moving: fx.fxMoving(geo.cfg.fx), note: noteFor(geo, pic) };
}
