/**
 * Projected animations: Foundry's light animations (Torch, Pulse, Wave, Fog,
 * ...) draw in the light's own square (vUvs: 0.5, 0.5 is the light, ±0.5 its
 * radius). Penumbra's spotlights and directional lights have squares that
 * don't match what they light: a spotlight's is centred below the lamp while
 * its pool is off to one side, a directional light's spans the whole scene.
 * So for those two, while the light has an animation, the animation is fed a
 * projected position instead:
 * - spotlight: its pool (the oval where the cone meets the floor) maps to the
 *   animation's whole disc, aligned with the beam: a pulse ripples out from
 *   the middle of the pool, and the pattern grows, stretches and moves with
 *   the pool as the lamp rises, tilts or turns (a slide projector);
 * - directional light: a disc of PATTERN_SQUARES grid squares round the
 *   light's arrow, turned with the light's direction (the pattern's size on
 *   the floor stays the same, whatever the scene's size).
 *
 * How: in Foundry's own fragment source (before Penumbra's other patches),
 * every use of vUvs is renamed to pnUvs, a global set at the start of main()
 * from vUvs by an affine map (uniforms pnProjA, pnProjB; pnProjOn 0 = no
 * change). Penumbra's own additions (the spot's cone, Soft Shadows' mask) keep
 * reading the real vUvs, whether they're injected before this rewrite (a parent
 * class patched first: their calls are put back) or after.
 */

/** Grid squares from a directional light's arrow to the edge of its animation's disc. */
export const PATTERN_SQUARES = 8;

import { FX_WARP_GLSL, fxUniformsGlsl } from "../kit/fx.js";

