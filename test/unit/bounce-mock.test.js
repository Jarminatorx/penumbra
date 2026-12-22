// scripts/effects/bounce/ on the Bounce test scene. Stand-ins: light sources, the lamp's lit area (ray casting), the
// directional light's direction, hooks and settings.
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { recordLightType, setTypeState } from "../../scripts/light/descriptor.js";
import { standInFeatures } from "./running.js";
import { L, sceneWalls, raySweep } from "../bounce-scene.mjs";
import { DEFAULT_SPREAD } from "../../scripts/core/bounce/simple.js";
import { lightBlend } from "../../scripts/host/render/brightness.js";
import { feature as settingsPreview } from "../../scripts/host/settings/values.js";
import { host } from "../../scripts/host/index.js";
import { provideMaskService } from "../../scripts/light/shape/mask-service.js";
import { feature as edgeClock } from "../../scripts/host/walls/edge-clock.js";
import { isOpenDoor } from "../../scripts/host/walls/occluders.js";
import { modulesWith, wallProfileStub } from "./wall-profile-stub.js";

vi.setConfig({ testTimeout: 20000, hookTimeout: 20000 });

const require = createRequire(import.meta.url);
globalThis.ClipperLib = require("clipper-lib");

const wait = ms => new Promise(r => setTimeout(r, ms));
// The tests call Bounce's tick by hand; the frames here run only the schedule's delayed work (its slot at priority 25).
const delayedWork = [];
const frames = setInterval(() => { for (const fn of delayedWork) fn(); }, 4);
afterAll(() => clearInterval(frames));

const hooks = {};
globalThis.Hooks = {
  on: (k, f) => (hooks[k] ??= []).push(f), once: (k, f) => (hooks[k] ??= []).push(f),
  call: (k, ...a) => { for (const f of hooks[k] ?? []) f(...a); return true; },
  callAll: (k, ...a) => { for (const f of hooks[k] ?? []) f(...a); return true; }
};
edgeClock.init(host);
// Foundry's own performance mode (core.performanceMode), which Quality "auto" follows.
const settings = new Map([["performanceMode", 1]]), registered = {};
globalThis.game = {
  settings: {
    register: (m, k, cfg) => { registered[k] = cfg; settings.set(k, cfg.default); },
    get: (m, k) => settings.get(k), set: async (m, k, v) => settings.set(k, v),
    settings: { get: key => registered[key.replace(/^penumbra\./, "")] }
  },
  i18n: { localize: k => k }, user: { isGM: true }, modules: modulesWith(wallProfileStub())
};
// v14: EDGE_SENSE_TYPES (WALL_SENSE_TYPES is a deprecated alias that warns when read).
const CONST_ = {
  EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20 }, WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
  WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 }
};
let deprecatedReads = 0;
Object.defineProperty(CONST_, "WALL_SENSE_TYPES", { get() { deprecatedReads++; return CONST_.EDGE_SENSE_TYPES; } });
globalThis.CONST = CONST_;

// PIXI: just enough for the reach maps' texture.
globalThis.PIXI = {
  Texture: { WHITE: { id: "white" }, fromBuffer: (data, width, height, opts) => ({ data, width, height, opts, baseTexture: {}, destroy() { this.destroyed = true; this.baseTexture.destroyed = true; } }) },
  SCALE_MODES: { LINEAR: 1 }, WRAP_MODES: { CLAMP: 33071 }
};

class AmbientLight { initializeLightSource() { this.inits = (this.inits ?? 0) + 1; } }
globalThis.foundry = {
  canvas: { placeables: { AmbientLight }, groups: { EffectsCanvasGroup: class { testInsideLight() { return false; } } } },
  utils: {
    hasProperty: (o, p) => p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o) !== undefined,
    flattenObject: function flatten(o, prefix = "", out = {}) {
      for (const [k, v] of Object.entries(o)) { if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, `${prefix}${k}.`, out); else out[`${prefix}${k}`] = v; }
      return out;
    }
  }
};

// The scene: walls (as the macro builds them) and the directional light's direction.
const g = L.grid.size, W = L.squares[0] * g, H = L.squares[1] * g;
let doorOpen = true;
const walls = () => sceneWalls(L, { doorOpen });
// As Foundry's canvas.edges: senses per edge (open doors pass everything; windows pass light and sight).
const edges = () => new Map(walls().map((w, i) => [`w${i}`, {
  id: `w${i}`, type: "wall", a: { x: w.ax, y: w.ay }, b: { x: w.bx, y: w.by },
  light: w.kind === "window" || w.kind === "open" ? 0 : 20, move: w.kind === "open" ? 0 : 20,
  object: { document: { door: w.kind === "door" || w.kind === "open" ? 1 : 0, testBounds: { bottom: 0, top: w.top } } }
}]));
const rot = L.directional.rotation * Math.PI / 180;
const travel = { x: -Math.sin(rot), y: Math.cos(rot) };
const toLight = Math.atan2(-travel.y, -travel.x) * 180 / Math.PI;

