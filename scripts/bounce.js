/**
 * Penumbra – Bounce: where light lands in an area bounded by walls, the rest
 * of that area is lifted a little.
 *
 * For each light with Bounce on, on the level being viewed (the maths is in
 * bounce-simple.js):
 * - where it lands: a directional light's parallel lit area, with lower walls
 *   (Soft Shadows' wall bounds: Wall Profile, the default wall height) each
 *   casting a band height ÷ tan(altitude) long; other lights' own lit area;
 * - each area it reaches gets an even lift, more the more of the area it
 *   lands on, in the light's colour, fading with distance by Spread;
 * - an open door lets some of the lift glow into the area behind it.
 * Drawn as one mesh in Foundry's illumination layer. Tokens in lifted shade
 * count as lit (testInsideLight) unless the light's Dim light box is off.
 * Planned again (throttled) when a light re-initializes (moves, orbits, is
 * dragged, sheet edits), walls move or the canvas is drawn; lifts ease
 * between plans.
 *
 * Settings: bounce.enabled (world master toggle, on by default), bounce.debug
 * (client: log).
 */

import { MODULE_ID, makeLogger, readFlag, flagField, wrapPath, lightKind, softHooks, quality, debugOn, isLookOnly, previewedSetting, liveSwitch, lightBlend, makeCompanion, placeCompanion, brightnessScale, pxPerUnit, spanCover, errorOnce, destroyOnce } from "./shared.js";
import * as geo from "./core/bounce-geometry.js";
import { parallelLitPolygon } from "./core/directional-geometry.js";
import { goboTint } from "./gobo.js";
import { airColor } from "./volumes.js";
import { floorOf } from "./compat/wall-profile.js";
import { strengthCurve, spreadCurve, DEFAULT_SPREAD, SIMPLE, REACH, simpleAreas, planByCells, litCells, areaCells, withinMap, tintLift, simpleLift, simpleBuffers, SEE_GROW, simpleGrid, nearness, nearAtlas, doorOpenness, doorGlows, easeLifts, SIMPLE_VERT, SIMPLE_FRAG, SIMPLE_SEE_FRAG } from "./bounce-simple.js";

const FEATURE = "bounce";
const FLAG_KEY = "bounce";
const S = k => `${FEATURE}.${k}`;
const L = k => game.i18n.localize(`PENUMBRA.Bounce.${k}`);

/**
 * Rebuild at most this often (ms): moving lights ask many times a second.
 * Follows the Quality setting (400 ms at Lowest to 70 ms at Highest). An
 * orbiting directional light only every orbitBounceMs (1–4 s): its patches
 * creep, and the bounce catches up in steps.
 */
const throttle = () => quality().bounceMs;
const orbitThrottle = () => quality().orbitBounceMs ?? 2000;
const isOrbiting = doc => { const o = doc?.flags?.[MODULE_ID]?.directional?.orbit; return !!o && o !== "off"; };

let active = false;
let debug = false;
const { log } = makeLogger("bounce", () => debug);

export const isActive = () => active;

/*
 * Settings, three levels (each fills in what the one above leaves blank):
 * - world (module settings): the look (Strength, Spread) and which kinds of light bounce (directional, spotlights,
 *   point lights, token lights);
 * - scene (flags.penumbra.bounce on the Scene, from its config sheet): any
 *   of the same, blank = the world's;
 * - light (flags.penumbra.bounce on the light): mode "default" (as its kind
 *   does in this scene) / "on" / "off", and its own look (each blank: the scene's / world's).
 */
const LOOK = ["strength", "spread"];
const KINDS = { directional: "directional", spot: "spot", point: "point", token: "tokens" };
// The settings window's unsaved value first (live preview).
const worldGet = k => previewedSetting(S(k));
const sceneBounce = () => canvas?.scene?.flags?.[MODULE_ID]?.[FLAG_KEY] ?? {};
const given = v => v !== null && v !== undefined && v !== "";

/** The look for this scene: the world's, with the scene's values over it. */
export function sceneLook() {
  const out = { ...geo.DEFAULTS }, sc = sceneBounce();
  for (const k of LOOK) {
    const w = Number(worldGet(k));
    if (Number.isFinite(w)) out[k] = w;
    if (given(sc[k]) && Number.isFinite(Number(sc[k]))) out[k] = Number(sc[k]);
  }
  return out;
}

/** Does this kind of light ("directional", "spot", "point", "token") bounce in this scene, by default? */
function kindBounces(kind) {
  const key = KINDS[kind];
  if (!key) return false;
  const sc = sceneBounce()[key];
  if (sc === true || sc === "on") return true;
  if (sc === false || sc === "off") return false;
  return !!worldGet(key);
}

/** A light's own bounce mode: "default" | "on" | "off" (an old `on` checkbox counts as on / off). */
function modeOf(own) {
  if (["on", "off", "default"].includes(own?.mode)) return own.mode;
  if (own?.on === true) return "on";
  if (own?.on === false) return "off";
  return "default";
}

/** A light's bounce config, resolved: { on, mode, override, dim, strength, spread }. */
export function bounceFlags(doc) {
  const own = readFlag(doc, FLAG_KEY) ?? {};
  const out = sceneLook();
  const mode = modeOf(own);
  const k = lightKind(doc);
  out.mode = mode;
  // A light's own look applies whenever given (blank: the scene's / world's). Before 0.24.0 a Customize box
  // had to be ticked; a light that had it unticked keeps ignoring the values it had saved then.
  out.override = !(own.override === false || own.override === "false");
  // Counts as dim light (game rules: vision, stealth): on unless switched off.
  out.dim = own.dim !== false;
  out.on = mode === "on" || (mode === "default" && kindBounces(k === "target" ? null : k));
  if (out.override) for (const key of LOOK) if (given(own[key]) && Number.isFinite(Number(own[key]))) out[key] = Number(own[key]);
  return out;
}

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

