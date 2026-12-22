import { FLAGS } from "../../core/flag-schema.js";
import { defineFeature } from "../../host/lifecycle/feature.js";
import { flagField, readFlag } from "../../host/scene/flags.js";
import { errorOnce, reportError } from "../../core/report.js";
import { markInteracting } from "../../host/frame/interaction.js";
import { lightType } from "../../host/scene/lights.js";
import { tokenHeight } from "../../host/walls/heights.js";
import { gridSize } from "../../host/scene/canvas.js";

const L = k => game.i18n.localize(`PENUMBRA.Follow.${k}`);
const F = (k, d) => game.i18n.format(`PENUMBRA.Follow.${k}`, d);

// A new link sits at this share of the token's height.
const LINK_SHARE = 2 / 3;

// flags.penumbra.follow = { token, dx, dy, dz, was }: px offsets from the token's centre, dz above its elevation, was the elevation before the link.
export function followOf(doc) {
  const f = readFlag(doc, FLAGS.follow);
  if (f && typeof f === "object" && f.token) {
    const was = f.was === null || f.was === undefined || f.was === "" ? null : Number(f.was);
    return { token: String(f.token), dx: Number(f.dx) || 0, dy: Number(f.dy) || 0, dz: Number(f.dz) || 0, was: Number.isFinite(was) ? was : null };
  }
  const legacy = readFlag(doc, FLAGS.spot, { legacy: false })?.follow;
  if (typeof legacy === "string" && legacy && lightType(doc) === "target") return { token: legacy, dx: 0, dy: 0, dz: 0, was: null, legacy: true };
  return null;
}

// A directional light's position barely matters, so it takes no link.
export const canFollow = doc => ["point", "spot", "target"].includes(lightType(doc));

export const linkHeight = tokenDoc => Math.round(tokenHeight(tokenDoc) * LINK_SHARE * 100) / 100;

// A moving token's placeable (drag preview, animation) leads its document.
function tokenSpot(token, tokenDoc) {
  const d = tokenDoc ?? token?.document;
  const size = gridSize();
  const w = token?.w ?? (Number(d?.width) || 1) * size, h = token?.h ?? (Number(d?.height) || 1) * size;
  const x = Number.isFinite(token?.x) ? token.x : d.x, y = Number.isFinite(token?.y) ? token.y : d.y;
  return { x: x + w / 2, y: y + h / 2, elevation: Number(d?.elevation) || 0 };
}

function followPosition(f, at) {
  return { x: Math.round(at.x + f.dx), y: Math.round(at.y + f.dy), elevation: Math.round((at.elevation + f.dz) * 100) / 100 };
}

const followersOf = tokenId => [...(canvas.scene?.lights ?? [])].filter(l => followOf(l)?.token === tokenId && canFollow(l));

// Moves the light on this client only: its document's source, its light source and its controls.
function placeLocally(doc, p) {
  if (doc.x === p.x && doc.y === p.y && (Number(doc.elevation) || 0) === p.elevation) return false;
  doc.updateSource({ x: p.x, y: p.y, elevation: p.elevation });
  const light = doc.object;
  if (light && !light.destroyed) {
    light.initializeLightSource?.();
    light.renderFlags?.set?.({ refreshPosition: true, refreshElevation: true, refreshField: true });
  }
  // Spotlights re-aim at a target that moves this way.
  Hooks.callAll("penumbraFollowMoved", doc);
  return true;
}

const saveTimers = new Map();
const offsetTimers = new Map();
// Lights waiting on the moved-by-hand menu; their token leaves them in place meanwhile.
const pending = new Set();
// ms after the last hand move before the menu opens or the new offset is written
export const OFFSET_WAIT = 400;

