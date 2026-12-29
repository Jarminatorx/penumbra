import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fakeHost } from "./fake-host.js";
import { feature } from "../../scripts/host/frame/sight-pace.js";

const TOKEN = "foundry.canvas.placeables.Token.prototype";
const host = fakeHost();
feature.init(host);
const frame = host.installed.frames["sightPace.catchUp"];

let now, token, level;
beforeEach(() => {
  level = "3";
  globalThis.game = { settings: { get: (_, key) => (key === "general.quality" ? level : undefined) } };
  now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  token = { x: 0, seenFrom: [], animationContexts: new Map([["move", {}]]), destroyed: false };
  token.initializeSources = () => host.callWrapped(`${TOKEN}.initializeSources`, token, function () { this.seenFrom.push(this.x); });
});
afterEach(() => { host.installed.tearDowns.sightPace(); vi.restoreAllMocks(); });

const slideTo = x => {
  token.x = x;
  host.callWrapped(`${TOKEN}._onAnimationUpdate`, token, function () { this.initializeSources(); });
};

describe("a sliding token's sight", () => {
  test("is worked out 20 to 50 times a second by Quality, at 60 and at 144 fps", () => {
    for (const fps of [60, 144]) for (const [q, perSecond] of [["1", 20], ["2", 25], ["3", 30], ["4", 40], ["5", 50]]) {
      level = q; token.seenFrom = []; now += 1000;
      for (let i = 0; i < 4 * fps; i++) { slideTo(i); now += 1000 / fps; }
      expect(Math.abs(token.seenFrom.length / 4 - perSecond), `Quality ${q} at ${fps} fps: ${token.seenFrom.length / 4}`).toBeLessThanOrEqual(perSecond * 0.1);
    }
  });
  test("is worked out in every frame when frames are slow", () => {
    for (let i = 0; i < 4; i++) { slideTo(i); now += 50; }
    expect(token.seenFrom).toEqual([0, 1, 2, 3]);
  });
  test("is worked out where the token stops, in the frame after the slide", () => {
    slideTo(0); now += 5; slideTo(1);
    expect(frame.running).toBe(true);
    frame.fn();
    expect(token.seenFrom, "still sliding").toEqual([0]);
    token.animationContexts.clear();
    frame.fn();
    expect(token.seenFrom).toEqual([0, 1]);
    expect(frame.running).toBe(false);
  });
  test("a change outside the slide is worked out at once, and settles what was held", () => {
    slideTo(0); now += 5; slideTo(1);
    token.initializeSources();
    expect(token.seenFrom).toEqual([0, 1]);
    token.animationContexts.clear();
    frame.fn();
    expect(token.seenFrom).toEqual([0, 1]);
  });
  test("another token's change during the slide is worked out at once", () => {
    const other = { ...token, seenFrom: [] };
    const see = () => host.callWrapped(`${TOKEN}.initializeSources`, other, function () { this.seenFrom.push(this.x); });
    host.callWrapped(`${TOKEN}._onAnimationUpdate`, token, () => { see(); see(); });
    expect(other.seenFrom).toHaveLength(2);
  });
  test("a token deleted before its slide ends is dropped", () => {
    slideTo(0); now += 5; slideTo(1);
    token.destroyed = true;
    frame.fn();
    expect(token.seenFrom).toEqual([0]);
    expect(frame.running).toBe(false);
  });
});
