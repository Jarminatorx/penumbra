// The order and number of the calls into WebGL, which PIXI's own compile must match to find the program done.
import { beforeEach, expect, test, vi } from "vitest";

let calls, polls, parallel, lost;
const gl = {
  VERTEX_SHADER: "vertex", FRAGMENT_SHADER: "fragment", ACTIVE_ATTRIBUTES: "attributes", LINK_STATUS: "link",
  getExtension: () => parallel, isContextLost: () => lost,
  createShader: type => type, shaderSource: (s, source) => calls.push(`${s} ${source}`), compileShader() {}, deleteShader: s => calls.push(`delete ${s}`),
  createProgram: () => ({}), attachShader() {}, bindAttribLocation: (p, i, name) => calls.push(`bind ${i} ${name}`), linkProgram: () => calls.push("link"),
  deleteProgram: () => calls.push("delete program"),
  getProgramParameter: (p, what) => (what === "attributes" ? 2 : what === "done" ? ++polls > 2 : true),
  getActiveAttrib: (p, i) => ({ name: ["b", "a"][i] })
};
globalThis.canvas = { app: { renderer: { gl } } };
globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);
const { compileAhead } = await import("../../scripts/host/render/compile-ahead.js");
const settle = () => new Promise(resolve => setTimeout(resolve, 40));

beforeEach(() => { calls = []; polls = 0; lost = false; parallel = { COMPLETION_STATUS_KHR: "done" }; });

test("links twice as PIXI does, the second time with the attributes in order, and once for a program", async () => {
  const program = { vertexSrc: "V", fragmentSrc: "F" };
  compileAhead([program]);
  compileAhead([program]);
  await settle();
  expect(calls).toStrictEqual(["vertex V", "fragment F", "link", "bind 0 a", "bind 1 b", "link", "delete program", "delete program", "delete vertex", "delete fragment"]);
});

test("does nothing where the browser would compile it at once and freeze", async () => {
  parallel = null;
  compileAhead([{ vertexSrc: "V", fragmentSrc: "F" }]);
  await settle();
  expect(calls).toStrictEqual([]);
});

test("stops when the graphics context is lost", async () => {
  lost = true;
  const spy = vi.spyOn(console, "error");
  compileAhead([{ vertexSrc: "V", fragmentSrc: "F" }]);
  await settle();
  expect(calls).toStrictEqual(["vertex V", "fragment F", "link"]);
  expect(spy).not.toHaveBeenCalled();
});
