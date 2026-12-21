import { MODULE_ID } from "../../core/ids.js";
import { FLAGS } from "../../core/flag-schema.js";
import { flagField } from "../../host/flags.js";
import { kindInForce } from "../../host/lights.js";
import { setting, storedFlags, tintOf, sheetPreview, previewOff, refreshLights } from "../../effects/soft-shadows/config.js";
import { kit } from "../panel.js";

/**
 * The Penumbra – Soft Shadows section for a light or token sheet, as a
 * fieldset element in the compact Penumbra style (see light-config.js). Its
 * fields are named after the flags, so the sheet saves them; edits preview
 * live while the sheet is open and are dropped on close.
 * @param {object} ui  helpers from light-config.js ({ row, select, number, tip, help })
 */
export function buildSheetSection(doc, ui) {
  const f = storedFlags(doc) ?? {};
  const L = k => game.i18n.localize(`PENUMBRA.SoftShadows.Sheet.${k}`);
  const angular = kindInForce(doc) === "directional";
  const size = angular
    ? { label: L("AngularSize"), hint: L("AngularSizeHint"), max: 20, step: 0.1, placeholder: setting("directionalSize"), unit: "°" }
    : { label: L("Size"), hint: L("SizeHint"), max: 8, step: 0.05, placeholder: setting("bulbSize"), unit: L("SizeUnit") };
  // Point lights: a diameter (an older radius shows doubled; saving writes the diameter).
  const sizeKey = angular ? "size" : "bulb";
  const sizeVal = angular ? f.size : (f.bulb ?? (f.size === null || f.size === undefined || f.size === "" ? null : Number(f.size) * 2));
  const val = v => (v === null || v === undefined ? "" : v);
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-soft-shadows";
  fieldset.dataset.pnKey = "pn:shadows";
  fieldset.innerHTML = `
    <legend><i class="fa-solid fa-circle-half-stroke pn-icon"></i>${L("Legend")}</legend>
    <div class="pn-grid">
      ${ui.row(L("Mode"), L("ModeHint"), ui.select(flagField(FLAGS.shadows, "mode"), f.mode === "off" ? "off" : "default",
        [["default", L("On")], ["off", L("Off")]]))}
      ${ui.row(size.label, size.hint, ui.range(flagField(FLAGS.shadows, sizeKey), val(sizeVal), 0, size.max, size.step, size.unit, { placeholder: size.placeholder }), { cls: "pn-needs-on" })}
      ${ui.row(L("Tint"), L("TintHint"), tintField(flagField(FLAGS.shadows, "tint"), tintOf(f.tint), L("TintNone")), { cls: "pn-tint-row" })}
    </div>
    <p class="pn-note pn-cone-note" hidden><i class="fa-solid fa-circle-info"></i>${L("ConeNote")}</p>`;

  // Live preview while the sheet is open; dim the size / darkness rows when off.
  const mode = fieldset.querySelector("select");
  const sync = () => {
    const on = mode.value !== "off";
    for (const r of fieldset.querySelectorAll(".pn-needs-on")) r.classList.toggle("pn-na", !on);
  };
  const onEdit = () => {
    sync();
    if (previewOff.has(doc.uuid)) return;   // the sheet's Preview is off: show the saved values
    sheetPreview.set(doc.uuid, readSheet(fieldset, tintRow));
    refreshLights();
  };
  // The Shadow Tint field: the light sheet moves it to Light Appearance (0.52.2), so it's watched where it is.
  const tintRow = fieldset.querySelector(`[name="${flagField(FLAGS.shadows, "tint")}"]`);
  // 0.52.1: also once the event is done, so a colour picker's own value (set after its swatch's event) is read.
  const onEditSoon = () => { onEdit(); setTimeout(onEdit, 0); };
  fieldset.addEventListener("input", onEditSoon);
  fieldset.addEventListener("change", onEditSoon);
  // Moved out of the section, its events no longer pass through it.
  for (const t of ["input", "change"]) tintRow?.addEventListener(t, ev => { if (!fieldset.contains(tintRow)) onEditSoon(ev); });
  sync();
  return fieldset;
}

/** Shadow Tint's colour field: core's <color-picker> when there is one (blank = none), else text and a swatch. */
function tintField(name, value, none) {
  if (globalThis.customElements?.get?.("color-picker")) return `<color-picker name="${name}" value="${value}" placeholder="${none}"></color-picker>`;
  return `<input type="text" name="${name}" value="${value}" placeholder="${none}">`;
}

/** Read our fields from a sheet section (for the live preview). */
function readSheet(root, tintRow = null) {
  const get = k => root.querySelector(`[name="${flagField(FLAGS.shadows, k)}"]`) ?? (k === "tint" ? tintRow : null);
  const num = el => (el && el.value !== "" && Number.isFinite(Number(el.value)) ? Number(el.value) : null);
  // Shadow Tint: core's <color-picker> (its own value; else its text box, else its swatch) or the plain text box.
  const tintEl = get("tint");
  const parts = tintEl?.querySelectorAll?.("input") ?? [];
  const typed = [...parts].find(i => i.type === "text")?.value, swatch = [...parts].find(i => i.type === "color")?.value;
  const own = typeof tintEl?.value === "string" ? tintEl.value : "";
  return { mode: get("mode")?.value ?? "default", size: num(get("size")), bulb: num(get("bulb")), tint: own || typed || swatch || "" };
}

/** Add the section to the Token sheet's Light tab. */
function injectTokenSheet(app, element) {
  try {
    const doc = app.document;
    if (!doc || !game.user.isGM) return;
    const root = element instanceof HTMLElement ? element : element?.[0];
    if (!root || root.querySelector("fieldset.pn-soft-shadows")) return;
    const section = buildSheetSection(doc, kit.ui);
    const target = root.querySelector('.tab[data-tab="light"]');
    if (target) target.append(section);
    else {
      const form = root.tagName === "FORM" ? root : root.querySelector("form") ?? root;
      const footer = form.querySelector(":scope > footer, .form-footer");
      if (footer) footer.before(section);
      else form.append(section);
    }
    kit.ui.finish(app, root, section);
    app.setPosition?.({ height: "auto" });
  } catch (err) {
    console.error(`${MODULE_ID} | soft-shadows | failed to add the Penumbra section to the token sheet`, err);
  }
}

/** The Token sheet's Light tab gets the section here; the Ambient Light sheet gets it from light-config.js. */
export function installTokenSheet() {
  Hooks.on("renderTokenConfig", injectTokenSheet);
}
