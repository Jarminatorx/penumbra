/**
 * Linking a light to a token: point lights, spotlights (their lamp) and
 * spotlight targets all link the same way (0.29.0; a target used to have its
 * own Follow in spot.js).
 *
 * flags.penumbra.follow = { token: id, dx, dy, dz, was }
 * - The light sits at the token's centre + (dx, dy) px, at the token's
 *   elevation + dz. Linked from the sheet (Light Placement, "Linked to", or a
 *   token dropped on that row), it starts on the token's centre at ⅔ of the
 *   token's height (a lantern held at the chest, a beam aimed at it). `was`:
 *   the light's elevation before it was linked (Detach can put it back).
 * - Live on every client while the token is dragged or animates (the light's
 *   document is updated locally, not saved); the GM saves where it ends up.
 *   Quality drops meanwhile (interaction mode), like any drag.
 * - Dragged by hand while linked: a small menu where it was dropped asks what
 *   to do: keep it linked here (a new offset), link it to the token it was
 *   dropped on, detach it (keeping its elevation, back to where it was before
 *   it was linked, or down to 0), or cancel (back to its place by the token).
 *   Closing the menu cancels. Changes from the sheet (elevation slider, X / Y)
 *   and Q / E keep it linked at the new offset, without asking.
 * - The token deleted: the light stops following and stays where it is.
 * Before 0.29 a target kept its token in flags.penumbra.spot.follow (under the
 * token, at its elevation): still read, cleared when it's linked or detached.
 */
import { MODULE_ID, flagField, lightKind, markInteracting } from "./shared.js";
import { tokenHeightOf as wallHeightTokenHeight } from "./compat/wall-height.js";

const FLAG = "follow";
const L = k => game.i18n.localize(`PENUMBRA.Follow.${k}`);
const F = (k, d) => game.i18n.format(`PENUMBRA.Follow.${k}`, d);

/** Where on a token a new link sits: this share of its height. */
export const LINK_SHARE = 2 / 3;

/** A light's link, or null. */
export function followOf(doc) {
  const f = doc?.flags?.[MODULE_ID]?.[FLAG];
  if (f && typeof f === "object" && f.token) {
    const was = f.was === null || f.was === undefined || f.was === "" ? null : Number(f.was);
    return { token: String(f.token), dx: Number(f.dx) || 0, dy: Number(f.dy) || 0, dz: Number(f.dz) || 0, was: Number.isFinite(was) ? was : null };
  }
  const legacy = doc?.flags?.[MODULE_ID]?.spot?.follow;
  if (typeof legacy === "string" && legacy && lightKind(doc) === "target") return { token: legacy, dx: 0, dy: 0, dz: 0, was: null, legacy: true };
  return null;
}

/** Kinds that can be linked (a directional light's position barely matters). */
export const canFollow = doc => ["point", "spot", "target"].includes(lightKind(doc));

/**
 * A token's height (scene units), shared with Soft Shadows: Wall Height's eye
 * (losHeight − elevation) while Wall Height runs, as Enhanced Wall Height and
 * Wall Height's own token light have it; else Wall Height's token-height flag
 * if set; else its size × the grid.
 */
export function tokenHeight(tokenDoc) {
  const eye = wallHeightTokenHeight(tokenDoc);
  if (eye != null) return eye;
  const flagged = Number(tokenDoc?.flags?.["wall-height"]?.tokenHeight);
  if (flagged > 0) return flagged;
  const dist = Number(canvas?.scene?.grid?.distance ?? canvas?.dimensions?.distance) || 5;
  return Math.max(Number(tokenDoc?.width) || 1, Number(tokenDoc?.height) || 1) * dist;
}

/** Where a new link sits above the token's elevation. */
export const linkHeight = tokenDoc => Math.round(tokenHeight(tokenDoc) * LINK_SHARE * 100) / 100;

/** A token's centre and elevation: its placeable while it moves (drag preview, animation), else its document. */
export function tokenSpot(token, tokenDoc) {
  const d = tokenDoc ?? token?.document;
  const size = canvas.dimensions?.size ?? 100;
  const w = token?.w ?? (Number(d?.width) || 1) * size, h = token?.h ?? (Number(d?.height) || 1) * size;
  const x = Number.isFinite(token?.x) ? token.x : d.x, y = Number.isFinite(token?.y) ? token.y : d.y;
  return { x: x + w / 2, y: y + h / 2, elevation: Number(d?.elevation) || 0 };
}

