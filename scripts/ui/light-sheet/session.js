import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce, reportError } from "../../core/report.js";
import * as bounce from "../../effects/bounce/index.js";
import * as softShadows from "../../effects/soft-shadows/index.js";
import { flagField, flagPrefix } from "../../host/scene/flags.js";
import { lookOnlyChange, markInteracting } from "../../host/frame/interaction.js";
import { flatChange } from "../../host/scene/light-events.js";
import { wrapPath } from "../../host/lifecycle/wrap.js";
import { refreshGobo } from "../../light/gobo/index.js";
import * as fieldMenu from "./field-menu.js";
import { fieldValue, getPath, liveFields, same, setPath } from "./form-values.js";
import { kit } from "../panel.js";

/*
 * Every field in the light sheet applies as you change it: written to the
 * light straight away (render: false, so the sheet isn't rebuilt; marked
 * penumbraSheet). A Preview switch beside the submit button (on each time the
 * sheet opens) puts the light back the way it was when the sheet opened while
 * it's off, and marks the fields changed since in red; on again, the sheet's
 * values come back. Closing without saving puts the light back too (like
 * core's preview); saving keeps the sheet's values.
 * Changes made elsewhere while the sheet is open (dragging the light, Q / E,
 * another user) count as the starting point, not as the sheet's changes.
 */
export const sessions = new Map();   // app -> { doc, snapshot, preview, submitted, root }

const clone = o => structuredClone(o);
/** The light's saved data (its source; a plain copy of its own fields when it has none). */
function docSource(doc) {
  const src = doc?._source ?? (typeof doc?.toObject === "function" ? doc.toObject() : null);
  if (src) return clone(src);
  const o = {};
  for (const [k, v] of Object.entries(doc ?? {})) if (typeof v !== "function" && !["parent", "object", "apps"].includes(k)) o[k] = v;
  return clone(o);
}

function writeLight(doc, changes, options = {}) {
  if (!Object.keys(changes).length || !game.user.isGM) return Promise.resolve();
  // The light is gone (deleted, or a stand-in copy the sheet outlived): nothing to write.
  if (doc.parent && !doc.parent.lights?.get?.(doc.id)) return Promise.resolve();
  return doc.update(changes, { render: false, penumbraSheet: true, ...options }).catch(err => reportError(`light config | live change failed`, err));
}

/** Fields that change only how a light looks, not where it reaches or its shadows. */
const LOOK_ONLY_CORE = /^(config\.(color|alpha|luminosity|saturation|contrast|shadows|coloration|attenuation)$|config\.(animation|darkness)\.)/;
const isLookOnly = name => LOOK_ONLY_CORE.test(name) || name.startsWith(flagPrefix(FLAGS.volumes));
const BOUNCE_LOOK = new Set(["strength", "spread", "dim"].map(key => flagField(FLAGS.bounce, key)));

function rebuild(doc, perceptionFlags) {
  try {
    doc.object.initializeLightSource?.();
    doc.object.renderFlags?.set?.({ refresh: true });
    canvas.perception?.update?.(perceptionFlags);
  } catch (err) { errorOnce("lightConfig.preview", `light config | preview failed`, err); }
}

/**
 * While a slider is dragged (or a box typed in): the light changes on this
 * client only (its local copy, rebuilt), with no save. The save comes once,
 * on release (change). Saving every step went to the server and rebuilt the
 * light (and Bounce) on every client each time: the canvas lagged behind the
 * slider. Returns false when it can't (no local copy to change): then it saves.
 */
function previewLocally(session, name, value) {
  const doc = session.doc;
  if (!doc.object) return false;
  // A half-typed value fails validation: not previewed until it's whole.
  try { doc.updateSource(foundry.utils.expandObject({ [name]: value })); }
  catch { return false; }
  session.local.add(name);
  // A gobo setting changes only the image's uniforms: written again, no rebuild (no flicker, nothing else redone).
  if (name.startsWith(flagPrefix(FLAGS.gobo))) { refreshGobo(doc); return true; }
  // A setting that changes only how the light looks (colour, brightness, Light Grading, animation, volumetrics):
  // rebuilt at full quality (no drag-quality shadow masks, which then snapped back: the flicker), and Bounce
  // waits for the save.
  // 0.53.7: a light's Bounce look (Strength, Spread, Dim light): Bounce plans again at once; the light
  // itself is the same (rebuilding it, and waiting for that, was most of a second's lag on the sliders).
  if (BOUNCE_LOOK.has(name) && bounce.lookChanged()) return true;
  if (isLookOnly(name)) {
    try { lookOnlyChange(() => rebuild(doc, { refreshLighting: true })); }
    catch (err) { errorOnce("lightConfig.preview", `light config | preview failed`, err); }
    return true;
  }
  // 0.53.5: Is Darkness Source switches the light's source between a light and a darkness source: lighting and vision
  // set up again (only the light being rebuilt left the token's vision greyed until something else changed).
  if (name === "config.negative") {
    rebuild(doc, { initializeLighting: true, initializeVision: true, refreshLighting: true, refreshVision: true });
    return true;
  }
  // Cheaper while dragging (host/frame/interaction.js): coarser masks; full quality once it stops.
  session.settle ??= () => {
    try { doc.object?.initializeLightSource?.(); canvas.perception?.update?.({ refreshLighting: true, refreshVision: true }); }
    catch (err) { errorOnce("lightConfig.redraw", `light config | redraw failed`, err); }
  };
  markInteracting(session.settle);
  rebuild(doc, { refreshLighting: true, refreshVision: true });
  return true;
}