export const PROJ_UNIFORMS = () => ({
  pnProjOn: 0, pnProjA: new Float32Array([1, 0, 0, 1]), pnProjB: new Float32Array([0, 0]),
  // Gobo (gobo.js): an image the light shines through. Off by default.
  pnGoboOn: 0, pnGobo: globalThis.PIXI?.Texture?.WHITE ?? null, pnGoboA: new Float32Array([1, 0, 0, 1]), pnGoboB: new Float32Array([0, 0]), pnGoboTile: 0,
  pnGoboFx: new Float32Array([0, 1]),   // blur (0-1), brightness (0-4)
  pnGoboMode: 0, pnGoboPolar: new Float32Array([8, 0]), pnGoboMove: new Float32Array([0, 0]), pnGoboMean: new Float32Array([1, 1, 1]),
  // 0.39: a softer copy towards the light's edge (mixed in by distance), and a brightness lift near the light.
  pnGoboFar: globalThis.PIXI?.Texture?.WHITE ?? null, pnGoboFarOn: 0, pnGoboNear: 0, pnGoboFarK: 0, pnGoboBulb: new Float32Array([0, 0]),
  // 0.50.13: how much of the gobo is held back in this layer (the background layer: by the light's Brightness, shared.js filterLevel)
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

/** The gobo uniforms alone (point lights' shaders, Volumetrics). */
export const GOBO_UNIFORMS = () => {
  const u = PROJ_UNIFORMS();
  for (const k of ["pnProjOn", "pnProjA", "pnProjB"]) delete u[k];
  return u;
};

const DECL = /\b(?:varying|in)\s+(?:(?:highp|mediump|lowp)\s+)?vec2\s+vUvs\s*;/;

/** Foundry's fragment source with its vUvs projected (unchanged if it doesn't look as expected). */
export function projectUvs(src) {
  if (typeof src !== "string" || src.includes("pnUvs")) return src;
  const m = src.match(DECL);
  if (!m) return src;
  const at = m.index + m[0].length;
  // Penumbra's own patches (Soft Shadows' mask, the spot's cone, Bounce) may already be in when this runs (a
  // parent class patched first): their calls keep the real position, or the shadows would move with the pattern.
  let rest = src.slice(at).replace(/\bvUvs\b/g, "pnUvs").replace(/\b((?:penumbra|bounce)\w*)\(\s*pnUvs\s*(?=[,)])/g, "$1(vUvs");
  const mainIdx = rest.search(/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/);
  if (mainIdx < 0) return src;
  const open = rest.indexOf("{", mainIdx) + 1;
  rest = `${rest.slice(0, open)}\n  pnUvs = pnProjOn > 0.5 ? vec2(dot(pnProjA.xy, vUvs), dot(pnProjA.zw, vUvs)) + pnProjB : vUvs;${rest.slice(open)}`;
  return `${src.slice(0, at)}
uniform float pnProjOn;
uniform vec4 pnProjA;
uniform vec2 pnProjB;
vec2 pnUvs;
${rest}`;
}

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
 * (injectGobo) and Volumetrics (which tints its air by the same image).
 * - pnGoboMode 0: through a frame, an affine map from the light's square
 *   (pnGoboA, pnGoboB; spin and drift move the frame, gobo.js). 1: round the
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
uniform vec3 pnGoboMean;   // Omni: the image's mean colour (kept for readers; the core shows the image laid flat since 0.38)
uniform sampler2D pnGoboFar;  // 0.39: the image blurred more, for the light's edge (a lamp's or spotlight's bulb)
uniform float pnGoboFarOn;
uniform vec2 pnGoboBulb;     // 0.50.36: the bulb's width over the image's (image widths), the light's radius ÷ its height (0: none)
uniform float pnGoboFarK;     // 0.50.34: the light's radius ÷ its height: how the blurred image comes in (gobo.js lampMix)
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
// One reading of an image at g, tiled here (kit fx.js's fxTile: Repeat and Mirror on every kind of light, 0.50.26;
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
// Contrast are baked into the image (gobo.js). Brightness acts on the image (up to 1 it scales it; past 1
// it washes towards white, all white at 4), then Strength mixes it in (0: no gobo at all).
// The image at g, d (0-1) of the light's radius from it: sharper near the light, the softer copy towards its edge
// (0.39, as a shadow's penumbra widens with distance).
vec3 pnGoboTap(vec2 g, vec2 gd, float d) {
#ifdef PN_GOBO_BULB
  // 0.50.36: blurred by the bulb as a real pattern in front of it is: 0 under the lamp, then
  // bulb width × (√(1 + (k·d)²) − 1), k the light's radius ÷ its height (gobo.js lampBlur).
  if (pnGoboBulb.x > 0.0) {
    float x = clamp(d, 0.0, 1.0);
    float w = min(0.5, pnGoboBulb.x * (sqrt(1.0 + pnGoboBulb.y * pnGoboBulb.y * x * x) - 1.0));
    return pnGoboReadBlur(pnGobo, g, gd, w);
  }
#endif
  vec3 c = pnGoboRead(pnGobo, g, gd);
  if (pnGoboFarOn > 0.5) {
    // 0.50.34: as a bulb's penumbra widens with how much further the light travels than straight down (gobo.js lampMix).
    float x = clamp(d, 0.0, 1.0), k = pnGoboFarK;
    float t = k > 1e-3 ? (sqrt(1.0 + k * k * x * x) - 1.0) / (sqrt(1.0 + k * k) - 1.0) : x * x;
    c = mix(c, pnGoboRead(pnGoboFar, g, gd), t);
  }
  return c;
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
 * never moves with a projected animation. Unchanged if the source doesn't look
 * as expected, or already has it.
 */
export function injectGobo(src) {
  if (typeof src !== "string" || src.includes("penumbraGobo") || !DECL.test(src)) return src;
  const mainIdx = src.search(/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/);
  if (mainIdx < 0) return src;
  const open = src.indexOf("{", mainIdx);
  let depth = 0, close = -1;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) { close = i; break; }
  }
  if (close < 0) return src;
  const es3 = /#version\s+300\s+es/.test(src);
  let out = "gl_FragColor";
  if (es3 || !src.includes("gl_FragColor")) {
    const m = src.match(/out\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(\w+)\s*;/);
    if (!m) return src;
    out = m[1];
  }
  const tex = es3 ? "texture" : "texture2D";
  const glsl = goboGlsl(tex);
  return `${src.slice(0, mainIdx)}${glsl}\n${src.slice(mainIdx, close)}\n#ifdef PENUMBRA_SOFT\n  ${out}.rgb *= penumbraGobo(vUvs, penumbraLit(vUvs));\n#else\n  ${out}.rgb *= penumbraGobo(vUvs, 1.0);\n#endif\n${src.slice(close)}`;
}

/** Foundry's fragment source with its animation projected and a gobo slot. */
export const projectSource = src => injectGobo(projectUvs(src));

/**
 * The affine map from a light's square (centre x, y, radius r: vUvs) to a
 * frame's disc (centre cx, cy; unit axis ux, uy; half extents a along it, b
 * across): { pnProjA: [row0, row1], pnProjB }.
 */
export function projMap({ x, y, r }, { cx, cy, ux, uy, a, b }) {
  const vx = -uy, vy = ux;
  const x0 = x - r - cx, y0 = y - r - cy;
  return {
    pnProjA: new Float32Array([r * ux / a, r * uy / a, r * vx / b, r * vy / b]),
    pnProjB: new Float32Array([0.5 + 0.5 * (ux * x0 + uy * y0) / a, 0.5 + 0.5 * (vx * x0 + vy * y0) / b])
  };
}

/** A spotlight's pool as a frame: its oval's middle, the beam's direction on the floor, its half length and width. */
export function poolFrame(pts, lx, ly, tx, ty) {
  let ux = tx - lx, uy = ty - ly;
  const L = Math.hypot(ux, uy);
  if (L > 1e-6) { ux /= L; uy /= L; } else { ux = 1; uy = 0; }
  const vx = -uy, vy = ux;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [px, py] of pts) {
    const u = px * ux + py * uy, v = px * vx + py * vy;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  if (!Number.isFinite(u0)) return null;
  const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
  return { cx: um * ux + vm * vx, cy: um * uy + vm * vy, ux, uy, a: Math.max(1, (u1 - u0) / 2), b: Math.max(1, (v1 - v0) / 2) };
}

/** Is an animation set on this source? */
export const isAnimated = src => !!(src?.data?.animation?.type ?? src?.animation?.type);

/** Projected variants of shader classes, built once per class. */
const cache = new Map();
export function projectedShaderFor(Base) {
  if (!Base || Base.penumbraProjected) return Base;
  if (cache.has(Base)) return cache.get(Base);
  let Derived = Base;
  try {
    const viaCreate = typeof Base._createFragmentShader === "function";
    const src = viaCreate ? Base._createFragmentShader() : Base.fragmentShader;
    const frag = projectSource(src);
    if (frag !== src) {
      Derived = viaCreate
        ? class extends Base {
          static penumbraProjected = true;
          static _createFragmentShader(...args) { return projectSource(super._createFragmentShader(...args)); }
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...PROJ_UNIFORMS() }; }
        }
        : class extends Base {
          static penumbraProjected = true;
          static fragmentShader = frag;
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...PROJ_UNIFORMS() }; }
        };
      Object.defineProperty(Derived, "name", { value: `PenumbraProjected${Base.name || "Shader"}` });
    }
  } catch (err) {
    console.error("penumbra | projection | failed to patch", Base?.name, err);
  }
  cache.set(Base, Derived);
  return Derived;
}

