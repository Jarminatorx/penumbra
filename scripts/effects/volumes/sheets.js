// Open light sheets by light id. A light with an open sheet is checked every frame: the sheet's live session
// (ui/light-sheet/session.js) changes the light with no hook while a field moves.
const open = new Map();

export function sheetOpened(id, isOnPage) {
  open.set(id, isOnPage);
}

export function sheetClosed(id) {
  open.delete(id);
}

export function isSheetOpen(id) {
  const isOnPage = open.get(id);
  if (!isOnPage) return false;
  // Foundry's close hook ends the record; a sheet off the page before it counts as closed.
  if (!isOnPage()) { open.delete(id); return false; }
  return true;
}

export const openSheetIds = () => [...open.keys()].filter(isSheetOpen);
export const anySheetOpen = () => openSheetIds().length > 0;

export function forgetSheets() {
  open.clear();
}