export function registerSettings() {
  game.settings.register(MODULE_ID, S("enabled"), {
    name: "PENUMBRA.Bounce.Feature.Name",
    hint: "PENUMBRA.Bounce.Feature.Hint",
    scope: "world", config: true, type: Boolean, default: true, requiresReload: true
  });
  for (const [k, def] of [["directional", true], ["spot", true], ["point", true]]) {
    game.settings.register(MODULE_ID, S(k), {
      name: `PENUMBRA.Bounce.Kinds.${k}.Name`, hint: `PENUMBRA.Bounce.Kinds.${k}.Hint`,
      scope: "world", config: true, type: Boolean, default: def,
      onChange: () => { if (active) schedule(); }
    });
  }
  game.settings.register(MODULE_ID, S("tokens"), {
    name: "PENUMBRA.Bounce.Tokens.Name",
    hint: "PENUMBRA.Bounce.Tokens.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => { if (active) schedule(); }
  });
  const range = (k, def, max, step) => game.settings.register(MODULE_ID, S(k), {
    name: `PENUMBRA.Bounce.Default${k[0].toUpperCase()}${k.slice(1)}.Name`,
    hint: `PENUMBRA.Bounce.Default${k[0].toUpperCase()}${k.slice(1)}.Hint`,
    scope: "world", config: true, type: Number, default: def, range: { min: 0, max, step },
    onChange: () => { if (active) schedule(); }
  });
  range("strength", geo.DEFAULTS.strength, 1, 0.01);
  range("spread", DEFAULT_SPREAD, 1, 0.01);
  // 0.53.7: Strength and Spread moved to 0–1 (0.53.5) with new defaults (0.5): a world's saved values from before
  // (0.6 and 1) are set to the new defaults once, by the GM.
  game.settings.register(MODULE_ID, S("sliders"), { scope: "world", config: false, type: Number, default: 0 });
  Hooks.once("ready", async () => {
    try {
      if (!game.user?.isGM || game.settings.get(MODULE_ID, S("sliders")) >= 1) return;
      await game.settings.set(MODULE_ID, S("strength"), geo.DEFAULTS.strength);
      await game.settings.set(MODULE_ID, S("spread"), DEFAULT_SPREAD);
      await game.settings.set(MODULE_ID, S("sliders"), 1);
    } catch (err) { console.error(`${MODULE_ID} | bounce | couldn't reset the Strength / Spread defaults`, err); }
  });
}

/* -------------------------------------------- */
/*  Scheduling                                  */
/* -------------------------------------------- */

const state = { timer: null, timerGap: 0, last: 0, movingUntil: 0, settleTimer: null };

/*
 * Walls moving, whatever moves them (a door module, animated walls, a macro,
 * wall edits): planned again as they move (throttled), the lifts easing
 * between plans. Two signals, both generic: wall documents changing (hooks),
 * and Soft Shadows noticing an edge that moved or appeared (any module that
 * changes edges in place).
 */
const WALLS_SETTLE_MS = 300;
function wallsMoving() {
  state.movingUntil = performance.now() + WALLS_SETTLE_MS;
  schedule();
}
/** How long until the walls count as still (0: still now). */
function wallsBusyFor(now = performance.now()) {
  const moved = softHooks.edgesMovedAt?.() ?? -Infinity;
  return Math.max(0, state.movingUntil - now, moved + WALLS_SETTLE_MS - now);
}
/** Plan again once the walls have settled. */
function waitForWalls() {
  if (state.settleTimer) return;
  state.settleTimer = setTimeout(() => {
    state.settleTimer = null;
    if (wallsBusyFor() > 0) { waitForWalls(); return; }
    state.movingUntil = 0;
    schedule();
  }, Math.max(16, wallsBusyFor()) + 20);
}

/**
 * 0.53.7: a light's Bounce look changed on its sheet (Strength, Spread, Colour, Dim light): planned at once and shown
 * at once (no wait, no glide), nothing else rebuilt. Returns false when Bounce isn't running.
 */
export function lookChanged() {
  if (!active) return false;
  simpleState.instant = true;
  schedule(0);
  return true;
}

function schedule(gap = throttle()) {
  if (!active) return;
  if (state.timer) {
    // A faster request wins (a light moved while an orbit step waits).
    if (gap >= state.timerGap) return;
    clearTimeout(state.timer);
    state.timer = null;
  }
  const wait = Math.max(0, gap - (Date.now() - state.last));
  state.timerGap = gap;
  state.timer = setTimeout(() => {
    state.timer = null;
    state.last = Date.now();
    try { rebuild(); } catch (err) { console.error(`${MODULE_ID} | bounce | failed to plan the bounce`, err); }
  }, wait);
}