const dirDoc = { id: "dir", documentName: "AmbientLight", hidden: false, config: { color: "#fff2d0" }, flags: { penumbra: { directional: { altitude: 35 }, bounce: { on: true, strength: 1 } } } };
const dirLight = Object.assign(new AmbientLight(), { id: "dir", document: dirDoc, isPreview: false });
// The directional type as far as the descriptor reads it.
recordLightType({ id: "directional", sizeUnit: "deg", direction: state => ({ ...state }) });
setTypeState(dirLight, "directional", { toLight, altitude: L.directional.altitude });
dirLight.lightSource = { sourceId: "AmbientLight.dir", object: dirLight, active: true, data: { elevation: 0 } };
const layerPreview = { children: [] };
// A lamp (point light) in room A, off to the side of the directional light strip; its lit area: a sweep that light walls stop.
const lightWalls = () => walls().filter(w => w.kind === "wall" || w.kind === "door");
const lampDoc = { id: "lamp", documentName: "AmbientLight", hidden: false, config: { color: "#ffaa55" }, flags: { penumbra: { bounce: { on: false } } } };
const lamp = Object.assign(new AmbientLight(), { id: "lamp", document: lampDoc, isPreview: false });
const lampAt = (x, y) => { lamp.lightSource = { sourceId: "AmbientLight.lamp", object: lamp, active: true, data: { x, y, bright: 150, dim: 300 }, shape: { points: raySweep({ x, y }, lightWalls(), 300, 360) } }; };
lampAt(3 * g, 5 * g);

let perception = 0;
globalThis.canvas = {
  ready: true, dimensions: { size: g, distance: L.grid.distance, sceneRect: { x: 0, y: 0, width: W, height: H } },
  scene: { id: "s", background: { src: null } }, level: null,
  get edges() { return edges(); },
  lighting: { placeables: [dirLight, lamp], preview: layerPreview },
  app: { ticker: { add: (fn, context, priority) => { if (priority === 25) delayedWork.push(fn); } } },
  effects: { lightSources: new Map([["AmbientLight.dir", dirLight.lightSource]]) },
  perception: { update: () => { perception++; } }
};
let bounce, parts, api, enabledAtRegister;

beforeAll(async () => {
  for (const id of ["spot", "directional"]) (await standInFeatures([id])).add(id);
  bounce = await import("../../scripts/effects/bounce/index.js");
  parts = { ...await import("../../scripts/effects/bounce/scheduling.js"), ...await import("../../scripts/effects/bounce/emitters.js") };
  bounce.feature.registerSettings();
  // init() / ready() change this setting (no reload once started), so read it as registered.
  enabledAtRegister = { ...registered["bounce.enabled"] };
  bounce.feature.init(host);
  api = bounce.feature.ready();
});

describe("settings", () => {
  test("world master toggle, on by default, reloads", () => {
    const s = enabledAtRegister;
    expect(s.default).toBe(true);
    expect(s.scope).toBe("world");
    expect(s.requiresReload).toBeTruthy();
  });
  test("started: the Bounce switch needs no reload", () => {
    expect(registered["bounce.enabled"].requiresReload).toBe(false);
    expect(typeof registered["bounce.enabled"].onChange).toBe("function");
  });
  test("no settings of the Light field and Rooms methods", () => {
    for (const k of ["method", "outdoor", "toe", "floorBlend", "fieldFill", "roomFill", "fieldReach", "fieldCap", "fieldHue", "litWalls", "wallGlowHeight", "wallGlowColour", "fieldRoomReach"]) expect(registered[`bounce.${k}`], k).toBeUndefined();
  });
  // 0.49.2: Lights add up previews live from the settings window too (it's a general setting).
  test("settings window: Lights add up previews live", () => {
    settingsPreview.init(host);
    const handlers = [], heard = [];
    Hooks.on("penumbraSettingsPreview", k => heard.push(k));
    const root = { dataset: {}, addEventListener: (t, f) => handlers.push(f) };
    Hooks.callAll("renderSettingsConfig", {}, root);
    const slider = { type: "range", value: "0.6", getAttribute: () => "penumbra.general.lightBlend" };
    slider.closest = () => slider;
    const before = lightBlend();
    handlers[0]({ target: slider });
    const during = lightBlend();
    Hooks.callAll("closeSettingsConfig", {});
    const after = lightBlend();
    expect(before).toBe(0);
    expect(during).toBe(0.6);
    expect(heard).toContain("general.lightBlend");
    expect(after).toBe(0);
  });
});

test("bounce colour follows Color Intensity", () => {
  // 0.50.27: Color Intensity 0 is white light, 0.5 and up the full colour.
  const c0 = api._test.colorOf({ config: { color: "#00ff00", alpha: 0 } }), c5 = api._test.colorOf({ config: { color: "#00ff00", alpha: 0.5 } }), c2 = api._test.colorOf({ config: { color: "#00ff00", alpha: 0.25 } });
  for (const v of c0) expect(v).toBe(1);
  expect(c5[0]).toBe(0);
  expect(c5[1]).toBe(1);
  expect(Math.abs(c2[0] - 0.5)).toBeLessThan(1e-9);
});

