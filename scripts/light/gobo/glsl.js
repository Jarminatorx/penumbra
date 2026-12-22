import { FX_WARP_GLSL, fxUniformsGlsl } from "../../../node_modules/panel-kit/fx.js";
import { registerPatch } from "../../host/render/shader-patch.js";

/** The gobo's uniforms (the lights' shaders, Volumetrics): an image the light shines through. Off by default. */
export const GOBO_UNIFORMS = () => ({
  pnGoboOn: 0, pnGobo: globalThis.PIXI?.Texture?.WHITE ?? null, pnGoboA: new Float32Array([1, 0, 0, 1]), pnGoboB: new Float32Array([0, 0]), pnGoboTile: 0,
  pnGoboFx: new Float32Array([0, 1]),   // blur (0-1), brightness (0-4)
  pnGoboMode: 0, pnGoboPolar: new Float32Array([8, 0]), pnGoboMove: new Float32Array([0, 0]),
  // 0.39: a brightness lift near the light. 0.53.0: the bulb's blur.
  pnGoboNear: 0, pnGoboBulb: new Float32Array([0, 0]),
  // 0.50.13: how much of the gobo is held back in this layer (the background layer: by the light's Brightness, host/render/brightness.js filterLevel)
  pnGoboCut: 0,
  // 0.50.25 (kit fx.js): the warp (Swirl, Ripple) per pixel; Omni's Pulse and Swirl (pulse scale, twist, reach).
  pnGoboFxA: new Float32Array([0, 0.8, 0, 1]), pnGoboFxB: new Float32Array([0, 1, 0, -1]), pnGoboFxC: new Float32Array([0.5, 0.5, 1, 1]), pnGoboFxTile: 0,
  pnGoboOmni: new Float32Array([1, 0, 0.8]),
  // 0.50.26 (kit fx.js 1.9.0): Swirl speed's two readings (turn A, turn B, mix, on); Omni's the same, round the light.
  pnGoboFxD: new Float32Array([0, 0, 0, 0]), pnGoboFlow: new Float32Array([0, 0, 0, 0]),
  // 0.50.27: a spotlight's slide thrown in perspective: the map's denominator w − 1 (u, v, 1 coefficients); 0: flat.
  pnGoboP: new Float32Array([0, 0, 0]),
  // 0.50.30: the texture's own wrap already tiles (or clamps) as Tile says: read it as it is (no fract: no seam line).
  pnGoboHw: 0,
  // 0.50.30: Omni's core zooming out with Drift (zoom phase 0-1, on).
  pnGoboCoreZ: new Float32Array([0, 0])
});

/**
 * pnGoboRead in this shader's GLSL: textureGrad (ES 3) from the untiled coordinates, else a plain read.
 * 0.50.30: when the texture's own wrap already does what Tile says (pnGoboHw: Repeat, Mirror, or clamped at the edge
 * for Off), it's read as it is: no fract, so no mipmap seam where copies join (a dotted line in a WebGL 1 shader).
 * Otherwise tiled here, or (Tile Off on a texture that wraps) read just inside the edge.
 */
const PN_GOBO_AT = "vec2 pnGoboAt(vec2 g) { if (pnGoboHw > 0.5) return g; return pnGoboFxTile > 0.5 ? fxTile(g, pnGoboFxTile) : pnGoboTile > 0.5 ? g : clamp(g, 0.002, 0.998); }";
const es3Read = tex => `${PN_GOBO_AT}\n` + (tex === "texture"
  ? `vec3 pnGoboRead(sampler2D s, vec2 g, vec2 gd) { return textureGrad(s, pnGoboAt(g), dFdx(gd), dFdy(gd)).rgb; }
// 0.50.36: the image blurred by w (image widths) at this point: a coarser mipmap, picked by widening the read's
// footprint to w. Round a lamp (Omni) the angle's seam makes the derivatives jump: a footprint of w alone there.
vec3 pnGoboReadBlur(sampler2D s, vec2 g, vec2 gd, float w) {
  vec2 dx = dFdx(gd), dy = dFdy(gd);
  if (pnGoboMode > 0.5) { dx = vec2(w, 0.0); dy = vec2(0.0, w); }
  else {
    float lx = length(dx), ly = length(dy);
    if (lx < w) dx = (lx > 1e-7 ? dx / lx : vec2(1.0, 0.0)) * w;
    if (ly < w) dy = (ly > 1e-7 ? dy / ly : vec2(0.0, 1.0)) * w;
  }
  return textureGrad(s, pnGoboAt(g), dx, dy).rgb;
}
#define PN_GOBO_BULB 1`
  : `vec3 pnGoboRead(sampler2D s, vec2 g, vec2 gd) { return ${tex}(s, pnGoboAt(g)).rgb; }`);

