import { expect, test } from "vitest";
import { meshVert } from "../../scripts/core/glsl.js";

const lines = source => source.split("\n").map(line => line.trim()).filter(Boolean);

test("with nothing passed, a mesh's vertex shader gives the fragment shader the vertex's own place", () => {
  expect(lines(meshVert())).toEqual([
    "precision highp float;",
    "attribute vec2 aVertexPosition;",
    "uniform mat3 projectionMatrix;",
    "uniform mat3 translationMatrix;",
    "varying vec2 vWorld;",
    "void main() {",
    "vWorld = aVertexPosition;",
    "gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);",
    "}",
  ]);
});

test("each attribute passed is declared, given a varying and assigned to it", () => {
  const source = lines(meshVert([["float", "aDepthValue", "vDepth"], ["vec4", "aFade", "vFade"]]));
  expect(source).toEqual(expect.arrayContaining([
    "attribute float aDepthValue;", "attribute vec4 aFade;", "varying float vDepth;", "varying vec4 vFade;", "vDepth = aDepthValue;", "vFade = aFade;", "varying vec2 vWorld;",
  ]));
});

test("without the world place, vWorld is neither declared nor assigned", () => {
  const source = meshVert([["vec2", "aTextureCoord", "vUv"]], { world: false });
  expect(source).not.toContain("vWorld");
  expect(lines(source)).toContain("vUv = aTextureCoord;");
});
