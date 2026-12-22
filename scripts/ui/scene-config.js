/**
 * Penumbra's part of the Scene config sheet: per-scene overrides of the
 * world's defaults (world → scene → light).
 * - Bounce: which types of light bounce here, and the look (form fields named
 *   flags.penumbra.bounce.*, saved by core's Save; blank = the world's).
 * - Volumetrics: whether this scene has its own default look, and a button to
 *   drop it.
 * Shown to GMs only, in the tab holding the scene's darkness (else at the end
 * of the form), and only for features that run.
 */

import { defineFeature, isRunning } from "../host/feature.js";
import { kit, sectionUI } from "./light-config.js";
import * as bounce from "../effects/bounce/index.js";
import { buildSceneSection as buildBounceRows, sceneSectionValues as bounceValues } from "./sections/bounce.js";
import * as volumes from "../effects/volumes/index.js";
import { buildSceneSection as buildVolumesRow } from "./sections/volumes.js";

const T = k => game.i18n.localize(k);

/** Where the section goes: the darkness field's tab, or the lighting / environment tab, or the form. */
function placeIn(root) {
  const darkness = root.querySelector('[name="environment.darknessLevel"], [name="darkness"]');
  const tab = darkness?.closest(".tab")
    ?? root.querySelector('.tab[data-tab="environment"], .tab[data-tab="lighting"]');
  if (tab) return { parent: tab, before: null };
  const form = root.querySelector("form") ?? root;
  return { parent: form, before: form.querySelector(":scope > .form-footer, :scope > footer") };
}

function build(scene) {
  const parts = [];
  if (isRunning("bounce")) parts.push([`<i class="fa-solid fa-sun pn-icon"></i>${T("PENUMBRA.Bounce.SceneLegend")}`, buildBounceRows(scene, sectionUI)]);
  if (isRunning("volumes")) parts.push([`<i class="fa-solid fa-smog pn-icon"></i>${T("PENUMBRA.SceneConfig.Volumes")}`, buildVolumesRow(scene, sectionUI)]);
  if (!parts.length) return null;
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-scene";
  fieldset.innerHTML = `<legend>${T("PENUMBRA.SceneConfig.Legend")}</legend>`;
  for (const [head, body] of parts) {
    const h = document.createElement("div");
    h.className = "pn-scene-head";
    h.innerHTML = head;
    fieldset.append(h, body);
  }
  return fieldset;
}

export function onRenderSceneConfig(app, html) {
  const root = html instanceof HTMLElement ? html : html?.[0] ?? app?.element;
  const scene = app?.document ?? app?.object;
  if (!root || !scene || !game.user?.isGM) return;
  if (root.querySelector("fieldset.pn-scene")) return;   // still there (a partial re-render kept it)
  const fieldset = build(scene);
  if (!fieldset) return;
  const { parent, before } = placeIn(root);
  if (before) before.before(fieldset); else parent.appendChild(fieldset);
  kit.linkSliders(fieldset);
  previewBounce(scene, fieldset.querySelector(".pn-scene-bounce"));
}

let previewed = null;

/** The viewed scene's Bounce rows show on the canvas as they change, as the world's settings and a light's do. */
function previewBounce(scene, rows) {
  if (!rows || scene !== canvas?.scene) return;
  const show = () => {
    previewed = scene;
    bounce.previewScene(bounceValues(rows));
    bounce.lookChanged();
  };
  rows.addEventListener("input", show);
  rows.addEventListener("change", show);
}

function endPreview(app) {
  if (!previewed || (app?.document ?? app?.object) !== previewed) return;
  previewed = null;
  bounce.previewScene(null);
  bounce.lookChanged();
}

function init(host) {
  host.on("renderSceneConfig", onRenderSceneConfig);
  host.on("closeSceneConfig", endPreview);
}

export const feature = defineFeature({ id: "sceneConfig", init });

export const _test = { onRenderSceneConfig, placeIn };
