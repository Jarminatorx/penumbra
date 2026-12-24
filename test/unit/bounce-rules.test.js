// Which tokens lifted shade reveals: a light's bounce and its Shadow Tint each have a Dim light box, and the world says how
// bright the shade must be.
import { beforeEach, describe, expect, test } from "vitest";
import { simpleState } from "../../scripts/effects/bounce/state.js";
import { simpleLitAt } from "../../scripts/effects/bounce/rules.js";

let from;
const area = { polys: [] };
const entry = more => ({ area, lift: 0.3, dim: true, fade: [0, 0, 0, 0], ...more });

beforeEach(() => {
  from = 0.01;
  globalThis.game = { settings: { get: (_, key) => (key === "bounce.dimFrom" ? from : undefined), settings: new Map() } };
  Object.assign(simpleState, { grid: { rect: { x: 0, y: 0 }, cell: 50, w: 20, h: 20 }, ids: new Uint16Array(400).fill(1), areas: [area], entries: [] });
});

describe("a token in lifted shade", () => {
  test("bounce or tint: seen with its Dim light on, hidden with it off", () => {
    for (const isTint of [false, true]) {
      simpleState.entries = [entry({ isTint })];
      expect(simpleLitAt(500, 500), `tint ${isTint}, on`).toBe(true);
      simpleState.entries = [entry({ isTint, dim: false })];
      expect(simpleLitAt(500, 500), `tint ${isTint}, off`).toBe(false);
    }
  });
  test("hidden where the shade is darker than Dim light from; two lights add up to it", () => {
    from = 0.4;
    simpleState.entries = [entry()];
    expect(simpleLitAt(500, 500)).toBe(false);
    simpleState.entries = [entry(), entry({ isTint: true })];
    expect(simpleLitAt(500, 500)).toBe(true);
    simpleState.entries = [entry(), entry({ isTint: true, dim: false })];
    expect(simpleLitAt(500, 500)).toBe(false);
  });
  test("the tint fades at its light's edge, and the token goes with it", () => {
    from = 0.15;
    simpleState.entries = [entry({ isTint: true, fade: [100, 500, 500, 0.8] })];
    expect([300, 500, 580, 700].map(x => simpleLitAt(x, 500))).toEqual([true, true, false, false]);
  });
  test("at 0, shade too dark to show still reveals nobody", () => {
    from = 0;
    simpleState.entries = [entry({ lift: 0.012 })];
    expect(simpleLitAt(500, 500)).toBe(false);
    simpleState.entries = [entry({ lift: 0.013 })];
    expect(simpleLitAt(500, 500)).toBe(true);
  });
});
