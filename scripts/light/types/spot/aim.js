import { spotGeometry } from "../../../core/spot-geometry.js";
import { pxPerUnit } from "../../../host/scene/canvas.js";
import { aimFor, lampOffset } from "../../animate/motion.js";
import { BEAM_DEFAULTS, beamConfig, isSource, spotFlags } from "./flags.js";
import { lightsWhere } from "../scaffold.js";

// Dragged targets' preview positions, by target id.
const livePos = new Map();

// False when the target was there already.
export function moveLive(targetId, at) {
  const was = livePos.get(targetId);
  if (was && was.x === at.x && was.y === at.y && was.elevation === at.elevation) return false;
  livePos.set(targetId, at);
  return true;
}

// True when a drag had the target elsewhere.
export function dropLive(targetId) {
  return livePos.delete(targetId);
}

export function clearLive() {
  livePos.clear();
}

// A dragged preview wins over the saved document.
export function targetPosition(targetId) {
  if (!targetId) return null;
  const live = livePos.get(targetId);
  if (live) return live;
  const doc = canvas.scene?.lights?.get(targetId);
  if (!doc) return null;
  return { x: doc.x, y: doc.y, elevation: Number(doc.elevation) || 0 };
}

// Every client turns the beam from the flag and its own clock, so a sweep writes no documents; speed is in degrees per second.
export function sweepAngle(sweep, now = Date.now()) {
  const speed = Number(sweep?.speed) || 0;
  if (!speed) return 0;
  return ((speed * (now - (Number(sweep.epoch) || 0))) / 1000) * Math.PI / 180;
}
// The target point turned round the light by the sweep.
export function swept(doc, target, sweep) {
  const a = sweepAngle(sweep);
  if (!a) return target;
  const dx = target.x - doc.x, dy = target.y - doc.y, c = Math.cos(a), s = Math.sin(a);
  return { ...target, x: doc.x + dx * c - dy * s, y: doc.y + dx * s + dy * c };
}

// Where a source's lamp is and what it points at now, its motions included; null without a target.
export function aimNow(doc, cfg = spotFlags(doc)) {
  const at = targetPosition(cfg.targetId);
  if (!at) return null;
  // The lamp swings (pendulum); the aim turns (scan) and wanders (search).
  const off = lampOffset(doc);
  const lamp = { x: doc.x + off.x, y: doc.y + off.y };
  const turned = cfg.sweep ? swept(lamp, at, cfg.sweep) : at;
  return { lamp, target: aimFor(doc, turned, lamp.x, lamp.y) };
}

// A source's beam config, target position and pool geometry (px); `reason` explains a missing pool.
export function computeSpot(doc) {
  const cfg = beamConfig(doc);
  const aim = aimNow(doc, cfg);
  if (!aim) return { cfg, target: null, geom: null, reason: "noTarget" };
  const { lamp, target } = aim;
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

// Saved and dragged source placeables that point at a target.
export function sourcesFor(targetId) {
  return lightsWhere(doc => isSource(doc) && spotFlags(doc).targetId === targetId);
}