function colorOf(doc) {
  const c = doc?.config?.color ?? doc?.light?.color;
  if (c === null || c === undefined || c === "") return [1, 1, 1];
  const n = typeof c === "number" ? c : typeof c === "string" ? Number.parseInt(c.replace("#", ""), 16) : Number(c);
  if (!Number.isFinite(n)) return [1, 1, 1];
  // As the light shows it (0.50.27): Color Intensity tints it (0: white light; 0.5 and up: the full colour), as Volumetrics.
  return airColor([(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255], Number(doc?.config?.alpha ?? doc?.light?.alpha ?? 0.5));
}

/** The Wall document behind an edge (v14 wall edges: id "wall.<id>", often no `object`), or null. */
function edgeWallDoc(edge) {
  const direct = edge?.object?.document;
  if (direct) return direct;
  const raw = typeof edge?.id === "string" ? edge.id : "";
  const id = raw.startsWith("wall.") ? raw.slice(5) : raw;
  return (id && (canvas.scene?.walls?.get?.(id) ?? canvas.walls?.get?.(id)?.document)) || null;
}

/**
 * An open door's own edge (0.51.5): v14 keeps it, with its senses, and its sweeps skip it because the door is
 * open; Bounce counted it as a shut wall (no light through any open door, no door glows). Slow Doors' doorway
 * edges (edge.heightBounds) are never skipped: they're the parts still in the way while it moves.
 */
export function isOpenDoorEdge(edge) {
  if (edge?.heightBounds && typeof edge.heightBounds === "object") return false;
  const doc = edgeWallDoc(edge);
  const OPEN = CONST.WALL_DOOR_STATES?.OPEN ?? 1;
  return !!doc && Number(doc.door) > 0 && Number(doc.ds) === OPEN;
}

/**
 * The level's walls that stop light, as segments with their bottom and top elevations. Boundaries, darkness
 * edges and open doors are left out.
 */
function lightWalls(floorElev) {
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES;
  const NONE = S.NONE ?? 0, DISTANCE = S.DISTANCE ?? 40;
  const light = [];
  for (const edge of canvas.edges?.values?.() ?? []) {
    if (!edge?.a || !edge?.b || /bound|darkness/i.test(edge.type ?? "")) continue;
    if (isOpenDoorEdge(edge)) continue;
    const l = edge.light ?? NONE;
    if (l === NONE || l === DISTANCE) continue;
    let b = { bottom: -Infinity, top: Infinity };
    try { b = softHooks.wallBounds?.(edge, floorElev) ?? b; }
    catch (err) { errorOnce("bounce.wallBounds", "bounce | a wall's heights failed; bounce light counts it as full height", err); }
    light.push({ ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y, bottom: b.bottom, top: b.top });
  }
  return light;
}

/**
 * The lights that bounce, on the level being viewed, as emitters:
 * { key, kind, doc, source, light } (kind "directional" | "spot" | "point" | "token").
 * - Ambient lights with Bounce on (their own flag): directional ones (their
 *   parallel lit area), spotlights (their pool), point lights.
 * - Token lights, when the world's "Token lights bounce" is on.
 * A dragged light counts as its copy (core hides the light itself meanwhile).
 */
/**
 * The lights with a Shadow Tint (0.52.0), on the level being viewed, as emitters { key, kind, doc, source, light,
 * tint }: any light (Bounce on or off for it), its preview winning, as emitters().
 */
function tintEmitters() {
  if (typeof softHooks.shadowTintOf !== "function") return [];
  const byKey = new Map();
  for (const source of canvas.effects?.lightSources?.values?.() ?? []) {
    if (!source) continue;
    if (source.isGlobal || /global/i.test(source.constructor?.name ?? "")) continue;
    const light = source.object, doc = light?.document;
    if (!doc) continue;
    const key = `${doc.documentName}.${doc.id}`;
    if (!byKey.has(key) || light.isPreview) byKey.set(key, { key, doc, source, light });
  }
  const out = [];
  for (const e of byKey.values()) {
    const { doc, source, light } = e;
    if (source.active === false || source.data?.disabled || doc.hidden) continue;
    const t = tintLift(softHooks.shadowTintOf(source));
    if (!t) continue;
    const kind = doc.documentName === "Token" ? "token" : lightKind(doc);
    if (kind === "target" || (kind === "directional" && !light._penumbraDir)) continue;
    out.push({ ...e, kind, tint: t });
  }
  return out;
}

function emitters() {
  const tokens = kindBounces("token");
  // One source per light: its preview (a drag, the sheet's live preview) wins, even when the preview says off.
  const byKey = new Map();
  for (const source of canvas.effects?.lightSources?.values?.() ?? []) {
    if (!source) continue;
    if (source.isGlobal || /global/i.test(source.constructor?.name ?? "")) continue;
    const light = source.object, doc = light?.document;
    if (!doc) continue;
    const key = `${doc.documentName}.${doc.id}`;
    if (!byKey.has(key) || light.isPreview) byKey.set(key, { key, doc, source, light });
  }
  const out = [];
  for (const e of byKey.values()) {
    const { doc, source, light } = e;
    if (source.active === false || source.data?.disabled) continue;
    let kind = null;
    if (doc.documentName === "Token") kind = tokens && !doc.hidden ? "token" : null;
    else if (doc.documentName === "AmbientLight" && !doc.hidden && bounceFlags(doc).on) {
      const k = lightKind(doc);
      kind = k === "directional" ? (light._penumbraDir ? "directional" : null) : k === "spot" ? "spot" : k === "point" ? "point" : null;
    }
    if (kind) out.push({ ...e, kind });
  }
  return out;
}

/** A short signature of a flat polygon (rounded to half a pixel). */
function polySig(p) {
  if (!p?.length) return "0";
  let h1 = p.length, h2 = 7;
  for (let i = 0; i < p.length; i++) { const v = Math.round(p[i] * 2); h1 = (h1 * 31 + v) | 0; h2 = (h2 * 131 + v + i) % 2147483647; }
  return `${p.length}:${(h1 >>> 0).toString(36)}:${h2.toString(36)}`;
}
const segInBox = (s, [x0, y0, x1, y1], pad) => Math.max(s.ax, s.bx) >= x0 - pad && Math.min(s.ax, s.bx) <= x1 + pad && Math.max(s.ay, s.by) >= y0 - pad && Math.min(s.ay, s.by) <= y1 + pad;

/** A light's Brightness (Foundry's Luminosity) as a bounce factor: 0 → none, 0.5 (the default) → 1, 1 → 2. */
export function brightnessGain(doc) {
  const lum = Number(doc?.config?.luminosity ?? doc?.light?.luminosity ?? 0.5);
  if (!Number.isFinite(lum)) return brightnessScale(0.5);
  // On Brightness at 0.5's curve too (0.50.11): a light shown dimmer bounces as much less. Without it the fill
  // outshone the light it came from (Brightness at 0.5 below 1), and a mural's light under it was lost.
  return Math.min(2, Math.max(0, lum / 0.5)) * brightnessScale(lum);
}

/** The viewed level's floor (compat/wall-profile.js floorOf). */
const levelBottom = () => floorOf(canvas.level ?? null);

/** The canvas ticker that tick runs on, from canvasReady to teardown. */
const ticker = { on: null, remove() { this.on?.remove(tick); this.on = null; } };

/** Where a directional light lands, every wall's height counted (geo.directionalLitArea), kept while nothing changes. */
const dirLitCache = new Map();
function directionalLit(e, { stale = false } = {}) {
  const dir = e.light?._penumbraDir, rect = canvas.dimensions?.sceneRect;
  if (!dir || !rect) return null;
  const floorElev = levelBottom();
  const segs = lightWalls(floorElev);
  const altitude = Number(dir.altitude) || 45;
  let h = 0;
  for (const s of segs) h = (h * 31 + s.ax * 7 + s.ay * 13 + s.bx * 17 + s.by * 19 + (Number.isFinite(s.bottom) ? s.bottom : -1) * 23 + (Number.isFinite(s.top) ? s.top : -2) * 29) % 1e9;
  const key = `${dir.toLight}|${altitude}|${floorElev}|${segs.length}|${h}`;
  const hit = dirLitCache.get(e.key ?? e.source?.sourceId);
  if (hit?.key === key) return hit.polys;
  // Walls still moving (0.51.9): the last one meanwhile (with thousands of walls this takes a fifth of a
  // second), worked out again once they settle, as long as the light itself hasn't turned.
  if (stale && hit?.polys && hit.ms > 40 && hit.dir === `${dir.toLight}|${altitude}`) { waitForWalls(); return hit.polys; }
  let polys = null;
  const tLit = performance.now();
  try {
    polys = geo.directionalLitArea({ rect, toLight: dir.toLight, altitude, floor: floorElev, pxPerUnit: pxPerUnit(), segments: segs, parallelLit: parallelLitPolygon, Clipper: globalThis.ClipperLib })
      .filter(p => p?.length >= 6);
  } catch (err) { console.warn(`${MODULE_ID} | bounce | directional lit area failed`, err); polys = null; }
  if (dirLitCache.size > 16) dirLitCache.clear();
  dirLitCache.set(e.key ?? e.source?.sourceId, { key, polys, dir: `${dir.toLight}|${altitude}`, ms: performance.now() - tLit });
  return polys;
}

const colorRGB = c => (Array.isArray(c?.rgb) ? c.rgb : typeof c === "number" ? [(c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255] : null);

/** Each frame: keep the mesh in Foundry's containers and ease the lifts. */
function tick() {
  if (!active || !canvas?.ready) return;
  placeSimple();
  simpleTick();
}

function rebuild() {
  if (!canvas?.ready || !canvas.lighting) return;
  // Switched off (live once started: no reload).
  if (worldGet("enabled") === false) { resetSimple(); return; }
  try { rebuildSimple(); } catch (err) { console.error(`${MODULE_ID} | bounce | failed to plan the bounce`, err); }
}

const num = (v, d) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));

