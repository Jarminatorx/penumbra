import { MODULE_ID } from "../core/ids.js";
import { errorOnce } from "../core/report.js";
import { later } from "../host/frame/schedule.js";
import { defineFeature } from "../host/lifecycle/feature.js";
import { gridSize } from "../host/scene/canvas.js";
import { emits, isGlobalLight, lightSources, sourceRadius } from "../host/scene/lights.js";
import { getSetting } from "../host/settings/values.js";
import { tokenHeight } from "../host/walls/heights.js";
import { describeLight } from "../light/descriptor.js";
import { maskService } from "../light/shape/mask-service.js";

// Marks each token that stands in dim light with a "Dim light" effect on its actor, for rules, macros and other modules to
// read. The world setting is off by default, since this writes to actors. Only the active GM writes, for the scene in view.

const SETTING = "general.dimStatus";
export const STATUS = "dimLight";
// Document ids have 16 characters. One fixed id: an actor never holds two.
export const EFFECT_ID = "penumbraDimLight";

// The light on a token: for each light, how much of its bulb the token sees times 1 in its Bright circle and DIM_ZONE past
// it, averaged over the token's space, all lights together. From LIT up the token is in bright light.
const DIM_ZONE = 0.25;
const LIT = 0.6;
// The light must pass LIT by this much to change a token's status, so one at the line doesn't flicker.
const BAND = 0.05;
const SIDE = 6;

// The world is read once lights, walls and tokens have been still for SETTLE_MS, and every LONGEST_MS while they are not.
const SETTLE_MS = 500;
const LONGEST_MS = 2000;

const spaceOf = token => {
  const d = token.document, g = gridSize();
  return { x: d.x, y: d.y, w: token.w ?? (Number(d.width) || 1) * g, h: token.h ?? (Number(d.height) || 1) * g, floor: Number(d.elevation) || 0 };
};

// (x, y, eye) → how much of the light arrives, 0 to 1. A light with hard shadows lights all of its shape.
function shareOf(source) {
  const soft = maskService().litTest(source);
  if (!soft) return (x, y) => (source.shape?.contains(x, y) ? 1 : 0);
  return (x, y, eye) => {
    if (!soft.reaches(x, y)) return 0;
    const share = soft(x, y);
    // Behind a low wall a token goes by its own height.
    return share < 1 ? Math.max(share, soft(x, y, eye)) : 1;
  };
}

function zonesOf(source) {
  const { x, y } = source.data, bright = Number(source.data.bright) || 0, pool = describeLight(source).pool?.() ?? (() => 1);
  return (px, py) => pool(px, py) * (Math.hypot(px - x, py - y) <= bright ? 1 : DIM_ZONE);
}

/** The light on a token, 0 and up; counting stops at `enough`. */
export function lightOn(token, enough = Infinity) {
  const { x, y, w, h, floor } = spaceOf(token), eye = floor + tokenHeight(token.document), n = SIDE * SIDE;
  let light = 0;
  for (const source of lightSources()) {
    if (isGlobalLight(source) || !emits(source)) continue;
    const near = Math.hypot(source.data.x - Math.min(x + w, Math.max(x, source.data.x)), source.data.y - Math.min(y + h, Math.max(y, source.data.y)));
    if (near > sourceRadius(source) && !describeLight(source).direction) continue;
    const share = shareOf(source), zone = zonesOf(source);
    for (let i = 0; i < n; i++) {
      const px = x + w * ((i % SIDE) + 0.5) / SIDE, py = y + h * (Math.floor(i / SIDE) + 0.5) / SIDE;
      const s = share(px, py, eye);
      if (s > 0) light += s * zone(px, py) / n;
    }
    if (light >= enough) break;
  }
  return light;
}

// Foundry's own points: the middle, and four a quarter of the way out.
function isLit(token) {
  const { x, y, w, h, floor } = spaceOf(token);
  return [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]].some(([u, v]) => canvas.effects.testInsideLight({ x: x + w * u, y: y + h * v, elevation: floor }));
}

/** Whether a token stands in dim light: lit, and not brightly. Darkness is no dim light, and the scene's own light is bright. */
export function inDimLight(token, wasDim) {
  if (!isLit(token)) return false;
  if (canvas.environment?.globalLightSource?.active) return false;
  const line = LIT + (wasDim ? BAND : -BAND);
  return lightOn(token, line) < line;
}

