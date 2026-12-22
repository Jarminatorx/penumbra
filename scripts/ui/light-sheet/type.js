import { reportError } from "../../core/report.js";
import { isRunning } from "../../host/lifecycle/feature.js";
import { typeInForce } from "../../host/scene/lights.js";
import * as directional from "../../light/types/directional/create.js";
import { makeOrdinary, makeSpotlight } from "../../light/types/spot/create.js";
import { kit } from "../panel.js";
import * as presets from "./presets.js";
import { rebase } from "./session.js";
import { setVisualized, visualized } from "../../light/marker/visualize.js";

const { escapeAttr } = kit;

/**
 * The type a light's sheet is laid out for: the type in force, as the effects take it. With Spotlights off a
 * target has no spotlight to belong to, so its sheet is an ordinary light's.
 */
export function effectiveType(doc) {
  const sheetType = typeInForce(doc);
  return sheetType === "target" && !isRunning("spot") ? "point" : sheetType;
}

/** Turn a light into another Penumbra type ("point", "spot", "directional"). Writes at once. */
export async function convertLight(doc, to) {
  const from = effectiveType(doc);
  if (from === to || from === "target") return;
  if (from === "spot") await makeOrdinary(doc);
  if (from === "directional") await directional.makeOrdinary(doc);
  if (to === "spot") await makeSpotlight(doc);
  if (to === "directional") await directional.makeDirectional(doc);
}

/**
 * The Light type section: Point (core) / Spotlight / Directional, as one row
 * of buttons (only the types whose feature is on). Clicking converts the light
 * at once and redraws the sheet. A spotlight target shows a note instead.
 */
export function buildTypeSection(app, doc, sheetType) {
  const L = k => game.i18n.localize(`PENUMBRA.LightConfig.${k}`);
  // A plain row (no legend, not collapsible): the first thing in the sheet.
  const fieldset = document.createElement("div");
  fieldset.className = "pn-section pn-type pn-plain";
  fieldset.dataset.pnKey = "pn:type";   // no legend, so finish() doesn't make it collapsible
  const lightTypes = [["point", "fa-solid fa-lightbulb", L("TypePoint"), L("TypePointHint")]];
  if (isRunning("spot")) lightTypes.push(["spot", "penumbra-icon penumbra-icon-spot", L("TypeSpot"), L("TypeSpotHint")]);
  if (isRunning("directional")) lightTypes.push(["directional", "penumbra-icon penumbra-icon-directional", L("TypeDirectional"), L("TypeDirectionalHint")]);
  const seg = lightTypes.length > 1 ? `<div class="pn-seg" role="group">${lightTypes.map(([k, icon, label, hint]) =>
    `<button type="button" data-pn-light-type="${k}" class="${k === sheetType ? "pn-active" : ""}" aria-pressed="${k === sheetType}" data-tooltip="${escapeAttr(hint)}"><i class="${icon}"></i>${label}</button>`).join("")}</div>` : "";
  // Visualize: this light's workings drawn on the canvas (this client, not saved).
  const on = visualized.has(doc.id);
  const viz = `<button type="button" class="pn-visualize${on ? " pn-active" : ""}" aria-pressed="${on}" data-tooltip="${escapeAttr(L("VisualizeHint"))}"><i class="fa-solid fa-draw-polygon"></i>${L("Visualize")}</button>`;
  fieldset.innerHTML = `<div class="pn-type-row"><span class="pn-type-label">${L("Type")}</span>${seg}${viz}</div>`;
  // The Preset row under it (a tool for the whole light; it writes at once). The Macro row is its own section, last.
  const available = k => k === "point" || (k === "spot" && isRunning("spot")) || (k === "directional" && isRunning("directional"));
  fieldset.append(presets.buildRow(doc, { convert: convertLight, available, rerender: () => { rebase(app); app.render?.(); } }));
  fieldset.querySelector(".pn-visualize").addEventListener("click", ev => {
    ev.preventDefault();
    const b = ev.currentTarget;
    const next = !visualized.has(doc.id);
    setVisualized(doc.id, next);
    b.classList.toggle("pn-active", next);
    b.setAttribute("aria-pressed", String(next));
  });
  fieldset.querySelector(".pn-seg")?.addEventListener("click", async ev => {
    const button = ev.target.closest("button[data-pn-light-type]");
    if (!button || button.dataset.pnLightType === sheetType) return;
    ev.preventDefault();
    for (const b of fieldset.querySelectorAll("button")) b.disabled = true;
    try {
      await convertLight(doc, button.dataset.pnLightType);
      rebase(app);
      app.render?.();
    } catch (err) {
      reportError(`light config | failed to change the light's type`, err);
      ui.notifications?.error(game.i18n.localize("PENUMBRA.LightConfig.TypeError"));
      for (const b of fieldset.querySelectorAll("button")) b.disabled = false;
    }
  });
  return fieldset;
}