/** Where a linked light goes for a token position. */
export function followPosition(f, at) {
  return { x: Math.round(at.x + f.dx), y: Math.round(at.y + f.dy), elevation: Math.round((at.elevation + f.dz) * 100) / 100 };
}

const followersOf = tokenId => [...(canvas.scene?.lights ?? [])].filter(l => followOf(l)?.token === tokenId && canFollow(l));

/** Move a light locally (not saved): its document's source, its source and its controls. */
function placeLocally(doc, p) {
  if (doc.x === p.x && doc.y === p.y && (Number(doc.elevation) || 0) === p.elevation) return false;
  doc.updateSource({ x: p.x, y: p.y, elevation: p.elevation });
  const light = doc.object;
  if (light && !light.destroyed) {
    light.initializeLightSource?.();
    light.renderFlags?.set?.({ refreshPosition: true, refreshElevation: true, refreshField: true });
  }
  // Spotlights re-aim at a target that moved this way (spot.js).
  Hooks.callAll("penumbraFollowMoved", doc);
  return true;
}

const saveTimers = new Map();
const offsetTimers = new Map();
/** Lights waiting on the moved-by-hand menu: their token doesn't pull them meanwhile. */
const pending = new Set();
/** How long after the last hand move the menu opens, or the new offset is written (ms). */
export const OFFSET_WAIT = 400;

/** Save a linked light's position by its token (GM; debounced, so an animation ends in one write). */
function save(doc, wait = 150) {
  if (!game.user.isGM) return;
  clearTimeout(saveTimers.get(doc.id));
  saveTimers.set(doc.id, setTimeout(() => {
    saveTimers.delete(doc.id);
    if (pending.has(doc.id)) return;   // moved by hand: the menu decides
    const f = followOf(doc), tokenDoc = canvas.scene?.tokens?.get(f?.token);
    if (!f || !tokenDoc || !canvas.scene?.lights?.get(doc.id)) return;
    const p = followPosition(f, tokenSpot(null, tokenDoc));
    // Local moves already put the document there: compare with what the database has.
    doc.update(p, { penumbraFollow: true, diff: false }).catch(err => console.error(MODULE_ID, err));
  }, wait));
}

/** Tokens being dragged (a preview exists): their followers follow the preview only. */
const dragged = new Set();
/** Where each token (real or preview) was at its last refresh. */
const lastAt = new Map();

function followToken(token) {
  const id = token.document?.id;
  if (!id) return;
  const lights = followersOf(id).filter(l => !pending.has(l.id));
  if (!lights.length) return;
  if (token.isPreview) dragged.add(id);
  else if (dragged.has(id)) return;
  const at = tokenSpot(token);
  // Refreshes come for many reasons (hover, targeting…): act only when the token moved. Otherwise a hand
  // move of the light (its offset not written yet) was snapped back to the old offset.
  const key = `${token.isPreview ? "p" : "r"}:${id}`, was = lastAt.get(key);
  lastAt.set(key, at);
  if (was && was.x === at.x && was.y === at.y && was.elevation === at.elevation) return;
  let moved = false;
  for (const doc of lights) moved = placeLocally(doc, followPosition(followOf(doc), at)) || moved;
  if (!moved) return;
  markInteracting();
  if (!token.isPreview) for (const doc of lights) save(doc);
}

/** The flag left by a target linked before 0.29, cleared along with a change of link. */
const legacyClear = doc => (doc?.flags?.[MODULE_ID]?.spot?.follow ? { [`flags.${MODULE_ID}.spot.follow`]: null } : {});

/**
 * Link a light to a token (from the sheet, the menu or a macro): on its centre,
 * at ⅔ of its height. Its elevation before (the first link's) is kept in
 * `was`. A null token unlinks it, where it is.
 */
export async function startFollowing(doc, tokenId) {
  if (!tokenId) return doc.update({ [flagField(FLAG)]: null, ...legacyClear(doc) }, { penumbraFollow: true });
  const tokenDoc = doc.parent?.tokens?.get(tokenId);
  if (!tokenDoc) return;
  const at = tokenSpot(tokenDoc.object ?? null, tokenDoc);
  const prev = followOf(doc);
  const f = { token: tokenId, dx: 0, dy: 0, dz: linkHeight(tokenDoc), was: prev?.was ?? (Number(doc.elevation) || 0) };
  pending.delete(doc.id);
  return doc.update({ [flagField(FLAG)]: f, ...followPosition(f, at), ...legacyClear(doc) }, { penumbraFollow: true });
}

