import { meshVert } from "../../core/glsl.js";
import { MODULE_ID } from "../../core/ids.js";
import { fromPath, offset, toPath } from "../../core/polygon.js";
import { errorOnce } from "../../core/report.js";
import { destroyOnce, keepAfter, keepLast } from "../../host/render/gpu.js";
import { isGlobalLight, emits, sourceRadius, lightSources } from "../../host/scene/lights.js";
import { describeLight } from "../../light/descriptor.js";
import { angularSize } from "./config.js";
import { eyeAt, lowShadowTest } from "./detection.js";
import { KEY } from "./state.js";
import { gridSize } from "../../host/scene/canvas.js";

// Foundry draws each light's shape into its vision texture at full strength; a softened light draws its mask's light amount there.
// The meshes sit in vision.light under Foundry's sight mask, so walls still hide; lights that provide vision and drag copies keep Foundry's.
export const softVision = { box: null, meshes: new Map(), programs: new Map(), revealMeshes: new Map(), revealProgram: null, revealed: 0 };
// How seen a point is: its share of the light × this, so fully seen from a quarter lit up. Below that it fades out into
// the fog: held fully seen any lower, dark floor made a band darker than the explored fog beside it.
const SEEN_GAIN = 4;
const SOFT_VISION_VERT = meshVert();
const SOFT_VISION_FRAG = potential => `
precision highp float;
varying vec2 vWorld;
uniform sampler2D uMask;
uniform vec4 uRect;
uniform float uFall;     // 0.50.42: a point light's own falloff counts too (1), or not (directional, spotlights: 0)
uniform vec2 uCenter;
uniform vec2 uRadii;     // bright, dim (px)
uniform float uAtten;    // its Attenuation
uniform float uPot;      // 0.50.44: a spotlight's beam counts too (its potential, as the light itself fades)
uniform vec4 uLightRect; // the light's bounding square, world px (its potential's uv)
uniform vec3 uToward;    // 0.52.4: towards the light: a point (z 1: a lamp's bulb) or a direction (z 0: a directional light)
uniform float uNudge;    // one mask texel, world px
${potential?.glsl ?? "float penumbraPotential(vec2 uv) { return 1.0; }"}
void main() {
  // 0.52.4: the mask read one texel towards the light. Its texels straddle each wall line, so a point on the lit side
  // read part shadow: a thin strip along every wall only partly seen, stored in the fog as a black line (changing
  // with zoom as the fog texture is resampled). Real shadows still start at the wall.
  vec2 dl = uToward.z > 0.5 ? uToward.xy - vWorld : uToward.xy;
  float ln = length(dl);
  vec2 at = ln > 1e-3 ? vWorld + dl / ln * min(uNudge, uToward.z > 0.5 ? ln : uNudge) : vWorld;
  vec2 q = (at - uRect.xy) / uRect.zw;
  float lit = 1.0;
  if (uFall > 0.5) {
    // How much of the light is left at its edge, as Foundry draws it: Attenuation 0 a hard edge, 1 fading over the
    // whole radius (Bounce's emission reads it the same way). Seeing fades with it, so a lamp's light fades into
    // the fog instead of ending at a circle.
    float d = length(vWorld - uCenter) / max(uRadii.y, 1e-3);
    float a = clamp(uAtten, 0.02, 1.0);
    lit *= 1.0 - smoothstep(1.0 - a, 1.0, d);
  }
  if (uPot > 0.5) lit *= clamp(penumbraPotential((vWorld - uLightRect.xy) / uLightRect.zw), 0.0, 1.0);
  if (q.x >= 0.0 && q.y >= 0.0 && q.x <= 1.0 && q.y <= 1.0) {
    vec4 m = texture2D(uMask, q);
    // 0.50.44: times (was =, which threw the lamp's falloff away: a lamp was fully seen out to its radius, a hard arc).
    lit *= (1.0 - m.r) * (1.0 - clamp(2.0 * m.g - 1.0, 0.0, 1.0)) * (1.0 - m.b);
  }
  // The floor is already darker where less light lands, so seeing it by the same share too made every shadow fade twice:
  // fatter for a token than with none selected, and brighter inside the circle a token always sees around itself.
  gl_FragColor = vec4(clamp(lit * ${SEEN_GAIN.toFixed(1)}, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

// A view-following mask moves on a pan or zoom, so the edge reads it at its new rect.
export function refitSoftVision(source, { texture, rect }) {
  const sv = softVision.meshes.get(source);
  if (!sv || sv.mesh.destroyed) return;
  const u = sv.mesh.shader.uniforms;
  u.uMask = texture; u.uRect = rect;
  if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
}

export function dropSoftVision(source) {
  const sv = softVision.meshes.get(source);
  if (!sv) return;
  sv.mesh.destroy(); sv.geometry.destroy(); softVision.meshes.delete(source);
  if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
}

// Whether a light draws its soft amount into Foundry's vision in place of its shape.
function softVisionFor(src) {
  const st = src?.[KEY];
  return !!(st?.on && st.rt && !st.rt.destroyed && st.rect && st.detectShape?.points?.length >= 6 && !src.data?.vision && !src.isPreview && src.active !== false);
}

const maxBlend = () => PIXI.BLEND_MODES.MAX_COLOR ?? PIXI.BLEND_MODES.ADD;

// The soft vision meshes' container, made again when Foundry remakes its vision light.
function visionBox(light) {
  if (softVision.box && !softVision.box.destroyed && softVision.box.parent === light) return softVision.box;
  softVision.meshes.clear();
  softVision.box = new PIXI.Container();
  softVision.box.name = `${MODULE_ID}-soft-vision`;
  if (light.children.includes(light.cached)) keepAfter(light, softVision.box, light.cached);
  else keepLast(light, softVision.box);
  return softVision.box;
}

function programFor(pot) {
  const pkey = pot?.key ?? "none";
  let program = softVision.programs.get(pkey);
  if (!program) { program = PIXI.Program.from(SOFT_VISION_VERT, SOFT_VISION_FRAG(pot), `penumbra-soft-vision-${pkey}`); softVision.programs.set(pkey, program); }
  return { pkey, program };
}

// The shape's edge lies on the wall line, so the inset stops a far-side viewer seeing the wall as a faint lit line.
function insetGeometry(outlines) {
  const flat = [], idx = [];
  for (const piece of outlines.flatMap(pts => insetPieces(pts, VISION_INSET))) {
    const base = flat.length / 2;
    for (const t of PIXI.utils.earcut(piece)) idx.push(base + t);
    flat.push(...piece);
  }
  return new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(flat), 2)
    .addIndex(flat.length / 2 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx));
}

const meshIsCurrent = (e, pts, roofs, pkey) => !!e && !e.mesh.destroyed && e.points === pts && e.roofs === roofs && e.pkey === pkey && e.inset === VISION_INSET;

function visionMesh(src, st, pot) {
  // Light that comes in through a roof's hole reaches floor outside the shape its walls leave.
  const pts = st.detectShape.points, roofs = st.roofs?.key;
  const { pkey, program } = programFor(pot);
  let e = softVision.meshes.get(src);
  if (meshIsCurrent(e, pts, roofs, pkey)) return e;
  if (e) { e.mesh.destroy(); e.geometry.destroy(); }
  const geometry = insetGeometry([pts, ...(st.roofs?.patches ?? [])]);
  const mesh = new PIXI.Mesh(geometry, new PIXI.Shader(program, { uMask: st.rt, uRect: new Float32Array(st.rect), uFall: 0, uCenter: new Float32Array(2), uRadii: new Float32Array(2), uAtten: 0.5, uPot: 0, uLightRect: new Float32Array(4), uToward: new Float32Array(3), uNudge: 0, ...(pot?.uniforms ?? {}) }));
  mesh.blendMode = maxBlend();
  softVision.box.addChild(mesh);
  e = { mesh, geometry, points: pts, roofs, pkey, inset: VISION_INSET };
  softVision.meshes.set(src, e);
  return e;
}

// uToward: a directional light's direction (z 0), else its bulb's position (z 1).
function aimToward(u, src, st) {
  const fd = st.spec?.farDir;
  if (fd) { u.uToward[0] = fd[0]; u.uToward[1] = fd[1]; u.uToward[2] = 0; return; }
  u.uToward[0] = Number(st.spec?.x ?? src.data?.x) || 0;
  u.uToward[1] = Number(st.spec?.y ?? src.data?.y) || 0;
  u.uToward[2] = 1;
}

function beamUniforms(u, src, light) {
  const r = sourceRadius(src), d = src.data ?? {};
  u.uLightRect[0] = d.x - r; u.uLightRect[1] = d.y - r; u.uLightRect[2] = 2 * r; u.uLightRect[3] = 2 * r;
  try { Object.assign(u, light.potentialUniforms()); }
  catch (err) { u.uPot = 0; errorOnce("soft.potential", "a spotlight's beam couldn't reach the lit-eye vision; it lights as a plain pool", err); }
}

function falloffUniforms(u, src) {
  const d = src.data ?? {}, r = sourceRadius(src);
  u.uCenter[0] = d.x; u.uCenter[1] = d.y;
  u.uRadii[0] = Math.min(r, Number(d.bright) || 0); u.uRadii[1] = r;
  u.uAtten = Number.isFinite(Number(d.attenuation)) ? Number(d.attenuation) : 0.5;
}

function setVisionUniforms(u, src, st, light) {
  const pot = light.potential;
  u.uMask = st.rt; u.uRect = st.rect;
  aimToward(u, src, st);
  u.uNudge = VISION_NUDGE * (st.rect[2] / Math.max(1, st.rt.width || 1));
  // Spotlights fade by their own beam and a directional light lights evenly; only plain point lights take the falloff.
  const plain = !angularSize(src) && !pot;
  u.uPot = pot ? 1 : 0;
  if (pot) beamUniforms(u, src, light);
  u.uFall = plain ? 1 : 0;
  if (plain) falloffUniforms(u, src);
}

// One soft vision mesh per light it applies to: made, kept, dropped.
export function syncSoftVision(vision = canvas?.visibility?.vision) {
  const visionLight = vision?.light;
  if (!visionLight || visionLight.destroyed) return 0;
  visionBox(visionLight);
  const keep = new Set();
  for (const src of lightSources()) {
    if (src?.hasActiveLayer === false || !softVisionFor(src)) continue;
    const st = src[KEY];
    keep.add(src);
    const light = describeLight(src);
    const e = visionMesh(src, st, light.potential);
    setVisionUniforms(e.mesh.shader.uniforms, src, st, light);
  }
  for (const [src, e] of softVision.meshes) {
    if (keep.has(src)) continue;
    e.mesh.destroy(); e.geometry.destroy();
    softVision.meshes.delete(src);
  }
  revealEyes(keep);
  return keep.size;
}

// Foundry counts a token whose eyes clear a low wall's shadow as seen yet fogs the floor under it; its picture goes into vision.
const REVEAL_VERT = meshVert([["vec2", "aTextureCoord", "vUv"]], { world: false });
// The token's picture alpha gives the amount seen, so the token is cut out by its own shape.
const REVEAL_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uSampler;
void main() { gl_FragColor = vec4(texture2D(uSampler, vUv).a, 0.0, 0.0, 1.0); }`;