describe("world → scene → light", () => {
  const plainDir = { ...dirDoc, flags: { penumbra: { directional: { altitude: 35 } } } };
  const plainLamp = { ...lampDoc, flags: {} };
  test("world defaults: directional lights and point lights bounce (0.52.3)", () => {
    expect(bounce.bounceFlags(plainDir).on).toBe(true);
    expect(bounce.bounceFlags(plainLamp).on).toBe(true);
  });
  test("a light's On / Off beats the default", () => {
    expect(bounce.bounceFlags({ ...plainLamp, flags: { penumbra: { bounce: { mode: "off" } } } }).on).toBe(false);
    expect(bounce.bounceFlags({ ...plainDir, flags: { penumbra: { directional: { altitude: 35 }, bounce: { mode: "off" } } } }).on).toBe(false);
  });
  test("a light's own look applies; saved under an unticked Customize (before 0.24.0), it is ignored", () => {
    const own = override => bounce.bounceFlags({ ...plainLamp, flags: { penumbra: { bounce: { strength: 0.9, ...override } } } }).strength;
    expect(own({})).toBe(0.9);
    expect(own({ override: false })).toBe(registered["bounce.strength"].default);
  });
  test("scene: kinds switched on / off in this scene", () => {
    canvas.scene.flags = { penumbra: { bounce: { point: "off", directional: "off", strength: 0.4, spread: "" } } };
    expect(bounce.bounceFlags(plainLamp).on).toBe(false);
    expect(bounce.bounceFlags(plainDir).on).toBe(false);
  });
  test("scene look: a value it sets wins, a blank one is the world's", () => {
    expect(bounce.bounceFlags(plainLamp).strength).toBe(0.4);
    expect(bounce.bounceFlags(plainLamp).spread).toBe(DEFAULT_SPREAD);
  });
  test("world look: used where the scene is blank", async () => {
    await game.settings.set("penumbra", "bounce.spread", 0.2);
    const spread = bounce.bounceFlags(plainLamp).spread;
    await game.settings.set("penumbra", "bounce.spread", DEFAULT_SPREAD);
    canvas.scene.flags = {};
    expect(spread).toBe(0.2);
  });
});

