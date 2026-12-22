import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import { flagChanged } from "../../host/scene/flags.js";

/**
 * Open light sheets by light id: `sheet` as ui/sections/volumes.js hands it to sheetOpened, `look` the unsaved values
 * of its Volumetrics tab, `core` its unsaved colour and intensity, `previewOff` while its Preview switch is off
 * (the light then draws from its saved values).
 */
const records = new Map();

function recordOf(id) {
  let record = records.get(id);
  if (!record) {
    record = { sheet: null, look: null, core: null, previewOff: false };
    records.set(id, record);
  }
  return record;
}

export const unsavedLook = id => records.get(id)?.look ?? null;
export const unsavedCore = id => records.get(id)?.core ?? null;
export const isSheetOpen = id => !!records.get(id)?.sheet;
export const openSheetIds = () => [...records].filter(([, record]) => record.sheet).map(([id]) => id);
export function anySheetOpen() {
  for (const record of records.values()) if (record.sheet) return true;
  return false;
}

/**
 * An open light sheet, read every frame: `open()` while it is on the page, `look()` what its Volumetrics tab shows,
 * `core()` its colour and intensity fields, or null once they are off the page.
 */
export function sheetOpened(id, sheet) {
  recordOf(id).sheet = sheet;
}

/** What a sheet's Volumetrics tab shows now, drawn ahead of the next frame's reading; its saved values while its Preview is off. */
export function previewLook(id, look) {
  const record = recordOf(id);
  if (!record.previewOff) record.look = look;
}

export function sheetClosed(id) {
  records.delete(id);
}

export function setSheetPreview(id, on) {
  const record = recordOf(id);
  record.previewOff = !on;
  if (!on) Object.assign(record, { look: null, core: null });
}

function readSheet(id, record) {
  if (!record.sheet.open()) {
    // Preview off outlasts the sheet's place on the page: Foundry's close hook ends it.
    Object.assign(record, { sheet: null, look: null, core: null });
    return;
  }
  if (record.previewOff) { Object.assign(record, { look: null, core: null }); return; }
  try {
    record.look = record.sheet.look();
    const core = record.sheet.core();
    if (core) record.core = core;
  } catch (err) {
    errorOnce(`volumes.sheet-${id}`, `light ${id}: its open sheet couldn't be read; its volume keeps the values last read`, err);
  }
}

/**
 * Every frame, for each open light sheet: what its Volumetrics tab and its
 * colour / intensity fields show right now. Needs no events, so it works
 * whatever the inputs send (or don't) while they move. A closed sheet
 * (off the page) drops its values: the saved light is drawn.
 * A sheet with Preview off is skipped (its light shows its saved values).
 */
export function pollSheets() {
  for (const [id, record] of records) if (record.sheet) readSheet(id, record);
}

/** A saved change to the volume flags replaces any unsaved sheet values for that light. */
export function onLightChange(doc, changes) {
  const record = records.get(doc.id);
  if (record && (flagChanged(changes, FLAGS.volumes) || changes?.flags?.[FLAGS.volumes.legacy.id] !== undefined)) record.look = null;
}

export function forgetSheets() {
  records.clear();
}
