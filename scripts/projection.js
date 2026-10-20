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

export const PROJ_UNIFORMS = () => ({
  pnProjOn: 0, pnProjA: new Float32Array([1, 0, 0, 1]), pnProjB: new Float32Array([0, 0]),
  // Gobo (gobo.js): an image the light shines through. Off by default.
  pnGoboOn: 0, pnGobo: globalThis.PIXI?.Texture?.WHITE ?? null, pnGoboA: new Float32Array([1, 0, 0, 1]), pnGoboB: new Float32Array([0, 0]), pnGoboTile: 0,
  pnGoboFx: new Float32Array([0, 1]),   // blur (0-1), brightness (0-4)
  pnGoboMode: 0, pnGoboPolar: new Float32Array([8, 1]), pnGoboMove: new Float32Array([0, 0])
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
 * The gobo's GLSL (uniforms and functions), shared by the lights' shaders
 * (injectGobo) and Volumetrics (which tints its air by the same image).
 * - pnGoboMode 0: through a frame, an affine map from the light's square
 *   (pnGoboA, pnGoboB; spin and drift move the frame, gobo.js). 1: round the
 *   light (point lights, a lantern): angle → across the image, `copies` times
 *   round; distance → up it, `radial` image heights per light radius;
 *   pnGoboMove shifts it (spin: turns, drift: outwards).
 * - Round the light the image has no mipmaps (the angle's seam would pick the
 *   blurriest level along a line), and fades out right at the light (copies
 *   crowd together there).
 */
export function goboGlsl(tex) {
  return `
uniform float pnGoboOn;
uniform sampler2D pnGobo;
uniform vec4 pnGoboA;
uniform vec2 pnGoboB;
uniform float pnGoboTile;
uniform vec2 pnGoboFx;     // blur (0-1), brightness (0-4)
uniform float pnGoboMode;  // 0 through a frame, 1 round the light
uniform vec2 pnGoboPolar;  // round the light: copies round, image heights per light radius
uniform vec2 pnGoboMove;   // round the light: spin (turns of one copy), drift (image heights)
float pnGoboNoise() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }
// Image coordinates at a point of the light's square (0-1 across it).
vec2 pnGoboUv(vec2 uv) {
  if (pnGoboMode > 0.5) {
    vec2 c = (uv - 0.5) * 2.0;
    return vec2(atan(c.y, c.x) / 6.2831853 * pnGoboPolar.x + pnGoboMove.x, length(c) * pnGoboPolar.y - pnGoboMove.y);
  }
  return vec2(dot(pnGoboA.xy, uv), dot(pnGoboA.zw, uv)) + pnGoboB;
}
// The image as a filter (Strength), no brightness: Volumetrics' tint.
vec3 pnGoboColour(vec2 g) {
  vec3 c = ${tex}(pnGobo, g).rgb;
  if (pnGoboTile < 0.5 && (g.x < 0.0 || g.y < 0.0 || g.x > 1.0 || g.y > 1.0)) c = vec3(0.0);
  return mix(vec3(1.0), c, pnGoboOn);
}
// One tap: the image (dark outside a single slide), as a filter (Strength), then Brightness: up to 1 it
// scales the light through; past 1 it scales on and washes towards white (all white at 4). Per tap, so
// Blur softens the result: dark lines blur as well as colours (a bright filter clamps; blurring before
// brightening left the lead lines sharp).
vec3 pnGoboTap(vec2 g, float bias) {
  vec3 c = ${tex}(pnGobo, g, bias).rgb;
  if (pnGoboTile < 0.5 && (g.x < 0.0 || g.y < 0.0 || g.x > 1.0 || g.y > 1.0)) c = vec3(0.0);
  vec3 f = mix(vec3(1.0), c, pnGoboOn);
  float b = pnGoboFx.y;
  return b <= 1.0 ? f * b : mix(min(f * b, vec3(1.0)), vec3(1.0), clamp((b - 1.0) / 3.0, 0.0, 1.0));
}
// The light's filter at a point of its square; lit: how much of the light gets there unshadowed (Soft
// Shadows), so what a shadow lets through stays plain light.
vec3 penumbraGobo(vec2 uv, float lit) {
  if (pnGoboOn <= 0.0) return vec3(1.0);
  vec2 g = pnGoboUv(uv);
  // Blur: a disc of taps (turned per pixel by a fixed noise, so it reads as smooth), radius up to 6% of the
  // image, plus a blurrier mip level for an image small on screen. Always a little: no stair-steps.
  float r = 0.0015 + 0.06 * pnGoboFx.x;
  float bias = 3.0 * pnGoboFx.x;
  float a = 6.2832 * pnGoboNoise();
  vec3 f = pnGoboTap(g, bias) * 0.2;
  for (int i = 0; i < 6; i++) {
    float t = a + float(i) * 1.0472;
    float rr = r * (i == 0 || i == 2 || i == 4 ? 1.0 : 0.55);
    f += pnGoboTap(g + rr * vec2(cos(t), sin(t)), bias) * (0.8 / 6.0);
  }
  // Round the light: plain right at the bulb.
  if (pnGoboMode > 0.5) f = mix(vec3(1.0), f, smoothstep(0.02, 0.12, length(uv - 0.5) * 2.0));
  return mix(vec3(1.0), f, clamp(lit, 0.0, 1.0));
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
  u.pnGoboTile = v.pnGoboTile ?? 0;
  if ("pnGoboMode" in u) u.pnGoboMode = v.pnGoboMode ?? 0;
  const vec = (k, d) => {
    if (!(k in u)) return;
    const val = v[k] ?? d;
    if (!val) return;
    if (u[k] instanceof Float32Array && u[k].length === val.length) u[k].set(val); else u[k] = new Float32Array(val);
  };
  vec("pnGoboFx", [0, 1]); vec("pnGoboPolar", [8, 1]); vec("pnGoboMove", [0, 0]);
  vec("pnGoboA", null); vec("pnGoboB", null);
}
