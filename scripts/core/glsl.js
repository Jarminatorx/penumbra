const MESH_POSITION = "vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0)";

/**
 * The vertex shader of a mesh PIXI draws in its container's coordinates. Each `[type, attribute, varying]` in `pass`
 * reaches the fragment shader unchanged. `world` passes the vertex's own place as vWorld.
 */
export function meshVert(pass = [], { world = true } = {}) {
  const passed = world ? [["vec2", "aVertexPosition", "vWorld"], ...pass] : pass;
  const attributes = [["vec2", "aVertexPosition"], ...pass];
  return `
precision highp float;
${attributes.map(([type, attribute]) => `attribute ${type} ${attribute};`).join("\n")}
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
${passed.map(([type, , varying]) => `varying ${type} ${varying};`).join("\n")}
void main() {
${passed.map(([, attribute, varying]) => `  ${varying} = ${attribute};`).join("\n")}
  gl_Position = ${MESH_POSITION};
}`;
}