/** Paths where the sheet differs from the light as it was when the sheet opened. */
function sheetChanges(session) {
  const out = {};
  for (const el of liveFields(session.root)) {
    const name = el.getAttribute("name");
    const was = getPath(session.snapshot, name);
    const now = fieldValue(el, was);
    if (!same(now, was)) out[name] = { now, was, el };
  }
  return out;
}

function markChanged(session) {
  for (const el of session.root.querySelectorAll(".pn-changed")) el.classList.remove("pn-changed");
  if (session.preview) return;
  for (const { el } of Object.values(sheetChanges(session))) {
    el.classList.add("pn-changed");
    el.closest(".form-group, .pn-row")?.classList.add("pn-changed");
  }
}

function setPreview(session, on) {
  session.preview = on;
  const changes = sheetChanges(session);
  const write = {};
  for (const [name, c] of Object.entries(changes)) write[name] = on ? c.now : (c.was ?? null);
  writeLight(session.doc, write);
  softShadows.setSheetPreview(session.doc, on);
  // Features that preview from the sheet's fields themselves (Volumetrics) show the saved values meanwhile.
  Hooks.callAll("penumbraSheetPreview", session.doc, on);
  markChanged(session);
}

/** The Preview switch, beside the submit button (the kit's footer switch, kit 1.4). */
function addPreviewSwitch(root, session) {
  kit.footerSwitch(root, { key: "preview", label: game.i18n.localize("PENUMBRA.LightConfig.Preview"),
    hint: game.i18n.localize("PENUMBRA.LightConfig.PreviewHint"), checked: session.preview,
    onChange: on => setPreview(session, on) });
}

export function startSession(app, root, doc) {
  let session = sessions.get(app);
  if (!session) {
    session = { doc, snapshot: docSource(doc), preview: true, submitted: false, root };
    sessions.set(app, session);
  }
  session.root = root;
  // Fields the light has no value for yet (a flag never set): their value as
  // the sheet shows it is the starting point (so "Default" isn't a change).
  for (const el of liveFields(root)) {
    const name = el.getAttribute("name");
    if (getPath(session.snapshot, name) === undefined) setPath(session.snapshot, name, fieldValue(el));
  }
  addPreviewSwitch(root, session);
  watchLiveChanges(app, root, session);
  fieldMenu.attach(root, session);
  markChanged(session);
  return session;
}

/** After a committed change (type switch): the light as it is now is the new starting point. */
export function rebase(app) {
  const s = sessions.get(app);
  if (s) s.snapshot = docSource(s.doc);
}

function watchLiveChanges(app, root, session) {
  root._pnLiveWatch?.abort();
  const watch = root._pnLiveWatch = new AbortController();
  const timers = new Map();
  session.local ??= new Set();
  const push = (el, commit) => {
    const name = el.getAttribute("name");
    const value = fieldValue(el, getPath(session.snapshot, name));
    if (!session.preview) { markChanged(session); return; }
    if (typeof value === "number" && !Number.isFinite(value)) return;
    const current = getPath(docSource(session.doc), name);
    // Dragging: this client only, no save (see previewLocally).
    if (!commit) { if (!same(current, value) && previewLocally(session, name, value)) return; if (same(current, value)) return; }
    // Released: save. A field shown locally already matches the local copy, so send it whatever the diff says.
    const wasLocal = session.local.delete(name);
    if (same(current, value) && !wasLocal) return;
    writeLight(session.doc, { [name]: value }, wasLocal ? { diff: false } : {});
  };
  const onEvent = ev => {
    const el = ev.target?.closest?.("[name]");
    if (!el || !liveFields(root).includes(el) || el.readOnly || !game.user.isGM) return;
    const name = el.getAttribute("name");
    // Sliders and typing: shown on this client at most every 40 ms; a change (release) saves.
    clearTimeout(timers.get(name));
    // A colour picker sets its own value after its parts' events (0.52.1): read it once they're done.
    if (ev.type === "change") { timers.delete(name); if (el.tagName === "COLOR-PICKER") setTimeout(() => push(el, true), 0); else push(el, true); }
    else timers.set(name, setTimeout(() => { timers.delete(name); push(el, false); }, 40));
  };
  root.addEventListener("input", onEvent, { signal: watch.signal });
  root.addEventListener("change", onEvent, { signal: watch.signal });
  root.addEventListener("submit", () => { session.submitted = true; }, { signal: watch.signal, capture: true });
  root.querySelector('button[type="submit"]')?.addEventListener("click", () => { session.submitted = true; }, { signal: watch.signal });
}

