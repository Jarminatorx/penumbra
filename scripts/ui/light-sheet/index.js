import { MODULE_ID } from "../../core/ids.js";
import { errorOnce, reportError } from "../../core/report.js";
import { defineFeature, isRunning } from "../../host/lifecycle/feature.js";
import { onLightEvent } from "../../host/scene/light-events.js";
import { lightType } from "../../host/scene/lights.js";
import { describeTree } from "../../light/marker/control-icon.js";
import * as follow from "../../light/animate/follow.js";
import * as fieldMenu from "./field-menu.js";
import { bindGoboPreview, installGoboPreview } from "./gobo-preview.js";
import { snapLights } from "../canvas/snap.js";
import { buildTypeSection, convertLight, effectiveType } from "./type.js";
import * as macros from "./macros.js";
import { kit } from "../panel.js";
import * as presets from "./presets.js";
import { buildSheetSection as buildBounce } from "../sections/bounce.js";
import { buildSheetSection as buildDirectional } from "../sections/directional.js";
import { addSheetRow as addFollowRow } from "../sections/follow.js";
import { buildSheetSection as buildGobo, panelRows as goboPanelRows } from "../sections/gobo.js";
import { buildSheetSection as buildSoftShadows, installTokenSheet } from "../sections/soft-shadows.js";
import { buildSheetSection as buildSpot } from "../sections/spot.js";
import { installVolumesTab } from "../sections/volumes.js";
import { groupSettings } from "../settings/window.js";
import { addBrightnessRow, markIgnored, minimalTargetSheet, moveGrading, nestNameRow, placeSections, placeTintRow, removeAdvancedReset, renameSheet, watchSoftRelevance } from "./layout.js";
import { followRadius, onLightUpdate, onSheetClose, replaceCorePreview, startSession } from "./session.js";

// The look and behaviour come from the panel kit; everything here is about lights.
const { refit } = kit;
const sectionUI = kit.ui;

const hintsToTooltips = content => kit.compact.hintsToTooltips(content);
const removeDuplicateSections = root => kit.compact.removeDuplicateSections(root);
const makeDialogCollapsibles = (app, content) => kit.compact.makeDialogCollapsibles(app, content);

// A kept section keeps its unsaved input; a section built for another type is rebuilt.
function penumbraSections(app, root, doc) {
  const out = [];
  if (!game.user.isGM) return out;
  const sheetType = effectiveType(doc);
  const keep = (selector, wanted, build) => {
    let el = root.querySelector(selector);
    if (el && (!wanted || el.dataset.pnLightType !== sheetType)) { el.remove(); el = null; }
    if (!wanted) return;
    if (!el) { el = build(); el.dataset.pnLightType = sheetType; sectionUI.finish(app, root, el); }
    out.push(el);
  };
  keep(".pn-type", sheetType !== "target", () => buildTypeSection(app, doc, sheetType));
  keep("fieldset.pn-spot", sheetType === "spot", () => buildSpot(doc, sectionUI));
  keep("fieldset.pn-directional", sheetType === "directional", () => buildDirectional(doc, sectionUI));
  keep("fieldset.pn-gobo", sheetType === "directional" || sheetType === "spot" || sheetType === "point", () => buildGobo(doc, sectionUI, sheetType));
  keep("fieldset.pn-bounce", ["directional", "spot", "point"].includes(sheetType) && isRunning("bounce"), () => buildBounce(doc, sectionUI));
  keep("fieldset.pn-soft-shadows", isRunning("softShadows") && sheetType !== "target", () => buildSoftShadows(doc, sectionUI));
  keep(".pn-macro-section", sheetType !== "target", () => buildMacroSection(doc));
  return out;
}

function buildMacroSection(doc) {
  const box = document.createElement("div");
  box.className = "pn-section pn-plain pn-macro-section";
  box.dataset.pnKey = "pn:macro";
  box.append(macros.buildRow(doc));
  return box;
}

