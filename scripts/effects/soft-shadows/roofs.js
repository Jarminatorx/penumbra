import { buildBuffers, buildHullBuffers, WEDGE_FRAG, WEDGE_VERT, WEDGE_VERT_HULL } from "../../core/soft-shadows/mask-meshes.js";
import { FINITE_STEPS } from "../../core/soft-shadows/geometry.js";
import { castRoofs, edgesMesh, PATCH_MARK, piecesMesh, ROOF_EDGE, ROOF_FILL, ROOF_PATCH, ROOF_SUM, surfaceKey } from "../../core/soft-shadows/roofs.js";
import { dropTarget, sizedTarget } from "../../host/render/gpu.js";
import { makeMesh } from "./walls.js";

// A light's roofs in its mask: st.roofs is { key, surfaces, openings, patches, mark, shadows, parts }, or null.

const placed = () => ({ uRect: new Float32Array(4), uSize: new Float32Array(2) });

function pieceMesh(pieces, { vert, frag }, uniforms, blend = PIXI.BLEND_MODES.ADD) {
  const { aPos, index } = piecesMesh(pieces, PIXI.utils.earcut);
  const geometry = new PIXI.Geometry().addAttribute("aPos", aPos, 2).addIndex(index);
  return makeMesh(geometry, PIXI.Shader.from(vert, frag, uniforms), blend);
}

function wallMesh(walls, bulb, maskRect) {
  if (!walls.length) return null;
  const graph = { edges: walls, faces: [] }, far = !!bulb.dir;
  const b = far ? buildHullBuffers(graph, bulb, maskRect) : buildBuffers(graph, () => []).wedge;
  const geometry = new PIXI.Geometry()
    .addAttribute("aSegment", b.aSegment, 4).addAttribute("aInfo", b.aInfo, 4).addAttribute("aFaces", b.aFaces, 2)
    .addAttribute("aBounds", b.aBounds, 4).addIndex(b.index);
  if (far) geometry.addAttribute("aPos", b.aPos, 2);
  return makeMesh(geometry, PIXI.Shader.from(far ? WEDGE_VERT_HULL : WEDGE_VERT, WEDGE_FRAG, { ...placed(), uLight: new Float32Array(4), uFar: new Float32Array(3), uCFace: 0, uLightZ: 1e30, uFloor: 0, uMaxSteps: FINITE_STEPS }), PIXI.BLEND_MODES.ADD);
}

function patchMesh(patches) {
  const mesh = pieceMesh(patches.map(outer => ({ outer, holes: [] })), ROOF_PATCH, { ...placed(), uWalls: PIXI.Texture.EMPTY });
  mesh.state.blend = false;
  return mesh;
}

function shadowMeshes({ pieces, edges, view }) {
  const { aPos, aEdge, index } = edgesMesh(edges, view);
  const geometry = new PIXI.Geometry().addAttribute("aPos", aPos, 2).addAttribute("aEdge", aEdge, 4).addIndex(index);
  const uniforms = { ...placed(), uFill: PIXI.Texture.EMPTY, uView: new Float32Array([view.ox, view.oy, view.grow, view.rho]) };
  return { fill: pieceMesh(pieces, ROOF_FILL, placed()), edges: makeMesh(geometry, PIXI.Shader.from(ROOF_EDGE.vert, ROOF_EDGE.frag, uniforms), PIXI.BLEND_MODES.ADD) };
}

function destroyMesh(mesh) {
  if (!mesh) return;
  const { geometry } = mesh;
  mesh.destroy(); geometry.destroy();
}

export function releaseRoofs(st) {
  if (!st.roofs) return;
  st.roofs.released = true;
  for (const { fill, edges } of st.roofs.shadows) { destroyMesh(fill); destroyMesh(edges); }
  for (const part of st.roofs.parts) { destroyMesh(part.patch); destroyMesh(part.walls); destroyMesh(part.rims); }
  destroyMesh(st.roofs.mark);
  st.roofs = null;
}

