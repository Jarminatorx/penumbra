import { dropTarget, sizedTarget } from "../../host/render/gpu.js";
import { SOFT_FRAGMENT, SOFT_VERTEX, VERTEX, defaultUniforms, fragmentSource } from "./shader.js";
import { qualityKey, volumeQuality } from "./setup.js";

// PIXI caches programs by source: one compile per part and quality.
function makeShader(part) {
  return PIXI.Shader.from(VERTEX, fragmentSource({ part, maxSamples: volumeQuality().maxSamples }), defaultUniforms());
}

// The air's alpha is its own brightness, so it covers a little of what it lies on. Added on top, it washed the map out.
const overBlend = () => PIXI.BLEND_MODES.NORMAL;

// holder → mask (the lit shape, full resolution) and inner (masked by it). At resolution 1 inner holds one mesh.
// Below 1 it holds a quad showing `rt` (rays, mist, glow from a detached mesh) and a full-resolution motes mesh.
export function makeEntry() {
  const q = qualityKey();
  const reduced = volumeQuality().resolution < 1;
  const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(8), 2)
    .addAttribute("aDepthValue", new Float32Array(4), 1).addIndex(new Uint16Array(6));
  const mesh = new PIXI.Mesh(geometry, makeShader(reduced ? "soft" : "all"));
  mesh.blendMode = reduced ? PIXI.BLEND_MODES.ADD : overBlend();
  mesh.eventMode = "none";
  const mask = new PIXI.Graphics();
  mask.eventMode = "none";
  const inner = new PIXI.Container();
  inner.eventMode = "none";
  inner.mask = mask;
  const holder = new PIXI.Container();
  holder.eventMode = "none";
  holder.addChild(mask, inner);
  const e = {
    holder, inner, mask, geometry, mesh, meshes: [mesh], quality: q, reduced,
    rt: null, quad: null, motes: null,
    // What sync.js last built it from.
    key: null, points: null, pointCount: null, obj: null, shaded: false, edge: 0,
    // build.js: the light's frame.
    doc: null, rect: null, beam: null, origin: null, floorZ: 0, maskPts: null, walls: 0, wallZ: [], intensity: null,
    // draw.js: what a frame keeps for the next.
    samples: null, shadeRect: null, goboRect: null, goboOn: false, viewKey: null, drawnOnce: false
  };
  if (reduced) {
    e.rt = sizedTarget(null, 16, 16);
    const corners = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(8), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 2, 1, 3]));
    e.quad = new PIXI.Mesh(corners, PIXI.Shader.from(SOFT_VERTEX, SOFT_FRAGMENT, { ...defaultUniforms(), uAir: e.rt }));
    e.quad.blendMode = overBlend();
    e.quad.eventMode = "none";
    e.motes = new PIXI.Mesh(geometry, makeShader("motes"));
    e.motes.blendMode = overBlend();
    e.motes.eventMode = "none";
    e.meshes.push(e.motes, e.quad);
    inner.addChild(e.quad, e.motes);
  } else {
    inner.addChild(mesh);
  }
  return e;
}

const entries = new Map();   // light id → entry

export const entryOf = id => entries.get(id);
export const entryCount = () => entries.size;
export const entriesById = () => entries.entries();

export function addEntry(id, e) {
  entries.set(id, e);
}

export function keepOnly(ids) {
  for (const [id, e] of entries) {
    if (!ids.has(id)) { destroyEntry(e); entries.delete(id); }
  }
}

export function clearEntries() {
  for (const e of entries.values()) destroyEntry(e);
  entries.clear();
}

export function destroyEntry(e) {
  e.holder.parent?.removeChild(e.holder);
  e.inner.mask = null;
  if (e.reduced) e.mesh.destroy();   // detached: not destroyed with the holder
  const corners = e.quad?.geometry;
  e.holder.destroy({ children: true });
  corners?.destroy();
  dropTarget(e.rt);
  e.geometry.destroy();
}

export function setUniforms(e, values) {
  for (const m of e.meshes) Object.assign(m.shader.uniforms, values);
}
