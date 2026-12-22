import { MODULE_ID } from "../../core/ids.js";
import { reportError } from "../../core/report.js";
import { watchSnapSetting } from "../canvas/snap.js";
import { kit } from "../panel.js";

const { makeCollapsible } = kit;

const SETTING_GROUPS = [
  ["general", "PENUMBRA.Settings.General"],
  ["softShadows", "PENUMBRA.Settings.SoftShadows"],
  ["spot", "PENUMBRA.Settings.Spot"],
  ["directional", "PENUMBRA.Settings.Directional"],
  ["volumes", "PENUMBRA.Settings.Volumes"],
  ["bounce", "PENUMBRA.Settings.Bounce"]
];

/** Penumbra's rows in the core settings window, grouped under a collapsible heading per feature. */
export function groupSettings(app, element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root) return;
  try { combineBounceTypes(root); } catch (err) { reportError(`bounce types row`, err); }
  try { watchSnapSetting(root); } catch (err) { reportError(`snapping setting`, err); }
  // A player: the light panel's settings mean nothing to them, and their four rows (Quality, Debug, Soft
  // shadows, Volumetrics) are one plain list, no headings.
  if (!game.user?.isGM) {
    for (const k of ["lightConfig.compact", "lightConfig.dragSnap"]) root.querySelector(`[name="${MODULE_ID}.${k}"]`)?.closest(".form-group")?.remove();
    try { kit.settings.compact(root, { module: MODULE_ID }); } catch (err) { reportError(`compact settings`, err); }
    return;
  }
  // The Spotlights and Directional lights switches sit with the general settings, just above Light snapping.
  const snapRow = root.querySelector(`[name="${MODULE_ID}.lightConfig.dragSnap"]`)?.closest(".form-group");
  const featureRows = ["spot.enabled", "directional.enabled"].map(k => root.querySelector(`[name="${MODULE_ID}.${k}"]`)?.closest(".form-group")).filter(Boolean);
  if (snapRow && featureRows.length) snapRow.before(...featureRows);
  const rowOf = el => el.closest(".form-group");
  const rows = new Map();   // feature -> [form-group]
  for (const el of root.querySelectorAll(`[name^="${MODULE_ID}."], [data-setting-id^="${MODULE_ID}."]`)) {
    const id = el.dataset?.settingId ?? el.getAttribute("name");
    let feature = id.slice(MODULE_ID.length + 1).split(".")[0];
    // The light panel's settings, and the Spotlights / Directional lights switches, sit with the general ones.
    if (["lightConfig", "spot", "directional"].includes(feature)) feature = "general";
    const row = el.dataset?.settingId ? el : rowOf(el);
    if (!row) continue;
    if (!rows.has(feature)) rows.set(feature, []);
    if (!rows.get(feature).includes(row)) rows.get(feature).push(row);
  }
  for (const [feature, labelKey] of SETTING_GROUPS) {
    const list = rows.get(feature);
    if (!list?.length || list[0].previousElementSibling?.dataset?.pnFeature === feature) continue;
    const head = document.createElement("h4");
    head.className = "pn-settings-head";
    head.dataset.pnFeature = feature;
    head.textContent = game.i18n.localize(labelKey);
    list[0].before(head);
    const key = `set:${feature}`;
    makeCollapsible(app, head, () => list, key);
  }
  // Penumbra's rows as compact lines, their descriptions behind a (?) (kit 1.6). The headings and the Default Wall
  // Height slider stay as they are.
  try { kit.settings.compact(root, { module: MODULE_ID }); } catch (err) { reportError(`compact settings`, err); }
  attachSettingsMenu(root, rows);
}

/**
 * Directional lights bounce / Spotlights bounce / Point lights bounce, as one row of three tick boxes ("Bounce by
 * default: Directional, Spot, Point"). The boxes themselves are moved, so the form saves them as before.
 */
