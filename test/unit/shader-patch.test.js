// Step 5, first half: what each shader injector writes today, the class each deriver builds, and the stack a
// point light, a spotlight and a directional light end up with. The snapshot holds the fragment text; the three
// large GLSL blocks appear in it as «tokens», each pinned by a hash.
import { beforeAll, describe, expect, test, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const SOURCES = {
  "GLSL 100": "precision mediump float;\nvarying vec2 vUvs;\nuniform float ratio;\nvoid main() {\n  vec3 finalColor = vec3(ratio);\n  if (ratio < 0.0) { finalColor = vec3(0.5); }\n  gl_FragColor = vec4(finalColor, 1.0);\n}",
  "GLSL 100, Foundry's illumination mix": "precision mediump float;\nuniform vec3 uBg; uniform vec3 uCol; uniform float uDepth;\nvarying vec2 vUvs;\nvec3 computedBackgroundColor;\nvoid main() {\n  computedBackgroundColor = uBg;\n  vec3 finalColor = uCol;\n  float depth = uDepth;\n  gl_FragColor = vec4(mix(computedBackgroundColor, finalColor, depth), 1.0);\n}",
  "GLSL 100, a helper above main() reads vUvs": "precision mediump float;\nvarying vec2 vUvs;\nuniform float time;\nvec2 where() { return vUvs; }\nvoid main(void) {\n  float dist = distance(vUvs, vec2(0.5)) * 2.0;\n  gl_FragColor = vec4(where(), dist * time, 1.0);\n}",
  "GLSL 300 es": "#version 300 es\nprecision mediump float;\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(vUvs, 0.0, 1.0); }",
  "GLSL 300 es, a qualified declaration and output": "#version 300 es\nprecision mediump float;\nin highp vec2 vUvs;\nout highp vec4 outColor;\nvoid main() { outColor = vec4(1.0); }",
  "GLSL 300 es that names gl_FragColor in a comment": "#version 300 es\nprecision mediump float;\nin vec2 vUvs;\nout vec4 fragColor;\n// was gl_FragColor\nvoid main() { fragColor = vec4(1.0); }",
  "GLSL 300 es with no out declaration": "#version 300 es\nprecision mediump float;\nin vec2 vUvs;\nvoid main() { }",
  "vUvs named but never declared": "precision mediump float;\n// vUvs\nvoid main() { gl_FragColor = vec4(1.0); }",
  "no vUvs": "precision mediump float;\nvoid main() { gl_FragColor = vec4(1.0); }",
  "no main()": "precision mediump float;\nvarying vec2 vUvs;\nfloat f() { return vUvs.x; }",
  "main() never closes": "precision mediump float;\nvarying vec2 vUvs;\nvoid main() { gl_FragColor = vec4(1.0);",
  "no source": undefined
};

const hash = text => createHash("sha256").update(text).digest("hex").slice(0, 16);

function stubFoundry() {
  globalThis.PIXI = { Texture: { WHITE: { white: true } } };
  globalThis.Hooks = { on() {}, once() {}, call() {}, callAll() {} };
  globalThis.game = { settings: { get: () => undefined, register() {} }, modules: { get: () => undefined }, i18n: { localize: k => k } };
  globalThis.canvas = {};
}

function shaderClass(name, src, via) {
  const cls = via === "fragmentShader"
    ? class { static fragmentShader = src; }
    : class { static _createFragmentShader() { return src; } };
  Object.defineProperty(cls, "name", { value: name });
  Object.defineProperty(cls, "defaultUniforms", { get: () => ({ ratio: 1 }), configurable: true });
  cls.create = function () { const s = new this(); s.uniforms = { ...this.defaultUniforms }; return s; };
  return cls;
}
const fragmentOf = cls => (typeof cls._createFragmentShader === "function" ? cls._createFragmentShader() : cls.fragmentShader);

let tokens, show;
async function loadModules() {
  const soft = (await import("../../scripts/soft-shadows.js?expose=patchLightSource,maskShaderFor,MASK_UNIFORMS,shaderFailures,shaderSwaps")).__exposed;
  const spot = (await import("../../scripts/spot.js?expose=injectSpot,spotShaderFor,getSourceClass,SPOT_GLSL,SPOT_UNIFORMS,shaderFailures,shaderSwaps")).__exposed;
  const directional = (await import("../../scripts/directional.js?expose=getSourceClass")).__exposed;
  const projection = await import("../../scripts/projection.js");
  const gobo = await import("../../scripts/gobo.js");
  const { injectMask } = await import("../../scripts/core/soft-geometry.js");
  tokens = [
    ["«SPOT_GLSL»", spot.SPOT_GLSL],
    ["«goboGlsl(texture2D)»", projection.goboGlsl("texture2D")],
    ["«goboGlsl(texture)»", projection.goboGlsl("texture")]
  ];
  show = text => (typeof text === "string" ? tokens.reduce((t, [token, block]) => t.split(block).join(token), text) : text);
  return { soft, spot, directional, projection, gobo, injectMask };
}

describe("the injectors, each on its own", () => {
  let m, injectors;
  beforeAll(async () => {
    stubFoundry();
    m = await loadModules();
    injectors = { injectMask: m.injectMask, injectSpot: m.spot.injectSpot, projectUvs: m.projection.projectUvs, injectGobo: m.projection.injectGobo, projectSource: m.projection.projectSource };
  });

  test("the GLSL blocks the tokens stand for", () => {
    expect(Object.fromEntries(tokens.map(([token, block]) => [token, `${block.length} chars, sha256 ${hash(block)}`]))).toMatchSnapshot();
  });

  for (const name of ["injectMask", "injectSpot", "projectUvs", "injectGobo", "projectSource"]) {
    describe(name, () => {
      for (const [label, src] of Object.entries(SOURCES)) {
        test(label, () => {
          const out = injectors[name](src);
          expect(out === src ? "the source as given" : show(out)).toMatchSnapshot();
        });
      }
    });
  }

  test("a source nobody can patch: injectMask and injectSpot return null, the other three return the source", () => {
    const refused = name => Object.keys(SOURCES).filter(label => { const out = injectors[name](SOURCES[label]); return out === null || out === SOURCES[label]; });
    expect(refused("injectMask")).toStrictEqual(["GLSL 300 es with no out declaration", "no vUvs", "no main()", "main() never closes", "no source"]);
    expect(refused("injectSpot")).toStrictEqual(["GLSL 300 es with no out declaration", "no vUvs", "no main()", "main() never closes", "no source"]);
    expect(refused("projectUvs")).toStrictEqual(["vUvs named but never declared", "no vUvs", "no main()", "no source"]);
    expect(refused("injectGobo")).toStrictEqual(["GLSL 300 es with no out declaration", "vUvs named but never declared", "no vUvs", "no main()", "main() never closes", "no source"]);
    for (const label of refused("injectMask")) expect(m.injectMask(SOURCES[label]), label).toBeNull();
    for (const label of refused("injectSpot")) expect(m.spot.injectSpot(SOURCES[label]), label).toBeNull();
  });

  test("a second pass: projectUvs and injectGobo change nothing, injectMask and injectSpot inject again", () => {
    const src = SOURCES["GLSL 100"];
    const count = (text, part) => text.split(part).length - 1;
    expect(m.projection.projectUvs(m.projection.projectUvs(src))).toBe(m.projection.projectUvs(src));
    expect(m.projection.injectGobo(m.projection.injectGobo(src))).toBe(m.projection.injectGobo(src));
    expect(count(m.injectMask(m.injectMask(src)), "#define PENUMBRA_SOFT 1")).toBe(2);
    expect(count(m.spot.injectSpot(m.spot.injectSpot(src)), "*= penumbraSpot(vUvs);")).toBe(2);
  });

  test("projectUvs after another patch: calls to penumbra… and bounce… functions keep the real vUvs", () => {
    const src = "varying vec2 vUvs;\nvoid main() {\n  gl_FragColor = vec4(vUvs, 0.0, 1.0);\n  gl_FragColor *= penumbraVisibility(vUvs) * penumbraSpot( vUvs ) * bounceLift(vUvs, 1.0) * other(vUvs);\n}";
    expect(m.projection.projectUvs(src)).toContain("gl_FragColor *= penumbraVisibility(vUvs) * penumbraSpot(vUvs) * bounceLift(vUvs, 1.0) * other(pnUvs);");
  });
});

const DERIVERS = [
  { name: "maskShaderFor", prefix: "PenumbraSoft", marker: "penumbraMask", get: m => m.soft.maskShaderFor, failures: m => m.soft.shaderFailures },
  { name: "spotShaderFor", prefix: "PenumbraSpot", marker: "penumbraSpot", get: m => m.spot.spotShaderFor, failures: m => m.spot.shaderFailures },
  { name: "projectedShaderFor", prefix: "PenumbraProjected", marker: "penumbraProjected", get: m => m.projection.projectedShaderFor, failures: () => null },
  { name: "goboShaderFor", prefix: "PenumbraGobo", marker: "penumbraGobo", get: m => m.projection.goboShaderFor, failures: () => null }
];

describe("the class each deriver builds", () => {
  let m, errors;
  beforeAll(async () => {
    vi.resetModules();
    stubFoundry();
    m = await loadModules();
  });
  const quietly = fn => {
    errors = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => errors.push(a.map(String).join(" ")));
    try { return fn(); } finally { spy.mockRestore(); }
  };

  for (const d of DERIVERS) {
    describe(d.name, () => {
      for (const via of ["_createFragmentShader", "fragmentShader"]) {
        describe(`a class with ${via}`, () => {
          let Base, Derived;
          beforeAll(() => {
            Base = shaderClass("Illum", SOURCES["GLSL 100, Foundry's illumination mix"], via);
            Derived = d.get(m)(Base);
          });
          test("a subclass, named for the patch, marked, built once", () => {
            expect(Object.getPrototypeOf(Derived)).toBe(Base);
            expect(Derived.name).toBe(`${d.prefix}Illum`);
            expect(Derived[d.marker]).toBe(true);
            expect(d.get(m)(Base)).toBe(Derived);
            expect(d.get(m)(Derived)).toBe(Derived);
          });
          test("its fragment source, on the path the base used", () => {
            expect(Object.hasOwn(Derived, via)).toBe(true);
            expect(show(fragmentOf(Derived))).toMatchSnapshot();
          });
          test("its uniforms: the base's and the patch's, a new object each time", () => {
            expect(Object.keys(Derived.defaultUniforms)).toMatchSnapshot();
            expect(Derived.defaultUniforms).not.toBe(Derived.defaultUniforms);
          });
        });
      }

      test("with _createFragmentShader the source is built again at each call; with fragmentShader it is fixed", () => {
        let src = SOURCES["GLSL 100"];
        const Live = class { static _createFragmentShader() { return src; } };
        const Fixed = class { static fragmentShader = src; };
        const live = d.get(m)(Live), fixed = d.get(m)(Fixed);
        const before = fragmentOf(live);
        src = SOURCES["GLSL 300 es"];
        Fixed.fragmentShader = src;
        expect(fragmentOf(live)).not.toBe(before);
        expect(fragmentOf(live)).toContain("#version 300 es");
        expect(fragmentOf(fixed)).not.toContain("#version 300 es");
      });

      test("a class already marked, or no class, comes back as given", () => {
        const Marked = class { static _createFragmentShader() { return SOURCES["GLSL 100"]; } };
        Marked[d.marker] = true;
        expect(d.get(m)(Marked)).toBe(Marked);
        expect(d.get(m)(undefined)).toBeUndefined();
        expect(d.get(m)(null)).toBeNull();
      });

      test("a source it cannot patch: the base class, and what it records", () => {
        const NoUvs = shaderClass("NoUvs", SOURCES["no vUvs"], "_createFragmentShader");
        const NoSource = class NoSource {};
        const Throws = class Throws { static _createFragmentShader() { throw new Error("boom"); } };
        const got = quietly(() => [d.get(m)(NoUvs), d.get(m)(NoSource), d.get(m)(Throws)]);
        expect(got).toStrictEqual([NoUvs, NoSource, Throws]);
        expect({ failures: d.failures(m) && { NoUvs: d.failures(m).NoUvs, NoSource: d.failures(m).NoSource, Throws: d.failures(m).Throws }, errors }).toMatchSnapshot();
      });
    });
  }

  test("a _createFragmentShader source that stops matching later: the mask and the spot hand back the plain source", () => {
    for (const d of DERIVERS.slice(0, 2)) {
      let src = SOURCES["GLSL 100"];
      const Live = class { static _createFragmentShader() { return src; } };
      const derived = d.get(m)(Live);
      src = SOURCES["no vUvs"];
      expect(fragmentOf(derived), d.name).toBe(src);
    }
  });

  test("the spot's default uniforms share their arrays between shaders; the mask's and the projection's are new each time", () => {
    const Spot = m.spot.spotShaderFor(shaderClass("A", SOURCES["GLSL 100"]));
    expect(Spot.defaultUniforms.spotLight).toBe(Spot.defaultUniforms.spotLight);
    expect(Spot.defaultUniforms.spotLight).toBe(m.spot.SPOT_UNIFORMS.spotLight);
    expect(Spot.defaultUniforms.pnProjA).not.toBe(Spot.defaultUniforms.pnProjA);
    const Mask = m.soft.maskShaderFor(shaderClass("B", SOURCES["GLSL 100"]));
    expect(Mask.defaultUniforms.penumbraRect).not.toBe(Mask.defaultUniforms.penumbraRect);
  });
});

