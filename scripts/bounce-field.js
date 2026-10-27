/**
 * Bounce as a light field (prototype, 0.33): bounced light spreads over a
 * coarse grid on the GPU, held in by walls, instead of rooms being worked out
 * on the CPU.
 *
 * Three small render textures over the scene rect, `texelsPerSquare` texels
 * per grid square (at most `maxSide` texels a side):
 * - emission E: where light lands and how much (each light's lit shape, its
 *   falloff, its colour), added up;
 * - walls W: light-blocking walls drawn as lines (1 = blocks, a low wall
 *   less), redrawn whenever edges change (doors moving: every frame);
 * - the field M, ping-ponged: each pass every texel takes
 *     M = (1 − a) · E · albedo + a · average of its open neighbours' M
 *   Walls are left out of the average (light reflects off them); past the
 *   scene's edge counts as dark (light leaks out of open ground). A closed
 *   room fills up to about the average light landing in it; open ground
 *   thins out within `reach` squares of where light lands; a half-open space
 *   comes out between. No rooms, no thresholds: everything is continuous,
 *   so a light turning a degree or a door opening a little changes the field
 *   a little.
 * The field is kept between updates (warm start): a change flows in over a
 * few frames instead of being solved from scratch.
 *
 * Pure PIXI 7 (no Foundry): bounce.js feeds it lights and walls and draws it.
 */

export const FIELD = {
  texelsPerSquare: 2,   // two per square: a one-square doorway stays open between its jambs
  maxSide: 256,         // texels on the longest side at most (big scenes get coarser texels)
  reach: 3,             // squares: how far bounced light spreads from where it lands (e-folding)
  nearReach: 1,         // squares: the glow just round where light lands (a second, short field: the brightest
                        // bounce comes off the floor right next to a hot spot)
  nearPasses: 24,       // passes per update for the short field at most (it settles in about a dozen)
  passes: 48,           // passes per update (the field carries on from where it was)
  wallWidth: 1.2        // texels: thick enough that light never slips diagonally through a wall line, thin enough that
                        // a one-square doorway (two texels) stays open between its jambs
};

const VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute vec2 aTextureCoord;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vUv;
varying vec2 vWorld;
void main() {
  vUv = aTextureCoord;
  vWorld = aVertexPosition;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;

/** Where one light lands: flat (directional) or a lamp's falloff (bright to dim, softened at its edge). */
const EMIT_FRAG = `
precision highp float;
varying vec2 vWorld;
uniform float uKind;     // 0 flat, 1 lamp
uniform vec2 uCenter;
uniform vec2 uRadii;     // bright, dim (px)
uniform vec3 uColor;     // colour × intensity
uniform sampler2D uFloor;  // the floor's colours over the scene rect (white without one)
uniform vec4 uRect;        // the scene rect (world px): where uFloor lies
uniform vec3 uAlbedo;      // a plain floor's colour
uniform float uFloorMix;   // this light's Colour: 0 its own colour on a plain floor, 1 the floor's colours
uniform sampler2D uMask;   // Soft Shadows' mask for this light (R = how much of it is hidden), when it has one:
uniform vec4 uMaskRect;    // finite-height walls (raised walls, a sliding door's panels) shadow its emission too
uniform float uMaskOn;
void main() {
  float k = 1.0;
  if (uMaskOn > 0.5) {
    vec2 mq = (vWorld - uMaskRect.xy) / uMaskRect.zw;
    if (mq.x >= 0.0 && mq.y >= 0.0 && mq.x <= 1.0 && mq.y <= 1.0) k *= 1.0 - clamp(texture2D(uMask, mq).r, 0.0, 1.0);
  }
  if (uKind > 0.5) {
    float r = length(vWorld - uCenter);
    k = r <= uRadii.x ? 1.0 : 0.5 * (1.0 - smoothstep(0.85 * uRadii.y, uRadii.y, r));
    if (r > uRadii.y) k = 0.0;
  }
  vec3 floorCol = texture2D(uFloor, (vWorld - uRect.xy) / uRect.zw).rgb;
  gl_FragColor = vec4(uColor * k * mix(uAlbedo, floorCol, uFloorMix), 1.0);
}`;

/** One pass of the spread (see above). */
const STEP_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uM;
uniform sampler2D uE;
uniform sampler2D uW;
uniform vec2 uTexel;
uniform float uA;
float openAt(vec2 q) {
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return -1.0;
  return 1.0 - texture2D(uW, q).r;
}
void main() {
  float self = 1.0 - texture2D(uW, vUv).r;
  vec3 s = vec3(0.0);
  float n = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 d = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(-1.0, 0.0) : i == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
    vec2 q = vUv + d * uTexel;
    float o = openAt(q);
    if (o < 0.0) { n += 1.0; continue; }        // past the scene's edge: dark (light leaks out)
    s += o * texture2D(uM, q).rgb;
    n += o;                                       // a wall isn't counted at all: light reflects off it
  }
  vec3 avg = n > 0.0 ? s / n : vec3(0.0);
  vec3 e = texture2D(uE, vUv).rgb;
  gl_FragColor = vec4(self * ((1.0 - uA) * e + uA * avg), 1.0);
}`;

/**
 * Lit wall faces (see BounceField#face): a glow hugging walls where light lands near them, drawn on top of the
 * fields (never spread: spread, it became a soft ball away from the wall). For each open cell: the nearest wall
 * within reach (8 directions, uSteps cells), fading with the distance to it, × the brightest light landing on the
 * cells walked (fading with its distance), which stop at a wall (light beyond one never counts) × uFace. So shade
 * beside a lit wall glows in a band along the wall's foot, as wide as the reach.
 */
const FACE_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uE;
uniform sampler2D uW;
uniform vec2 uTexel;
uniform float uFace;
uniform float uSteps;   // how far to look, in cells (the reach in squares × cells a square; at most 16)
void main() {
  if (uFace <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  // Stored × the cell's openness: drawn ÷ the openness (both smoothed), a wall cell neither glows into the dark
  // side of a slanted wall (bright teeth) nor leaves a notch in the lit side's glow.
  float self = 1.0 - texture2D(uW, vUv).r;
  vec3 lit = texture2D(uE, vUv).rgb;   // the brightest light landing near, fading with its distance
  float nearest = 1e3;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * 0.7853982;
    vec2 d = vec2(floor(cos(a) + 0.5), floor(sin(a) + 0.5));
    float len = length(d);
    for (int st = 1; st <= 16; st++) {
      if (float(st) > uSteps) break;
      vec2 q = vUv + d * float(st) * uTexel;
      if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) break;
      float w = texture2D(uW, q).r;
      // A diagonal step mustn't slip between the corners of a slanted wall's stair-steps: its two side cells count.
      if (len > 1.2) w = max(w, max(texture2D(uW, q - vec2(d.x, 0.0) * uTexel).r, texture2D(uW, q - vec2(0.0, d.y) * uTexel).r));
      // Where the wall starts within the cell (its coverage), for a smooth distance instead of whole steps.
      if (w > 0.2) { nearest = min(nearest, (float(st) - clamp(w, 0.0, 1.0)) * len); break; }
      lit = max(lit, texture2D(uE, q).rgb * (1.0 - (float(st) - 1.0) / max(uSteps, 1.0)));
    }
  }
  float t = clamp(1.0 - nearest / max(uSteps, 1.0), 0.0, 1.0);
  gl_FragColor = vec4(uFace * t * t * lit * self, 1.0);
}`;

/**
 * A small blur for the lit walls' glow (3 × 3, tent weights), skipping cells under walls so it doesn't creep
 * through them (walls are drawn over a cell wide): smooths the steps of the 8-direction walk.
 */