// Debounced so an animation ends in one write.
function save(doc, wait = 150) {
  if (!game.user.isGM) return;
  clearTimeout(saveTimers.get(doc.id));
  saveTimers.set(doc.id, setTimeout(() => {
    saveTimers.delete(doc.id);
    if (pending.has(doc.id)) return;   // moved by hand: the menu decides
    const f = followOf(doc), tokenDoc = canvas.scene?.tokens?.get(f?.token);
    if (!f || !tokenDoc || !canvas.scene?.lights?.get(doc.id)) return;
    const p = followPosition(f, tokenSpot(null, tokenDoc));
    // placeLocally already moved the document, so diff: false forces the write.
    doc.update(p, { penumbraFollow: true, diff: false }).catch(err => reportError("follow | couldn't save a following light's place", err));
  }, wait));
}

// Tokens with a drag preview: their followers follow the preview only.
const dragged = new Set();
// Where each token (real or preview) was at its last refresh.
const lastAt = new Map();

function followToken(token) {
  const id = token.document?.id;
  if (!id) return;
  const lights = followersOf(id).filter(l => !pending.has(l.id));
  if (!lights.length) return;
  if (token.isPreview) dragged.add(id);
  else if (dragged.has(id)) return;
  const at = tokenSpot(token);
  // Refreshes also come from hover and targeting; acting on those snaps a hand-moved light back to its old offset.
  const key = `${token.isPreview ? "p" : "r"}:${id}`, was = lastAt.get(key);
  lastAt.set(key, at);
  if (was && was.x === at.x && was.y === at.y && was.elevation === at.elevation) return;
  let moved = false;
  for (const doc of lights) moved = placeLocally(doc, followPosition(followOf(doc), at)) || moved;
  if (!moved) return;
  markInteracting();
  if (!token.isPreview) for (const doc of lights) save(doc);
}

// Clears the follow flag an older target keeps under its spot flag.
const legacyClear = doc => (readFlag(doc, FLAGS.spot, { legacy: false })?.follow ? { [flagField(FLAGS.spot, "follow")]: null } : {});

// Links on the token's centre at ⅔ of its height; `was` keeps the elevation before the first link. A null token unlinks.
export async function startFollowing(doc, tokenId) {
  if (!tokenId) return doc.update({ [flagField(FLAGS.follow)]: null, ...legacyClear(doc) }, { penumbraFollow: true });
  const tokenDoc = doc.parent?.tokens?.get(tokenId);
  if (!tokenDoc) return;
  const at = tokenSpot(tokenDoc.object ?? null, tokenDoc);
  const prev = followOf(doc);
  const f = { token: tokenId, dx: 0, dy: 0, dz: linkHeight(tokenDoc), was: prev?.was ?? (Number(doc.elevation) || 0) };
  pending.delete(doc.id);
  return doc.update({ [flagField(FLAGS.follow)]: f, ...followPosition(f, at), ...legacyClear(doc) }, { penumbraFollow: true });
}

// elevation: "keep" it, "was" for the one before the link, or "floor" for 0.
export async function detach(doc, elevation = "keep") {
  const f = followOf(doc);
  pending.delete(doc.id);
  const up = { [flagField(FLAGS.follow)]: null, ...legacyClear(doc) };
  if (elevation === "was" && f?.was !== null && f?.was !== undefined) up.elevation = f.was;
  else if (elevation === "floor") up.elevation = 0;
  return doc.update(up, { penumbraFollow: true });
}

async function keepHere(doc) {
  pending.delete(doc.id);
  const f = followOf(doc), tokenDoc = canvas.scene?.tokens?.get(f?.token);
  if (!f || !tokenDoc) return;
  const at = tokenSpot(tokenDoc.object ?? null, tokenDoc);
  const next = { token: f.token, dx: Math.round(doc.x - at.x), dy: Math.round(doc.y - at.y), dz: Math.round(((Number(doc.elevation) || 0) - at.elevation) * 100) / 100, was: f.was };
  if (!f.legacy && next.dx === f.dx && next.dy === f.dy && next.dz === f.dz) return;
  return doc.update({ [flagField(FLAGS.follow)]: next, ...legacyClear(doc) }, { penumbraFollow: true, render: false });
}

