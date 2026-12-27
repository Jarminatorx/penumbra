import { MODULE_ID } from "../../core/ids.js";
import { isRunning } from "../../host/lifecycle/feature.js";
import { typeInForce } from "../../host/scene/lights.js";
import { hosts, liveLightSheet, offerHost } from "../../../node_modules/panel-kit/host/index.js";

const TEMPLATE = `modules/${MODULE_ID}/templates/light-tab.hbs`;
const CORE_SHEET = "core.AmbientLightConfig";

// Penumbra's tabs in their order after Light Animation. `cls` marks the tab's section.
export const OWN_TABS = [
  { id: "volumes", icon: "fa-solid fa-smog", label: "PENUMBRA.Volumes.Tab", cls: "pv-tab" },
  { id: "gobo", icon: "fa-solid fa-shapes", label: "PENUMBRA.Gobo.Section", cls: "pn-gobo-tab" }
];

export function hasOwnTab(id, doc) {
  if (!game.user.isGM || typeInForce(doc) === "target") return false;
  return id !== "volumes" || isRunning("volumes");
}

const lackedTabs = doc => OWN_TABS.map(({ id }) => id).filter(id => !hasOwnTab(id, doc));

/** Runs as the module loads, before any copy of the kit is asked for the host. */
export function offerLightWindow() {
  offerHost({
    module: MODULE_ID,
    words: {
      get rejected() { return game.i18n.localize("PENUMBRA.LightConfig.Rejected"); },
      get restore() { return game.i18n.localize("PENUMBRA.LightConfig.RestoreFailed"); }
    }
  });
}

/** What the kit knows of an open light window. */
export const windowOf = app => hosts().of(app);

function lightSheet(Base) {
  return class PenumbraLightConfig extends liveLightSheet(Base) {
    // Read afresh, so a part that another module gives Foundry's sheet shows here too.
    static get PARTS() {
      const { tabs, basic, animation, ...rest } = super.PARTS;
      const own = Object.fromEntries(OWN_TABS.map(({ id, cls }) => [id, { template: TEMPLATE, classes: [cls] }]));
      return { tabs, basic, animation, ...own, ...rest };
    }
    static get TABS() {
      const { sheet, ...groups } = super.TABS;
      const own = OWN_TABS.map(({ id, icon, label }) => ({ id, icon, label }));
      return { ...groups, sheet: { ...sheet, tabs: sheet.tabs.flatMap(tab => (tab.id === "animation" ? [tab, ...own] : [tab])) } };
    }

    _configureRenderParts(options) {
      const parts = super._configureRenderParts(options);
      for (const id of lackedTabs(this.document)) delete parts[id];
      return parts;
    }
    _getTabsConfig(group) {
      const config = super._getTabsConfig(group), lacked = lackedTabs(this.document);
      return config && { ...config, tabs: config.tabs.filter(({ id }) => !lacked.includes(id)) };
    }
    async _preparePartContext(partId, context, options) {
      const prepared = await super._preparePartContext(partId, context, options);
      return OWN_TABS.some(({ id }) => id === partId) ? { ...prepared, tab: prepared.tabs[partId] } : prepared;
    }
  };
}

let sheetId = null;
export function registerLightSheet() {
  const Sheet = lightSheet(foundry.applications.sheets.AmbientLightConfig);
  sheetId = `${MODULE_ID}.${Sheet.name}`;
  foundry.applications.apps.DocumentSheetConfig.registerSheet(CONFIG.AmbientLight.documentClass, MODULE_ID, Sheet, { label: "PENUMBRA.LightConfig.SheetName" });
}

// Of two sheets registered with `makeDefault` the last one wins, so Penumbra's takes the place of Foundry's own alone:
// another module's sheet, and the sheet a GM chose, stay.
export function preferLightSheet() {
  const sheets = CONFIG.AmbientLight.sheetClasses.base;
  const chosen = game.settings.get("core", "sheetClasses").AmbientLight?.base;
  const current = Object.values(sheets).find(sheet => sheet.default);
  if (sheets[chosen] || (current && current.id !== CORE_SHEET)) return;
  for (const sheet of Object.values(sheets)) sheet.default = sheet.id === sheetId;
}
