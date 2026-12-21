/**
 * Penumbra – Bounce: where light lands in an area bounded by walls, the rest
 * of that area is lifted a little.
 *
 * For each light with Bounce on, on the level being viewed (the maths is in
 * core/bounce-simple.js):
 * - where it lands: a directional light's parallel lit area, with lower walls
 *   (their heights are Wall Profile's, its Default Wall Height included) each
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

import { DEFAULT_SPREAD } from "../../core/bounce-simple.js";
import { FLAGS } from "../../core/flag-schema.js";
import { MODULE_ID } from "../../core/ids.js";
import { onWallsChanged } from "../../host/edge-clock.js";
import { defineFeature } from "../../host/feature.js";
import { flagChanged, flagPrefix, readFlag } from "../../host/flags.js";
import { isLookOnly } from "../../host/interaction.js";
import { onTearDown } from "../../host/lifetime.js";
import { flatChange, onLightEvent } from "../../host/light-events.js";
import { lightKind } from "../../host/lights.js";
import { everyFrame } from "../../host/schedule.js";
import { debugOn, liveSwitch } from "../../host/settings.js";
import { wrapPath } from "../../host/wrap.js";
import { maskService } from "../../light/mask-service.js";
import { areaWalls } from "./areas.js";
import { bounceFlags, kindBounces, worldGet } from "./config.js";
import { placeSee, placeSimple, resetSimple, simpleTick } from "./draw.js";
import { colorOf, dirLitCache, lampLitCells } from "./emitters.js";
import { rebuildSimple } from "./plan.js";
import { installLitRule, simpleLitAt } from "./rules.js";
import { cancelPending, cancelPlan, orbitThrottle, schedule, setPlanner, state, throttle, wallsMoving } from "./scheduling.js";
import { FEATURE, S, active, setActive, setDebug, simpleState } from "./state.js";

export { bounceFlags, given, kindBounces, previewScene, sceneLook, worldGet } from "./config.js";
export { lookChanged } from "./scheduling.js";

const isOrbiting = doc => { const o = readFlag(doc, FLAGS.directional)?.orbit; return !!o && o !== "off"; };

export const isActive = () => active;

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

function registerSettings() {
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
  range("strength", FLAGS.bounce.defaults.strength, 1, 0.01);
  range("spread", DEFAULT_SPREAD, 1, 0.01);
  // 0.53.7: Strength and Spread moved to 0–1 (0.53.5) with new defaults (0.5): a world's saved values from before
  // (0.6 and 1) are set to the new defaults once, by the GM.
  game.settings.register(MODULE_ID, S("sliders"), { scope: "world", config: false, type: Number, default: 0 });
  Hooks.once("ready", async () => {
    try {
      if (!game.user?.isGM || game.settings.get(MODULE_ID, S("sliders")) >= 1) return;
      await game.settings.set(MODULE_ID, S("strength"), FLAGS.bounce.defaults.strength);
      await game.settings.set(MODULE_ID, S("spread"), DEFAULT_SPREAD);
      await game.settings.set(MODULE_ID, S("sliders"), 1);
    } catch (err) { console.error(`${MODULE_ID} | bounce | couldn't reset the Strength / Spread defaults`, err); }
  });
}

/** tick's place in the schedule, from init(): it runs from canvasReady to teardown. */
let frames = null;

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

setPlanner(rebuild);

/* -------------------------------------------- */
/*  Lifecycle                                   */
/* -------------------------------------------- */

