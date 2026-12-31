import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { aimNow, computeSpot } from "../../scripts/light/types/spot/aim.js";

// The icon turns by aimNow, the beam is built by computeSpot: both must point the same way through every motion.
const target = { x: 1000, y: 0, elevation: 0 };
const spot = motion => ({ documentName: "AmbientLight", x: 0, y: 0, elevation: 10, flags: { penumbra: { spot: { targetId: "t", cone: 40, range: 60 }, motion } } });
const turn = a => Math.atan2(a.target.y - a.lamp.y, a.target.x - a.lamp.x);
let was;
beforeEach(() => {
  was = globalThis.canvas;
  globalThis.canvas = { dimensions: { size: 100, distance: 5 }, scene: { grid: { units: "ft" }, lights: new Map([["t", target]]) } };
  vi.useFakeTimers({ now: 1300 });
});
afterEach(() => { globalThis.canvas = was; vi.useRealTimers(); });

test("still: points at its target", () => expect(turn(aimNow(spot({})))).toBeCloseTo(0, 9));
test("no target: null", () => expect(aimNow({ ...spot({}), flags: { penumbra: { spot: {} } } })).toBeNull());
for (const [type, m] of Object.entries({ scan: { arc: 90, speed: 30, epoch: 0 }, search: { radius: 3, speed: 0.2, epoch: 0 }, pendulum: { length: 20, swing: 30, direction: 90, epoch: 0 } })) {
  test(`${type}: turns, as the beam does`, () => {
    const doc = spot({ [type]: m }), a = aimNow(doc), s = computeSpot(doc);
    expect(Math.abs(turn(a))).toBeGreaterThan(0.01);
    expect(turn(a)).toBeCloseTo(turn(s), 9);
  });
}
