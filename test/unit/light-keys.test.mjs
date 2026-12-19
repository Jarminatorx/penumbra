// Node checks for scripts/light-keys.js (moving lights with keys). Run: node test/unit/light-keys.test.mjs
import { keyStep, stepPoint, stepDirectional, keyMover, FLUSH_MS } from "../../scripts/light-keys.js";

let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const wait = ms => new Promise(r => setTimeout(r, ms));

check(keyStep("core", 100) === 50 && keyStep("fine", 100) === 25 && keyStep("finer", 100) === 12.5 && keyStep("free", 100) === 12.5 && keyStep("fine", 100, true) === 100,
  "a step follows Light snapping (half, quarter, eighth, eighth); Alt a whole square");
// Snapping to a quarter-square lattice offset from the square's middle (fine), as dragging.
const quarter = p => ({ x: 50 + Math.round((p.x - 50) / 25) * 25, y: 50 + Math.round((p.y - 50) / 25) * 25 });
{
  const a = stepPoint({ x: 150, y: 150 }, [1, 0], { mode: "fine", size: 100, snap: quarter });
  const b = stepPoint({ x: 137, y: 150 }, [0, 1], { mode: "fine", size: 100, snap: quarter });
  const c = stepPoint({ x: 150, y: 150 }, [-1, 0], { mode: "fine", size: 100, alt: true, snap: quarter });
  const d = stepPoint({ x: 10.4, y: 10 }, [1, 1], { mode: "free", size: 100 });
  check(a.x === 175 && a.y === 150 && b.x === 125 && b.y === 175 && c.x === 50 && d.x === 23 && d.y === 23,
    `one press: a quarter square, snapped as a drag (an off-grid light lands on the grid); Alt a whole square; free in whole pixels (${JSON.stringify([a, b, c, d])})`);
  const stuck = stepPoint({ x: 50, y: 50 }, [1, 0], { mode: "finer", size: 100, snap: () => ({ x: 50, y: 50 }) });
  check(stuck.x === 62.5, "a snap that would undo the step is ignored");
}
{
  const r = stepDirectional({ rotation: 2, altitude: 45 }, [-1, 0]);
  const u = stepDirectional({ rotation: 90, altitude: 88 }, [0, -1], true);
  const dn = stepDirectional({ rotation: 90, altitude: 3 }, [0, 1]);
  check(r.rotation === 357 && r.altitude === 45 && u.altitude === 90 && u.rotation === 90 && dn.altitude === 1,
    `a directional light: left / right turn it (wrapping), up / down its altitude (1–90; Alt bigger) (${JSON.stringify([r, u, dn])})`);
}
// The mover: presses gathered, one update for every light; nothing selected or another layer: the key passes on.
{
  const updates = [];
  let active = true, sel = [];
  const m = keyMover({
    active: () => active, controlled: () => sel,
    isDirectional: d => d.dir, altitudeOf: d => d.alt, rotationOf: d => d.rotation, snapMode: () => "fine", size: () => 100, snap: quarter,
    flagPath: "flags.penumbra.directional.altitude", update: u => updates.push(u)
  });
  check(m.press([1, 0]) === false, "nothing selected: passed on");
  sel = [{ id: "a", x: 150, y: 150 }, { id: "b", x: 50, y: 50, locked: true }, { id: "s", dir: true, rotation: 10, alt: 40 }];
  active = false;
  check(m.press([1, 0]) === false, "not the Lighting layer: passed on");
  active = true;
  for (let i = 0; i < 4; i++) m.press([1, 0]);
  m.press([0, -1], true);
  check(updates.length === 0, "held: nothing saved at once");
  await wait(FLUSH_MS + 40);
  const u = updates[0] ?? [];
  const a = u.find(x => x._id === "a"), s = u.find(x => x._id === "s");
  check(updates.length === 1 && u.length === 2 && a.x === 250 && a.y === 50 && s.rotation === 30 && s["flags.penumbra.directional.altitude"] === 55 && !u.some(x => x._id === "b"),
    `presses gathered into one update: the light a whole square on and up one (4 quarters, Alt up); the directional light turned 20°, altitude +15; a locked light left (${JSON.stringify(updates)})`);
}
console.log(fails ? `${fails} FAILED, ${passes} passed` : `ALL ${passes} PASSED`);
process.exit(fails ? 1 : 0);