// The four corners of a token's picture in canvas coordinates, or null.
export function tokenPictureCorners(t) {
  const m = t?.mesh, tex = m?.texture;
  if (!m || m.destroyed || !tex?.valid || !tex.orig) return null;
  m.transform.updateLocalTransform();
  const lt = m.transform?.localTransform ?? m.localTransform;
  if (!lt) return null;
  const w = tex.orig.width, h = tex.orig.height, ax = m.anchor?.x ?? 0, ay = m.anchor?.y ?? 0;
  const out = [];
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const p = lt.apply({ x: (u - ax) * w, y: (v - ay) * h });
    out.push(p.x, p.y);
  }
  return out;
}

let REVEAL_ON = true;

function tokenBox(t, size) {
  const d = t.document;
  const w = t.w ?? (Number(d.width) || 1) * size, h = t.h ?? (Number(d.height) || 1) * size;
  return { w, h, cx: d.x + w / 2, cy: d.y + h / 2 };
}

// The token stands in the light's low-wall shadow with its eye above it, within the light's reach.
function eyeClearsShadow(t, box, test, detect) {
  const { cx, cy } = box, elevation = Number(t.document.elevation) || 0;
  if (!test(cx, cy)) return false;
  if (test(cx, cy, eyeAt(cx, cy, elevation))) return false;
  return detect.contains(cx, cy, elevation);
}

