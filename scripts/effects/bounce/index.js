import { DEFAULT_SPREAD } from "../../core/bounce/simple.js";
import { FLAGS } from "../../core/flag-schema.js";
import { MODULE_ID } from "../../core/ids.js";
import { defineFeature, isRunning } from "../../host/lifecycle/feature.js";
import { flagChanged, flagPrefix } from "../../host/scene/flags.js";
import { isLookOnly } from "../../host/frame/interaction.js";
import { later } from "../../host/frame/schedule.js";
import { flatChange } from "../../host/scene/light-events.js";
import { lightType } from "../../host/scene/lights.js";
import { onLightSurfacesChanged } from "../../host/scene/surfaces.js";
import { maskService } from "../../light/shape/mask-service.js";
import { areaWalls } from "./areas.js";
import { bounceFlags, typeBounces } from "./config.js";
import { placeSee, placeSimple, resetSimple, simpleTick } from "./draw.js";
import { colorOf, dirLitCache, lampLitCells } from "./emitters.js";
import { rebuildSimple, shadeMoved } from "./plan.js";
import { installLitRule, simpleLitAt } from "./rules.js";
import { cancelPending, gapOf, planNow, schedule, state, throttle, wallsMoving } from "./scheduling.js";
import { FEATURE, S, setDebug, simpleState } from "./state.js";
import { reportError } from "../../core/report.js";

export { bounceFlags, given, typeBounces, previewScene, sceneLook, worldGet } from "./config.js";
export { lookChanged } from "./scheduling.js";

function registerSettings() {
  game.settings.register(MODULE_ID, S("enabled"), {
    name: "PENUMBRA.Bounce.Feature.Name",
    hint: "PENUMBRA.Bounce.Feature.Hint",
    scope: "world", config: true, type: Boolean, default: true, requiresReload: true
  });
  for (const [k, def] of [["directional", true], ["spot", true], ["point", true]]) {
    game.settings.register(MODULE_ID, S(k), {
      name: `PENUMBRA.Bounce.Types.${k}.Name`, hint: `PENUMBRA.Bounce.Types.${k}.Hint`,
      scope: "world", config: true, type: Boolean, default: def,
      onChange: () => { schedule(); }
    });
  }
  game.settings.register(MODULE_ID, S("tokens"), {
    name: "PENUMBRA.Bounce.Tokens.Name",
    hint: "PENUMBRA.Bounce.Tokens.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => { schedule(); }
  });
  const range = (k, def, max, step) => game.settings.register(MODULE_ID, S(k), {
    name: `PENUMBRA.Bounce.Default${k[0].toUpperCase()}${k.slice(1)}.Name`,
    hint: `PENUMBRA.Bounce.Default${k[0].toUpperCase()}${k.slice(1)}.Hint`,
    scope: "world", config: true, type: Number, default: def, range: { min: 0, max, step },
    onChange: () => { schedule(); }
  });
  range("strength", FLAGS.bounce.defaults.strength, 1, 0.01);
  range("spread", DEFAULT_SPREAD, 1, 0.01);
  range("dimFrom", 0.01, 1, 0.01);
  // One reset by the GM puts Strength and Spread values saved on the earlier scale onto the 0–1 defaults.
  game.settings.register(MODULE_ID, S("sliders"), { scope: "world", config: false, type: Number, default: 0 });
  Hooks.once("ready", async () => {
    try {
      if (!game.user?.isGM || game.settings.get(MODULE_ID, S("sliders")) >= 1) return;
      await game.settings.set(MODULE_ID, S("strength"), FLAGS.bounce.defaults.strength);
      await game.settings.set(MODULE_ID, S("spread"), DEFAULT_SPREAD);
      await game.settings.set(MODULE_ID, S("sliders"), 1);
    } catch (err) { reportError(`bounce | couldn't reset the Strength / Spread defaults`, err); }
  });
}

// Long enough for the lights to start again and their masks to follow.
const MASKS_SETTLE_MS = 60;

// tick's place in the schedule: it runs from canvasReady to teardown.
let frames = null;

// Each frame: keep the mesh in Foundry's containers and ease the lifts.
function tick() {
  if (!isRunning(FEATURE) || !canvas?.ready) return;
  placeSimple();
  simpleTick();
}