const SOFT_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uT;
uniform sampler2D uW;
uniform vec2 uTexel;
void main() {
  vec3 s = vec3(0.0);
  float n = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 q = vUv + vec2(float(i), float(j)) * uTexel;
    float k = (i == 0 ? 2.0 : 1.0) * (j == 0 ? 2.0 : 1.0) * (i == 0 && j == 0 ? 1.0 : 1.0 - texture2D(uW, q).r);
    s += k * texture2D(uT, q).rgb;
    n += k;
  }
  gl_FragColor = vec4((n > 0.0 ? s / n : texture2D(uT, vUv).rgb) * (1.0 - texture2D(uW, vUv).r), 1.0);
}`;

/**
 * The field as drawn (display only, never fed back): a texel under a wall line is dark in the field (it
 * blocks), and the field is drawn smoothed, so every wall had a dark fringe on both sides, like ambient
 * occlusion. Here a wall texel takes its open neighbours' average (8 around), and a partly covered one its own
 * value unscaled, blended toward that average.
 */
const DISP_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uM;
uniform sampler2D uW;
uniform vec2 uTexel;
void main() {
  float self = 1.0 - texture2D(uW, vUv).r;
  vec3 m = texture2D(uM, vUv).rgb;
  if (self > 0.999) { gl_FragColor = vec4(m, 1.0); return; }
  vec3 s = vec3(0.0);
  float n = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    if (i == 0 && j == 0) continue;
    vec2 q = vUv + vec2(float(i), float(j)) * uTexel;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) continue;
    float o = 1.0 - texture2D(uW, q).r;
    o *= o;                                  // mostly the fully open ones
    s += o * texture2D(uM, q).rgb / max(o > 0.0 ? 1.0 - texture2D(uW, q).r : 1.0, 0.05);
    n += o;
  }
  vec3 avg = n > 0.0 ? s / n : m;
  // A partly covered cell's own value, unscaled, only when it's mostly open (dividing a nearly closed one's
  // tiny value made bright and dark teeth along slanted walls).
  vec3 own = m / max(self, 0.5);
  gl_FragColor = vec4(mix(avg, own, smoothstep(0.5, 1.0, self)), 1.0);
}`;

/** The field as a lift for Soft Shadows' overlay: R = G = its brightness × uK (8-bit). */
const LUM_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uM;
uniform sampler2D uNear;
uniform sampler2D uWalls;   // lit wall faces × openness (FACE_FRAG): ÷ the openness here
uniform sampler2D uW;
uniform float uK;
uniform float uNearK;
uniform float uLiftExp;
void main() {
  vec3 m = texture2D(uM, vUv).rgb * uK + texture2D(uNear, vUv).rgb * uNearK
    + texture2D(uWalls, vUv).rgb / max(1.0 - texture2D(uW, vUv).r, 0.05);
  float v = pow(min(1.0, max(m.r, max(m.g, m.b))), uLiftExp);
  gl_FragColor = vec4(v, v, 0.0, 1.0);
}`;

/**
 * The field drawn as light (Bounce's mesh in Foundry's illumination layer):
 * from the scene's darkness colour (uDark) towards its brightest (uBright) by
 * the field's brightness × uGain (at most uCap), in the field's hue (uHue: how
 * much of it). Blended like a light (the brightest wins), so where light
 * lands directly the bounce doesn't show; where it doesn't, it lifts.
 */
const LIGHT_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uField;
uniform vec3 uDark;
uniform vec3 uBright;
uniform sampler2D uNear;
uniform sampler2D uWalls;   // lit wall faces (× their strength and the cells' openness)
uniform sampler2D uWallMask; // the walls (1 = blocks): the glow is ÷ openness, smoothed alike
uniform float uGain;
uniform float uNearGain;
uniform float uCap;
uniform float uHue;
uniform float uLiftExp;   // Lift: the dim bounce raised (< 1) or kept down (> 1), the brightest unchanged
void main() {
  vec3 walls = texture2D(uWalls, vUv).rgb / max(1.0 - texture2D(uWallMask, vUv).r, 0.05);
  vec3 m = max(texture2D(uField, vUv).rgb * uGain + texture2D(uNear, vUv).rgb * uNearGain + walls, vec3(0.0));
  float peak = max(m.r, max(m.g, m.b));
  float b = uCap * pow(clamp(peak / max(uCap, 1e-4), 0.0, 1.0), uLiftExp);
  vec3 hue = peak > 1e-4 ? m / peak : vec3(1.0);
  // Dither (about one 8-bit step): a dark, wide gradient doesn't band.
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  vec3 c = mix(uDark, uBright * mix(vec3(1.0), hue, uHue), b) + n / 255.0;
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}`;

/** A shader for the field drawn as light (see LIGHT_FRAG); quad with aVertexPosition (world) and aTextureCoord. */
export function fieldLightShader(uniforms = {}) {
  return PIXI.Shader.from(VERT, LIGHT_FRAG, {
    uField: PIXI.Texture.WHITE, uNear: PIXI.Texture.WHITE, uWalls: PIXI.Texture.EMPTY, uWallMask: PIXI.Texture.EMPTY, uNearGain: 0, uLiftExp: 1, uDark: new Float32Array([0, 0, 0]), uBright: new Float32Array([1, 1, 1]), uGain: 3, uCap: 0.8, uHue: 0.6, ...uniforms
  });
}