/** Foundry's pipeline, cut down: layers take their default shader from the class's _layers; an animation's shader replaces it. */
function lightPipeline(via) {
  const classes = {
    background: shaderClass("Background", SOURCES["GLSL 300 es"], via),
    illumination: shaderClass("Illumination", SOURCES["GLSL 100, Foundry's illumination mix"], via),
    coloration: shaderClass("Coloration", SOURCES["GLSL 100"], via),
    animated: shaderClass("Torch", SOURCES["GLSL 100, a helper above main() reads vUvs"], via),
    late: shaderClass("Late", SOURCES["GLSL 100"], via)
  };
  class PointLightSource {
    static get _layers() { return { background: { defaultShader: classes.background }, illumination: { defaultShader: classes.illumination }, coloration: { defaultShader: classes.coloration } }; }
    constructor() {
      this.animation = {};
      this.layers = {};
      for (const [id, layer] of Object.entries(this.constructor._layers)) this.layers[id] = { defaultShader: layer.defaultShader, shader: null, mesh: null };
    }
    _configureShaders() {
      const out = {};
      for (const id of Object.keys(this.layers)) out[id] = this.animation[`${id}Shader`] ?? this.layers[id].defaultShader;
      return out;
    }
    _drawMesh(id) {
      const layer = this.layers[id];
      layer.shader ??= this._configureShaders()[id].create();
      layer.mesh = { shader: layer.shader };
      return layer.mesh;
    }
    _createShapes() {} _updateGeometry() {} _updateCommonUniforms() {} initialize() {} destroy() {}
  }
  globalThis.foundry = { canvas: { sources: { PointLightSource } }, utils: {} };
  globalThis.CONFIG = { Canvas: { lightSourceClass: PointLightSource } };
  return { classes, PointLightSource };
}