// Foundry's own answer on whether the viewer sees a token: a roof or a wall in the way of sight hides it, however lit.
// The getter drops the token's detection filter, which Foundry sets again only when it refreshes the tokens.
function foundrySees(t) {
  const filter = t.detectionFilter, seen = t.isVisible !== false;
  if (t.detectionFilter !== filter) t.detectionFilter = filter;
  return seen;
}

// A token's picture as a quad; its square when it has no picture to read.
function pictureQuad(t, { w, h }) {
  const d = t.document;
  const corners = tokenPictureCorners(t), tex = t.mesh?.texture;
  return {
    pos: new Float32Array(corners ?? [d.x, d.y, d.x + w, d.y, d.x + w, d.y + h, d.x, d.y + h]),
    uvs: corners && tex?._uvs?.uvsFloat32 ? new Float32Array(tex._uvs.uvsFloat32) : new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    texture: corners ? tex : PIXI.Texture.WHITE
  };
}

function showPicture(t, box, { pos, uvs, texture }) {
  const e = softVision.revealMeshes.get(t);
  if (e && !e.mesh.destroyed && e.mesh.parent === box) {
    e.mesh.geometry.getBuffer("aVertexPosition").update(pos);
    e.mesh.geometry.getBuffer("aTextureCoord").update(uvs);
    e.mesh.shader.uniforms.uSampler = texture;
    return;
  }
  if (e) { destroyOnce(e.mesh); e.geometry.destroy(); }
  softVision.revealProgram ??= PIXI.Program.from(REVEAL_VERT, REVEAL_FRAG, "penumbra-reveal-eyes");
  const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", pos, 2).addAttribute("aTextureCoord", uvs, 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
  const mesh = new PIXI.Mesh(geometry, new PIXI.Shader(softVision.revealProgram, { uSampler: texture }));
  mesh.blendMode = maxBlend();
  box.addChild(mesh);
  softVision.revealMeshes.set(t, { mesh, geometry });
}

