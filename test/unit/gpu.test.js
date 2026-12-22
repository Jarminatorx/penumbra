import { beforeEach, describe, expect, test } from "vitest";
import { copySortKeys, dropTarget, halfFloatTargets, keepAfter, keepBefore, keepFirst, keepLast, restoreTargetAfter, setSortKeys, sizedTarget, targetFits } from "../../scripts/host/render/gpu.js";

const HALF_FLOAT = 5131, UNSIGNED_BYTE = 5121;
let made;

function makeTexture({ width, height, resolution = 1, type = UNSIGNED_BYTE }) {
  const rt = {
    width, height, resolution, destroyed: false, baseTexture: { type, destroyed: false }, resizes: 0,
    resize(w, h) { this.width = w; this.height = h; this.resizes++; },
    destroy(withBase) { this.destroyed = true; this.destroyedBase = withBase; this.baseTexture = null; },
  };
  made.push(rt);
  return rt;
}

beforeEach(() => {
  made = [];
  globalThis.PIXI = { RenderTexture: { create: makeTexture } };
});

describe("a render texture of a wanted size", () => {
  test("none yet: a new one, at pixel density 1 and PIXI's own type", () => {
    const rt = sizedTarget(null, 64, 32);
    expect(rt).toMatchObject({ width: 64, height: 32, resolution: 1 });
    expect(made).toHaveLength(1);
  });
  test("the same size: the same texture, untouched", () => {
    const rt = sizedTarget(null, 64, 32);
    expect(sizedTarget(rt, 64, 32)).toBe(rt);
    expect(rt.resizes).toBe(0);
    expect(made).toHaveLength(1);
  });
  test("another size: the same texture, resized", () => {
    const rt = sizedTarget(null, 64, 32);
    expect(sizedTarget(rt, 80, 48)).toBe(rt);
    expect(rt).toMatchObject({ width: 80, height: 48, resizes: 1 });
  });
  test("a destroyed one: a new texture", () => {
    const rt = sizedTarget(null, 64, 32);
    rt.destroy(true);
    const next = sizedTarget(rt, 64, 32);
    expect(next).not.toBe(rt);
    expect(next.destroyed).toBe(false);
  });
  test.each([
    ["pixel density", { resolution: 0.5 }, { resolution: 1 }],
    ["type", { type: HALF_FLOAT }, { type: UNSIGNED_BYTE }],
  ])("another %s: a new texture, and the old one destroyed with its base", (name, first, second) => {
    const rt = sizedTarget(null, 64, 32, first);
    const next = sizedTarget(rt, 64, 32, second);
    expect(next).not.toBe(rt);
    expect(next).toMatchObject({ width: 64, height: 32 });
    expect(rt).toMatchObject({ destroyed: true, destroyedBase: true });
  });
  test("with no type asked, a texture of any type is kept", () => {
    const rt = sizedTarget(null, 64, 32, { type: HALF_FLOAT });
    expect(sizedTarget(rt, 64, 32)).toBe(rt);
  });
  test("a texture fits when it is live and of that size", () => {
    const rt = sizedTarget(null, 64, 32);
    expect(targetFits(rt, 64, 32)).toBe(true);
    expect(targetFits(rt, 64, 48)).toBe(false);
    expect(targetFits(null, 64, 32)).toBe(false);
    rt.destroy(true);
    expect(targetFits(rt, 64, 32)).toBe(false);
  });
});

describe("dropping a render texture", () => {
  test("destroys it with its base texture and answers null", () => {
    const rt = sizedTarget(null, 8, 8);
    expect(dropTarget(rt)).toBeNull();
    expect(rt).toMatchObject({ destroyed: true, destroyedBase: true });
  });
  test("leaves a destroyed one and a missing one alone", () => {
    const rt = sizedTarget(null, 8, 8);
    rt.destroy(true);
    rt.destroy = () => { throw new Error("destroyed twice"); };
    expect(dropTarget(rt)).toBeNull();
    expect(dropTarget(null)).toBeNull();
    expect(dropTarget(undefined)).toBeNull();
  });
});

describe("half-float targets", () => {
  const renderer = (webGLVersion, colorBufferFloat, extension) => ({ context: { webGLVersion, extensions: { colorBufferFloat } }, gl: { getExtension: name => (name === "EXT_color_buffer_float" ? extension : null) } });
  test("WebGL 2 with the extension PIXI found", () => expect(halfFloatTargets(renderer(2, {}, null))).toBe(true));
  test("WebGL 2 with the extension found on asking", () => expect(halfFloatTargets(renderer(2, null, {}))).toBe(true));
  test("WebGL 2 without the extension", () => expect(halfFloatTargets(renderer(2, null, null))).toBe(false));
  test("WebGL 1, whatever it offers", () => expect(halfFloatTargets(renderer(1, {}, {}))).toBe(false));
});

