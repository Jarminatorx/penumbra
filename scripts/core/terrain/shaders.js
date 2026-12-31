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

// Green: the ground with its cliffs' edges rounded, for S. The square cells along a sharp edge would each cast a streak of
// their own, which crawls as the light turns.
export const ROUND = { vert: VERT, frag: `${HEAD}
uniform sampler2D uGround;
const float WIDE = 1.8;    // the bell curve's width in cells
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), last = textureSize(uGround, 0) - 1;
  float own = texelFetch(uGround, c, 0).r, sum = 0.0, total = 0.0, low = own, high = own, jump = 0.0;
  for (int j = -4; j <= 4; j++) {
    float before = own;
    for (int i = -4; i <= 4; i++) {
      float h = texelFetch(uGround, clamp(c + ivec2(i, j), ivec2(0), last), 0).r, w = exp(-0.5 * float(i * i + j * j) / (WIDE * WIDE));
      sum += w * h; total += w;
      low = min(low, h); high = max(high, h);
      jump = max(jump, abs(h - texelFetch(uGround, clamp(c + ivec2(i, j + 1), ivec2(0), last), 0).r));
      if (i > -4) jump = max(jump, abs(h - before));
      before = h;
    }
  }
  float range = high - low, g = sum / total;
  if (range > 0.0) {
    // Raised near the top, for the bell curve alone would lower a cliff's lip: the top would darken and the shadow shorten.
    float up = (g - low) / range, left = 1.0 - up;
    g += range * (left - left * left * left);
    // A slope has no step that stands out.
    g = mix(own, g, smoothstep(0.3, 0.5, jump / range));
  }
  fragColor = vec4(own, g, 0.0, 1.0);
}` };

// The slices are worked out side by side, as tiles of one texture with two slices in each.
export const MOST_TILES = 16;
const TILES = `#version 300 es
precision highp float;
in vec2 aPos;
in float aTile;
uniform mat3 projectionMatrix;
uniform vec2 uSize;
uniform vec2 uTiles;                  // tiles across and down
uniform vec4 uStepUv[${MOST_TILES}];  // one cell towards each slice's light, in a tile's uv
uniform vec4 uDrop[${MOST_TILES}];    // how far a ray falls in a cell: low and high slope of each slice
out vec2 vUv;
flat out vec2 vTile;
flat out vec4 vStep;
flat out vec4 vDrop;
void main() {
  int i = int(aTile + 0.5);
  vUv = aPos; vStep = uStepUv[i]; vDrop = uDrop[i];
  // In whole numbers: a card may make 3.0 / 3.0 a little less than 1.
  int across = int(uTiles.x + 0.5);
  vTile = vec2(float(i % across), float(i / across));
  gl_Position = vec4((projectionMatrix * vec3((vTile + aPos) / uTiles * uSize, 1.0)).xy, 0.0, 1.0);
}`;
const IN_TILE = `flat in vec2 vTile;
flat in vec4 vStep;
flat in vec4 vDrop;
`;

// S of the first cell.
export const FIRST = { vert: TILES, frag: `${HEAD}${IN_TILE}
uniform sampler2D uGround;
void main() {
  float a = texture(uGround, vUv + vStep.xy).g, b = texture(uGround, vUv + vStep.zw).g;
  fragColor = vec4(a, a, b, b) - vDrop;
}` };

// Four times as far as S reaches so far.
export const REACH = { vert: TILES, frag: `${HEAD}${IN_TILE}
uniform sampler2D uS;
uniform vec2 uTiles;
uniform vec2 uInset;       // half a texel in a tile's uv: a tile must not read its neighbour
uniform float uReach;      // the cells S holds so far
vec4 look(vec2 uv) { return texture(uS, (vTile + clamp(uv, uInset, 1.0 - uInset)) / uTiles); }
void main() {
  vec4 most = look(vUv);
  for (int j = 1; j <= 3; j++) {
    float r = uReach * float(j);
    most = max(most, vec4(look(vUv + vStep.xy * r).rg, look(vUv + vStep.zw * r).ba) - vDrop * r);
  }
  fragColor = most;
}` };

// Red: the share of the disc these slices hide. Green: how much darker the slope is than level ground, with uSlope 1.
export const GATHER = { vert: VERT, frag: `${HEAD}
uniform sampler2D uGround;
uniform sampler2D uS;
uniform vec2 uTiles;
uniform vec2 uInset;
uniform int uCount;
uniform vec2 uWeight[${MOST_TILES}];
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
  vec2 both = texture(uGround, vUv).rg;
  float h = both.g, dark = 0.0, hid = 0.0;
  if (uSlope > 0.5) {
    vec2 g = vec2(slopeOf(both.r, vec2(uSpan * uCellUv.x, 0.0)), slopeOf(both.r, vec2(0.0, uSpan * uCellUv.y))) / uSpan;
    dark = clamp(dot(g, uLight.xy) / uLight.z, 0.0, 1.0);
  }
  vec2 uv = clamp(vUv, uInset, 1.0 - uInset);
  int across = int(uTiles.x + 0.5);
  for (int i = 0; i < uCount; i++) {
    vec4 s = texture(uS, (vec2(float(i % across), float(i / across)) + uv) / uTiles);
    hid += hidden(s.rg, h) * uWeight[i].x + hidden(s.ba, h) * uWeight[i].y;
  }
  fragColor = vec4(hid, dark, 0.0, 0.0);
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
