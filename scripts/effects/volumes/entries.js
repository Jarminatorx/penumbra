import { dropTarget, sizedTarget } from "../../host/render/gpu.js";
import { VERTEX, defaultUniforms, fragmentSource } from "./shader.js";
import { qualityKey, volumeQuality } from "./setup.js";

/** Shaders are compiled once per part and quality (PIXI caches programs by source). */
function makeShader(part) {
  return PIXI.Shader.from(VERTEX, fragmentSource({ part, maxSamples: volumeQuality().maxSamples }), defaultUniforms());
}

/**
 * One light's display objects:
 *   holder
 *   ├─ mask      Graphics: the light's lit shape, full resolution (walls cut here)
 *   └─ inner     Container masked by it
 *      ├─ resolution 1:  one mesh, everything at full resolution
 *      └─ below 1 (every level in host/settings/quality.js): a sprite showing `rt` (rays, mist, glow drawn into it at
 *                that share of the screen's resolution by a detached mesh) and a full-resolution motes mesh
 *                (specks stay crisp).
 */
export function makeEntry() {
  const q = qualityKey();
  const reduced = volumeQuality().resolution < 1;
  const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(8), 2)
    .addAttribute("aDepthValue", new Float32Array(4), 1).addIndex(new Uint16Array(6));
  const mesh = new PIXI.Mesh(geometry, makeShader(reduced ? "soft" : "all"));
  mesh.blendMode = PIXI.BLEND_MODES.ADD;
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
    rt: null, sprite: null, motes: null,
    // What sync.js last built it from.
    key: null, points: null, pointCount: null, obj: null, shaded: false, edge: 0,
    // build.js: the light's frame.
    doc: null, rect: null, beam: null, origin: null, floorZ: 0, maskPts: null, walls: 0, wallZ: [], intensity: null,
    // draw.js: what a frame keeps for the next.
    samples: null, shadeRect: null, goboRect: null, goboOn: false, viewKey: null, drawnOnce: false
  };
  if (reduced) {
    e.rt = sizedTarget(null, 16, 16);
    e.sprite = new PIXI.Sprite(e.rt);
    e.sprite.blendMode = PIXI.BLEND_MODES.ADD;
    e.sprite.eventMode = "none";
    e.motes = new PIXI.Mesh(geometry, makeShader("motes"));
    e.motes.blendMode = PIXI.BLEND_MODES.ADD;
    e.motes.eventMode = "none";
    e.meshes.push(e.motes);
    inner.addChild(e.sprite, e.motes);
  } else {
    inner.addChild(mesh);
  }
  return e;
}

const entries = new Map();   // light id → entry

export const entryOf = id => entries.get(id);
export const entryCount = () => entries.size;
/** Each drawn light's id and entry. */
export const entriesById = () => entries.entries();

export function addEntry(id, e) {
  entries.set(id, e);
}

/** Destroys the entry of every light not in `ids`. */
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
  e.holder.destroy({ children: true });
  dropTarget(e.rt);
  e.geometry.destroy();
}

/** Set uniforms on every mesh of an entry. */
export function setUniforms(e, values) {
  for (const m of e.meshes) Object.assign(m.shader.uniforms, values);
}
