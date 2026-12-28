import { errorOnce } from "../../core/report.js";
import { gridSize } from "../../host/scene/canvas.js";
import { lightSources, sourceRadius } from "../../host/scene/lights.js";
import { tokenHeight } from "../../host/walls/heights.js";
import { describeLight } from "../../light/descriptor.js";
import { KEY } from "./state.js";

// Whether a token in soft shadow shows: by how much of the lights' bulbs it sees, averaged over its whole space. The
// detection shape is one outline: a solid shadow with light all round it, as a pillar casts from a wide bulb, is a hole in
// it that the outline can't hold, so by that shape alone a token there would count as lit.

/** The share of a bulb a token must see to count as lit (Jeremy, 2026-12-28). Several lights' shares add up. */
export const LIT_SHARE = 0.03;

const sizeOf = t => [t.w ?? (Number(t.document.width) || 1) * gridSize(), t.h ?? (Number(t.document.height) || 1) * gridSize()];

/** The token whose space and height span hold a point. */
export function tokenAt(x, y, elevation) {
  const dist = Number(canvas?.dimensions?.distance) || 5;
  for (const t of canvas?.tokens?.placeables ?? []) {
    const d = t?.document;
    if (!d) continue;
    const [w, h] = sizeOf(t);
    if (x < d.x - 0.5 || y < d.y - 0.5 || x > d.x + w + 0.5 || y > d.y + h + 0.5) continue;
    const base = Number(d.elevation) || 0, span = Math.max(tokenHeight(d), Math.max(Number(d.width) || 1, Number(d.height) || 1) * dist);
    if (elevation < base - 1e-6 || elevation > base + span + 1e-6) continue;
    return t;
  }
  return null;
}

export const eyeOf = token => (Number(token.document.elevation) || 0) + tokenHeight(token.document);

// Points of a token's space as shares of its width and height, in an order that soon covers all of it.
const SIDE = 8;
const POINTS = Array.from({ length: SIDE * SIDE }, (_, n) => (n * 27) % (SIDE * SIDE)).map(n => [((n % SIDE) + 0.5) / SIDE, (Math.floor(n / SIDE) + 0.5) / SIDE]);
// For a light whose radius ends on the token's rim, short of those.
const RIM = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]].map(p => p.map(v => 0.01 + 0.98 * v));

// The softened lights whose radius reaches a token's space.
function lightsOver({ x, y, w, h }) {
  const out = [];
  for (const source of lightSources()) {
    const st = source?.[KEY];
    if (!st?.on || !st.maskParts || source.active === false) continue;
    const light = describeLight(source), { x: sx, y: sy } = source.data;
    const near = Math.hypot(sx - Math.min(x + w, Math.max(x, sx)), sy - Math.min(y + h, Math.max(y, sy)));
    if (light.direction || light.pool || near < sourceRadius(source)) out.push(source);
  }
  return out;
}

// The share of one light's bulb the token sees, over the part of its space within the light's radius: the end of a light
// is no shadow. Counting stops once it comes to `enough`.
function shareOf(source, { x, y, w, h, eye }, enough, litTest) {
  const st = source[KEY], lit = litTest(source);
  const within = points => points.map(([u, v]) => [x + w * u, y + h * v]).filter(p => lit.reaches(...p));
  let points = within(POINTS);
  if (!points.length) points = within(RIM);
  if (!points.length) return 0;
  let best = 0;
  // Behind a low wall or under a roof, a token whose eyes clear the shadow counts as lit.
  for (const z of st.heights?.finite > 0 || st.maskParts.roofs ? [undefined, eye] : [undefined]) {
    let sum = 0;
    for (const [px, py] of points) {
      sum += lit(px, py, z);
      if (sum >= enough * points.length) return enough;
    }
    best = Math.max(best, sum / points.length);
  }
  return best;
}

function seesEnough(sources, at, litTest) {
  let share = 0;
  for (const source of sources) {
    share += shareOf(source, at, LIT_SHARE - share, litTest);
    if (share >= LIT_SHARE - 1e-9) return true;
  }
  return false;
}

// Foundry asks for each of a token's points and each viewer. The answer stands while the token and its lights do.
const kept = new WeakMap();

/** Whether a token stands in soft shadow so deep that its softened lights don't show it. */
export function shadeHides(token, litTest) {
  try {
    const d = token.document, [w, h] = sizeOf(token), at = { x: d.x, y: d.y, w, h, eye: eyeOf(token) };
    const sources = lightsOver(at), now = [at.x, at.y, w, h, at.eye];
    for (const s of sources) now.push(s[KEY].maskParts, s[KEY].wideShape);
    const was = kept.get(token);
    if (was && was.now.length === now.length && was.now.every((v, i) => v === now[i])) return was.hides;
    const hides = !seesEnough(sources, at, litTest);
    kept.set(token, { now, hides });
    return hides;
  } catch (err) { errorOnce("soft.shadeHides", "Soft Shadows couldn't measure how much of a light a token sees; Foundry's answer stands", err); return false; }
}