// An even lift per area, one mesh in the illumination layer.
describe("planned and drawn", () => {
  let box, seeBox, aw, st;
  beforeAll(() => {
    const earcut = require("earcut");
    class Geometry { constructor() { this.attrs = {}; } addAttribute(k, v, n) { this.attrs[k] = { v, n }; return this; } addIndex(i) { this.index = i; return this; } getBuffer(k) { const a = this.attrs[k]; return { data: a.v, update: dd => { a.v = dd; a.updated = true; } }; } destroy() { this.destroyed = true; } }
    class Mesh { constructor(geometry, shader) { this.geometry = geometry; this.shader = shader; } destroy() { this.parent?.removeChild(this); this.destroyed = true; } }
    Object.assign(PIXI, { Geometry, Mesh, Shader: { from: (v, f, u) => ({ uniforms: u, v, f }) }, BLEND_MODES: { MAX_COLOR: 30, SCREEN: 3, ADD: 1 }, utils: { earcut: typeof earcut === "function" ? earcut : earcut.default } });
    box = { children: [], addChild(m) { if (m.parent) m.parent.removeChild(m); this.children.push(m); m.parent = this; return m; }, removeChild(m) { this.children = this.children.filter(c => c !== m); m.parent = null; }, addChildAt(m, i) { if (m.parent) m.parent.removeChild(m); this.children.splice(i, 0, m); m.parent = this; } };
    canvas.effects.illumination = { lights: box };
    canvas.scene.walls = walls().map((w, i) => ({ id: `w${i}`, door: w.kind === "door" || w.kind === "open" ? 1 : 0, c: [w.ax, w.ay, w.bx, w.by] }));
    aw = bounce._simple.areaWalls();
  });
  test("areas cut at plain walls and every doorway", () => {
    expect(aw.doors.length).toBeGreaterThan(0);
    expect(aw.walls).toHaveLength(walls().length);
  });
  test("door panels don't cut areas, other modules' walls do", () => {
    // Edges no wall document claims (another module's): kept, unless they're a door's panel (along a doorway, or hinged at its end).
    const d0 = aw.doors[0], keepEdges = Object.getOwnPropertyDescriptor(canvas, "edges");
    const extra = [
      { id: "x1", type: "wall", a: { x: d0.ax, y: d0.ay }, b: { x: (d0.ax + d0.bx) / 2, y: (d0.ay + d0.by) / 2 }, light: 20, move: 20 },
      { id: "x2", type: "wall", a: { x: d0.ax, y: d0.ay }, b: { x: d0.ax + 30, y: d0.ay + 30 }, light: 20, move: 20 },
      { id: "x3", type: "wall", a: { x: 5, y: 5 }, b: { x: 500, y: 5 }, light: 20, move: 20 }
    ];
    Object.defineProperty(canvas, "edges", { configurable: true, get() { const m = edges(); for (const e of extra) m.set(e.id, e); return m; } });
    let a2;
    try { a2 = bounce._simple.areaWalls(); } finally { Object.defineProperty(canvas, "edges", keepEdges); }
    expect(a2.stats.doorPanels).toBe(2);
    expect(a2.stats.other).toBe(1);
    expect(a2.walls).toHaveLength(aw.walls.length + 1);
  });

  describe("on a drawn canvas", () => {
    beforeAll(async () => {
      seeBox = { ...box, children: [] };
      canvas.visibility = { vision: { light: seeBox } };
      canvas.masks = { vision: { renderDirty: false } };
      Hooks.callAll("canvasReady", canvas);
      await wait(400);
      st = bounce._simple.simpleState;
    });
    test("planned on canvasReady, vision refreshed", () => {
      expect(st.areas).toBeTruthy();
      expect(perception).toBeGreaterThan(0);
    });
    test("areas and lifts", () => {
      expect(st.areas.length).toBeGreaterThan(2);
      expect(st.entries.length).toBeGreaterThan(0);
    });
    test("one mesh in the illumination layer, brightest wins", () => {
      expect(st.mesh).toBeTruthy();
      expect(box.children).toContain(st.mesh);
      expect(st.mesh.blendMode).toBe(30);
    });
    test("lifts in range", () => {
      for (const e of st.entries) {
        expect(e.lift).toBeGreaterThan(0);
        expect(e.lift).toBeLessThanOrEqual(0.6);
        if (e.door) expect(e.share).toBe(0);
        else {
          expect(e.share).toBeGreaterThan(0);
          expect(e.share).toBeLessThanOrEqual(1);
        }
      }
      expect(st.entries.some(e => e.door)).toBe(true);
    });
    test("mesh buffers line up", () => {
      const n = st.mesh.geometry.attrs.aVertexPosition.v.length / 2;
      expect(n).toBeGreaterThan(0);
      expect(st.mesh.geometry.attrs.aLift.v).toHaveLength(n);
      expect(st.mesh.geometry.index.length % 3).toBe(0);
    });
    test("drawn into Foundry's vision too, the same areas grown back to the walls (players see the lifted shade, right up to each wall)", () => {
      expect(st.see).toBeTruthy();
      expect(seeBox.children).toContain(st.see);
      expect(canvas.masks.vision.renderDirty).toBeTruthy();
      expect(st.see.geometry).not.toBe(st.mesh.geometry);
      expect(st.see.geometry.attrs.aLift.v.length).toBeGreaterThan(0);
    });
    // Easing: everything starts at 0 and glides to its target.
    test("new lifts start from nothing", () => {
      for (const x of st.shown.values()) {
        expect(x.cur).toBe(0);
        expect(x.target).toBeGreaterThan(0);
      }
    });
    test("…and reach their targets", async () => {
      for (let i = 0; i < 40; i++) { bounce._simple.simpleTick(); await wait(10); }
      for (const x of st.shown.values()) expect(x.cur).toBe(x.target);
    });
    test("the mesh shows the eased lifts", () => {
      expect(st.mesh.geometry.attrs.aLift.v.some(v => v > 0)).toBe(true);
      expect(st.mesh.geometry.attrs.aLift.updated).toBeTruthy();
    });
    test("a reach map per light, in one texture", () => {
      expect(st.nearMaps.size).toBeGreaterThan(0);
      expect(st.nearTex).toBeTruthy();
    });
    // 0.51.7: Slow Doors' wall over an open doorway (raised, light passes under) doesn't shut the door.
    test("a raised wall over a doorway leaves it open", () => {
      const before = JSON.stringify(api.diagnose().simple.doors);
      const keepEdges = Object.getOwnPropertyDescriptor(canvas, "edges");
      const lintels = bounce._simple.areaWalls().doors.map((dr, i) => ({ id: `lintel${i}`, type: "wall", a: { x: dr.ax, y: dr.ay }, b: { x: dr.bx, y: dr.by }, light: 20, move: 0, heightBounds: { bottom: 8, top: null } }));
      Object.defineProperty(canvas, "edges", { configurable: true, get() { const m = edges(); for (const e of lintels) m.set(e.id, e); return m; } });
      let after;
      try {
        api.refresh();
        after = JSON.stringify(api.diagnose().simple.doors);
      } finally {
        Object.defineProperty(canvas, "edges", keepEdges);
        api.refresh();
      }
      expect(after).toBe(before);
      expect(after).toMatch(/"open":1/);
    });
    // A light's own Spread: its lifts reach that much further (1 ÷ Spread to the shader).
    // 0.53.5: Spread runs 0 to 1 on a curve; 1 is the furthest and 0.5 the default.
    test("Spread 1 reaches at least as far as the default", () => {
      const count = m => { let n = 0; for (let i = 0; i < m.data.length; i += 4) if (m.data[i] > 0) n++; return n; };
      const m1 = st.nearMaps.get("AmbientLight.dir");
      const far1 = count(m1);
      dirDoc.flags.penumbra.bounce.spread = 1;
      api.refresh();
      const m2 = st.nearMaps.get("AmbientLight.dir");
      expect(m2).not.toBe(m1);
      expect(count(m2)).toBeGreaterThanOrEqual(far1);
    });
    test("a light's own Spread, in its own reach map", () => {
      const m2 = st.nearMaps.get("AmbientLight.dir");
      for (const e of st.entries.filter(en => en.light === "AmbientLight.dir")) {
        expect(e.spread).toBe(1);
        expect(e.nearMap).toBe(m2);
      }
    });
    test("a sheet's Bounce slider shows at once, with no glide (0.53.7)", async () => {
      delete dirDoc.flags.penumbra.bounce.spread;
      dirDoc.flags.penumbra.bounce.strength = 0.9;
      bounce.lookChanged();
      await new Promise(r => setTimeout(r, 30));
      const mine = [...st.shown.values()].filter(v => v.entry.light === "AmbientLight.dir");
      expect(mine.length).toBeGreaterThan(0);
      for (const v of mine) expect(v.cur).toBe(v.target);
      delete dirDoc.flags.penumbra.bounce.strength;
    });
    test("a lamp's bounce lands on the cells of its hard shape that see half its bulb or more", () => {
      const grid = { rect: { x: 0, y: 0 }, cell: 50, w: 4, h: 4 }, source = { shape: { points: [0, 0, 200, 0, 200, 200, 0, 200] } };
      const answers = { isSoft: () => true, bulbOf: () => null, shadowTintOf: () => "", maskOf: () => null, onMaskDrawn: () => () => {} };
      const withdraw = provideMaskService({ ...answers, litTest: () => (x, y) => (y > 100 && x < 100 ? 0.49 : 0.5) });
      let litC;
      try { litC = bounce._simple.lampLitCells(grid, source); }
      finally { withdraw(); }
      expect([litC[8], litC[9], litC[12], litC[13]]).toEqual([0, 0, 0, 0]);
      expect([litC[10], litC[0]]).toEqual([1, 1]);
      expect([...bounce._simple.lampLitCells(grid, source)], "a light with no mask: its hard shape whole").toEqual(new Array(16).fill(1));
    });
    test("diagnose lists the doors and how open", () => {
      api.refresh();
      expect(api.diagnose().simple.doors).toHaveLength(aw.doors.length);
    });
    test("diagnose says it's seen", () => {
      expect(api.diagnose().simple.seen).toBe(true);
    });
    // 0.51.10: Dim light is rules only. A point the directional light's bounce lifts (its own lit ground, in an area it
    // lifts) counts as lit for Foundry's light test (tokens there are seen); with Dim light off it doesn't, and the
    // look (drawn and seen) stays the same.
    test("tokens in bounce light count as lit (Foundry's light test), not with Dim light off; the look the same either way", () => {
      const EG = foundry.canvas.groups.EffectsCanvasGroup, eg = new EG();
      const grid = st.grid, ids = st.ids, map = st.nearMaps.get("AmbientLight.dir");
      const dirAreas = new Set(st.entries.filter(e => e.light === "AmbientLight.dir").map(e => e.area));
      let pt = null;
      for (let c = 0; c < grid.w * grid.h && !pt; c++) if (map.data[c * 4] === 255 && dirAreas.has(st.areas[ids[c] - 1])) pt = { x: grid.rect.x + (c % grid.w + 0.5) * grid.cell, y: grid.rect.y + (Math.floor(c / grid.w) + 0.5) * grid.cell };
      const far = { x: -1e6, y: -1e6 };
      const litOn = !!pt && eg.testInsideLight(pt, 0), farLit = eg.testInsideLight(far, 0);
      const flagsOn = [...st.mesh.geometry.attrs.aFlags.v];
      dirDoc.flags.penumbra.bounce.dim = false;
      api.refresh();
      const litOff = !!pt && eg.testInsideLight(pt, 0);
      const flagsOff = st.mesh.geometry.attrs.aFlags.v;
      delete dirDoc.flags.penumbra.bounce.dim;
      api.refresh();
      expect(litOn).toBeTruthy();
      expect(farLit).toBeFalsy();
      expect(litOff).toBeFalsy();
      expect([...flagsOff]).toEqual(flagsOn);
    });
    test("seen (after the Dim light round)", () => {
      expect(st.see).toBeTruthy();
      expect(seeBox.children).toContain(st.see);
    });
    test("back into a vision Foundry rebuilt", () => {
      seeBox.children = []; st.see.parent = null;
      Hooks.callAll("sightRefresh");
      expect(seeBox.children).toContain(st.see);
    });
    test("back in after Foundry empties the layer", () => {
      box.children = []; st.mesh.parent = null;
      Hooks.callAll("lightingRefresh");
      expect(box.children).toContain(st.mesh);
    });
    test("diagnose reports the lifts", () => {
      expect(api.diagnose().simple.lifts).toHaveLength(st.entries.length);
    });
    describe("which lights bounce", () => {
      const fed = () => new Set(st.entries.filter(e => !e.isTint && !e.door).map(e => e.light));
      test("a lamp with Bounce on lifts its area; off, it doesn't", async () => {
        lampDoc.flags.penumbra.bounce = { mode: "on" };
        canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
        Hooks.callAll("updateAmbientLight", lampDoc, { flags: { penumbra: { bounce: { mode: "on" } } } });
        await wait(400);
        const on = fed();
        lampDoc.flags.penumbra.bounce = { on: false };
        api.refresh();
        const off = fed();
        canvas.effects.lightSources.delete("AmbientLight.lamp");
        api.refresh();
        expect(on).toContain("AmbientLight.lamp");
        expect(off).not.toContain("AmbientLight.lamp");
      });
      test("a spotlight's bounce ends at twice its radius; a lamp's cap ends its own", () => {
        const { x, y } = lamp.lightSource.data;
        const planned = () => { api.refresh(); return st.entries.filter(e => e.light === "AmbientLight.lamp"); };
        lampDoc.flags.penumbra.bounce = { mode: "on" };
        canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
        const asLamp = planned();
        lampDoc.flags.penumbra.spot = { role: "source" };
        const asSpot = planned();
        delete lampDoc.flags.penumbra.spot;
        lampDoc.flags.penumbra.bounce = { on: false };
        canvas.effects.lightSources.delete("AmbientLight.lamp");
        api.refresh();
        expect(asLamp.length).toBeGreaterThan(0);
        expect(asSpot.length).toBeGreaterThan(0);
        for (const e of asLamp) expect([e.own, e.fade]).toEqual([[x, y, 150, 300], [0, 0, 0, 0]]);
        for (const e of asSpot) expect([e.own, e.fade]).toEqual([[0, 0, 0, 0], [x, y, 600, 0.75]]);
      });
      test("token lights bounce only when the world says so", async () => {
        const tok = { document: { id: "tok", documentName: "Token", hidden: false, light: { dim: 6, bright: 3, color: "#ff8800" } }, isPreview: false };
        const at = { x: 16 * g, y: 6 * g };
        canvas.effects.lightSources.set("Token.tok", { sourceId: "Token.tok", object: tok, active: true, data: { ...at, bright: 60, dim: 120 }, shape: { points: raySweep(at, lightWalls(), 120, 360) } });
        api.refresh();
        const before = fed();
        await game.settings.set("penumbra", "bounce.tokens", true);
        Hooks.callAll("refreshToken", tok, { refreshPosition: true });
        await wait(400);
        const after = fed();
        await game.settings.set("penumbra", "bounce.tokens", false);
        canvas.effects.lightSources.delete("Token.tok");
        api.refresh();
        expect(before).not.toContain("Token.tok");
        expect(after).toContain("Token.tok");
      });
      test("Brightness 0: no bounce from that light; back with its Brightness", () => {
        const keep = dirDoc.config;
        dirDoc.config = { ...keep, luminosity: 0 };
        api.refresh();
        const dark = fed();
        dirDoc.config = keep;
        api.refresh();
        expect(dark).not.toContain("AmbientLight.dir");
        expect(fed()).toContain("AmbientLight.dir");
      });
      test("a wall changing plans again while it moves", async () => {
        const planned = st.timing;
        Hooks.callAll("updateWall");
        await wait(400);
        expect(st.timing).not.toBe(planned);
      });
    });
    describe("when it plans", () => {
      const state = () => api._test.state;
      const idle = async () => { parts.schedule(0); await wait(60); };
      test("a faster request replaces a slower one that waits; a slower one leaves the faster in place", async () => {
        await idle();
        expect(state().timer).toBeNull();
        parts.schedule(5000);
        const slow = state().timer;
        parts.schedule(8000);
        expect(state().timer).toBe(slow);
        parts.schedule(1000);
        expect(state().timer).not.toBe(slow);
        expect(state().timerGap).toBe(1000);
        await idle();
        expect(state().timer).toBeNull();
      });
      test("the scene sheet's unsaved values stand over the scene's saved ones until it closes", () => {
        const saved = bounce.sceneLook().strength;
        bounce.previewScene({ strength: "0.9", spread: "", point: "off" });
        try {
          expect(bounce.sceneLook().strength).toBe(0.9);
          expect(bounce.typeBounces("point")).toBe(false);
        } finally { bounce.previewScene(null); }
        expect(bounce.sceneLook().strength).toBe(saved);
      });
      test("refresh plans now and withdraws the plan that waited", async () => {
        await idle();
        parts.schedule(5000);
        const waiting = state().timer;
        let withdrawn = 0;
        const cancel = waiting.cancel;
        waiting.cancel = (...args) => { withdrawn++; return cancel.apply(waiting, args); };
        api.refresh();
        expect(withdrawn).toBe(1);
        expect(state().timer).toBeNull();
      });
      test("a light rebuilt asks at the usual pace; an orbiting directional light at the orbit's", async () => {
        const { quality } = await import("../../scripts/host/settings/quality.js");
        await idle();
        dirLight.initializeLightSource();
        const usual = state().timerGap;
        await idle();
        dirDoc.flags.penumbra.directional.orbit = "realtime";
        try { dirLight.initializeLightSource(); }
        finally { delete dirDoc.flags.penumbra.directional.orbit; }
        const orbiting = state().timerGap;
        await idle();
        expect(usual).toBe(quality().bounceMs);
        expect(orbiting).toBe(quality().orbitBounceMs);
        expect(orbiting).toBeGreaterThan(usual);
      });
      test("a light's drag copy stands in for it, even one that says Bounce is off", () => {
        const copy = on => {
          const light = Object.assign(new AmbientLight(), { id: "dir", isPreview: true, document: { ...dirDoc, flags: { penumbra: { directional: { altitude: 35 }, bounce: { mode: on ? "on" : "off" } } } } });
          setTypeState(light, "directional", { toLight, altitude: L.directional.altitude });
          light.lightSource = { sourceId: "AmbientLight.dir.preview", object: light, active: true, data: { elevation: 0 } };
          return light;
        };
        const read = light => {
          canvas.effects.lightSources.set("AmbientLight.dir.preview", light.lightSource);
          try { return parts.emitters().filter(e => e.key === "AmbientLight.dir").map(e => e.light); }
          finally { canvas.effects.lightSources.delete("AmbientLight.dir.preview"); }
        };
        const on = copy(true);
        expect(read(on)).toEqual([on]);
        expect(read(copy(false))).toEqual([]);
        expect(parts.emitters().map(e => e.light)).toContain(dirLight);
      });
      test("a hidden light emits nothing", () => {
        dirDoc.hidden = true;
        try { expect(parts.emitters().map(e => e.key)).not.toContain("AmbientLight.dir"); }
        finally { dirDoc.hidden = false; }
      });
      test("where a directional light lands is kept until a wall changes; while walls move a slow answer stands and the plan waits for them", async () => {
        const { directionalLit, dirLitCache, emitters } = parts;
        const e = emitters().find(x => x.lightType === "directional");
        const open = directionalLit(e);
        expect(directionalLit(e)).toBe(open);
        doorOpen = false;
        try {
          const shut = directionalLit(e);
          expect(shut).not.toBe(open);
          dirLitCache.get(e.key).ms = 41;
          doorOpen = true;
          let kept = 0;
          expect(directionalLit(e, { stale: true, onKept: () => kept++ })).toBe(shut);
          expect(kept).toBe(1);
          parts.wallsMoving();
          parts.planNow();
          expect(state().settleTimer).toBeTruthy();
          await wait(400);
          expect(state().settleTimer).toBeNull();
          expect(directionalLit(e)).not.toBe(shut);
        } finally { doorOpen = true; }
      });
      test("a sheet's change that finds no lighting layer to plan on leaves the next plan to glide", async () => {
        const lighting = canvas.lighting;
        canvas.lighting = null;
        try {
          expect(parts.lookChanged()).toBe(true);
          expect(state().instant).toBe(true);
          await wait(60);
        } finally { canvas.lighting = lighting; }
        expect(state().instant).toBe(false);
      });
      test("Brightness scales a light's bounce: none at 0, the default at 0.5, no more than twice it", () => {
        const { brightnessGain } = parts;
        const at = luminosity => brightnessGain({ data: { luminosity } });
        expect(at(0)).toBe(0);
        expect(at(0.5)).toBeCloseTo(brightnessGain({}), 6);
        expect(at(0.25)).toBeLessThan(at(0.5));
        expect(at(1)).toBeGreaterThan(at(0.5));
      });
      test("with Lights add up on, a companion sits just before the mesh; off, it leaves", () => {
        settings.set("general.lightBlend", 0.6);
        Hooks.callAll("lightingRefresh");
        const on = { target: st.companion?.target === st.mesh, before: box.children.indexOf(st.companion) === box.children.indexOf(st.mesh) - 1 };
        settings.set("general.lightBlend", 0);
        Hooks.callAll("lightingRefresh");
        expect(on).toEqual({ target: true, before: true });
        expect(box.children).not.toContain(st.companion);
      });
      test("when Bounce's lit test fails, Foundry's answer stands and the failure is reported once", () => {
        const eg = new foundry.canvas.groups.EffectsCanvasGroup(), grid = st.grid;
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        st.grid = { cell: grid.cell, w: grid.w, h: grid.h };
        try {
          expect(eg.testInsideLight({ x: 10, y: 10 }, 0)).toBe(false);
          expect(eg.testInsideLight({ x: 10, y: 10 }, 0)).toBe(false);
          expect(error.mock.calls.map(c => String(c[0]))).toEqual(["penumbra | Bounce couldn't say whether a token stands in its light; Foundry's answer stands"]);
        } finally { st.grid = grid; error.mockRestore(); }
      });
    });
    test("Bounce switched off: its meshes go; on again, they come back", async () => {
      await game.settings.set("penumbra", "bounce.enabled", false);
      api.refresh();
      const off = { mesh: st.mesh, see: st.see, drawn: box.children.length, seen: seeBox.children.length };
      await game.settings.set("penumbra", "bounce.enabled", true);
      api.refresh();
      expect(off).toEqual({ mesh: null, see: null, drawn: 0, seen: 0 });
      expect(box.children).toContain(st.mesh);
    });
    test("canvas tear-down clears the plan and the meshes", () => {
      Hooks.callAll("canvasTearDown", canvas);
      const after = { areas: st.areas, mesh: st.mesh, drawn: box.children.length };
      delete canvas.visibility; delete canvas.masks; delete canvas.scene.walls;
      expect(after).toEqual({ areas: null, mesh: null, drawn: 0 });
    });
  });
});

