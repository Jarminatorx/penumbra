import { spotGeometry } from "../../../core/spot-geometry.js";
import { pxPerUnit } from "../../../host/canvas.js";
import { aimFor, lampOffset } from "../../motion.js";
import { BEAM_DEFAULTS, beamConfig, isSource, spotFlags } from "./flags.js";

/** Live positions of targets being dragged (preview clones), by target id. */
const livePos = new Map();

/** A dragged target is at `at`; false when it was there already. */
export function moveLive(targetId, at) {
  const was = livePos.get(targetId);
  if (was && was.x === at.x && was.y === at.y && was.elevation === at.elevation) return false;
  livePos.set(targetId, at);
  return true;
}

/** The target is where its document says again; true when a drag had it elsewhere. */
export function dropLive(targetId) {
  return livePos.delete(targetId);
}

export function clearLive() {
  livePos.clear();
}

/** A target's current position: a dragged preview wins over the saved document. */
export function targetPosition(targetId) {
  if (!targetId) return null;
  const live = livePos.get(targetId);
  if (live) return live;
  const doc = canvas.scene?.lights?.get(targetId);
  if (!doc) return null;
  return { x: doc.x, y: doc.y, elevation: Number(doc.elevation) || 0 };
}

/*
 * Sweep (a siren): flags.penumbra.spot.sweep = { speed (° per second; negative
 * turns the other way), epoch (Date.now() when it started) }. The beam turns
 * round the light at the target's distance, on every client from the flag and
 * its own clock: no document writes while it turns. Null: still.
 */
export function sweepAngle(sweep, now = Date.now()) {
  const speed = Number(sweep?.speed) || 0;
  if (!speed) return 0;
  return ((speed * (now - (Number(sweep.epoch) || 0))) / 1000) * Math.PI / 180;
}
/** The target point turned round the light by the sweep. */
export function swept(doc, target, sweep) {
  const a = sweepAngle(sweep);
  if (!a) return target;
  const dx = target.x - doc.x, dy = target.y - doc.y, c = Math.cos(a), s = Math.sin(a);
  return { ...target, x: doc.x + dx * c - dy * s, y: doc.y + dx * s + dy * c };
}

/**
 * Everything a source light needs: its beam config, target position and pool
 * geometry (px). `reason` explains a missing pool.
 */
export function computeSpot(doc) {
  const cfg = beamConfig(doc);
  const at = targetPosition(cfg.targetId);
  if (!at) return { cfg, target: null, geom: null, reason: "noTarget" };
  // Motions (motion.js): the lamp swings (pendulum), the aim turns (scan) and wanders (search).
  const off = lampOffset(doc);
  const lamp = { x: doc.x + off.x, y: doc.y + off.y };
  const turned = cfg.sweep ? swept(lamp, at, cfg.sweep) : at;
  const target = aimFor(doc, turned, lamp.x, lamp.y);
  const k = pxPerUnit();
  const geom = spotGeometry({
    lx: lamp.x, ly: lamp.y, lz: (Number(doc.elevation) || 0) * k,
    tx: target.x, ty: target.y, tz: target.elevation * k,
    cone: Number(cfg.cone) || BEAM_DEFAULTS.cone,
    penumbra: Number(cfg.penumbra) || 0,
    range: Math.max(1, Number(cfg.range) || BEAM_DEFAULTS.range) * k
  });
  return { cfg, target, lamp, geom, reason: geom ? null : "below" };
}

/** Source placeables (saved and dragged previews) that point at a target. */
export function sourcesFor(targetId) {
  const layer = canvas.lighting;
  if (!layer) return [];
  const all = [...(layer.placeables ?? []), ...(layer.preview?.children ?? [])];
  return all.filter(l => isSource(l.document) && spotFlags(l.document).targetId === targetId);
}