/** The installs in penumbra.js's order: Soft Shadows' wrappers on PointLightSource, then the point lights' gobo wrappers. */
async function install({ soft, via }) {
  vi.resetModules();
  stubFoundry();
  const world = lightPipeline(via);
  const m = await loadModules();
  if (soft) m.soft.patchLightSource();
  m.gobo.installPointGobos();
  return { ...world, m, kinds: { point: world.PointLightSource, spot: m.spot.getSourceClass(), directional: m.directional.getSourceClass() } };
}

const stackOf = (Kind, classes, animated) => {
  const source = new Kind();
  if (animated) source.animation = { illuminationShader: classes.animated, colorationShader: classes.animated };
  return source._configureShaders();
};

describe("install order", () => {
  test("penumbra.js starts Soft Shadows before Spot and Directional, and the point lights' gobos after all three", () => {
    const entry = readFileSync(new URL("../../scripts/penumbra.js", import.meta.url), "utf8");
    expect(entry).toContain("const FEATURES = { softShadows, spot, directional, volumes, bounce };");
    expect(entry.indexOf("feature.init()")).toBeGreaterThan(0);
    expect(entry.indexOf("installPointGobos()")).toBeGreaterThan(entry.indexOf("feature.init()"));
  });
});

for (const soft of [true, false]) {
  describe(`the stack with Soft Shadows ${soft ? "on" : "off"}`, () => {
    let world, fixed;
    beforeAll(async () => {
      fixed = await install({ soft, via: "fragmentShader" });
      fixed.stacks = {};
      for (const [kind, Kind] of Object.entries(fixed.kinds)) for (const animated of [false, true]) fixed.stacks[`${kind} ${animated}`] = Object.values(stackOf(Kind, fixed.classes, animated)).map(fragmentOf);
      world = await install({ soft, via: "_createFragmentShader" });
    });

    for (const kind of ["point", "spot", "directional"]) {
      for (const animated of [false, true]) {
        describe(`a ${kind} light${animated ? " with an animation" : ""}`, () => {
          let shaders;
          beforeAll(() => { shaders = stackOf(world.kinds[kind], world.classes, animated); });
          test("the class each layer draws with", () => {
            expect(Object.fromEntries(Object.entries(shaders).map(([id, cls]) => [id, cls.name]))).toMatchSnapshot();
          });
          for (const id of ["background", "illumination", "coloration"]) {
            test(`${id}: fragment source`, () => {
              expect(show(fragmentOf(shaders[id]))).toMatchSnapshot();
            });
          }
          test("its uniforms", () => {
            expect(Object.keys(shaders.illumination.defaultUniforms)).toMatchSnapshot();
          });
          test("the same sources from classes with a fixed fragmentShader", () => {
            expect(fixed.stacks[`${kind} ${animated}`]).toStrictEqual(Object.values(shaders).map(fragmentOf));
          });
        });
      }
    }

    describe("a shader that reaches a mesh unpatched", () => {
      for (const kind of ["point", "spot", "directional"]) {
        test(`${kind}: swapped at draw, its uniform values kept, on the mesh and the layer`, () => {
          const source = new world.kinds[kind]();
          const raw = world.classes.late.create();
          raw.uniforms.ratio = 7;
          source.layers.coloration.shader = raw;
          const swaps = { soft: world.m.soft.shaderSwaps.count, spot: world.m.spot.shaderSwaps.count };
          const mesh = source._drawMesh("coloration");
          expect(mesh.shader).toBe(source.layers.coloration.shader);
          expect(mesh.shader.uniforms.ratio).toBe(7);
          expect({
            class: mesh.shader.constructor.name,
            fragment: show(fragmentOf(mesh.shader.constructor)),
            counted: { soft: world.m.soft.shaderSwaps.count - swaps.soft, spot: world.m.spot.shaderSwaps.count - swaps.spot }
          }).toMatchSnapshot();
        });
      }
    });
  });
}