/** The spread's step weight for a reach of `reachTexels` (e-folding length of the 4-neighbour average). */
export function stepWeight(reachTexels) {
  const L2 = Math.max(0.25, reachTexels) ** 2;
  // a / (4 (1 − a)) = L²  →  a = 4L² / (1 + 4L²)
  return (4 * L2) / (1 + 4 * L2);
}

/** The grid for a scene rect: texels across and down, and world px per texel. */
export function fieldGrid(rect, gridSize, { texelsPerSquare = FIELD.texelsPerSquare, maxSide = FIELD.maxSide } = {}) {
  let px = gridSize / texelsPerSquare;
  const longest = Math.max(rect.width, rect.height);
  if (longest / px > maxSide) px = longest / maxSide;
  return { w: Math.max(1, Math.ceil(rect.width / px)), h: Math.max(1, Math.ceil(rect.height / px)), px };
}

export class BounceField {
  /**
   * @param {PIXI.Renderer} renderer
   * @param {{x,y,width,height}} rect  the scene rect (world px)
   * @param {number} gridSize          px per grid square
   */
  constructor(renderer, rect, gridSize, options = {}) {
    this.renderer = renderer;
    this.rect = rect;
    this.opts = { ...FIELD, ...options };
    const { w, h, px } = fieldGrid(rect, gridSize, this.opts);
    this.w = w; this.h = h; this.px = px;
    this.reachTexels = (this.opts.reach * gridSize) / px;
    this.gridSize = gridSize;
    const type = this.floatType();
    const make = t => PIXI.RenderTexture.create({ width: w, height: h, scaleMode: PIXI.SCALE_MODES.LINEAR, ...(t ? { type: t } : {}) });
    this.E = make(type);
    this.F = make(type);    // lit wall faces (FACE_FRAG): drawn on top of the fields, never spread
    this.F2 = make(type);   // its blur's other half
    this.W = make(null);
    this.M = [make(type), make(type)];
    this.N = [make(type), make(type)];   // the short field (glow next to where light lands)
    this.cur = 0;
    this.ncur = 0;
    this.precise = !!type;
    // World → texture: everything drawn into the textures sits in this container.
    this.world = new PIXI.Container();
    this.world.scale.set(1 / px);
    this.world.position.set(-rect.x / px, -rect.y / px);
    this.quad = new PIXI.Geometry()
      .addAttribute("aVertexPosition", new Float32Array([0, 0, w, 0, w, h, 0, h]), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
      .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    this.stepShader = PIXI.Shader.from(VERT, STEP_FRAG, {
      uM: this.M[0], uE: this.E, uW: this.W, uTexel: new Float32Array([1 / w, 1 / h]),
      uA: stepWeight(this.reachTexels)
    });
    this.stepMesh = new PIXI.Mesh(this.quad, this.stepShader);
    this.nearShader = new PIXI.Shader(this.stepShader.program, { ...this.stepShader.uniforms, uM: this.N[0],
      uA: stepWeight((this.opts.nearReach * gridSize) / px) });
    this.nearMesh = new PIXI.Mesh(this.quad, this.nearShader);
    this.emitProgram = PIXI.Program.from(VERT, EMIT_FRAG);
    this.albedo = new Float32Array([0.5, 0.5, 0.5]);
    this.floor = PIXI.Texture.WHITE;
    this.faceShader = PIXI.Shader.from(VERT, FACE_FRAG, { uE: this.E, uW: this.W, uTexel: new Float32Array([1 / w, 1 / h]), uFace: 0, uSteps: 2 });
    this.faceMesh = new PIXI.Mesh(this.quad, this.faceShader);
    this.softShader = PIXI.Shader.from(VERT, SOFT_FRAG, { uT: this.F, uW: this.W, uTexel: new Float32Array([1 / w, 1 / h]) });
    this.softMesh = new PIXI.Mesh(this.quad, this.softShader);
    this.D = [make(type), make(type)];   // the two fields as drawn (DISP_FRAG): far, near
    this.dispShader = PIXI.Shader.from(VERT, DISP_FRAG, { uM: this.M[0], uW: this.W, uTexel: new Float32Array([1 / w, 1 / h]) });
    this.dispMesh = new PIXI.Mesh(this.quad, this.dispShader);
    this.lum = make(null);
    this.lumShader = PIXI.Shader.from(VERT, LUM_FRAG, { uM: this.D[0], uNear: this.D[1], uWalls: this.F, uW: this.W, uK: 1, uNearK: 0, uLiftExp: 1 });
    this.lumMesh = new PIXI.Mesh(this.quad, this.lumShader);
    this.clear();
  }

  /** Half floats where the GPU can draw into them (the field goes past 1 and wants fine steps), else 8-bit. */
  floatType() {
    const r = this.renderer, ext = r?.context?.extensions ?? {};
    if (r?.context?.webGLVersion === 2 && (ext.colorBufferFloat || r.gl?.getExtension?.("EXT_color_buffer_float"))) return PIXI.TYPES.HALF_FLOAT;
    return null;
  }

  clear() {
    const empty = new PIXI.Container();
    for (const t of [this.E, this.F, this.F2, this.W, ...this.M, ...this.N, ...(this.D ?? []), this.lum].filter(Boolean)) this.renderer.render(empty, { renderTexture: t, clear: true });
  }

  /** The floor's colour (0–1 each): how much of the light landing on it bounces, and in what colour. */
  setAlbedo(rgb) { this.albedo = new Float32Array(rgb); }

  /**
   * The floor's own colours (a texture over the scene rect, or null). Each light mixes them in by its own
   * Colour (`floorMix` in setEmission); without a floor, every light bounces off a plain grey one.
   */
  setFloor(texture) { this.floor = texture ?? null; }

  /**
   * Lit wall faces: how much light a lit wall bounces onto the floor in front of it (0 = none), and how far
   * out from the wall (squares; the same at any resolution, at most 16 cells).
   */
  setFace(k, reachSquares = 1) {
    const perSquare = this.gridSize / this.px;
    this.faceShader.uniforms.uFace = Math.max(0, k);
    this.faceShader.uniforms.uSteps = Math.min(16, Math.max(1, Math.round(reachSquares * perSquare)));
    this.face();
  }

  /** How far bounced light spreads (squares). */
  setReach(squares, gridSize) {
    this.reachTexels = (squares * gridSize) / this.px;
    this.stepShader.uniforms.uA = stepWeight(this.reachTexels);
  }

  /** How far the short field (the glow next to where light lands) spreads (squares). */
  setNearReach(squares, gridSize) {
    this.nearShader.uniforms.uA = stepWeight((squares * gridSize) / this.px);
  }

  /**
   * Walls that block light: [{ ax, ay, bx, by, block = 1 }] (block 0–1: a low
   * wall lets some bounce over it). Redraw whenever edges change.
   */
  setWalls(segments) {
    const g = new PIXI.Graphics();
    const width = this.opts.wallWidth * this.px;
    for (const s of segments) {
      const b = Math.min(1, Math.max(0, s.block ?? 1));
      if (!(b > 0)) continue;
      g.lineStyle({ width, color: 0xffffff, alpha: b, cap: PIXI.LINE_CAP.BUTT });
      g.moveTo(s.ax, s.ay).lineTo(s.bx, s.by);
    }
    this.world.removeChildren();
    this.world.addChild(g);
    this.renderer.render(this.world, { renderTexture: this.W, clear: true });
    this.world.removeChildren();
    g.destroy();
    this.face();
  }

  /**
   * Where light lands: [{ polygons: [flat px arrays], kind: "flat" | "lamp",
   * x, y, bright, dim (px), color: [r, g, b] (× intensity), floorMix (0–1: how much of the floor's
   * colour it takes) }]. Added up.
   */
  setEmission(lights) {
    const meshes = [];
    for (const l of lights) {
      for (const poly of l.polygons ?? []) {
        if (!(poly?.length >= 6)) continue;
        const idx = PIXI.utils.earcut(poly);
        if (!idx.length) continue;
        const uvs = new Float32Array(poly.length);
        const geom = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(poly), 2)
          .addAttribute("aTextureCoord", uvs, 2).addIndex(new Uint16Array(idx));
        const shader = new PIXI.Shader(this.emitProgram, {
          uKind: l.kind === "lamp" ? 1 : 0, uCenter: new Float32Array([l.x ?? 0, l.y ?? 0]),
          uRadii: new Float32Array([l.bright ?? 0, l.dim ?? 0]), uColor: new Float32Array(l.color ?? [1, 1, 1]),
          uFloor: this.floor ?? PIXI.Texture.WHITE, uRect: new Float32Array([this.rect.x, this.rect.y, this.rect.width, this.rect.height]),
          uAlbedo: this.albedo, uFloorMix: this.floor ? Math.min(1, Math.max(0, l.floorMix ?? 1)) : 0,
          uMask: l.mask?.texture ?? PIXI.Texture.WHITE, uMaskRect: new Float32Array(l.mask?.rect ?? [0, 0, 1, 1]), uMaskOn: l.mask?.texture ? 1 : 0
        });
        const mesh = new PIXI.Mesh(geom, shader);
        mesh.blendMode = PIXI.BLEND_MODES.ADD;
        meshes.push(mesh);
      }
    }
    this.world.removeChildren();
    if (meshes.length) this.world.addChild(...meshes);
    this.renderer.render(this.world, { renderTexture: this.E, clear: true });
    this.world.removeChildren();
    for (const m of meshes) m.destroy({ children: true });
    this.face();
  }

