import { FLAGS, hundredths, within } from "../../core/flag-schema.js";
import { defineFeature } from "../../host/lifecycle/feature.js";
import { flagField, readFlag } from "../../host/scene/flags.js";
import { errorOnce, reportError } from "../../core/report.js";
import { isWindowSave } from "../../host/scene/light-events.js";
import { markInteracting } from "../../host/frame/interaction.js";
import { documentOf, lightType } from "../../host/scene/lights.js";
import { tokenHeight } from "../../host/walls/heights.js";

const L = k => game.i18n.localize(`PENUMBRA.Follow.${k}`);
const F = (k, d) => game.i18n.format(`PENUMBRA.Follow.${k}`, d);

// A new link sits at this share of the token's height.
const LINK_SHARE = 2 / 3;
const ANY_NUMBER = [-Infinity, Infinity];
// Set on every write of ours, so the moved-by-hand handler leaves it alone.
const OURS = { penumbraFollow: true };

const numberOrZero = v => Number(v) || 0;
const isLink = stored => stored && typeof stored === "object" && stored.token;

// flags.penumbra.follow = { token, dx, dy, dz, was }: px offsets from the token's centre, dz above its elevation, was the elevation before the link.
function ownLink(doc) {
  const stored = readFlag(doc, FLAGS.follow);
  if (!isLink(stored)) return null;
  return { token: String(stored.token), dx: numberOrZero(stored.dx), dy: numberOrZero(stored.dy), dz: numberOrZero(stored.dz), was: within(stored.was, ANY_NUMBER, null) };
}

// An older target keeps its token's id under its spot flag.
const legacyToken = doc => readFlag(doc, FLAGS.spot, { legacy: false })?.follow;

function legacyLink(doc) {
  const token = legacyToken(doc);
  if (typeof token !== "string" || !token) return null;
  return lightType(doc) === "target" ? { token, dx: 0, dy: 0, dz: 0, was: null, legacy: true } : null;
}

export const followOf = doc => ownLink(doc) ?? legacyLink(doc);

// A directional light's position barely matters, so it takes no link.
export const canFollow = doc => ["point", "spot", "target"].includes(lightType(doc));

export const linkHeight = tokenDoc => hundredths(tokenHeight(tokenDoc) * LINK_SHARE);

// Foundry's own centre, which knows the token's scene, its grid and a hex token's shape.
const documentSpot = tokenDoc => tokenDoc.getCenterPoint();
// A moving token's placeable (drag preview, animation) leads its document.
const placeableSpot = token => token.document.getCenterPoint({ x: token.x, y: token.y });
const tokenSpot = tokenDoc => (tokenDoc.object ? placeableSpot(tokenDoc.object) : documentSpot(tokenDoc));

const sameSpot = (a, b) => a.x === b.x && a.y === b.y && a.elevation === b.elevation;

function followPosition(link, at) {
  return { x: Math.round(at.x + link.dx), y: Math.round(at.y + link.dy), elevation: hundredths(at.elevation + link.dz) };
}

const follows = (light, tokenId) => canFollow(light) && followOf(light)?.token === tokenId;
// A token's lights are those of its own scene, viewed or not.
const followersOf = tokenDoc => tokenDoc.parent.lights.filter(light => follows(light, tokenDoc.id));

// A light's link with the token it names; null for a light with no link, or whose token is gone from the light's scene.
function pairingOf(doc) {
  const link = followOf(doc);
  const tokenDoc = link ? doc.parent.tokens.get(link.token) : null;
  return tokenDoc ? { link, tokenDoc } : null;
}

// Moves the light on this client only: its document's source, its light source and its controls.
function placeLocally(doc, p) {
  if (sameSpot(doc, p)) return false;
  doc.updateSource({ x: p.x, y: p.y, elevation: p.elevation });
  const light = doc.object;
  if (light && !light.destroyed) {
    light.initializeLightSource();
    light.renderFlags.set({ refreshPosition: true, refreshElevation: true, refreshField: true });
  }
  // Spotlights re-aim at a target that moves this way.
  Hooks.callAll("penumbraFollowMoved", doc);
  return true;
}

const placeFromToken = (doc, at) => placeLocally(doc, followPosition(followOf(doc), at));

const saveTimers = new Map();
const offsetTimers = new Map();
// Lights waiting on the moved-by-hand menu; their token leaves them in place meanwhile.
const pending = new Set();
// From the last hand move until the menu opens or the new offset is written.
export const OFFSET_WAIT_MS = 400;

