import { SEE_GROW, SIMPLE_FRAG, SIMPLE_SEE_FRAG, SIMPLE_VERT, aimLift, easeLifts, simpleBuffers } from "../../core/bounce/mesh.js";
import { MODULE_ID } from "../../core/ids.js";
import { lightBlend } from "../../host/render/brightness.js";
import { makeCompanion, placeCompanion } from "../../host/render/companion.js";
import { destroyOnce, keepLast } from "../../host/render/gpu.js";
import { easeNear, setNearTexture } from "./areas.js";
import { simpleState } from "./state.js";

const colorRGB = c => (Array.isArray(c?.rgb) ? c.rgb : typeof c === "number" ? [(c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255] : null);

// Each lift (by its key) eases from what's shown to its new value, or takes it at once (`now`); gone ones ease out.
// `glide`: walls move, so the reach maps glide too and a lift that comes or goes takes its time; else it's quick.
export function setTargets(list, now, glide = false) {
  simpleState.entries = list;
  const shown = simpleState.shown, keys = new Set();
  for (const e of list) {
    keys.add(e.key);
    const s = shown.get(e.key) ?? { cur: 0, seen: 0 };
    s.entry = e;
    aimLift(s, e.lift, now, !glide);
    shown.set(e.key, s);
  }
  for (const [k, s] of shown) if (!keys.has(k)) { aimLift(s, 0, now, !glide); if (s.cur <= 0) shown.delete(k); }
  buildSimple(glide && !now);
}

// The mesh from what's shown: each lift at its current value, with ranges kept for easing.
function buildSimple(glide = false) {
  const shown = simpleState.shown;
  if (!shown.size) { destroySimple(); return; }
  const order = [...shown.values()];
  const tiles = setNearTexture(order, glide);
  // A lift whose light has no map (a door's glow) gets no reach fade.
  const list = order.map(s => ({ ...s.entry, lift: s.cur, seen: s.seen, near: tiles.has(s.entry.light) ? s.entry.near : 0, tile: tiles.get(s.entry.light) ?? 0 }));
  const b = simpleBuffers(list, PIXI.utils.earcut);
  if (!b.index.length) { destroySimple(); return; }
  const geometryOf = x => new PIXI.Geometry()
    .addAttribute("aVertexPosition", x.position, 2)
    .addAttribute("aTint", x.tint, 3)
    .addAttribute("aLift", x.lift, 1)
    .addAttribute("aFade", x.fade, 4)
    .addAttribute("aFlags", x.flags, 4)
    .addAttribute("aOwn", x.own, 4)
    .addAttribute("aCap", x.cap, 1)
    .addIndex(x.index);
  const geom = geometryOf(b);
  // Seeing: the same areas grown back out to the walls (SEE_GROW), so every strip along a wall is seen.
  const bs = simpleBuffers(list, PIXI.utils.earcut, { grow: SEE_GROW, Clipper: globalThis.ClipperLib });
  const seeGeom = geometryOf(bs);
  const near = simpleState.nearTex ?? PIXI.Texture.WHITE;
  const old = simpleState.mesh, oldSee = simpleState.see;
  const shader = old?.shader ?? PIXI.Shader.from(SIMPLE_VERT, SIMPLE_FRAG, { uDark: new Float32Array([0, 0, 0]), uBright: new Float32Array([1, 1, 1]), uAdd: 0, uNear: near, uNearRect: simpleState.nearRect, uNearSize: simpleState.nearSize, uNearAtlas: simpleState.nearAtlas });
  const seeShader = oldSee?.shader ?? PIXI.Shader.from(SIMPLE_VERT, SIMPLE_SEE_FRAG, { uNear: near, uNearRect: simpleState.nearRect, uNearSize: simpleState.nearSize, uNearAtlas: simpleState.nearAtlas });
  shader.uniforms.uNear = near; seeShader.uniforms.uNear = near;
  const mesh = new PIXI.Mesh(geom, shader);
  mesh.eventMode = "none";
  mesh.blendMode = PIXI.BLEND_MODES.MAX_COLOR ?? PIXI.BLEND_MODES.SCREEN;
  mesh.name = `${MODULE_ID}-bounce-simple`;
  // Seeing goes into Foundry's vision for every entry; Dim light decides the rules alone (rules.js).
  const see = new PIXI.Mesh(seeGeom, seeShader);
  see.eventMode = "none";
  see.blendMode = PIXI.BLEND_MODES.MAX_COLOR ?? PIXI.BLEND_MODES.ADD;
  see.name = `${MODULE_ID}-bounce-simple-see`;
  if (old) { simpleState.companion?.parent?.removeChild(simpleState.companion); simpleState.companion = null; old.parent?.removeChild(old); }
  if (oldSee) oldSee.parent?.removeChild(oldSee);
  const oldGeom = old?.geometry, oldSeeGeom = oldSee?.geometry;
  for (const x of [old, oldSee]) if (x) destroyOnce(x);
  oldGeom?.destroy();
  if (oldSeeGeom !== oldGeom) oldSeeGeom?.destroy();
  simpleState.mesh = mesh; simpleState.see = see;
  simpleState.order = order; simpleState.ranges = b.ranges; simpleState.seeRanges = bs.ranges;
  placeSimple();
  if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
  // What players see and explore follows, once per plan; easing marks the vision dirty each frame.
  canvas.perception.update({ refreshVision: true });
}

// The seen shares into the seeing mesh: the second of each vertex's four flags.
function easeSeen(geom, ranges) {
  const buf = geom?.getBuffer?.("aFlags");
  if (!buf) return;
  const data = buf.data;
  simpleState.order.forEach((s, i) => { const r = ranges?.[i]; if (r) for (let v = r.start; v < r.start + r.count; v++) data[v * 4 + 1] = s.seen; });
  buf.update(data);
}

// Each frame: ease the shown lifts toward their targets; only the lifts and their seen shares change.
export function simpleTick() {
  const now = performance.now(), dt = simpleState.lastTick ? Math.min(100, now - simpleState.lastTick) : 16;
  simpleState.lastTick = now;
  if (!simpleState.mesh || simpleState.mesh.destroyed) return;
  const lifting = easeLifts(simpleState.shown, dt), reaching = easeNear(dt);
  if (!lifting && !reaching) {
    if (simpleState.easing) {
      simpleState.easing = false;
      // Settled: drop the ones that eased out, and let Foundry's fog record what's seen.
      if ([...simpleState.shown.values()].some(s => s.cur <= 0 && s.target <= 0)) {
        for (const [k, s] of simpleState.shown) if (s.cur <= 0 && s.target <= 0) simpleState.shown.delete(k);
        buildSimple();
      } else canvas.perception.update({ refreshVision: true });
    }
    return;
  }
  simpleState.easing = true;
  const ease = (geom, ranges) => {
    const buf = geom?.getBuffer?.("aLift");
    if (!buf) return;
    const data = buf.data;
    simpleState.order.forEach((s, i) => { const r = ranges?.[i]; if (r) data.fill(s.cur, r.start, r.start + r.count); });
    buf.update(data);
  };
  ease(simpleState.mesh.geometry, simpleState.ranges);
  if (simpleState.see && !simpleState.see.destroyed) {
    ease(simpleState.see.geometry, simpleState.seeRanges);
    easeSeen(simpleState.see.geometry, simpleState.seeRanges);
  }
  if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
}

// Into Foundry's vision (its lights' part, under the sight mask), once per vision Foundry builds.
export function placeSee() {
  const s = simpleState.see, light = canvas?.visibility?.vision?.light;
  if (!s || s.destroyed || !light || light.destroyed || s.parent === light) return;
  light.addChild(s);
  if (canvas.masks?.vision) canvas.masks.vision.renderDirty = true;
}

// Into Foundry's illumination layer, last (Foundry empties it on each lighting refresh); its colours follow the scene's darkness.
export function placeSimple() {
  const m = simpleState.mesh;
  if (!m || m.destroyed) return;
  placeSee();
  const box = canvas.effects?.illumination?.lights;
  if (!box) return;
  keepLast(box, m);
  const u = m.shader.uniforms;
  u.uDark.set(colorRGB(canvas.colors?.ambientDarkness) ?? [0, 0, 0]);
  u.uBright.set(colorRGB(canvas.colors?.ambientBrightest) ?? [1, 1, 1]);
  // With lights adding up, a companion just before it adds its share over the lights.
  const adding = lightBlend() > 0;
  if (adding && simpleState.companion?.target !== m) { simpleState.companion?.parent?.removeChild(simpleState.companion); simpleState.companion = makeCompanion(m, "uAdd"); }
  if (simpleState.companion) placeCompanion(simpleState.companion, adding);
}

function destroySimple() {
  const had = !!simpleState.see;
  simpleState.companion?.parent?.removeChild(simpleState.companion);
  simpleState.companion = null;
  const m = simpleState.mesh, s = simpleState.see, geom = m?.geometry, seeGeom = s?.geometry;
  simpleState.mesh = null; simpleState.see = null; simpleState.order = []; simpleState.ranges = []; simpleState.seeRanges = [];
  for (const x of [m, s]) if (x) destroyOnce(x);
  geom?.destroy();
  if (seeGeom !== geom) seeGeom?.destroy();
  if (had) {
    if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
    canvas.perception.update({ refreshVision: true });
  }
}

// Bounce switched off, or a new canvas: everything shown goes at once.
export function resetSimple() {
  simpleState.shown.clear();
  simpleState.entries = [];
  destroySimple();
  simpleState.nearTex?.destroy(true);
  simpleState.nearTex = null; simpleState.nearData = null;
  simpleState.nearMaps.clear(); simpleState.nearShown.clear(); simpleState.nearTiles.clear();
}