// 0.52.0: Shadow Tint. A light's tint (through Soft Shadows' config: here a stand-in reading its flag) fills, look
// only, where it reaches: the directional light's areas, the lamp within its radius round walls. Not lit for the rules.
describe("shadow tint", () => {
  let st, withdrawMasks;
  beforeAll(async () => {
    st = bounce._simple.simpleState;
    const box = { children: [], addChild(m) { if (m.parent) m.parent.removeChild(m); this.children.push(m); m.parent = this; return m; }, removeChild(m) { this.children = this.children.filter(c => c !== m); m.parent = null; } };
    canvas.effects.illumination = { lights: box };
    canvas.scene.walls = walls().map((w, i) => ({ id: `w${i}`, door: w.kind === "door" || w.kind === "open" ? 1 : 0, c: [w.ax, w.ay, w.bx, w.by] }));
    withdrawMasks = provideMaskService({ isSoft: () => false, bulbOf: () => null, litTest: () => null, maskOf: () => null, onMaskDrawn: () => () => {}, shadowTintOf: src => src?.object?.document?.flags?.penumbra?.shadows?.tint ?? "" });
    lampDoc.flags.penumbra.bounce = { on: false };
    lampDoc.flags.penumbra.shadows = { tint: "#336699" };
    canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
    api.refresh();
  });
  afterAll(async () => {
    withdrawMasks();
    delete canvas.effects.illumination; delete canvas.scene.walls;
  });
  test("shadow tint: a lamp (Bounce off for it) fills where it reaches, its colour as lift and hue, within its radius", () => {
    const lampTint = st.entries.filter(e => e.light === "tint.AmbientLight.lamp");
    expect(lampTint.length).toBeGreaterThanOrEqual(1);
    for (const e of lampTint) {
      expect(e.isTint).toBeTruthy();
      expect(e.dim).toBeFalsy();
      expect(Math.abs(e.lift - 0.6)).toBeLessThan(1e-9);
      expect(e.tint[2]).toBe(1);
      expect(e.nearMap).toBeTruthy();
    }
    expect(st.nearMaps.has("tint.AmbientLight.lamp")).toBe(true);
  });
  test("shadow tint: look only (not lit for the rules)", () => {
    const lampTint = st.entries.filter(e => e.light === "tint.AmbientLight.lamp");
    const m = st.nearMaps.get("tint.AmbientLight.lamp"), x = lamp.lightSource.data.x, y = lamp.lightSource.data.y;
    expect(m.at(x, y) === 1 && !bounce._simple.simpleLitAt(x + 1, y + 1) || st.entries.some(e => !e.isTint && e.dim && e.area === lampTint[0].area)).toBe(true);
  });
  test("shadow tint: a directional light's in every area it lands in, flat", () => {
    dirDoc.flags.penumbra.shadows = { tint: "#202020" };
    api.refresh();
    const dirTint = st.entries.filter(e => e.light === "tint.AmbientLight.dir");
    expect(dirTint.length).toBeGreaterThan(0);
    for (const e of dirTint) {
      expect(e.near).toBe(0);
      expect(Math.abs(e.lift - 0x20 / 255)).toBeLessThan(1e-9);
    }
  });
  test("shadow tint: a lamp's tint starts from the ground its mask counts as lit, so it stops at an edge Foundry's sweep left out", () => {
    const { x, y } = lamp.lightSource.data, keepEdges = Object.getOwnPropertyDescriptor(canvas, "edges");
    // A door module's shut panel: it cuts the reach, and the lamp's hard shape runs through it.
    const panel = { id: "panel", type: "wall", a: { x: x + 75, y: 0 }, b: { x: x + 75, y: H }, light: 20, move: 20 };
    const answers = { isSoft: () => true, bulbOf: () => null, maskOf: () => null, onMaskDrawn: () => () => {}, shadowTintOf: src => src?.object?.document?.flags?.penumbra?.shadows?.tint ?? "" };
    const tintAt = () => { api.refresh(); return st.nearMaps.get("tint.AmbientLight.lamp").at(x + 150, y); };
    Object.defineProperty(canvas, "edges", { configurable: true, get() { return edges().set(panel.id, panel); } });
    let unmasked, masked;
    try {
      unmasked = tintAt();
      withdrawMasks();
      withdrawMasks = provideMaskService({ ...answers, litTest: () => px => (px > x + 75 ? 0 : 1) });
      masked = tintAt();
    } finally {
      Object.defineProperty(canvas, "edges", keepEdges);
      withdrawMasks();
      withdrawMasks = provideMaskService({ ...answers, isSoft: () => false, litTest: () => null });
      api.refresh();
    }
    expect(unmasked, "with no mask the hard shape is the lit ground").toBe(1);
    expect(masked, "behind the panel").toBe(0);
  });
  test("shadow tint: gone when cleared", () => {
    delete dirDoc.flags.penumbra.shadows; delete lampDoc.flags.penumbra.shadows;
    api.refresh();
    expect(st.entries.some(e => e.isTint)).toBe(false);
  });
});

// 0.51.5: an open door's own edge (v14 keeps it, senses and all) isn't a wall; a shut one is; Slow Doors' doorway edges always are.
test("an open door's edge is no wall (found by its id 'wall.<id>'); shut doors, walls and Slow Doors' doorway edges are", () => {
  const keepWalls = canvas.scene.walls;
  const docs = { D1: { door: 1, ds: 1 }, D2: { door: 1, ds: 0 }, W1: { door: 0, ds: 0 } };
  canvas.scene.walls = { get: id => docs[id] };
  const e = id => ({ id: `wall.${id}`, a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, light: 20 });
  let open, shut, wall, slow;
  try {
    open = isOpenDoor(e("D1"));
    shut = isOpenDoor(e("D2"));
    wall = isOpenDoor(e("W1"));
    slow = isOpenDoor({ ...e("D1"), heightBounds: { bottom: 0, top: 8 } });
  } finally {
    canvas.scene.walls = keepWalls;
  }
  expect(open).toBeTruthy();
  expect(shut).toBeFalsy();
  expect(wall).toBeFalsy();
  expect(slow).toBeFalsy();
});

test("no deprecated CONST.WALL_SENSE_TYPES reads", () => {
  expect(deprecatedReads).toBe(0);
});
