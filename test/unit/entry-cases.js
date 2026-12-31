// scripts/penumbra.js (the entry): settings are registered under feature-prefixed keys, master toggles gate each
// feature, the API is assembled per feature, and a warning names standalone modules still active. Each mode has its
// own test file, because the entry patches globals and prototypes once per process:
//   off: spot and directional switched off for the world
//   libwrapper: a strict libWrapper stand-in, which refuses a second wrapper from the same package on the same method
//   broken: Directional throws while starting; the GM must hear about it
import { beforeAll, describe, expect, test, vi } from "vitest";
import { wallProfileStub } from "./wall-profile-stub.js";

export function entryTests(mode = "on") {
  const OFF = mode === "off", LIBWRAPPER = mode === "libwrapper", BROKEN = mode === "broken";
  const wallProfile = wallProfileStub();

  const hooks = {}, listeners = {};
  /** The file under scripts/ that is registering a hook listener. */
  const registrant = () => /\/scripts\/([\w\-/.]+\.js)/.exec(new Error().stack.split("\n").slice(2).find(l => l.includes("/scripts/") && !l.includes(HOST_OBJECT)) ?? "")?.[1] ?? "unknown";
  // A part that listens through the host it was handed has host/index.js between it and Foundry.
  const HOST_OBJECT = "/scripts/host/index.js";
  /** The files under scripts/ on the way to a call, innermost first, up to the file that starts the parts. */
  const callers = () => {
    const files = new Error().stack.split("\n").slice(2).filter(l => !l.includes(HOST_OBJECT)).map(l => /\/scripts\/([\w\-/.]+\.js)/.exec(l)?.[1]).filter(Boolean);
    const upTo = files.findIndex(file => STARTERS.includes(file));
    return [...new Set(upTo < 0 ? files : files.slice(0, upTo))].join(" < ");
  };
  const STARTERS = ["host/lifecycle/feature.js", "host/lifecycle/start.js", "penumbra.js"];
  const wraps = {};
  const registered = {}, keybindings = {}, warnings = [], errorsShown = [], errors = [], infos = [], lwRegistered = [];
  const stored = OFF ? { "penumbra.spot.enabled": false, "penumbra.directional.enabled": false, "penumbra.bounce.enabled": false } : {};
  const sheetClasses = { "core.AmbientLightConfig": { id: "core.AmbientLightConfig", default: true } };
  const mod = { id: "penumbra", active: true, version: "test" };
  class PointLightSource { _createShapes() {} _configureShaders() { return {}; } _updateGeometry() {} _drawMesh() {} _updateCommonUniforms() {} initialize() {} destroy() {} }
  class AmbientLight { _onDragLeftMove(e) { this.dragged = canvas.grid.getSnappedPoint({ x: e.x, y: e.y }, { mode: 3 }); } _onDragLeftDrop() {} initializeLightSource() {} _getLightSourceData() { const d = this.document ?? {}; return { x: d.x, y: d.y, bright: 20, dim: 40 }; } _isLightSourceDisabled() { return false; } _refreshField() {} _getTooltipText() { return ""; } }
  class EffectsCanvasGroup { testInsideLight() { return false; } }
  class CanvasVisibility { refresh() {} refreshVisibility() {} }
  class LightingLayer { getSnappedPoint(p) { return { x: Math.round(p.x / 50) * 50, y: Math.round(p.y / 50) * 50, core: true }; } }
  const original = { pls: PointLightSource.prototype.initialize, al: AmbientLight.prototype.initializeLightSource };

  beforeAll(async () => {
    globalThis.Hooks = {
      on: (n, f) => { if (BROKEN && n === "penumbraDebug" && /refreshAllMarks/.test(String(f))) throw new Error("boom"); (hooks[n] ??= []).push(f); (listeners[n] ??= []).push(registrant()); }, once: (n, f) => (hooks[n] ??= []).push(f),
      callAll: async (n, ...a) => { for (const f of hooks[n] ?? []) await f(...a); }
    };
    globalThis.localStorage = { getItem: () => null, setItem() {} };
    globalThis.game = {
      user: { isGM: true, id: "gm" }, time: { worldTime: 0 }, users: { activeGM: { isSelf: true } }, scenes: [], actors: [],
      settings: {
        register: (m, k, o) => { registered[`${m}.${k}`] = o; },
        get: (m, k) => (m === "core" && k === "sheetClasses" ? {} : `${m}.${k}` in stored ? stored[`${m}.${k}`] : registered[`${m}.${k}`]?.default),
        set: async (m, k, v) => { stored[`${m}.${k}`] = v; },
        settings: { get: key => registered[key] },
        storage: { get: () => ({ getSetting: () => null }) }
      },
      keybindings: { register: (m, k, o) => { keybindings[`${m}.${k}`] = o; } },
      i18n: { localize: k => k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
      modules: { get: id => (id === "penumbra" ? mod : id === "penumbra-sun" ? { active: true } : id === "wall-profile" ? wallProfile : undefined) }
    };
    globalThis.ui = { notifications: { warn: (m, o) => warnings.push([m, o]), info() {}, error: (m, o) => errorsShown.push([m, o]) } };
    globalThis.CONST = { KEYBINDING_PRECEDENCE: { PRIORITY: 0 }, GRID_SNAPPING_MODES: { CENTER: 1, EDGE_MIDPOINT: 2, VERTEX: 65520 } };
    Math.clamp = (v, a, b) => Math.min(Math.max(v, a), b); Math.toRadians = d => d * Math.PI / 180;
    globalThis.canvas = { scene: { lights: { get: () => null } }, level: null, dimensions: { size: 100, distance: 5, distancePixels: 20, sceneRect: { x: 0, y: 0, width: 1000, height: 1000, right: 1000, bottom: 1000 }, rect: { x: -500, y: -500, width: 2000, height: 2000, right: 1500, bottom: 1500 } } };
    globalThis.foundry = { canvas: { sources: { PointLightSource }, placeables: { AmbientLight }, groups: { EffectsCanvasGroup, CanvasVisibility }, layers: { LightingLayer } }, applications: { sheets: { AmbientLightConfig: class {} }, apps: { DocumentSheetConfig: { registerSheet: (documentClass, scope, sheetClass) => { sheetClasses[`${scope}.${sheetClass.name}`] = { id: `${scope}.${sheetClass.name}`, default: false }; } } } }, utils: { hasProperty: () => false } };
    globalThis.CONFIG = { ...globalThis.CONFIG, AmbientLight: { documentClass: class {}, sheetClasses: { base: sheetClasses } } };
    if (LIBWRAPPER) {
      globalThis.libWrapper = {
        register(pkg, target, fn) {
          if (lwRegistered.some(r => r.pkg === pkg && r.target === target)) throw new Error(`libWrapper: '${pkg}' already has a wrapper for '${target}'`);
          lwRegistered.push({ pkg, target });
          const parts = target.split("."), method = parts.pop();
          const owner = parts.reduce((o, k) => o[k], globalThis);
          const wrapped = owner[method];
          owner[method] = function (...args) { return fn.call(this, wrapped.bind(this), ...args); };
        }
      };
    }
    const origError = console.error, origInfo = console.info;
    console.info = (...a) => infos.push(a.join(" "));
    console.error = (...a) => { errors.push(a.map(String).join(" ")); };
    vi.doMock("../../scripts/host/lifecycle/wrap.js", async importOriginal => {
      const real = await importOriginal();
      return { ...real, wrapPath: (path, ...rest) => { const found = real.wrapPath(path, ...rest); if (found) (wraps[path] ??= []).push(callers()); return found; } };
    });
    try {
      await import("../../scripts/penumbra.js");
      await Hooks.callAll("init");
    } finally {
      console.error = origError; console.info = origInfo;
    }
  });

  describe("init", () => {
    test("startup line in the console", () => {
      expect(infos).toContainEqual(expect.stringMatching(/^penumbra test \| softShadows on \| spot (on|off)/));
    });
    if (BROKEN) {
      test("broken: the failure is logged", () => {
        expect(errors).toContainEqual(expect.stringMatching(/directional failed to start/));
      });
    } else {
      test("no feature failed to start", () => {
        expect(errors.filter(e => /failed to start/.test(e))).toEqual([]);
      });
    }
    if (LIBWRAPPER) {
      // Both features' handlers run through the one wrapper: a directional light's data is moved into the scene
      // padding, a spotlight without its target is disabled.
      const mk = flags => Object.assign(new AmbientLight(), { id: "x", document: { x: 100, y: 100, elevation: 0, rotation: 0, config: { bright: 1, dim: 2 }, flags } });
      test("libWrapper: one wrapper for AmbientLight#initializeLightSource, shared by Spot and Directional", () => {
        expect(lwRegistered.filter(r => r.target.endsWith("AmbientLight.prototype.initializeLightSource"))).toHaveLength(1);
      });
      test("directional handler ran (source moved upstream)", () => {
        const dirData = mk({ penumbra: { directional: { altitude: 45, orbit: "off" } } })._getLightSourceData();
        expect(dirData.y).toBeLessThan(0);
        expect(dirData.bright).toBeGreaterThan(1000);
      });
      test("spot handler ran (no target: disabled)", () => {
        expect(mk({ penumbra: { spot: { role: "source", targetId: "missing" } } })._getLightSourceData().disabled).toBe(true);
      });
      test("an ordinary light passes through both untouched", () => {
        const plainData = mk({})._getLightSourceData();
        expect(plainData.x).toBe(100);
        expect(plainData.disabled).toBeFalsy();
      });
    }
  });

  describe("light drag snapping", () => {
    const withDragSnap = (value, fn) => {
      stored["penumbra.lightConfig.dragSnap"] = value;
      try { return fn(); } finally { delete stored["penumbra.lightConfig.dragSnap"]; }
    };
    test("light drag snapping: fine (a quarter square) by default, finer (an eighth), as core, or free", () => {
      const snapCalls = [];
      canvas.grid = { isGridless: false, getSnappedPoint: (p, o) => { snapCalls.push(o); return { x: p.x, y: p.y, fine: o.resolution }; } };
      const layer = new LightingLayer();
      const at = () => layer.getSnappedPoint({ x: 123.4, y: 77.7 });
      const fine = at();
      const core = withDragSnap("core", at), free = withDragSnap("free", at), finer = withDragSnap("finer", at);
      expect(fine.fine).toBe(4);
      expect(snapCalls[0].mode).toBe(65520);
      expect(core.core).toBe(true);
      expect(free).toMatchObject({ x: 123, y: 78 });
      expect(finer.fine).toBe(8);
    });
    test("fine / finer snap in steps from the square's middle (core's CENTER)", () => {
      // 0.50.27: on a square grid, fine / finer snap onto the grid's lines and centres. The mock's centres are 7 px off
      // a real grid's, so the steps land 7 px off too: they're counted from core's centre.
      canvas.grid = { isGridless: false, isSquare: true, size: 100, getSnappedPoint(p, o) { return { x: Math.floor(p.x / 100) * 100 + 50 + 7, y: Math.floor(p.y / 100) * 100 + 50 + 7, mode: o.mode }; } };
      const layer = new LightingLayer();
      const at = () => layer.getSnappedPoint({ x: 207.9, y: 340 });
      expect(at()).toMatchObject({ x: 207, y: 332 });
      expect(withDragSnap("finer", at)).toMatchObject({ x: 207, y: 344.5 });
    });
    test("a dragged light snaps by the setting through the grid, put back after", () => {
      // 0.48: core's drag snaps on the grid itself (never asks the layer): the grid's snapping is ours while a light is dragged.
      const calls = [];
      const grid = { isGridless: false, getSnappedPoint(p, o) { calls.push(o); return { x: Math.round(p.x / 50) * 50, y: Math.round(p.y / 50) * 50, res: o.resolution ?? 1 }; } };
      canvas.grid = grid;
      const light = new AmbientLight();
      const drag = () => { light._onDragLeftMove({ x: 123.4, y: 77.7 }); return light.dragged; };
      const fine = drag();
      const free = withDragSnap("free", drag);
      const core = withDragSnap("core", drag);
      const after = grid.getSnappedPoint({ x: 123.4, y: 77.7 }, { mode: 3 });
      expect(fine.res).toBe(4);
      expect(calls[0].mode).toBe(65520);
      expect(free).toMatchObject({ x: 123, y: 78 });
      expect(core.res).toBe(1);
      expect(calls.at(-1).mode).toBe(3);
      expect(after.res).toBe(1);
      expect(Object.hasOwn(grid, "_penumbraSnapping")).toBe(false);
    });
  });

  describe("settings and hooks", () => {
    test("settings registered, feature-prefixed, in display order", () => {
      expect(Object.keys(registered)).toEqual([
        "penumbra.general.quality", "penumbra.general.lightBlend", "penumbra.general.brightnessAt", "penumbra.general.debug",
        "penumbra.lightConfig.compact", "penumbra.lightConfig.dragSnap",
        "penumbra.softShadows.enabled", "penumbra.softShadows.thisClient", "penumbra.softShadows.bulbSize", "penumbra.softShadows.lightSize", "penumbra.softShadows.bulbMigrated", "penumbra.softShadows.directionalSize", "penumbra.softShadows.shadowStrength",
        "penumbra.spot.enabled",
        "penumbra.directional.enabled",
        "penumbra.volumes.enabled", "penumbra.volumes.thisClient", "penumbra.volumes.daylight", "penumbra.volumes.defaultOn", "penumbra.volumes.look",
        "penumbra.bounce.enabled", "penumbra.bounce.directional", "penumbra.bounce.spot", "penumbra.bounce.point", "penumbra.bounce.tokens", "penumbra.bounce.strength", "penumbra.bounce.spread", "penumbra.bounce.dimFrom", "penumbra.bounce.sliders",
        "penumbra.general.dimStatus",
        // Hidden, so their place shows nowhere.
        "penumbra.migration", "penumbra.migrationVolumes"
      ]);
    });
    test("Bounce: world toggle, on by default (out of experimental)", () => {
      expect(registered["penumbra.bounce.enabled"]).toMatchObject({ default: true, scope: "world" });
    });
    test("a world master toggle per feature, applied on reload", () => {
      for (const f of ["softShadows", "spot", "directional"]) expect(registered[`penumbra.${f}.enabled`], f).toMatchObject({ scope: "world", requiresReload: true });
    });
    test("Volumetrics and Bounce switch without a reload once they run", () => {
      const running = game.modules.get("penumbra").api.status().features;
      for (const f of ["volumes", "bounce"]) expect(registered[`penumbra.${f}.enabled`].requiresReload, f).toBe(!running[f].active);
    });
    test("Soft Shadows patched PointLightSource", () => {
      expect(PointLightSource.prototype.initialize).not.toBe(original.pls);
    });
    test("Soft Shadows provided the mask service", async () => {
      const { provideMaskService } = await import("../../scripts/light/shape/mask-service.js");
      const second = { isSoft: () => false, bulbOf: () => null, shadowTintOf: () => "", tintIsDim: () => false, litTest: () => null, groundShade: () => null, maskOf: () => null, onMaskDrawn: () => () => {} };
      expect(() => provideMaskService(second)).toThrow("a provider is already registered");
    });
    if (OFF) {
      test("spot off: AmbientLight not patched", () => {
        expect(AmbientLight.prototype.initializeLightSource).toBe(original.al);
      });
      test("spot and directional off: no Lighting tools", () => {
        expect(hooks.getSceneControlButtons ?? []).toHaveLength(0);
      });
      test("features off: keys registered (init only); Q/E pass on with nothing selected", () => {
        expect(keybindings["penumbra.softShadowsToggle"]).toBeTruthy();
        expect(keybindings["penumbra.lightRaise"].onDown()).toBe(false);
      });
    } else {
      test("Spot patched AmbientLight", () => {
        expect(AmbientLight.prototype.initializeLightSource).not.toBe(original.al);
      });
      test("keybindings under the merged module", () => {
        expect(keybindings["penumbra.lightRaise"]).toBeTruthy();
        expect(keybindings["penumbra.softShadowsToggle"]).toBeTruthy();
      });
      test(BROKEN ? "broken: only Spot adds its tools" : "Spot and Directional add their Lighting tools", () => {
        expect(hooks.getSceneControlButtons ?? []).toHaveLength(BROKEN ? 1 : 2);
      });
    }
    test("WASD / arrows (and with Alt) registered to move lights; Shift left to core; nothing selected: the key passes on", () => {
      const k = keybindings["penumbra.lightUp"];
      for (const n of ["lightDown", "lightLeft", "lightRight"]) expect(keybindings[`penumbra.${n}`], n).toBeTruthy();
      expect(k.repeat).toBeTruthy();
      expect(k.editable.some(b => b.key === "KeyW" && !b.modifiers)).toBe(true);
      expect(k.editable.some(b => b.key === "ArrowUp" && b.modifiers?.[0] === "Alt")).toBe(true);
      expect(k.editable.some(b => b.modifiers?.includes("Shift"))).toBe(false);
      expect(k.onDown({})).toBe(false);
    });
    // docs/architecture.md, step 8: every listener for a light, token or wall change, for canvas teardown and for a
    // drawn canvas, by the file that registers it, in the order Foundry calls them.
    test("host/scene/light-events.js holds the one listener for each light, token and wall change", () => {
      const watched = Object.keys(listeners).filter(n => /^(preUpdate|update|create|delete|draw|refresh|destroy|control)(AmbientLight|Token|Wall)$/.test(n));
      expect(watched.length).toBeGreaterThan(0);
      for (const hook of watched) expect(listeners[hook], hook).toEqual(["host/scene/light-events.js"]);
    });
    test("the subscribers that hear of a change in a scene off the canvas: each keeps documents right", async () => {
      const { everySceneSubscribers } = await import("../../scripts/host/scene/light-events.js");
      expect(everySceneSubscribers()).toMatchSnapshot();
    });
    test("the subscribers to each light, token and wall change, in the order they are called", async () => {
      const { lightEventSubscribers } = await import("../../scripts/host/scene/light-events.js");
      const subscribers = lightEventSubscribers();
      expect(Object.fromEntries(Object.keys(subscribers).sort().map(hook => [hook, subscribers[hook]]))).toMatchSnapshot();
    });
    test("host/lifecycle/lifetime.js holds the one listener for canvas teardown", () => {
      expect(listeners.canvasTearDown).toEqual(["host/lifecycle/lifetime.js"]);
    });
    test("what is disposed of at canvas teardown, in order", async () => {
      const { tearDownOrder } = await import("../../scripts/host/lifecycle/lifetime.js");
      expect(tearDownOrder()).toMatchSnapshot();
    });
    test("the files that listen for a drawn canvas, in the order they are called", () => {
      expect(listeners.canvasReady ?? []).toMatchSnapshot();
    });
    // docs/architecture.md, step 12: the orders that follow from the order the parts start in.
    test("the handlers on each wrapped method, outermost first, by the file that adds each", () => {
      expect(Object.fromEntries(Object.keys(wraps).sort().map(path => [path, wraps[path]]))).toMatchSnapshot();
    });
    test("the work in each slot of a frame, in the order it runs", async () => {
      const { scheduleReport } = await import("../../scripts/host/frame/schedule.js");
      expect(Object.fromEntries(Object.entries(scheduleReport().slots).map(([slot, { tasks }]) => [slot, tasks.map(task => task.id)]))).toMatchSnapshot();
    });
    test("the files that listen to every other hook, in the order they are called", () => {
      const others = Object.keys(listeners).filter(n => n !== "canvasReady" && listeners[n].some(file => !["host/scene/light-events.js", "host/lifecycle/lifetime.js"].includes(file)));
      expect(Object.fromEntries(others.sort().map(hook => [hook, listeners[hook]]))).toMatchSnapshot();
    });
    test("light-sheet hooks: the gobo's shaders, the panel and the Volumetrics tab", () => {
      expect(hooks.renderAmbientLightConfig).toHaveLength(3);
    });
    test("scene-config hook: Penumbra's per-scene overrides", () => {
      expect(hooks.renderSceneConfig).toHaveLength(1);
    });
    test("Volumetrics' Shift+Alt+V under the merged module", () => {
      expect(keybindings["penumbra.volumesToggle"]).toBeTruthy();
    });
  });

  describe("ready", () => {
    let api, st;
    beforeAll(async () => {
      await Hooks.callAll("ready");
      api = mod.api ?? {};
      st = api.status();
    });
    if (BROKEN) {
      test("broken: api.status() names the failed feature and why", () => {
        expect(st.features.directional).toMatchObject({ active: false, error: "boom" });
        expect(st.features.spot.active).toBe(true);
      });
      test("broken: the GM gets a lasting error notification", () => {
        expect(errorsShown.some(([m, o]) => m.includes("FeatureFailed") && m.includes("directional (boom)") && o?.permanent)).toBe(true);
      });
      return;
    }
    test("api.status(): each feature's state", () => {
      expect(st.failures).toBeInstanceOf(Array);
      expect(st.version).toBe("test");
      for (const f of ["softShadows", "spot", "directional", "volumes"]) expect(st.features[f]?.active, f).toBe(!(OFF && (f === "spot" || f === "directional")));
    });
    test("no failure notification when everything that's on started", () => {
      expect(errorsShown).toEqual([]);
    });
    test("the names the API holds", () => {
      expect(Object.keys(api).sort()).toMatchSnapshot();
    });
    test("api: migrate, softShadows, volumes", () => {
      expect(api.migrate).toBeTypeOf("function");
      expect(api.softShadows.diagnose).toBeTypeOf("function");
      expect(api.volumes.getVolume).toBeTypeOf("function");
    });
    if (OFF) {
      test("api: no spot / directional when they're off", () => {
        expect(api.spot).toBeFalsy();
        expect(api.directional).toBeFalsy();
      });
    } else {
      test("api: spot and directional", () => {
        expect(api.spot.createSpotlight).toBeTypeOf("function");
        expect(api.directional.create).toBeTypeOf("function");
      });
    }
    test("GM warned that a standalone module is still active", () => {
      expect(warnings.some(([m, o]) => m.includes("StillActive") && m.includes("penumbra-sun") && o?.permanent)).toBe(true);
    });
    test("migration ran and recorded its version (v2 waits for Directional)", () => {
      expect(stored["penumbra.migration"]).toBe(OFF ? "1" : "2");
    });
  });
}