/** Changes from outside the sheet become part of its starting point. */
export function onLightUpdate(doc, changes, options) {
  if (options?.penumbraSheet) return;
  for (const session of sessions.values()) {
    if (session.doc !== doc && session.doc?.id !== doc?.id) continue;
    for (const [path, v] of Object.entries(flatChange(changes))) setPath(session.snapshot, path, clone(v));
  }
}

/** Closing without saving: the light goes back to how it was when the sheet opened. */
export function onSheetClose(app) {
  const session = sessions.get(app);
  if (!session) return;
  sessions.delete(app);
  if (session.submitted || !game.user.isGM) return;
  const now = docSource(session.doc);
  const revert = {};
  for (const el of liveFields(session.root)) {
    const name = el.getAttribute("name");
    const was = getPath(session.snapshot, name);
    if (!same(getPath(now, name), was)) revert[name] = was ?? null;
  }
  writeLight(session.doc, revert);
}

/**
 * The sheet's Dim and Bright follow the light's radius while it's dragged on the canvas (0.49): core's radius
 * handle changes the drag copy's radii; the open sheet's boxes show them, written as values only (no input
 * event, so nothing is saved by the sheet: the drop saves as core does).
 */
export function followRadius(light) {
  if (!sessions.size || !light?.document) return;
  const id = light.document.id, c = light.document.config ?? {};
  // While the light is dragged (its radius too), only its drag copy counts: the original still refreshes with its
  // old radius, and following both made the boxes flip between the two on every mouse move (0.50.3).
  if (!light.isPreview && (canvas?.lighting?.preview?.children ?? []).some(p => p?.document?.id === id && !p.destroyed)) return;
  for (const s of sessions.values()) {
    if (s.doc?.id !== id || !s.root?.isConnected) continue;
    for (const k of ["dim", "bright"]) {
      const v = Number(c[k]);
      const el = s.root.querySelector(`[name="config.${k}"]`);
      if (!el || !Number.isFinite(v) || Number(el.value) === v) continue;
      el.value = v;
      for (const i of el.querySelectorAll?.("input") ?? []) i.value = v;
    }
  }
}

/*
 * Core's own preview (v14 PlaceableConfig, option `preview`) draws a copy of
 * the light while its sheet is open and hides the real one: the light can't
 * be dragged, and a spotlight's copy doesn't follow its target. The sheet
 * writes every change to the light itself instead, so for
 * GMs the sheet's "preview" is the light's own document: core's
 * _prepareContext reads `this._preview` (model, parent…) so it can't be left
 * null (0.3.4–0.4.0 skipped _initializePreview and crashed there), and the
 * steps that would change or destroy the preview (_createPreview,
 * _previewChanges, _resetPreview, _destroyPreview) do nothing while it is the
 * real document: they'd edit it locally (updateSource, so a later
 * doc.update would see no change and not save) or destroy the real light.
 * These wrappers may skip core, hence libWrapper type MIXED.
 */
const LIVE = Symbol("penumbraLiveSheet");
export function replaceCorePreview() {
  const cls = foundry.applications?.sheets?.AmbientLightConfig;
  if (cls?.DEFAULT_OPTIONS && typeof cls.DEFAULT_OPTIONS === "object") cls.DEFAULT_OPTIONS.preview = false;
  const base = "foundry.applications.sheets.AmbientLightConfig.prototype.";
  const PREVIEW_AS_CORE = "the light sheet previews on a copy of the light, as core's";
  wrapPath(base + "_initializePreview", async function (wrapped, ...args) {
    if (!game.user?.isGM || !this.document) return wrapped(...args);
    this[LIVE] = true;
    this._preview = this.document;   // GMs: live changes on the light itself
  }, PREVIEW_AS_CORE, "MIXED");
  for (const name of ["_createPreview", "_previewChanges", "_resetPreview", "_destroyPreview"]) {
    wrapPath(base + name, function (wrapped, ...args) {
      if (this[LIVE]) return name === "_createPreview" ? this.document : undefined;
      return wrapped(...args);
    }, PREVIEW_AS_CORE, "MIXED");
  }
}