/* -------------------------------------------- */
/*  Sheet sections                              */
/* -------------------------------------------- */

/**
 * The Bounce section of a light's sheet: Bounce (default for its kind in this
 * scene / on / off), Dim light, and the look (Strength, Spread), each blank =
 * the scene's / world's (shown as the placeholder). Fields named after the
 * flags: live, previewed, reverted like the rest.
 */
export function buildSheetSection(doc, ui) {
  const f = bounceFlags(doc);
  const own = readFlag(doc, FLAG_KEY) ?? {};
  const look = sceneLook();
  const name = k => flagField(`${FLAG_KEY}.${k}`);
  const kind = lightKind(doc);
  const byDefault = kindBounces(kind) ? L("ModeDefaultOn") : L("ModeDefaultOff");
  // Blank: the scene's / world's look (its value greyed). Values saved under an unticked Customize (before
  // 0.24.0) show blank; the hidden override field clears that state on the next save.
  const ownVal = k => (f.override && given(own[k]) ? own[k] : "");
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-bounce";
  fieldset.dataset.pnKey = "pn:bounce";
  fieldset.innerHTML = `<legend><i class="fa-solid fa-sun pn-icon"></i>${L("Section")}</legend>
    <input type="hidden" name="${name("override")}" value="true">
    <div class="pn-grid">
      ${ui.row(L("On"), L("OnHint"), ui.select(name("mode"), f.mode, [["default", byDefault], ["on", L("ModeOn")], ["off", L("ModeOff")]]))}
      ${ui.row(L("Dim"), L("DimHint"), `<input type="checkbox" name="${name("dim")}" ${f.dim ? "checked" : ""}>`, { cls: "pn-bounce-dim" })}
      ${ui.row(L("Strength"), L("StrengthHint"), ui.range(name("strength"), ownVal("strength"), 0, 1, 0.01, "", { placeholder: look.strength }), { cls: "pn-bounce-look" })}
      ${ui.row(L("Spread"), L("SpreadHint"), ui.range(name("spread"), ownVal("spread"), 0, 1, 0.01, "", { placeholder: look.spread ?? DEFAULT_SPREAD }), { cls: "pn-bounce-look" })}
    </div>`;
  const mode = fieldset.querySelector(`[name="${name("mode")}"]`);
  const sync = () => {
    const on = mode.value === "on" || (mode.value === "default" && kindBounces(kind));
    for (const r of fieldset.querySelectorAll(".pn-bounce-dim, .pn-bounce-look")) r.classList.toggle("pn-na", !on);
  };
  mode.addEventListener("change", sync);
  sync();
  return fieldset;
}

/** The Bounce part of a scene's config sheet: which kinds bounce here, and the look, each blank = the world's. */
export function buildSceneSection(scene, ui) {
  const sc = scene?.flags?.[MODULE_ID]?.[FLAG_KEY] ?? {};
  const name = k => flagField(`${FLAG_KEY}.${k}`);
  const world = k => worldGet(k);
  const triState = (key, label, hint) => {
    const v = sc[key] === true || sc[key] === "on" ? "on" : sc[key] === false || sc[key] === "off" ? "off" : "";
    const w = world(key) ? L("ModeOn") : L("ModeOff");
    return ui.row(label, hint, ui.select(name(key), v, [["", `${L("SceneWorld")} (${w})`], ["on", L("ModeOn")], ["off", L("ModeOff")]]));
  };
  const look = (key, label, hint, max, step) => ui.row(label, hint, ui.number(name(key), given(sc[key]) ? sc[key] : "", { min: 0, max, step, placeholder: world(key) }));
  const box = document.createElement("div");
  box.className = "pn-grid pn-scene-bounce";
  box.innerHTML = `
    ${triState("directional", L("Kinds.directional.Name"), L("SceneKindHint"))}
    ${triState("spot", L("Kinds.spot.Name"), L("SceneKindHint"))}
    ${triState("point", L("Kinds.point.Name"), L("SceneKindHint"))}
    ${triState("tokens", L("Tokens.Name"), L("SceneKindHint"))}
    ${look("strength", L("Strength"), L("SceneLookHint"), 2, 0.05)}
    ${look("spread", L("Spread"), L("SceneLookHint"), 3, 0.05)}
`;
  return box;
}

/* -------------------------------------------- */
/*  Lifecycle                                   */
/* -------------------------------------------- */

