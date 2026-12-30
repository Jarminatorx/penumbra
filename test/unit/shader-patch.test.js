// What each shader patch writes, the class each request to the patcher builds, and the stack a point light, a
// spotlight and a directional light end up with. The snapshot holds the fragment text; the three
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
  const soft = (await import("../../scripts/effects/soft-shadows/index.js?expose=patchLightSource")).__exposed;
  const spot = { ...await import("../../scripts/light/types/spot/type.js"), ...await import("../../scripts/light/types/spot/shader.js") };
  const directional = await import("../../scripts/light/types/directional/type.js");
  const projection = await import("../../scripts/light/look/projection.js");
  await import("../../scripts/light/look/blend.js");
  const base = await import("../../scripts/light/types/base.js");
  const gobo = await import("../../scripts/light/gobo/index.js");
  const goboShader = await import("../../scripts/light/gobo/shader.js");
  const patch = await import("../../scripts/host/render/shader-patch.js");
  tokens = [
    ["«SPOT_GLSL»", spot.SPOT_GLSL],
    ["«goboGlsl(texture2D)»", goboShader.goboGlsl("texture2D")],
    ["«goboGlsl(texture)»", goboShader.goboGlsl("texture")]
  ];
  show = text => (typeof text === "string" ? tokens.reduce((t, [token, block]) => t.split(block).join(token), text) : text);
  return { soft, spot, directional, projection, gobo, patch, base };
}

const REQUESTS = { mask: ["mask"], blend: ["blend"], "blend and mask": ["blend", "mask"], spot: ["spot"], projection: ["projection"], gobo: ["gobo"], "projection and gobo": ["projection", "gobo"] };

describe("each patch on its own", () => {
  let m;
  beforeAll(async () => {
    stubFoundry();
    m = await loadModules();
  });

  test("the GLSL blocks the tokens stand for", () => {
    expect(Object.fromEntries(tokens.map(([token, block]) => [token, `${block.length} chars, sha256 ${hash(block)}`]))).toMatchSnapshot();
  });

  for (const [name, ids] of Object.entries(REQUESTS)) {
    describe(name, () => {
      for (const [label, src] of Object.entries(SOURCES)) {
        test(label, () => {
          expect(show(m.patch.patchSource(src, ids))).toMatchSnapshot();
        });
      }
    });
  }

  test("a source no patch can take: null from every one", () => {
    const needsAll = ["GLSL 300 es with no out declaration", "vUvs named but never declared", "no vUvs", "no main()", "main() never closes", "no source"];
    for (const ids of Object.values(REQUESTS)) {
      expect(Object.keys(SOURCES).filter(label => m.patch.patchSource(SOURCES[label], ids) === null), ids.join()).toStrictEqual(needsAll);
    }
  });

  test("projection goes in first: the animation reads pnUvs, every other patch the real vUvs", () => {
    const out = m.patch.patchSource(SOURCES["GLSL 100, a helper above main() reads vUvs"], ["mask", "spot", "gobo", "projection"]);
    expect(out).toContain("vec2 where() { return pnUvs; }");
    for (const call of ["penumbraGobo(vUvs, penumbraLit(vUvs))", "*= penumbraSpot(vUvs);", "*= penumbraVisibility(vUvs);"]) expect(out).toContain(call);
  });
});

const CALLERS = [
  { name: "Soft Shadows asks for mask", ids: ["mask"], prefix: "PenumbraMask" },
  { name: "Spot asks for projection, gobo and spot", ids: ["projection", "gobo", "spot"], prefix: "PenumbraProjectionGoboSpot" },
  { name: "Directional asks for projection and gobo", ids: ["projection", "gobo"], prefix: "PenumbraProjectionGobo" },
  { name: "point lights ask for gobo", ids: ["gobo"], prefix: "PenumbraGobo" }
];
for (const d of CALLERS) {
  d.get = m => Base => m.patch.patchedShader(Base, d.ids);
  d.failures = m => Object.fromEntries(d.ids.map(id => [id, m.patch.patchReport().failures[id]]));
}

