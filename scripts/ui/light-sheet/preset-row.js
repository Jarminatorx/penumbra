import { reportError } from "../../core/report.js";
import { FLAGS } from "../../core/flag-schema.js";
import { flagField, readFlag } from "../../host/scene/flags.js";
import { kit } from "../panel.js";
import { BUILTINS, applyPreset, capture, hasName, isBuiltin, removeUserPreset, storePresets, userPresets } from "./presets.js";

const L = k => game.i18n.localize(`PENUMBRA.Presets.${k}`);
const F = (k, d) => game.i18n.format(`PENUMBRA.Presets.${k}`, d);
const esc = kit.escapeHtml;

async function askName(current) {
  return foundry.applications.api.DialogV2.prompt({
    window: { title: L("SaveTitle") },
    content: `<div class="form-group"><label>${L("Name")}</label><input type="text" name="pnPresetName" value="${esc(current)}" autofocus></div>`,
    ok: { label: L("Save"), callback: (event, button) => button.form.elements.pnPresetName.value.trim() },
    rejectClose: false
  });
}

async function confirmDelete(name) {
  const yes = await foundry.applications.api.DialogV2.confirm({ window: { title: L("DeleteTitle") }, content: `<p>${F("DeleteConfirm", { name: esc(name) })}</p>`, rejectClose: false });
  return yes === true;
}

function pickFile() {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = ".json,application/json";
    input.addEventListener("change", () => resolve(input.files[0] ?? null), { once: true });
    input.click();
  });
}

const option = (value, name) => `<option value="${esc(value)}">${esc(name)}</option>`;

async function fillSelect(select, available) {
  const mine = await userPresets();
  const built = BUILTINS.filter(p => available(p.kind));
  select.insertAdjacentHTML("beforeend",
    `<optgroup label="${esc(L("Builtin"))}">${built.map(p => option(`b:${p.id}`, p.name)).join("")}</optgroup>`
    + (mine.length ? `<optgroup label="${esc(L("Mine"))}">${mine.map(p => option(`u:${p.name}`, p.name)).join("")}</optgroup>` : ""));
}

async function chosenPreset(value) {
  if (value.startsWith("b:")) return BUILTINS.find(p => `b:${p.id}` === value);
  return (await userPresets()).find(p => `u:${p.name}` === value);
}

async function applyChosen(row, doc, opts) {
  const preset = await chosenPreset(row.querySelector("select").value);
  if (!preset) return;
  const busy = on => { for (const el of row.querySelectorAll("select, button")) el.disabled = on; };
  busy(true);
  try {
    await applyPreset(doc, preset, opts);
    opts.rerender();
  } catch (err) {
    reportError(`presets | couldn't apply ${preset.name}`, err);
    ui.notifications.error(L("ApplyError"));
  }
  busy(false);
}

const suggestedName = doc => readFlag(doc, FLAGS.preset) ?? doc.name ?? "";

async function saveAs(doc, name, rerender) {
  try {
    await storePresets([capture(doc, name)]);
    await doc.update({ [flagField(FLAGS.preset)]: name });
    ui.notifications.info(F("Saved", { name }));
    rerender();
  } catch (err) { reportError(`presets | save failed`, err); ui.notifications.error(L("SaveError")); }
}

async function onSave(doc, rerender) {
  const name = await askName(suggestedName(doc));
  if (!name) return;
  if (isBuiltin(name)) { ui.notifications.warn(L("BuiltinName")); return; }
  await saveAs(doc, name, rerender);
}

async function onDelete(select, rerender) {
  const v = select.value;
  if (!v.startsWith("u:")) { ui.notifications.warn(L("DeletePick")); return; }
  const name = v.slice(2);
  if (!(await confirmDelete(name))) return;
  try { await removeUserPreset(name); ui.notifications.info(F("Deleted", { name })); rerender(); }
  catch (err) { reportError(`presets | delete failed`, err); ui.notifications.error(L("SaveError")); }
}

async function onExport() {
  const list = await userPresets();
  if (!list.length) { ui.notifications.warn(L("NothingToExport")); return; }
  foundry.utils.saveDataToFile(JSON.stringify({ version: 1, presets: list }, null, 2), "application/json", "penumbra-presets.json");
}

// A file holds a bare list, or { presets }.
const listIn = json => (Array.isArray(json) ? json : json?.presets ?? []);
const hasNameAndConfig = p => hasName(p) && !!p.config;

// A preset with a built-in's name is left out: the built-in keeps its name.
function tellImported(stored, leftOut) {
  if (stored) ui.notifications.info(F("Imported", { n: stored }));
  if (leftOut) ui.notifications.warn(F("ImportLeftOut", { n: leftOut }));
}

async function onImport(rerender) {
  const file = await pickFile();
  if (!file) return;
  try {
    const found = listIn(JSON.parse(await file.text())).filter(hasNameAndConfig);
    if (!found.length) { ui.notifications.warn(L("ImportNone")); return; }
    const list = found.filter(p => !isBuiltin(p.name));
    if (list.length) await storePresets(list);
    tellImported(list.length, found.length - list.length);
    rerender();
  } catch (err) {
    reportError(`presets | import failed`, err);
    ui.notifications.error(L("ImportError"));
  }
}

function rowHtml(doc) {
  const last = readFlag(doc, FLAGS.preset);
  const btn = (cls, icon, tip) => `<button type="button" class="pn-icon-btn ${cls}" data-tooltip="${esc(L(tip))}" aria-label="${esc(L(tip))}"><i class="${icon}"></i></button>`;
  return `<span class="pn-type-label">${L("Label")}</span>
    <select class="pn-preset-select" aria-label="${esc(L("Label"))}"><option value="">${esc(last ? F("Last", { name: last }) : L("Choose"))}</option></select>
    ${btn("pn-preset-save", "fa-solid fa-floppy-disk", "SaveHint")}${btn("pn-preset-delete", "fa-solid fa-trash", "DeleteHint")}${btn("pn-preset-import", "fa-solid fa-file-import", "ImportHint")}${btn("pn-preset-export", "fa-solid fa-file-export", "ExportHint")}`;
}

// opts: { convert, available(lightType), rerender() } from the light sheet.
export function buildRow(doc, opts) {
  const row = document.createElement("div");
  row.className = "pn-preset-row";
  row.innerHTML = rowHtml(doc);
  const select = row.querySelector("select");
  fillSelect(select, opts.available);
  const on = (selector, handler) => row.querySelector(selector).addEventListener("click", handler);

  select.addEventListener("change", ev => {
    ev.stopPropagation();   // not a field of the light
    return applyChosen(row, doc, opts);
  });
  select.addEventListener("input", ev => ev.stopPropagation());
  on(".pn-preset-save", () => onSave(doc, opts.rerender));
  on(".pn-preset-delete", () => onDelete(select, opts.rerender));
  on(".pn-preset-export", onExport);
  on(".pn-preset-import", () => onImport(opts.rerender));
  return row;
}