export function init() {
  // Tokens in lifted shade count as lit: Foundry asks this for each token it may show.
  wrapPath("foundry.canvas.groups.EffectsCanvasGroup.prototype.testInsideLight", function (wrapped, point, ...rest) {
    const lit = wrapped(point, ...rest);
    if (lit || !active || !point) return lit;
    try { return simpleLitAt(point.x, point.y); }
    catch (err) { errorOnce("bounce.simpleLitAt", "Bounce couldn't say whether a token stands in its light; Foundry's answer stands", err); return lit; }
  }, path => console.warn(`${MODULE_ID} | bounce | ${path} not found: tokens in bounce light aren't revealed`));
  debug = debugOn();
  Hooks.on("penumbraDebug", v => { debug = v; });
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  // A light re-initialized (moved, orbiting, dragged, edited): plan again (throttled).
  wrapPath(`${P}.initializeLightSource`, function (wrapped, ...args) {
    const out = wrapped(...args);
    const doc = this.document;
    // A light sheet slider that changes only the light's look (grading, colour…): the save replans, once.
    if (isLookOnly()) return out;
    if (lightKind(doc) === "directional" && isOrbiting(doc) && !this.isPreview) schedule(orbitThrottle());
    else if (lightKind(doc) === "directional" || bounceFlags(doc).on) schedule();
    // Shadow Tint: a tinted light (or one that was) plans again.
    else if (softHooks.shadowTintOf?.(this.lightSource) || simpleState.tintLights?.has(`AmbientLight.${doc.id}`)) schedule();
    return out;
  }, path => console.error(`${MODULE_ID} | bounce | can't patch ${path}: not found`));
  Hooks.on("canvasReady", () => schedule());
  Hooks.on("canvasTearDown", () => { ticker.remove(); clearTimeout(state.timer); state.timer = null; clearTimeout(state.settleTimer); state.settleTimer = null; state.movingUntil = 0; resetSimple(); simpleState.areas = null; simpleState.grid = null; });
  // On the canvas's own ticker, just before it draws (LOW + 1: after Foundry's perception updates, before the
  // render at LOW), so a frame never shows the lifts a step behind.
  Hooks.on("canvasReady", () => {
    ticker.remove();
    ticker.on = canvas?.app?.ticker ?? globalThis.PIXI?.Ticker?.shared ?? null;
    ticker.on?.add?.(tick, null, (globalThis.PIXI?.UPDATE_PRIORITY?.LOW ?? -25) + 1);
  });
  // Foundry empties the illumination layer's container each time it refreshes lighting (any light moved,
  // switched, edited) and puts its lights back: the mesh goes straight back in, or that frame was
  // drawn without the bounce (a flicker everywhere it shows; twice for a light switched off and on).
  Hooks.on("lightingRefresh", () => placeSimple());
  // The seeing mesh: back into Foundry's vision whenever it's rebuilt (a new canvas draws a new one).
  Hooks.on("sightRefresh", () => placeSee());
  for (const h of ["createWall", "updateWall", "deleteWall"]) Hooks.on(h, () => wallsMoving());
  // Slow Doors (with its hook): a door's edges change while it slides.
  Hooks.on("slowDoors.edgesChanged", () => wallsMoving());
  for (const h of ["createAmbientLight", "deleteAmbientLight"]) Hooks.on(h, () => schedule());
  Hooks.on("destroyAmbientLight", light => { if (light?.isPreview) schedule(); });
  Hooks.on("updateAmbientLight", (doc, changes) => {
    // Gobo settings that don't change its colour (size, spin, drift, blur…): nothing to replan.
    const flat = foundry.utils.flattenObject?.(changes) ?? changes;
    const keys = Object.keys(flat).filter(k => k !== "_id");
    const goboKey = `flags.${MODULE_ID}.gobo.`;
    if (keys.length && keys.every(k => k.startsWith(goboKey) && !["image", "path", "strength"].includes(k.slice(goboKey.length)))) return;
    if (lightKind(doc) === "directional" || bounceFlags(doc).on || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`) || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.shadows`)) schedule();
  });
  // Token lights: they move with their token (when the world's "Token lights bounce" is on).
  const tokenLit = t => { const l = t?.document?.light; return !!l && ((Number(l.dim) || 0) > 0 || (Number(l.bright) || 0) > 0); };
  const tokensOn = () => kindBounces("token");
  const tokenTinted = t => !!softHooks.shadowTintOf?.(t?.light ?? t?.lightSource ?? { object: t }) || simpleState.tintLights?.has(`Token.${t?.document?.id}`);
  Hooks.on("refreshToken", (token, flags) => {
    if ((!tokensOn() || !tokenLit(token)) && !tokenTinted(token)) return;
    if (!flags || flags.refreshPosition || flags.refreshElevation || flags.refreshState) schedule();
  });
  Hooks.on("updateToken", (doc, changes) => { if ((tokensOn() && doc.light) || foundry.utils.hasProperty(changes ?? {}, `flags.${MODULE_ID}.shadows`) || tokenTinted(doc.object)) schedule(); });
  for (const h of ["createToken", "deleteToken"]) Hooks.on(h, () => { if (tokensOn()) schedule(); });
  // The scene's own bounce settings (its config sheet).
  Hooks.on("updateScene", (scene, changes) => {
    if (scene === canvas?.scene && foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)) schedule();
  });
  // Brightness at 0.5 scales every light's bounce (brightnessGain): planned again, saved or previewed.
  const brightnessKey = key => /general\.brightnessAt$/.test(String(key ?? ""));
  Hooks.on("updateSetting", setting => { if (active && brightnessKey(setting?.key)) schedule(0); });
  Hooks.on("clientSettingChanged", key => { if (active && brightnessKey(key)) schedule(0); });
  // Live: the settings window's unsaved values, and the world switch without a reload.
  Hooks.on("penumbraSettingsPreview", key => { if (!key || key.startsWith(`${FEATURE}.`)) schedule(0); });
  liveSwitch(FEATURE, () => schedule(0));
  active = true;
}

export function ready() {
  return {
    /** Plan again now (normally automatic). */
    refresh: () => { clearTimeout(state.timer); state.timer = null; rebuild(); },
    /** What was planned: the areas, the doors, each light's lifts and the timings. */
    diagnose: () => {
      const report = {
        updateMs: throttle(),
        simple: { areas: simpleState.areas?.length ?? null, grid: simpleState.grid ? [simpleState.grid.w, simpleState.grid.h] : null, doors: simpleState.doors ?? [], lifts: simpleState.entries.map(e => ({ light: e.light, lift: +e.lift.toFixed(3), share: +e.share.toFixed(3), squares: Math.round(e.squares) })), lastMs: +simpleState.ms.toFixed(1), timing: simpleState.timing ?? null, drawn: !!simpleState.mesh?.parent, seen: !!simpleState.see?.parent, walls: simpleState.wallStats ?? null }
      };
      // One line to copy (the object view collapses in the console).
      console.log(`${MODULE_ID} | bounce | diagnose ${JSON.stringify(report)}`);
      return report;
    },
    _test: { colorOf, state }
  };
}

/* -------------------------------------------- */
/*  Planning and drawing                        */
/* -------------------------------------------- */

const simpleState = { areas: null, grid: null, key: null, entries: [], shown: new Map(), mesh: null, companion: null, see: null, nearMaps: new Map(), nearTex: null, nearRect: new Float32Array([0, 0, 1, 1]), nearSize: new Float32Array([1, 1]), nearAtlas: new Float32Array([1, 1, 1]), ranges: [], order: [], lastTick: 0, easing: false, ms: 0 };

/**
 * The walls areas are cut at (0.51.2): the level's walls as laid out, not where a door's panel is mid-swing, so
 * areas stay put while a door moves. Edges of plain walls (not doors) that stop light or movement, and every
 * doorway (open or shut) from the scene's door walls. Other modules' extra edges don't count.
 */
