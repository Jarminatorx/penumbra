import { poolFrame, projMap } from "../../../core/frame-map.js";
import { slideFrame } from "../../../core/gobo/frame.js";
import { sourceRadius } from "../../../host/scene/lights.js";
import { layerShaders, registerPatch } from "../../../host/render/shader-patch.js";
import { descriptorOf, typeState } from "../../descriptor.js";
import { setGoboUniforms } from "../../gobo/shader.js";
import { goboValues, zoomFrame } from "../../gobo/values.js";
import { applyProjection, isAnimated } from "../../look/projection.js";

// vUvs spans the light's bounding square: (0.5, 0.5) is the source position and ±0.5 is ±radius; lengths are in source radii.
export const SPOT_GLSL = `
uniform float spotEnabled;
uniform vec3 spotLight;       // light position (0, 0, height)
uniform vec3 spotAxis;        // unit vector, light -> target
uniform float spotCosInner;   // cos(inner half-angle): full light inside
uniform float spotCosOuter;   // cos(outer half-angle): dark outside
uniform float spotDropoff;    // cos^dropoff towards the edge
uniform float spotFalloff;    // 0 = even, 1 = physical irradiance
uniform float spotTargetDist; // light-to-target distance
uniform float spotRange;      // max reach from the ground point; fades over the last 10%

float penumbraSpot(vec2 uv) {
  if (spotEnabled < 0.5) return 1.0;
  vec3 p = vec3((uv - 0.5) * 2.0, 0.0);
  vec3 d = p - spotLight;
  float len = max(length(d), 1e-6);
  float c = dot(d / len, spotAxis);
  float f = smoothstep(spotCosOuter, spotCosInner, c);
  f *= pow(max(c, 1e-4), spotDropoff);
  // Irradiance on the floor ~ cos(incidence) / len^2 = height / len^3; 1 at the target.
  float phys = pow(spotTargetDist / len, 3.0);
  f *= mix(1.0, phys, spotFalloff);
  f *= 1.0 - smoothstep(0.9 * spotRange, spotRange, length(p.xy));
  return clamp(f, 0.0, 1.0);
}
`;

// How strong the beam is at a floor point, 0–1, as penumbraSpot draws it.
export function spotPool(v, px, py) {
  const [lx, ly, lz] = v.spotLight, [ax, ay, az] = v.spotAxis;
  const dx = px - lx, dy = py - ly, dz = -lz;
  const len = Math.max(Math.hypot(dx, dy, dz), 1e-6);
  const c = (dx * ax + dy * ay + dz * az) / len;
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a || 1e-9))); return t * t * (3 - 2 * t); };
  const edge = ss(v.spotCosOuter, v.spotCosInner, c) * (1 - ss(0.9 * v.spotRange, v.spotRange, Math.hypot(px, py)));
  const phys = Math.pow(v.spotTargetDist / len, 3);
  return Math.min(1, edge * Math.pow(Math.max(c, 1e-4), v.spotDropoff) * (1 + (phys - 1) * v.spotFalloff));
}

const SPOT_UNIFORMS = () => ({
  spotEnabled: 0,
  spotLight: [0, 0, 1],
  spotAxis: [0, 0, -1],
  spotCosInner: 0.9,
  spotCosOuter: 0.8,
  spotDropoff: 0,
  spotFalloff: 0,
  spotTargetDist: 1,
  spotRange: 1
});

// A source the patcher refuses keeps its normal shader, and the pool is hard-edged.
registerPatch({
  id: "spot",
  uniforms: SPOT_UNIFORMS,
  declare: () => SPOT_GLSL,
  leave: ({ out }) => `  ${out} *= penumbraSpot(vUvs);`
});

// A spotlight's shaders carry its animation projected onto the pool, a gobo slot and the cone.
export const SPOT_PATCHES = ["projection", "gobo", "spot"];

// Lengths are in units of the light's radius `r`.
export function beamUniforms(geom, cfg, r) {
  return {
    spotEnabled: 1,
    spotLight: new Float32Array([0, 0, geom.frame.h / r]),
    spotAxis: new Float32Array(geom.frame.axis),
    spotCosInner: Math.cos(geom.inner),
    spotCosOuter: Math.cos(geom.outer),
    spotDropoff: Math.max(0, Number(cfg.dropoff) || 0),
    spotFalloff: Math.min(1, Math.max(0, Number(cfg.falloff) || 0)),
    spotTargetDist: geom.frame.targetDist / r,
    spotRange: geom.range / r
  };
}

// The pool as a frame, when the beam has an aim and its pool has an outline.
function poolFrameOf(src, spot) {
  const pts = spot.geom.outerPts;
  return pts?.length >= 3 && spot.target ? poolFrame(pts, src.data.x, src.data.y, spot.target.x, spot.target.y) : null;
}

export function spotUniformValues(src) {
  const spot = typeState(src.object, "spot");
  const g = spot?.geom;
  if (!g) return { spotEnabled: 0, pnProjOn: 0, pnGoboOn: 0 };
  const r = sourceRadius(src) || 1;
  const square = { x: src.data.x, y: src.data.y, r };
  const pool = poolFrameOf(src, spot);
  // An animation draws across the pool.
  const proj = pool && isAnimated(src) ? { pnProjOn: 1, ...projMap(square, pool) } : { pnProjOn: 0 };
  // A gobo is one image across the pool, thrown in perspective: its frame lies on the slide itself.
  const imgFrame = pool ? (slideFrame(g, square, pool.b ?? 1) ?? pool) : null;
  // The Gobo tab's preview card reads the pool and its frame before Size applies.
  descriptorOf(src).goboBase = imgFrame ? { L: square, frame: imgFrame, pool: g.outerPts } : null;
  const doc = src.object?.document;
  const gobo = goboValues(doc, square, imgFrame ? zoomFrame(doc, imgFrame) : null, { tile: false, source: src });
  return { ...proj, ...gobo, ...beamUniforms(g, spot.cfg, r) };
}

// Shaders can be built after initialize, when the meshes first draw, and they start with the spot effect off.
export function applySpotUniforms(src, shaders = layerShaders(src)) {
  const values = spotUniformValues(src);
  const beam = Object.fromEntries(Object.entries(values).filter(([k]) => k.startsWith("spot")));
  for (const shader of shaders) {
    const u = shader?.uniforms;
    if (!u || !("spotEnabled" in u)) continue;
    Object.assign(u, beam);
  }
  applyProjection(src, values, shaders);
  for (const shader of shaders) setGoboUniforms(shader?.uniforms, values);
}

// How strongly the spotlight lights a point, by its beam alone: Bounce's emission and the soft vision edge read it.
export const SPOT_POTENTIAL = {
  key: "spot",
  glsl: `${SPOT_GLSL}
float penumbraPotential(vec2 uv) {
  if (length(uv * 2.0 - 1.0) > 1.0) return -1.0;
  return penumbraSpot(uv);
}
`,
  get uniforms() { return SPOT_UNIFORMS(); }
};

// "on" | "partial" | "off" | "none": how many of the source's shaders are patched.
export function shaderState(src) {
  const shaders = layerShaders(src);
  if (!shaders.length) return "none";
  const patched = shaders.filter(s => "spotEnabled" in s.uniforms).length;
  return patched === shaders.length ? "on" : patched ? "partial" : "off";
}