describe("keeping the render target", () => {
  const frame = name => ({ name, clone() { return { name, copy: true }; } });
  const rendererWith = current => {
    const binds = [];
    return { binds, renderTexture: { current, sourceFrame: frame("source"), destinationFrame: frame("destination"), bind(...args) { binds.push(args); this.current = args[0]; } } };
  };
  test("a texture bound before comes back with the frames it had", () => {
    const was = makeTexture({ width: 4, height: 4 }), r = rendererWith(was);
    expect(restoreTargetAfter(r, () => { r.renderTexture.bind(makeTexture({ width: 8, height: 8 })); return "drawn"; })).toBe("drawn");
    expect(r.binds.at(-1)).toEqual([was, { name: "source", copy: true }, { name: "destination", copy: true }]);
  });
  test("the screen bound before comes back as the screen", () => {
    const r = rendererWith(null);
    restoreTargetAfter(r, () => r.renderTexture.bind(makeTexture({ width: 8, height: 8 })));
    expect(r.binds.at(-1)).toEqual([null]);
  });
  test("a texture destroyed during the draw gives way to the screen", () => {
    const was = makeTexture({ width: 4, height: 4 }), r = rendererWith(was);
    restoreTargetAfter(r, () => was.destroy(true));
    expect(r.binds.at(-1)).toEqual([null]);
  });
  test("a draw that throws still gets its target put back, and the error passes on", () => {
    const was = makeTexture({ width: 4, height: 4 }), r = rendererWith(was);
    expect(() => restoreTargetAfter(r, () => { throw new Error("draw failed"); })).toThrow("draw failed");
    expect(r.binds.at(-1)[0]).toBe(was);
  });
});

describe("keeping a part in its place in a container", () => {
  const container = name => ({
    name, children: [], moves: 0,
    addChild(c) { if (c.parent) c.parent.removeChild(c); this.children.push(c); c.parent = this; this.moves++; return c; },
    addChildAt(c, i) { if (c.parent) c.parent.removeChild(c); this.children.splice(i, 0, c); c.parent = this; this.moves++; return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parent = null; },
  });
  const names = box => box.children.map(c => c.name);
  let box, a, b, part;
  beforeEach(() => {
    box = container("box"); a = { name: "a" }; b = { name: "b" }; part = { name: "part" };
    box.addChild(a); box.addChild(b);
    box.moves = 0;
  });

  test("first: moved to the front, then left there", () => {
    keepFirst(box, part);
    expect(names(box)).toEqual(["part", "a", "b"]);
    keepFirst(box, part);
    expect(box.moves).toBe(1);
  });
  test("last: moved to the end, then left there", () => {
    keepLast(box, part);
    expect(names(box)).toEqual(["a", "b", "part"]);
    keepLast(box, part);
    expect(box.moves).toBe(1);
  });
  test("before a sibling, from another container and from the far side of the sibling", () => {
    container("other").addChild(part);
    keepBefore(box, part, b);
    expect(names(box)).toEqual(["a", "part", "b"]);
    keepBefore(box, part, a);
    expect(names(box)).toEqual(["part", "a", "b"]);
    keepBefore(box, part, a);
    expect(box.moves).toBe(2);
  });
  test("after a sibling, from before it and from the end", () => {
    keepFirst(box, part);
    keepAfter(box, part, a);
    expect(names(box)).toEqual(["a", "part", "b"]);
    keepAfter(box, part, b);
    expect(names(box)).toEqual(["a", "b", "part"]);
    keepAfter(box, part, b);
    expect(box.moves).toBe(3);
  });
  test("a sibling that is not in the container is an error", () => {
    expect(() => keepBefore(box, part, { name: "stranger" })).toThrow("not in the container");
    expect(() => keepAfter(box, part, { name: "stranger" })).toThrow("not in the container");
  });
});

describe("sort keys", () => {
  test("an object takes the keys its neighbour holds as numbers, and keeps its own for the rest", () => {
    const object = { zIndex: 1, sort: 2, elevation: 3, sortLayer: 4 };
    copySortKeys(object, { zIndex: 10, sort: 20, elevation: undefined });
    expect(object).toEqual({ zIndex: 10, sort: 20, elevation: 3, sortLayer: 4 });
  });
  test("a key that already matches is not written, so the container is not sorted again", () => {
    let writes = 0;
    const object = { get zIndex() { return 7; }, set zIndex(value) { writes++; } };
    copySortKeys(object, { zIndex: 7 });
    expect(writes).toBe(0);
  });
  test("one value for every key", () => {
    const object = {};
    setSortKeys(object, -1000);
    expect(object).toEqual({ zIndex: -1000, sort: -1000, elevation: -1000, sortLayer: -1000 });
  });
});