function snapBack(doc) {
  pending.delete(doc.id);
  const f = followOf(doc), tokenDoc = canvas.scene?.tokens?.get(f?.token);
  if (!f || !tokenDoc) return;
  placeLocally(doc, followPosition(f, tokenSpot(tokenDoc.object ?? null, tokenDoc)));
  save(doc, 0);
}

function tokenAt(x, y, except) {
  const size = gridSize();
  return [...(canvas.scene?.tokens ?? [])].find(t => {
    if (t.id === except || t.hidden && !game.user.isGM) return false;
    const w = (Number(t.width) || 1) * size, h = (Number(t.height) || 1) * size;
    return x >= t.x && x <= t.x + w && y >= t.y && y <= t.y + h;
  }) ?? null;
}

// Screen px; the menu opens there.
const pointer = { x: 0, y: 0 };
let menu = null;

const fmtElevation = v => `${Math.round(v * 100) / 100} ${canvas.scene?.grid?.units || ""}`.trim();

function movedItems(doc) {
  const f = followOf(doc), tokenDoc = canvas.scene?.tokens?.get(f?.token);
  if (!f || !tokenDoc) return [];
  const other = tokenAt(doc.x, doc.y, f.token);
  const elev = Number(doc.elevation) || 0;
  const items = [
    { info: true, label: F("MovedInfo", { token: tokenDoc.name || tokenDoc.id }) },
    { id: "keep", label: L("KeepHere"), icon: "fa-solid fa-link", action: () => keepHere(doc) }
  ];
  if (other) items.push({ id: "relink", label: F("LinkTo", { token: other.name || other.id }), icon: "fa-solid fa-person-walking-arrow-right", action: () => startFollowing(doc, other.id) });
  items.push({ id: "detach", label: L("DetachKeep"), icon: "fa-solid fa-link-slash", action: () => detach(doc, "keep") });
  if (f.was !== null && Math.abs(f.was - elev) > 1e-6) items.push({ id: "detachWas", label: F("DetachWas", { elevation: fmtElevation(f.was) }), icon: "fa-solid fa-arrows-up-down", action: () => detach(doc, "was") });
  if (Math.abs(elev) > 1e-6) items.push({ id: "detachFloor", label: L("DetachFloor"), icon: "fa-solid fa-arrow-down", action: () => detach(doc, "floor") });
  items.push({ id: "cancel", label: L("Cancel"), icon: "fa-solid fa-rotate-left", action: () => snapBack(doc) });
  return items;
}

// The menu open for each light; a newer hand move replaces it without cancelling.
const asking = new Map();

function askAfterMove(doc) {
  const items = movedItems(doc);
  if (!items.length) return;
  if (!menu?.open) {
    errorOnce("follow.no-menu", "no menu to ask what to do with a linked light moved by hand; it stays linked where it was dropped", new Error("follow menu is missing"));
    keepHere(doc);
    return;
  }
  pending.add(doc.id);
  let chosen = false;
  const ask = {};
  asking.set(doc.id, ask);
  const wrapped = items.map(it => (it.info ? it : { ...it, action: () => { chosen = true; asking.delete(doc.id); return it.action(); } }));
  const nav = menu.open(pointer.x, pointer.y, wrapped);
  // A menu closed without a choice cancels, unless another hand move replaced it.
  const done = () => { if (!chosen && asking.get(doc.id) === ask && pending.has(doc.id)) { asking.delete(doc.id); snapBack(doc); } };
  if (!nav || typeof MutationObserver === "undefined") return;
  const watch = new MutationObserver(() => { if (!nav.isConnected) { watch.disconnect(); done(); } });
  watch.observe(nav.parentNode ?? document.body, { childList: true });
}

