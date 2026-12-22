/**
 * Overexposure (0.50.32). Foundry overexposes the map under one light above Brightness 0.5 (its background layer, the
 * `exposure` uniform), but lights that add up (shared.js companions) stop at the map's own colours: six half lights
 * never got near one bright light, and the Lighting Multiplier didn't touch what's past full.
 *
 * Here every light counts as a level (shared.js lightLevel: 1 = the map's own colours, 2 = twice as bright). Each
 * frame:
 * 1. Each light's illumination mesh is drawn again, small, into a sum: its shape (falloff, shadows, flicker) × its
 *    level (shader hook penumbraExpo, soft-geometry.js), colour channels added, alpha the brightest.
 * 2. One screen-sized draw in Foundry's background layer (brightest wins, as Foundry's own lights' backgrounds) shows
 *    the scene × the total where it's past 1: the brightest light's level, plus the others' × Lights add up.
 * 3. Foundry's own overexposure is left out (background `exposure` above 0 set to 0) for the lights counted here.
 * Lights shown on their own under full go on as before; nothing is drawn while no light can pass full.
 *
 * Targets Foundry v14 only.
 */
import { MODULE_ID } from "../core/ids.js";
import { errorOnce } from "../core/report.js";
import { lightBlend, lightLevel, luminosityOf } from "../host/brightness.js";
import { BLEND_IDS } from "../host/companion.js";
import { isGlobalLight } from "../host/lights.js";
import { defineFeature } from "../host/feature.js";
import { destroyOnce, dropTarget, halfFloatTargets, keepFirst, restoreTargetAfter, sizedTarget, targetFits } from "../host/gpu.js";

const SMALL = 0.5;          // the sum's size, × the screen's (it's smooth: light falloff and soft shadows)
const BYTE_SCALE = 1 / 8;   // without float targets the sum is kept ÷ 8 (levels up to 8)

// Its own vertex shader, apart from meshVert: vUv is the vertex's place on the screen, taken between the two matrices.
const VERT = `precision highp float;
attribute vec2 aVertexPosition;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
uniform vec2 uScreen;
varying vec2 vUv;
void main() {
  vec2 p = (translationMatrix * vec3(aVertexPosition, 1.0)).xy;
  vUv = p / uScreen;
  gl_Position = vec4((projectionMatrix * vec3(p, 1.0)).xy, 0.0, 1.0);
}`;
const FRAG = `precision highp float;
varying vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uSum;
uniform float uScale;
uniform float uAdd;
void main() {
  vec4 s = texture2D(uSum, vUv) / uScale;
  float t = s.a + uAdd * max(s.r - s.a, 0.0);
  vec3 c = texture2D(uScene, vUv).rgb;
  gl_FragColor = vec4(c * max(t, 1.0), 1.0);
}`;

/** The sum's blend: colour added, alpha the brightest. */
export function sumBlendMode(renderer) {
  const id = BLEND_IDS.exposureAdd, modes = renderer.state.blendModes, gl = renderer.gl;
  if (!modes[id] || modes[id]._pn !== "exposure") {
    modes[id] = Object.assign([gl.ONE, gl.ONE, gl.ONE, gl.ONE, gl.FUNC_ADD, gl.MAX], { _pn: "exposure" });
    const pm = globalThis.PIXI?.utils?.premultiplyBlendMode;
    if (pm) { pm[0][id] = id; pm[1][id] = id; }
  }
  return id;
}

/** Foundry's MAX_COLOR (brightest wins), else our own copy of it. */
function maxBlendMode(renderer) {
  const B = globalThis.PIXI?.BLEND_MODES ?? {};
  if (B.MAX_COLOR !== undefined && renderer.state.blendModes[B.MAX_COLOR]) return B.MAX_COLOR;
  const id = BLEND_IDS.exposureAdd + 1, modes = renderer.state.blendModes, gl = renderer.gl;
  if (!modes[id]) modes[id] = [gl.ONE, gl.ONE, gl.ONE, gl.ONE, gl.MAX, gl.MAX];
  return id;
}

