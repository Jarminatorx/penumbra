// The passes of plan.js. Every texture but the last two holds one texel for each cell of the shaded area; heights are px.

const VERT = `#version 300 es
precision highp float;
in vec2 aPos;
uniform mat3 projectionMatrix;
uniform vec2 uSize;
out vec2 vUv;
void main() { vUv = aPos; gl_Position = vec4((projectionMatrix * vec3(aPos * uSize, 1.0)).xy, 0.0, 1.0); }`;

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 fragColor;
`;

// The ground read from the field, in px.
export const GROUND = { vert: VERT, frag: `${HEAD}
uniform sampler2D uField;
uniform vec3 uFieldAt;     // its corner in cells of its own from the area's corner, and the area's cell in cells of its own
uniform vec2 uFieldSize;
uniform vec2 uSize;
uniform float uFloor;
uniform float uScale;      // px in a scene unit
void main() {
  ivec2 p = ivec2(floor(vUv * uSize * uFieldAt.z - uFieldAt.xy));
  bool off = p.x < 0 || p.y < 0 || p.x >= int(uFieldSize.x) || p.y >= int(uFieldSize.y);
  fragColor = vec4((off ? uFloor : texelFetch(uField, p, 0).r) * uScale, 0.0, 0.0, 1.0);
}` };

// The picture's staircase of greys smoothed out of its slopes, a wider step each pass. Neighbours count in opposite pairs,
// the less the farther the point lies from the pair's middle, against uStep: it lies there on a slope of any steepness, and
// not at a cliff's edge.
export const SMOOTH = { vert: VERT, frag: `${HEAD}
uniform sampler2D uGround;
uniform float uApart;      // cells between neighbours
uniform float uStep;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), last = textureSize(uGround, 0) - 1;
  float mid = texelFetch(uGround, c, 0).r, sum = 9.0 * mid, total = 9.0;
  for (int j = 0; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    if (j == 0 && i <= 0) continue;
    ivec2 d = ivec2(i, j) * int(uApart);
    float pair = 0.5 * (texelFetch(uGround, clamp(c + d, ivec2(0), last), 0).r + texelFetch(uGround, clamp(c - d, ivec2(0), last), 0).r);
    // Rows of 1 3 9 3 1 stand for a bell curve near enough.
    float w = 2.0 * (i == 0 ? 3.0 : abs(i) == 1 ? 2.0 : 0.75) * (j == 0 ? 3.0 : j == 1 ? 2.0 : 0.75) / 3.0;
    w *= exp(-pow((pair - mid) / uStep, 2.0));
    sum += w * pair; total += w;
  }
  fragColor = vec4(sum / total, 0.0, 0.0, 1.0);
}` };

// S of the first cell: the low and high slope of two slices.
export const FIRST = { vert: VERT, frag: `${HEAD}
uniform sampler2D uGround;
uniform vec4 uStepUv;      // one cell towards each slice's light, in uv
uniform vec4 uDrop;        // how far a ray falls in a cell: low and high slope of each slice
void main() {
  float a = texture(uGround, vUv + uStepUv.xy).r, b = texture(uGround, vUv + uStepUv.zw).r;
  fragColor = vec4(a, a, b, b) - uDrop;
}` };

export const DOUBLE = { vert: VERT, frag: `${HEAD}
uniform sampler2D uS;
uniform vec4 uStepUv;
uniform vec4 uDrop;
uniform float uReach;      // the cells S holds so far
void main() {
  vec4 near = texture(uS, vUv);
  vec4 far = vec4(texture(uS, vUv + uStepUv.xy * uReach).rg, texture(uS, vUv + uStepUv.zw * uReach).ba);
  fragColor = max(near, far - uDrop * uReach);
}` };

// Red: the share of the disc two slices hide. Green: how much darker the slope is than level ground, with uSlope 1.
export const GATHER = { vert: VERT, frag: `${HEAD}
uniform sampler2D uGround;
uniform sampler2D uS;
uniform vec2 uWeight;
uniform float uGive;       // px of height over which a point falls into shadow, however near what shades it
uniform float uSlope;
uniform vec2 uCellUv;
uniform vec3 uLight;       // towards the light, over a cell: x, y and rise
uniform float uSpan;       // cells a slope is measured over, each way
// The gentler of the slopes on the point's two sides: at a cliff's edge the level side counts, not the drop.
float slopeOf(float mid, vec2 d) {
  float ahead = texture(uGround, vUv + d).r - mid, behind = mid - texture(uGround, vUv - d).r;
  return ahead * behind <= 0.0 ? 0.0 : abs(ahead) < abs(behind) ? ahead : behind;
}
float hidden(vec2 s, float h) {
  float low = s.x - h, high = h + uGive - s.y;
  if (low <= 0.0) return 0.0;
  return high <= 0.0 ? 1.0 : low / (low + high);
}
void main() {
  float h = texture(uGround, vUv).r;
  vec4 s = texture(uS, vUv);
  float dark = 0.0;
  if (uSlope > 0.5) {
    float mid = texture(uGround, vUv).r;
    vec2 g = vec2(slopeOf(mid, vec2(uSpan * uCellUv.x, 0.0)), slopeOf(mid, vec2(0.0, uSpan * uCellUv.y))) / uSpan;
    dark = clamp(dot(g, uLight.xy) / uLight.z, 0.0, 1.0);
  }
  fragColor = vec4(hidden(s.rg, h) * uWeight.x + hidden(s.ba, h) * uWeight.y, dark, 0.0, 0.0);
}` };

// Into a light's mask: the ground's shade over what the mask holds, softened by a cell, so that the cells of a round
// edge don't show.
export const SHADE = { vert: VERT, frag: `${HEAD}
uniform sampler2D uShade;
uniform vec4 uRect;        // the mask in px
uniform vec4 uArea;        // the shaded area in px
uniform vec2 uCellUv;
float darkAt(vec2 q) {
  vec2 s = texture(uShade, q).rg;
  return 1.0 - (1.0 - s.r) * (1.0 - s.g);
}
void main() {
  vec2 q = (uRect.xy + vUv * uRect.zw - uArea.xy) / uArea.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) discard;
  float dark = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) dark += darkAt(q + vec2(i, j) * uCellUv) / float((1 + abs(i)) * (1 + abs(j)) * 4);
  fragColor = vec4(dark, 0.0, 0.0, dark);
}` };