function init(host) {
  installLitRule(host);
  setDebug(host.debugOn());
  host.on("penumbraDebug", setDebug);
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  // A light re-initialized (moved, orbiting, dragged, edited): plan again, throttled.
  host.wrap(`${P}.initializeLightSource`, function (wrapped, ...args) {
    const out = wrapped(...args);
    const doc = this.document;
    // A sheet slider that changes only the light's look leaves the plan alone: the save replans.
    if (isLookOnly()) return out;
    if (lightType(doc) === "directional" || bounceFlags(doc).on) schedule(gapOf(doc, this.isPreview));
    // A light with a Shadow Tint, or one that had it, plans again.
    else if ((this.lightSource && maskService().shadowTintOf(this.lightSource)) || simpleState.tintLights.has(`AmbientLight.${doc.id}`)) schedule();
    return out;
  }, "Bounce keeps its plan when a light moves");
  // A mask is drawn some frames after its light moved, and the ground's shade with it. Asked for once every feature has started.
  let stopShade = null;
  const shadeDrawn = source => { if (shadeMoved(source)) schedule(gapOf(source.object?.document, source.isPreview)); };
  host.on("canvasReady", () => { stopShade ??= maskService().onMaskDrawn(shadeDrawn); schedule(); });
  host.onTearDown("bounce", () => { frames.stop(); cancelPending(); resetSimple(); simpleState.areas = null; simpleState.grid = null; dirLitCache.clear(); });
  // The draw slot runs just before Foundry renders, after its perception updates, so the lifts keep up with the frame.
  frames = host.everyFrame("draw", "bounce.lifts", tick);
  host.on("canvasReady", () => { frames.start(); });
  // Foundry empties the illumination container on each lighting refresh: the mesh goes straight back in, or that frame flickers.
  host.on("lightingRefresh", () => placeSimple());
  // Foundry rebuilds its vision container: the seeing mesh goes back in each time.
  host.on("sightRefresh", () => placeSee());
  host.onWallsChanged(wallsMoving);
  // The plan reads the lights' masks, which the same change brings up to date over the next frames.
  onLightSurfacesChanged("bounce.surfaces", () => later("bounce.surfaces", MASKS_SETTLE_MS, () => schedule()));
  for (const h of ["createAmbientLight", "deleteAmbientLight"]) host.onLightEvent(h, "bounce.lights", () => schedule());
  host.onLightEvent("destroyAmbientLight", "bounce.dragEnd", light => { if (light?.isPreview) schedule(); });
  host.onLightEvent("updateAmbientLight", "bounce.changed", (doc, changes) => {
    // Gobo settings that leave its colour alone (size, spin, drift, blur) need no replan.
    const keys = Object.keys(flatChange(changes));
    const goboKey = flagPrefix(FLAGS.gobo);
    if (keys.length && keys.every(k => k.startsWith(goboKey) && !["image", "path", "strength"].includes(k.slice(goboKey.length)))) return;
    if (lightType(doc) === "directional" || bounceFlags(doc).on || flagChanged(changes, FLAGS.bounce) || flagChanged(changes, FLAGS.shadows)) schedule();
  });
  // Token lights move with their token (when the world's "Token lights bounce" is on).
  const tokenLit = t => { const l = t?.document?.light; return !!l && ((Number(l.dim) || 0) > 0 || (Number(l.bright) || 0) > 0); };
  const tokensOn = () => typeBounces("token");
  const tokenTinted = t => !!maskService().shadowTintOf(t?.light ?? t?.lightSource ?? { object: t }) || simpleState.tintLights.has(`Token.${t?.document?.id}`);
  host.onLightEvent("refreshToken", "bounce.tokens", (token, flags) => {
    if ((!tokensOn() || !tokenLit(token)) && !tokenTinted(token)) return;
    if (!flags || flags.refreshPosition || flags.refreshElevation || flags.refreshState) schedule();
  });
  host.onLightEvent("updateToken", "bounce.tokens", (doc, changes) => { if ((tokensOn() && doc.light) || flagChanged(changes ?? {}, FLAGS.shadows) || tokenTinted(doc.object)) schedule(); });
  for (const h of ["createToken", "deleteToken"]) host.onLightEvent(h, "bounce.tokens", () => { if (tokensOn()) schedule(); });
  host.on("updateScene", (scene, changes) => {
    if (scene === canvas?.scene && flagChanged(changes, FLAGS.bounce)) schedule();
  });
  // Brightness at 0.5 scales every light's bounce (brightnessGain): planned again, saved or previewed.
  const onSetting = key => { if (/general\.brightnessAt$/.test(String(key ?? ""))) schedule(0); };
  host.on("updateSetting", setting => { onSetting(setting?.key); });
  host.on("clientSettingChanged", onSetting);
  // Live: the settings window's unsaved values, and the world switch without a reload.
  host.on("penumbraSettingsPreview", key => { if (!key || key.startsWith(`${FEATURE}.`)) schedule(0); });
  host.liveSwitch(FEATURE, () => schedule(0));
}

// What was planned: the areas, the doors, each light's lifts and the timings.
function diagnose() {
  const report = {
    updateMs: throttle(),
    simple: { areas: simpleState.areas?.length ?? null, grid: simpleState.grid ? [simpleState.grid.w, simpleState.grid.h] : null, doors: simpleState.doors, lifts: simpleState.entries.map(e => ({ light: e.light, lift: +e.lift.toFixed(3), share: +e.share.toFixed(3), squares: Math.round(e.squares) })), lastMs: +simpleState.ms.toFixed(1), timing: simpleState.timing, drawn: !!simpleState.mesh?.parent, seen: !!simpleState.see?.parent, walls: simpleState.wallStats }
  };
  // The object view collapses in the console: this line copies whole.
  console.log(`${MODULE_ID} | bounce | diagnose ${JSON.stringify(report)}`);
  return report;
}

function ready() {
  return {
    // Plans again at once; planning is otherwise automatic.
    refresh: planNow,
    diagnose,
    _test: { colorOf, state }
  };
}

export const feature = defineFeature({ id: FEATURE, toggle: S("enabled"), registerSettings, init, ready, diagnose });

export const _simple = { simpleState, rebuildSimple, placeSimple, simpleTick, areaWalls, simpleLitAt, lampLitCells };