const settledFollowers = tokenDoc => followersOf(tokenDoc).filter(light => !pending.has(light.id));

function writePlace(doc) {
  if (pending.has(doc.id)) return;   // moved by hand: the menu decides
  const pairing = pairingOf(doc);
  // The light may have been deleted while the timer ran.
  if (!pairing || !doc.parent.lights.has(doc.id)) return;
  const p = followPosition(pairing.link, documentSpot(pairing.tokenDoc));
  // placeLocally already moved the document, so diff: false forces the write.
  doc.update(p, { ...OURS, diff: false }).catch(err => reportError("follow | couldn't save a following light's place", err));
}

// Debounced so an animation ends in one write.
function save(doc, wait = 150) {
  if (!game.user.isGM) return;
  clearTimeout(saveTimers.get(doc.id));
  saveTimers.set(doc.id, setTimeout(() => { saveTimers.delete(doc.id); writePlace(doc); }, wait));
}

// Tokens with a drag preview: their followers follow the preview only.
const dragged = new Set();
// Where each token (real or preview) was at its last refresh.
const lastAt = new Map();

// Records where the token is and gives that spot, or null when it has not moved since its last refresh.
// Refreshes also come from hover and targeting; acting on those snaps a hand-moved light back to its old offset.
function recordMove(token, id) {
  const at = placeableSpot(token);
  const key = `${token.isPreview ? "p" : "r"}:${id}`, was = lastAt.get(key);
  lastAt.set(key, at);
  return was && sameSpot(was, at) ? null : at;
}

function placeAll(lights, at) {
  let moved = false;
  for (const doc of lights) moved = placeFromToken(doc, at) || moved;
  return moved;
}

function followToken(token) {
  const id = token.document.id;
  // The preview of a token being created has no id.
  if (!id) return;
  const lights = settledFollowers(token.document);
  if (!lights.length) return;
  if (token.isPreview) dragged.add(id);
  else if (dragged.has(id)) return;
  const at = recordMove(token, id);
  if (!at || !placeAll(lights, at)) return;
  markInteracting();
  if (!token.isPreview) lights.forEach(doc => save(doc));
}

// A null link unlinks; either way the follow flag an older target keeps under its spot flag is cleared.
function linkUpdate(doc, link) {
  const legacyClear = legacyToken(doc) ? { [flagField(FLAGS.spot, "follow")]: null } : {};
  return { [flagField(FLAGS.follow)]: link, ...legacyClear };
}

// Links on the token's centre at ⅔ of its height; `was` keeps the elevation before the first link. A null token unlinks.
export async function startFollowing(doc, tokenId) {
  if (!tokenId) return doc.update(linkUpdate(doc, null), OURS);
  const tokenDoc = doc.parent.tokens.get(tokenId);
  if (!tokenDoc) throw new Error(`follow | the light's scene has no token "${tokenId}"; the light is left as it was`);
  const link = { token: tokenId, dx: 0, dy: 0, dz: linkHeight(tokenDoc), was: followOf(doc)?.was ?? doc.elevation };
  pending.delete(doc.id);
  return doc.update({ ...linkUpdate(doc, link), ...followPosition(link, tokenSpot(tokenDoc)) }, OURS);
}

// null leaves the elevation alone: "keep", or "was" on a light that has none.
function elevationAfter(link, choice) {
  if (choice === "floor") return 0;
  return choice === "was" ? link?.was ?? null : null;
}

// elevation: "keep" it, "was" for the one before the link, or "floor" for 0.
export async function detach(doc, elevation = "keep") {
  const to = elevationAfter(followOf(doc), elevation);
  pending.delete(doc.id);
  const up = linkUpdate(doc, null);
  if (to !== null) up.elevation = to;
  return doc.update(up, OURS);
}

function offsetFrom(doc, link, at) {
  return { token: link.token, dx: Math.round(doc.x - at.x), dy: Math.round(doc.y - at.y), dz: hundredths(doc.elevation - at.elevation), was: link.was };
}

// A legacy link is always rewritten, which moves it to the follow flag.
const flagHoldsOffset = (link, next) => !link.legacy && link.dx === next.dx && link.dy === next.dy && link.dz === next.dz;

async function keepHere(doc) {
  pending.delete(doc.id);
  const pairing = pairingOf(doc);
  if (!pairing) return;
  const next = offsetFrom(doc, pairing.link, tokenSpot(pairing.tokenDoc));
  if (flagHoldsOffset(pairing.link, next)) return;
  return doc.update(linkUpdate(doc, next), { ...OURS, render: false });
}

