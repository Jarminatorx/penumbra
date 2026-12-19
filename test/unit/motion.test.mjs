// Motions (scripts/motion.js): the pure maths behind search, scan, pendulum and breathe, and the API's flag writes.
// Run: node test/unit/motion.test.mjs
globalThis.canvas = { dimensions: { size: 100, distance: 5 }, scene: { grid: { units: "ft" } } };
const M = await import("../../scripts/motion.js");
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

// Scan: ±arc/2, resting at the ends (a good share of the time near ±arc/2).
{
  const m = { arc: 90, speed: 30, epoch: 0 };
  let max = 0, rest = 0; const N = 600, P = 2 * 90 / 30;
  for (let i = 0; i < N; i++) { const a = M.scanAngle(m, (i / N) * P * 1000) * 180 / Math.PI; max = Math.max(max, Math.abs(a)); if (Math.abs(a) > 44.9) rest++; }
  check(near(max, 45, 1e-6), `scan: swings ±45° for a 90° arc (${max.toFixed(2)})`);
  check(rest / N > 0.2 && rest / N < 0.5, `scan: rests at each end (${(100 * rest / N).toFixed(0)}% of the time)`);
  check(M.scanAngle(m, 0) === 0, "scan: starts in the middle (aimed at the target)");
}
// Search: wanders within its radius, keeps moving, smooth.
{
  const m = { radius: 2, speed: 0.15, epoch: 0 };
  let max = 0, jump = 0, prev = M.searchOffset(m, 0, 100);
  for (let t = 50; t < 60000; t += 50) {
    const o = M.searchOffset(m, t, 100);
    max = Math.max(max, Math.hypot(o.x, o.y)); jump = Math.max(jump, Math.hypot(o.x - prev.x, o.y - prev.y)); prev = o;
  }
  check(max <= 2 * 100 * Math.SQRT2 + 1e-6 && max > 150, `search: stays within ~its radius (max ${max.toFixed(0)} px for 2 squares)`);
  check(jump < 25, `search: smooth (largest step per 50 ms ${jump.toFixed(1)} px)`);
}
// Pendulum: period from the rope (5 ft = 1.524 m → 2.477 s); quarter period = L sin(swing); direction turns it.
{
  const T = M.pendulumPeriod(5, M.metresPerUnit("ft"));
  check(near(T, 2 * Math.PI * Math.sqrt(1.524 / 9.81), 1e-9), `pendulum: period ${T.toFixed(3)} s for a 5 ft rope`);
  check(near(M.pendulumPeriod(5, M.metresPerUnit("m")), 2 * Math.PI * Math.sqrt(5 / 9.81), 1e-9), "pendulum: metres too");
  const m = { length: 5, swing: 15, direction: 90, ellipse: 0, epoch: 0 };
  const q = M.pendulumOffset(m, T * 250, 20);   // a quarter period, 20 px per unit
  check(near(q.x, 0, 1e-6) && near(q.y, 100 * Math.sin(15 * Math.PI / 180), 1e-6), `pendulum: swings along its direction (${q.x.toFixed(2)}, ${q.y.toFixed(2)})`);
  const c = M.pendulumOffset({ ...m, direction: 0, ellipse: 1 }, 0, 20);
  check(near(c.x, 0) && near(c.y, 100 * Math.sin(15 * Math.PI / 180)), "pendulum: ellipse 1 goes round (sideways at the start)");
}
// Breathe: around 1, within depth; glow follows bulb.
{
  const m = { period: 2, depth: 0.5, epoch: 0 };
  const hi = M.breatheScales(m, 500), lo = M.breatheScales(m, 1500);
  check(near(hi.bulb, 1.5) && near(lo.bulb, 0.5) && near(hi.glow, 1.4) && near(lo.glow, 0.6), `breathe: bulb 0.5–1.5, glow 0.6–1.4 at depth 0.5 (${JSON.stringify([hi, lo])})`);
}
// Per document: defaults filled, null = off, nothing for an ordinary light.
{
  const doc = { flags: { penumbra: { motion: { scan: { epoch: 0 }, breathe: null } } } };
  const ms = M.motionsOf(doc);
  check(ms.scan?.arc === 90 && !("breathe" in ms) && M.hasMotion(doc) && !M.hasMotion({ flags: {} }), "motionsOf: defaults filled, null is off");
  const aim = M.aimFor({ flags: { penumbra: { motion: { scan: { arc: 180, speed: 90, epoch: 0 } } } } }, { x: 100, y: 0, elevation: 0 }, 0, 0, 1000 * (2 * 180 / 90) / 4);
  check(near(aim.x, 0, 1e-6) && near(aim.y, 100, 1e-6), `aimFor: scan turns the aim round the lamp (${aim.x.toFixed(2)}, ${aim.y.toFixed(2)})`);
  check(M.scalesFor({ flags: {} }).bulb === 1 && M.lampOffset({ flags: {} }).x === 0, "no motion: nothing changes");
}
// API: flag writes.
{
  const writes = [];
  const doc = { flags: { penumbra: {} }, update: async u => writes.push(u) };
  await M.start(doc, "pendulum", { swing: 20 });
  const w = writes[0]["flags.penumbra.motion.pendulum"];
  check(w.swing === 20 && w.length === 5 && w.epoch > 0, "start: defaults + params + a start time");
  doc.flags.penumbra.motion = { pendulum: w };
  await M.toggle(doc, "pendulum");
  check(writes[1]["flags.penumbra.motion.pendulum"] === null, "toggle: stops a running motion");
  let threw = false; try { await M.start(doc, "nope"); } catch { threw = true; }
  check(threw, "start: unknown type throws");
}
// Update storms: the GM is told once when a light is saved many times a second.
{
  const hooks = {}, warns = [], notes = [];
  globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f) };
  globalThis.game = { user: { isGM: true }, i18n: { localize: k => k } };
  globalThis.ui = { notifications: { warn: m => notes.push(m) } };
  const warn = console.warn; console.warn = m => warns.push(m);
  globalThis.foundry = { canvas: { placeables: { AmbientLight: { prototype: { _getLightSourceData() { return {}; } } } } } };
  M.init();
  const doc = { id: "L1", name: "Lamp", flags: {} };
  for (let i = 0; i < 30; i++) hooks.updateAmbientLight.forEach(f => f({ id: "L2", name: "Sheet" }, {}, { penumbraSheet: true }));
  for (let i = 0; i < 15; i++) hooks.updateAmbientLight.forEach(f => f(doc, {}, {}));
  for (let i = 0; i < 15; i++) hooks.updateAmbientLight.forEach(f => f(doc, {}, {}));
  console.warn = warn;
  check(warns.length === 1 && /saved 12 times/.test(warns[0]) && notes.length === 1, `storm: one console warning and one notification; the light sheet's live saves don't count (${warns.length}, ${notes.length})`);
}
console.log(fails ? `motion: ${fails} FAILED` : `motion: ${passes} passed`);
process.exit(fails ? 1 : 0);