function combineBounceTypes(root) {
  if (root.querySelector(".pn-bounce-types")) return;
  const lightTypes = ["directional", "spot", "point"];
  const boxes = lightTypes.map(k => root.querySelector(`[name="${MODULE_ID}.bounce.${k}"]`));
  if (boxes.some(b => !b)) return;
  const old = boxes.map(b => b.closest(".form-group"));
  const L = k => game.i18n.localize(`PENUMBRA.Bounce.Types.${k}`);
  const row = document.createElement("div");
  row.className = "form-group pn-bounce-types";
  row.innerHTML = `<label>${L("Label")}</label><div class="form-fields"></div><p class="hint">${L("Hint")}</p>`;
  const fields = row.querySelector(".form-fields");
  boxes.forEach((box, i) => {
    const lab = document.createElement("label");
    lab.className = "pn-bounce-type";
    lab.append(box, ` ${L(`${lightTypes[i]}.Short`)}`);
    fields.append(lab);
  });
  old[0]?.before(row);
  for (const r of old) if (r && r !== row) r.remove();
}

/*
 * Right-click a Penumbra setting in the settings window: reset it to its default. Right-click a Penumbra heading:
 * reset that whole section. Like Foundry's own Reset Defaults (which resets every option on the page), nothing is
 * kept until Save Changes. Shift + right-click: the browser's own menu.
 */
function settingDefault(name) {
  const cfg = game.settings.settings?.get?.(name);
  return cfg ? { cfg, value: cfg.default } : null;
}
function shownValue(cfg, v) {
  if (typeof v === "boolean") return game.i18n.localize(`PENUMBRA.FieldMenu.${v ? "On" : "Off"}`);
  if (cfg?.choices && v in cfg.choices) return game.i18n.localize(cfg.choices[v]);
  return String(v ?? "");
}
function settingNow(el) {
  if (el.type === "checkbox") return !!el.checked;
  const v = el.value;
  return v !== "" && Number.isFinite(Number(v)) && typeof v === "string" ? Number(v) : v;
}
function attachSettingsMenu(root, rows) {
  root._pnSettingsMenu?.abort();
  const watch = root._pnSettingsMenu = new AbortController();
  const fieldsIn = el => [...el.querySelectorAll(`[name^="${MODULE_ID}."]`)].filter(f => f.tagName !== "BUTTON" && settingDefault(f.getAttribute("name")));
  const differs = f => { const d = settingDefault(f.getAttribute("name")); return String(settingNow(f)) !== String(d.value); };
  const reset = f => { const d = settingDefault(f.getAttribute("name")); kit.setFieldValue(f, d.value); };
  const L = k => game.i18n.localize(`PENUMBRA.SettingsMenu.${k}`);
  root.addEventListener("contextmenu", ev => {
    if (ev.shiftKey) return;
    const head = ev.target.closest?.(".pn-settings-head");
    if (head) {
      const all = (rows.get(head.dataset.pnFeature) ?? []).flatMap(fieldsIn).filter(f => !f.disabled);
      if (!all.length) return;
      ev.preventDefault();
      kit.menu.open(ev.clientX, ev.clientY, [{ label: L("SectionDefault"), icon: "fa-solid fa-rotate-left", disabled: !all.some(differs), action: () => all.forEach(reset) }]);
      return;
    }
    const row = ev.target.closest?.(".form-group");
    if (!row) return;
    const inRow = fieldsIn(row);
    if (!inRow.length) return;
    // The field under the pointer (a tick box's own label in the bounce row), else the row's first.
    const f = inRow.find(x => x === ev.target || x.contains(ev.target) || x.closest("label")?.contains(ev.target)) ?? inRow[0];
    const d = settingDefault(f.getAttribute("name"));
    ev.preventDefault();
    kit.menu.open(ev.clientX, ev.clientY, [{ label: game.i18n.format("PENUMBRA.SettingsMenu.ResetDefault", { value: shownValue(d.cfg, d.value) }),
      icon: "fa-solid fa-rotate-left", disabled: f.disabled || !differs(f), action: () => reset(f) }]);
  }, { signal: watch.signal });
}
