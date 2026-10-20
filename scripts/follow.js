/**
 * Follow: a point light or a spotlight (its lamp) that moves with a token.
 *
 * flags.penumbra.follow = { token: id, dx, dy, dz }
 * - The light sits at the token's centre + (dx, dy) px, at the token's
 *   elevation + dz. Picked in the sheet (Light Placement, "Follow"), it starts
 *   on the token's centre at its current height above the token.
 * - Live on every client while the token is dragged or animates (the light's
 *   document is updated locally, not saved); the GM saves where it ends up.
 *   Quality drops meanwhile (interaction mode), like any drag.
 * - Moved by hand while following: it keeps following, at the new offset (a
 *   lantern beside a character, not on top of them).
 * - The token deleted: the light stops following and stays where it is.
 * Spotlight targets have their own Follow (spot.js): the beam tracks a token.
 */
import { MODULE_ID, flagField, lightKind, markInteracting } from "./shared.js";

const FLAG = "follow";
const L = k => game.i18n.localize(`PENUMBRA.Follow.${k}`);

/** A light's follow settings, or null. */
export function followOf(doc) {
  const f = doc?.flags?.[MODULE_ID]?.[FLAG];
  if (!f || typeof f !== "object" || !f.token) return null;
  return { token: String(f.token), dx: Number(f.dx) || 0, dy: Number(f.dy) || 0, dz: Number(f.dz) || 0 };
}

/** Kinds that can follow (a spotlight's target has its own Follow; a directional light's position barely matters). */
export const canFollow = doc => ["point", "spot"].includes(lightKind(doc));

/** A token's centre and elevation: its placeable while it moves (drag preview, animation), else its document. */
export function tokenSpot(token, tokenDoc) {
  const d = tokenDoc ?? token?.document;
  const size = canvas.dimensions?.size ?? 100;
  const w = token?.w ?? (Number(d?.width) || 1) * size, h = token?.h ?? (Number(d?.height) || 1) * size;
  const x = Number.isFinite(token?.x) ? token.x : d.x, y = Number.isFinite(token?.y) ? token.y : d.y;
  return { x: x + w / 2, y: y + h / 2, elevation: Number(d?.elevation) || 0 };
}

/** Where a following light goes for a token position. */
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
  return true;
}

const saveTimers = new Map();
const offsetTimers = new Map();
/** How long after the last hand move the new offset is written (ms). */
export const OFFSET_WAIT = 400;
/** Save a following light's position under its token (GM; debounced, so an animation ends in one write). */
function save(doc) {
  if (!game.user.isGM) return;
  clearTimeout(saveTimers.get(doc.id));
  saveTimers.set(doc.id, setTimeout(() => {
    saveTimers.delete(doc.id);
    const f = followOf(doc), tokenDoc = canvas.scene?.tokens?.get(f?.token);
    if (!f || !tokenDoc || !canvas.scene?.lights?.get(doc.id)) return;
    const p = followPosition(f, tokenSpot(null, tokenDoc));
    // Local moves already put the document there: compare with what the database has.
    doc.update(p, { penumbraFollow: true, diff: false }).catch(err => console.error(MODULE_ID, err));
  }, 150));
}

/** Tokens being dragged (a preview exists): their followers follow the preview only. */
const dragged = new Set();
/** Where each token (real or preview) was at its last refresh. */
const lastAt = new Map();

function followToken(token) {
  const id = token.document?.id;
  if (!id) return;
  const lights = followersOf(id);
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

/** Start following a token (from the sheet): on its centre, at the light's current height above it. */
export async function startFollowing(doc, tokenId) {
  if (!tokenId) return doc.update({ [flagField(FLAG)]: null });
  const tokenDoc = doc.parent?.tokens?.get(tokenId);
  if (!tokenDoc) return;
  const at = tokenSpot(tokenDoc.object ?? null, tokenDoc);
  const f = { token: tokenId, dx: 0, dy: 0, dz: Math.max(0, (Number(doc.elevation) || 0) - at.elevation) };
  return doc.update({ [flagField(FLAG)]: f, ...followPosition(f, at) }, { penumbraFollow: true });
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
  // Not a named field: picking a token writes the offsets too, at once.
  select.addEventListener("change", ev => {
    ev.stopPropagation();
    startFollowing(doc, select.value || null).catch(err => console.error(MODULE_ID, err));
  });
  row.addEventListener("dragover", ev => ev.preventDefault());
  row.addEventListener("drop", ev => {
    ev.preventDefault();
    let data;
    try { data = JSON.parse(ev.dataTransfer?.getData("text/plain") || "{}"); } catch { return; }
    const id = data?.type === "Token" ? String(data.uuid ?? data.id ?? "").split(".").pop() : null;
    if (!id || !doc.parent?.tokens?.get(id)) return;
    if (!select.querySelector(`option[value="${id}"]`)) select.insertAdjacentHTML("beforeend", `<option value="${esc(id)}">${esc(doc.parent.tokens.get(id).name ?? id)}</option>`);
    select.value = id;
    startFollowing(doc, id).catch(err => console.error(MODULE_ID, err));
  });
}

export function init() {
  Hooks.on("refreshToken", followToken);
  // A token drag that ends without a move (cancelled): back to where the token really is.
  Hooks.on("destroyToken", token => {
    if (!token.isPreview || !token.document?.id) return;
    const id = token.document.id;
    dragged.delete(id);
    lastAt.delete(`p:${id}`);
    const real = canvas.scene?.tokens?.get(id);
    if (!real) return;
    for (const doc of followersOf(id)) { placeLocally(doc, followPosition(followOf(doc), tokenSpot(real.object ?? null, real))); save(doc); }
  });
  // A saved token move (also moves this client didn't animate).
  Hooks.on("updateToken", (tokenDoc, changes) => {
    if (!["x", "y", "elevation", "width", "height"].some(k => k in changes)) return;
    for (const doc of followersOf(tokenDoc.id)) save(doc);
  });
  Hooks.on("deleteToken", tokenDoc => {
    if (!game.user.isGM) return;
    for (const doc of followersOf(tokenDoc.id)) doc.update({ [flagField(FLAG)]: null }).catch(err => console.error(MODULE_ID, err));
  });
  // Moved by hand while following: keep following at the new offset. Written once the moves stop (a slider
  // dragged on the sheet sends a stream of them; a write each made it stutter).
  Hooks.on("updateAmbientLight", (doc, changes, options, userId) => {
    if (options?.penumbraFollow || userId !== game.user.id || !game.user.isGM) return;
    if (!("x" in changes || "y" in changes || "elevation" in changes)) return;
    if (!followOf(doc)) return;
    clearTimeout(offsetTimers.get(doc.id));
    offsetTimers.set(doc.id, setTimeout(() => {
      offsetTimers.delete(doc.id);
      const f = followOf(doc), tokenDoc = canvas.scene?.tokens?.get(f?.token);
      if (!f || !tokenDoc) return;
      const at = tokenSpot(tokenDoc.object ?? null, tokenDoc);
      const next = { ...f, dx: Math.round(doc.x - at.x), dy: Math.round(doc.y - at.y), dz: Math.round(((Number(doc.elevation) || 0) - at.elevation) * 100) / 100 };
      if (next.dx === f.dx && next.dy === f.dy && next.dz === f.dz) return;
      doc.update({ [flagField(FLAG)]: next }, { penumbraFollow: true, render: false }).catch(err => console.error(MODULE_ID, err));
    }, OFFSET_WAIT));
  });
}
