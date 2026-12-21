// Motions (scripts/motion.js): the pure maths behind search, scan, pendulum and breathe, and the API's flag writes.
import { expect, test } from "vitest";

globalThis.canvas = { dimensions: { size: 100, distance: 5 }, scene: { grid: { units: "ft" } } };
const M = await import("../../scripts/motion.js");
const { host } = await import("../../scripts/host/index.js");

test("scan: swings ±45° for a 90° arc", () => {
  const m = { arc: 90, speed: 30, epoch: 0 };
  let max = 0; const N = 600, P = 2 * 90 / 30;
  for (let i = 0; i < N; i++) max = Math.max(max, Math.abs(M.scanAngle(m, (i / N) * P * 1000) * 180 / Math.PI));
  expect(Math.abs(max - 45)).toBeLessThan(1e-6);
});

test("scan: rests at each end", () => {
  const m = { arc: 90, speed: 30, epoch: 0 };
  let rest = 0; const N = 600, P = 2 * 90 / 30;
  for (let i = 0; i < N; i++) if (Math.abs(M.scanAngle(m, (i / N) * P * 1000) * 180 / Math.PI) > 44.9) rest++;
  expect(rest / N).toBeGreaterThan(0.2);
  expect(rest / N).toBeLessThan(0.5);
});

test("scan: starts in the middle (aimed at the target)", () => {
  expect(M.scanAngle({ arc: 90, speed: 30, epoch: 0 }, 0)).toBe(0);
});

function searchWalk() {
  const m = { radius: 2, speed: 0.15, epoch: 0 };
  let max = 0, jump = 0, prev = M.searchOffset(m, 0, 100);
  for (let t = 50; t < 60000; t += 50) {
    const o = M.searchOffset(m, t, 100);
    max = Math.max(max, Math.hypot(o.x, o.y)); jump = Math.max(jump, Math.hypot(o.x - prev.x, o.y - prev.y)); prev = o;
  }
  return { max, jump };
}

test("search: stays within ~its radius", () => {
  const { max } = searchWalk();
  expect(max).toBeLessThanOrEqual(2 * 100 * Math.SQRT2 + 1e-6);
  expect(max).toBeGreaterThan(150);
});

test("search: smooth", () => {
  expect(searchWalk().jump).toBeLessThan(25);
});

test("pendulum: period for a 5 ft rope", () => {
  const T = M.pendulumPeriod(5, M.metresPerUnit("ft"));
  expect(Math.abs(T - 2 * Math.PI * Math.sqrt(1.524 / 9.81))).toBeLessThan(1e-9);
});

test("pendulum: metres too", () => {
  expect(Math.abs(M.pendulumPeriod(5, M.metresPerUnit("m")) - 2 * Math.PI * Math.sqrt(5 / 9.81))).toBeLessThan(1e-9);
});

test("pendulum: swings along its direction", () => {
  const T = M.pendulumPeriod(5, M.metresPerUnit("ft"));
  const m = { length: 5, swing: 15, direction: 90, ellipse: 0, epoch: 0 };
  const q = M.pendulumOffset(m, T * 250, 20);
  expect(Math.abs(q.x - 0), "x").toBeLessThan(1e-6);
  expect(Math.abs(q.y - 100 * Math.sin(15 * Math.PI / 180)), "y").toBeLessThan(1e-6);
});

test("pendulum: ellipse 1 goes round (sideways at the start)", () => {
  const m = { length: 5, swing: 15, direction: 90, ellipse: 0, epoch: 0 };
  const c = M.pendulumOffset({ ...m, direction: 0, ellipse: 1 }, 0, 20);
  expect(Math.abs(c.x - 0), "x").toBeLessThan(1e-6);
  expect(Math.abs(c.y - 100 * Math.sin(15 * Math.PI / 180)), "y").toBeLessThan(1e-6);
});

test("breathe: bulb 0.5–1.5, glow 0.6–1.4 at depth 0.5", () => {
  const m = { period: 2, depth: 0.5, epoch: 0 };
  const hi = M.breatheScales(m, 500), lo = M.breatheScales(m, 1500);
  expect(Math.abs(hi.bulb - 1.5), "hi bulb").toBeLessThan(1e-6);
  expect(Math.abs(lo.bulb - 0.5), "lo bulb").toBeLessThan(1e-6);
  expect(Math.abs(hi.glow - 1.4), "hi glow").toBeLessThan(1e-6);
  expect(Math.abs(lo.glow - 0.6), "lo glow").toBeLessThan(1e-6);
});

test("motionsOf: defaults filled, null is off", () => {
  const doc = { flags: { penumbra: { motion: { scan: { epoch: 0 }, breathe: null } } } };
  const ms = M.motionsOf(doc);
  expect(ms.scan.arc).toBe(90);
  expect(ms).not.toHaveProperty("breathe");
  expect(M.hasMotion(doc)).toBe(true);
  expect(M.hasMotion({ flags: {} })).toBe(false);
});

test("aimFor: scan turns the aim round the lamp", () => {
  const aim = M.aimFor({ flags: { penumbra: { motion: { scan: { arc: 180, speed: 90, epoch: 0 } } } } }, { x: 100, y: 0, elevation: 0 }, 0, 0, 1000 * (2 * 180 / 90) / 4);
  expect(Math.abs(aim.x - 0), "x").toBeLessThan(1e-6);
  expect(Math.abs(aim.y - 100), "y").toBeLessThan(1e-6);
});

test("no motion: nothing changes", () => {
  expect(M.scalesFor({ flags: {} }).bulb).toBe(1);
  expect(M.lampOffset({ flags: {} }).x).toBe(0);
});

const writes = [];
const doc = { flags: { penumbra: {} }, update: async u => writes.push(u) };

test("start: defaults + params + a start time", async () => {
  await M.start(doc, "pendulum", { swing: 20 });
  const w = writes[0]["flags.penumbra.motion.pendulum"];
  expect(w.swing).toBe(20);
  expect(w.length).toBe(5);
  expect(w.epoch).toBeGreaterThan(0);
  doc.flags.penumbra.motion = { pendulum: w };
});

test("toggle: stops a running motion", async () => {
  await M.toggle(doc, "pendulum");
  expect(writes[1]["flags.penumbra.motion.pendulum"]).toBeNull();
});

test("start: unknown type throws", async () => {
  await expect(M.start(doc, "nope")).rejects.toThrow();
});

test("storm: one console warning and one notification; the light sheet's live saves don't count", () => {
  const hooks = {}, warns = [], notes = [];
  globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once() {} };
  globalThis.game = { user: { isGM: true }, i18n: { localize: k => k } };
  globalThis.ui = { notifications: { warn: m => notes.push(m) } };
  const warn = console.warn; console.warn = m => warns.push(m);
  try {
    globalThis.foundry = { canvas: { placeables: { AmbientLight: { prototype: { _getLightSourceData() { return {}; } } } } } };
    M.feature.init(host);
    const lamp = { id: "L1", name: "Lamp", flags: {} };
    for (let i = 0; i < 30; i++) hooks.updateAmbientLight.forEach(f => f({ id: "L2", name: "Sheet" }, {}, { penumbraSheet: true }));
    for (let i = 0; i < 15; i++) hooks.updateAmbientLight.forEach(f => f(lamp, {}, {}));
    for (let i = 0; i < 15; i++) hooks.updateAmbientLight.forEach(f => f(lamp, {}, {}));
  } finally {
    console.warn = warn;
  }
  expect(warns).toHaveLength(1);
  expect(warns[0]).toMatch(/saved 12 times/);
  expect(notes).toHaveLength(1);
});