  /** Spread for `n` passes (from where the field was); the short field for up to nearPasses of them. */
  step(n = this.opts.passes) {
    for (let i = 0; i < n; i++) {
      const from = this.M[this.cur], to = this.M[1 - this.cur];
      this.stepShader.uniforms.uM = from;
      this.renderer.render(this.stepMesh, { renderTexture: to, clear: false });
      this.cur = 1 - this.cur;
    }
    const nn = Math.min(n, this.opts.nearPasses);
    for (let i = 0; i < nn; i++) {
      const from = this.N[this.ncur], to = this.N[1 - this.ncur];
      this.nearShader.uniforms.uM = from;
      this.renderer.render(this.nearMesh, { renderTexture: to, clear: false });
      this.ncur = 1 - this.ncur;
    }
    // As drawn: wall texels filled from their open neighbours (no dark fringe along walls).
    for (const [src, k] of [[this.M[this.cur], 0], [this.N[this.ncur], 1]]) {
      this.dispShader.uniforms.uM = src;
      this.renderer.render(this.dispMesh, { renderTexture: this.D[k], clear: false });
    }
    return this.texture;
  }

  /**
   * Lit wall faces (run after the emission or walls change): light landing near a wall lights its face, which
   * bounces back onto the ground in front of it: a glow hugging the wall (FACE_FRAG), drawn on top of the fields.
   */
  face() {
    this.renderer.render(this.faceMesh, { renderTexture: this.F, clear: false });
    // Twice through the small blur (F → F2 → F).
    for (const [from, to] of [[this.F, this.F2], [this.F2, this.F]]) {
      this.softShader.uniforms.uT = from;
      this.renderer.render(this.softMesh, { renderTexture: to, clear: false });
    }
  }