describe("the class each request builds", () => {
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

  for (const d of CALLERS) {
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
            expect(Derived.penumbraPatches).toStrictEqual(d.ids);
            expect(d.get(m)(Base)).toBe(Derived);
            expect(d.get(m)(Derived)).toBe(Derived);
          });
          test("its fragment source, on the path the base used", () => {
            expect(Object.hasOwn(Derived, via)).toBe(true);
            expect(show(fragmentOf(Derived))).toMatchSnapshot();
          });
          test("its uniforms: the base's and the patch's, a new object each time", () => {
            expect(Object.keys(Derived.defaultUniforms).sort()).toMatchSnapshot();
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
        Marked.penumbraPatches = d.ids;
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
        expect({ failures: d.failures(m), warnings: errors }).toMatchSnapshot();
      });
    });
  }

  test("a _createFragmentShader source that stops matching later comes back plain", () => {
    for (const d of CALLERS) {
      let src = SOURCES["GLSL 100"];
      const Live = class { static _createFragmentShader() { return src; } };
      const derived = d.get(m)(Live);
      src = SOURCES["no vUvs"];
      expect(quietly(() => fragmentOf(derived)), d.name).toBe(src);
      expect(errors, d.name).toHaveLength(1);
    }
  });

  test("default uniforms hold new arrays for each shader", () => {
    const Spot = m.patch.patchedShader(shaderClass("A", SOURCES["GLSL 100"]), ["projection", "gobo", "spot"]);
    expect(Spot.defaultUniforms.spotLight).toStrictEqual([0, 0, 1]);
    for (const key of ["spotLight", "pnProjA", "pnGoboA"]) expect(Spot.defaultUniforms[key], key).not.toBe(Spot.defaultUniforms[key]);
    const Mask = m.patch.patchedShader(shaderClass("B", SOURCES["GLSL 100"]), ["mask"]);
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
  const { host } = await import("../../scripts/host/index.js");
  if (soft) m.soft.patchLightSource(host);
  m.gobo.feature.init(host);
  return { ...world, m, lightTypes: { point: world.PointLightSource, spot: m.base.sourceClassOf(m.spot.SPOT_TYPE), directional: m.base.sourceClassOf(m.directional.DIRECTIONAL_TYPE) } };
}

const placed = gobo => ({ document: { documentName: "AmbientLight", config: {}, flags: gobo ? { penumbra: { gobo } } : {} } });
const WINDOW = { image: "window" };

const stackOf = (Source, classes, animated, gobo = WINDOW) => {
  const source = new Source();
  source.object = placed(gobo);
  if (animated) source.animation = { illuminationShader: classes.animated, colorationShader: classes.animated };
  return source._configureShaders();
};

describe("install order", () => {
  test("penumbra.js lists Soft Shadows before Spot and Directional, and the gobos after all three", () => {
    const entry = readFileSync(new URL("../../scripts/penumbra.js", import.meta.url), "utf8");
    const list = entry.slice(entry.indexOf("start(["));
    const at = id => { const i = list.search(new RegExp(`\\b${id},`)); expect(i, id).toBeGreaterThan(0); return i; };
    expect(at("softShadows")).toBeLessThan(at("spot"));
    expect(at("spot")).toBeLessThan(at("directional"));
    expect(at("directional")).toBeLessThan(at("gobo"));
  });
});

for (const soft of [true, false]) {
  describe(`the stack with Soft Shadows ${soft ? "on" : "off"}`, () => {
    let world, fixed;
    beforeAll(async () => {
      fixed = await install({ soft, via: "fragmentShader" });
      fixed.stacks = {};
      for (const [lightType, Source] of Object.entries(fixed.lightTypes)) for (const animated of [false, true]) fixed.stacks[`${lightType} ${animated}`] = Object.values(stackOf(Source, fixed.classes, animated)).map(fragmentOf);
      world = await install({ soft, via: "_createFragmentShader" });
    });

    for (const lightType of ["point", "spot", "directional"]) {
      for (const animated of [false, true]) {
        describe(`a ${lightType} light${animated ? " with an animation" : ""}`, () => {
          let shaders;
          beforeAll(() => { shaders = stackOf(world.lightTypes[lightType], world.classes, animated); });
          test("the class each layer draws with", () => {
            expect(Object.fromEntries(Object.entries(shaders).map(([id, cls]) => [id, cls.name]))).toMatchSnapshot();
          });
          for (const id of ["background", "illumination", "coloration"]) {
            test(`${id}: fragment source`, () => {
              expect(show(fragmentOf(shaders[id]))).toMatchSnapshot();
            });
          }
          test("its uniforms", () => {
            expect(Object.keys(shaders.illumination.defaultUniforms).sort()).toMatchSnapshot();
          });
          test("the same sources from classes with a fixed fragmentShader", () => {
            expect(fixed.stacks[`${lightType} ${animated}`]).toStrictEqual(Object.values(shaders).map(fragmentOf));
          });
        });
      }
    }

    test("a layer's default shader and an animation's shader carry the same patches, in PATCH_ORDER", () => {
      const carried = (lightType, animated) => stackOf(world.lightTypes[lightType], world.classes, animated).illumination.penumbraPatches;
      const mask = soft ? ["mask"] : [];
      for (const animated of [false, true]) {
        expect(carried("point", animated)).toStrictEqual(["gobo", ...mask]);
        expect(carried("spot", animated)).toStrictEqual(["projection", "gobo", "spot", ...mask]);
        expect(carried("directional", animated)).toStrictEqual(["projection", "gobo", ...mask]);
      }
    });

    test("a light with no gobo carries none of its code, whatever its type and animation", () => {
      const mask = soft ? ["mask"] : [];
      for (const animated of [false, true]) {
        const carried = lightType => stackOf(world.lightTypes[lightType], world.classes, animated, null).illumination.penumbraPatches ?? [];
        expect(carried("point")).toStrictEqual(mask);
        expect(carried("spot")).toStrictEqual(["projection", "spot", ...mask]);
        expect(carried("directional")).toStrictEqual(["projection", ...mask]);
      }
    });

    test("a gobo put on a light already drawn reaches its shaders at once, and one taken off is switched off there", () => {
      for (const Source of Object.values(world.lightTypes)) {
        const source = new Source();
        source.object = placed(null);
        source.object.lightSource = source;
        const doc = source.object.document;
        doc.object = source.object;
        const mesh = source._drawMesh("coloration");
        expect("pnGoboOn" in mesh.shader.uniforms).toBe(false);
        doc.flags = { penumbra: { gobo: WINDOW } };
        world.m.gobo.refreshGobo(doc);
        expect("pnGoboOn" in mesh.shader.uniforms).toBe(true);
        expect(source.layers.coloration.shader).toBe(mesh.shader);
        doc.flags = {};
        world.m.gobo.refreshGobo(doc);
        expect(mesh.shader.uniforms.pnGoboOn).toBe(0);
      }
    });

    describe("a shader that reaches a mesh unpatched", () => {
      for (const lightType of ["point", "spot", "directional"]) {
        test(`${lightType}: swapped at draw, its uniform values kept, on the mesh and the layer`, () => {
          const source = new world.lightTypes[lightType]();
          source.object = placed(WINDOW);
          const raw = world.classes.late.create();
          raw.uniforms.ratio = 7;
          source.layers.coloration.shader = raw;
          const before = world.m.patch.patchReport().swaps;
          const mesh = source._drawMesh("coloration");
          expect(mesh.shader).toBe(source.layers.coloration.shader);
          expect(mesh.shader.uniforms.ratio).toBe(7);
          expect({
            class: mesh.shader.constructor.name,
            fragment: show(fragmentOf(mesh.shader.constructor)),
            counted: Object.fromEntries(Object.entries(world.m.patch.patchReport().swaps).map(([id, by]) => [id, (by.Late ?? 0) - (before[id]?.Late ?? 0)]))
          }).toMatchSnapshot();
        });
      }
    });
  });
}
