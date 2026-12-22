// host/lifecycle/start.js: the parts start in the order of the list, a part that fails is reported and the rest go on.
import { beforeAll, describe, expect, test } from "vitest";
import { defineFeature, isRunning } from "../../scripts/host/lifecycle/feature.js";

const hooks = {}, calls = [], errors = [], infos = [], shown = [];
const mod = { version: "1.2.3" };
const settings = { "b.enabled": true, "off.enabled": false };
let features, readyDone;

const part = (id, more = {}) => defineFeature({
  id,
  registerSettings() { calls.push(`settings ${id}`); },
  init(host) { calls.push(`init ${id}`); host.mark(id); },
  ready() { calls.push(`ready ${id}`); return { of: id }; },
  diagnose: () => `diagnosis of ${id}`,
  ...more
});

beforeAll(async () => {
  globalThis.Hooks = { once: (name, fn) => { hooks[name] = fn; } };
  globalThis.game = { modules: { get: () => mod }, settings: { get: (m, key) => settings[key] }, user: { isGM: true }, i18n: { format: (key, data) => `${key} ${data.features}` } };
  globalThis.ui = { notifications: { error: (message, options) => shown.push([message, options]) } };
  const { start } = await import("../../scripts/host/lifecycle/start.js");
  const marked = [];
  let asked = null, unlisted = null;
  features = [
    part("a", { api: { top: "there from init" } }),
    part("b", { toggle: "b.enabled", init(host) { asked = host.diagnose("a"); try { host.diagnose("nobody"); } catch (err) { unlisted = err.message; } } }),
    part("off", { toggle: "off.enabled" }),
    part("breaks", { init() { calls.push("init breaks"); throw new Error("boom"); } }),
    part("quiet", { ready() { calls.push("ready quiet"); } }),
    part("slow", { ready: () => new Promise(resolve => setTimeout(() => { calls.push("slow done"); resolve(); }, 5)) }),
    part("late", { ready() { throw new Error("no api"); } })
  ];
  const info = console.info, error = console.error;
  console.info = (...a) => infos.push(a.join(" "));
  console.error = (...a) => errors.push(a.map(String).join(" "));
  try {
    start(features, { mark: id => marked.push(id) });
    hooks.init();
    features.marked = marked;
    features.asked = asked;
    features.unlisted = unlisted;
    features.apiAtInit = { ...mod.api };
    readyDone = hooks.ready();
    features.apiAtReady = { ...mod.api };
    await readyDone;
  } finally { console.info = info; console.error = error; }
});

describe("start", () => {
  test("every part registers its settings, then each part that is on installs itself, both in the list's order", () => {
    expect(calls.slice(0, 12)).toEqual([
      "settings a", "settings b", "settings off", "settings breaks", "settings quiet", "settings slow", "settings late",
      "init a", "init breaks", "init quiet", "init slow", "init late"
    ]);
    expect(features.marked).toEqual(["a", "quiet", "slow", "late"]);
  });
  test("init is handed the host services and a way to ask a listed part for its diagnosis", () => {
    expect(features.asked).toBe("diagnosis of a");
    expect(features.unlisted).toBe('penumbra | no part named "nobody" is listed');
  });
  test("the status and the parts' top-level names are in the API from init", () => {
    expect(Object.keys(features.apiAtInit)).toEqual(["status", "top"]);
    expect(features.apiAtInit.top).toBe("there from init");
  });
  test("the status holds each part: on by its switch, active once started, and why it failed", () => {
    const status = mod.api.status();
    expect(status.version).toBe("1.2.3");
    expect(status.failures).toBeInstanceOf(Array);
    expect(status.features).toEqual({
      a: { on: true, active: true, error: null }, b: { on: true, active: true, error: null },
      off: { on: false, active: false, error: null }, breaks: { on: true, active: false, error: "boom" },
      quiet: { on: true, active: true, error: null }, slow: { on: true, active: true, error: null },
      late: { on: true, active: true, error: "no api" }
    });
  });
  test("the parts that started are the running ones", () => {
    expect(features.map(feature => feature.id).filter(isRunning)).toEqual(["a", "b", "quiet", "slow", "late"]);
  });
  test("the console line names the parts with a switch and any part that failed", () => {
    expect(infos).toEqual(["penumbra 1.2.3 | b on | off off (world setting) | breaks FAILED (boom)"]);
    expect(errors[0]).toMatch(/^penumbra \| breaks failed to start Error: boom/);
  });
  test("at ready each running part's answer goes under its id before the hook returns", () => {
    expect(Object.keys(features.apiAtReady)).toEqual(["status", "top", "a", "b"]);
    expect(features.apiAtReady.a).toEqual({ of: "a" });
    expect(calls.slice(12)).toEqual(["ready a", "ready b", "ready quiet", "slow done"]);
  });
  test("a part that fails at ready is reported and the parts after it go on", () => {
    expect(errors[1]).toMatch(/^penumbra \| late failed at ready Error: no api/);
  });
  test("the GM is told of a part that is on and did not start", () => {
    expect(shown).toEqual([["PENUMBRA.FeatureFailed breaks (boom)", { permanent: true }]]);
  });
  test("two parts with one name are refused", async () => {
    const { start } = await import("../../scripts/host/lifecycle/start.js");
    expect(() => start([part("x"), part("x")])).toThrow('two features give the name "x"');
    expect(() => start([part("x", { api: { status: 1 } })])).toThrow('two features give the name "status"');
  });
});