function revealUnder(src, box, size, keep) {
  const test = lowShadowTest(src), detect = src[KEY]?.detectShape;
  if (!test || !detect) return;
  for (const t of canvas.tokens?.placeables ?? []) {
    const d = t?.document;
    if (!d || d.hidden || keep.has(t)) continue;
    const at = tokenBox(t, size);
    if (!eyeClearsShadow(t, at, test, detect) || !foundrySees(t)) continue;
    showPicture(t, box, pictureQuad(t, at));
    keep.add(t);
  }
}

export function revealEyes(lights) {
  // Foundry hides its light preview while it records explored fog, so a token walking through shade leaves no trail in the fog.
  const box = canvas?.visibility?.vision?.light?.preview ?? softVision.box;
  const keep = new Set();
  const size = gridSize();
  for (const src of REVEAL_ON ? lights : []) revealUnder(src, box, size, keep);
  for (const [t, e] of softVision.revealMeshes) {
    if (keep.has(t)) continue;
    destroyOnce(e.mesh);
    e.geometry.destroy();
    softVision.revealMeshes.delete(t);
  }
  softVision.revealed = keep.size;
}

// Mask texels the soft vision edge reads towards the light.
let VISION_NUDGE = 1;

// Px the soft vision shape is pulled in off walls.
let VISION_INSET = 1.5;

