/** A nav entry for a tab of Penumbra's, cloned from one of the sheet's own so it looks and behaves like core's. */
export function navEntry(model, { tab, group, icon, label, cls }) {
  const a = model.cloneNode(false);
  a.classList.remove("active");
  a.classList.add(cls);
  a.dataset.tab = tab;
  a.dataset.group = group;
  if (a.hasAttribute("aria-selected")) a.setAttribute("aria-selected", "false");
  a.removeAttribute("data-tooltip");
  if (!a.dataset.action && a.tagName !== "A") a.dataset.action = "tab";
  a.innerHTML = `<i class="${icon}" inert></i> <span>${label}</span>`;
  return a;
}

/** The Light Animation tab, its nav entry and its tab group: where a tab of Penumbra's goes and what its entry copies. */
export function animationTab(root) {
  const section = root.querySelector('.tab[data-tab="animation"]');
  const nav = [...root.querySelectorAll('[data-tab="animation"]')].find(el => el !== section && !el.classList.contains("tab")) ?? null;
  return { section, nav, group: section?.dataset.group ?? "sheet" };
}

/**
 * Keeps the nav entry of a tab of Penumbra's on the sheet, added after `navAfter` when a render of the nav dropped it,
 * and shows the entry and its `section` as the tab group has them. A sheet with no tabs gets no entry.
 */
export function ensureTab(app, root, anim, { tab, section, cls, icon, label, navAfter = anim.nav }) {
  if (!anim.nav) return;
  if (!root.querySelector(`.${cls}`)) navAfter.after(navEntry(anim.nav, { tab, group: anim.group, icon, label, cls }));
  const active = app.tabGroups?.[anim.group] === tab;
  root.querySelector(`.${cls}`).classList.toggle("active", active);
  section.classList.toggle("active", active);
}
