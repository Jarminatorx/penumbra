/**
 * Motions: Penumbra-only animation a light runs on every client from one small
 * flag and the client's own clock (like a spotlight's sweep). Nothing is
 * written while it moves, so it costs no network traffic and every client sees
 * the same thing.
 *
 * flags.penumbra.motion = { <type>: { ...params, epoch } | null, ... }
 *   search   (spotlight)  the aim wanders round its target: a guard scanning a
 *                         yard. { radius: grid squares, speed: wanders per second }
 *   scan     (spotlight)  the beam swings back and forth, resting at each end.
 *                         { arc: degrees, speed: degrees per second }
 *   pendulum (point, spotlight) the lamp swings on a rope; its shadows swing
 *                         with it. Period from the rope's length (real physics).
 *                         { length: scene units, swing: degrees, direction:
 *                         degrees (0 = east), ellipse: 0–1 (0 a line, 1 a circle) }
 *   breathe  (any light)  bulb size (shadow softness) and volumetric glow rise
 *                         and fall together. { period: seconds, depth: 0–1 }
 *
 * The maths is pure (exported for tests). Where it's applied:
 * - light/kinds/spot/index.js: lamp position (pendulum), aim (search, scan); its sweep
 *   re-aims spotlights with motions.
 * - here: point lights' position (pendulum), and the work in every frame (host/schedule.js)
 *   that rebuilds moving or breathing lights other than spotlights.
 * - effects/soft-shadows/config.js: bulb size × breathe; effects/volumes/index.js: glow × breathe.
 * Macros: api.motion.start(light, type, params), stop(light, type), toggle.
 */
import { FLAGS } from "../core/flag-schema.js";
import { defineFeature } from "../host/feature.js";
import { flagField, readFlag } from "../host/flags.js";
import { MODULE_ID } from "../core/ids.js";
import { pxPerUnit } from "../host/canvas.js";
import { lightKind } from "../host/lights.js";
import { quality } from "../host/quality.js";

const MOTION_TYPES = ["search", "scan", "pendulum", "breathe"];
const MOTION_DEFAULTS = FLAGS.motion.defaults;

/** A light document's active motions: { type: params } (defaults filled in). */
export function motionsOf(doc) {
  const m = readFlag(doc, FLAGS.motion);
  if (!m || typeof m !== "object") return {};
  const out = {};
  for (const t of MOTION_TYPES) if (m[t] && typeof m[t] === "object") out[t] = { ...MOTION_DEFAULTS[t], ...m[t] };
  return out;
}
export const hasMotion = doc => Object.keys(motionsOf(doc)).length > 0;

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const seconds = (m, now) => (now - num(m.epoch, 0)) / 1000;

/** Scan: the beam's turn (radians) at time `now` (ms): ±arc/2, resting a moment at each end. */
export function scanAngle(m, now = Date.now()) {
  const arc = Math.abs(num(m.arc, 90)), speed = Math.abs(num(m.speed, 30));
  if (!(arc > 0) || !(speed > 0)) return 0;
  const period = 2 * arc / speed;
  const s = Math.sin(2 * Math.PI * seconds(m, now) / period);
  return (arc / 2) * Math.max(-1, Math.min(1, 1.35 * s)) * Math.PI / 180;
}

/** Search: the aim's offset (px) from its target at time `now`: smooth, never repeating exactly. */
export function searchOffset(m, now = Date.now(), grid = 100) {
  const r = num(m.radius, 2) * grid, w = 2 * Math.PI * num(m.speed, 0.15), t = seconds(m, now);
  return {
    x: r * (0.62 * Math.sin(w * t + 0.3) + 0.38 * Math.sin(w * 2.31 * t + 1.7)),
    y: r * (0.62 * Math.sin(w * 1.37 * t + 2.1) + 0.38 * Math.sin(w * 2.93 * t + 0.4))
  };
}

/** Metres per scene unit (ft and m known; anything else is taken as feet). */
export function metresPerUnit(units = globalThis.canvas?.scene?.grid?.units) {
  const u = String(units ?? "ft").trim().toLowerCase();
  if (["m", "meter", "meters", "metre", "metres"].includes(u)) return 1;
  if (["km"].includes(u)) return 1000;
  if (["mi", "mile", "miles"].includes(u)) return 1609.34;
  return 0.3048;
}