/** Gobo-only variants of shader classes (point lights: gobo.js), built once per class. */
const goboCache = new Map();
export function goboShaderFor(Base) {
  if (!Base || Base.penumbraGobo || Base.penumbraProjected) return Base;
  if (goboCache.has(Base)) return goboCache.get(Base);
  let Derived = Base;
  try {
    const viaCreate = typeof Base._createFragmentShader === "function";
    const src = viaCreate ? Base._createFragmentShader() : Base.fragmentShader;
    const frag = injectGobo(src);
    if (frag !== src) {
      Derived = viaCreate
        ? class extends Base {
          static penumbraGobo = true;
          static _createFragmentShader(...args) { return injectGobo(super._createFragmentShader(...args)); }
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...GOBO_UNIFORMS() }; }
        }
        : class extends Base {
          static penumbraGobo = true;
          static fragmentShader = frag;
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...GOBO_UNIFORMS() }; }
        };
      Object.defineProperty(Derived, "name", { value: `PenumbraGobo${Base.name || "Shader"}` });
    }
  } catch (err) {
    console.error("penumbra | gobo | failed to patch", Base?.name, err);
  }
  goboCache.set(Base, Derived);
  return Derived;
}

/** Push projection values into a source's layer shaders (off: identity). */
export function applyProjection(src, values) {
  const v = values ?? { pnProjOn: 0 };
  for (const layer of Object.values(src?.layers ?? {})) {
    const u = (layer?.shader ?? layer?.mesh?.shader)?.uniforms;
    if (!u || !("pnProjOn" in u)) continue;
    u.pnProjOn = v.pnProjOn ?? 0;
    if (v.pnProjA) { if (u.pnProjA instanceof Float32Array) u.pnProjA.set(v.pnProjA); else u.pnProjA = new Float32Array(v.pnProjA); }
    if (v.pnProjB) { if (u.pnProjB instanceof Float32Array) u.pnProjB.set(v.pnProjB); else u.pnProjB = new Float32Array(v.pnProjB); }
    setGoboUniforms(u, v);
  }
}