// A Token (uuid or id), or an Actor with exactly one token in the scene.
export function tokenIdFromDrop(data, scene) {
  if (!scene?.tokens) return null;
  if (data?.type === "Token") {
    const id = data.uuid ? String(data.uuid).split(".").pop() : data.id ?? data._id;
    return scene.tokens.get(id) ? id : null;
  }
  if (data?.type === "Actor") {
    const actorId = data.uuid ? String(data.uuid).split(".").pop() : data.id;
    const mine = [...scene.tokens].filter(t => t.actorId === actorId);
    return mine.length === 1 ? mine[0].id : null;
  }
  return null;
}

export const api = {
  link: (light, token) => startFollowing(light?.document ?? light, token?.id ?? token?.document?.id ?? token),
  detach: (light, elevation) => detach(light?.document ?? light, elevation),
  of: light => followOf(light?.document ?? light)
};

// The light panel gives the panel kit's menu: { open(x, y, items) → element }.
export function useMenu(given) {
  menu = given;
}

function init(host) {
  if (typeof window !== "undefined") window.addEventListener?.("pointermove", ev => { pointer.x = ev.clientX; pointer.y = ev.clientY; }, { capture: true, passive: true });
  host.onLightEvent("refreshToken", "follow.token", followToken);
  // The save and offset timers stay: each ends in a document write, which outlives the canvas.
  host.onTearDown("follow", () => { dragged.clear(); lastAt.clear(); });
  // A token drag cancelled without a move returns the lights to the real token.
  host.onLightEvent("destroyToken", "follow.dragEnd", token => {
    if (!token.isPreview || !token.document?.id) return;
    const id = token.document.id;
    dragged.delete(id);
    lastAt.delete(`p:${id}`);
    const real = canvas.scene?.tokens?.get(id);
    if (!real) return;
    for (const doc of followersOf(id)) {
      if (pending.has(doc.id)) continue;
      placeLocally(doc, followPosition(followOf(doc), tokenSpot(real.object ?? null, real))); save(doc);
    }
  });
  // Also covers moves this client didn't animate.
  host.onLightEvent("updateToken", "follow.token", (tokenDoc, changes) => {
    if (!["x", "y", "elevation", "width", "height"].some(k => k in changes)) return;
    for (const doc of followersOf(tokenDoc.id)) if (!pending.has(doc.id)) save(doc);
  }, { everyScene: true });
  host.onLightEvent("deleteToken", "follow.unlink", tokenDoc => {
    if (!game.user.isGM) return;
    for (const doc of followersOf(tokenDoc.id)) doc.update({ [flagField(FLAGS.follow)]: null, ...legacyClear(doc) }, { penumbraFollow: true }).catch(err => reportError("follow | couldn't unlink the lights of a deleted token", err));
  }, { everyScene: true });
  // A canvas drag asks through the menu; a sheet or Q / E move keeps the link at the new offset. Both wait for the moves to stop.
  host.onLightEvent("updateAmbientLight", "follow.moved", (doc, changes, options, userId) => {
    if (options?.penumbraFollow || options?.penumbraSnap || userId !== game.user.id || !game.user.isGM) return;
    if (!("x" in changes || "y" in changes || "elevation" in changes)) return;
    if (!followOf(doc)) return;
    const byHand = ("x" in changes || "y" in changes) && !options?.penumbraSheet;
    clearTimeout(offsetTimers.get(doc.id));
    if (byHand) { pending.add(doc.id); clearTimeout(saveTimers.get(doc.id)); if (asking.delete(doc.id)) menu?.close?.(); }
    offsetTimers.set(doc.id, setTimeout(() => {
      offsetTimers.delete(doc.id);
      if (byHand) askAfterMove(doc);
      else keepHere(doc).catch(err => reportError("follow | couldn't keep a moved light linked", err));
    }, OFFSET_WAIT));
  }, { everyScene: true });
}

export const feature = defineFeature({ id: "follow", init, ready: () => api });
