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

// Each field writes to the light as it changes; Preview off shows the light as it was when the sheet opened.
const sessions = new Map();   // app -> { doc, snapshot, preview, submitted, root }

const clone = o => structuredClone(o);
// The light's saved data: its source, or a plain copy of its own fields.
function docSource(doc) {
  const src = doc?._source ?? (typeof doc?.toObject === "function" ? doc.toObject() : null);
  if (src) return clone(src);
  const o = {};
  for (const [k, v] of Object.entries(doc ?? {})) if (typeof v !== "function" && !["parent", "object", "apps"].includes(k)) o[k] = v;
  return clone(o);
}

function writeLight(doc, changes, options = {}) {
  if (!Object.keys(changes).length || !game.user.isGM) return Promise.resolve();
  // A deleted light, a light of a deleted scene, or a stand-in copy the sheet outlived, takes no write.
  if (doc.parent && !doc.parent.lights?.get?.(doc.id)) return Promise.resolve();
  if (doc.parent?.id && game.scenes?.get(doc.parent.id) !== doc.parent) return Promise.resolve();
  return doc.update(changes, { render: false, penumbraSheet: true, ...options }).catch(err => reportError(`light config | live change failed`, err));
}

// Fields that change only a light's look, leaving its reach and shadows alone.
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

// A drag previews on this client's copy: saving each step rebuilds the light and Bounce on every client and lags the slider.
function previewLocally(session, name, value) {
  const doc = session.doc;
  if (!doc.object) return false;
  // A half-typed value fails validation and waits until it is whole.
  try { doc.updateSource(foundry.utils.expandObject({ [name]: value })); }
  catch { return false; }
  session.local.add(name);
  // A gobo setting changes only the image's uniforms, so the light needs no rebuild.
  if (name.startsWith(flagPrefix(FLAGS.gobo))) { refreshGobo(doc); return true; }
  // Bounce's look replans Bounce alone; rebuilding the light for it lags the sliders by most of a second.
  if (BOUNCE_LOOK.has(name) && bounce.lookChanged()) return true;
  // A look-only change rebuilds at full quality: drag-quality shadow masks snap back and flicker.
  if (isLookOnly(name)) {
    try { lookOnlyChange(() => rebuild(doc, { refreshLighting: true })); }
    catch (err) { errorOnce("lightConfig.preview", `light config | preview failed`, err); }
    return true;
  }
  // Is Darkness Source swaps the source's kind: lighting and vision initialize again, or a token's vision stays grey.
  if (name === "config.negative") {
    rebuild(doc, { initializeLighting: true, initializeVision: true, refreshLighting: true, refreshVision: true });
    return true;
  }
  // Masks are coarser during a drag; settle restores full quality once it stops.
  session.settle ??= () => {
    try { doc.object?.initializeLightSource?.(); canvas.perception?.update?.({ refreshLighting: true, refreshVision: true }); }
    catch (err) { errorOnce("lightConfig.redraw", `light config | redraw failed`, err); }
  };
  markInteracting(session.settle);
  rebuild(doc, { refreshLighting: true, refreshVision: true });
  return true;
}

// Paths where the sheet differs from the light as it was when the sheet opened.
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
  // Features that preview from the sheet's own fields (Volumetrics) show the saved values meanwhile.
  Hooks.callAll("penumbraSheetPreview", session.doc, on);
  markChanged(session);
}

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
  // A field the light has no value for starts from what the sheet shows, so "Default" counts as unchanged.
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

// After a committed change (a type switch), the light as it stands is the new starting point.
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
    // Dragging previews on this client only (previewLocally).
    if (!commit) { if (!same(current, value) && previewLocally(session, name, value)) return; if (same(current, value)) return; }
    // A field shown locally already matches the local copy, so its save skips the diff.
    const wasLocal = session.local.delete(name);
    if (same(current, value) && !wasLocal) return;
    writeLight(session.doc, { [name]: value }, wasLocal ? { diff: false } : {});
  };
  const onEvent = ev => {
    const el = ev.target?.closest?.("[name]");
    if (!el || !liveFields(root).includes(el) || el.readOnly || !game.user.isGM) return;
    const name = el.getAttribute("name");
    // Sliders and typing show at most every 40 ms; a change (release) saves.
    clearTimeout(timers.get(name));
    // A colour picker sets its own value after its parts' events, so read it on the next tick.
    if (ev.type === "change") { timers.delete(name); if (el.tagName === "COLOR-PICKER") setTimeout(() => push(el, true), 0); else push(el, true); }
    else timers.set(name, setTimeout(() => { timers.delete(name); push(el, false); }, 40));
  };
  root.addEventListener("input", onEvent, { signal: watch.signal });
  root.addEventListener("change", onEvent, { signal: watch.signal });
  root.addEventListener("submit", () => { session.submitted = true; }, { signal: watch.signal, capture: true });
  root.querySelector('button[type="submit"]')?.addEventListener("click", () => { session.submitted = true; }, { signal: watch.signal });
}

// Changes from outside the sheet join its starting point.
export function onLightUpdate(doc, changes, options) {
  if (options?.penumbraSheet) return;
  for (const session of sessions.values()) {
    if (session.doc !== doc && session.doc?.id !== doc?.id) continue;
    for (const [path, v] of Object.entries(flatChange(changes))) setPath(session.snapshot, path, clone(v));
  }
}

// Closing without saving returns the light to how it was when the sheet opened.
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

// Values are set with no input event, so the sheet saves nothing; the drop saves as core does.
export function followRadius(light) {
  if (!sessions.size || !light?.document) return;
  const id = light.document.id, c = light.document.config ?? {};
  // During a drag only the drag copy counts: the original still refreshes with its old radius and the boxes would flip.
  if (!light.isPreview && (canvas?.lighting?.preview?.children ?? []).some(p => p?.document?.id === id && !p.destroyed)) return;
  for (const s of sessions.values()) {
    if (s.doc?.id !== id || !s.root?.isConnected) continue;
    // With Preview off the light shows its opening values while the boxes hold the edits; only a drag moves them.
    if (!s.preview && !light.isPreview) continue;
    for (const k of ["dim", "bright"]) {
      const v = Number(c[k]);
      const el = s.root.querySelector(`[name="config.${k}"]`);
      if (!el || !Number.isFinite(v) || Number(el.value) === v) continue;
      el.value = v;
      for (const i of el.querySelectorAll?.("input") ?? []) i.value = v;
    }
  }
}

// The live sheet's _preview is the real document: core reads it, and core's preview steps would edit or destroy the real light.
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