let Pass = null;
/**
 * The overexposure draw. `lights()` gives [{ mesh, level, background? }] (the illumination mesh, its level, its
 * background layer's shader uniforms), `scene()` the scene's texture (screen-sized), `add()` Lights add up (0–1).
 */
export function makeExposurePass({ lights, scene, add = lightBlend }) {
  Pass ??= class extends globalThis.PIXI.Container {
    render(renderer) {
      this.stats.drawn = false;
      let list;
      try { list = this.lights() ?? []; } catch (err) { this.fail(err); return; }
      // Foundry's own overexposure off for the lights counted here, before their backgrounds draw (this is first).
      for (const l of list) if (l.background && l.background.exposure > 0) l.background.exposure = 0;
      const k = Math.min(1, Math.max(0, Number(this.add()) || 0));
      let top = 0, sum = 0;
      for (const l of list) { top = Math.max(top, l.level); sum += l.level; }
      this.stats.lights = list.length;
      if (top + k * (sum - top) <= 1) return;   // nothing can pass full
      const tex = this.scene();
      if (!tex) return;
      try { this.draw(renderer, list, tex, k); this.stats.drawn = true; }
      catch (err) { this.fail(err); }
    }
    fail(err) {
      if (!this.failed) console.error(`${MODULE_ID} | exposure | left Foundry's own`, err);
      this.failed = true;
    }
    target(renderer) {
      const w = Math.max(1, Math.ceil(renderer.screen.width)), h = Math.max(1, Math.ceil(renderer.screen.height));
      const res = Math.max(0.05, renderer.resolution * SMALL);
      if (targetFits(this.rt, w, h) && this.rt.resolution === res) return this.rt;
      const float = !this.noFloat && halfFloatTargets(renderer);
      this.sumScale = float ? 1 : BYTE_SCALE;
      this.rt = sizedTarget(this.rt, w, h, { resolution: res, type: float ? PIXI.TYPES.HALF_FLOAT : PIXI.TYPES.UNSIGNED_BYTE });
      this.stats.float = float;
      return this.rt;
    }
    draw(renderer, list, tex, k) {
      const rt = this.target(renderer);
      renderer.batch.flush();
      restoreTargetAfter(renderer, () => {
        renderer.renderTexture.bind(rt);
        renderer.renderTexture.clear([0, 0, 0, 0]);
        const blend = sumBlendMode(renderer);
        for (const { mesh, level } of list) {
          const u = mesh?.shader?.uniforms;
          if (!u || !("penumbraExpo" in u) || mesh.destroyed || !mesh.visible || !mesh.renderable || !(mesh.worldAlpha > 0)) continue;
          const was = u.penumbraExpo, wasAdd = u.penumbraAdd, wasBlend = mesh.blendMode;
          try { u.penumbraExpo = Math.max(1e-4, level * this.sumScale); u.penumbraAdd = 0; mesh.blendMode = blend; mesh._render(renderer); renderer.batch.flush(); }
          finally { u.penumbraExpo = was; u.penumbraAdd = wasAdd; mesh.blendMode = wasBlend; }
        }
      });
      // The scene × the total, over the screen.
      const q = this.quad(renderer);
      const w = renderer.screen.width, h = renderer.screen.height;
      const pos = q.geometry.getBuffer("aVertexPosition");
      const d = pos.data;
      if (d[2] !== w || d[5] !== h) { d.set([0, 0, w, 0, w, h, 0, h]); pos.update(); }
      const qu = q.shader.uniforms;
      qu.uScene = tex; qu.uSum = rt; qu.uScale = this.sumScale; qu.uAdd = k;
      qu.uScreen[0] = w; qu.uScreen[1] = h;
      q.blendMode = maxBlendMode(renderer);
      q._render(renderer);
      renderer.batch.flush();
    }
    quad() {
      if (this._quad) return this._quad;
      const P = globalThis.PIXI;
      const g = new P.Geometry().addAttribute("aVertexPosition", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
      this._quad = new P.Mesh(g, P.Shader.from(VERT, FRAG, { uScene: P.Texture.WHITE, uSum: P.Texture.WHITE, uScale: 1, uAdd: 1, uScreen: new Float32Array([1, 1]) }));
      return this._quad;
    }
    destroy(opts) {
      this.rt = dropTarget(this.rt);
      this._quad?.destroy(true); this._quad = null;
      super.destroy(opts);
    }
  };
  const p = new Pass();
  p.lights = lights; p.scene = scene; p.add = add;
  p.sumScale = 1; p.stats = {}; p.eventMode = "none"; p._pnExposure = true;
  // First however the layer sorts its children (it has to clear Foundry's own overexposure before they draw).
  for (const key of ["zIndex", "elevation", "sortLayer", "sort"]) p[key] = -1e9;
  return p;
}

/* -------------------------------------------- */
/*  In Foundry                                  */
/* -------------------------------------------- */

let pass = null;

/** The lights counted: lit (not darkness, not the global light), drawn this frame, whose illumination took the hook. */
function foundryLights() {
  const out = [];
  const box = canvas?.effects?.illumination?.lights;
  for (const src of canvas?.effects?.lightSources?.values?.() ?? []) {
    if (!src || isGlobalLight(src) || src.data?.negative || src.isDarkness) continue;
    const mesh = src.layers?.illumination?.mesh;
    if (!mesh || (box && mesh.parent !== box) || !("penumbraExpo" in (mesh.shader?.uniforms ?? {}))) continue;
    const level = lightLevel(luminosityOf(src));
    if (!(level > 0)) continue;
    const bgu = src.layers?.background?.shader?.uniforms ?? src.layers?.background?.mesh?.shader?.uniforms ?? null;
    out.push({ mesh, level, background: bgu && "exposure" in bgu ? bgu : null });
  }
  return out;
}

/** Where Foundry draws lights' backgrounds. */
function backgroundBox() {
  for (const src of canvas?.effects?.lightSources?.values?.() ?? []) {
    const p = src?.layers?.background?.mesh?.parent;
    if (p) return p;
  }
  return canvas?.effects?.background?.lighting ?? null;
}

/** Keep the pass first in the background layer (Foundry may empty it on a lighting refresh). */
function place() {
  if (!canvas?.ready || !globalThis.PIXI) return;
  const box = backgroundBox();
  if (!box) return;
  if (!pass || pass.destroyed) pass = makeExposurePass({ lights: foundryLights, scene: () => canvas.primary?.renderTexture ?? null });
  keepFirst(box, pass);
}

const tick = () => {
  try { place(); }
  catch (err) { errorOnce("exposure.place", "the exposure pass couldn't be placed; Foundry's own overexposure shows", err); }
};
function init(host) {
  const frames = host.everyFrame("draw", "exposure.place", tick);
  // Foundry fires canvasTearDown only for a canvas that was ready: after a failed draw the disposer never ran, so the reset is repeated here.
  host.on("canvasReady", () => { pass = null; place(); frames.start(); });
  host.on("lightingRefresh", () => { try { place(); } catch (err) { console.error(`${MODULE_ID} | exposure`, err); } });
  host.onTearDown("exposure", () => { frames.stop(); if (pass) destroyOnce(pass, { children: true }); pass = null; });
}

/** For diagnose(): where the pass is and what it did last frame. */
function diagnose() {
  return {
    placed: !!pass?.parent, first: pass?.parent?.children?.[0] === pass, parentVisible: !!pass?.parent?.visible && !!pass?.parent?.worldVisible,
    failed: !!pass?.failed, ...(pass?.stats ?? {})
  };
}

// Its level reaches a light's shader through the mask patch, so it runs by Soft Shadows' switch.
export const feature = defineFeature({ id: "exposure", toggle: "softShadows.enabled", init, diagnose });
