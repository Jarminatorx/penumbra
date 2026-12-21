import { MODULE_ID } from "../../core/ids.js";
import { canFollow, followOf, startFollowing, tokenIdFromDrop } from "../../follow.js";

const L = k => game.i18n.localize(`PENUMBRA.Follow.${k}`);

/** The Follow row for Light Placement (core's form-group look), after the Elevation row. */
export function addSheetRow(host, doc) {
  if (!host || !doc || !game.user.isGM) return;
  host.querySelector(".pn-follow-row")?.remove();
  if (!canFollow(doc)) return;
  const anchor = host.querySelector('input[name="elevation"]')?.closest(".form-group");
  if (!anchor) return;
  const current = followOf(doc)?.token ?? "";
  const tokens = [...(doc.parent?.tokens ?? [])].map(t => [t.id, t.name || t.id]).sort((a, b) => a[1].localeCompare(b[1]));
  if (current && !tokens.some(([id]) => id === current)) tokens.unshift([current, L("Missing")]);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const row = document.createElement("div");
  row.className = "form-group pn-follow-row";
  row.innerHTML = `<label>${L("Label")}</label>
    <div class="form-fields"><select class="pn-follow">${[["", L("None")], ...tokens].map(([v, t]) => `<option value="${esc(v)}" ${v === current ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
    <p class="hint">${L("Hint")}</p>`;
  anchor.after(row);
  const select = row.querySelector("select");
  // Not a named field: picking a token writes the link at once (unlinking keeps the light where it is).
  select.addEventListener("change", ev => {
    ev.stopPropagation();
    startFollowing(doc, select.value || null).catch(err => console.error(MODULE_ID, err));
  });
  row.addEventListener("dragover", ev => ev.preventDefault());
  row.addEventListener("drop", ev => {
    ev.preventDefault();
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(ev);
    const id = tokenIdFromDrop(data, doc.parent);
    if (!id) return;
    if (!select.querySelector(`option[value="${id}"]`)) select.insertAdjacentHTML("beforeend", `<option value="${esc(id)}">${esc(doc.parent.tokens.get(id).name ?? id)}</option>`);
    select.value = id;
    startFollowing(doc, id).catch(err => console.error(MODULE_ID, err));
  });
}
