import { buildHullBuffers, WEDGE_FRAG, WEDGE_VERT_HULL } from "../../core/soft-shadows/mask-meshes.js";
import { FINITE_STEPS } from "../../core/soft-shadows/geometry.js";
import { castRoofs, piecesMesh, ROOF_PATCH, SOLID_ROOF, surfaceKey } from "../../core/soft-shadows/roofs.js";
import { dropTarget, sizedTarget } from "../../host/render/gpu.js";
import { makeMesh } from "./walls.js";

// A light's roofs in its mask: st.roofs is { key, surfaces, openings, patches, solid, parts }, or null.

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

function destroyMesh(mesh) {
  if (!mesh) return;
  const { geometry } = mesh;
  mesh.destroy(); geometry.destroy();
}

export function releaseRoofs(st) {
  if (!st.roofs) return;
  destroyMesh(st.roofs.solid);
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
  const { solids, openings } = castRoofs(surfaces, bulb, segments);
  st.roofs = {
    key, surfaces, openings, patches: openings.flatMap(o => o.patches),
    solid: pieceMesh(solids, SOLID_ROOF, placed()),
    parts: openings.map(o => ({ patch: patchMesh(o.patches), walls: wallMesh(o.walls, bulb, maskRect) }))
  };
  return st.roofs;
}

// The shadows of the walls under one roof, drawn here before its patches take them. Shared by every light.
let wallsUnder = null;
export function dropRoofTarget() { wallsUnder = dropTarget(wallsUnder); }

let nothing = null;

// Over the finished walls: each roof's patches of light, the lowest roof first, then every roof's shadow. `aim(mesh)`
// gives a wall mesh its light.
export function drawRoofs(renderer, target, { roofs, rect, uniforms }, aim) {
  const aimPiece = mesh => { mesh.shader.uniforms.uRect = rect; mesh.shader.uniforms.uSize = uniforms.uSize; };
  for (const { patch, walls } of roofs.parts) {
    wallsUnder = sizedTarget(wallsUnder, target.width, target.height);
    wallsUnder.baseTexture.clearColor = [0, 0, 0, 0];
    if (walls) aim(walls);
    renderer.render(walls ?? (nothing ??= new PIXI.Container()), { renderTexture: wallsUnder, clear: true });
    aimPiece(patch);
    patch.shader.uniforms.uWalls = wallsUnder;
    renderer.render(patch, { renderTexture: target, clear: false });
  }
  aimPiece(roofs.solid);
  renderer.render(roofs.solid, { renderTexture: target, clear: false });
}
