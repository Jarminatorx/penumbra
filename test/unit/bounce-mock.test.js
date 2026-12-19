// scripts/bounce.js on the Bounce test scene. Stand-ins: light sources (initialize → _createShapes → a circle), the
// movement sweep (ray casting), the directional light's lit area (Directional's own parallelLitPolygon), hooks and settings.
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { L, sceneWalls, raySweep } from "../bounce-scene.mjs";
import * as geo from "../../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../../scripts/directional-geometry.js";
import { softHooks, installSettingsPreview, lightBlend } from "../../scripts/shared.js";

vi.setConfig({ testTimeout: 20000, hookTimeout: 20000 });

const require = createRequire(import.meta.url);
globalThis.ClipperLib = require("clipper-lib");

const wait = ms => new Promise(r => setTimeout(r, ms));

const hooks = {};
globalThis.Hooks = {
  on: (k, f) => (hooks[k] ??= []).push(f), once: (k, f) => (hooks[k] ??= []).push(f),
  call: (k, ...a) => { for (const f of hooks[k] ?? []) f(...a); return true; },
  callAll: (k, ...a) => { for (const f of hooks[k] ?? []) f(...a); return true; }
};
// Foundry's own performance mode (core.performanceMode), which Quality "auto" follows.
const settings = new Map([["performanceMode", 1]]), registered = {};
globalThis.game = {
  settings: {
    register: (m, k, cfg) => { registered[k] = cfg; settings.set(k, cfg.default); },
    get: (m, k) => settings.get(k), set: async (m, k, v) => settings.set(k, v),
    settings: { get: key => registered[key.replace(/^penumbra\./, "")] }
  },
  i18n: { localize: k => k }, user: { isGM: true }
};
// v14: EDGE_SENSE_TYPES (WALL_SENSE_TYPES is a deprecated alias that warns when read).
const CONST_ = {
  EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20 }, WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
  WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 }
};
let deprecatedReads = 0;
Object.defineProperty(CONST_, "WALL_SENSE_TYPES", { get() { deprecatedReads++; return CONST_.EDGE_SENSE_TYPES; } });
globalThis.CONST = CONST_;

class PointLightSource {
  constructor({ sourceId } = {}) { this.sourceId = sourceId; this.layers = {}; }
  static get _layers() { return {}; }
  initialize(data) {
    this.data = { ...data }; this.x = data.x; this.y = data.y; this.radius = data.dim;
    this._createShapes();
    const shaders = this._configureShaders();
    for (const [k, S] of Object.entries(shaders)) this.layers[k] = { shader: { uniforms: { ...S.defaultUniforms }, constructor: S } };
    for (const l of Object.values(this.layers)) this._updateCommonUniforms(l.shader);
    return this;
  }
  _createShapes() {
    const pts = [];
    for (let i = 0; i < 64; i++) { const t = 2 * Math.PI * i / 64; pts.push(this.x + this.radius * Math.cos(t), this.y + this.radius * Math.sin(t)); }
    this.shape = { points: pts, getBounds: () => null };
  }
  _configureShaders() { return { illumination: Illum, coloration: Illum, background: Illum }; }
  _updateCommonUniforms() {}
  _drawMesh() { return null; }
  add() { canvas.effects.lightSources.set(this.sourceId, this); }
  destroy() { canvas.effects.lightSources.delete(this.sourceId); this.destroyed = true; }
}
class Illum { static _createFragmentShader() { return "uniform float x;\nvoid main() {\n  gl_FragColor = vec4(1.0);\n}\n"; } static get defaultUniforms() { return { x: 0 }; } }

// PIXI: just enough for the baked form texture.
globalThis.PIXI = {
  Texture: { WHITE: { id: "white" }, fromBuffer: (data, width, height, opts) => ({ data, width, height, opts, baseTexture: {}, destroy() { this.destroyed = true; this.baseTexture.destroyed = true; } }) },
  SCALE_MODES: { LINEAR: 1 }, WRAP_MODES: { CLAMP: 33071 }
};

class AmbientLight { initializeLightSource() { this.inits = (this.inits ?? 0) + 1; } }
globalThis.foundry = {
  canvas: { sources: { PointLightSource }, placeables: { AmbientLight }, groups: { EffectsCanvasGroup: class { testInsideLight() { return false; } } } },
  utils: { hasProperty: (o, p) => p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o) !== undefined }
};

// The scene: walls (as the macro builds them), the directional light's lit area, the movement sweep.
const g = L.grid.size, W = L.squares[0] * g, H = L.squares[1] * g;
let doorOpen = true;
const walls = () => sceneWalls(L, { doorOpen });
// As Foundry's canvas.edges: senses per edge (open doors pass everything; windows pass light and sight).
const edges = () => new Map(walls().map((w, i) => [`w${i}`, {
  id: `w${i}`, type: "wall", a: { x: w.ax, y: w.ay }, b: { x: w.bx, y: w.by },
  light: w.kind === "window" || w.kind === "open" ? 0 : 20, move: w.kind === "open" ? 0 : 20, _top: w.top,
  object: { document: { door: w.kind === "door" || w.kind === "open" ? 1 : 0 } }
}]));
// Soft Shadows' wall bounds (Wall Profile's): room walls 1000 ft, courtyard 10 ft.
softHooks.wallBounds = edge => (edge.heightBounds ? { bottom: edge.heightBounds.bottom, top: edge.heightBounds.top ?? Infinity } : { bottom: 0, top: edge._top });
const rot = L.directional.rotation * Math.PI / 180;
const travel = { x: -Math.sin(rot), y: Math.cos(rot) };
const toLight = Math.atan2(-travel.y, -travel.x) * 180 / Math.PI;

const dirDoc = { id: "dir", documentName: "AmbientLight", hidden: false, config: { color: "#fff2d0" }, flags: { penumbra: { directional: { altitude: 35 }, bounce: { on: true, strength: 1 } } } };
const dirLight = Object.assign(new AmbientLight(), { id: "dir", document: dirDoc, isPreview: false, _penumbraDir: { toLight, altitude: L.directional.altitude } });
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
  app: { ticker: { add() {}, remove() {} } },
  effects: { lightSources: new Map([["AmbientLight.dir", dirLight.lightSource]]) },
  perception: { update: () => { perception++; } }
};
globalThis.CONFIG = {
  Canvas: { polygonBackends: {
    move: { create: (o, cfg) => ({ points: raySweep(o, walls().filter(w => w.kind !== "open"), cfg.radius, 720) }) },
    light: { create: (o, cfg) => ({ points: raySweep(o, lightWalls(), cfg.radius, 720) }) }
  } }
};

// Scene#background is a deprecated shim in v14 (it warns): Bounce must never read it.
let sceneBackgroundReads = 0;
Object.defineProperty(canvas.scene, "background", { get() { sceneBackgroundReads++; return { src: null }; } });

const ours = () => [...canvas.effects.lightSources.values()].filter(s => String(s.sourceId).startsWith("penumbra.bounce."));
const inBox = (pts, room) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < room.length; i += 2) { x0 = Math.min(x0, room[i]); x1 = Math.max(x1, room[i]); y0 = Math.min(y0, room[i + 1]); y1 = Math.max(y1, room[i + 1]); }
  for (let i = 0; i < pts.length; i += 2) if (pts[i] < x0 - 1 || pts[i] > x1 + 1 || pts[i + 1] < y0 - 1 || pts[i + 1] > y1 + 1) return false;
  return true;
};

