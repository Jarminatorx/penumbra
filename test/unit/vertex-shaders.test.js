import { expect, test } from "vitest";
import { SIMPLE_VERT } from "../../scripts/core/bounce-mesh.js";
import { VERTEX } from "../../scripts/effects/volumes/shader.js";

const vision = await import("../../scripts/effects/soft-shadows/vision.js?expose=SOFT_VISION_VERT,REVEAL_VERT");
const exposure = await import("../../scripts/effects/exposure.js?expose=VERT");

// Statement order and layout are free; what a shader declares and assigns is pinned.
const statements = source => source.replace(/\/\/.*$/gm, "").split(/[;{}]/).map(part => part.replace(/\s+/g, " ").trim()).filter(Boolean).sort();

test.each([
  ["Bounce's lift and seeing meshes", SIMPLE_VERT],
  ["Volumetrics' air", VERTEX],
  ["the soft vision mesh", vision.__exposed.SOFT_VISION_VERT],
  ["a token revealed over a low wall's shadow", vision.__exposed.REVEAL_VERT],
  ["Exposure's screen quad", exposure.__exposed.VERT],
])("the vertex shader of %s", (name, source) => {
  expect(statements(source)).toMatchSnapshot();
});

test("Volumetrics' wall test finds the position line it replaces", () => {
  expect(VERTEX).toContain("gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);");
});
