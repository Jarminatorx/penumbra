import { beforeAll, describe, expect, test, vi } from "vitest";

const SRC = "precision mediump float;\nvarying vec2 vUvs;\nvoid main() {\n  gl_FragColor = vec4(1.0);\n}";
const ES3 = "#version 300 es\nin vec2 vUvs;\nout vec4 color;\nvoid main() { color = vec4(1.0); }";
const fake = (id, extra = {}) => ({
  id,
  uniforms: () => ({ [`${id}On`]: new Float32Array(1) }),
  declare: at => `float ${id}(vec2 uv) { return ${at.tex}(s, uv).r; }`,
  leave: at => `  ${at.out} *= ${id}(vUvs);`,
  ...extra
});
const shaderClass = (name, src, via = "_createFragmentShader") => {
  const cls = via === "fragmentShader" ? class { static fragmentShader = src; } : class { static _createFragmentShader() { return src; } };
  Object.defineProperty(cls, "name", { value: name });
  Object.defineProperty(cls, "defaultUniforms", { get: () => ({ ratio: 1 }), configurable: true });
  cls.create = function () { const s = new this(); s.uniforms = { ...this.defaultUniforms }; return s; };
  return cls;
};

let sp;
beforeAll(async () => {
  sp = await import("../../scripts/host/render/shader-patch.js");
  sp.registerPatch(fake("gobo"));
  sp.registerPatch(fake("spot"));
  sp.registerPatch(fake("mask", { rewrite: body => body.replace("vec4(1.0)", "vec4(0.5)") }));
});

describe("patchSource", () => {
  test("GLSL before main(), statements at its end, the body rewritten", () => {
    expect(sp.patchSource(SRC, ["mask"])).toBe("precision mediump float;\nvarying vec2 vUvs;\nfloat mask(vec2 uv) { return texture2D(s, uv).r; }\nvoid main() {\n  gl_FragColor = vec4(0.5);\n\n  gl_FragColor *= mask(vUvs);\n}");
  });
  test("GLSL 300 es: the declared output and texture()", () => {
    expect(sp.patchSource(ES3, ["gobo"])).toBe("#version 300 es\nin vec2 vUvs;\nout vec4 color;\nfloat gobo(vec2 uv) { return texture(s, uv).r; }\nvoid main() { color = vec4(1.0); \n  color *= gobo(vUvs);\n}");
  });
  test("patches go in PATCH_ORDER, in whatever order they are given", () => {
    const out = sp.patchSource(SRC, ["mask", "gobo", "spot"]);
    expect(out).toBe(sp.patchSource(SRC, ["gobo", "spot", "mask"]));
    expect(out.indexOf("*= gobo(")).toBeLessThan(out.indexOf("*= spot("));
    expect(out.indexOf("*= spot(")).toBeLessThan(out.indexOf("*= mask("));
  });
  test("a patch with transform rewrites the whole source", () => {
    sp.registerPatch(fake("projection", { transform: (src, at) => `${src.slice(0, at.declEnd)}\n// here${src.slice(at.declEnd)}` }));
    expect(sp.patchSource(SRC, ["projection"])).toBe(SRC.replace("vUvs;", "vUvs;\n// here"));
  });
  test("an id with no patch registered throws", async () => {
    vi.resetModules();
    const fresh = await import("../../scripts/host/render/shader-patch.js");
    expect(() => fresh.patchSource(SRC, ["gobo"])).toThrow(/no patch registered as "gobo"/);
  });
  test("no patches: the source", () => {
    expect(sp.patchSource(SRC, [])).toBe(SRC);
  });
  test.each([
    ["no source", undefined],
    ["no vUvs declaration", "void main() { gl_FragColor = vec4(vUvs, 0.0, 1.0); }"],
    ["no main()", "varying vec2 vUvs;"],
    ["main() never closes", "varying vec2 vUvs;\nvoid main() { gl_FragColor = vec4(1.0);"],
    ["GLSL 300 es with no output", "#version 300 es\nin vec2 vUvs;\nvoid main() { }"]
  ])("%s: null", (_label, src) => {
    expect(sp.patchSource(src, ["gobo"])).toBeNull();
  });
});

