import { within } from "../core/flag-schema.js";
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
    const pm = PIXI.utils.premultiplyBlendMode;
    pm[0][id] = id; pm[1][id] = id;
  }
  return id;
}

// Foundry's MAX_COLOR (brightest wins), else a copy of it.
function maxBlendMode(renderer) {
  const foundryMax = PIXI.BLEND_MODES.MAX_COLOR, modes = renderer.state.blendModes;
  if (foundryMax !== undefined && modes[foundryMax]) return foundryMax;
  const id = BLEND_IDS.exposureAdd + 1, gl = renderer.gl;
  if (!modes[id]) modes[id] = [gl.ONE, gl.ONE, gl.ONE, gl.ONE, gl.MAX, gl.MAX];
  return id;
}

function switchOffFoundryExposure(list) {
  for (const { background } of list) if (background && background.exposure > 0) background.exposure = 0;
}

// The most any pixel can reach is the brightest light plus `k` × the rest.
function canPassFull(list, k) {
  let top = 0, sum = 0;
  for (const l of list) { top = Math.max(top, l.level); sum += l.level; }
  return top + k * (sum - top) > 1;
}

const isDrawn = mesh => !mesh.destroyed && mesh.visible && mesh.renderable && mesh.worldAlpha > 0;

function sizeQuad(quad, w, h) {
  const pos = quad.geometry.getBuffer("aVertexPosition");
  const d = pos.data;
  if (d[2] !== w || d[5] !== h) { d.set([0, 0, w, 0, w, h, 0, h]); pos.update(); }
}

let Pass = null;
// `lights()` gives [{ mesh, level, background? }], each mesh's shader holding the hook's uniforms; `scene()` the screen-sized
// scene texture, `add()` Lights add up (0–1).
export function makeExposurePass({ lights, scene, add = lightBlend }) {
  Pass ??= class extends PIXI.Container {
    render(renderer) {
      this.stats.drawn = false;
      let list;
      try { list = this.lights(); } catch (err) { this.fail(err); return; }
      // Foundry's own overexposure is switched off for these lights before their backgrounds draw.
      switchOffFoundryExposure(list);
      const k = within(this.add(), [0, 1], 0);
      this.stats.lights = list.length;
      if (!canPassFull(list, k)) return;
      const tex = this.scene();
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
        for (const { mesh, level } of list) if (isDrawn(mesh)) this.addToSum(renderer, mesh, level, blend);
      });
      this.showTotal(renderer, tex, rt, k);
    }
    addToSum(renderer, mesh, level, blend) {
      const u = mesh.shader.uniforms;
      const was = u.penumbraExpo, wasAdd = u.penumbraAdd, wasBlend = mesh.blendMode;
      try { u.penumbraExpo = Math.max(1e-4, level * this.sumScale); u.penumbraAdd = 0; mesh.blendMode = blend; mesh._render(renderer); renderer.batch.flush(); }
      finally { u.penumbraExpo = was; u.penumbraAdd = wasAdd; mesh.blendMode = wasBlend; }
    }
    // The scene × the total, over the screen.
    showTotal(renderer, tex, rt, k) {
      const q = this.quad();
      const w = renderer.screen.width, h = renderer.screen.height;
      sizeQuad(q, w, h);
      const qu = q.shader.uniforms;
      qu.uScene = tex; qu.uSum = rt; qu.uScale = this.sumScale; qu.uAdd = k;
      qu.uScreen[0] = w; qu.uScreen[1] = h;
      q.blendMode = maxBlendMode(renderer);
      q._render(renderer);
      renderer.batch.flush();
    }
    quad() {
      if (this._quad) return this._quad;
      const g = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
      this._quad = new PIXI.Mesh(g, PIXI.Shader.from(VERT, FRAG, { uScene: PIXI.Texture.WHITE, uSum: PIXI.Texture.WHITE, uScale: 1, uAdd: 1, uScreen: new Float32Array([1, 1]) }));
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
  p.sumScale = 1; p.stats = {}; p.failed = false; p.eventMode = "none";
  // First however the layer sorts its children: it clears Foundry's own overexposure before the backgrounds draw.
  setSortKeys(p, -1e9);
  return p;
}

let pass = null;

function drawnWithHook(mesh, box) {
  if (!mesh) return false;
  return mesh.parent === box && "penumbraExpo" in mesh.shader.uniforms;
}

// Null for a background shader with no overexposure of its own.
function exposureUniforms(src) {
  const uniforms = src.layers.background.shader.uniforms;
  return "exposure" in uniforms ? uniforms : null;
}

// Lights (the global light excluded) drawn this frame, whose illumination shader took the hook.
// Foundry keeps darkness sources in a collection of their own.
function foundryLights() {
  const out = [];
  const box = canvas.effects.illumination.lights;
  for (const src of lightSources()) {
    if (isGlobalLight(src)) continue;
    const mesh = src.layers.illumination.mesh;
    if (!drawnWithHook(mesh, box)) continue;
    const level = lightLevel(luminosityOf(src));
    if (level > 0) out.push({ mesh, level, background: exposureUniforms(src) });
  }
  return out;
}

// A source has no meshes until Foundry first draws it.
const backgroundParent = src => src.layers.background.mesh?.parent;

// Where Foundry draws lights' backgrounds.
function backgroundBox() {
  for (const src of lightSources()) {
    const parent = backgroundParent(src);
    if (parent) return parent;
  }
  return canvas.effects.background.lighting;
}

// Foundry may empty the background layer on a lighting refresh.
function place() {
  if (!canvas.ready) return;
  if (!pass || pass.destroyed) pass = makeExposurePass({ lights: foundryLights, scene: () => canvas.primary.renderTexture });
  keepFirst(backgroundBox(), pass);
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

const UNPLACED = { placed: false, first: false, parentVisible: false };

function placement(box) {
  if (!box) return UNPLACED;
  return { placed: true, first: box.children[0] === pass, parentVisible: !!box.visible && !!box.worldVisible };
}

function diagnose() {
  if (!pass) return { ...UNPLACED, failed: false };
  return { ...placement(pass.parent), failed: pass.failed, ...pass.stats };
}

export const feature = defineFeature({ id: "exposure", init, diagnose });