function init() {
  installLitRule();
  setDebug(debugOn());
  Hooks.on("penumbraDebug", setDebug);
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
    else if ((this.lightSource && maskService().shadowTintOf(this.lightSource)) || simpleState.tintLights?.has(`AmbientLight.${doc.id}`)) schedule();
    return out;
  }, path => console.error(`${MODULE_ID} | bounce | can't patch ${path}: not found`));
  Hooks.on("canvasReady", () => schedule());
  onTearDown("bounce", () => { frames.stop(); cancelPending(); resetSimple(); simpleState.areas = null; simpleState.grid = null; dirLitCache.clear(); });
  // In the draw slot, just before Foundry renders (after its perception updates), so a frame never shows the lifts
  // a step behind.
  frames = everyFrame("draw", "bounce.lifts", tick);
  Hooks.on("canvasReady", () => { frames.start(); });
  // Foundry empties the illumination layer's container each time it refreshes lighting (any light moved,
  // switched, edited) and puts its lights back: the mesh goes straight back in, or that frame was
  // drawn without the bounce (a flicker everywhere it shows; twice for a light switched off and on).
  Hooks.on("lightingRefresh", () => placeSimple());
  // The seeing mesh: back into Foundry's vision whenever it's rebuilt (a new canvas draws a new one).
  Hooks.on("sightRefresh", () => placeSee());
  onWallsChanged(wallsMoving);
  for (const h of ["createAmbientLight", "deleteAmbientLight"]) onLightEvent(h, "bounce.lights", () => schedule());
  onLightEvent("destroyAmbientLight", "bounce.dragEnd", light => { if (light?.isPreview) schedule(); });
  onLightEvent("updateAmbientLight", "bounce.changed", (doc, changes) => {
    // Gobo settings that don't change its colour (size, spin, drift, blur…): nothing to replan.
    const keys = Object.keys(flatChange(changes));
    const goboKey = flagPrefix(FLAGS.gobo);
    if (keys.length && keys.every(k => k.startsWith(goboKey) && !["image", "path", "strength"].includes(k.slice(goboKey.length)))) return;
    if (lightKind(doc) === "directional" || bounceFlags(doc).on || flagChanged(changes, FLAGS.bounce) || flagChanged(changes, FLAGS.shadows)) schedule();
  });
  // Token lights: they move with their token (when the world's "Token lights bounce" is on).
  const tokenLit = t => { const l = t?.document?.light; return !!l && ((Number(l.dim) || 0) > 0 || (Number(l.bright) || 0) > 0); };
  const tokensOn = () => kindBounces("token");
  const tokenTinted = t => !!maskService().shadowTintOf(t?.light ?? t?.lightSource ?? { object: t }) || simpleState.tintLights?.has(`Token.${t?.document?.id}`);
  onLightEvent("refreshToken", "bounce.tokens", (token, flags) => {
    if ((!tokensOn() || !tokenLit(token)) && !tokenTinted(token)) return;
    if (!flags || flags.refreshPosition || flags.refreshElevation || flags.refreshState) schedule();
  });
  onLightEvent("updateToken", "bounce.tokens", (doc, changes) => { if ((tokensOn() && doc.light) || flagChanged(changes ?? {}, FLAGS.shadows) || tokenTinted(doc.object)) schedule(); });
  for (const h of ["createToken", "deleteToken"]) onLightEvent(h, "bounce.tokens", () => { if (tokensOn()) schedule(); });
  // The scene's own bounce settings (its config sheet).
  Hooks.on("updateScene", (scene, changes) => {
    if (scene === canvas?.scene && flagChanged(changes, FLAGS.bounce)) schedule();
  });
  // Brightness at 0.5 scales every light's bounce (brightnessGain): planned again, saved or previewed.
  const brightnessKey = key => /general\.brightnessAt$/.test(String(key ?? ""));
  Hooks.on("updateSetting", setting => { if (active && brightnessKey(setting?.key)) schedule(0); });
  Hooks.on("clientSettingChanged", key => { if (active && brightnessKey(key)) schedule(0); });
  // Live: the settings window's unsaved values, and the world switch without a reload.
  Hooks.on("penumbraSettingsPreview", key => { if (!key || key.startsWith(`${FEATURE}.`)) schedule(0); });
  liveSwitch(FEATURE, () => schedule(0));
  setActive();
}

/** What was planned: the areas, the doors, each light's lifts and the timings. */
function diagnose() {
  const report = {
    updateMs: throttle(),
    simple: { areas: simpleState.areas?.length ?? null, grid: simpleState.grid ? [simpleState.grid.w, simpleState.grid.h] : null, doors: simpleState.doors ?? [], lifts: simpleState.entries.map(e => ({ light: e.light, lift: +e.lift.toFixed(3), share: +e.share.toFixed(3), squares: Math.round(e.squares) })), lastMs: +simpleState.ms.toFixed(1), timing: simpleState.timing ?? null, drawn: !!simpleState.mesh?.parent, seen: !!simpleState.see?.parent, walls: simpleState.wallStats ?? null }
  };
  // One line to copy (the object view collapses in the console).
  console.log(`${MODULE_ID} | bounce | diagnose ${JSON.stringify(report)}`);
  return report;
}

function ready() {
  return {
    /** Plan again now (normally automatic). */
    refresh: () => { cancelPlan(); rebuild(); },
    diagnose,
    _test: { colorOf, state }
  };
}

export const feature = defineFeature({ id: FEATURE, toggle: S("enabled"), registerSettings, init, ready, isActive, diagnose });

/** For tests. */
export const _simple = { simpleState, rebuildSimple, placeSimple, simpleTick, areaWalls, simpleLitAt, lampLitCells };