/** Pendulum: period (s) of a rope `length` scene units long (2π √(L / g)). */
export function pendulumPeriod(length, mPerUnit = metresPerUnit()) {
  return 2 * Math.PI * Math.sqrt(Math.max(0.05, num(length, 5) * mPerUnit) / 9.81);
}

/** Pendulum: the lamp's offset (px) at time `now`. */
export function pendulumOffset(m, now = Date.now(), pxPerSceneUnit = 20, mPerUnit = metresPerUnit()) {
  const L = Math.max(0, num(m.length, 5)) * pxPerSceneUnit;
  const amp = num(m.swing, 15) * Math.PI / 180;
  const ph = 2 * Math.PI * seconds(m, now) / pendulumPeriod(m.length, mPerUnit);
  const along = L * Math.sin(amp * Math.sin(ph));
  const across = L * Math.sin(amp * Math.min(1, Math.max(0, num(m.ellipse, 0))) * Math.cos(ph));
  const d = num(m.direction, 0) * Math.PI / 180, c = Math.cos(d), s = Math.sin(d);
  return { x: along * c - across * s, y: along * s + across * c };
}

/** Breathe: { bulb, glow } multipliers at time `now` (1 = unchanged). */
export function breatheScales(m, now = Date.now()) {
  const depth = Math.min(1, Math.max(0, num(m.depth, 0.4)));
  const period = Math.max(0.2, num(m.period, 3));
  const w = Math.sin(2 * Math.PI * seconds(m, now) / period);   // −1 … 1
  return { bulb: Math.max(0.05, 1 + depth * w), glow: Math.max(0, 1 + 0.8 * depth * w) };
}

/** The lamp's offset (px) for a document now: pendulum, else none. */
export function lampOffset(doc, now = Date.now()) {
  const m = motionsOf(doc).pendulum;
  return m ? pendulumOffset(m, now, pxPerUnit()) : { x: 0, y: 0 };
}

/** The aim for a spotlight now: target point turned (scan) and moved (search) round the lamp at (lx, ly). */
export function aimFor(doc, target, lx, ly, now = Date.now()) {
  const ms = motionsOf(doc);
  let { x, y } = target;
  if (ms.search) {
    const o = searchOffset(ms.search, now, globalThis.canvas?.dimensions?.size ?? 100);
    x += o.x; y += o.y;
  }
  if (ms.scan) {
    const a = scanAngle(ms.scan, now), c = Math.cos(a), s = Math.sin(a);
    const dx = x - lx, dy = y - ly;
    x = lx + dx * c - dy * s; y = ly + dx * s + dy * c;
  }
  return { ...target, x, y };
}

/** Breathe multipliers for a document now ({ bulb: 1, glow: 1 } without breathe). */
export function scalesFor(doc, now = Date.now()) {
  const m = motionsOf(doc).breathe;
  return m ? breatheScales(m, now) : { bulb: 1, glow: 1 };
}

/* -------------------------------------------- */
/*  Running                                     */
/* -------------------------------------------- */

const run = { frames: null, last: 0, breathed: new Map() };
const BREATHE_MS = 100;

/** Lights `tick` rebuilds: any with a motion, except spotlights (light/kinds/spot/index.js re-aims those). */
function movingLights() {
  return (globalThis.canvas?.lighting?.placeables ?? []).filter(l => !l.isPreview && lightKind(l.document) !== "spot" && hasMotion(l.document));
}

function tick() {
  const now = performance.now();
  if (now - run.last < (quality().motionMs ?? 33)) return;
  run.last = now;
  const lights = movingLights();
  if (!lights.length) { stop(); return; }
  let n = 0;
  for (const light of lights) {
    // Breathing alone changes slowly and doesn't move the light: a rebuild every BREATHE_MS is plenty.
    const ms = motionsOf(light.document);
    if (!ms.pendulum && ms.breathe && now - (run.breathed.get(light.id) ?? 0) < BREATHE_MS) continue;
    run.breathed.set(light.id, now);
    n++;
    try { light.initializeLightSource(); }
    catch (err) { console.error(`${MODULE_ID} | motion | failed to move light ${light.id}`, err); }
  }
  if (n) canvas.perception.update({ refreshLighting: true, refreshVision: true });
}
function stop() {
  run.frames.stop();
}
export function update() {
  if (movingLights().length) run.frames.start();
  else stop();
}

