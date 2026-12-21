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