const switchedOn = () => getSetting(SETTING) === true;
const writes = () => game.users.activeGM?.isSelf === true;
const marked = actor => actor.effects.has(EFFECT_ID);

const effectData = () => ({
  _id: EFFECT_ID, name: game.i18n.localize("PENUMBRA.DimStatus.Name"), description: game.i18n.localize("PENUMBRA.DimStatus.Text"),
  img: "icons/svg/light-off.svg", statuses: [STATUS], showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS ?? 2
});

// All in one request, with no text floating over the tokens.
async function write(add, remove) {
  const quiet = { documentName: "ActiveEffect", animate: false };
  const operations = [
    ...add.map(parent => ({ action: "create", ...quiet, parent, data: [effectData()], keepId: true })),
    ...remove.map(parent => ({ action: "delete", ...quiet, parent, ids: [EFFECT_ID] }))
  ];
  if (operations.length) await foundry.documents.modifyBatch(operations);
}

// Tokens that share an actor share its effects: the actor is in dim light when all of them are.
function actorsInView() {
  const actors = new Map();
  for (const token of canvas.tokens?.placeables ?? []) {
    const actor = token.actor;
    if (!actor?.effects || token.isPreview) continue;
    const dim = inDimLight(token, marked(actor));
    actors.set(actor, (actors.get(actor) ?? true) && dim);
  }
  return actors;
}

let timer = null, askedAt = 0, writing = false;

const moving = () => (canvas.tokens?.placeables ?? []).some(token => token.animationContexts?.size > 0);

async function update() {
  if (!switchedOn() || !writes() || !canvas.ready) return;
  // One round at a time: the next reads what this one wrote.
  if (writing || moving()) { ask(); return; }
  writing = true;
  try {
    const actors = [...actorsInView()];
    await write(actors.filter(([actor, dim]) => dim && !marked(actor)).map(([actor]) => actor), actors.filter(([actor, dim]) => !dim && marked(actor)).map(([actor]) => actor));
  } catch (err) { errorOnce("dimStatus.write", "the Dim light status couldn't be brought up to date", err); }
  finally { writing = false; }
}

function ask() {
  if (!switchedOn() || !writes()) return;
  const now = performance.now();
  if (!timer?.pending) askedAt = now;
  else if (now - askedAt > LONGEST_MS - SETTLE_MS) return;
  timer?.cancel();
  timer = later("dimStatus.update", SETTLE_MS, update);
}

// Switched off: no actor keeps the status, in this scene or the world.
async function clear() {
  timer?.cancel();
  if (!writes()) return;
  const inScenes = game.scenes.contents.flatMap(scene => scene.tokens.contents.map(token => token.actor));
  const held = new Set([...game.actors.contents, ...inScenes].filter(actor => actor?.effects && marked(actor)));
  try { await write([], [...held]); }
  catch (err) { errorOnce("dimStatus.clear", "the Dim light status couldn't be taken off every actor", err); }
}

// A linked actor outlives its token.
function tokenGone(tokenDocument) {
  const { actor, parent } = tokenDocument;
  if (!switchedOn() || !writes() || !tokenDocument.actorLink || !actor?.effects || !marked(actor)) return;
  if (parent.tokens.some(other => other.id !== tokenDocument.id && other.actor === actor)) return;
  write([], [actor]).catch(err => { errorOnce("dimStatus.clear", "the Dim light status couldn't be taken off every actor", err); });
}

function registerSettings() {
  game.settings.register(MODULE_ID, SETTING, {
    name: "PENUMBRA.DimStatus.Setting",
    hint: "PENUMBRA.DimStatus.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: on => { if (on) ask(); else clear(); }
  });
}

function init(host) {
  for (const hook of ["canvasReady", "lightingRefresh", "userConnected"]) host.on(hook, () => { ask(); });
  for (const hook of ["createToken", "updateToken"]) host.onLightEvent(hook, "dimStatus.ask", () => { ask(); });
  host.onLightEvent("deleteToken", "dimStatus.gone", tokenGone);
  host.onTearDown("dimStatus", () => { timer?.cancel(); });
}

export const feature = defineFeature({ id: "dimStatus", registerSettings, init });