// A polygon pulled in by `by` px; a narrow neck may split it into pieces.
function insetPieces(points, by) {
  const C = globalThis.ClipperLib;
  if (!C?.ClipperOffset || !(by > 0) || !(points?.length >= 6)) return [points];
  try {
    const path = toPath(points), outer = C.Clipper.Orientation(path);
    return offset([path], -by, C).filter(q => q.length >= 3 && C.Clipper.Orientation(q) === outer).map(fromPath);
  } catch (err) { errorOnce("soft.inset", "Clipper couldn't inset a shadow outline; it's used as drawn", err); return [points]; }
}

// Stands in for a light's own shape in Foundry's vision drawing.
function emptyLike(shape) {
  const e = new PIXI.Polygon([]);
  if (shape?.surfaceExposure) e.surfaceExposure = shape.surfaceExposure;
  return e;
}

let offShape = null;

export function withVisionShapes(wrapped, ...args) {
  try { syncSoftVision(); } catch (err) { errorOnce("soft.vision", "the lit-eye vision couldn't be drawn; vision falls back to Foundry's own", err); for (const e of softVision.meshes.values()) e.mesh.visible = false; softVision.meshes.clear(); }
  const swapped = [];
  for (const src of lightSources()) {
    // Foundry draws every light whose layers are marked active, and a directional light switched off keeps its layer active.
    if (src && !isGlobalLight(src) && !emits(src) && src.shape) {
      swapped.push([src, src.shape]);
      src.shape = offShape ??= new PIXI.Polygon([]);
      continue;
    }
    const st = src?.[KEY];
    const detect = st?.detectShape;
    if (!detect || src.shape === detect) continue;
    swapped.push([src, src.shape]);
    src.shape = softVision.meshes.has(src) ? (st.emptyShape ??= emptyLike(detect)) : detect;
    if (src.shape !== detect && st.emptyShape.surfaceExposure !== detect.surfaceExposure) st.emptyShape.surfaceExposure = detect.surfaceExposure;
  }
  try { return wrapped(...args); }
  finally { for (const [src, wide] of swapped) src.shape = wide; }
}

export let visionPatched = false;

export function patchVision(host) {
  // A softened light's shape is its whole circle, so Foundry's vision mask gets the area the bulb reaches in its place.
  const V = "foundry.canvas.groups.CanvasVisibility.prototype";
  visionPatched = host.wrap(`${V}.refreshVisibility`, withVisionShapes, "what tokens see lit may reach past walls");
  host.wrap(`${V}.refresh`, withVisionShapes, "a full refresh of vision may show a soft light past walls");
}

// These three set a value on this client until reload; reveal(false) tells the eye reveal apart from other modules' sight.
export function reveal(on) { if (on !== undefined) { REVEAL_ON = !!on; canvas.perception.update({ refreshVision: true }); } return REVEAL_ON; }
export function visionNudge(n) { if (Number.isFinite(Number(n))) { VISION_NUDGE = Math.max(0, Number(n)); canvas.perception.update({ refreshLighting: true, refreshVision: true }); } return VISION_NUDGE; }
export function visionInset(px) { if (Number.isFinite(Number(px))) { VISION_INSET = Math.max(0, Number(px)); canvas.perception.update({ refreshLighting: true, refreshVision: true }); } return VISION_INSET; }

export function clearSoftVision() {
  for (const e of softVision.meshes.values()) { destroyOnce(e.mesh); e.geometry.destroy(); }
  softVision.meshes.clear(); softVision.box = null; softVision.revealMeshes.clear();
}
