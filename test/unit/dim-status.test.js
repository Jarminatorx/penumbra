// Which tokens carry the Dim light status, and what the GM's client writes for it. Foundry's own calls are stood in for.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fakeHost } from "./fake-host.js";

let due = [];
vi.mock("../../scripts/host/frame/schedule.js", async original => ({
  ...await original(),
  later: (id, ms, fn) => { const work = { ms, fn, pending: true, cancel() { work.pending = false; } }; due.push(work); return work; }
}));
const { EFFECT_ID, STATUS, feature, inDimLight, lightOn } = await import("../../scripts/effects/dim-status.js");

const host = fakeHost();
feature.init(host);
const settle = async () => { const work = due.filter(w => w.pending); due = []; for (const w of work) { w.pending = false; await w.fn(); } };

// 100 px a square. A lamp with hard shadows: Bright 400 px, Dim 800 px.
const lamp = (x, y, { bright = 400, dim = 800 } = {}) => ({ active: true, constructor: { sourceType: "light" }, data: { x, y, bright, dim, radius: dim }, radius: dim, shape: { contains: (px, py) => Math.hypot(px - x, py - y) < dim } });
const actor = () => { const held = new Set(); return { effects: { has: id => held.has(id) }, held }; };
const token = (x, y, own = actor(), more = {}) => ({ w: 100, h: 100, actor: own, document: { id: `${x},${y}`, x: x - 50, y: y - 50, elevation: 0, width: 1, height: 1, flags: {}, actor: own, ...more } });

let on, activeGM, registered, now;
beforeEach(() => {
  due = []; on = true; activeGM = true; now = 10000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  globalThis.CONST = {};
  globalThis.game = {
    settings: { get: (_, key) => (key === "general.dimStatus" ? on : undefined), settings: new Map(), register: (_, key, config) => { registered = config; } },
    modules: new Map([["wall-profile", { api: { eye: d => d.elevation + 5 } }]]), i18n: { localize: key => key },
    users: { get activeGM() { return activeGM ? { isSelf: true } : { isSelf: false }; } }, actors: { contents: [] }, scenes: { contents: [] }
  };
  globalThis.canvas = {
    ready: true, dimensions: { distance: 5, size: 100, distancePixels: 20 }, grid: { size: 100, distance: 5 }, environment: { globalLightSource: { active: false } },
    effects: { lightSources: new Map(), testInsideLight: p => [...canvas.effects.lightSources.values()].some(s => s.shape.contains(p.x, p.y)) || canvas.environment.globalLightSource.active },
    tokens: { placeables: [] }
  };
  globalThis.foundry = { documents: { modifyBatch: vi.fn(async operations => {
    for (const { action, parent } of operations) if (action === "create") parent.held.add(EFFECT_ID); else parent.held.delete(EFFECT_ID);
  }) } };
  feature.registerSettings();
});
afterEach(() => { host.installed.tearDowns.dimStatus(); vi.restoreAllMocks(); });
const lights = (...list) => { canvas.effects.lightSources = new Map(list.map((l, i) => [i, l])); };
const batches = () => foundry.documents.modifyBatch.mock.calls.map(([operations]) => operations);

describe("dim light", () => {
  test("is past the Bright circle; darkness and the scene's own light are not", () => {
    lights(lamp(0, 0));
    expect([200, 600, 1200].map(x => inDimLight(token(x, 0), false))).toEqual([false, true, false]);
    canvas.environment.globalLightSource.active = true;
    expect(inDimLight(token(600, 0), false)).toBe(false);
  });
  test("two lamps' dim light is still dim, three make it bright", () => {
    lights(lamp(0, 0), lamp(1200, 0));
    expect(lightOn(token(600, 0))).toBeCloseTo(0.5, 5);
    expect(inDimLight(token(600, 0), false)).toBe(true);
    lights(lamp(0, 0), lamp(1200, 0), lamp(600, 600));
    expect(inDimLight(token(600, 0), true)).toBe(false);
  });
  test("a token at the line keeps the status it has", () => {
    lights(lamp(0, 0));
    const at = Array.from({ length: 60 }, (_, i) => token(370 + i, 0)).find(t => Math.abs(lightOn(t) - 0.6) < 0.04);
    expect([inDimLight(at, true), inDimLight(at, false)]).toEqual([true, false]);
  });
});

describe("what is written", () => {
  test("one request for every change, once all has been still", async () => {
    lights(lamp(0, 0));
    const [dim, bright, dark] = [token(600, 0), token(100, 0), token(1500, 0)];
    dark.actor.held.add(EFFECT_ID);
    canvas.tokens.placeables = [dim, bright, dark];
    for (let i = 0; i < 5; i++) { host.fire("lightingRefresh"); now += 100; }
    expect(due.filter(w => w.pending)).toHaveLength(1);
    await settle();
    expect(batches()).toHaveLength(1);
    expect(batches()[0].map(({ action, parent }) => [action, parent])).toEqual([["create", dim.actor], ["delete", dark.actor]]);
    expect(batches()[0][0]).toMatchObject({ documentName: "ActiveEffect", keepId: true, animate: false, data: [{ _id: EFFECT_ID, statuses: [STATUS] }] });
    expect(EFFECT_ID).toHaveLength(16);
    host.fire("lightingRefresh");
    await settle();
    expect(batches(), "nothing changed, nothing written").toHaveLength(1);
  });
  test("a light that never stops doesn't hold it up for ever", () => {
    for (let i = 0; i < 100; i++) { host.fire("lightingRefresh"); now += 50; if (due.some(w => w.pending && w.at <= now)) break; due.filter(w => w.pending).forEach(w => { w.at ??= now + w.ms; }); }
    expect(due.some(w => w.pending && w.at <= now)).toBe(true);
    expect(now - 10000).toBeLessThan(2200);
  });
  test("waits for a sliding token", async () => {
    lights(lamp(0, 0));
    const t = token(600, 0);
    t.animationContexts = new Map([["move", {}]]);
    canvas.tokens.placeables = [t];
    host.fireLightEvent("updateToken"); await settle();
    expect(batches()).toHaveLength(0);
    t.animationContexts.clear(); await settle();
    expect(batches()).toHaveLength(1);
  });
  test("tokens that share an actor: dim when all of them are", async () => {
    lights(lamp(0, 0));
    const shared = actor();
    canvas.tokens.placeables = [token(600, 0, shared), token(100, 0, shared)];
    host.fire("canvasReady"); await settle();
    expect(batches()).toHaveLength(0);
  });
  test("nothing while the setting is off, or on a client that isn't the active GM's", async () => {
    lights(lamp(0, 0)); canvas.tokens.placeables = [token(600, 0)];
    on = false; host.fire("canvasReady"); await settle();
    on = true; activeGM = false; host.fire("canvasReady"); await settle();
    expect(batches()).toHaveLength(0);
  });
  test("switched off, or with a linked actor's last token deleted, the status goes", async () => {
    const a = actor(), b = actor();
    a.held.add(EFFECT_ID); b.held.add(EFFECT_ID);
    game.actors.contents = [a];
    await registered.onChange(false);
    await vi.waitFor(() => expect(a.held.size).toBe(0));
    host.fireLightEvent("deleteToken", { id: "x", actor: b, actorLink: true, parent: { tokens: [] } });
    await vi.waitFor(() => expect(b.held.size).toBe(0));
  });
  test("off by default", () => { expect(registered).toMatchObject({ default: false, scope: "world" }); });
});