let bounce, api, d, enabledAtRegister;

beforeAll(async () => {
  bounce = await import("../../scripts/bounce.js");
  bounce.registerSettings();
  // init() / ready() change this setting (no reload once started), so read it as registered.
  enabledAtRegister = { ...registered["bounce.enabled"] };
  // Outdoor bounce off for the counts below (its own checks at the end).
  settings.set("bounce.outdoor", false);
  // Bounce method: the light field by default (0.33); the checks below are the room planner's (test/render/bounce-field.test.js
  // covers the field on the GPU; its wiring is checked at the end).
  settings.set("bounce.method", "rooms");
  bounce.init();
  api = bounce.ready();
});

describe("settings", () => {
  test("world master toggle, on by default, reloads", () => {
    const s = enabledAtRegister;
    expect(s.default).toBe(true);
    expect(s.scope).toBe("world");
    expect(s.requiresReload).toBeTruthy();
  });
  test("Outdoor bounce: a world setting, on by default", () => {
    expect(registered["bounce.outdoor"].default).toBe(true);
    expect(registered["bounce.outdoor"].scope).toBe("world");
  });
  test("Bounce method: a world setting, the light field by default, rooms kept", () => {
    const s = registered["bounce.method"];
    expect(s.default).toBe("field");
    expect(s.scope).toBe("world");
    expect(s.choices).toHaveProperty("rooms");
  });
});

