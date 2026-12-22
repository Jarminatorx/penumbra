import { dragCopies, typeInForce } from "../../host/scene/lights.js";
import { FLAGS } from "../../core/flag-schema.js";
import { describeLight } from "../../light/descriptor.js";
import { flagData, ownFlags, readFlag } from "../../host/scene/flags.js";
import * as fx from "../../../node_modules/panel-kit/fx.js";
import { omniStretch, placedFrame } from "../../core/gobo/frame.js";
import { goboConfig, tileFor } from "../../light/gobo/config.js";
import { directionalGoboFrame, flatFrame, zoomFrame } from "../../light/gobo/values.js";
import { pxPerUnit } from "../../host/scene/canvas.js";

const KEYS = ["image", "path", "zoom", "scale", "scaleX", "scaleY", "fit", "tile", "projection", "copies", "offsetX", "offsetY", "rotation", "blur", "gain", "strength", ...fx.FX_KEYS.filter(k => k !== "tile")];
const GOBO_DEFAULTS = FLAGS.gobo.defaults;
// Tile's default depends on the light's type, so tileFor gives it and neither table holds one.
const FX_FIELD_DEFAULTS = Object.fromEntries(Object.entries(fx.FX_DEFAULTS).filter(([k]) => k !== "tile"));
// Every other gobo field's default, the kit's motion fields included.
export const GOBO_FIELD_DEFAULTS = { ...GOBO_DEFAULTS, ...FX_FIELD_DEFAULTS };

function blankValue(doc, saved, k) {
  if (k === "tile") return tileFor(saved, typeInForce(doc));
  return k in saved ? saved[k] : GOBO_FIELD_DEFAULTS[k] ?? null;
}

// The gobo as the sheet's fields have it: a blank field takes the saved value, else the default.
function sheetGobo(ctl) {
  const saved = readFlag(ctl.doc, FLAGS.gobo) ?? {};
  const g = { ...saved };
  for (const k of KEYS) {
    if (!ctl.field(k)) continue;
    const v = ctl.value(k);
    g[k] = v === null || v === undefined ? blankValue(ctl.doc, saved, k) : v;
  }
  return g;
}

const isDragCopyOf = (copy, id) => copy.document.id === id && !copy.destroyed && copy.lightSource;

// While Foundry drags a light, its drag copy holds the position and the original loses its gobo frame.
function onCanvas(doc) {
  const copy = doc.id ? dragCopies().find(p => isDragCopyOf(p, doc.id)) : null;
  return copy ?? doc.object ?? null;
}

// The frame helpers read a document, so this stands in for one with the sheet's gobo.
export function liveDoc(ctl) {
  const doc = ctl?.doc;
  if (!doc) return null;
  const at = onCanvas(doc)?.document ?? doc;
  const flags = { ...doc.flags, ...flagData({ ...ownFlags(doc), [FLAGS.gobo.key]: sheetGobo(ctl) }) };
  return { id: doc.id, x: at.x, y: at.y, elevation: at.elevation, rotation: at.rotation, config: doc.config, flags, documentName: "AmbientLight" };
}

// A drag's first frame gives a light no geometry; its last geometry shows meanwhile.
const lastGeo = new Map();

function lastGeometry(d) {
  const was = d.id ? lastGeo.get(d.id) : null;
  const cfg = goboConfig(d);
  return was && cfg ? { ...was, cfg } : null;
}

// Where the gobo lands: its type, the light's square (L), the placed frame, the area to show (scene px), the outline, the config.
export function goboGeometry(ctl) {
  const d = liveDoc(ctl);
  if (!d) return null;
  const geo = geometryOf(d, onCanvas(ctl.doc)?.lightSource, ctl.doc.object?.lightSource);
  if (!geo) return lastGeometry(d);
  lastGeo.set(d.id, geo);
  return geo;
}

const keptBase = source => (source ? describeLight(source).goboBase : null);
const goboBase = (src, fallback) => keptBase(src) ?? keptBase(fallback);

function geometryOf(d, src, fallback) {
  const cfg = goboConfig(d);
  if (!cfg) return null;
  const lightType = typeInForce(d);
  if (lightType === "spot") return spotGeometry(d, cfg, goboBase(src, fallback));
  if (lightType === "directional") return directionalGeometry(d, cfg, goboBase(src, fallback));
  return pointGeometry(d, cfg, src ?? fallback);
}

function boundsOf(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return Number.isFinite(x0) ? [x0, y0, x1 - x0, y1 - y0] : null;
}

function spotGeometry(d, cfg, base) {
  if (!base?.frame) return null;
  const sized = zoomFrame(d, base.frame);
  const frame = placedFrame(sized, cfg);
  const pts = base.pool ?? [];
  const area = boundsOf(pts);
  if (!area) return null;
  return { form: "spot", cfg, L: base.L, frame, polar: false, area, outline: { poly: pts }, base: sized };
}

function directionalGeometry(d, cfg, base) {
  if (!base?.dir) return null;
  const f = directionalGoboFrame(d, base.dir);
  const frame = placedFrame(f, cfg), half = 1.5 * Math.max(Math.abs(f.a), Math.abs(f.b));
  const area = [f.cx - half, f.cy - half, 2 * half, 2 * half];
  return { form: "directional", cfg, L: base.L, frame, polar: false, area, outline: { rect: area }, base: f };
}

// The light's square (L) and its elevation, from the source where it has them.
function sourcePlace(source, d) {
  const data = source.data ?? {};
  return { L: { x: data.x ?? d.x, y: data.y ?? d.y, r: source.radius || data.dim || 1 }, elevation: data.elevation ?? d.elevation };
}

function pointGeometry(d, cfg, source) {
  if (!source) return null;
  const { L: Lq, elevation } = sourcePlace(source, d), r = Lq.r;
  const area = [Lq.x - r, Lq.y - r, 2 * r, 2 * r];
  const outline = { circle: [Lq.x, Lq.y, r] };
  if (cfg.projection === "flat") {
    const f = flatFrame(cfg, Lq);
    return { form: "flat", cfg, L: Lq, frame: placedFrame(f, cfg), polar: false, area, outline, base: f };
  }
  return { form: "omni", cfg, L: Lq, frame: null, polar: true, area, outline, stretch: omniStretch(r, elevation, pxPerUnit()), base: null };
}
