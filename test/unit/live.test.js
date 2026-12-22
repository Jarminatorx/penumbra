// Live changes (scripts/light/animate/live.js): applied locally without saving, sent to everyone (rate-capped, merged),
// taken only from a GM, restored by clear / duration, and a real save makes a field the light's own.
import { beforeAll, expect, test } from "vitest";
import { fakeHost } from "./fake-host.js";

const getProperty = (o, k) => k.split(".").reduce((a, p) => (a == null ? undefined : a[p]), o);
const flattenObject = (o, pre = "", out = {}) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === "object" && !Array.isArray(v)) flattenObject(v, `${pre}${k}.`, out); else out[`${pre}${k}`] = v; } return out; };
const expandObject = o => { const out = {}; for (const [k, v] of Object.entries(o)) { const parts = k.split("."); let t = out; parts.slice(0, -1).forEach(p => { t = t[p] ??= {}; }); t[parts.at(-1)] = v; } return out; };
const merge = (a, b) => { for (const [k, v] of Object.entries(b)) { if (v && typeof v === "object" && !Array.isArray(v)) merge(a[k] ??= {}, v); else a[k] = v; } return a; };
const wait = ms => new Promise(r => setTimeout(r, ms));

const host = fakeHost(), sent = [], handlers = {};
let rebuilds = 0, L, doc;

beforeAll(async () => {
  globalThis.foundry = { utils: { getProperty, flattenObject, expandObject, deepClone: v => (v == null ? v : JSON.parse(JSON.stringify(v))) } };
  // live.js announces each live change with a hook of its own.
  globalThis.Hooks = { callAll() {} };
  const gm = { id: "gm", isGM: true }, player = { id: "p1", isGM: false };
  globalThis.game = { user: gm, users: new Map([["gm", gm], ["p1", player]]), socket: { emit: (c, m) => sent.push(m), on: (c, f) => (handlers[c] = f) }, i18n: { localize: k => k } };
  globalThis.ui = { notifications: { warn() {} } };
  doc = { id: "L1", documentName: "AmbientLight", parent: { id: "S" }, _source: { config: { alpha: 0.5, color: "#ff9900" }, flags: { penumbra: {} } }, object: { initializeLightSource: () => rebuilds++ } };
  doc.updateSource = ch => merge(doc._source, ch);
  globalThis.canvas = { scene: { id: "S", lights: new Map([["L1", doc]]) }, perception: { update() {} } };
  L = await import("../../scripts/light/animate/live.js");
  L.feature.init(host);
  host.fire("ready");
});

test("applied to the local copy at once, light rebuilt", () => {
  L.live(doc, { "config.alpha": 0.9, config: { color: "#ffffff" } });
  expect(doc._source.config.alpha).toBe(0.9);
  expect(doc._source.config.color).toBe("#ffffff");
  expect(rebuilds).toBe(1);
});

test("sent to everyone at once (first call)", () => {
  expect(sent).toHaveLength(1);
  expect(sent[0].changes["config.alpha"]).toBe(0.9);
});

test("calls within LIVE_MS aren't sent one by one", () => {
  for (let i = 0; i < 10; i++) L.live(doc, { "config.alpha": 0.1 * i });
  expect(sent).toHaveLength(1);
});

test("…they go out once, with the latest value", async () => {
  await wait(L.LIVE_MS + 20);
  expect(sent).toHaveLength(2);
  expect(Math.abs(sent[1].changes["config.alpha"] - 0.9)).toBeLessThan(1e-9);
});

test("clear: the values from before the first live change come back", () => {
  L.clear(doc);
  expect(doc._source.config.alpha).toBe(0.5);
  expect(doc._source.config.color).toBe("#ff9900");
  expect(L.isLive(doc)).toBe(false);
});

test("a player's message is ignored", () => {
  handlers["module.penumbra"]({ type: "live", scene: "S", id: "L1", changes: { "config.alpha": 0.2 } }, "p1");
  expect(doc._source.config.alpha).toBe(0.5);
});

test("a GM's message is applied", () => {
  handlers["module.penumbra"]({ type: "live", scene: "S", id: "L1", changes: { "config.alpha": 0.2 } }, "gm");
  expect(doc._source.config.alpha).toBe(0.2);
});

test("after a real save, the field isn't restored", () => {
  host.fireLightEvent("updateAmbientLight", doc, { config: { alpha: 0.2 } });
  handlers["module.penumbra"]({ type: "live", scene: "S", id: "L1", clear: true }, "gm");
  expect(doc._source.config.alpha).toBe(0.2);
});

test("duration: applied", async () => {
  await wait(L.LIVE_MS + 5);
  L.live(doc, { "flags.penumbra.shadows.size": 3 }, { duration: 60 });
  expect(doc._source.flags.penumbra.shadows.size).toBe(3);
});

test("duration: cleared by itself, everywhere", async () => {
  await wait(150);
  expect(doc._source.flags.penumbra.shadows.size == null).toBe(true);
  expect(sent.at(-1).clear).toBe(true);
});
