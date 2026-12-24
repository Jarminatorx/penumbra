import { FLAGS } from "../../core/flag-schema.js";
import { flagField } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import { setting, storedFlags, tintOf, previewSheet } from "../../effects/soft-shadows/config.js";
import { kit } from "../panel.js";
import { reportError } from "../../core/report.js";

// Fields are named after the flags, so the sheet saves them. A Token sheet's edits show through previewSheet and drop on
// close; the Ambient Light sheet's live session carries its own.
export function buildSheetSection(doc, ui) {
  const previews = doc.documentName === "Token";
  const f = storedFlags(doc) ?? {};
  const L = k => game.i18n.localize(`PENUMBRA.SoftShadows.Sheet.${k}`);
  const angular = typeInForce(doc) === "directional";
  const size = angular
    ? { label: L("AngularSize"), hint: L("AngularSizeHint"), max: 20, step: 0.1, placeholder: setting("directionalSize"), unit: "°" }
    : { label: L("Size"), hint: L("SizeHint"), max: 8, step: 0.05, placeholder: setting("bulbSize"), unit: L("SizeUnit") };
  // A point light's size is a diameter; a legacy radius in size shows doubled.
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
      ${ui.row(L("TintDim"), L("TintDimHint"), `<input type="checkbox" name="${flagField(FLAGS.shadows, "tintDim")}" ${f.tintDim === true ? "checked" : ""}>`, { cls: "pn-tint-dim-row" })}
    </div>
    <p class="pn-note pn-cone-note" hidden><i class="fa-solid fa-circle-info"></i>${L("ConeNote")}</p>`;

  const mode = fieldset.querySelector("select");
  const sync = () => {
    const on = mode.value !== "off";
    for (const r of fieldset.querySelectorAll(".pn-needs-on")) r.classList.toggle("pn-na", !on);
  };
  const onEdit = () => {
    sync();
    if (previews) previewSheet(doc, readSheet(fieldset, tintRow, dimBox));
  };
  const tintRow = fieldset.querySelector(`[name="${flagField(FLAGS.shadows, "tint")}"]`);
  const dimBox = fieldset.querySelector(`[name="${flagField(FLAGS.shadows, "tintDim")}"]`);
  // A colour picker sets its own value after its swatch's event, so read again once the event is done.
  const onEditSoon = () => { onEdit(); setTimeout(onEdit, 0); };
  fieldset.addEventListener("input", onEditSoon);
  fieldset.addEventListener("change", onEditSoon);
  // The light sheet moves the tint's fields out of the section, and their events then bypass the fieldset.
  for (const el of [tintRow, dimBox]) for (const t of ["input", "change"]) el?.addEventListener(t, ev => { if (!fieldset.contains(el)) onEditSoon(ev); });
  sync();
  return fieldset;
}

// Core's <color-picker> when there is one (blank = none), else text and a swatch.
function tintField(name, value, none) {
  if (globalThis.customElements?.get?.("color-picker")) return `<color-picker name="${name}" value="${value}" placeholder="${none}"></color-picker>`;
  return `<input type="text" name="${name}" value="${value}" placeholder="${none}">`;
}

function readSheet(root, tintRow = null, dimBox = null) {
  const get = k => root.querySelector(`[name="${flagField(FLAGS.shadows, k)}"]`) ?? (k === "tint" ? tintRow : null);
  const num = el => (el && el.value !== "" && Number.isFinite(Number(el.value)) ? Number(el.value) : null);
  // A <color-picker> holds its own value; otherwise its text box, then its swatch.
  const tintEl = get("tint");
  const parts = tintEl?.querySelectorAll?.("input") ?? [];
  const typed = [...parts].find(i => i.type === "text")?.value, swatch = [...parts].find(i => i.type === "color")?.value;
  const own = typeof tintEl?.value === "string" ? tintEl.value : "";
  return { mode: get("mode")?.value ?? "default", size: num(get("size")), bulb: num(get("bulb")), tint: own || typed || swatch || "", tintDim: dimBox?.checked === true };
}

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
    reportError(`soft-shadows | failed to add the Penumbra section to the token sheet`, err);
  }
}

// The Ambient Light sheet gets the section from light-sheet/index.js.
export function installTokenSheet() {
  Hooks.on("renderTokenConfig", injectTokenSheet);
}
