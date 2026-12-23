import { buildHullBuffers, WEDGE_FRAG, WEDGE_VERT_HULL } from "../../core/soft-shadows/mask-meshes.js";
import { FINITE_STEPS } from "../../core/soft-shadows/geometry.js";
import { castRoofs, edgesMesh, piecesMesh, ROOF_EDGE, ROOF_FILL, ROOF_PATCH, ROOF_SUM, surfaceKey } from "../../core/soft-shadows/roofs.js";
import { dropTarget, sizedTarget } from "../../host/render/gpu.js";
import { makeMesh } from "./walls.js";

// A light's roofs in its mask: st.roofs is { key, surfaces, openings, patches, shadows, parts }, or null.

const placed = () => ({ uRect: new Float32Array(4), uSize: new Float32Array(2) });

function pieceMesh(pieces, { vert, frag }, uniforms) {
  const { aPos, index } = piecesMesh(pieces, PIXI.utils.earcut);
  const geometry = new PIXI.Geometry().addAttribute("aPos", aPos, 2).addIndex(index);
  return makeMesh(geometry, PIXI.Shader.from(vert, frag, uniforms), PIXI.BLEND_MODES.ADD);
}

function wallMesh(walls, bulb, maskRect) {
  if (!walls.length) return null;
  const b = buildHullBuffers({ edges: walls, faces: [] }, bulb, maskRect);
  const geometry = new PIXI.Geometry()
    .addAttribute("aSegment", b.aSegment, 4).addAttribute("aInfo", b.aInfo, 4).addAttribute("aFaces", b.aFaces, 2)
    .addAttribute("aBounds", b.aBounds, 4).addAttribute("aPos", b.aPos, 2).addIndex(b.index);
  return makeMesh(geometry, PIXI.Shader.from(WEDGE_VERT_HULL, WEDGE_FRAG, { ...placed(), uLight: new Float32Array(4), uFar: new Float32Array(3), uCFace: 0, uLightZ: 1e30, uFloor: 0, uMaxSteps: FINITE_STEPS }), PIXI.BLEND_MODES.ADD);
}

function patchMesh(patches) {
  const mesh = pieceMesh(patches.map(outer => ({ outer, holes: [] })), ROOF_PATCH, { ...placed(), uWalls: PIXI.Texture.EMPTY });
  mesh.state.blend = false;
  return mesh;
}

function shadowMeshes({ pieces, edges, view }, { dir }) {
  const { aPos, aEdge, index } = edgesMesh(edges, view);
  const geometry = new PIXI.Geometry().addAttribute("aPos", aPos, 2).addAttribute("aEdge", aEdge, 4).addIndex(index);
  const uniforms = { ...placed(), uFill: PIXI.Texture.EMPTY, uFar: new Float32Array(dir), uView: new Float32Array([view.run, view.rise, view.r, view.near / 2]) };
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
  for (const part of st.roofs.parts) { destroyMesh(part.patch); destroyMesh(part.walls); }
  st.roofs = null;
}

// Only a far light has roofs: their shadows run along its parallel rays. `segments` are its walls, moving ones too, and
// `wallsKey` stands for them.
export function roofsFor(st, surfaces, bulb, segments, wallsKey, maskRect) {
  if (!surfaces.length || !bulb.dir) { releaseRoofs(st); return null; }
  const key = `${surfaceKey(surfaces)}|${bulb.dir.join(",")}|${bulb.r}|${bulb.z}|${bulb.floor}|${wallsKey}|${maskRect.join(",")}`;
  if (st.roofs?.key === key) return st.roofs;
  releaseRoofs(st);
  const { surfaces: reaching, solids, openings } = castRoofs(surfaces, bulb, segments, globalThis.ClipperLib);
  st.roofs = {
    key, surfaces: reaching, openings, patches: openings.flatMap(o => o.patches),
    shadows: solids.map(solid => shadowMeshes(solid, bulb)),
    parts: openings.map(o => ({ patch: patchMesh(o.patches), walls: wallMesh(o.walls, bulb, maskRect) }))
  };
  return st.roofs;
}

// One roof's part of a mask is made in these before it goes in: the walls under it or its hard shadow, and its soft
// edges. Shared by every light.
let under = null, softened = null;
export function dropRoofTarget() { under = dropTarget(under); softened = dropTarget(softened); }

let nothing = null, sum = null;
const sumMesh = () => (sum ??= pieceMesh([{ outer: [0, 0, 1, 0, 1, 1, 0, 1], holes: [] }], ROOF_SUM, { ...placed(), uFill: PIXI.Texture.EMPTY, uEdges: PIXI.Texture.EMPTY }));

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
  for (const { patch, walls } of roofs.parts) {
    under = cleared(under, target);
    if (walls) aim(walls);
    renderer.render(walls ?? (nothing ??= new PIXI.Container()), { renderTexture: under, clear: true });
    draw(patch, target, false, { uWalls: under });
  }
  for (const { fill, edges } of roofs.shadows) {
    under = cleared(under, target);
    softened = cleared(softened, target);
    draw(fill, under, true);
    draw(edges, softened, true, { uFill: under });
    draw(sumMesh(), target, false, { uRect: WHOLE, uFill: under, uEdges: softened });
  }
}