/* -------------------------------------------- */
/*  API (macros)                                */
/* -------------------------------------------- */

const docOf = light => light?.document ?? light;

/** Start (or restart) a motion on a light (GM): api.motion.start(light, "pendulum", { swing: 20 }). */
export async function start(light, type, params = {}) {
  const doc = docOf(light);
  if (!doc?.update || !MOTION_TYPES.includes(type)) throw new Error(`penumbra | motion: unknown light or type "${type}" (${MOTION_TYPES.join(", ")})`);
  return doc.update({ [flagField(FLAGS.motion, type)]: { ...MOTION_DEFAULTS[type], ...params, epoch: Date.now() } });
}
/** Stop one motion, or all of them (no type). */
async function stopMotion(light, type) {
  const doc = docOf(light);
  if (!doc?.update) return;
  if (!type) return doc.update({ [flagField(FLAGS.motion)]: null });
  return doc.update({ [flagField(FLAGS.motion, type)]: null });
}
/** Start it if it's off, stop it if it's on. */
export async function toggle(light, type, params = {}) {
  return motionsOf(docOf(light))[type] ? stopMotion(light, type) : start(light, type, params);
}

/* -------------------------------------------- */
/*  Setup                                       */
/* -------------------------------------------- */

function init(host) {
  // Point lights: the lamp where the pendulum has it (spotlights do it in light/kinds/spot/index.js).
  host.wrap("foundry.canvas.placeables.AmbientLight.prototype._getLightSourceData", function (wrapped, ...args) {
    const data = wrapped(...args);
    try {
      if (lightKind(this.document) !== "point" || !motionsOf(this.document).pendulum) return data;
      const o = lampOffset(this.document);
      return { ...data, x: data.x + o.x, y: data.y + o.y };
    } catch (err) { console.error(`${MODULE_ID} | motion`, err); return data; }
  }, path => console.error(`${MODULE_ID} | motion | can't patch ${path}: not found`));
  run.frames = host.everyFrame("update", "motion.lights", tick);
  host.on("canvasReady", update);
  // storms.warned and storms.notified stay: the GM is told of a light, and notified, once in a session.
  host.onTearDown("motion", () => { run.breathed.clear(); storms.seen.clear(); });
  // Foundry draws or removes the light's placeable after the hook: the lights are counted in the next frame.
  const recount = () => host.nextFrame("motion.recount", update);
  host.onLightEvent("createAmbientLight", "motion.lights", recount);
  // The light sheet saves as you drag its sliders (penumbraSheet): that's the GM editing, not a storm.
  host.onLightEvent("updateAmbientLight", "motion.lights", (doc, changes, options) => { recount(); if (!options?.penumbraSheet) watchStorm(doc); });
  host.onLightEvent("deleteAmbientLight", "motion.lights", recount);
}

/*
 * Update storms: a macro saving a light many times a second (an animation
 * loop) makes the server write it and every client rebuild it each time.
 * Tell the GM once (console every time a new light does it, a notification
 * once per session), pointing at motions.
 */
const STORM_COUNT = 12, STORM_MS = 2000;
const storms = { seen: new Map(), warned: new Set(), notified: false };
function watchStorm(doc) {
  if (!game.user?.isGM || !doc?.id) return;
  const now = Date.now();
  const list = (storms.seen.get(doc.id) ?? []).filter(t => now - t < STORM_MS);
  list.push(now);
  storms.seen.set(doc.id, list);
  if (list.length < STORM_COUNT || storms.warned.has(doc.id)) return;
  storms.warned.add(doc.id);
  console.warn(`${MODULE_ID} | light "${doc.name ?? doc.id}" was saved ${list.length} times in ${STORM_MS / 1000} s (a macro animating it?). Each save is a server write and a rebuild on every client. Penumbra's motions animate on each client with no saves: game.modules.get("${MODULE_ID}").api.motion`);
  if (!storms.notified) { storms.notified = true; ui.notifications?.warn?.(game.i18n.localize("PENUMBRA.Motion.Storm")); }
}

export const api = { start, stop: stopMotion, toggle, types: MOTION_TYPES, defaults: MOTION_DEFAULTS, of: light => motionsOf(docOf(light)) };

export const feature = defineFeature({ id: "motion", init, ready: () => api });
