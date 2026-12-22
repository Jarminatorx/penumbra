// The registry's own rules: order, refusal, a thrower reported, one flattening and one rebuild per event. A subscriber that throws cannot be staged in Foundry.
import { beforeAll, describe, expect, test, vi } from "vitest";

const hooks = {}, failures = [];
globalThis.Hooks = {
  on: (name, fn) => (hooks[name] ??= []).push(fn),
  callAll: (name, ...args) => { for (const fn of hooks[name] ?? []) fn(...args); return true; },
  onError: (location, err, data) => failures.push({ location, message: err.message, ...data })
};

let flattenings = 0;
const flatten = (o, prefix = "", out = {}) => {
  for (const [k, v] of Object.entries(o)) { if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, `${prefix}${k}.`, out); else out[`${prefix}${k}`] = v; }
  return out;
};
globalThis.foundry = { utils: { flattenObject: o => { flattenings++; return flatten(o); } } };

const { onLightEvent, lightEventSubscribers, everySceneSubscribers, flatChange, rebuildLight, rebuildLights } = await import("../../scripts/host/scene/light-events.js");

describe("light events", () => {
  const heard = [];

  test("Foundry gets one listener for a hook, whatever the number of subscribers", () => {
    onLightEvent("updateAmbientLight", "first", (...args) => heard.push(["first", ...args]));
    onLightEvent("updateAmbientLight", "second", (...args) => heard.push(["second", ...args]));
    onLightEvent("updateToken", "first", () => heard.push(["token"]));
    expect(hooks.updateAmbientLight).toHaveLength(1);
    expect(hooks.updateToken).toHaveLength(1);
  });
  test("a hook with no subscriber gets no listener", () => {
    expect(hooks.deleteWall).toBeUndefined();
  });
  test("subscribers are called in the order they subscribed, each with the hook's arguments", () => {
    const doc = { id: "a" }, changes = { x: 1 }, options = {};
    Hooks.callAll("updateAmbientLight", doc, changes, options, "user");
    expect(heard).toEqual([["first", doc, changes, options, "user"], ["second", doc, changes, options, "user"]]);
  });
  test("a subscriber that throws is reported by its id, and the ones after it are still called", () => {
    const after = [];
    onLightEvent("createWall", "broken", () => { throw new Error("boom"); });
    onLightEvent("createWall", "sound", () => after.push("sound"));
    Hooks.callAll("createWall", {});
    expect(after).toEqual(["sound"]);
    expect(failures).toEqual([{ location: "penumbra.broken", message: "boom", msg: "penumbra | broken failed on createWall", hook: "createWall", log: "error" }]);
  });
  test("a subscriber's return value never reaches Foundry", () => {
    onLightEvent("preUpdateAmbientLight", "refuses", () => false);
    expect(hooks.preUpdateAmbientLight[0]({}, {})).toBeUndefined();
  });
  test("the subscribers of each hook are listed in calling order", () => {
    expect(lightEventSubscribers()).toEqual({
      updateAmbientLight: ["first", "second"], updateToken: ["first"], createWall: ["broken", "sound"], preUpdateAmbientLight: ["refuses"]
    });
  });
  test("a hook that is no light, token or wall change is refused", () => {
    expect(() => onLightEvent("canvasReady", "late", () => {})).toThrow('"canvasReady" is no hook for a light, token or wall');
  });
  test("a second subscription under one id for one hook is refused", () => {
    expect(() => onLightEvent("updateAmbientLight", "first", () => {})).toThrow('"first" already listens for updateAmbientLight');
  });
  test("a subscription with no function is refused", () => {
    expect(() => onLightEvent("updateAmbientLight", "empty")).toThrow('"empty" gave no function for updateAmbientLight');
  });

  describe("a change in a scene that is not on the canvas", () => {
    const viewed = { id: "viewed" }, other = { id: "other" };
    const calls = [];
    beforeAll(() => {
      globalThis.canvas = { scene: viewed };
      onLightEvent("deleteAmbientLight", "draws", doc => calls.push(`draws ${doc.id}`));
      onLightEvent("deleteAmbientLight", "keeps", doc => calls.push(`keeps ${doc.id}`), { everyScene: true });
      onLightEvent("refreshAmbientLight", "draws", light => calls.push(`draws ${light.document.id}`));
    });

    test("a document of the viewed scene reaches every subscriber", () => {
      Hooks.callAll("deleteAmbientLight", { id: "here", parent: viewed });
      expect(calls).toEqual(["draws here", "keeps here"]);
    });
    test("a document of another scene reaches only the subscribers that asked for every scene", () => {
      calls.length = 0;
      Hooks.callAll("deleteAmbientLight", { id: "there", parent: other });
      expect(calls).toEqual(["keeps there"]);
    });
    test("a placeable is judged by its document's scene", () => {
      calls.length = 0;
      Hooks.callAll("refreshAmbientLight", { document: { id: "copy", parent: other } });
      Hooks.callAll("refreshAmbientLight", { document: { id: "mine", parent: viewed } });
      expect(calls).toEqual(["draws mine"]);
    });
    test("with no scene on the canvas, every scene is another one", () => {
      calls.length = 0;
      canvas.scene = null;
      Hooks.callAll("deleteAmbientLight", { id: "here", parent: viewed });
      expect(calls).toEqual(["keeps here"]);
      canvas.scene = viewed;
    });
    test("the subscribers that hear every scene are listed", () => {
      expect(everySceneSubscribers()).toEqual(["deleteAmbientLight: keeps"]);
    });
  });
});