/**
 * The gobo's GLSL (uniforms and functions), shared by the lights' shaders
 * (the gobo patch below) and Volumetrics (which tints its air by the same image).
 * - pnGoboMode 0: through a frame, an affine map from the light's square
 *   (pnGoboA, pnGoboB; spin and drift move the frame, motion.js). 1: round the
 *   light (point lights, a lantern): angle → across the image, `copies` times
 *   round; distance → up it, `radial` image heights per light radius;
 *   pnGoboMove shifts it (spin: turns, drift: outwards).
 * - Round the light (Omni) the image has no mipmaps (the angle's seam would
 *   pick the blurriest level along a line). Near the light, where the copies
 *   crowd together, it blends into the image laid flat, centred on the light.
 */
export function goboGlsl(tex) {
  return `
uniform float pnGoboOn;
uniform sampler2D pnGobo;
uniform vec4 pnGoboA;
uniform vec2 pnGoboB;
uniform float pnGoboTile;
uniform vec2 pnGoboFx;     // Tile Off: half the width of the image's soft edge (image units; 0.50.30), brightness (0-4)
uniform float pnGoboHw;    // 0.50.30: 1 = the texture's own wrap tiles (or clamps) as Tile says
uniform vec2 pnGoboCoreZ;  // 0.50.30: Omni's core zoom with Drift (phase 0-1, on)
uniform float pnGoboMode;  // 0 through a frame, 1 round the light (Omni)
uniform vec2 pnGoboPolar;  // Omni: copies round, perspective k (the light's reach / its height: edges stretched)
uniform vec2 pnGoboMove;   // Omni: spin (turns of one copy), drift (image heights)
uniform vec2 pnGoboBulb;     // 0.53.0: the bulb's blur at the light's edge (image widths; 0: none), the sharp core (0-1 of the radius)
uniform float pnGoboNear;     // 0.39: brightness lift at the light (× 1 + this), fading out by half its radius
uniform float pnGoboCut;      // 0.50.13: the gobo shows × (1 − this) here (0; the background layer: by the light's Brightness; unset = 0 = as before)
uniform vec3 pnGoboOmni;      // 0.50.25: Omni's Pulse scale, Swirl twist (radians at the bulb), Swirl reach (share of the radius)
uniform vec3 pnGoboP;         // 0.50.27: a spotlight's slide in perspective: the map's w − 1 (0: an ordinary affine map)
uniform vec4 pnGoboFlow;      // 0.50.26: Omni's Swirl speed (kit fx.js swirlFlow): turn A, turn B (radians, added to the twist), B's share, on
${fxUniformsGlsl("pnGoboFx")}${FX_WARP_GLSL}
// Omni: distance from the bulb (0-1 of the radius) to image height, as for a lamp whose radius is k times
// its height: atan, so the image stretches towards the edge like light thrown at a slant (k ~0: even).
float pnGoboRadial(float d) { float k = pnGoboPolar.y; return k > 0.01 ? atan(k * d) / atan(k) : d; }
// Omni's core: images per radius laid flat, about the size of a copy round it where the two blend (a fifth of the
// radius out: 2π·0.2 / copies across, the radial map's slope up), as the mean of the two.
// 0.50.30: finer still with many copies (past 5: half the size at 24).
float pnGoboCore(float copies, float k) { return sqrt(max(copies, 1.0) / 1.2566 * (k > 0.01 ? k / atan(k) : 1.0)) * max(1.0, pow(max(copies, 1.0) / 5.0, 0.44)); }
// Image coordinates at a point of the light's square (0-1 across it).
// extra: Omni's Swirl speed turn for this reading (radians at the bulb, faded out with the twist).
vec2 pnGoboUvT(vec2 uv, float extra) {
  if (pnGoboMode > 0.5) {
    vec2 c = (uv - 0.5) * 2.0;
    float r = length(c);
    // Pulse breathes the image in and out from the light; Swirl turns it more towards the bulb (kit fx.js's shapes).
    float tw0 = pnGoboOmni.y + extra;
    float tw = tw0 != 0.0 ? tw0 * (1.0 - smoothstep(0.0, 1.0, r / max(pnGoboOmni.z, 1e-4))) : 0.0;
    return vec2((atan(c.y, c.x) + tw) / 6.2831853 * pnGoboPolar.x + pnGoboMove.x, pnGoboRadial(r / max(pnGoboOmni.x, 0.05)) - pnGoboMove.y);
  }
  float w = dot(pnGoboP.xy, uv) + pnGoboP.z + 1.0;
  if (w <= 1e-5) return vec2(-64.0);   // at or past the horizon: never lit by the slide
  return (vec2(dot(pnGoboA.xy, uv), dot(pnGoboA.zw, uv)) + pnGoboB) / w;
}
vec2 pnGoboUv(vec2 uv) { return pnGoboUvT(uv, pnGoboFlow.w > 0.5 ? pnGoboFlow.x : 0.0); }
// The warp (kit fx.js: Swirl, then Ripple; fxWarp2: Swirl speed's second reading in gB); k: Ripple's shimmer.
vec2 pnGoboWarp(vec2 g, out vec2 gB, out float k) { return fxWarp2(g, pnGoboFxA, pnGoboFxB, pnGoboFxC, pnGoboFxD, gB, k); }
// Tile Off: 1 inside the image, 0 outside, a soft edge as wide as its blur centred on the image's edge (0.50.30: the
// image is blurred with its own edge colours, not into black, so no dark rim inside the edge).
float pnGoboEdge(float x, float h) { return smoothstep(-h, h, x); }
float pnGoboInside(vec2 g) {
  if (pnGoboTile > 0.5) return 1.0;
  float h = max(pnGoboFx.x, 0.0015);
  return pnGoboEdge(g.x, h) * pnGoboEdge(1.0 - g.x, h) * pnGoboEdge(g.y, h) * pnGoboEdge(1.0 - g.y, h);
}
// One reading of an image at g, tiled here (kit fx.js's fxTile: Repeat and Mirror on every type of light, 0.50.26;
// the texture's own wrap alone didn't tile on the canvas). ES 3: the level of detail from g before tiling, so a
// copy's edge has no mipmap seam.
${es3Read(tex)}
// The image as a filter (Strength), no brightness: Volumetrics' tint.
vec3 pnGoboColour(vec2 g) {
  float k; vec2 gB;
  vec2 gd = g;
  g = pnGoboWarp(g, gB, k);
  vec3 c = pnGoboRead(pnGobo, g, gd);
  if (pnGoboFxD.w > 0.5) c = mix(c, pnGoboRead(pnGobo, gB, gd), pnGoboFxD.z);
  return mix(vec3(1.0), c * pnGoboInside(g) * k, pnGoboOn);
}
// The light's filter at a point of its square; lit: how much of the light gets there unshadowed (Soft
// Shadows), so what a shadow lets through stays plain light. One texture read: Blur, Saturation and
// Contrast are baked into the image (textures.js). Brightness acts on the image (up to 1 it scales it; past 1
// it washes towards white, all white at 4), then Strength mixes it in (0: no gobo at all).
// The image at g, d (0-1) of the light's radius from it.
vec3 pnGoboTap(vec2 g, vec2 gd, float d) {
#ifdef PN_GOBO_BULB
  // 0.53.0: sharp out to the core, then blurred by the bulb towards the light's edge (core/gobo/frame.js lampBlurAt).
  if (pnGoboBulb.x > 0.0 && pnGoboBulb.y < 1.0) {
    float t = clamp((d - pnGoboBulb.y) / max(1.0 - pnGoboBulb.y, 1e-4), 0.0, 1.0);
    if (t > 0.0) return pnGoboReadBlur(pnGobo, g, gd, min(0.5, pnGoboBulb.x * t));
  }
#endif
  return pnGoboRead(pnGobo, g, gd);
}
// Omni's core (0.38) at uv, d of the radius out: the image laid flat on the bulb, turned as the copies (Spin) and by
// Swirl's twist there (extra: Swirl speed's turn), rippled, and zoomed out with Drift (0.50.30: two zooms crossfaded,
// as the copies round it flow outwards).
vec3 pnGoboCoreRead(vec2 q, vec2 g0, float d, out float kk) {
  float k2; vec2 gB2;
  vec2 g = pnGoboWarp(q + 0.5, gB2, k2);
  kk = k2;
  return pnGoboTap(g, g0, d);
}
vec3 pnGoboCoreAt(vec2 uv, vec2 g0, float d, float extra, out float kk) {
  float tw0 = pnGoboOmni.y + extra;
  float tw = tw0 != 0.0 ? tw0 * (1.0 - smoothstep(0.0, 1.0, d / max(pnGoboOmni.z, 1e-4))) : 0.0;
  float a = 6.2831853 * pnGoboMove.x / max(pnGoboPolar.x, 1.0) + tw;
  vec2 q = (uv - 0.5) * 2.0 * pnGoboCore(pnGoboPolar.x, pnGoboPolar.y) / max(pnGoboOmni.x, 0.05);
  q = vec2(cos(a) * q.x - sin(a) * q.y, sin(a) * q.x + cos(a) * q.y);
  if (pnGoboCoreZ.y < 0.5) return pnGoboCoreRead(q, g0, d, kk);
  float f0 = pnGoboCoreZ.x, f1 = fract(f0 + 0.5), wB = 1.0 - abs(2.0 * f1 - 1.0);
  float kA, kB;
  vec3 cA = pnGoboCoreRead(q * exp2(-f0), g0, d, kA);
  vec3 cB = pnGoboCoreRead(q * exp2(-f1), g0, d, kB);
  kk = mix(kA, kB, wB);
  return mix(cA, cB, wB);
}
vec3 penumbraGobo(vec2 uv, float lit) {
  if (pnGoboOn <= 0.0) return vec3(1.0);
  float k; vec2 gB;
  vec2 g0 = pnGoboUv(uv);
  vec2 g = pnGoboWarp(g0, gB, k);
  float dist = length(uv - 0.5) * 2.0;
  vec3 c = pnGoboTap(g, g0, dist);
  // Swirl speed (kit fx.js 1.9.0): a second reading, crossfaded, only while it's on. Omni: round the light.
  if (pnGoboFxD.w > 0.5) c = mix(c, pnGoboTap(gB, g0, dist), pnGoboFxD.z);
  else if (pnGoboMode > 0.5 && pnGoboFlow.w > 0.5) {
    float k2; vec2 gB2;
    vec2 g2 = pnGoboWarp(pnGoboUvT(uv, pnGoboFlow.y), gB2, k2);
    c = mix(c, pnGoboTap(g2, g0, dist), pnGoboFlow.z);
  }
  if (pnGoboMode > 0.5) {
    // Omni's core (0.38): the copies crowd together at the bulb, so near it the image is also laid flat, centred
    // on the bulb (turning with Spin), and the two blend: the pattern runs through the core instead of a plain disc
    // of its mean colour (which read as a white hot spot). 0.50.28 (kit 1.10.0): it turns the same way as the copies
    // round it, and its images are about their size where the two blend (pnGoboCore), so it follows Copies and Pulse.
    // 0.50.30: Swirl, Swirl speed, Ripple and Drift move it as they move the copies (pnGoboCoreAt).
    float d = length(uv - 0.5) * 2.0;
    float w = smoothstep(0.06, 0.32, d);
    if (w < 1.0) {
      float kc;
      vec3 core = pnGoboCoreAt(uv, g0, d, pnGoboFlow.w > 0.5 ? pnGoboFlow.x : 0.0, kc);
      if (pnGoboFlow.w > 0.5) { float kc2; core = mix(core, pnGoboCoreAt(uv, g0, d, pnGoboFlow.y, kc2), pnGoboFlow.z); kc = mix(kc, kc2, pnGoboFlow.z); }
      c = mix(core, c, w);
      k = mix(kc, k, w);
    }
  }
  float b = pnGoboFx.y * (1.0 + pnGoboNear * (1.0 - smoothstep(0.0, 0.5, dist)));
  vec3 img = (b <= 1.0 ? c * b : mix(min(c * b, vec3(1.0)), vec3(1.0), clamp((b - 1.0) / 3.0, 0.0, 1.0))) * pnGoboInside(g) * k;
  // 0.50.30: the gobo applies in shadow too (what a shadow lets through came through the image as well): a shadow
  // where the image is dark no longer shows as plain light.
  return mix(vec3(1.0), img, pnGoboOn * (1.0 - clamp(pnGoboCut, 0.0, 1.0)));
}
`;
}