describe("registerPatch", () => {
  test("an id outside PATCH_ORDER, a second patch for an id, or a patch missing a part throws, naming it", async () => {
    expect(() => sp.registerPatch(fake("lift"))).toThrow(/"lift" has no place in PATCH_ORDER/);
    expect(() => sp.registerPatch(fake("gobo"))).toThrow(/"gobo" is registered already/);
    vi.resetModules();
    const fresh = await import("../../scripts/host/render/shader-patch.js");
    expect(() => fresh.registerPatch({ id: "mask", declare: () => "", leave: () => "" })).toThrow(/"mask" has no uniforms\(\)/);
    expect(() => fresh.registerPatch({ id: "mask", uniforms: () => ({}), declare: () => "" })).toThrow(/"mask" needs transform\(\), or declare\(\) and leave\(\)/);
  });
});

describe("patchedShader", () => {
  for (const via of ["_createFragmentShader", "fragmentShader"]) {
    test(`a class with ${via}: a subclass on the same path, with the patches' uniforms`, () => {
      const Base = shaderClass("Illum", SRC, via);
      const cls = sp.patchedShader(Base, ["gobo"]);
      expect(Object.getPrototypeOf(cls)).toBe(Base);
      expect(Object.hasOwn(cls, via)).toBe(true);
      expect(via === "fragmentShader" ? cls.fragmentShader : cls._createFragmentShader()).toBe(sp.patchSource(SRC, ["gobo"]));
      expect(Object.keys(cls.defaultUniforms)).toStrictEqual(["ratio", "goboOn"]);
      expect(cls.defaultUniforms.goboOn).not.toBe(cls.defaultUniforms.goboOn);
    });
  }
  test("named for what it carries and the class it started from; built once", () => {
    const Base = shaderClass("Illum", SRC);
    const cls = sp.patchedShader(Base, ["mask", "gobo"]);
    expect(cls.name).toBe("PenumbraGoboMaskIllum");
    expect(sp.rootShader(cls)).toBe(Base);
    expect(cls.penumbraPatches).toStrictEqual(["gobo", "mask"]);
    expect(sp.patchedShader(Base, ["gobo", "mask"])).toBe(cls);
    expect(sp.patchedShader(cls, ["mask"])).toBe(cls);
  });
  test("layerReport: each layer's shader, what its root source holds, and the caller's own fields", () => {
    const Base = shaderClass("Illum", SRC), cls = sp.patchedShader(Base, ["gobo"]);
    const unreadable = class Broken { static _createFragmentShader() { throw new Error("no source"); } };
    const source = { layers: { illumination: { shader: new cls() }, background: { mesh: { shader: new unreadable() } }, coloration: {} } };
    const report = sp.layerReport(source, shader => ({ has: Boolean(shader) }));
    expect(report.illumination).toMatchObject({ shaderClass: cls.name, layerKeys: "shader", has: true, fragHas: { vUvs: true, main: true, length: SRC.length } });
    expect(report.background.fragHas.error).toContain("no source");
    expect(report.coloration).toMatchObject({ shaderClass: "none", fragHas: "undefined", has: false });
  });
  test("a patch the class already carries is not applied again", () => {
    const cls = sp.patchedShader(sp.patchedShader(shaderClass("Illum", SRC), ["gobo"]), ["gobo", "mask"]);
    expect(cls._createFragmentShader().split("*= gobo(").length - 1).toBe(1);
    expect(cls.name).toBe("PenumbraGoboMaskIllum");
  });
  test("_createFragmentShader is asked again at each call; a source that stops matching comes back plain, with one warning", () => {
    let src = SRC;
    const cls = sp.patchedShader(class Live { static _createFragmentShader() { return src; } }, ["gobo"]);
    src = ES3;
    expect(cls._createFragmentShader()).toBe(sp.patchSource(ES3, ["gobo"]));
    src = "void main() {}";
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(cls._createFragmentShader()).toBe(src);
    expect(cls._createFragmentShader()).toBe(src);
    expect(spy.mock.calls.map(c => c[0])).toStrictEqual(["penumbra | shader-patch | Live keeps its own shader, without gobo: unexpected fragment source at a later call (via _createFragmentShader)"]);
    spy.mockRestore();
  });
  test("no class: as given", () => {
    expect(sp.patchedShader(null, ["gobo"])).toBeNull();
  });
  test("a source that cannot take the patch: the class as given, one warning, the reason in patchReport()", () => {
    const NoUvs = shaderClass("NoUvs", "void main() { gl_FragColor = vec4(1.0); }");
    const NoSource = class NoSource {};
    const Throws = class Throws { static _createFragmentShader() { throw new Error("boom"); } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect([NoUvs, NoSource, Throws].map(c => sp.patchedShader(c, ["mask"]))).toStrictEqual([NoUvs, NoSource, Throws]);
    expect(sp.patchedShader(NoUvs, ["mask"])).toBe(NoUvs);
    expect(spy.mock.calls.map(c => c[0])).toStrictEqual([
      "penumbra | shader-patch | NoUvs keeps its own shader, without mask: unexpected fragment source (via _createFragmentShader)",
      "penumbra | shader-patch | NoSource keeps its own shader, without mask: no fragment source (_createFragmentShader: undefined, fragmentShader: undefined)",
      "penumbra | shader-patch | Throws keeps its own shader, without mask: Error: boom"
    ]);
    spy.mockRestore();
    expect(sp.patchReport().failures.mask).toMatchObject({
      NoUvs: "unexpected fragment source (via _createFragmentShader)",
      NoSource: "no fragment source (_createFragmentShader: undefined, fragmentShader: undefined)",
      Throws: "Error: boom"
    });
  });
});

describe("ensurePatched", () => {
  test("a mesh whose shader lacks the patch gets the patched class, its uniform values kept, on the mesh and the layer", () => {
    const Base = shaderClass("Late", SRC);
    const shader = Base.create();
    shader.uniforms.ratio = 7;
    const source = { layers: { coloration: { shader } } }, mesh = { shader };
    const spy = vi.spyOn(console, "debug").mockImplementation(() => {});
    expect(sp.ensurePatched(source, "coloration", mesh, ["gobo"])).toBe(true);
    expect(mesh.shader).toBeInstanceOf(sp.patchedShader(Base, ["gobo"]));
    expect(source.layers.coloration.shader).toBe(mesh.shader);
    expect(mesh.shader.uniforms.ratio).toBe(7);
    expect(sp.ensurePatched(source, "coloration", mesh, ["gobo"])).toBe(false);
    expect(sp.ensurePatched({}, "coloration", { shader: Base.create() }, ["gobo"])).toBe(true);
    expect(sp.patchReport().swaps).toStrictEqual({ gobo: { Late: 2 } });
    expect(spy.mock.calls).toStrictEqual([["penumbra | shader-patch | shader swapped at draw: Late -> PenumbraGoboLate"]]);
    spy.mockRestore();
  });
  test("no mesh, no shader, or a class that cannot be patched: nothing", () => {
    expect(sp.ensurePatched({}, "coloration", null, ["gobo"])).toBe(false);
    expect(sp.ensurePatched({}, "coloration", { shader: {} }, ["gobo"])).toBe(false);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const shader = shaderClass("NoUvs2", "void main() {}").create();
    const mesh = { shader };
    expect(sp.ensurePatched({}, "coloration", mesh, ["gobo"])).toBe(false);
    spy.mockRestore();
    expect(mesh.shader).toBe(shader);
  });
});

test("layerShaders: the shader on each layer or on its mesh, and none for a layer without one", async () => {
  const { layerShaders } = await import("../../scripts/host/render/shader-patch.js");
  const onLayer = { uniforms: {} }, onMesh = { uniforms: {} };
  expect(layerShaders({ layers: { background: { shader: onLayer }, coloration: { mesh: { shader: onMesh } }, illumination: {} } })).toEqual([onLayer, onMesh]);
  expect(layerShaders({})).toEqual([]);
});
