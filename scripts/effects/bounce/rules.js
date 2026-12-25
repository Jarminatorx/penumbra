import { SEE_GAIN } from "../../core/bounce/mesh.js";
import { errorOnce } from "../../core/report.js";
import { worldGet } from "./config.js";
import { FEATURE, simpleState } from "./state.js";
import { isRunning } from "../../host/lifecycle/feature.js";
import { numberOr as num } from "../../../node_modules/panel-kit/lib/numbers.js";

// Tokens standing in lifted shade are seen (Foundry's testInsideLight): in a light's bounce, or in its Shadow Tint, each
// with a Dim light box of its own, and only from the brightness the world's "Dim light from" sets.
// A point is lit where the seeing mesh (core/bounce/mesh.js SIMPLE_SEE_FRAG) shows it half seen or more.
const SEEN_LIFT = 0.5 / SEE_GAIN;
// Shade too dark to show never counts, however low the setting.
const dimFrom = () => Math.max(SEEN_LIFT, num(worldGet("dimFrom"), 0));

export function simpleLitAt(x, y) {
  const grid = simpleState.grid, ids = simpleState.ids;
  if (!grid || !ids || !simpleState.entries.length) return false;
  const i = Math.floor((x - grid.rect.x) / grid.cell), j = Math.floor((y - grid.rect.y) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return false;
  const area = simpleState.areas?.[ids[j * grid.w + i] - 1];
  if (!area) return false;
  const enough = dimFrom();
  let b = 0;
  for (const e of simpleState.entries) {
    if (!e.dim || e.area !== area) continue;
    let v = e.lift * (e.dimShare ?? 1);
    const f = e.fade;
    if (f?.[2] > 0) { const t = Math.min(1, Math.max(0, (Math.hypot(x - f[0], y - f[1]) / f[2] - f[3]) / (1 - f[3]))); v *= 1 - t * t * (3 - 2 * t); }
    if (e.nearMap) v *= e.nearMap.at(x, y);
    b += v;
    if (b >= enough) return true;
  }
  return false;
}

export function installLitRule(host) {
  // Foundry asks this for each token it may show: tokens in lifted shade count as lit.
  host.wrap("foundry.canvas.groups.EffectsCanvasGroup.prototype.testInsideLight", function (wrapped, point, ...rest) {
    const lit = wrapped(point, ...rest);
    // With a condition Foundry asks about chosen sources (a darkness source asks which lights outrank it); bounce light is no source.
    if (lit || !isRunning(FEATURE) || !point || rest[0]?.condition) return lit;
    try { return simpleLitAt(point.x, point.y); }
    catch (err) { errorOnce("bounce.simpleLitAt", "Bounce couldn't say whether a token stands in its light; Foundry's answer stands", err); return lit; }
  }, "tokens in bounce light aren't revealed");
}