/**
 * Gobo: the light's output multiplied by an image, placed by an affine map from
 * the light's real vUvs (pnGoboA, pnGoboB → image uv). pnGoboTile 1: the image
 * repeats (its texture wraps); 0: one image, nothing outside it (a slide in a
 * projector, its edge softened by the blur). pnGoboOn: 0 off, else how strongly the image tints (0–1).
 * pnGoboFx: (blur 0-1, brightness 0-4). Only the lit part is coloured (PENUMBRA_SOFT: penumbraLit).
 * Appended at the end of main(), like Soft Shadows' mask: it reads vUvs, so it
 * never moves with a projected animation.
 */
registerPatch({
  id: "gobo",
  uniforms: GOBO_UNIFORMS,
  declare: ({ tex }) => goboGlsl(tex),
  leave: ({ out }) => `#ifdef PENUMBRA_SOFT\n  ${out}.rgb *= penumbraGobo(vUvs, penumbraLit(vUvs));\n#else\n  ${out}.rgb *= penumbraGobo(vUvs, 1.0);\n#endif`
});

/** Write gobo values into a shader's uniforms (those it has). */
export function setGoboUniforms(u, v) {
  if (!u || !("pnGoboOn" in u)) return;
  u.pnGoboOn = v.pnGoboOn ?? 0;
  if (v.pnGobo) u.pnGobo = v.pnGobo;
  if ("pnGoboNear" in u) u.pnGoboNear = v.pnGoboNear ?? 0;
  u.pnGoboTile = v.pnGoboTile ?? 0;
  if ("pnGoboMode" in u) u.pnGoboMode = v.pnGoboMode ?? 0;
  const vec = (k, d) => {
    if (!(k in u)) return;
    const val = v[k] ?? d;
    if (!val) return;
    if (u[k] instanceof Float32Array && u[k].length === val.length) u[k].set(val); else u[k] = new Float32Array(val);
  };
  vec("pnGoboFx", [0, 1]); vec("pnGoboPolar", [8, 0]); vec("pnGoboMove", [0, 0]);
  vec("pnGoboA", null); vec("pnGoboB", null);
  vec("pnGoboFxA", [0, 0.8, 0, 1]); vec("pnGoboFxB", [0, 1, 0, -1]); vec("pnGoboFxC", [0.5, 0.5, 1, 1]); vec("pnGoboOmni", [1, 0, 0.8]);
  vec("pnGoboFxD", [0, 0, 0, 0]); vec("pnGoboFlow", [0, 0, 0, 0]); vec("pnGoboP", [0, 0, 0]); vec("pnGoboCoreZ", [0, 0]); vec("pnGoboBulb", [0, 0]);
  if ("pnGoboFxTile" in u) u.pnGoboFxTile = v.pnGoboFxTile ?? 0;
  if ("pnGoboHw" in u) u.pnGoboHw = v.pnGoboHw ?? 0;
}
