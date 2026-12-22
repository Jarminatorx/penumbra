import { meshVert } from "../../core/glsl.js";
import { MODULE_ID } from "../../core/ids.js";
import { fromPath, offset, toPath } from "../../core/polygon.js";
import { errorOnce } from "../../core/report.js";
import { destroyOnce, keepAfter, keepLast } from "../../host/render/gpu.js";
import { isGlobalLight, emits, sourceRadius, lightSources } from "../../host/scene/lights.js";
import { describeLight } from "../../light/descriptor.js";
import { angularSize } from "./config.js";
import { lightTest, eyeAt, lowShadowTest } from "./detection.js";
import { KEY } from "./state.js";
import { gridSize } from "../../host/scene/canvas.js";

/*
 * Soft vision edge (0.50.39). Foundry's fog shader reads how much of a point is seen as an amount (its vision
 * texture's red: mix(fog, scene, v)), but every light draws its shape into it at full strength, so the view
 * stopped at a line where the soft shadow ended (fog on one side, the scene at the other). A softened light now
 * draws its lit area (detectShape: where any of its bulb reaches, the same area as before) with its own light
 * amount from its mask instead: seeing fades out across its soft shadow into the fog. Nothing is seen that wasn't
 * before; tokens are detected as before (testInsideLight). Only lights that don't provide vision (those draw into
 * Foundry's mask, a cut-out) and aren't drag copies; Foundry draws nothing of their own for them (an empty shape),
 * and the meshes sit in vision.light (MAX, under Foundry's sight mask, so walls still hide). Redrawn only with
 * Foundry's vision (and when a light's mask is drawn again).
 */
export const softVision = { box: null, meshes: new Map(), programs: new Map(), revealMeshes: new Map(), revealProgram: null, revealed: 0 };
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
  // 0.50.44: seen as much as it's lit (was fully seen from half lit): dimly lit floor gives way to the fog, so no
  // band of seen-but-dark floor darker than the explored fog beside it, nor a pale veil of half-explored fog.
  gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

/**
 * A light's soft vision edge reads its mask where the mask now lies (0.50.41: a view-following mask moves on a pan or
 * zoom, and with the old rect the edge was drawn offset until Foundry next redrew its vision).
 */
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

/** Whether a light draws its soft amount into Foundry's vision in place of its shape. */
function softVisionFor(src) {
  const st = src?.[KEY];
  return !!(st?.on && st.rt && !st.rt.destroyed && st.rect && st.detectShape?.points?.length >= 6 && !src.data?.vision && !src.isPreview && src.active !== false);
}

const maxBlend = () => PIXI.BLEND_MODES.MAX_COLOR ?? PIXI.BLEND_MODES.ADD;

/** The container of the soft vision meshes, in Foundry's vision light; made again when Foundry made that again. */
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

/**
 * A light's detection shape as triangles, pulled in off the walls it stops at (0.51.4): the shape's edge lies on the
 * wall line, so a token seeing that wall from the far side saw it as a faint lit line round a dark room.
 */
function insetGeometry(pts) {
  const flat = [], idx = [];
  for (const piece of insetPieces(pts, VISION_INSET)) {
    const base = flat.length / 2;
    for (const t of PIXI.utils.earcut(piece)) idx.push(base + t);
    flat.push(...piece);
  }
  return new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(flat), 2)
    .addIndex(flat.length / 2 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx));
}

const meshIsCurrent = (e, pts, pkey) => !!e && !e.mesh.destroyed && e.points === pts && e.pkey === pkey && e.inset === VISION_INSET;

/** A light's soft vision mesh: kept while its shape and program stay the same, else made again. */
function visionMesh(src, st, pot) {
  const pts = st.detectShape.points;
  const { pkey, program } = programFor(pot);
  let e = softVision.meshes.get(src);
  if (meshIsCurrent(e, pts, pkey)) return e;
  if (e) { e.mesh.destroy(); e.geometry.destroy(); }
  const geometry = insetGeometry(pts);
  const mesh = new PIXI.Mesh(geometry, new PIXI.Shader(program, { uMask: st.rt, uRect: new Float32Array(st.rect), uFall: 0, uCenter: new Float32Array(2), uRadii: new Float32Array(2), uAtten: 0.5, uPot: 0, uLightRect: new Float32Array(4), uToward: new Float32Array(3), uNudge: 0, ...(pot?.uniforms ?? {}) }));
  mesh.blendMode = maxBlend();
  softVision.box.addChild(mesh);
  e = { mesh, geometry, points: pts, pkey, inset: VISION_INSET };
  softVision.meshes.set(src, e);
  return e;
}

/** Towards the light (0.52.4): a directional light's direction, else its bulb. */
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
  // Plain point lights (an Ambient Light's or a token's): their falloff. Spotlights fade by their own beam, a
  // directional light lights everything evenly.
  const plain = !angularSize(src) && !pot;
  u.uPot = pot ? 1 : 0;
  if (pot) beamUniforms(u, src, light);
  u.uFall = plain ? 1 : 0;
  if (plain) falloffUniforms(u, src);
}

/** The soft vision meshes in Foundry's vision container, one per light it applies to (made, kept, dropped). */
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

/**
 * Tokens whose eyes clear a low wall's shadow (0.52.8): Foundry counts them as seen, but the floor under them is in
 * shadow, so not seen, and Foundry drew its fog over them (a name over a black patch). Their footprints are drawn into
 * vision: each token standing in a softened directional light's low-wall shadow (its middle on the floor) whose eye
 * is above it there, within that light's reach. Foundry's line of sight still applies (the sight mask).
 */
