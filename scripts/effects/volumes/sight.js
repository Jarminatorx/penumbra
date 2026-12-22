import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { dropTarget, keepAfter, sizedTarget } from "../../host/render/gpu.js";
import { state } from "./state.js";

const NO_SIGHT = { uSightOn: 0 };

// mask: the sight lines as a stencil; seen: the viewer's vision as a texture; again: a second renderSight is queued.
const sight = { mask: null, seen: null, uniforms: NO_SIGHT, again: false };

/** The sight uniforms every entry takes. */
export const sightUniforms = () => sight.uniforms;
export const sightTarget = () => sight.seen?.rt ?? null;

export function keepSightMaskAfter(parent, root) {
  if (sight.mask?.parent === parent) keepAfter(parent, sight.mask, root);
}

export function disposeSight() {
  sight.mask?.parent?.removeChild(sight.mask);
  sight.mask?.destroy();
  sight.mask = null;
  if (sight.seen) { dropTarget(sight.seen.rt); sight.seen.fill.destroy(); sight.seen.clip.destroy(); sight.seen = null; }
  sight.uniforms = NO_SIGHT;
}

/**
 * Keep volumes inside what the viewer's tokens can see (0.50.16): their lines of sight (each vision source's `los`,
 * not limited by its vision range), as a mask. The air is lit, so a token sees a beam anywhere in its sight, as it
 * sees a lit floor there; Foundry's vision mask (0.50.15 and before) also cut it to where the floor below was lit or
 * in the token's own vision range, hiding most of a beam crossing unlit floor. Without token vision (the GM with no
 * token selected) everything shows, as for lights; with token vision and no vision source, nothing does.
 */
export function sightPolygons() {
  const out = [];
  for (const src of canvas.effects?.visionSources?.values?.() ?? []) {
    if (!src || src.active === false || src.destroyed) continue;
    const pts = src.los?.points ?? src.shape?.points;
    if (pts?.length >= 6) out.push(pts);
  }
  return out;
}
export function applyVisionFilter() {
  if (!state.root) return;
  state.root.filters = null;
  // Masked only when this client looks through tokens: token vision on and a vision source, or a player (who sees
  // nothing without one). The GM with no token selected sees everything, as Foundry shows it (0.50.18).
  const polys = canvas.visibility?.tokenVision ? sightPolygons() : [];
  const want = !!canvas.visibility?.tokenVision && (polys.length > 0 || !game.user?.isGM);
  state.root.mask = null;
  if (sight.mask) sight.mask.visible = false;
  sight.uniforms = NO_SIGHT;
  if (!want) return;
  // Foundry's own vision with every place in sight lines counted as lit (0.50.22): the air follows what a token
  // sees, and what a wall's height hides from it (Wall Profile's strips, Murals' eye shadow) stays dark.
  let ok = false;
  try { ok = renderSight(polys); } catch (err) { errorOnce("volumes.sight", "volumetric light couldn't read Foundry's vision; it's masked by the sight lines alone", err); }
  if (ok) {
    // Murals' eye shadow and other modules may redraw their part of the vision after this hook: again next frame.
    if (!sight.again) { sight.again = true; requestAnimationFrame(() => { sight.again = false; try { if (sight.uniforms !== NO_SIGHT) renderSight(sightPolygons()); } catch (err) { errorOnce("volumes.sightAgain", "volumetric light couldn't redraw what the viewer sees; it keeps the last view", err); } }); }
    return;
  }
  // Foundry's vision parts not found: the sight lines alone (0.50.16), as a stencil mask.
  const host = state.root.parent;
  if (!sight.mask || sight.mask.destroyed) { sight.mask = new PIXI.Graphics(); sight.mask.eventMode = "none"; sight.mask.name = `${MODULE_ID}-volumes-sight`; }
  const g = sight.mask;
  if (host && g.parent !== host) keepAfter(host, g, state.root);
  g.visible = true;
  g.clear().beginFill(0xffffff, 1);
  for (const pts of polys) g.drawPolygon(pts);
  g.endFill();
  state.root.mask = g;
}

/*
 * What the viewer sees, for the air (0.50.22, the user: "sight is sight"). Foundry draws a viewer's vision from parts
 * (canvas.visibility.vision: `light`, masked by the lines of sight; `sight`; `darkness`), and other modules cut into
 * it: Wall Profile's strips behind low walls, Murals' eye shadow beside it. Drawn into a small texture of the
 * whole scene with one change: every place in the lines of sight counts as lit (a white fill first in `light`, and
 * `light` masked by the lines of sight drawn here). So the air shows over unlit floor in sight (0.50.16), and
 * wherever a wall's height hides the floor (the strips, the eye shadow), or darkness, the air is gone too. Redrawn on
 * each sight refresh (and the frame after); the air's shader reads it once per pixel.
 */
const SIGHT_MAX = 1024;   // a texel ≈ 6 px on a 6000 px scene: strips stay crisp enough at their soft edge
function renderSight(polys) {
  const vision = canvas.visibility?.vision;
  const light = vision?.light, host = vision?.parent;
  if (!light?.addChildAt || !host?.children?.length || !polys.length) return false;
  const d = canvas.dimensions ?? {};
  const r = d.rect ?? { x: 0, y: 0, width: d.width, height: d.height };
  const w = Number(r.width) || 0, h = Number(r.height) || 0;
  if (!(w > 0 && h > 0)) return false;
  const k = Math.min(1, SIGHT_MAX / Math.max(w, h));
  const W = Math.max(1, Math.ceil(w * k)), H = Math.max(1, Math.ceil(h * k));
  const st = (sight.seen ??= { rt: null, fill: new PIXI.Graphics(), clip: new PIXI.Graphics(), rect: new Float32Array(4) });
  st.rt = sizedTarget(st.rt, W, H);
  st.fill.clear().beginFill(0xffffff, 1);
  st.clip.clear().beginFill(0xffffff, 1);
  for (const pts of polys) { st.fill.drawPolygon(pts); st.clip.drawPolygon(pts); }
  st.fill.endFill(); st.clip.endFill();
  st.fill.blendMode = PIXI.BLEND_MODES.NORMAL;   // first in `light`: nothing under it (PIXI has no MAX of its own)
  const transform = new PIXI.Matrix(W / w, 0, 0, H / h, -(Number(r.x) || 0) * W / w, -(Number(r.y) || 0) * H / h);
  const renderer = canvas.app.renderer;
  const keepMask = light.mask;
  light.addChildAt(st.fill, 0);
  light.mask = st.clip;   // parentless: scene coordinates, as the parts are drawn here
  try {
    let first = true;
    for (const part of host.children) {
      if (!part || part.visible === false || part.renderable === false) continue;
      renderer.render(part, { renderTexture: st.rt, clear: first, transform });
      first = false;
    }
    if (first) return false;
  } finally {
    light.mask = keepMask;
    light.removeChild(st.fill);
  }
  st.rect[0] = Number(r.x) || 0; st.rect[1] = Number(r.y) || 0; st.rect[2] = w; st.rect[3] = h;
  sight.uniforms = { uSightOn: 1, uSightTex: st.rt, uSightRect: st.rect };
  return true;
}