/** Write gobo values into a shader's uniforms (those it has). */
export function setGoboUniforms(u, v) {
  if (!u || !("pnGoboOn" in u)) return;
  u.pnGoboOn = v.pnGoboOn ?? 0;
  if (v.pnGobo) u.pnGobo = v.pnGobo;
  if ("pnGoboFarOn" in u) { u.pnGoboFarOn = v.pnGoboFar ? (v.pnGoboFarOn ?? 1) : 0; if (v.pnGoboFar) u.pnGoboFar = v.pnGoboFar; }
  if ("pnGoboNear" in u) u.pnGoboNear = v.pnGoboNear ?? 0;
  if ("pnGoboFarK" in u) u.pnGoboFarK = v.pnGoboFarK ?? 0;
  u.pnGoboTile = v.pnGoboTile ?? 0;
  if ("pnGoboMode" in u) u.pnGoboMode = v.pnGoboMode ?? 0;
  const vec = (k, d) => {
    if (!(k in u)) return;
    const val = v[k] ?? d;
    if (!val) return;
    if (u[k] instanceof Float32Array && u[k].length === val.length) u[k].set(val); else u[k] = new Float32Array(val);
  };
  vec("pnGoboFx", [0, 1]); vec("pnGoboPolar", [8, 0]); vec("pnGoboMove", [0, 0]); vec("pnGoboMean", [1, 1, 1]);
  vec("pnGoboA", null); vec("pnGoboB", null);
  vec("pnGoboFxA", [0, 0.8, 0, 1]); vec("pnGoboFxB", [0, 1, 0, -1]); vec("pnGoboFxC", [0.5, 0.5, 1, 1]); vec("pnGoboOmni", [1, 0, 0.8]);
  vec("pnGoboFxD", [0, 0, 0, 0]); vec("pnGoboFlow", [0, 0, 0, 0]); vec("pnGoboP", [0, 0, 0]); vec("pnGoboCoreZ", [0, 0]); vec("pnGoboBulb", [0, 0]);
  if ("pnGoboFxTile" in u) u.pnGoboFxTile = v.pnGoboFxTile ?? 0;
  if ("pnGoboHw" in u) u.pnGoboHw = v.pnGoboHw ?? 0;
}