describe("shader patch", () => {
  test("shader: output scaled by bounceLift at the end of main(), then dithered", () => {
    const frag = api._test.injectLift("uniform float x;\nvoid main() {\n  if (x > 0.0) { gl_FragColor = vec4(x); }\n  gl_FragColor = vec4(1.0);\n}\n");
    expect(frag).toContain("uniform float bounceLift;");
    expect(frag).toMatch(/gl_FragColor \*= bounceLift;\n  gl_FragColor.rgb = max\(gl_FragColor.rgb \+ bounceDither\(\)[^\n]*\n}\n$/);
  });
  test("shader: unknown output left alone", () => {
    expect(api._test.injectLift("void main() { fragColor = vec4(1.0); }")).toBeNull();
  });
  test("bounce colour follows Color Intensity", () => {
    // 0.50.27: Color Intensity 0 is white light, 0.5 and up the full colour.
    const c0 = api._test.colorOf({ config: { color: "#00ff00", alpha: 0 } }), c5 = api._test.colorOf({ config: { color: "#00ff00", alpha: 0.5 } }), c2 = api._test.colorOf({ config: { color: "#00ff00", alpha: 0.25 } });
    for (const v of c0) expect(v).toBe(1);
    expect(c5[0]).toBe(0);
    expect(c5[1]).toBe(1);
    expect(Math.abs(c2[0] - 0.5)).toBeLessThan(1e-9);
  });
  const withUv = () => api._test.injectLift("varying vec2 vUvs;\nvoid main() {\n  gl_FragColor = vec4(vUvs, 0.0, 1.0);\n}\n");
  test("shader: lift × the baked form (one texture read), a halo near the light patch (from its mask)", () => {
    const frag = withUv();
    expect(frag).toContain("gl_FragColor *= bounceFactor(vUvs);");
    expect(frag).toContain("texture2D(bounceFormTex, uv)");
    expect(frag).toContain("texture2D(bounceLightMask");
    expect(frag).toContain("bounceNearLit");
  });
  test("shader: no loops over walls or patches; the halo reads the mask 8 times", () => {
    const frag = withUv();
    expect(frag).not.toMatch(/for \(int/);
    expect(frag).not.toContain("bounceWalls");
    expect(frag.match(/bounceLitAt\(uv/g)).toHaveLength(8);
  });
  test("shader: GLSL 3 samples with texture()", () => {
    expect(api._test.injectLift("#version 300 es\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }")).toContain("texture(bounceFormTex");
  });
  test("shader: GLSL 3 output", () => {
    expect(api._test.injectLift("out vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }")).toContain("fragColor *= bounceLift;");
  });
});

describe("built on canvasReady", () => {
  let srcs;
  const drawn = s => geo.drawnShare(s._penumbraBounce.lift, s._penumbraBounce.cap);
  beforeAll(async () => {
    Hooks.callAll("canvasReady", canvas);
    await wait(400);
    srcs = ours();
  });
  // A, B, D, E: the shade either side of the directional light strip; F (courtyard): its shaded band; C: all light, nothing to lift.
  test("light not softened: one bounce light per shaded part of each lit area", () => {
    expect(srcs).toHaveLength(9);
  });
  test("ids: penumbra.bounce.part.<light>.<n>", () => {
    for (const s of srcs) expect(s.sourceId).toMatch(/^penumbra\.bounce\.part\.AmbientLight\.dir\./);
  });
  test("lighting and vision refreshed", () => {
    expect(perception).toBeGreaterThan(0);
  });
  test("the directional light's bounce: capped at the bright share of full light", () => {
    for (const s of srcs) expect(s._penumbraBounce.cap).toBe(geo.FORM.capBright);
  });
  test("brightness: bounceLift = drawnShare(lift, cap), never past DRAWN_MAX", () => {
    for (const s of srcs) {
      const v = s.layers.illumination.shader.uniforms.bounceLift;
      expect(Math.abs(v - drawn(s))).toBeLessThan(1e-9);
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(geo.DRAWN_MAX);
    }
  });
  test("colour: the drawn lift at the light's own colour intensity (no boost: it washed rooms out)", () => {
    for (const s of srcs) {
      expect(Math.abs(s.layers.coloration.shader.uniforms.bounceLift - drawn(s) * s._penumbraBounce.alpha)).toBeLessThan(1e-9);
      expect(s._penumbraBounce.alpha).toBe(0.5);
    }
  });
  test("the shader caps the form (the cap, or a touch above the drawn lift; never past DRAWN_MAX)", () => {
    for (const s of srcs) {
      const u = s.layers.illumination.shader.uniforms;
      expect(u.bounceCap).toBeGreaterThanOrEqual(geo.FORM.capBright);
      expect(u.bounceCap).toBeLessThanOrEqual(geo.DRAWN_MAX);
    }
  });
  test("flat light, no wall sweep (diffuse: it fills its area)", () => {
    for (const s of srcs) {
      expect(s.data.attenuation).toBe(0);
      expect(s.data.walls).toBe(false);
      expect(s.data.dim).toBeGreaterThan(0);
    }
  });
  test("counts as dim light by default (game rules)", () => {
    for (const s of srcs) {
      expect(s.data.bright).toBe(0);
      expect(s._penumbraDim).toBe(true);
    }
  });
  test("each bounce light's shape is clipped to its shaded part", () => {
    for (const s of srcs) expect(inBox(s.shape.points, s._penumbraBounce.piece)).toBe(true);
  });
  test("each bounce light knows the lights it bounces", () => {
    for (const s of srcs) {
      expect(s._penumbraBounce.feeds).toHaveLength(1);
      expect(s._penumbraBounce.feeds[0]).toBe(dirLight.lightSource);
    }
  });
  test("no Soft Shadows mask of its own (walls moving cost it nothing)", () => {
    for (const s of srcs) {
      expect(typeof s._penumbraSoftSpec).not.toBe("function");
      expect(s.constructor.penumbraFinishesShapes).toBeFalsy();
    }
  });
  test("no floor image: tinted with the light's colour", () => {
    expect(srcs[0].data.color).toBe(0xfff2d0);
  });

  describe("dragging and previews", () => {
    test("a re-initialized light that didn't move: plans again, keeps its shaded parts (same shapes)", async () => {
      const before = srcs[0];
      dirLight.initializeLightSource(); dirLight.initializeLightSource(); dirLight.initializeLightSource();
      await wait(400);
      expect(before.destroyed).toBeFalsy();
      expect(ours()).toHaveLength(9);
      expect(ours()).toContain(before);
    });
    test("while the directional light is dragged, bounce stays (from its copy)", async () => {
      const copy = Object.assign(new AmbientLight(), { id: "dir", document: dirDoc, isPreview: true, _penumbraDir: { toLight, altitude: L.directional.altitude } });
      copy.lightSource = { sourceId: "AmbientLight.dir.preview", object: copy, active: true, data: {} };
      dirLight._penumbraDir = null;   // as while core hides it
      canvas.effects.lightSources.set(copy.lightSource.sourceId, copy.lightSource);
      copy.initializeLightSource();
      await wait(400);
      const n = ours().length;
      canvas.effects.lightSources.delete(copy.lightSource.sourceId);
      dirLight._penumbraDir = { toLight, altitude: L.directional.altitude };
      expect(n).toBe(9);
    });
    test("a preview with Bounce off: its bounce goes at once (the light itself doesn't count meanwhile)", () => {
      // A preview that says Bounce off (the sheet's live preview, a drag) wins over the light it previews.
      const offDoc = { ...dirDoc, flags: { penumbra: { directional: { altitude: 35 }, bounce: { mode: "off" } } } };
      const prev = Object.assign(new AmbientLight(), { id: "dir", document: offDoc, isPreview: true, _penumbraDir: { toLight, altitude: L.directional.altitude } });
      prev.lightSource = { sourceId: "AmbientLight.dir.preview", object: prev, active: true, data: {} };
      canvas.effects.lightSources.set(prev.lightSource.sourceId, prev.lightSource);
      api.refresh();
      const n = ours().length;
      canvas.effects.lightSources.delete(prev.lightSource.sourceId);
      api.refresh();
      expect(n).toBe(0);
    });
  });

  describe("brightness", () => {
    // The light's Brightness (Luminosity): bounce in proportion (0.5, the default, as is); none at 0.
    const sorted = () => ours().map(s => s._penumbraBounce.lift).sort((a, b) => a - b);
    let lift0, keepConfig;
    beforeAll(() => { lift0 = sorted(); keepConfig = dirDoc.config; });
    test("Brightness 0.25: half the bounce", () => {
      dirDoc.config = { ...(keepConfig ?? {}), luminosity: 0.25 };
      api.refresh();
      const half = sorted();
      expect(half).toHaveLength(lift0.length);
      half.forEach((v, i) => expect(Math.abs(v - lift0[i] * 0.5), `lift ${i}`).toBeLessThan(1e-9));
    });
    test("Brightness 0: no bounce", () => {
      dirDoc.config = { ...(keepConfig ?? {}), luminosity: 0 };
      api.refresh();
      expect(ours()).toHaveLength(0);
    });
    test("back to its Brightness: the bounce comes back", () => {
      dirDoc.config = keepConfig;
      api.refresh();
      expect(ours()).toHaveLength(lift0.length);
    });
    test("Brightness at 0.5 = 0.3: 0.3 of the bounce", () => {
      // 0.50.11: a light shown at 0.3 bounces 0.3 as much (the fill never outshines it).
      const was = settings.get("general.brightnessAt");
      settings.set("general.brightnessAt", 0.3);
      api.refresh();
      const dim = sorted();
      settings.set("general.brightnessAt", was);
      api.refresh();
      expect(dim).toHaveLength(lift0.length);
      dim.forEach((v, i) => expect(Math.abs(v - lift0[i] * 0.3), `lift ${i}`).toBeLessThan(1e-6));
    });
  });

  test("bounce lights stop at the scene's edge (never into the padding)", () => {
    for (const s of ours()) {
      for (let i = 0; i < s.shape.points.length; i += 2) {
        const x = s.shape.points[i], y = s.shape.points[i + 1];
        expect(x).toBeGreaterThanOrEqual(-0.5);
        expect(y).toBeGreaterThanOrEqual(-0.5);
        expect(x).toBeLessThanOrEqual(W + 0.5);
        expect(y).toBeLessThanOrEqual(H + 0.5);
      }
    }
  });

  test("closing the door rebuilds: room E alone lifts a bit more", async () => {
    // Close E's door: a smaller room, a little more lift there.
    const eLift = () => ours().map(s => s._penumbraBounce).find(b => b.origin.x > 50 * g && b.origin.x < 56 * g).lift;
    const open = eLift();
    doorOpen = false;
    Hooks.callAll("updateWall", {}, { ds: 0 });
    await wait(700);
    const closed = eLift();
    doorOpen = true;
    expect(closed).toBeGreaterThan(open);
  });

  describe("walls moving", () => {
    // Slow Doors' hook: while a door slides the bounce lights stay as they are (no rebuild every frame);
    // once the walls have been still for a moment, the areas are worked out again.
    let slidBefore, regionsObj;
    test("a door sliding: the same bounce lights and areas while it moves (no rebuild every frame)", async () => {
      slidBefore = new Set(ours());
      regionsObj = api._test.state.regions;
      for (let i = 0; i < 6; i++) { Hooks.callAll("slowDoors.edgesChanged"); await wait(60); }
      expect(ours()).toHaveLength(slidBefore.size);
      for (const s of ours()) expect(slidBefore.has(s)).toBe(true);
      expect(api._test.state.regions).toBe(regionsObj);
    });
    test("…and the areas are worked out again once the walls are still", async () => {
      await wait(700);
      expect(api._test.state.regions).not.toBe(regionsObj);
    });
    test("…replacing only the lights of the areas the door changed", () => {
      const keptN = ours().filter(s => slidBefore.has(s)).length;
      expect(keptN).toBeGreaterThan(0);
      expect(keptN).toBeLessThan(slidBefore.size);
    });

    // Any module moving edges in place (no hook): Soft Shadows notices the edge moving, and bounce waits the same way.
    let movedAt, regionsObj2;
    test("edges moving (seen by Soft Shadows): no planning while they move", async () => {
      movedAt = performance.now();
      softHooks.edgesMovedAt = () => movedAt;
      regionsObj2 = api._test.state.regions;
      for (let i = 0; i < 6; i++) { movedAt = performance.now(); dirLight.initializeLightSource(); await wait(60); }
      expect(api._test.state.regions).toBe(regionsObj2);
    });
    test("…planned again once they've been still for a moment", async () => {
      await wait(700);
      const regions = api._test.state.regions;
      softHooks.edgesMovedAt = null;
      expect(regions).not.toBe(regionsObj2);
    });
  });

  describe("light flags", () => {
    test("Bounce unticked: its lights are gone", async () => {
      dirDoc.flags.penumbra.bounce.on = false;
      Hooks.callAll("updateAmbientLight", dirDoc, { flags: { penumbra: { bounce: { on: false } } } });
      await wait(400);
      const n = ours().length;
      dirDoc.flags.penumbra.bounce.on = true;
      expect(n).toBe(0);
    });
    test("api.refresh() builds at once", () => {
      api.refresh();
      expect(ours()).toHaveLength(9);
    });
    test("diagnose: lights, areas with lift and light share", () => {
      d = api.diagnose();
      expect(d.lights).toHaveLength(1);
      expect(d.lights[0].areas).toBe(6);
      expect(d.areas).toHaveLength(9);
      for (const r of d.areas) {
        expect(r.lift).toBeGreaterThan(0);
        expect(r.litShare).toBeGreaterThan(0);
      }
    });
    // A light's own look counts whenever given (0.24.0: no Customize box); a light saved with Customize unticked ignores it.
    test("a light's own toe saved under an unticked Customize (before 0.24.0): ignored (the scene's / world's look)", () => {
      dirDoc.flags.penumbra.bounce.toe = 0.9;
      dirDoc.flags.penumbra.bounce.override = false;
      api.refresh();
      expect(ours().some(s => s._penumbraBounce.lift < 0.9)).toBe(true);
    });
    test("a light's own Lift applies (each bounce at least that, scaled by how much of its area is lit up to TOE_FULL, and by how enclosed it is)", () => {
      delete dirDoc.flags.penumbra.bounce.override;
      api.refresh();
      for (const s of ours()) {
        const b = s._penumbraBounce;
        expect(b.lift).toBeGreaterThanOrEqual((b.weight ?? 1) * 0.9 * Math.min(1, b.litArea / (geo.TOE_FULL * b.roomArea)) - 1e-9);
      }
      expect(ours().some(s => s._penumbraBounce.lift >= 0.9 * (s._penumbraBounce.weight ?? 1))).toBe(true);
    });
    test("a value a light doesn't set comes from the world's default", () => {
      dirDoc.flags.penumbra.bounce.toe = null;   // back to the scene's / world's
      expect(bounce.bounceFlags(dirDoc).toe).toBe(geo.DEFAULTS.toe);
    });
  });

  describe("world → scene → light", () => {
    // Which kinds bounce, and the look.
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
    test("scene: kinds switched on / off in this scene", () => {
      canvas.scene.flags = { penumbra: { bounce: { point: "off", directional: "off", strength: 0.4, toe: "" } } };
      expect(bounce.bounceFlags(plainLamp).on).toBe(false);
      expect(bounce.bounceFlags(plainDir).on).toBe(false);
    });
    test("scene look: a value it sets wins, a blank one is the world's", () => {
      expect(bounce.bounceFlags(plainLamp).strength).toBe(0.4);
      expect(bounce.bounceFlags(plainLamp).toe).toBe(geo.DEFAULTS.toe);
    });
    test("world look: used where the scene is blank", async () => {
      await game.settings.set("penumbra", "bounce.toe", 0.2);
      const toe = bounce.bounceFlags(plainLamp).toe;
      await game.settings.set("penumbra", "bounce.toe", geo.DEFAULTS.toe);
      canvas.scene.flags = {};
      expect(toe).toBe(0.2);
    });
  });

  // Form: baked once per bounce light into a small texture over its bounding square (walls darker, glow near the patch).
  describe("form", () => {
    let src, tex;
    beforeAll(() => { src = ours()[0]; tex = src.layers.illumination.shader.uniforms.bounceFormTex; });
    test("form: a small smoothed texture", () => {
      expect(tex.data).toBeInstanceOf(Uint8Array);
      expect(tex.width).toBeGreaterThanOrEqual(16);
      expect(tex.width).toBeLessThanOrEqual(128);
      expect(tex.height).toBe(tex.width);
      expect(tex.opts.scaleMode).toBe(1);
    });
    test("form: one texture per bounce light, every layer reads it", () => {
      for (const s of ours()) expect(s.layers.coloration.shader.uniforms.bounceFormTex).toBe(s.layers.illumination.shader.uniforms.bounceFormTex);
    });
    test("form: shaded by walls and patches, not flat", () => {
      let lo = 255, hi = 0;
      for (let i = 0; i < tex.data.length; i += 4) { lo = Math.min(lo, tex.data[i]); hi = Math.max(hi, tex.data[i]); }
      expect(hi - lo).toBeGreaterThan(20);
    });
    test("form: baked once, kept while the area and patches stay the same", () => {
      src._penumbraBounce = { ...src._penumbraBounce };   // same plan: same key
      api._test.followMasks();
      expect(src.layers.illumination.shader.uniforms.bounceFormTex).toBe(tex);
      expect(tex.destroyed).toBeFalsy();
    });
  });

  // The directional light softened (its mask available): one bounce light per area, the whole area, fading by the directional light's mask.
  describe("directional light softened", () => {
    const dirMask = { texture: { id: "dirMaskTex" }, rect: new Float32Array([0, 0, W, H]) };
    let faded, u, r0, x0, y0;
    beforeAll(() => {
      softHooks.maskOf = src => (src === dirLight.lightSource ? dirMask : null);
      api.refresh();
      faded = ours();
      u = faded[0].layers.coloration.shader.uniforms;
      r0 = faded[0].radius; x0 = faded[0].data.x - r0; y0 = faded[0].data.y - r0;
    });
    test("light softened: one bounce light per lit area that has shade (A, B, D, E, F)", () => {
      expect(faded).toHaveLength(5);
    });
    test("a halo round the light patch in the brightness (from the directional light's mask), not the colour", () => {
      for (const s of faded) {
        expect(s.layers.illumination.shader.uniforms.bounceHalo).toBeGreaterThan(0);
        expect(s.layers.coloration.shader.uniforms.bounceHalo).toBe(0);
        expect(s.layers.illumination.shader.uniforms.bounceHaloR).toBeGreaterThan(0);
      }
    });
    test("the background layer (brightest light wins, like the brightness): its full lift and the halo", () => {
      for (const s of faded) {
        const b = s.layers.background.shader.uniforms, i = s.layers.illumination.shader.uniforms;
        expect(b.bounceLift).toBe(i.bounceLift);
        expect(b.bounceHalo).toBe(i.bounceHalo);
      }
    });
    test("the directional light's mask and its rect (in the bounce light's own uvs) reach the shaders (for the halo)", () => {
      expect(u.bounceLightMask).toBe(dirMask.texture);
      expect(Math.abs(u.bounceLightRect[0] - (0 - x0) / (2 * r0))).toBeLessThan(1e-6);
      expect(Math.abs(u.bounceLightRect[2] - W / (2 * r0))).toBeLessThan(1e-6);
    });
    test("each covers its whole area", () => {
      for (const s of faded) expect(inBox(s.shape.points, s._penumbraBounce.room)).toBe(true);
    });
    test("another light's mask redrawn: the halo left alone", () => {
      dirMask.rect = new Float32Array([100, 0, W, H]);
      softHooks.onMaskDrawn({ other: true });
      expect(Math.abs(u.bounceLightRect[0] - (0 - x0) / (2 * r0))).toBeLessThan(1e-6);
    });
    test("follows the directional light's mask when Soft Shadows redraws it (not every frame)", () => {
      softHooks.onMaskDrawn(dirLight.lightSource);
      expect(Math.abs(u.bounceLightRect[0] - (100 - x0) / (2 * r0))).toBeLessThan(1e-6);
    });
    test("Quality 1–2: no halo (it reads the mask 8 times a pixel)", async () => {
      await game.settings.set("penumbra", "general.quality", 2);
      api._test.followMasks();
      const halos = faded.map(s => s.layers.illumination.shader.uniforms.bounceHalo);
      await game.settings.set("penumbra", "general.quality", "auto");
      api._test.followMasks();
      for (const h of halos) expect(h).toBe(0);
    });
    test("same areas: the same bounce lights are kept (no new sweeps or shadows), only their numbers change", async () => {
      // The directional light moving a little (same areas): the same bounce lights, new numbers only.
      const kept = new Set(faded);
      dirLight.initializeLightSource();
      await wait(400);
      expect(ours()).toHaveLength(5);
      for (const s of ours()) expect(kept.has(s)).toBe(true);
    });
  });

  // A lamp in room A, Bounce on: merged with the directional light's bounce there into ONE light.
  describe("a lamp", () => {
    const roomA = () => ours().find(s => s._penumbraBounce.origin.x < 10 * g);
    let aDir, a1;
    beforeAll(async () => {
      aDir = roomA()._penumbraBounce.lift;
      lampDoc.flags.penumbra.bounce.on = true;
      canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
      Hooks.callAll("updateAmbientLight", lampDoc, { flags: { penumbra: { bounce: { on: true } } } });
      await wait(400);
      a1 = roomA();
    });
    test("a lamp in a lit room: one bounce light there, fed by both", () => {
      expect(ours()).toHaveLength(5);
      expect(a1._penumbraBounce.emitters).toHaveLength(2);
      expect(a1._penumbraBounce.emitters).toContain("AmbientLight.lamp");
    });
    test("more light in the room: more lift, same bounce light", () => {
      expect(a1._penumbraBounce.lift).toBeGreaterThan(aDir);
      expect(ours()).toContain(a1);
    });
    test("the lamp's warm colour mixes into the tint", () => {
      const tint = a1.layers.illumination.shader.uniforms.bounceTint;
      expect(tint[2]).toBeLessThan(tint[0]);
    });
    test("a lamp moving inside its room: the same bounce light (numbers only)", async () => {
      lampAt(3.5 * g, 5.5 * g);
      canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
      lamp.initializeLightSource();
      await wait(400);
      expect(roomA()).toBe(a1);
    });
    test("the lamp alone lifts its room", () => {
      // Only the lamp (no light bounce): the room still lifts, from the lamp alone.
      dirDoc.flags.penumbra.bounce.on = false;
      api.refresh();
      const lit = ours();
      dirDoc.flags.penumbra.bounce.on = true;
      expect(lit).toHaveLength(1);
      expect(lit[0]._penumbraBounce.emitters.join()).toBe("AmbientLight.lamp");
    });
  });

  // Token lights: when the world says so, with the world's defaults; a torch-bearer in room B.
  describe("token lights", () => {
    const tokDoc = { id: "tok", documentName: "Token", hidden: false, light: { dim: 6, bright: 3, color: "#ff8800" } };
    const tok = { document: tokDoc, isPreview: false };
    const torchAt = (x, y) => ({ sourceId: "Token.tok", object: tok, active: true, data: { x, y, bright: 60, dim: 120 }, shape: { points: raySweep({ x, y }, lightWalls(), 120, 360) } });
    const torchLight = () => ours().find(s => s._penumbraBounce.emitters.includes("Token.tok"));
    let b1;
    test("token lights don't bounce until the world says so", () => {
      canvas.effects.lightSources.set("Token.tok", torchAt(16 * g, 6 * g));
      api.refresh();
      expect(torchLight()).toBeUndefined();
    });
    test("a torch-bearer lifts the hall it's in", async () => {
      await game.settings.set("penumbra", "bounce.tokens", true);
      Hooks.callAll("refreshToken", tok, { refreshPosition: true });
      await wait(400);
      b1 = torchLight();
      expect(b1).toBeTruthy();
      expect(b1._penumbraBounce.origin.x).toBeGreaterThan(13 * g);
      expect(b1._penumbraBounce.origin.x).toBeLessThan(25 * g);
    });
    test("the token walking within the hall: the same bounce light (numbers only)", async () => {
      canvas.effects.lightSources.set("Token.tok", torchAt(17 * g, 7 * g));
      Hooks.callAll("refreshToken", tok, { refreshPosition: true });
      await wait(400);
      expect(torchLight()).toBe(b1);
    });
    test("diagnose lists the directional light, the lamp and the torch", () => {
      d = api.diagnose();
      softHooks.maskOf = null;
      expect(d.lights.some(l => l.kind === "token")).toBe(true);
      expect(d.lights.some(l => l.kind === "point")).toBe(true);
      expect(d.lights.some(l => l.kind === "directional")).toBe(true);
    });
  });

  test("never reads the deprecated Scene#background", () => {
    expect(sceneBackgroundReads).toBe(0);
  });

  describe("orbiting", () => {
    // An orbiting directional light: its bounce catches up in steps (orbitBounceMs), not at every orbit step.
    let last;
    test("orbiting: no replanning at each orbit step (the bounce Quality pace would have replanned)", async () => {
      await wait(500);
      dirDoc.flags.penumbra.directional.orbit = "realtime";
      last = api._test.state.last;
      for (let i = 0; i < 5; i++) { dirLight.initializeLightSource(); await wait(100); }
      expect(api._test.state.last).toBe(last);
    });
    test("…it catches up after orbitBounceMs (2 s at Quality 3)", async () => {
      await wait(2200);
      const now = api._test.state.last;
      dirDoc.flags.penumbra.directional.orbit = "off";
      expect(now).not.toBe(last);
    });
  });

  // Outdoor bounce: one more bounce light per directional light, over the scene, its form the spill field.
  describe("outdoor bounce", () => {
    let before;
    test("outdoor bounce: one scene-wide bounce light for the directional light, its form the spill field", async () => {
      before = ours().length;
      await game.settings.set("penumbra", "bounce.outdoor", true);
      api.refresh();
      const spill = ours().filter(s => s._penumbraBounce?.spill);
      expect(spill).toHaveLength(1);
      expect(ours()).toHaveLength(before + 1);
      const f = spill[0]._penumbraForm;
      expect(f.n).toBeGreaterThanOrEqual(16);
      const vals = [...f.texture.data].filter((_, i) => i % 4 === 0);
      expect(vals.some(v => v > 0)).toBe(true);
      expect(vals.some(v => v === 0)).toBe(true);
      expect(Math.max(...vals)).toBeLessThanOrEqual(128);
    });
    test("outdoor bounce off: gone", async () => {
      await game.settings.set("penumbra", "bounce.outdoor", false);
      api.refresh();
      expect(ours()).toHaveLength(before);
    });
  });

  // Settings window: Bounce switched off there shows at once (before Save), and comes back when it closes unsaved;
  // once started, the switch needs no reload.
  describe("settings window", () => {
    test("settings window: Bounce off previews live, back when closed unsaved", async () => {
      installSettingsPreview();
      const handlers = [];
      const root = { dataset: {}, addEventListener: (t, f) => handlers.push(f) };
      Hooks.callAll("renderSettingsConfig", {}, root);
      const box = { type: "checkbox", checked: false, getAttribute: () => "penumbra.bounce.enabled" };
      box.closest = () => box;
      const before = ours().length;
      handlers[0]({ target: box });
      await wait(300);
      const during = ours().length;
      Hooks.callAll("closeSettingsConfig", {});
      await wait(300);
      const after = ours().length;
      expect(before).toBeGreaterThan(0);
      expect(during).toBe(0);
      expect(after).toBe(before);
    });
    test("started: the Bounce switch needs no reload", () => {
      expect(registered["bounce.enabled"].requiresReload).toBe(false);
      expect(typeof registered["bounce.enabled"].onChange).toBe("function");
    });
    // 0.49.2: Lights add up previews live from the settings window too (it's a general setting).
    test("settings window: Lights add up previews live", () => {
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

  // Field mode (0.33): switching to it drops the room planner's lights; the field's inputs come from the same lights
  // and walls (its GPU side: test/render/bounce-field.test.js).
  describe("field mode", () => {
    let before, after, lights, dirL, lamps, ws;
    beforeAll(async () => {
      before = ours().length;
      await game.settings.set("penumbra", "bounce.method", "field");
      registered["bounce.method"].onChange("field");
      after = ours().length;
      lights = bounce._field.fieldLights();
      dirL = lights.find(l => l.kind === "flat");
      lamps = lights.filter(l => l.kind === "lamp");
      ws = bounce._field.fieldWalls(0);
    });
    test("field mode: the room planner's bounce lights go", () => {
      expect(before).toBeGreaterThan(0);
      expect(after).toBe(0);
    });
    test("field mode: each bouncing light gives its lit shape and colour × Strength", () => {
      expect(dirL).toBeTruthy();
      expect(dirL.polygons[0].length).toBeGreaterThanOrEqual(6);
      for (const v of dirL.color) expect(v).toBeGreaterThan(0);
      for (const l of lamps) {
        expect(l.dim).toBeGreaterThanOrEqual(l.bright);
        expect(l.polygons[0].length).toBeGreaterThanOrEqual(6);
      }
    });
    test("field mode: the light-blocking walls, a low one letting half through", () => {
      expect(ws.length).toBeGreaterThan(0);
      for (const w of ws) expect([1, 0.5]).toContain(w.block);
    });
    test("field mode: a light at Brightness 0 gives no bounce", () => {
      const keep = dirDoc.config;
      dirDoc.config = { ...(keep ?? {}), luminosity: 0 };
      const flat = bounce._field.fieldLights().some(l => l.kind === "flat");
      dirDoc.config = keep;
      expect(flat).toBe(false);
    });
    test("field mode: a light re-initialized or an edge moving marks the field dirty at once", () => {
      // A light changing marks the field to be fed again (no planning, no waiting for walls).
      bounce._field.fieldState.dirty = false;
      dirLight.initializeLightSource();
      Hooks.callAll("slowDoors.edgesChanged");
      expect(bounce._field.fieldState.dirty).toBe(true);
      expect(ours()).toHaveLength(0);
    });
    test("field mode: lights alone don't redraw the walls; edges do; only lamps' and spotlights' masks refeed it", () => {
      // 0.36: a light changing leaves the walls (not drawn again); a wall or edge changing draws them again. A redrawn
      // mask marks the field only for lights whose emission reads it (lamps, spotlights), not a directional light's.
      const fs = bounce._field.fieldState;
      fs.dirty = false; fs.wallsDirty = false;
      dirLight.initializeLightSource();
      const lightOnly = fs.dirty && !fs.wallsDirty;
      fs.dirty = false; fs.wallsDirty = false;
      Hooks.callAll("slowDoors.edgesChanged");
      const wallsRedrawn = fs.dirty && fs.wallsDirty;
      fs.dirty = false;
      const keepField = fs.field;
      fs.field ??= { stub: true };
      fs.maskUsers = new Set(["AmbientLight.lamp"]);
      softHooks.onMaskDrawn(dirLight.lightSource);
      const dirMaskDirty = fs.dirty;
      softHooks.onMaskDrawn({ sourceId: "AmbientLight.lamp" });
      const lampMaskDirty = fs.dirty;
      fs.maskUsers = new Set();
      fs.field = keepField;
      expect(lightOnly).toBeTruthy();
      expect(wallsRedrawn).toBeTruthy();
      expect(dirMaskDirty).toBeFalsy();
      expect(lampMaskDirty).toBeTruthy();
    });

    // Foundry empties the illumination container on every lighting refresh: the field's mesh goes straight back in
    // (else that frame is drawn without the bounce: a flicker whenever any light changes, even one that's off).
    describe("lighting refresh", () => {
      let fs, keepFs, container, coloration;
      beforeAll(() => {
        fs = bounce._field.fieldState;
        keepFs = { field: fs.field, mesh: fs.mesh, wallMesh: fs.wallMesh, colourMesh: fs.colourMesh };
        const box = () => ({ children: [], addChild(...cs) { for (const c of cs) { c.parent?.children && (c.parent.children = c.parent.children.filter(x => x !== c)); c.parent = this; this.children.push(c); } }, removeChildren() { for (const c of this.children) c.parent = null; this.children = []; } });
        container = box(); coloration = box();
        canvas.effects.illumination = { lights: container };
        canvas.effects.coloration = coloration;
        fs.field = { rect: { x: 0, y: 0, width: 10, height: 10 } };
        fs.mesh = { destroyed: false, parent: null, name: "fill" };
        fs.wallMesh = { destroyed: false, parent: null, name: "walls" };
        fs.colourMesh = { destroyed: false, parent: null, name: "walls-colour" };
        container.addChild(fs.mesh);
        container.removeChildren(); coloration.removeChildren();
      });
      afterAll(() => {
        Object.assign(fs, keepFs);
        delete canvas.effects.illumination; delete canvas.effects.coloration;
      });
      test("field mode: after Foundry refreshes lighting, the field's mesh is back in the illumination layer at once", () => {
        Hooks.callAll("lightingRefresh");
        expect(fs.mesh.parent).toBe(container);
        expect(container.children).toContain(fs.mesh);
      });
      test("field mode: lit walls last in the illumination layer, and in the colour layer", () => {
        // A light added after them: lit walls go back on top (they're added to the lights, not brightest-wins).
        container.addChild({ name: "a light" });
        Hooks.callAll("lightingRefresh");
        expect(container.children.at(-1)).toBe(fs.wallMesh);
        expect(coloration.children).toContain(fs.colourMesh);
      });
    });

    // Tuning sliders: defaults are the built-in look; a changed one is used and marks the field dirty.
    describe("tuning sliders", () => {
      test("field look: 0.35 defaults (fill 1, lit walls 1.25, 1 square tall, 0.5 on lit ground; no short glow field)", () => {
        const L0 = bounce._field.fieldLook();
        expect(L0.gain).toBe(1);
        expect(L0.reach).toBe(3);
        expect(L0.cap).toBe(0.75);
        expect(L0.hue).toBe(0.7);
        expect(L0.face).toBe(1.25);
        expect(L0.faceHeight).toBe(1);
        expect(L0.color).toBe(0.5);
        expect(L0).not.toHaveProperty("nearGain");
      });
      test("field look: Lift 0.5 leaves it as is; Spread at twice its default doubles the fill's reach and the lit walls' height", async () => {
        await game.settings.set("penumbra", "bounce.toe", 0.5);
        await game.settings.set("penumbra", "bounce.spread", 1);
        const L1 = bounce._field.fieldLook();
        expect(L1.liftExp).toBe(1);
        expect(L1.reach).toBe(6);
        expect(L1.faceHeight).toBe(2);
      });
      test("field look: Lift 1 raises the dim bounce (exponent 0.5)", async () => {
        await game.settings.set("penumbra", "bounce.toe", 1);
        const liftExp = bounce._field.fieldLook().liftExp;
        await game.settings.set("penumbra", "bounce.spread", 1);
        await game.settings.set("penumbra", "bounce.toe", geo.DEFAULTS.toe);
        expect(liftExp).toBe(0.5);
      });
      test("field walls: an 8 ft door blocks all the bounce (no pop when its own wall comes back), a 2 ft wall half, smoothly between", () => {
        expect(bounce.wallBlock(8)).toBe(1);
        expect(bounce.wallBlock(2)).toBe(0.5);
        expect(bounce.wallBlock(Infinity)).toBe(1);
        expect(bounce.wallBlock(5.5)).toBeGreaterThan(0.5);
        expect(bounce.wallBlock(5.5)).toBeLessThan(1);
      });
      test("field walls: a raised wall lets bounce under it by its gap (none at 0, about 12% at 0.1 ft, all at 7 ft)", () => {
        expect(bounce.gapOpen(0)).toBe(0);
        expect(Math.abs(bounce.gapOpen(0.1) - 0.12)).toBeLessThan(0.01);
        expect(bounce.gapOpen(7)).toBe(1);
        expect(bounce.gapOpen(6)).toBeGreaterThan(0.9);
      });
      test("directional lit area: a 0.1 ft gap under a wall lets a sliver through, 6 ft more", () => {
        // A raised wall: where a directional light lands changes smoothly with the gap under it (no pop at 0).
        const rect = { x: 0, y: 0, width: 1000, height: 1000 };
        const area = bottom => geo.directionalLitArea({ rect, toLight: 0, altitude: 45, floor: 0, pxPerUnit: 20,
          segments: [{ ax: 500, ay: 100, bx: 500, by: 900, bottom, top: Infinity }], parallelLit: parallelLitPolygon, Clipper: globalThis.ClipperLib })
          .reduce((a, q) => a + Math.abs(geo.polygonArea(q)), 0);
        const a0 = area(0), a01 = area(0.1), a6 = area(6);
        expect(a01 - a0).toBeLessThan(0.01 * a0);
        expect(a6).toBeGreaterThan(a01);
      });
      test("field resolution from Quality", () => {
        const res = bounce._field.fieldRes();
        expect(res.cells).toBeGreaterThanOrEqual(2);
        expect(res.cells).toBeLessThanOrEqual(4);
        expect(res.maxSide).toBe(Math.round(res.cells * 320));
        expect(res.wallDirs).toBeGreaterThanOrEqual(8);
        expect(res.wallDirs).toBeLessThanOrEqual(24);
      });
      test("field sliders: Lit Walls 1 = 1.25, Rooms 1 = 4", () => {
        bounce._field.fieldState.dirty = false;
        expect(bounce._field.fieldLook().face).toBe(1.25);
        expect(bounce._field.fieldLook().room).toBe(4);
      });
      test("field sliders: a change is used (on its scale) and refeeds the field", async () => {
        await game.settings.set("penumbra", "bounce.litWalls", 2);
        registered["bounce.litWalls"].onChange(2);
        const face = bounce._field.fieldLook().face, dirty = bounce._field.fieldState.dirty;
        await game.settings.set("penumbra", "bounce.litWalls", 1);
        expect(face).toBe(2.5);
        expect(dirty).toBeTruthy();
      });
      test("field sliders: the old keys are gone (values dialled in on an old scale don't carry over)", () => {
        for (const k of ["bounce.glowGain", "bounce.fieldGain", "bounce.fieldFace", "bounce.wallGlow", "bounce.fieldRoom"]) expect(registered[k], k).toBeFalsy();
      });
    });

    test("back to rooms: the planner's lights come back", async () => {
      await game.settings.set("penumbra", "bounce.method", "rooms");
      registered["bounce.method"].onChange("rooms");
      await wait(400);
      expect(ours().length).toBeGreaterThan(0);
    });
  });

  // Simple method (0.51): an even lift per area, one mesh in the illumination layer; the planner's lights go.
  describe("simple method", () => {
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
    test("simple: areas cut at plain walls and every doorway", () => {
      expect(aw.doors.length).toBeGreaterThan(0);
      expect(aw.walls).toHaveLength(walls().length);
    });
    test("simple: door panels don't cut areas, other modules' walls do", () => {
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

    describe("switched on", () => {
      beforeAll(() => {
        seeBox = { ...box, children: [] };
        canvas.visibility = { vision: { light: seeBox } };
        canvas.masks = { vision: { renderDirty: false } };
      });
      test("Bounce method: Simple offered", () => {
        expect(registered["bounce.method"].choices.simple).toBeTruthy();
      });
      test("simple: the room planner's lights are gone", async () => {
        await game.settings.set("penumbra", "bounce.method", "simple");
        registered["bounce.method"].onChange("simple");
        await wait(400);
        api.refresh();
        st = bounce._simple.simpleState;
        expect(ours()).toHaveLength(0);
      });
      test("simple: areas and lifts", () => {
        expect(st.areas.length).toBeGreaterThan(2);
        expect(st.entries.length).toBeGreaterThan(0);
      });
      test("simple: one mesh in the illumination layer, brightest wins", () => {
        expect(st.mesh).toBeTruthy();
        expect(box.children).toContain(st.mesh);
        expect(st.mesh.blendMode).toBe(30);
      });
      test("simple: lifts in range", () => {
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
      test("simple: mesh buffers line up", () => {
        const n = st.mesh.geometry.attrs.aVertexPosition.v.length / 2;
        expect(n).toBeGreaterThan(0);
        expect(st.mesh.geometry.attrs.aLift.v).toHaveLength(n);
        expect(st.mesh.geometry.index.length % 3).toBe(0);
      });
      test("simple: drawn into Foundry's vision too, the same areas grown back to the walls (players see the lifted shade, right up to each wall)", () => {
        expect(st.see).toBeTruthy();
        expect(seeBox.children).toContain(st.see);
        expect(canvas.masks.vision.renderDirty).toBeTruthy();
        expect(st.see.geometry).not.toBe(st.mesh.geometry);
        expect(st.see.geometry.attrs.aLift.v.length).toBeGreaterThan(0);
      });
      // Easing: everything starts at 0 and glides to its target.
      test("simple: new lifts start from nothing", () => {
        for (const x of st.shown.values()) {
          expect(x.cur).toBe(0);
          expect(x.target).toBeGreaterThan(0);
        }
      });
      test("simple: …and reach their targets", async () => {
        for (let i = 0; i < 40; i++) { bounce._simple.simpleTick(); await wait(10); }
        for (const x of st.shown.values()) expect(x.cur).toBe(x.target);
      });
      test("simple: the mesh shows the eased lifts", () => {
        expect(st.mesh.geometry.attrs.aLift.v.some(v => v > 0)).toBe(true);
        expect(st.mesh.geometry.attrs.aLift.updated).toBeTruthy();
      });
      test("simple: a reach map per light, in one texture", () => {
        expect(st.nearMaps.size).toBeGreaterThan(0);
        expect(st.nearTex).toBeTruthy();
      });
      // 0.51.7: Slow Doors' wall over an open doorway (raised, light passes under) doesn't shut the door.
      test("simple: a raised wall over a doorway leaves it open", () => {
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
      test("simple: Spread 1 reaches at least as far as the default", () => {
        const count = m => { let n = 0; for (let i = 0; i < m.data.length; i += 4) if (m.data[i] > 0) n++; return n; };
        const m1 = st.nearMaps.get("AmbientLight.dir");
        const far1 = count(m1);
        dirDoc.flags.penumbra.bounce.spread = 1;
        api.refresh();
        const m2 = st.nearMaps.get("AmbientLight.dir");
        expect(m2).not.toBe(m1);
        expect(count(m2)).toBeGreaterThanOrEqual(far1);
      });
      test("simple: a light's own Spread, in its own reach map", () => {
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
      test("a lamp's short-wall shadows are taken out of the ground its bounce lands on (0.53.5)", () => {
        const grid = { rect: { x: 0, y: 0 }, cell: 50, w: 4, h: 4 }, litC = new Uint8Array(16).fill(1);
        expect(bounce.unlitShadows(grid, litC, (x, y) => y > 100 && x < 100)).toBe(4);
        expect([litC[8], litC[9], litC[12], litC[13]]).toEqual([0, 0, 0, 0]);
        expect([litC[10], litC[0]]).toEqual([1, 1]);
        expect(bounce.unlitShadows(grid, litC, null), "no test, no change").toBe(0);
      });
      test("simple: diagnose lists the doors and how open", () => {
        api.refresh();
        expect(api.diagnose().simple.doors).toHaveLength(aw.doors.length);
      });
      test("simple: diagnose says it's seen", () => {
        expect(api.diagnose().simple.seen).toBe(true);
      });
      // 0.51.10: Dim light is rules only. A point the directional light's bounce lifts (its own lit ground, in an area it
      // lifts) counts as lit for Foundry's light test (tokens there are seen); with Dim light off it doesn't, and the
      // look (drawn and seen) stays the same.
      test("simple: tokens in bounce light count as lit (Foundry's light test), not with Dim light off; the look the same either way", () => {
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
        flagsOff.forEach((x, i) => { if (i % 4 === 1) expect(x, `flag ${i} with Dim light off`).toBe(1); });
        flagsOn.forEach((x, i) => { if (i % 4 === 1) expect(x, `flag ${i} with Dim light on`).toBe(1); });
      });
      test("simple: seen (after the Dim light round)", () => {
        expect(st.see).toBeTruthy();
        expect(seeBox.children).toContain(st.see);
      });
      test("simple: back into a vision Foundry rebuilt", () => {
        seeBox.children = []; st.see.parent = null;
        Hooks.callAll("sightRefresh");
        expect(seeBox.children).toContain(st.see);
      });
      test("simple: back in after Foundry empties the layer", () => {
        box.children = []; st.mesh.parent = null;
        Hooks.callAll("lightingRefresh");
        expect(box.children).toContain(st.mesh);
      });
      test("simple: diagnose reports the lifts", () => {
        expect(api.diagnose().simple.lifts).toHaveLength(st.entries.length);
      });
      test("simple off: its meshes go", async () => {
        await game.settings.set("penumbra", "bounce.method", "rooms");
        registered["bounce.method"].onChange("rooms");
        const mesh = st.mesh, see = st.see, boxN = box.children.length, seeN = seeBox.children.length;
        delete canvas.visibility; delete canvas.masks; delete canvas.scene.walls;
        expect(mesh).toBeFalsy();
        expect(boxN).toBe(0);
        expect(see).toBeFalsy();
        expect(seeN).toBe(0);
      });
      test("back to rooms again: the planner's lights come back", async () => {
        await wait(400);
        expect(ours().length).toBeGreaterThan(0);
      });
    });
  });

  // 0.52.0: Shadow Tint. A light's tint (through Soft Shadows' config: here a stand-in reading its flag) fills, look
  // only, where it reaches: the directional light's areas, the lamp within its radius round walls. Not lit for the rules.
  describe("shadow tint", () => {
    let st;
    beforeAll(async () => {
      st = bounce._simple.simpleState;
      const box = { children: [], addChild(m) { if (m.parent) m.parent.removeChild(m); this.children.push(m); m.parent = this; return m; }, removeChild(m) { this.children = this.children.filter(c => c !== m); m.parent = null; } };
      canvas.effects.illumination = { lights: box };
      canvas.scene.walls = walls().map((w, i) => ({ id: `w${i}`, door: w.kind === "door" || w.kind === "open" ? 1 : 0, c: [w.ax, w.ay, w.bx, w.by] }));
      softHooks.shadowTintOf = src => src?.object?.document?.flags?.penumbra?.shadows?.tint ?? "";
      await game.settings.set("penumbra", "bounce.method", "simple");
      registered["bounce.method"].onChange("simple");
      lampDoc.flags.penumbra.bounce = { on: false };
      lampDoc.flags.penumbra.shadows = { tint: "#336699" };
      canvas.effects.lightSources.set("AmbientLight.lamp", lamp.lightSource);
      api.refresh();
    });
    afterAll(async () => {
      await game.settings.set("penumbra", "bounce.method", "rooms");
      registered["bounce.method"].onChange("rooms");
      softHooks.shadowTintOf = null;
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
      open = bounce.isOpenDoorEdge(e("D1"));
      shut = bounce.isOpenDoorEdge(e("D2"));
      wall = bounce.isOpenDoorEdge(e("W1"));
      slow = bounce.isOpenDoorEdge({ ...e("D1"), heightBounds: { bottom: 0, top: 8 } });
    } finally {
      canvas.scene.walls = keepWalls;
    }
    expect(open).toBeTruthy();
    expect(shut).toBeFalsy();
    expect(wall).toBeFalsy();
    expect(slow).toBeFalsy();
  });

  test("canvas tear-down removes the bounce lights", () => {
    Hooks.callAll("canvasTearDown", canvas);
    expect(ours()).toHaveLength(0);
  });

  test("no deprecated CONST.WALL_SENSE_TYPES reads", () => {
    expect(deprecatedReads).toBe(0);
  });
});