function areaWalls() {
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES;
  const NONE = S.NONE ?? 0;
  const byId = new Map();
  for (const w of canvas.scene?.walls ?? []) if (w?.id) byId.set(w.id, w);
  const doors = [];
  for (const w of byId.values()) {
    if (!(Number(w.door) > 0) || !Array.isArray(w.c) || w.c.length < 4) continue;
    doors.push({ id: w.id, ax: w.c[0], ay: w.c[1], bx: w.c[2], by: w.c[3] });
  }
  // An edge no wall document claims, lying along a doorway or hinged at one of its ends no longer than it: a
  // door module's panel (it mustn't cut areas, or they'd change as the door moves).
  const doorLike = e => doors.some(d => {
    const len = Math.hypot(d.bx - d.ax, d.by - d.ay);
    if (doorOpenness(d, [e]) < 0.999) return true;
    const elen = Math.hypot(e.bx - e.ax, e.by - e.ay);
    if (elen > len + 3) return false;
    const near = (x, y, px, py) => Math.hypot(x - px, y - py) <= 3;
    return near(e.ax, e.ay, d.ax, d.ay) || near(e.ax, e.ay, d.bx, d.by) || near(e.bx, e.by, d.ax, d.ay) || near(e.bx, e.by, d.bx, d.by);
  });
  const out = [], stats = { documents: 0, other: 0, doorPanels: 0 };
  for (const edge of canvas.edges?.values?.() ?? []) {
    if (!edge?.a || !edge?.b || /bound|darkness/i.test(edge.type ?? "")) continue;
    if ((edge.move ?? NONE) === NONE && (edge.light ?? NONE) === NONE && !(edge.object?.document ?? byId.get(edge.id))) continue;
    const seg = { ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y };
    const doc = edge.object?.document ?? byId.get(edge.id) ?? byId.get(String(edge.id ?? "").split(".").pop()) ?? null;
    if (doc) {
      if (Number(doc.door) > 0) continue;
      stats.documents++;
    } else {
      if (doorLike(seg)) { stats.doorPanels++; continue; }
      stats.other++;
    }
    out.push(seg);
  }
  for (const d of doors) out.push({ ax: d.ax, ay: d.ay, bx: d.bx, by: d.by });
  return { walls: out, doors, stats };
}

/** Plan every bouncing light's lifts (and door glows); they ease to their new values (simpleTick). */
function rebuildSimple() {
  const Clipper = globalThis.ClipperLib;
  const list = Clipper ? emitters() : [];
  const tinted = Clipper ? tintEmitters() : [];
  const t0 = performance.now();
  simpleState.tintLights = new Set(tinted.map(e => e.key));
  if (!list.length && !tinted.length) { setTargets([]); simpleState.ms = 0; return; }
  const g = canvas.dimensions.size, rect = canvas.dimensions.sceneRect, floorElev = levelBottom();
  const aw = areaWalls();
  const key = `${canvas.scene?.id}|${canvas.level?.id ?? ""}|${rect.width}x${rect.height}|${polySig(aw.walls.flatMap(w => [w.ax, w.ay, w.bx, w.by]))}`;
  if (!simpleState.areas || simpleState.key !== key) {
    simpleState.areas = simpleAreas({ rect, walls: aw.walls, Clipper });
    simpleState.grid = simpleGrid({ rect, walls: aw.walls, g });
    simpleState.ids = areaCells(simpleState.grid, simpleState.areas);
    simpleState.key = key;
    simpleState.wallStats = { ...aw.stats, doors: aw.doors.length };
  }
  const areas = simpleState.areas, areaIndex = new Map(areas.map((a, i) => [a, i]));
  // Where light lands: the walls as they are now (a door's panels included).
  const walls = lightWalls(floorElev);
  const ppu = g / (Number(canvas.dimensions.distance) || 5);
  const entries = [];
  const tm = { areas: performance.now() - t0, lit: 0, plan: 0, near: 0 };
  for (const e of list) {
    try {
      const cfg = e.kind === "token" ? sceneLook() : bounceFlags(e.doc);
      const strength = strengthCurve(num(cfg.strength, geo.DEFAULTS.strength));
      const gain = brightnessGain(e.doc);
      if (!(strength > 0 && gain > 0)) continue;
      const tint = goboTint(e.doc);
      const color = colorOf(e.doc).map((v, i) => v * tint[i]);
      let lit, circle = null, own = [0, 0, 0, 0];
      let tk = performance.now();
      if (e.kind === "directional") {
        // Kept while the light and walls stay the same, so a moving lamp doesn't replan it every frame.
        lit = directionalLit(e, { stale: wallsBusyFor() > 0 }) ?? [];
      } else {
        const hard = softHooks.hardShapeOf?.(e.source) ?? e.source.shape?.points;
        if (!(hard?.length >= 6)) continue;
        lit = [[...hard]];
        const d = e.source.data ?? {};
        const r = Math.max(Number(d.dim) || 0, Number(d.bright) || 0, Number(d.radius) || 0);
        if (!(r > 0)) continue;
        circle = { x: d.x, y: d.y, r };
        // A lamp (not a spotlight: its pool isn't round it): its bright and dim zones, for the cap (0.53.4).
        if (lightKind(e.doc) !== "spot") own = [d.x, d.y, Number(d.bright) || 0, r];
      }
      const litC = litCells(simpleState.grid, lit);
      // 0.53.5: a lamp's or spotlight's short-wall shadows aren't lit ground (its hard shape goes over short walls):
      // Spread then fades the lift into them from their edges, and the lit share counts them out. A directional
      // light's lit area already leaves them out.
      if (e.kind !== "directional") unlitShadows(simpleState.grid, litC, softHooks.lowShadowTest?.(e.source));
      tm.lit += performance.now() - tk; tk = performance.now();
      // This light's own reach map, at its Spread, out to where it's as good as nothing (8 halvings).
      const half = REACH.half * g * spreadOf(cfg);
      const nearMap = nearness(simpleState.grid, null, half, simpleState.ids, 8 * half, litC);
      simpleState.nearMaps.set(e.key, nearMap);
      tm.near += performance.now() - tk; tk = performance.now();
      const plan = planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC, circle });
      tm.plan += performance.now() - tk;
      for (const p of plan) {
        const lift = simpleLift(p.share, strength, gain);
        if (!(lift > 0.003)) continue;
        // 0.53.6: a lamp's or spotlight's lift fades into its short-wall shadows faster than a directional light's
        // (the user: edges first, not the shadow's core).
        entries.push({ key: `${e.key}|${areaIndex.get(p.area)}`, light: e.key, dim: cfg.dim !== false, near: e.kind === "directional" ? 1 : SIMPLE.edgeFirst, nearMap, spread: spreadOf(cfg), areaId: areaIndex.get(p.area) + 1, polys: p.polys, share: p.share, lift, tint: color,
          own, cap: SIMPLE.relCap * gain,
          fade: [0, 0, 0, 0], area: p.area, squares: p.area.area / (g * g) });
      }
    } catch (err) { console.error(`${MODULE_ID} | bounce | failed to plan ${e.key}`, err); }
  }
  // Shadow Tint: a flat colour in the places a light reaches (a directional light: the areas it lands in; a
  // lamp: within its radius, round walls). Look only (not lit for the rules), no door glows.
  for (const e of tinted) {
    try {
      let tk = performance.now();
      if (e.kind === "directional") {
        const lit = directionalLit(e, { stale: wallsBusyFor() > 0 }) ?? [];
        const litC = litCells(simpleState.grid, lit);
        for (const p of planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC })) {
          const i = areaIndex.get(p.area);
          entries.push({ key: `tint|${e.key}|${i}`, light: `tint.${e.key}`, isTint: true, dim: false, near: 0, areaId: i + 1, polys: p.polys, share: p.share, lift: e.tint.lift, tint: e.tint.tint, fade: [0, 0, 0, 0], area: p.area, squares: p.area.area / (g * g) });
        }
      } else {
        const d = e.source.data ?? {};
        const r = Math.max(Number(d.dim) || 0, Number(d.bright) || 0, Number(d.radius) || 0, e.source.radius || 0);
        if (!(r > 0)) continue;
        const hard = softHooks.hardShapeOf?.(e.source) ?? e.source.shape?.points;
        const litC = hard?.length >= 6 ? litCells(simpleState.grid, [[...hard]]) : null;
        // A spotlight: only its beam's pool (its range covered the whole map).
        const mask = typeof e.source._penumbraPool === "function" ? poolMask(simpleState.grid, e.source, d.x, d.y, r) : null;
        const m = withinMap(simpleState.grid, d.x, d.y, r, simpleState.ids, litC, mask);
        simpleState.nearMaps.set(`tint.${e.key}`, m);
        for (const id of m.areas) {
          const a = areas[id - 1];
          if (!a) continue;
          entries.push({ key: `tint|${e.key}|${id - 1}`, light: `tint.${e.key}`, isTint: true, dim: false, near: 1, nearMap: m, areaId: id, polys: a.polys, share: 0, lift: e.tint.lift, tint: e.tint.tint, fade: [0, 0, 0, 0], area: a, squares: a.area / (g * g) });
        }
      }
      tm.tint = (tm.tint ?? 0) + performance.now() - tk;
    } catch (err) { console.error(`${MODULE_ID} | bounce | shadow tint failed for ${e.key}`, err); }
  }
  // Open doors: some of the lift on one side glows into the area behind.
  // tints: Shadow Tint's fills instead of the bounce (a tint glows through an open door too, look only).
  const liftAt = (area, x, y, tints = false) => {
    let lift = 0, spread = 0; const tint = [0, 0, 0];
    for (const e of entries) {
      if (e.area !== area || !e.isTint !== !tints) continue;
      let b = e.lift;
      if (e.fade[2] > 0) { const t = Math.hypot(x - e.fade[0], y - e.fade[1]) / e.fade[2]; const f = Math.min(1, Math.max(0, (t - e.fade[3]) / (1 - e.fade[3]))); b *= 1 - f * f * (3 - 2 * f); }
      if (e.nearMap) b *= e.nearMap.at(x, y);
      lift += b; spread += b * (e.spread ?? 1); for (let k = 0; k < 3; k++) tint[k] += b * e.tint[k];
    }
    return lift > 0 ? { lift: Math.min(SIMPLE.cap, lift), tint: tint.map(v => v / lift), spread: spread / lift } : null;
  };
  // Only what stands on the floor closes a doorway: Slow Doors' wall over an open doorway (its lintel,
  // raised: light passes under it) lies along the doorway too, and counted as shutting every door.
  const onFloor = w => spanCover(w, floorElev, Infinity) !== "none" && !(w.bottom > floorElev + 1e-6);
  const lightEdges = walls.filter(onFloor).map(({ ax, ay, bx, by }) => ({ ax, ay, bx, by }));
  const doors = aw.doors.map(d => ({ ...d, open: doorOpenness(d, lightEdges.filter(s => segInBox(s, [Math.min(d.ax, d.bx), Math.min(d.ay, d.by), Math.max(d.ax, d.bx), Math.max(d.ay, d.by)], 4))) }));
  const glows = doorGlows({ areas, doors, liftAt, Clipper, g }).map(x => ({ ...x, light: `door.${x.door}`, dim: true, share: 0, squares: geo.polysArea(x.polys) / (g * g) }));
  if (tinted.length) {
    for (const x of doorGlows({ areas, doors, liftAt: (a, px, py) => liftAt(a, px, py, true), Clipper, g })) {
      glows.push({ ...x, key: `tint|${x.key}`, light: `doortint.${x.door}`, isTint: true, dim: false, share: 0, squares: geo.polysArea(x.polys) / (g * g) });
    }
  }
  simpleState.doors = doors.map(d => ({ id: d.id, open: +d.open.toFixed(2) }));
  let tb = performance.now();
  setTargets([...entries, ...glows]);
  simpleState.ms = performance.now() - t0;
  simpleState.timing = Object.fromEntries(Object.entries({ ...tm, other: tb - t0 - tm.areas - tm.lit - tm.near - tm.plan - (tm.tint ?? 0), build: performance.now() - tb }).map(([k, v]) => [k, +v.toFixed(1)]));
  log(`simple: lights=${list.length} areas=${areas.length} lifts=${entries.length} doors=${glows.length} ms=${simpleState.ms.toFixed(1)}`);
}