/**
 * Unlink a light where it is: "keep" its elevation, back to the one it had
 * before it was linked ("was"), or down to 0 ("floor").
 */
export async function detach(doc, elevation = "keep") {
  const f = followOf(doc);
  pending.delete(doc.id);
  const up = { [flagField(FLAG)]: null, ...legacyClear(doc) };
  if (elevation === "was" && f?.was !== null && f?.was !== undefined) up.elevation = f.was;
  else if (elevation === "floor") up.elevation = 0;
  return doc.update(up, { penumbraFollow: true });
}

/** Keep a light linked at where it is now (its new offset from the token). */
export async function keepHere(doc) {
  pending.delete(doc.id);
  const f = followOf(doc), tokenDoc = canvas.scene?.tokens?.get(f?.token);
  if (!f || !tokenDoc) return;
  const at = tokenSpot(tokenDoc.object ?? null, tokenDoc);
  const next = { token: f.token, dx: Math.round(doc.x - at.x), dy: Math.round(doc.y - at.y), dz: Math.round(((Number(doc.elevation) || 0) - at.elevation) * 100) / 100, was: f.was };
  if (!f.legacy && next.dx === f.dx && next.dy === f.dy && next.dz === f.dz) return;
  return doc.update({ [flagField(FLAG)]: next, ...legacyClear(doc) }, { penumbraFollow: true, render: false });
}

/** Back to its place by the token (the hand move undone). */
export function snapBack(doc) {
  pending.delete(doc.id);
  const f = followOf(doc), tokenDoc = canvas.scene?.tokens?.get(f?.token);
  if (!f || !tokenDoc) return;
  placeLocally(doc, followPosition(f, tokenSpot(tokenDoc.object ?? null, tokenDoc)));
  save(doc, 0);
}

/** The token (other than `except`) under a point, if any. */
function tokenAt(x, y, except) {
  const size = canvas.dimensions?.size ?? 100;
  return [...(canvas.scene?.tokens ?? [])].find(t => {
    if (t.id === except || t.hidden && !game.user.isGM) return false;
    const w = (Number(t.width) || 1) * size, h = (Number(t.height) || 1) * size;
    return x >= t.x && x <= t.x + w && y >= t.y && y <= t.y + h;
  }) ?? null;
}

/** Where the pointer last was (screen px): the menu opens there. */
const pointer = { x: 0, y: 0 };
/** The menu: the panel kit's (set by init), so it looks like the light sheet's right-click menu. */
let menu = null;

const fmtElevation = v => `${Math.round(v * 100) / 100} ${canvas.scene?.grid?.units || ""}`.trim();

/**
 * The moved-by-hand menu: what to do with a linked light that was dragged.
 * The choices (and `null`, closed without one: cancel) are also returned for tests.
 */