// `segments` are the light's walls, moving ones too, and `wallsKey` stands for them.
export function roofsFor(st, surfaces, bulb, segments, wallsKey, maskRect) {
  if (!surfaces.length) { releaseRoofs(st); return null; }
  const key = `${surfaceKey(surfaces)}|${bulb.dir?.join(",") ?? `${bulb.x},${bulb.y}`}|${bulb.r}|${bulb.z}|${bulb.floor}|${wallsKey}|${maskRect.join(",")}`;
  if (st.roofs?.key === key) return st.roofs;
  releaseRoofs(st);
  const { surfaces: reaching, solids, openings } = castRoofs(surfaces, bulb, segments, globalThis.ClipperLib);
  const patches = openings.flatMap(o => o.patches);
  st.roofs = {
    key, surfaces: reaching, openings, patches,
    mark: patches.length ? pieceMesh(patches.map(outer => ({ outer, holes: [] })), PATCH_MARK, placed()) : null,
    shadows: solids.map(shadowMeshes),
    parts: openings.map(o => ({ lightZ: o.lightZ, patch: patchMesh(o.patches), walls: wallMesh(o.walls.filter(w => w.part === "apart"), bulb, maskRect), rims: wallMesh(o.walls.filter(w => w.part === "adds"), bulb, maskRect) }))
  };
  return st.roofs;
}

// One roof's part of a mask is made in these before it goes in: the walls under it or its hard shadow, and its soft
// edges. Shared by every light.
let under = null, softened = null;
export function dropRoofTarget() { under = dropTarget(under); softened = dropTarget(softened); }

let nothing = null, sum = null;
const sumMesh = () => (sum ??= pieceMesh([{ outer: [0, 0, 1, 0, 1, 1, 0, 1], holes: [] }], ROOF_SUM, { ...placed(), uFill: PIXI.Texture.EMPTY, uEdges: PIXI.Texture.EMPTY }, PIXI.BLEND_MODES.NORMAL));

const WHOLE = new Float32Array([0, 0, 1, 1]);

function cleared(rt, target) {
  const out = sizedTarget(rt, target.width, target.height);
  out.baseTexture.clearColor = [0, 0, 0, 0];
  return out;
}

// Over the finished walls: each roof's patches of light, the lowest roof first, then every roof's shadow. `aim(mesh)`
// gives a wall mesh its light.
export function drawRoofs(renderer, target, { roofs, rect, uniforms }, aim) {
  const draw = (mesh, renderTexture, clear, own = {}) => {
    Object.assign(mesh.shader.uniforms, { uRect: rect, uSize: uniforms.uSize, ...own });
    renderer.render(mesh, { renderTexture, clear });
  };
  // A roof's walls, through its patches: in place of what the mask held, or added to it.
  const drawPart = ({ patch, lightZ }, walls, blend) => {
    under = cleared(under, target);
    if (walls) { aim(walls); walls.shader.uniforms.uLightZ = lightZ; }
    renderer.render(walls ?? (nothing ??= new PIXI.Container()), { renderTexture: under, clear: true });
    patch.state.blend = blend;
    draw(patch, target, false, { uWalls: under });
  };
  for (const part of roofs.parts) drawPart(part, part.walls, false);
  for (const { fill, edges } of roofs.shadows) {
    under = cleared(under, target);
    softened = cleared(softened, target);
    draw(fill, under, true);
    if (roofs.mark) draw(roofs.mark, under, false);
    draw(edges, softened, true, { uFill: under });
    // Only red: a limited wall's share, in green, is counted on its own.
    const { gl } = renderer;
    gl.colorMask(true, false, false, false);
    try { draw(sumMesh(), target, false, { uRect: WHOLE, uFill: under, uEdges: softened }); }
    finally { gl.colorMask(true, true, true, true); }
  }
  for (const part of roofs.parts) if (part.rims) drawPart(part, part.rims, true);
}