/** A spotlight's pool per grid cell (0–1, at the cells' middles; only those within r of the lamp), or null. */
function poolMask(grid, source, x, y, r) {
  const at = source._penumbraPool();
  if (!at) return null;
  const n = grid.w * grid.h, out = new Float32Array(n), c = grid.cell;
  const i0 = Math.max(0, Math.floor((x - r - grid.rect.x) / c)), i1 = Math.min(grid.w - 1, Math.ceil((x + r - grid.rect.x) / c));
  const j0 = Math.max(0, Math.floor((y - r - grid.rect.y) / c)), j1 = Math.min(grid.h - 1, Math.ceil((y + r - grid.rect.y) / c));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const v = at(grid.rect.x + (i + 0.5) * c, grid.rect.y + (j + 0.5) * c);
    out[j * grid.w + i] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

/** A light's Spread (its own, else the scene's / world's): 0.1 to 3. */
/** Clear the lit cells whose middle is in a light's short-wall shadow (test(x, y): softHooks.lowShadowTest). */
export function unlitShadows(grid, litC, test) {
  if (!test || !litC) return 0;
  const { rect, cell, w, h } = grid;
  let n = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const c = j * w + i;
    if (litC[c] && test(rect.x + (i + 0.5) * cell, rect.y + (j + 0.5) * cell)) { litC[c] = 0; n++; }
  }
  return n;
}
const spreadOf = cfg => spreadCurve(num(cfg?.spread, DEFAULT_SPREAD));

/**
 * The lights' reach maps as one texture (an atlas: a tile per light still shown), built with the mesh. Each shown
 * lift gets its light's tile (`tile`); lights no longer shown drop their maps.
 */