export function movedItems(doc) {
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

/** The menu open for each light (a newer hand move replaces it without cancelling). */
const asking = new Map();

/** Ask what to do with a linked light dragged by hand (the menu where it was dropped). */
function askAfterMove(doc) {
  const items = movedItems(doc);
  if (!items.length) return;
  if (!menu?.open) { keepHere(doc); return; }   // no menu (shouldn't happen): keep it linked here, as before 0.29
  pending.add(doc.id);
  let chosen = false;
  const ask = {};
  asking.set(doc.id, ask);
  const wrapped = items.map(it => (it.info ? it : { ...it, action: () => { chosen = true; asking.delete(doc.id); return it.action(); } }));
  const nav = menu.open(pointer.x, pointer.y, wrapped);
  // Closed without a choice (Escape, a click elsewhere): cancel. Not when it closed for another hand move.
  const done = () => { if (!chosen && asking.get(doc.id) === ask && pending.has(doc.id)) { asking.delete(doc.id); snapBack(doc); } };
  if (!nav || typeof MutationObserver === "undefined") return;
  const watch = new MutationObserver(() => { if (!nav.isConnected) { watch.disconnect(); done(); } });
  watch.observe(nav.parentNode ?? document.body, { childList: true });
}

/** The Follow row for Light Placement (core's form-group look), after the Elevation row. */
export function addSheetRow(host, doc) {
  if (!host || !doc || !game.user.isGM) return;
  host.querySelector(".pn-follow-row")?.remove();
  if (!canFollow(doc)) return;
  const anchor = host.querySelector('input[name="elevation"]')?.closest(".form-group");
  if (!anchor) return;
  const current = followOf(doc)?.token ?? "";
  const tokens = [...(doc.parent?.tokens ?? [])].map(t => [t.id, t.name || t.id]).sort((a, b) => a[1].localeCompare(b[1]));
  if (current && !tokens.some(([id]) => id === current)) tokens.unshift([current, L("Missing")]);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const row = document.createElement("div");
  row.className = "form-group pn-follow-row";
  row.innerHTML = `<label>${L("Label")}</label>
    <div class="form-fields"><select class="pn-follow">${[["", L("None")], ...tokens].map(([v, t]) => `<option value="${esc(v)}" ${v === current ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
    <p class="hint">${L("Hint")}</p>`;
  anchor.after(row);
  const select = row.querySelector("select");
  // Not a named field: picking a token writes the link at once (unlinking keeps the light where it is).
  select.addEventListener("change", ev => {
    ev.stopPropagation();
    startFollowing(doc, select.value || null).catch(err => console.error(MODULE_ID, err));
  });
  row.addEventListener("dragover", ev => ev.preventDefault());
  row.addEventListener("drop", ev => {
    ev.preventDefault();
    let data;
    try { data = JSON.parse(ev.dataTransfer?.getData("text/plain") || "{}"); } catch { return; }
    const id = tokenIdFromDrop(data, doc.parent);
    if (!id) return;
    if (!select.querySelector(`option[value="${id}"]`)) select.insertAdjacentHTML("beforeend", `<option value="${esc(id)}">${esc(doc.parent.tokens.get(id).name ?? id)}</option>`);
    select.value = id;
    startFollowing(doc, id).catch(err => console.error(MODULE_ID, err));
  });
}

/** A token id in `scene` from drag data: a Token (uuid or id), or an Actor with exactly one token here. */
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

/** Macros: api.follow. */
export const api = {
  link: (light, token) => startFollowing(light?.document ?? light, token?.id ?? token?.document?.id ?? token),
  detach: (light, elevation) => detach(light?.document ?? light, elevation),
  of: light => followOf(light?.document ?? light)
};

/** `menu`: the panel kit's menu ({ open(x, y, items) → element }). */
export function init({ menu: m = null } = {}) {
  menu = m;
  if (typeof window !== "undefined") window.addEventListener?.("pointermove", ev => { pointer.x = ev.clientX; pointer.y = ev.clientY; }, { capture: true, passive: true });
  Hooks.on("refreshToken", followToken);
  // A token drag that ends without a move (cancelled): back to where the token really is.
  Hooks.on("destroyToken", token => {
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
  // A saved token move (also moves this client didn't animate).
  Hooks.on("updateToken", (tokenDoc, changes) => {
    if (!["x", "y", "elevation", "width", "height"].some(k => k in changes)) return;
    for (const doc of followersOf(tokenDoc.id)) if (!pending.has(doc.id)) save(doc);
  });
  Hooks.on("deleteToken", tokenDoc => {
    if (!game.user.isGM) return;
    for (const doc of followersOf(tokenDoc.id)) doc.update({ [flagField(FLAG)]: null, ...legacyClear(doc) }, { penumbraFollow: true }).catch(err => console.error(MODULE_ID, err));
  });
  // Moved while linked. Dragged on the canvas (x / y, not from the sheet): ask, once the moves stop. From the
  // sheet (elevation slider, X / Y boxes) or Q / E: keep it linked at the new offset, written once they stop.
  Hooks.on("updateAmbientLight", (doc, changes, options, userId) => {
    if (options?.penumbraFollow || options?.penumbraSnap || userId !== game.user.id || !game.user.isGM) return;
    if (!("x" in changes || "y" in changes || "elevation" in changes)) return;
    if (!followOf(doc)) return;
    const byHand = ("x" in changes || "y" in changes) && !options?.penumbraSheet;
    clearTimeout(offsetTimers.get(doc.id));
    if (byHand) { pending.add(doc.id); clearTimeout(saveTimers.get(doc.id)); if (asking.delete(doc.id)) menu?.close?.(); }
    offsetTimers.set(doc.id, setTimeout(() => {
      offsetTimers.delete(doc.id);
      if (byHand) askAfterMove(doc);
      else keepHere(doc).catch?.(err => console.error(MODULE_ID, err));
    }, OFFSET_WAIT));
  });
}
