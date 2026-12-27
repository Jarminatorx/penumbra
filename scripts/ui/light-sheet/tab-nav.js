import { OWN_TABS, hasOwnTab } from "./sheet.js";

// Cloned from one of the sheet's own entries so it looks and behaves like core's.
function navEntry(model, { id, icon, label }) {
  const a = model.cloneNode(false);
  a.classList.remove("active");
  a.dataset.tab = id;
  if (a.hasAttribute("aria-selected")) a.setAttribute("aria-selected", "false");
  a.removeAttribute("data-tooltip");
  if (!a.dataset.action && a.tagName !== "A") a.dataset.action = "tab";
  a.innerHTML = `<i class="${icon}" inert></i> <span>${game.i18n.localize(label)}</span>`;
  return a;
}

function tabParts(root, id) {
  const found = [...root.querySelectorAll(`[data-tab="${id}"]`)];
  return { section: found.find(el => el.classList.contains("tab")) ?? null, nav: found.find(el => !el.classList.contains("tab")) ?? null };
}

function newSection(id, cls, group) {
  const section = document.createElement("section");
  section.className = `tab ${cls}`;
  section.dataset.tab = id;
  section.dataset.group = group;
  return section;
}

// The tab before this one: its place, and the model for its entry.
function neighbour(root, id) {
  const before = ["animation", ...OWN_TABS.slice(0, OWN_TABS.findIndex(tab => tab.id === id)).map(tab => tab.id)];
  return before.map(other => tabParts(root, other)).findLast(({ section, nav }) => section && nav) ?? null;
}

/**
 * The section of one of Penumbra's tabs. Penumbra's own sheet draws it as a part; in another module's light sheet it is
 * made here, and its entry again after each render of the tab bar. Null for a light without the tab and a sheet without tabs.
 */
export function ownTab(app, root, id) {
  const { section, nav } = tabParts(root, id);
  if (section?.dataset.applicationPart) return section;
  if (!hasOwnTab(id, app.document)) {
    section?.remove();
    nav?.remove();
    return null;
  }
  const before = neighbour(root, id);
  if (!before) return null;
  const own = OWN_TABS.find(tab => tab.id === id), group = before.section.dataset.group ?? "sheet";
  const made = section ?? newSection(id, own.cls, group), entry = nav ?? navEntry(before.nav, own);
  if (!section) before.section.after(made);
  if (!nav) before.nav.after(entry);
  for (const el of [made, entry]) el.classList.toggle("active", app.tabGroups?.[group] === id);
  return made;
}
