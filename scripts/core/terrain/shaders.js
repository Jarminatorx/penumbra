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

// The ground with the picture's staircase of greys smoothed out of its slopes. A neighbour counts while a slope of 45°,
// give or take uStep, could join it to the middle, so a cliff stays sharp.
export const GROUND = { vert: VERT, frag: `${HEAD}
uniform sampler2D uField;
uniform vec3 uFieldAt;     // its corner in cells of its own from the area's corner, and the area's cell in cells of its own
uniform vec2 uFieldSize;
uniform vec2 uSize;
uniform float uFloor;
uniform float uScale;      // px in a scene unit
uniform float uStep;
uniform float uCell;       // the field's cell in scene units
const int R = 4;
float at(ivec2 p) {
  if (p.x < 0 || p.y < 0 || p.x >= int(uFieldSize.x) || p.y >= int(uFieldSize.y)) return uFloor;
  return texelFetch(uField, p, 0).r;
}
void main() {
  vec2 q = vUv * uSize * uFieldAt.z - uFieldAt.xy;
  ivec2 c = ivec2(floor(q));
  float mid = at(c), sum = 0.0, total = 0.0;
  for (int j = -R; j <= R; j++) for (int i = -R; i <= R; i++) {
    ivec2 p = c + ivec2(i, j);
    float h = at(p);
    vec2 d = vec2(p) + 0.5 - q;
    float most = uStep + length(vec2(i, j)) * uCell;
    float w = exp(-dot(d, d) / 8.0) * (1.0 - smoothstep(most, 1.5 * most, abs(h - mid)));
    sum += w * h; total += w;
  }
  fragColor = vec4((total > 0.0 ? sum / total : mid) * uScale, 0.0, 0.0, 1.0);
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
uniform float uBias;
uniform float uSlope;
uniform vec2 uCellUv;
uniform vec3 uLight;       // towards the light, over a cell: x, y and rise
float hidden(vec2 s, float h) {
  float low = s.x - h, high = h - s.y;
  if (low <= 0.0) return 0.0;
  return high <= 0.0 ? 1.0 : low / (low + high);
}
void main() {
  float h = texture(uGround, vUv).r + uBias;
  vec4 s = texture(uS, vUv);
  float dark = 0.0;
  if (uSlope > 0.5) {
    vec2 e = 1.5 * uCellUv;
    vec2 g = vec2(texture(uGround, vUv + vec2(e.x, 0.0)).r - texture(uGround, vUv - vec2(e.x, 0.0)).r,
                  texture(uGround, vUv + vec2(0.0, e.y)).r - texture(uGround, vUv - vec2(0.0, e.y)).r) / 3.0;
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
