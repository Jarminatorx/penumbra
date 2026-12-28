import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fakeHost } from "./fake-host.js";
import { feature } from "../../scripts/host/frame/sight-pace.js";

const TOKEN = "foundry.canvas.placeables.Token.prototype";
const host = fakeHost();
feature.init(host);
const frame = host.installed.frames["sightPace.catchUp"];

let now, token, pace;
beforeEach(() => {
  pace = "30";
  globalThis.game = { settings: { get: (_, key) => (key === "general.sightPace" ? pace : undefined) } };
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
  test("is worked out every second frame at 60 fps", () => {
    for (let i = 0; i < 6; i++) { slideTo(i); now += 1000 / 60; }
    expect(token.seenFrom).toEqual([0, 2, 4]);
  });
  test("is worked out every sixth frame at 60 fps with the pace at 10", () => {
    pace = "10";
    for (let i = 0; i < 13; i++) { slideTo(i); now += 1000 / 60; }
    expect(token.seenFrom).toEqual([0, 6, 12]);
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
