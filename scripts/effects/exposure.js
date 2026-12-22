// Foundry overexposes the map under one light only. This pass sums every light's level into a small texture, then one screen-sized
// draw shows the scene × the total where it passes 1. Foundry's own overexposure is switched off for the lights counted.
import { errorOnce } from "../core/report.js";
import { lightBlend, lightLevel, luminosityOf } from "../host/render/brightness.js";
import { BLEND_IDS } from "../host/render/companion.js";
import { isGlobalLight, lightSources } from "../host/scene/lights.js";
import { defineFeature } from "../host/lifecycle/feature.js";
import { destroyOnce, dropTarget, halfFloatTargets, keepFirst, restoreTargetAfter, sizedTarget, targetFits, setSortKeys } from "../host/render/gpu.js";

const SMALL = 0.5;          // the sum's size, × the screen's (it's smooth: light falloff and soft shadows)
const BYTE_SCALE = 1 / 8;   // without float targets the sum is kept ÷ 8 (levels up to 8)

// vUv is the vertex's place on the screen, taken between the two matrices.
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

// The sum's blend: colour added, alpha the brightest.
function sumBlendMode(renderer) {
  const id = BLEND_IDS.exposureAdd, modes = renderer.state.blendModes, gl = renderer.gl;
  if (!modes[id] || modes[id]._pn !== "exposure") {
    modes[id] = Object.assign([gl.ONE, gl.ONE, gl.ONE, gl.ONE, gl.FUNC_ADD, gl.MAX], { _pn: "exposure" });
    const pm = globalThis.PIXI?.utils?.premultiplyBlendMode;
    if (pm) { pm[0][id] = id; pm[1][id] = id; }
  }
  return id;
}

// Foundry's MAX_COLOR (brightest wins), else a copy of it.
function maxBlendMode(renderer) {
  const B = globalThis.PIXI?.BLEND_MODES ?? {};
  if (B.MAX_COLOR !== undefined && renderer.state.blendModes[B.MAX_COLOR]) return B.MAX_COLOR;
  const id = BLEND_IDS.exposureAdd + 1, modes = renderer.state.blendModes, gl = renderer.gl;
  if (!modes[id]) modes[id] = [gl.ONE, gl.ONE, gl.ONE, gl.ONE, gl.MAX, gl.MAX];
  return id;
}

let Pass = null;
// `lights()` gives [{ mesh, level, background? }], `scene()` the screen-sized scene texture, `add()` Lights add up (0–1).
export function makeExposurePass({ lights, scene, add = lightBlend }) {
  Pass ??= class extends globalThis.PIXI.Container {
    render(renderer) {
      this.stats.drawn = false;
      let list;
      try { list = this.lights() ?? []; } catch (err) { this.fail(err); return; }
      // Foundry's own overexposure is switched off for these lights before their backgrounds draw.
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
      errorOnce("exposure.pass", "exposure | left Foundry's own", err);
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
  p.sumScale = 1; p.stats = {}; p.eventMode = "none";
  // First however the layer sorts its children: it clears Foundry's own overexposure before the backgrounds draw.
  setSortKeys(p, -1e9);
  return p;
}

let pass = null;

// Lit lights (darkness and the global light excluded) drawn this frame, whose illumination shader took the hook.
function foundryLights() {
  const out = [];
  const box = canvas?.effects?.illumination?.lights;
  for (const src of lightSources()) {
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

// Where Foundry draws lights' backgrounds.
function backgroundBox() {
  for (const src of lightSources()) {
    const p = src?.layers?.background?.mesh?.parent;
    if (p) return p;
  }
  return canvas?.effects?.background?.lighting ?? null;
}

// Foundry may empty the background layer on a lighting refresh.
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
  // Foundry fires canvasTearDown only for a ready canvas, so a failed draw leaves the reset to this hook.
  host.on("canvasReady", () => { pass = null; place(); frames.start(); });
  host.on("lightingRefresh", tick);
  host.onTearDown("exposure", () => { frames.stop(); if (pass) destroyOnce(pass, { children: true }); pass = null; });
}

function diagnose() {
  return {
    placed: !!pass?.parent, first: pass?.parent?.children?.[0] === pass, parentVisible: !!pass?.parent?.visible && !!pass?.parent?.worldVisible,
    failed: !!pass?.failed, ...(pass?.stats ?? {})
  };
}

// Its level reaches a light's shader through the mask patch, so it runs by Soft Shadows' switch.
export const feature = defineFeature({ id: "exposure", toggle: "softShadows.enabled", init, diagnose });