function onRender(app, element) {
  const root = element instanceof HTMLElement ? element : element?.[0] ?? app?.element;
  const doc = app?.document;
  if (!root || !doc) return;
  const compact = !!game.settings.get(MODULE_ID, "lightConfig.compact");

  // A microtask runs after every other render hook and before the browser paints.
  queueMicrotask(() => {
    try {
      const content = root.querySelector(".window-content") ?? root;
      const form = root.tagName === "FORM" ? root : root.querySelector("form") ?? root;
      removeDuplicateSections(root);
      const basic = content.querySelector('.tab[data-tab="basic"]');
      const sections = penumbraSections(app, root, doc);
      const sheetType = effectiveType(doc);

      // A re-render of the Basic part drops Penumbra's sections; they rebuild from the document.
      removeAdvancedReset(content);
      const grading = sheetType !== "target" ? moveGrading(app, content, basic) : null;
      placeSections({ content, form, basic, sections, grading, app });
      if (sheetType !== "target") addBrightnessRow(basic ?? form);
      if (sheetType !== "target") placeTintRow(basic ?? form, sections.find(x => x.classList.contains("pn-soft-shadows")));
      // Elevation spans -10 to 100 squares, with 5 at halfway and 0 at 15% of the travel.
      const elevation = (basic ?? form).querySelector('input[name="elevation"]');
      const d = canvas?.dimensions?.distance || 5;
      if (elevation) kit.weighted(elevation, { min: -10 * d, max: 100 * d, curve: { mid: 5 * d }, zeroAt: 0.15, snap: "near0" });
      if (game.user.isGM) addFollowRow(basic ?? form, doc);

      root.classList.toggle("pn-compact", compact);
      if (compact) {
        hintsToTooltips(content);
        makeDialogCollapsibles(app, content);
        kit.compact.pinFooter(root);   // Preview and Update always in view
      }
      const typeSection = sections.find(s => s.classList.contains("pn-type"));
      nestNameRow(basic ?? form, typeSection);
      // The Light type section and the tab bar pin together at the top.
      const nav = [...content.querySelectorAll("nav.tabs, nav.sheet-tabs")].find(n => !n.closest(".tab"));
      if (compact) kit.compact.pinTop(root, typeSection && nav ? [typeSection, nav] : []);

      markIgnored(root, doc, sheetType);
      minimalTargetSheet(app, root, sheetType);
      const soft = sections.find(s => s.classList.contains("pn-soft-shadows"));
      if (soft) watchSoftRelevance(root, soft, sheetType);
      renameSheet(app, root, sheetType);
      startSession(app, root, doc);
      // Tabs differ in height, so a tab change refits the window.
      if (!root.dataset.pnTabRefit) {
        root.dataset.pnTabRefit = "1";
        root.addEventListener("click", ev => {
          if (ev.target.closest?.("nav [data-tab]")) requestAnimationFrame(() => refit(app));
        });
      }
      // Bound on every render, wherever the section is.
      try { const gf = root.querySelector("fieldset.pn-gobo"); if (gf?.querySelector(".pn-pv-card")) bindGoboPreview(app, gf); }
      catch (err) { errorOnce("lightConfig.goboPreview", `light config | gobo preview`, err); }
      // The scroll position survives re-renders (a type change, a preset).
      kit.keepScroll(app, root);
      refit(app);
    } catch (err) {
      reportError(`light config | failed to lay out the light sheet`, err);
    }
  });
}

// debugDrag arms a one-shot report of the next dragged light preview's display tree.
let dragWatch = false;
export function debugDrag() {
  dragWatch = true;
  console.log(`${MODULE_ID} | drag report armed: drag a spotlight or directional light now`);
}

function onRefreshForDrag(light) {
  if (!dragWatch || !light?.isPreview || lightType(light.document) === "point") return;
  dragWatch = false;
  const report = {
    light: light.document?.id, lightType: lightType(light.document),
    radius: { bright: light.document?.config?.bright, dim: light.document?.config?.dim },
    preview: describeTree(light, 4),
    previewLayer: describeTree(canvas.lighting?.preview, 1),
    original: describeTree(canvas.lighting?.get?.(light.document?.id), 2)
  };
  console.log(`${MODULE_ID} | drag report`, report);
  console.log(JSON.stringify(report));
}

function init() {
  kit.installStyles();
  follow.useMenu(kit.menu);
  installGoboPreview({ rows: goboPanelRows, defaultOf: (doc, name, el) => (name ? fieldMenu.defaultFor(doc, name, el) : null) });
  replaceCorePreview();
  snapLights();
  onLightEvent("refreshAmbientLight", "lightConfig.drag", onRefreshForDrag);
  onLightEvent("refreshAmbientLight", "lightConfig.radius", followRadius);
  if (isRunning("softShadows")) installTokenSheet();
  if (isRunning("volumes")) installVolumesTab();
  Hooks.on("renderAmbientLightConfig", onRender);
  Hooks.on("closeAmbientLightConfig", onSheetClose);
  onLightEvent("updateAmbientLight", "lightConfig.saved", onLightUpdate, { everyScene: true });
  Hooks.on("renderSettingsConfig", groupSettings);
}

export const feature = defineFeature({
  id: "lightConfig",
  init,
  api: {
    debugDrag,
    presets: { builtins: presets.BUILTINS, list: () => presets.userPresets({ fresh: true }), capture: presets.capture, apply: (doc, preset) => presets.applyPreset(doc?.document ?? doc, preset, { convert: convertLight }) },
    macros: { run: macros.run, installExamples: macros.installExamples, examples: macros.EXAMPLES }
  }
});

