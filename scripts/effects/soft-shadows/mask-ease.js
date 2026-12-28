import { dropTarget, sizedTarget, targetFits } from "../../host/render/gpu.js";
import { makeMesh } from "./walls.js";

// A mask brought up to date after its walls stopped changes with nothing moving on screen, so it eases to its new state:
// the texture its light reads is mixed from a copy of the old mask and the new one until it is the new one.

const EASE_MS = 300;

const VERT = `
precision highp float;
attribute vec2 aPos;
uniform mat3 projectionMatrix;
uniform vec2 uSize;
varying vec2 vUv;
void main() { vUv = aPos; gl_Position = vec4((projectionMatrix * vec3(aPos * uSize, 1.0)).xy, 0.0, 1.0); }`;
const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform float uShare;
void main() { gl_FragColor = mix(texture2D(uFrom, vUv), texture2D(uTo, vUv), uShare); }`;

// A light's state → { source, from, to, start }.
const easing = new Map();
let mixer = null;

function mixInto(renderer, target, { from, to }, share) {
  mixer ??= makeMesh(
    new PIXI.Geometry().addAttribute("aPos", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3])),
    PIXI.Shader.from(VERT, FRAG, { uSize: new Float32Array(2), uFrom: PIXI.Texture.EMPTY, uTo: PIXI.Texture.EMPTY, uShare: 0 }),
    PIXI.BLEND_MODES.NONE
  );
  const u = mixer.shader.uniforms;
  u.uSize = new Float32Array([target.width, target.height]);
  u.uFrom = from; u.uTo = to; u.uShare = share;
  renderer.render(mixer, { renderTexture: target, clear: false });
}

/** Keeps what the light's mask shows now and returns the texture to draw its new mask in. */
export function beginEase(renderer, source, st) {
  endEase(st);
  const { width, height } = st.rt, from = sizedTarget(null, width, height), to = sizedTarget(null, width, height);
  mixInto(renderer, from, { from: st.rt, to: st.rt }, 0);
  easing.set(st, { source, from, to, start: performance.now() });
  return to;
}

export function endEase(st) {
  const ease = easing.get(st);
  if (!ease) return;
  easing.delete(st);
  dropTarget(ease.from); dropTarget(ease.to);
}

export const easesRunning = () => easing.size > 0;

/** Each frame: the eases' next step. onStep(source, st) after each. */
export function stepEases(renderer, onStep) {
  for (const [st, ease] of easing) {
    if (!targetFits(st.rt, ease.to.width, ease.to.height)) { endEase(st); continue; }
    const share = Math.min(1, (performance.now() - ease.start) / EASE_MS);
    mixInto(renderer, st.rt, ease, share);
    if (share === 1) endEase(st);
    onStep(ease.source, st);
  }
}

export function stopEases() {
  for (const st of [...easing.keys()]) endEase(st);
}