function snapBack(doc) {
  pending.delete(doc.id);
  const pairing = pairingOf(doc);
  if (!pairing) return;
  placeLocally(doc, followPosition(pairing.link, tokenSpot(pairing.tokenDoc)));
  save(doc, 0);
}

const hiddenFromUser = tokenDoc => tokenDoc.hidden && !game.user.isGM;

function covers(tokenDoc, x, y) {
  const { width, height } = tokenDoc.getSize();
  return x >= tokenDoc.x && x <= tokenDoc.x + width && y >= tokenDoc.y && y <= tokenDoc.y + height;
}

// Another token of the linked token's scene that the light sits on.
function tokenUnder(doc, linked) {
  return [...linked.parent.tokens].find(t => t.id !== linked.id && !hiddenFromUser(t) && covers(t, doc.x, doc.y)) ?? null;
}

// Screen px; the menu opens there.
const pointer = { x: 0, y: 0 };
let menu = null;

const fmtElevation = v => `${hundredths(v)} ${canvas.scene.grid.units}`.trim();
const nameOf = tokenDoc => tokenDoc.name || tokenDoc.id;
const differs = (a, b) => Math.abs(a - b) > 1e-6;

function relinkItems(doc, linked) {
  const other = tokenUnder(doc, linked);
  if (!other) return [];
  return [{ id: "relink", label: F("LinkTo", { token: nameOf(other) }), icon: "fa-solid fa-person-walking-arrow-right", action: () => startFollowing(doc, other.id) }];
}

function elevationItems(doc, link) {
  const items = [];
  if (link.was !== null && differs(link.was, doc.elevation)) items.push({ id: "detachWas", label: F("DetachWas", { elevation: fmtElevation(link.was) }), icon: "fa-solid fa-arrows-up-down", action: () => detach(doc, "was") });
  if (differs(doc.elevation, 0)) items.push({ id: "detachFloor", label: L("DetachFloor"), icon: "fa-solid fa-arrow-down", action: () => detach(doc, "floor") });
  return items;
}

function movedItems(doc) {
  const pairing = pairingOf(doc);
  if (!pairing) return [];
  return [
    { info: true, label: F("MovedInfo", { token: nameOf(pairing.tokenDoc) }) },
    { id: "keep", label: L("KeepHere"), icon: "fa-solid fa-link", action: () => keepHere(doc) },
    ...relinkItems(doc, pairing.tokenDoc),
    { id: "detach", label: L("DetachKeep"), icon: "fa-solid fa-link-slash", action: () => detach(doc, "keep") },
    ...elevationItems(doc, pairing.link),
    { id: "cancel", label: L("Cancel"), icon: "fa-solid fa-rotate-left", action: () => snapBack(doc) }
  ];
}

// The menu open for each light; a newer hand move replaces it without cancelling.
const asking = new Map();

// Choosing an item answers the ask, so the menu closing after it cancels nothing.
const answeringOnChoice = (doc, item) => (item.info ? item : { ...item, action: () => { asking.delete(doc.id); return item.action(); } });

// A menu closed without a choice cancels, unless another hand move replaced it.
function cancelUnanswered(doc, ask) {
  if (asking.get(doc.id) !== ask || !pending.has(doc.id)) return;
  asking.delete(doc.id);
  snapBack(doc);
}

// The kit appends its menu to the body and removes it to close.
function onClosed(nav, done) {
  const watch = new MutationObserver(() => { if (!nav.isConnected) { watch.disconnect(); done(); } });
  watch.observe(document.body, { childList: true });
}

const keepLinked = doc => keepHere(doc).catch(err => reportError("follow | couldn't keep a moved light linked", err));

function askAfterMove(doc) {
  const items = movedItems(doc);
  if (!items.length) { pending.delete(doc.id); return; }
  if (!menu?.open) {
    errorOnce("follow.no-menu", "no menu to ask what to do with a linked light moved by hand; it stays linked where it was dropped", new Error("follow menu is missing"));
    keepLinked(doc);
    return;
  }
  pending.add(doc.id);
  const ask = {};
  asking.set(doc.id, ask);
  const nav = menu.open(pointer.x, pointer.y, items.map(item => answeringOnChoice(doc, item)));
  onClosed(nav, () => cancelUnanswered(doc, ask));
}

const lastPart = uuid => String(uuid).split(".").pop();

function droppedTokenId(data, scene) {
  const id = data.uuid ? lastPart(data.uuid) : data.id ?? data._id;
  return scene.tokens.get(id) ? id : null;
}