const REVEAL_VERT = meshVert([["vec2", "aTextureCoord", "vUv"]], { world: false });
// Seen as much as the token's picture is solid (its alpha), so the token is cut out by its own shape (0.52.9).
const REVEAL_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uSampler;
void main() { gl_FragColor = vec4(texture2D(uSampler, vUv).a, 0.0, 0.0, 1.0); }`;

/** The four corners of a token's picture (its mesh: anchor, scale, rotation, mirroring) in canvas coordinates, or null. */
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

/** A token's size and middle on the canvas. */
function tokenBox(t, size) {
  const d = t.document;
  const w = t.w ?? (Number(d.width) || 1) * size, h = t.h ?? (Number(d.height) || 1) * size;
  return { w, h, cx: d.x + w / 2, cy: d.y + h / 2 };
}

/** Does this token stand in the light's low-wall shadow with its eye above it, within the light's reach? */
function eyeClearsShadow(t, box, test, detect) {
  const { cx, cy } = box, elevation = Number(t.document.elevation) || 0;
  if (!test(cx, cy)) return false;
  if (test(cx, cy, eyeAt(cx, cy, elevation))) return false;
  lightTest.elevation = elevation;
  return detect.contains(cx, cy);
}

/** A token's picture as a quad: its own shape (alpha); its square if it has no picture to read. */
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
    if (!eyeClearsShadow(t, at, test, detect)) continue;
    showPicture(t, box, pictureQuad(t, at));
    keep.add(t);
  }
}

export function revealEyes(lights) {
  // 0.53.3: drawn into Foundry's light preview, which it hides while it records explored fog: a token walking through
  // shade was stamped into the fog as it went (a blobby trail of its picture).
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

/** How far the soft vision edge reads the mask towards the light, in mask texels (0.52.4; api.softShadows.visionNudge). */
let VISION_NUDGE = 1;

/** How far (px) the soft vision shape is pulled in off walls (0.52.2: changeable for testing, api.softShadows.visionInset). */
let VISION_INSET = 1.5;

/** A polygon pulled in by `by` px (Clipper offset): its pieces (a narrow neck may split it); itself if that fails. */
function insetPieces(points, by) {
  const C = globalThis.ClipperLib;
  if (!C?.ClipperOffset || !(by > 0) || !(points?.length >= 6)) return [points];
  try {
    const path = toPath(points), outer = C.Clipper.Orientation(path);
    return offset([path], -by, C).filter(q => q.length >= 3 && C.Clipper.Orientation(q) === outer).map(fromPath);
  } catch (err) { errorOnce("soft.inset", "Clipper couldn't inset a shadow outline; it's used as drawn", err); return [points]; }
}

/** An empty shape standing in for a light's own in Foundry's vision drawing (its soft amount is drawn instead). */
function emptyLike(shape) {
  const e = new PIXI.Polygon([]);
  if (shape?.surfaceExposure) e.surfaceExposure = shape.surfaceExposure;
  return e;
}

let offShape = null;

/** Foundry's vision drawing: softened lights draw nothing of their own (their soft amount is drawn), others as before. */
export function withVisionShapes(wrapped, ...args) {
  try { syncSoftVision(); } catch (err) { errorOnce("soft.vision", "the lit-eye vision couldn't be drawn; vision falls back to Foundry's own", err); for (const e of softVision.meshes.values()) e.mesh.visible = false; softVision.meshes.clear(); }
  const swapped = [];
  for (const src of lightSources()) {
    // 0.50.43: a light that's off draws nothing into what tokens see. Foundry draws every light whose layers are still
    // marked active, and a directional light switched off kept its illumination layer marked active (and its shape,
    // the scene's lit area): tokens went on seeing and exploring the whole map with no light on, until the scene was
    // drawn again.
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
  // What a viewer sees as lit (0.50.33): Foundry draws each light's shape into the vision mask. A softened light's
  // shape is its whole circle (drawn there, the mask does the shadowing), so behind walls counted as lit: a token
  // saw a spotlight's floor through a wall. The vision mask now gets the area the bulb really reaches.
  const V = "foundry.canvas.groups.CanvasVisibility.prototype";
  visionPatched = host.wrap(`${V}.refreshVisibility`, withVisionShapes, "what tokens see lit may reach past walls");
  host.wrap(`${V}.refresh`, withVisionShapes, "a full refresh of vision may show a soft light past walls");
}

/** Tokens revealed over a low wall's shadow by their eyes (revealEyes): reveal(false) turns it off (this client, until reload), to tell it apart from other modules' sight. */
export function reveal(on) { if (on !== undefined) { REVEAL_ON = !!on; canvas.perception.update({ refreshVision: true }); } return REVEAL_ON; }
/** How far (mask texels) what tokens see reads the shadow mask towards the light; visionNudge(n) sets it (this client, until reload). */
export function visionNudge(n) { if (Number.isFinite(Number(n))) { VISION_NUDGE = Math.max(0, Number(n)); canvas.perception.update({ refreshLighting: true, refreshVision: true }); } return VISION_NUDGE; }
/** How far (px) what tokens see of a softened light is pulled in off walls; visionInset(px) sets it (this client, until reload). */
export function visionInset(px) { if (Number.isFinite(Number(px))) { VISION_INSET = Math.max(0, Number(px)); canvas.perception.update({ refreshLighting: true, refreshVision: true }); } return VISION_INSET; }

export function clearSoftVision() {
  for (const e of softVision.meshes.values()) { destroyOnce(e.mesh); e.geometry.destroy(); }
  softVision.meshes.clear(); softVision.box = null; softVision.revealMeshes.clear();
}