function setNearTexture(order) {
  const grid = simpleState.grid, maps = simpleState.nearMaps;
  const lights = [...new Set(order.map(x => x.entry.light).filter(k => maps.has(k)))];
  for (const k of [...maps.keys()]) if (!lights.includes(k)) maps.delete(k);
  simpleState.nearTex?.destroy(true);
  simpleState.nearTex = null;
  const tiles = new Map(lights.map((k, i) => [k, i]));
  if (!grid || !lights.length) return tiles;
  const maxSide = canvas?.app?.renderer?.gl?.getParameter?.(canvas.app.renderer.gl.MAX_TEXTURE_SIZE) ?? 4096;
  const atlas = nearAtlas(lights.map(k => maps.get(k).data), grid, maxSide);
  simpleState.nearTex = PIXI.Texture.fromBuffer(atlas.data, atlas.w, atlas.h, { scaleMode: PIXI.SCALE_MODES.NEAREST, wrapMode: PIXI.WRAP_MODES.CLAMP, alphaMode: PIXI.ALPHA_MODES?.NPM ?? 0 });
  simpleState.nearRect.set([grid.rect.x, grid.rect.y, grid.w * grid.cell, grid.h * grid.cell]);
  simpleState.nearSize.set([grid.w, grid.h]);
  simpleState.nearAtlas.set([atlas.w, atlas.h, atlas.cols]);
  return tiles;
}

/** New targets: each lift (by its key) eases from what's shown to its new value; gone ones ease out. */
function setTargets(list) {
  simpleState.entries = list;
  const shown = simpleState.shown, keys = new Set();
  // 0.53.7: a sheet's Bounce slider shows at once (no glide: it read as a second's lag); lights and doors still glide.
  const now = simpleState.instant; simpleState.instant = false;
  for (const e of list) {
    keys.add(e.key);
    const s = shown.get(e.key);
    if (s) { s.entry = e; s.target = e.lift; s.span = e.lift - s.cur; if (now) { s.cur = e.lift; s.span = 0; } }
    else shown.set(e.key, { cur: now ? e.lift : 0, target: e.lift, span: now ? 0 : e.lift, entry: e });
  }
  for (const [k, s] of shown) if (!keys.has(k)) { s.target = 0; s.span = -s.cur; if (now) s.cur = 0; if (s.cur <= 0) shown.delete(k); }
  buildSimple();
}

/** The mesh from what's shown (each lift at its current value; ranges kept for easing). */
function buildSimple() {
  const shown = simpleState.shown;
  if (!shown.size) { destroySimple(); return; }
  const order = [...shown.values()];
  const tiles = setNearTexture(order);
  // A lift whose light has no map (a door's glow): no reach fade.
  const list = order.map(s => ({ ...s.entry, lift: s.cur, near: tiles.has(s.entry.light) ? s.entry.near : 0, tile: tiles.get(s.entry.light) ?? 0 }));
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
  // Seeing (0.52.5): the same areas grown back out to the walls (SEE_GROW), so no strip along a wall goes unseen.
  const bs = simpleBuffers(list, PIXI.utils.earcut, { grow: SEE_GROW });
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
  // Seeing: into Foundry's vision (aFlags.y: the light's Dim light box).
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
  // What players see and explore follows (once per plan; easing marks the vision dirty each frame).
  canvas.perception.update({ refreshVision: true });
}

/** Each frame: ease the shown lifts toward their targets (only the lift numbers change). */
function simpleTick() {
  const now = performance.now(), dt = simpleState.lastTick ? Math.min(100, now - simpleState.lastTick) : 16;
  simpleState.lastTick = now;
  if (!simpleState.mesh || simpleState.mesh.destroyed) return;
  if (!easeLifts(simpleState.shown, dt)) {
    if (simpleState.easing) {
      simpleState.easing = false;
      // Settled: drop the ones that eased out, and let Foundry's fog record what's seen now.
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
  if (simpleState.see && !simpleState.see.destroyed) ease(simpleState.see.geometry, simpleState.seeRanges);
  if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
}

/**
 * Is this point lit by the bounce, for the game's rules (0.51.10)? Tokens standing in lifted shade are seen
 * (Foundry's light test, testInsideLight). Only lights with Dim light on count; the look doesn't depend on it.
 * Lit where the lift is enough to be seen (as the seeing mesh: 1/80 and up, half seen).
 */
export const SEEN_LIFT = 1 / 80;
function simpleLitAt(x, y) {
  const grid = simpleState.grid, ids = simpleState.ids;
  if (!grid || !ids || !simpleState.entries.length) return false;
  const i = Math.floor((x - grid.rect.x) / grid.cell), j = Math.floor((y - grid.rect.y) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return false;
  const area = simpleState.areas?.[ids[j * grid.w + i] - 1];
  if (!area) return false;
  let b = 0;
  for (const e of simpleState.entries) {
    if (!e.dim || e.area !== area) continue;
    let v = e.lift;
    const f = e.fade;
    if (f?.[2] > 0) { const t = Math.min(1, Math.max(0, (Math.hypot(x - f[0], y - f[1]) / f[2] - f[3]) / (1 - f[3]))); v *= 1 - t * t * (3 - 2 * t); }
    if (e.nearMap) v *= e.nearMap.at(x, y);
    b += v;
    if (b >= SEEN_LIFT) return true;
  }
  return false;
}

/** Into Foundry's vision (its lights' part, under the sight mask), once per vision Foundry builds. */
function placeSee() {
  const s = simpleState.see, light = canvas?.visibility?.vision?.light;
  if (!s || s.destroyed || !light || light.destroyed || s.parent === light) return;
  light.addChild(s);
  if (canvas.masks?.vision) canvas.masks.vision.renderDirty = true;
}

/** Into Foundry's illumination layer, last (Foundry empties it on each lighting refresh); its colours follow the scene's darkness. */
function placeSimple() {
  const m = simpleState.mesh;
  if (!m || m.destroyed) return;
  placeSee();
  const box = canvas.effects?.illumination?.lights;
  if (!box) return;
  if (m.parent !== box || box.children.at(-1) !== m) box.addChild(m);
  const u = m.shader.uniforms;
  u.uDark.set(colorRGB(canvas.colors?.ambientDarkness) ?? [0, 0, 0]);
  u.uBright.set(colorRGB(canvas.colors?.ambientBrightest) ?? [1, 1, 1]);
  // Lights adding up (0.49): a companion just before it adds its share over the lights.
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

/** Bounce switched off, or a new canvas: everything shown goes at once. */
function resetSimple() {
  simpleState.shown.clear();
  simpleState.entries = [];
  destroySimple();
  simpleState.nearTex?.destroy(true);
  simpleState.nearTex = null; simpleState.nearMaps.clear();
}

/** For tests. */
export const _simple = { simpleState, rebuildSimple, placeSimple, simpleTick, areaWalls, simpleLitAt };