function soleTokenIdOf(data, scene) {
  const actorId = data.uuid ? lastPart(data.uuid) : data.id;
  const mine = [...scene.tokens].filter(t => t.actorId === actorId);
  return mine.length === 1 ? mine[0].id : null;
}

// A Token (uuid or id), or an Actor with exactly one token in the scene.
export function tokenIdFromDrop(data, scene) {
  // Dragged text that is no object (a number, null) is no token.
  if (data === null || typeof data !== "object") return null;
  if (data.type === "Token") return droppedTokenId(data, scene);
  if (data.type === "Actor") return soleTokenIdOf(data, scene);
  return null;
}

// The API takes a token's placeable, its document or its id; null unlinks.
const tokenIdOf = token => token?.id ?? token?.document?.id ?? token;

function reportAndReject(err) {
  reportError("follow | couldn't link the light", err);
  throw err;
}

export const api = {
  link: (light, token) => startFollowing(documentOf(light), tokenIdOf(token)).catch(reportAndReject),
  detach: (light, elevation) => detach(documentOf(light), elevation),
  of: light => followOf(documentOf(light))
};

// The light panel gives the panel kit's menu: { open(x, y, items) → element, close() }.
export function useMenu(given) {
  menu = given;
}

// The unit tests start the feature outside a browser.
function trackPointer() {
  if (typeof window === "undefined") return;
  window.addEventListener("pointermove", ev => { pointer.x = ev.clientX; pointer.y = ev.clientY; }, { capture: true, passive: true });
}

function endDrag(token) {
  const id = token.document.id;
  if (!token.isPreview || !id) return;
  dragged.delete(id);
  lastAt.delete(`p:${id}`);
  const real = token.document.parent.tokens.get(id);
  if (!real) return;
  for (const doc of settledFollowers(real)) { placeFromToken(doc, tokenSpot(real)); save(doc); }
}

const hasAny = (changes, keys) => keys.some(k => k in changes);

function saveFollowers(tokenDoc, changes) {
  if (!hasAny(changes, ["x", "y", "elevation", "width", "height"])) return;
  for (const doc of settledFollowers(tokenDoc)) save(doc);
}

function unlinkFollowers(tokenDoc) {
  if (!game.user.isGM) return;
  for (const doc of followersOf(tokenDoc)) doc.update(linkUpdate(doc, null), OURS).catch(err => reportError("follow | couldn't unlink the lights of a deleted token", err));
}

const isOwnWrite = options => options.penumbraFollow || options.penumbraSnap;
const isThisGM = userId => game.user.isGM && userId === game.user.id;

function holdForMenu(doc) {
  pending.add(doc.id);
  clearTimeout(saveTimers.get(doc.id));
  if (asking.delete(doc.id)) menu.close();
}

// The menu opens at the pointer, so it asks only about a light of the scene in view; any other keeps its link where it was put.
function settleMove(doc, byHand) {
  if (byHand && doc.parent === canvas.scene) askAfterMove(doc);
  else keepLinked(doc);
}

function onLightMoved(doc, changes, options, userId) {
  if (isOwnWrite(options) || !isThisGM(userId)) return;
  if (!hasAny(changes, ["x", "y", "elevation"]) || !followOf(doc)) return;
  const byHand = hasAny(changes, ["x", "y"]) && !isWindowSave(options);
  clearTimeout(offsetTimers.get(doc.id));
  if (byHand) holdForMenu(doc);
  offsetTimers.set(doc.id, setTimeout(() => { offsetTimers.delete(doc.id); settleMove(doc, byHand); }, OFFSET_WAIT_MS));
}

function init(host) {
  trackPointer();
  host.onLightEvent("refreshToken", "follow.token", followToken);
  // The save and offset timers stay: each ends in a document write, which outlives the canvas.
  host.onTearDown("follow", () => { dragged.clear(); lastAt.clear(); });
  // A token drag cancelled without a move returns the lights to the real token.
  host.onLightEvent("destroyToken", "follow.dragEnd", endDrag);
  // Also covers moves this client didn't animate.
  host.onLightEvent("updateToken", "follow.token", saveFollowers, { everyScene: true });
  host.onLightEvent("deleteToken", "follow.unlink", unlinkFollowers, { everyScene: true });
  // A canvas drag asks through the menu; a sheet or Q / E move keeps the link at the new offset. Both wait for the moves to stop.
  host.onLightEvent("updateAmbientLight", "follow.moved", onLightMoved, { everyScene: true });
}

export const feature = defineFeature({ id: "follow", init, ready: () => api });