describe("a change, flattened", () => {
  const changes = { _id: "L1", x: 10, flags: { penumbra: { gobo: { size: 2 }, "-=spot": null } } };
  test("its keys become paths, and _id is left out", () => {
    expect(flatChange(changes)).toEqual({ x: 10, "flags.penumbra.gobo.size": 2, "flags.penumbra.-=spot": null });
  });
  test("every subscriber that asks gets the one flattening", () => {
    const before = flattenings;
    expect(flatChange(changes)).toBe(flatChange(changes));
    expect(flattenings).toBe(before);
  });
  test("the change itself keeps its _id", () => {
    expect(changes._id).toBe("L1");
  });
});

describe("a light rebuilt after a change of flags", () => {
  const lamp = { built: 0, initializeLightSource() { this.built++; } };
  const refreshes = [];
  beforeAll(() => {
    globalThis.canvas = { ...globalThis.canvas, perception: { update: flags => refreshes.push(Object.keys(flags).join(",")) } };
    onLightEvent("updateWall", "rebuilds.one", () => rebuildLight(lamp));
    onLightEvent("updateWall", "rebuilds.two", () => rebuildLight(lamp));
  });
  test("two subscribers that ask in one event get one rebuild and one refresh", () => {
    Hooks.callAll("updateWall", {}, {});
    expect(lamp.built).toBe(1);
    expect(refreshes).toEqual(["refreshLighting,refreshVision"]);
  });
  test("the next event rebuilds it again", () => {
    Hooks.callAll("updateWall", {}, {});
    expect(lamp.built).toBe(2);
  });
  test("outside an event, every call rebuilds", () => {
    rebuildLight(lamp);
    rebuildLight(lamp);
    expect(lamp.built).toBe(4);
  });
});

describe("rebuildLights", () => {
  const lampNamed = (id, fails = false) => ({ id, built: 0, initializeLightSource() { if (fails) throw new Error(`${id} broke`); this.built++; } });
  const withRefreshes = () => {
    const refreshes = [];
    globalThis.canvas = { ...globalThis.canvas, perception: { update: flags => refreshes.push(flags) } };
    return refreshes;
  };

  test("every light is rebuilt and finished, and lighting and vision refresh once", () => {
    const refreshes = withRefreshes(), finished = [];
    const lamps = [lampNamed("a"), lampNamed("b")];
    expect(rebuildLights(lamps, "test.pace", lamp => finished.push(lamp.id))).toBe(2);
    expect(lamps.map(lamp => lamp.built)).toEqual([1, 1]);
    expect(finished).toEqual(["a", "b"]);
    expect(refreshes).toEqual([{ refreshLighting: true, refreshVision: true }]);
  });

  test("no light, no refresh", () => {
    const refreshes = withRefreshes();
    expect(rebuildLights([], "test.none")).toBe(0);
    expect(refreshes).toEqual([]);
  });

  test("a light that fails is reported under the label and the rest are rebuilt", () => {
    const refreshes = withRefreshes();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const lamps = [lampNamed("bad", true), lampNamed("good")];
    try {
      expect(rebuildLights(lamps, "test.fails")).toBe(1);
      expect(logged.mock.calls.map(call => call[0])).toEqual(["penumbra | test.fails | failed to rebuild light bad"]);
    } finally { logged.mockRestore(); }
    expect(lamps[1].built).toBe(1);
    expect(refreshes).toHaveLength(1);
  });
});