  /** Lit wall faces as drawn (FACE_FRAG; × openness: draw ÷ (1 − wallMask)); same mapping as the fields. */
  get walls() { return this.F; }

  /** The walls texture (1 = blocks), for drawing the lit walls' glow. */
  get wallMask() { return this.W; }

  /** The field's brightness × k into `lum` (R = G, 8-bit): what Soft Shadows' overlay is lifted by. */
  resolve(k = 1, nearK = 0, liftExp = 1) {
    this.lumShader.uniforms.uLiftExp = liftExp;
    this.lumShader.uniforms.uM = this.drawn;
    this.lumShader.uniforms.uNear = this.drawnNear;
    this.lumShader.uniforms.uK = k;
    this.lumShader.uniforms.uNearK = nearK;
    this.renderer.render(this.lumMesh, { renderTexture: this.lum, clear: false });
    return this.lum;
  }

  /** The field (world mapping: this.rect, w × h texels). */
  get texture() { return this.M[this.cur]; }

  /** The short field: the glow right next to where light lands (same mapping). */
  get near() { return this.N[this.ncur]; }

  /** The two fields as drawn (after the last step: wall texels filled in; see DISP_FRAG). */
  get drawn() { return this.D[0]; }
  get drawnNear() { return this.D[1]; }

  destroy() {
    for (const t of [this.E, this.F, this.F2, this.W, ...this.M, ...this.N, ...this.D, this.lum]) t.destroy(true);
    this.softMesh.destroy();
    this.stepMesh.destroy();
    this.faceMesh.destroy();
    this.dispMesh.destroy();
    this.nearMesh.destroy();
    this.lumMesh.destroy();
    this.quad.destroy();
  }
}
