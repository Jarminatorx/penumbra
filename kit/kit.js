/**
 * Panel kit (v1): the compact config-panel look and its behaviour, shared by
 * Penumbra (lights), Slow Doors (walls) and Heightmaps (regions).
 *
 * VENDORED: each module keeps its own copy of this folder (synced from one
 * source; never edit a copy in one module only). Nothing here is global:
 * every class, stored key and style sheet carries the module's own prefix, so
 * two modules with different kit versions never fight.
 *
 *   import { createKit } from "../kit/kit.js";
 *   export const kit = createKit({ prefix: "pn", storeKey: "penumbra.panel.collapsed" });
 *   kit.installStyles();            // once, at init (injects the kit's CSS for this prefix)
 *
 * What's in it (only what two panels need; anything about lights, walls or
 * regions stays in the module):
 * - kit.ui: row / select / number / range (slider + number box) / button
 *   builders for a 2-column grid section, and finish() to wire a section
 *   (collapsing legend, linked sliders).
 * - (?) tooltips: helpIcon(text), addHelp(label, text); tooltips sit on the
 *   icon only, never the whole label.
 * - Collapsing: makeCollapsible(app, head, getBoxes, key), remembered per
 *   client (localStorage, storeKey).
 * - compact.*: tighten a whole core sheet: hints → (?) tooltips, every legend
 *   and h2–h4 collapsible, duplicate sections other modules pile up removed.
 * - menu.*: a right-click menu per field / section (Shift + right-click: the
 *   browser's own), the items supplied by the module; setFieldValue(el, v)
 *   sets a field as if typed; copyItem / pasteItem between fields.
 * - Weighted slider: ui.range(…, { curve, zeroAt, end, snap }) in kit rows,
 *   kit.weighted(input, …) on a Foundry row; weightedScale(), snapNear0.
 * - compact.pinTop(root, elements) / compact.pinFooter(root): a sticky block
 *   at the top, the submit row at the bottom. footerSwitch(root, …): a
 *   labelled checkbox beside the submit button.
 * - ui.sub (sub-groups), ui.legend (with an on/off box), handOver,
 *   followSelect, fieldValue (typed values for saving), keepScroll.
 * - settings.compact(root, { module }): this module's Game Settings rows,
 *   one compact line each (description behind a (?), a short one after it).
 * - preview.define({ draw, handle, … }) (preview.js, 1.7.0): the in-sheet
 *   card and the pop-out window, two views of one controller per sheet.
 * - rows.fx(name, values, { only }) (1.8.0): the image-motion rows (fx.js's
 *   Spin, Drift, Pulse, Swirl, Ripple, Tile), the same in every panel.
 * - rows.placement(name, values, { only, fits }) and ui.pair (1.9.0): an
 *   image's Fit, Tile, Scale X / Y (linked), Offset X / Y, Rotation, Fill.
 *
 * Class names: `${prefix}-section`, `${prefix}-row`, `${prefix}-label`,
 * `${prefix}-help`, `${prefix}-chev`, `${prefix}-collapsed`, `${prefix}-slide`,
 * `${prefix}-field`, `${prefix}-unit`, `${prefix}-end`, `${prefix}-grid`,
 * `${prefix}-note`, `${prefix}-actions`, `${prefix}-na`, `${prefix}-compact`
 * (on the window, for the whole-sheet tightening), `${prefix}-field-menu`.
 */

import { createPreview, previewCss } from "./preview.js";
import { FX_DEFAULTS, FX_RANGES, FX_TEXT, TILE_MODES, tileOf } from "./fx.js";

export const KIT_VERSION = 1;
/** Revision within a version (look and behaviour tweaks, no markup changes): tells copies apart. */
export const KIT_REVISION = "1.10.1";

const escapeAttr = s => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const escapeHtml = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const titleOf = el => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const blank = v => v === null || v === undefined || v === "";
/** A number, or text that reads as one ("Auto", "" and booleans don't). */
const isNum = v => !blank(v) && typeof v !== "boolean" && Number.isFinite(Number(v));
const roundTo = (v, st) => Math.round(Math.round(v / st) * st * 1e6) / 1e6;

/**
 * A weighted slider's scale: slider position p (0 at the left end, 1 at the
 * right) ↔ value. Most of the travel can go on the useful low range.
 * - min, max: the values at the ends.
 * - mid: the value at halfway (none: linear). Exponent k = log((mid − min) ÷
 *   (max − min)) ÷ log 0.5; value = min + (max − min) · p^k. (A p² curve is mid
 *   at a quarter of the range.)
 * - zeroAt (with min < 0 < max): 0 sits at that part of the travel; above it
 *   the curve runs from 0 to max (mid still at halfway), below it a gentler one
 *   (exponent `below`, 1.5) from 0 down to min.
 * Values past either end give the end's position (the slider pins).
 */
export function weightedScale({ min = 0, max = 1, mid, zeroAt, below = 1.5, midAt = 0.5 } = {}) {
  const lo = Number(min), hi = Number(max);
  const clamp01 = p => Math.min(1, Math.max(0, p));
  if (zeroAt > 0 && zeroAt < 0.5 && lo < 0 && hi > 0) {
    const z = zeroAt, u = (0.5 - z) / (1 - z);
    const k = isNum(mid) && mid > 0 && mid < hi ? Math.log(mid / hi) / Math.log(u) : 1;
    return {
      value: p => { p = clamp01(p); return p >= z ? hi * ((p - z) / (1 - z)) ** k : lo * ((z - p) / z) ** below; },
      position: v => (v >= 0 ? z + (1 - z) * Math.min(1, v / hi) ** (1 / k) : z - z * Math.min(1, v / lo) ** (1 / below))
    };
  }
  const span = hi - lo;
  const frac = isNum(mid) && span > 0 ? (mid - lo) / span : 0.5;
  const at = midAt > 0 && midAt < 1 ? midAt : 0.5;   // where on the travel `mid` sits (0.5: halfway)
  const k = frac > 0 && frac < 1 ? Math.log(frac) / Math.log(at) : 1;
  return {
    value: p => lo + span * clamp01(p) ** k,
    position: v => (span > 0 ? clamp01((v - lo) / span) ** (1 / k) : 0)
  };
}

/** Steps finer near 0: 0.5 under 10, 1 under 50, 5 above (`snap: "near0"`). */
export const snapNear0 = v => { const a = Math.abs(v), st = a < 10 ? 0.5 : a < 50 ? 1 : 5; return roundTo(v, st); };

/** English texts for rows.placement (a module passes its own, localized). */
export const PLACEMENT_TEXT = Object.freeze({
  fit: "Fit", fitHint: "How the image meets its frame: stretched to it, fitted inside it, or covering it.",
  fit_stretch: "Stretch", fit_fit: "Fit", fit_cover: "Cover", fit_height: "Wall height from image",
  tile: "Tile", tileHint: "Outside the image: nothing, copies of it, or copies flipped in turn (no seams).",
  tile_off: "Off", tile_repeat: "Repeat", tile_mirror: "Mirror",
  scale: "Scale", scaleHint: "The image's size: 1 as placed, 2 twice as big; a negative number flips it.", linkScale: "Keep X and Y the same size",
  offset: "Offset", offsetHint: "Moves the image: 1 is one whole frame across.",
  rotation: "Rotation", rotationHint: "Turns the image about its middle.",
  fill: "Fill", fillHint: "Outside the image, while it doesn't tile: this colour.",
  opacity: "Opacity", opacityHint: "How much of Fill's colour (0: clear, 1: solid)."
});

/**
 * A kit for one module.
 * - prefix: the module's class prefix ("pn", "sd", "hm").
 * - storeKey: localStorage key for remembered collapse state.
 * - collapsedByDefault: keys matching start closed (default: none).
 * - headerSelector: core headings that collapse what follows them.
 * - i18n: { menuError, menuHint } texts (already localized) for the menu.
 * - tooltipDelay: ms before a (?) icon's tooltip shows (Foundry's own is 500).
 */
export function createKit({ prefix = "pk", storeKey, collapsedByDefault = /^$/, headerSelector = "h2, h3, h4", i18n = {}, tooltipDelay = 150 } = {}) {
  const P = prefix;
  const c = name => `${P}-${name}`;
  const HELP = `<i class="fa-regular fa-circle-question ${c("help")}"></i>`;

  /* ---------- remembered collapse state (per client) ---------- */
  const loadCollapsed = () => { try { return JSON.parse(localStorage.getItem(storeKey) ?? "{}") ?? {}; } catch { return {}; } };
  function saveCollapsed(key, collapsed) {
    try { const all = loadCollapsed(); all[key] = collapsed; localStorage.setItem(storeKey, JSON.stringify(all)); }
    catch { /* storage unavailable: not remembered */ }
  }
  function isCollapsed(key) {
    const all = loadCollapsed();
    return key in all ? !!all[key] : collapsedByDefault.test(key);
  }

  /* ---------- pieces ---------- */
  const refit = app => { try { app.setPosition({ height: "auto" }); } catch { /* window closing */ } };
  /** A (?) icon carrying its own tooltip: tooltips show over the icon only, not the whole label. */
  const helpIcon = text => `<i class="fa-regular fa-circle-question ${c("help")}" data-tooltip="${escapeAttr(text)}"></i>`;
  /** A label's (?) icon (made if missing), with the label's own tooltip moved onto it. */
  function helpOf(label) {
    let help = label.querySelector(`:scope > .${c("help")}`);
    if (!help) { label.insertAdjacentHTML("beforeend", HELP); help = label.querySelector(`:scope > .${c("help")}`); }
    if (label.dataset.tooltip !== undefined) {
      if (help.dataset.tooltip === undefined) help.dataset.tooltip = label.dataset.tooltip;
      delete label.dataset.tooltip;
    }
    return help;
  }
  function addHelp(target, text) {
    if (!target || !text) return;
    const help = helpOf(target);
    help.dataset.tooltip = help.dataset.tooltip ? `${help.dataset.tooltip}<br>${text}` : text;
  }
  function addChevron(el) {
    if (el.querySelector(`:scope > .${c("chev")}`)) return;
    const i = document.createElement("i");
    i.className = `fa-solid fa-chevron-down ${c("chev")}`;
    el.prepend(i);
  }

  /**
   * Click `head` to collapse what `getBoxes()` returns (re-queried each time,
   * so parts the app re-renders are found again); remembered under `key`.
   */
  function makeCollapsible(app, head, getBoxes, key) {
    const apply = collapsed => {
      head.classList.toggle(c("collapsed"), collapsed);
      for (const box of getBoxes()) box?.classList.toggle(c("collapsed"), collapsed);
    };
    apply(isCollapsed(key));
    if (head.dataset[`${P}Collapse`]) return apply;
    head.dataset[`${P}Collapse`] = key;
    addChevron(head);
    head.addEventListener("click", ev => {
      if (ev.target.closest(`.${c("help")}, input, button, select, a`)) return;
      const collapsed = !isCollapsed(key);
      saveCollapsed(key, collapsed);
      apply(collapsed);
      refit(app);
    });
    return apply;
  }

  /** Slider ↔ number box pairs (ui.range): each follows the other; the box's events carry the change. */
  function linkSliders(root) {
    const flag = `_${P}Sliders`;
    if (root[flag]) return;
    root[flag] = true;
    const pair = el => {
      const wrap = el.closest?.(`.${c("slide")}`);
      return wrap ? { slider: wrap.querySelector(`.${c("slider")}`), box: wrap.querySelector(`.${c("slide-num")}`) } : null;
    };
    const relay = ev => {
      const p = pair(ev.target);
      if (!p?.slider || !p.box) return;
      if (ev.target === p.slider) {
        p.box.value = p.slider.value;
        ev.stopPropagation();
        p.box.dispatchEvent(new Event(ev.type, { bubbles: true }));
      } else if (ev.target === p.box && p.box.value !== "") {
        p.slider.value = p.box.value;
      } else if (ev.target === p.box) {
        // Blank: the slider goes to the default if it knows where that is (the
        // row's `rest`, or a placeholder that's a number); otherwise it stays.
        const rest = p.slider.dataset[`${P}Rest`];
        if (isNum(rest)) p.slider.value = rest;
        else if (isNum(p.box.placeholder)) p.slider.value = p.box.placeholder;
      }
    };
    root.addEventListener("input", relay, true);
    root.addEventListener("change", relay, true);
  }

  /* ---------- section builders: rows in a 2-column grid (label (?) | control + unit) ---------- */
  const ui = {
    row(label, hint, control, { cls = "", attrs = null } = {}) {
      const extra = attrs ? Object.entries(attrs).filter(([, v]) => v !== null && v !== undefined && v !== false).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join("") : "";
      return `<div class="${c("row")} ${cls}"${extra}>
      <span class="${c("label")}">${label}${hint ? helpIcon(hint) : ""}</span>
      ${control}
    </div>`;
    },
    select(name, current, options) {
      return `<select class="${c("span")}" name="${name}">${options.map(([v, label]) =>
        `<option value="${escapeAttr(v)}" ${String(current ?? "") === String(v) ? "selected" : ""}>${label}</option>`).join("")}</select>`;
    },
    /**
     * A number box with its unit. 1.10.0: step "any" and no min / max on the box itself (the browser refuses to save
     * a form holding a value off its step, silently when it's in a closed tab); the arrow keys step by `step`, and
     * a value typed past min / max is put back inside on change.
     */
    number(name, value, { min, max, step, placeholder, unit } = {}) {
      const attr = (k, v) => (v === undefined || v === null ? "" : ` ${k}="${escapeAttr(v)}"`);
      return `<div class="${c("field")}">
        <input type="number" name="${name}" value="${escapeAttr(value)}" step="any"${attr(`data-${P}-min`, min)}${attr(`data-${P}-max`, max)}${attr(`data-${P}-step`, step)}${attr("placeholder", placeholder)}>
        <span class="${c("unit")}">${unit ?? ""}</span>
      </div>`;
    },
    /**
     * Two number boxes on one row (X, Y), each its own named field; blank = the default (its placeholder). step
     * "any" (a drag sets values like 0.137); the arrows step by `step`. link: a link button after them (kit 1.9.0):
     * while it's pressed, typing in one sets the other to the same size (each keeps its own sign); pressed at first
     * when both are equal. Wired by ui.finish.
     */
    pair(nameX, nameY, valueX, valueY, { placeholder = "", step = 0.05, link = false, linkHint = "", labels = ["X", "Y"] } = {}) {
      const box = (n, v, l) => `<span class="${c("axis")}">${l}</span><input type="number" name="${escapeAttr(n)}" value="${escapeAttr(blank(v) ? "" : v)}" step="any" data-${P}-step="${escapeAttr(step)}" placeholder="${escapeAttr(placeholder)}">`;
      const same = String(blank(valueX) ? placeholder : valueX) === String(blank(valueY) ? placeholder : valueY);
      const btn = link ? `<button type="button" class="${c("link")}" data-${P}-link="${escapeAttr(nameX)}|${escapeAttr(nameY)}" aria-pressed="${same}"${linkHint ? ` data-tooltip="${escapeAttr(linkHint)}" aria-label="${escapeAttr(linkHint)}"` : ""}><i class="fa-solid fa-link"></i></button>` : "";
      return `<div class="${c("pair")}">${box(nameX, valueX, labels[0])}${box(nameY, valueY, labels[1])}${btn}</div>`;
    },
    /**
     * A slider and a number box, linked: slide or type. The number box carries
     * the field's name (it's what saves; blank = the default, shown as its
     * placeholder); the slider just drives it. suffix: the unit after them.
     * - ends: [left, right] words either side of the slider (a blend of two things).
     * - rest: where the slider sits while the box is blank (a default that
     *   isn't one number, e.g. "Auto"). Without it, a numeric placeholder;
     *   otherwise the slider stays where it is.
     * - curve: { mid } / zeroAt / end / snap: a weighted slider instead (see
     *   kit.weighted): the box takes any value and the slider pins past its
     *   ends. Wired by ui.finish (or kit.wireWeighted).
     * - scale: the box shows the value × scale, the field keeps the value (a
     *   0–1 flag shown as 0–100 %: scale 100). min, max, step, placeholder and
     *   rest are as shown; `value` is the field's. Built as a weighted row
     *   (linear unless `curve`).
     */
    range(name, value, min, max, step, suffix = "", { placeholder, ends, rest, curve, zeroAt, end: noneEnd, snap, scale } = {}) {
      if (curve || zeroAt !== undefined || noneEnd || snap || (isNum(scale) && Number(scale) !== 1)) {
        return weightedMarkup(name, value, { min, max, step, units: suffix, placeholder, rest, curve, zeroAt, end: noneEnd, snap, scale });
      }
      const blankVal = blank(value);
      const slideTo = blankVal ? (isNum(rest) ? rest : isNum(placeholder) ? placeholder : min) : value;
      const ph = placeholder === undefined || placeholder === null ? "" : ` placeholder="${escapeAttr(placeholder)}"`;
      const restAttr = isNum(rest) ? ` data-${P}-rest="${escapeAttr(rest)}"` : "";
      const end = i => (ends ? `<span class="${c("end")}">${ends[i]}</span>` : "");
      return `<div class="${c("slide")}${ends ? ` ${c("ends")}` : ""}">
        ${end(0)}<input type="range" class="${c("slider")}" tabindex="-1" value="${escapeAttr(slideTo)}" min="${min}" max="${max}" step="${step}" data-${P}-for="${escapeAttr(name)}"${restAttr}>${end(1)}
        <input type="number" class="${c("slide-num")}" name="${name}" value="${blankVal ? "" : escapeAttr(value)}" step="any" data-${P}-step="${escapeAttr(step)}"${ph}>
        <span class="${c("unit")}">${suffix ?? ""}</span>
      </div>`;
    },
    /**
     * A section's legend: icon, title, an optional (?) hint, and an optional
     * on/off box in it (toggle: { name, checked, hint }) in place of an
     * "Enabled" row. Off dims the section's body (<p>-off; ui.finish wires it).
     * The box is a named field, and Foundry's sheets submit every named field:
     * give it the *effective* value (the item's own setting, else the world
     * default), or saving writes the wrong one.
     */
    legend(title, { icon = "", hint = "", toggle = null } = {}) {
      const box = toggle ? `<input type="checkbox" class="${c("legend-toggle")}"${toggle.name ? ` name="${escapeAttr(toggle.name)}"` : ""}${toggle.checked ? " checked" : ""}${toggle.hint ? ` data-tooltip="${escapeAttr(toggle.hint)}"` : ""}>` : "";
      return `<legend>${icon ? `<i class="${icon} ${c("icon")}"></i>` : ""}<span class="${c("legend-title")}">${title}</span>${hint ? helpIcon(hint) : ""}${box}</legend>`;
    },
    /**
     * A sub-group inside a section: a title line (title, optional (?) hint,
     * optional muted note on the right), then its own grid of rows. It
     * collapses from its title (remembered under `key`; ui.finish wires it).
     * types: "a,b": kit.followSelect dims (or hides) it unless a select's value
     * is one of them. A sub-group that doesn't apply is dimmed once, as a whole.
     * grid: false puts `rows` in as they are (a body that isn't grid rows).
     */
    sub(key, title, rows, { hint = "", note = "", types = "", cls = "", grid = true } = {}) {
      return `<div class="${c("sub")}${cls ? ` ${cls}` : ""}" data-${P}-key="${escapeAttr(key)}"${types ? ` data-${P}-types="${escapeAttr(types)}"` : ""}>
        <div class="${c("sub-head")}"><span class="${c("sub-title")}">${title}</span>${hint ? helpIcon(hint) : ""}${note ? `<span class="${c("sub-note")}">${note}</span>` : ""}</div>
        ${grid ? `<div class="${c("grid")}">${rows}</div>` : rows}
      </div>`;
    },
    button(cls, icon, label, hint) {
      return `<button type="button" class="${cls}"${hint ? ` data-tooltip="${escapeAttr(hint)}"` : ""}><i class="${icon}"></i>${label}</button>`;
    },
    notifyError(msg) { globalThis.ui?.notifications?.error(msg); },
    /** After a section is in the window: its legend collapses it (key: data-<prefix>-key), sliders linked. */
    finish(app, root, section) {
      const legend = section.querySelector(":scope > legend");
      const key = section.dataset[`${P}Key`];
      if (legend && key) makeCollapsible(app, legend, () => [section], key);
      // Sub-groups collapse from their title line.
      for (const sub of section.querySelectorAll(`.${c("sub")}`)) {
        const head = sub.querySelector(`:scope > .${c("sub-head")}`), subKey = sub.dataset[`${P}Key`];
        if (head && subKey) makeCollapsible(app, head, () => [sub], subKey);
      }
      // The legend's on/off box: off dims the body.
      const toggle = legend?.querySelector(`:scope > .${c("legend-toggle")}`);
      if (toggle && !toggle[`_${P}Toggle`]) {
        toggle[`_${P}Toggle`] = true;
        const sync = () => section.classList.toggle(c("off"), !toggle.checked);
        toggle.addEventListener("change", sync);
        sync();
      }
      linkSliders(section);
      wireWeighted(section);
      wireLinks(section);
      wireSteps(section);
      wireNeeds(app?.element ?? root, section);
      matchLabelColour(app?.element ?? root, section);
    }
  };

  /**
   * ui.pair's link buttons in root (ui.finish does this): a click toggles it; typing in one box while it's pressed
   * sets the other to the same size, keeping the other's sign, with the same event. Code that sets a field (a preview
   * handle) sets both itself: only the user's own typing is followed.
   */
  function wireLinks(root) {
    for (const btn of root?.querySelectorAll?.(`[data-${P}-link]`) ?? []) {
      if (btn[`_${P}Link`]) continue;
      btn[`_${P}Link`] = true;
      const [nx, ny] = String(btn.dataset[`${P}Link`]).split("|");
      const scope = btn.closest(`.${c("pair")}`) ?? root;
      const find = n => scope.querySelector(`[name="${(globalThis.CSS?.escape ? CSS.escape(n) : n)}"]`);
      btn.addEventListener("click", ev => { ev.preventDefault(); btn.setAttribute("aria-pressed", String(btn.getAttribute("aria-pressed") !== "true")); });
      for (const [a, b] of [[nx, ny], [ny, nx]]) {
        const ea = find(a);
        if (!ea) continue;
        const follow = ev => {
          if (!ev.isTrusted || btn.getAttribute("aria-pressed") !== "true") return;
          const eb = find(b);
          if (!eb || blank(ea.value) || !isNum(ea.value)) return;
          const other = isNum(eb.value) ? Number(eb.value) : isNum(eb.placeholder) ? Number(eb.placeholder) : 1;
          eb.value = String(roundTo(Math.abs(Number(ea.value)) * (other < 0 ? -1 : 1), 1e-6));
          eb.dispatchEvent(new Event(ev.type, { bubbles: true }));
        };
        ea.addEventListener("input", follow);
        ea.addEventListener("change", follow);
      }
    }
  }
  /**
   * Number boxes with step "any" (1.10.0): the arrow keys step by data-<p>-step (Shift: ten), a value typed past
   * data-<p>-min / -max is put back inside on change.
   */
  function wireSteps(root) {
    if (!root || root[`_${P}Steps`]) return;
    root[`_${P}Steps`] = true;
    root.addEventListener("keydown", ev => {
      const el = ev.target;
      if ((ev.key !== "ArrowUp" && ev.key !== "ArrowDown") || el?.type !== "number" || !el.matches?.(`[data-${P}-step]`)) return;
      const step = Number(el.dataset[`${P}Step`]) || 1;
      const base = isNum(el.value) ? Number(el.value) : isNum(el.placeholder) ? Number(el.placeholder) : 0;
      ev.preventDefault();
      el.value = String(clampTo(el, roundTo(base + (ev.key === "ArrowUp" ? 1 : -1) * step * (ev.shiftKey ? 10 : 1), 1e-9)));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    root.addEventListener("change", ev => {
      const el = ev.target;
      if (el?.type !== "number" || !isNum(el.value)) return;
      const v = clampTo(el, Number(el.value));
      if (v !== Number(el.value)) { el.value = String(v); el.dispatchEvent(new Event("input", { bubbles: true })); }
    }, true);
  }
  const clampTo = (el, v) => {
    const lo = el.dataset?.[`${P}Min`], hi = el.dataset?.[`${P}Max`];
    if (isNum(lo)) v = Math.max(Number(lo), v);
    if (isNum(hi)) v = Math.min(Number(hi), v);
    return v;
  };
  /**
   * Rows that only matter while another field is on (1.10.0: data-<p>-needs="<its field's name>"): Swirl size and
   * speed while Swirl isn't 0, Ripple's while Ripple isn't… Dimmed (<p>-idle) while that field is 0, blank with a 0
   * default, or unticked; still usable.
   */
  function wireNeeds(scope, section) {
    const rows = [...(section?.querySelectorAll?.(`[data-${P}-needs]`) ?? [])];
    if (!rows.length) return;
    const look = scope?.querySelectorAll ? scope : section;
    const fieldOf = n => look.querySelector(`[name="${globalThis.CSS?.escape ? CSS.escape(n) : n}"]`) ?? section.querySelector(`[name="${globalThis.CSS?.escape ? CSS.escape(n) : n}"]`);
    const on = el => {
      if (!el) return true;
      if (el.type === "checkbox") return el.checked;
      const v = isNum(el.value) ? Number(el.value) : blank(el.value) ? (isNum(el.placeholder) ? Number(el.placeholder) : (isNum(weightedOf(el)?.box?.placeholder) ? Number(weightedOf(el).box.placeholder) : 0)) : 1;
      return v !== 0;
    };
    const update = () => { for (const r of rows) r.classList.toggle(c("idle"), !on(fieldOf(r.dataset[`${P}Needs`]))); };
    const flag = `_${P}Needs`;
    section[flag]?.abort();
    const ac = section[flag] = new AbortController();
    look.addEventListener("input", update, { signal: ac.signal });
    look.addEventListener("change", update, { signal: ac.signal });
    update();
  }
  /** Whether a pair's link is pressed (by either of its field names, or its button). */
  const linked = nameOrBtn => {
    const btn = typeof nameOrBtn === "string" ? document.querySelector(`[data-${P}-link^="${nameOrBtn}|"], [data-${P}-link$="|${nameOrBtn}"]`) : nameOrBtn;
    return btn?.getAttribute?.("aria-pressed") === "true";
  };

  /* ---------- weighted slider ---------- */
  const WKEY = Symbol(`${P}Weighted`);
  const snapFns = new Map();   // snap functions of rows built as markup (ui.range), until wired
  let snapIds = 0;

  /** ui.range's weighted row: slider, box (text: it may show a word), the named field (hidden), unit. */
  function weightedMarkup(name, value, { snap, ...cfg }) {
    if (typeof snap === "function") { cfg.snapId = `s${++snapIds}`; snapFns.set(cfg.snapId, snap); }
    else if (snap !== undefined) cfg.snap = snap;
    return `<div class="${c("wslide")}" data-${P}-weighted="${escapeAttr(JSON.stringify(cfg))}">
        <input type="range" class="${c("wslider")}" tabindex="-1" min="0" max="1" step="0.001" value="0">
        <input type="text" inputmode="decimal" class="${c("wbox")}" value="">
        <input type="number" class="${c("wvalue")}" name="${name}" value="${blank(value) ? "" : escapeAttr(value)}" step="any" hidden>
        <span class="${c("unit")}">${cfg.units ?? ""}</span>
      </div>`;
  }

  /** Wire the weighted rows ui.range built inside root (ui.finish does this). */
  function wireWeighted(root) {
    for (const wrap of root?.querySelectorAll?.(`[data-${P}-weighted]`) ?? []) {
      const real = wrap.querySelector(`.${c("wvalue")}`);
      if (!real || real[WKEY]) continue;
      let cfg = {};
      try { cfg = JSON.parse(wrap.dataset[`${P}Weighted`] || "{}"); } catch { /* defaults */ }
      if (cfg.snapId) { cfg.snap = snapFns.get(cfg.snapId); snapFns.delete(cfg.snapId); }
      weighted(real, { ...cfg, slider: wrap.querySelector(`.${c("wslider")}`), box: wrap.querySelector(`.${c("wbox")}`) });
    }
  }

  /**
   * A weighted slider on a field: kit.weighted(input, options) on a field the
   * kit doesn't own (a Foundry row), or built by ui.range(…, { curve, … }).
   * The field stays the one that saves: it's hidden, a slider and a box go
   * beside it, and every change is set on it with input (while dragging) and
   * change (on release, or a typed value) events, as if typed there.
   * Options:
   * - min, max: the slider's ends (values past them are fine: the box takes
   *   any value, the slider pins).
   * - curve: { mid, below }: the value at halfway; below: the exponent under 0
   *   with zeroAt (1.5). zeroAt: where 0 sits, for a range below 0.
   * - end: { at: "min" | "max", value, label }: that end means "none". The
   *   slider there gives `value` (null: blank); the box shows `label` for it,
   *   and reads blank or any word ("inf", "∞", "none", the label) as it.
   * - snap: a function, "near0" (0.5 / 1 / 5), or a step; else `step`.
   * - placeholder: shown in the box while the field is blank (no `end`);
   *   rest: where the slider sits then (else a numeric placeholder; else it stays).
   * - units: text after the box (kit.weighted).
   * - scale: the box and slider show the value × scale; the field keeps the
   *   value (min, max, step, end, placeholder, rest are in shown units).
   * Returns a handle: { slider, box, input, setRange(min, max), refresh() };
   * kit.weightedOf(input) finds it later. Saving (and throttling saves while
   * dragging) stays with the module, on the field's own events.
   */
  function weighted(real, opts = {}) {
    if (!real) return null;
    if (real[WKEY]) return real[WKEY];
    const doc = real.ownerDocument ?? document;
    let { slider, box } = opts;
    if (!slider || !box) {
      slider = doc.createElement("input");
      Object.assign(slider, { type: "range", className: c("wslider") });
      box = doc.createElement("input");
      Object.assign(box, { type: "text", className: c("wbox") });
      box.setAttribute("inputmode", "decimal");
      real.before(slider, box);
      const unit = doc.createElement("span");
      unit.className = `${c("unit")} ${c("wunit")}`;
      unit.textContent = opts.units ?? "";
      real.after(unit);
      real.hidden = true;
      real.parentElement?.classList.add(c("weighted-fields"));
      const group = real.closest(".form-group");
      group?.classList.remove("slim");   // a narrow Foundry row (Elevation) spans like its slider rows
      group?.classList.add(c("weighted-row"));
    }
    slider.min = "0"; slider.max = "1"; slider.step = "0.001";
    slider.tabIndex = -1;   // 1.10.0: Tab goes box to box (the slider is for the mouse; the box takes arrows)
    const st = { min: Number(opts.min ?? (real.min || 0)), max: Number(opts.max ?? (real.max || 100)) };
    // The field takes any value (the box does): off-step or past-the-end values must not stop the form saving.
    if (real.type === "number") { real.step = "any"; real.removeAttribute("min"); real.removeAttribute("max"); }
    // scale: the box and slider work in shown units (0–100 %), the field keeps shown ÷ scale (0–1).
    const factor = isNum(opts.scale) && Number(opts.scale) !== 0 ? Number(opts.scale) : 1;
    const shown = raw => (blank(raw) ? "" : isNum(raw) ? roundTo(Number(raw) * factor, 1e-9) : raw);
    const end = opts.end ? { at: opts.end.at === "max" ? "max" : "min", value: opts.end.value ?? null, label: opts.end.label ?? "" } : null;
    if (end?.label && end.label.length > 4) box.classList.add(c("wbox-wide"));
    if (!end && !blank(opts.placeholder)) box.placeholder = String(opts.placeholder);
    const snap = typeof opts.snap === "function" ? opts.snap
      : opts.snap === "near0" ? snapNear0
      : isNum(opts.snap) ? (v => roundTo(v, Number(opts.snap)))
      : isNum(opts.step) ? (v => roundTo(v, Number(opts.step)))
      : (v => roundTo(v, 1e-4));
    // A numeric "none" end (0 = Infinite) keeps a sliver of travel at its end (`zone`); the curve starts one step
    // away from it, so the first real value sits right beside the end instead of a fifth of the way along. 1.10.0:
    // the same for a curved slider's low end when its first step would sit more than 4% along (Drift 0 → 0.05 took a
    // fifth of the travel): 0.02 of the travel is the low end itself, the curve starts at the first step.
    const firstStep = opts.snap === "near0" ? 0.5 : isNum(opts.snap) ? Number(opts.snap) : isNum(opts.step) ? Number(opts.step) : 0.01;
    const numericEnd = !!end && !blank(end.value) && isNum(end.value);
    const Z = 0.02;
    let zone = null;   // { at: "min" | "max", value, low } a sliver of travel that gives exactly `value`
    const toCurve = p => (!zone ? p : zone.at === "min" ? (p - Z) / (1 - Z) : p / (1 - Z));
    const fromCurve = q => (!zone ? q : zone.at === "min" ? Z + (1 - Z) * q : (1 - Z) * q);
    // curve.symmetric (1.10.0): from −max to max with 0 in the middle, the same curve each way (Spin, Drift, Swirl).
    const sym = !!opts.curve?.symmetric && st.min < 0 && st.max > 0 && !end && opts.zeroAt === undefined;
    let scale;
    const rebuild = () => {
      if (sym) {
        const hiAbs = Math.max(-st.min, st.max), fs = Math.min(firstStep, hiAbs / 2);
        const mid = isNum(opts.curve?.mid) && opts.curve.mid > fs && opts.curve.mid < hiAbs ? opts.curve.mid : undefined;
        const inner = weightedScale({ min: fs, max: hiAbs, mid, midAt: (0.5 - Z) / (1 - Z) });
        zone = null;
        scale = {
          value: p => { const u = 2 * Math.min(1, Math.max(0, p)) - 1, a = Math.abs(u); return a < Z ? 0 : Math.sign(u) * inner.value((a - Z) / (1 - Z)); },
          position: v => { const a = Math.abs(v); if (a < fs / 2) return 0.5; const q = a <= fs ? 0 : inner.position(Math.min(a, hiAbs)); return 0.5 + 0.5 * Math.sign(v) * (Z + (1 - Z) * q); }
        };
        return;
      }
      const make = () => {
        let lo = st.min, hi = st.max;
        if (zone?.at === "min") lo = Math.max(lo, zone.value + firstStep);
        if (zone?.at === "max") hi = Math.min(hi, zone.value - firstStep);
        const mid = isNum(opts.curve?.mid) && opts.curve.mid > lo && opts.curve.mid < hi ? opts.curve.mid : undefined;
        // `mid` stays at the slider's halfway mark, whatever the sliver takes.
        scale = weightedScale({ min: lo, max: hi, mid, zeroAt: opts.zeroAt, below: opts.curve?.below ?? 1.5, midAt: toCurve(0.5) });
      };
      zone = numericEnd ? { at: end.at, value: Number(end.value), low: false } : null;
      make();
      if (!zone && !end && opts.zeroAt === undefined && isNum(opts.curve?.mid) && scale.position(st.min + firstStep) > 0.04) {
        zone = { at: "min", value: st.min, low: true };
        make();
      }
    };
    const isEnd = v => !!end && (blank(end.value) ? blank(v) : isNum(v) && Number(v) === Number(end.value));
    const format = v => (isEnd(v) ? end.label : blank(v) ? "" : String(roundTo(Number(v), 1e-6)));
    const parse = text => {
      const t = String(text ?? "").trim().replace(/\s*%$/, "");
      if (t === "") return end ? end.value : "";
      if (isNum(t)) return Number(t);
      return end ? end.value : undefined;   // a word: the "none" end; otherwise not a value
    };
    const position = v => {
      if (isEnd(v)) return end.at === "max" ? 1 : 0;
      if (!isNum(v)) return null;
      if (zone?.low && Number(v) <= zone.value + firstStep / 2) return 0;
      const p = fromCurve(scale.position(Number(v)));
      return Number.isFinite(p) ? p : null;
    };
    const valueAt = p => {
      const zw = zone ? Z / 2 : 0;
      if (end && (end.at === "max" ? p >= 1 - zw : p <= zw)) return end.value;   // the end (and half its sliver)
      if (zone?.low && p <= zw) return zone.value;
      const v = snap(scale.value(Math.min(1, Math.max(0, toCurve(p)))));
      // Snapping can round a value near the sliver's value back onto it (0 = Infinite), leaving a dead stretch of
      // travel; off the sliver, the slider always gives the first step away from it at least.
      if (zone && isNum(v) && Math.abs(Number(v) - zone.value) < 1e-9) return roundTo(zone.value + (zone.at === "max" ? -firstStep : firstStep), 1e-9);
      return v;
    };
    let busy = false;
    const fire = type => { busy = true; try { real.dispatchEvent(new Event(type, { bubbles: true })); } finally { busy = false; } };
    const write = (v, commit) => { real.value = blank(v) ? "" : String(roundTo(Number(v) / factor, 1e-9)); fire("input"); if (commit) fire("change"); };
    const pull = () => {
      const v = shown(real.value);
      let p = position(v);
      if (p === null && blank(v)) p = !blank(opts.rest) ? position(opts.rest) : isNum(opts.placeholder) ? position(opts.placeholder) : null;
      if (p !== null) slider.value = String(p);
      if (doc.activeElement !== box) box.value = format(v);
    };
    slider.addEventListener("input", () => { const v = valueAt(Number(slider.value)); box.value = format(v); write(v, false); });
    slider.addEventListener("change", () => fire("change"));
    box.addEventListener("focus", () => box.select?.());
    // Arrow keys on the box (1.10.0, the slider is out of the tab order): a step (Shift: ten), as typed.
    box.addEventListener("keydown", ev => {
      if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
      const cur = parse(box.value);
      const base = isNum(cur) ? Number(cur) : isNum(opts.placeholder) ? Number(opts.placeholder) : st.min;
      const st1 = isNum(opts.step) ? Number(opts.step) : firstStep;
      const v = roundTo(base + (ev.key === "ArrowUp" ? 1 : -1) * st1 * (ev.shiftKey ? 10 : 1), 1e-9);
      ev.preventDefault();
      write(v, true); box.value = format(shown(real.value)); pull(); box.select?.();
    });
    box.addEventListener("change", () => {
      const v = parse(box.value);
      if (v !== undefined) write(v, true);
      box.value = format(shown(real.value));
      pull();
    });
    const follow = () => { if (!busy) pull(); };
    real.addEventListener("input", follow);
    real.addEventListener("change", follow);
    rebuild();
    pull();
    const handle = {
      slider, box, input: real,
      /** A new range (e.g. Door Top follows Door Bottom); the slider moves to match. */
      setRange(min, max) { if (isNum(min)) st.min = Number(min); if (isNum(max)) st.max = Number(max); rebuild(); pull(); },
      /** Show the field's value again (after setting it from code without events). */
      refresh: pull,
      valueAt, position
    };
    real[WKEY] = slider[WKEY] = box[WKEY] = handle;
    return handle;
  }
  const weightedOf = el => el?.[WKEY] ?? null;

  /**
   * A sub-group (or section) whose settings another module has taken over:
   * its rows stay visible and usable but dimmed, with an italic note under
   * its title saying who owns them now ("Glass from the Mural section").
   * Not hidden: when the other module hands control back, the rows are right
   * there. note null / "": back to normal.
   */
  function handOver(el, note) {
    if (!el?.classList) return;
    const on = !blank(note);
    el.classList.toggle(c("handed"), on);
    let line = el.querySelector(`:scope > .${c("handed-note")}`);
    if (!on) { line?.remove(); return; }
    if (!line) {
      line = document.createElement("p");
      line.className = c("handed-note");
      const head = el.querySelector(`:scope > .${c("sub-head")}, :scope > legend`);
      if (head) head.after(line); else el.prepend(line);
    }
    line.textContent = note;
  }

  /**
   * Dim (or, hide: true, hide) every [data-<p>-types="a,b"] inside `scope`
   * (sub-groups and rows) unless the select's value is one of its types, and
   * follow the select as it changes (Slow Doors: the door type). select: an
   * element, a selector in root, or a function returning it. Call on every
   * render; returns the update function (call it after other changes).
   */
  function followSelect(root, scope, select, { hide = false } = {}) {
    if (!root || !scope) return () => {};
    const find = typeof select === "function" ? select : typeof select === "string" ? () => root.querySelector(select) : () => select;
    const update = () => {
      const v = String(find()?.value ?? "");
      for (const el of scope.querySelectorAll(`[data-${P}-types]`)) {
        const off = !el.dataset[`${P}Types`].split(",").map(t => t.trim()).includes(v);
        if (hide) el.hidden = off; else el.classList.toggle(c("na"), off);
      }
    };
    const flag = `_${P}Follow`;
    scope[flag]?.abort();
    const watch = scope[flag] = new AbortController();
    const on = ev => { if (ev.target === find()) update(); };
    root.addEventListener("change", on, { signal: watch.signal });
    root.addEventListener("input", on, { signal: watch.signal });
    update();
    return update;
  }

  /**
   * A field's value for saving, typed: checkbox → true / false; a multiple
   * select → its values; select → its value (empty: null); text, a
   * <file-picker>, a colour, a textarea or a [data-<p>-text] field → its text
   * (empty: null); number, range, range-picker → a number (empty: null); a
   * hidden field → a number when it reads as one, else its text (empty: null).
   * A scaled slider (ui.range's scale) already keeps the unscaled value.
   */
  function fieldValue(el) {
    if (!el) return undefined;
    const tag = el.tagName;
    if (el.type === "checkbox") return !!el.checked;
    if (tag === "SELECT" && el.multiple) return [...el.selectedOptions].map(o => o.value);
    const raw = el.value;
    if (Array.isArray(raw)) return raw;
    if (raw instanceof Set) return [...raw];
    const text = () => { const t = String(raw ?? "").trim(); return t === "" ? null : t; };
    if (tag === "SELECT") return raw === "" ? null : raw;
    if (tag === "FILE-PICKER" || tag === "COLOR-PICKER" || tag === "TEXTAREA" || el.type === "text" || el.type === "color" || el.matches?.(`[data-${P}-text]`)) return text();
    if (el.type === "number" || el.type === "range" || tag === "RANGE-PICKER") return isNum(raw) ? Number(raw) : null;
    if (el.type === "hidden") return isNum(raw) ? Number(raw) : text();
    return text();
  }

  /**
   * Keep a sheet's scroll position. Foundry re-renders a sheet on document
   * updates and it jumps to the top. Call on every render (after the module's
   * own layout): every scroller in the window is remembered by a stable key
   * when the user scrolls it (wheel, keys, pointer, touch: a scroll within
   * 600 ms of one), any scroll the user didn't make is put back, and the
   * positions are restored after each render. One keeper per window, shared
   * by every module (and kit version) working in it.
   */
  const SCROLL = "__panelKitScroll1";
  const USER_MS = 600;
  function keepScroll(app, root) {
    const win = app?.element ?? root?.closest?.(".application") ?? root;
    if (!win?.querySelectorAll) return;
    const st = app?.[SCROLL] ?? win[SCROLL] ?? { saved: new Map(), userAt: -Infinity };
    if (app) app[SCROLL] = st;
    win[SCROLL] = st;
    if (!win[`${SCROLL}On`]) {
      win[`${SCROLL}On`] = true;
      const now = () => globalThis.performance?.now?.() ?? Date.now();
      const mark = () => { st.userAt = now(); };
      for (const type of ["wheel", "keydown", "pointerdown", "touchstart"]) win.addEventListener(type, mark, { capture: true, passive: true });
      win.addEventListener("scroll", ev => {
        const el = ev.target;
        if (!el?.querySelectorAll || st.restoring) return;
        const key = scrollKey(win, el);
        if (now() - st.userAt < USER_MS) st.saved.set(key, el.scrollTop);
        else if (st.saved.has(key) && Math.abs(el.scrollTop - st.saved.get(key)) > 1) el.scrollTop = st.saved.get(key);
      }, { capture: true, passive: true });
    }
    const restore = () => {
      if (!st.saved.size) return;
      st.restoring = true;
      try {
        for (const el of [win, ...win.querySelectorAll("*")]) {
          if (el.scrollHeight <= el.clientHeight) continue;
          const top = st.saved.get(scrollKey(win, el));
          if (top !== undefined && Math.abs(el.scrollTop - top) > 1) el.scrollTop = top;
        }
      } finally { st.restoring = false; }
    };
    restore();
    globalThis.requestAnimationFrame?.(restore);
  }
  /* ---------- Game Settings: this module's own rows ---------- */
  /**
   * Foundry's Game Settings window is shared by every module: the kit touches
   * only this module's rows (their fields named `<module>.<key>`), never the
   * window or anyone else's. Each row is a title line (title, (?), control)
   * with one line of description under it:
   * - that line is the short description: the setting's name key with `.Short`
   *   for `.Name` (PENUMBRA.Bounce.Feature.Name → PENUMBRA.Bounce.Feature.Short),
   *   when that key exists; or `short` (a map by key, or (id, row) => text);
   *   else the description's first sentence. It keeps the description's look;
   * - the full description goes behind a (?) after the title, whenever the line
   *   doesn't already show all of it (or is cut short by the window's width);
   * - spacing: --<p>-setting-line-gap (title to its line), --<p>-setting-gap
   *   (between settings, on a page that holds only this module's rows);
   * - boxes and selects take the kit's height.
   * Call it in the module's renderSettingsConfig hook (safe on every render).
   * skip(id, row): leave a row as Foundry has it. Returns the rows.
   */
  const settings = {
    compact(root, { module, short = "auto", skip = null } = {}) {
      if (!root?.querySelectorAll || !module) return [];
      const rows = new Set();
      for (const el of root.querySelectorAll(`[name^="${module}."], [data-setting-id^="${module}."]`)) {
        const row = el.matches?.(".form-group") ? el : el.closest(".form-group");
        if (row && root.contains(row)) rows.add(row);
      }
      for (const row of rows) {
        const id = row.dataset.settingId ?? row.querySelector(`[name^="${module}."]`)?.getAttribute("name") ?? "";
        if (skip?.(id, row)) { rows.delete(row); continue; }
        row.classList.add(c("setting"));
        const label = row.querySelector(":scope > label");
        const hint = row.querySelector(":scope > p.hint, :scope > .form-fields + p.hint, p.hint");
        if (!label || row.querySelector(`:scope > .${c("setting-short")}`) || hint?.classList.contains(c("hint-tip"))) continue;
        const full = hint?.innerHTML.trim() ?? "";
        const fullText = (hint?.textContent ?? "").replace(/\s+/g, " ").trim();
        const text = (shortFor(module, id, row, short) || firstSentence(fullText)).trim();
        if (hint) hint.classList.add(c("hint-tip"));
        if (full && text !== fullText) addHelp(label, full);
        if (!text) continue;
        // One line under the title, in the description's own look (it is a hint too).
        const line = document.createElement("p");
        line.className = `hint ${c("setting-short")}`;
        line.textContent = text;
        row.append(line);   // a direct child of the row, wherever Foundry put its hint; the grid places it
        // Cut short by the window's width: the (?) gets the rest.
        const check = () => {
          if (!line.isConnected || label.querySelector(`:scope > .${c("help")}`)) return;
          if (line.scrollWidth > line.clientWidth + 1) addHelp(label, full || escapeHtml(text));
        };
        check();
        globalThis.requestAnimationFrame?.(check);
      }
      // Foundry's own page rules shouldn't squeeze a row onto one line; if one does, say what did (once).
      globalThis.requestAnimationFrame?.(() => { overlapCheck([...rows]); spacingWatch(root, [...rows]); });
      // A page holding only this module's rows (its own category): rows closer together.
      for (const parent of new Set([...rows].map(r => r.parentElement).filter(Boolean))) {
        const groups = [...parent.querySelectorAll(":scope > .form-group")];
        parent.classList.toggle(c("settings-page"), groups.length > 0 && groups.every(g => rows.has(g)));
      }
      return [...rows];
    }
  };
  /**
   * If the rows' spacing changes after a click (something restyling the window when it's touched), say so once in
   * the console, with what changed, for the UI chat.
   */
  let spacingWarned = false;
  function spacingWatch(root, rows) {
    const row = rows.find(r => r.isConnected && r.offsetParent !== null) ?? rows[0];
    if (spacingWarned || !row || root[`_${P}SpacingWatch`]) return;
    root[`_${P}SpacingWatch`] = true;
    const snap = () => {
      const r = rows.find(x => x.isConnected && x.offsetParent !== null);
      if (!r) return null;
      const cs = getComputedStyle(r), ps = r.parentElement ? getComputedStyle(r.parentElement) : null, lb = r.querySelector(":scope > label");
      return { rowHeight: Math.round(r.getBoundingClientRect().height), margin: cs.margin, padding: cs.padding, gap: cs.gap, display: cs.display,
        labelLine: lb ? getComputedStyle(lb).lineHeight : "", parentGap: ps?.rowGap, parentClass: r.parentElement?.className, rowClass: r.className };
    };
    let before = null;
    globalThis.requestAnimationFrame?.(() => { before = snap(); });
    root.addEventListener("click", () => setTimeout(() => {
      if (spacingWarned || !before) return;
      const after = snap();
      if (!after) return;
      const changed = Object.keys(after).filter(k => after[k] !== before[k] && k !== "rowClass");
      if (!changed.length || (changed.length === 1 && changed[0] === "rowHeight" && Math.abs(after.rowHeight - before.rowHeight) <= 1)) return;
      spacingWarned = true;
      console.warn(`${P} | panel kit ${KIT_REVISION} | Game Settings rows changed spacing after a click; please send this to the UI chat`, { changed, before, after });
    }, 120), { capture: true });
  }
  let overlapWarned = false;
  function overlapCheck(rows) {
    if (overlapWarned) return;
    for (const row of rows) {
      const line = row.querySelector(`:scope > .${c("setting-short")}`);
      if (!line?.isConnected) continue;
      const r = row.getBoundingClientRect(), l = line.getBoundingClientRect();
      if (!r.height || l.bottom <= r.bottom + 1) continue;
      overlapWarned = true;
      const cs = getComputedStyle(row), ps = row.parentElement ? getComputedStyle(row.parentElement) : null;
      console.warn(`${P} | panel kit ${KIT_REVISION} | a Game Settings row is shorter than its description line; please send this to the UI chat`,
        { id: row.dataset.settingId, rowHeight: r.height, lineBottom: l.bottom - r.top, display: cs.display, height: cs.height, maxHeight: cs.maxHeight,
          gridRows: cs.gridTemplateRows, overflow: cs.overflow, parentDisplay: ps?.display, parentGridRows: ps?.gridTemplateRows, rowClass: row.className });
      return;
    }
  }
  /** A description's first sentence (the whole of it when it has just one). */
  function firstSentence(t) {
    const m = /^(.+?[.!?])(?=\s+\S)/.exec(t);
    return m ? m[1] : t;
  }
  /** A setting's short description: `short` (map or function), else its name key's `.Short` twin. */
  function shortFor(module, id, row, short) {
    const key = id.startsWith(`${module}.`) ? id.slice(module.length + 1) : id;
    if (typeof short === "function") return short(id, row) || "";
    if (short && typeof short === "object") return short[id] ?? short[key] ?? "";
    if (short !== "auto") return "";
    const i18n = globalThis.game?.i18n;
    const name = globalThis.game?.settings?.settings?.get?.(id)?.name;
    if (!i18n || typeof name !== "string" || !name.endsWith(".Name")) return "";
    const k = `${name.slice(0, -5)}.Short`;
    const has = typeof i18n.has === "function" ? i18n.has(k, false) : i18n.localize(k) !== k;
    return has ? i18n.localize(k) : "";
  }

  /** A scroller's key: its path from the window (tag, first class, data-tab), so a re-rendered copy finds it again. */
  function scrollKey(win, el) {
    const parts = [];
    for (let e = el; e && e !== win && parts.length < 6; e = e.parentElement) {
      parts.unshift(`${e.tagName}${e.classList?.[0] ? `.${e.classList[0]}` : ""}${e.dataset?.tab ? `[${e.dataset.tab}]` : ""}`);
    }
    return parts.join(">") || "window";
  }

  /**
   * Our row labels take the colour of Foundry's own field labels in the same
   * window (off-white in the dark theme), whatever the theme says it is.
   */
  function matchLabelColour(win, section) {
    try {
      const core = win?.querySelector?.(`.form-group > label:not(.${c("label")})`);
      const colour = core && globalThis.getComputedStyle ? getComputedStyle(core).color : "";
      if (colour) section.style.setProperty(`--${P}-label-colour`, colour);
    } catch { /* no window yet: the theme's label colour applies */ }
  }

  /* ---------- whole core sheet ---------- */
  const compact = {
    /** Core hints → (?) tooltips on their row's label (or the fieldset's legend). skip(hint) leaves one alone. */
    hintsToTooltips(content, { skip = null } = {}) {
      for (const hint of content.querySelectorAll(`p.hint:not(.${c("hint-tip")})`)) {
        if (hint.closest(`.${c("section")}`) || skip?.(hint)) continue;
        const group = hint.closest(".form-group");
        const target = group
          ? group.querySelector(":scope > label, :scope > .form-label, label")
          : hint.parentElement?.matches("fieldset") ? hint.parentElement.querySelector(":scope > legend") : null;
        if (!target) continue;   // standalone hints stay visible
        addHelp(target, hint.innerHTML.trim());
        hint.classList.add(c("hint-tip"));
      }
    },
    /**
     * The window's footer (submit button and its switches) stays at the
     * bottom of the window while the rest scrolls under it. It takes the
     * window's own background when that's solid enough to hide what scrolls
     * behind it.
     */
    pinFooter(root) {
      const win = root?.closest?.(".application") ?? root;
      if (!win?.classList) return;
      win.classList.add(c("pinned-footer"));
      measurePadding(win);
      matchWindowBg(win);
    },
    /**
     * The counterpart to pinFooter: `elements` (in that order) go into one
     * sticky block, first in the form, that stays at the top while the rest
     * scrolls under it (Penumbra: Light type, Name, Preset and the tab bar;
     * Slow Doors: Name, Wall Coordinates, Levels). One block, not several
     * sticky boxes (they moved a pixel against each other). The tab bar can go
     * in: Foundry re-renders it in place, so it stays there.
     * Call it on every render with the current elements: anything else left in
     * the block (a stale copy from an earlier render) is removed. No elements:
     * the block's contents go back where it was, and it's removed.
     * The block reaches over the scroller's (.window-content's) top and side
     * padding, in whole pixels, so nothing shows through above it; the
     * scroller keeps its scroll bar's room (scrollbar-gutter: stable), so
     * nothing jumps when a scroll bar appears.
     */
    pinTop(root, elements = []) {
      const win = root?.closest?.(".application") ?? root;
      const content = win?.querySelector?.(".window-content") ?? root;
      if (!content) return null;
      const host = content.querySelector(":scope > form") ?? content;
      const els = [...(elements ?? [])].filter(Boolean);
      let block = host.querySelector(`:scope > .${c("pin-top")}`);
      if (!els.length) {
        if (block) { block.before(...block.children); block.remove(); }
        win.classList?.remove(c("pinned-top"));
        return null;
      }
      if (!block) { block = document.createElement("div"); block.className = c("pin-top"); }
      if (host.firstElementChild !== block) host.prepend(block);
      els.forEach((el, i) => { if (block.children[i] !== el) block.insertBefore(el, block.children[i] ?? null); });
      for (const ch of [...block.children]) if (!els.includes(ch)) ch.remove();
      win.classList?.add(c("pinned-top"));
      measurePadding(win);
      matchWindowBg(win);
      return block;
    },
    /**
     * Some modules add their section on every render without removing the last
     * one, so copies pile up: keep only the newest copy of any fieldset whose
     * title appears more than once among siblings (the kit's own sections stay).
     */
    removeDuplicateSections(root) {
      const form = root.querySelector("form") ?? root;
      const seen = new Map();
      const all = [...form.querySelectorAll("fieldset")].filter(fs => !fs.classList.contains(c("section")));
      for (const fs of all.reverse()) {
        const title = titleOf(fs.querySelector(":scope > legend"));
        if (!title) continue;
        const kept = seen.get(title);
        if (kept && kept.parentElement === fs.parentElement) fs.remove();
        else if (!kept) seen.set(title, fs);
      }
    },
    /**
     * Every core fieldset legend and h2–h4 heading collapses its part (keys
     * fs:<title>, h:<title>). skip(fieldset): leave one alone; by default a
     * fieldset with a single row of fields (Tagger), which has nothing to fold.
     */
    makeDialogCollapsibles(app, content, { skip = singleRow } = {}) {
      for (const fs of content.querySelectorAll("fieldset")) {
        if (fs.classList.contains(c("section")) || kitSectionOf(fs)) continue;
        if (skip?.(fs)) continue;
        const legend = fs.querySelector(":scope > legend");
        if (legend) makeCollapsible(app, legend, () => [fs], `fs:${titleOf(legend)}`);
      }
      for (const h of content.querySelectorAll(headerSelector)) {
        if (h.dataset[`${P}Collapse`] || h.closest(`legend, .${c("section")}`)) continue;
        const key = `h:${titleOf(h)}`;
        h.classList.add(c("section-head"));
        makeCollapsible(app, h, () => [], key);
        // Headings hide their following siblings rather than a box.
        const apply = collapsed => { for (const el of headerPart(h)) el.classList.toggle(c("hidden-by-header"), collapsed); };
        apply(isCollapsed(key));
        h.addEventListener("click", () => apply(isCollapsed(key)));
      }
    }
  };
  /**
   * A section another module built with its own copy of the kit (any prefix, any kit version): a `<x>-section`
   * class with its `data-<x>-key`. It collapses itself; giving it a core arrow too doubled its legend's arrow.
   */
  function kitSectionOf(fs) {
    for (const cls of fs.classList) {
      const m = /^([a-z0-9]+)-section$/.exec(cls);
      if (m && fs.hasAttribute(`data-${m[1]}-key`)) return true;
    }
    return false;
  }
  /** "rgb(r, g, b)" / "rgba(r, g, b, a)" → its alpha (1 when none). */
  const alphaOf = col => { const m = /rgba?\(([^)]+)\)/.exec(col ?? ""); const p = m ? m[1].split(/[ ,/]+/).filter(Boolean) : []; return p.length >= 4 ? Number(p[3]) : m ? 1 : 0; };
  /**
   * The scroller's (.window-content's) padding, in whole pixels, for the pinned
   * parts to reach over: a sticky box stops at the scroller's content edge, so
   * without this the content shows through the padding above the top block
   * and below the footer. Read from the scroller itself, not the block's parent.
   */
  function measurePadding(win) {
    const content = win?.querySelector?.(".window-content");
    if (!content) return;
    try {
      const cs = getComputedStyle(content);
      const px = v => `${Math.round(parseFloat(v) || 0)}px`;
      win.style.setProperty(`--${P}-pad-top`, px(cs.paddingTop));
      win.style.setProperty(`--${P}-pad-bottom`, px(cs.paddingBottom));
      win.style.setProperty(`--${P}-pad-x`, px(cs.paddingLeft));
    } catch { /* no layout yet: the CSS defaults apply */ }
  }

  /** Pinned parts take the window's own background, when it's solid enough to hide what scrolls behind them. */
  function matchWindowBg(win) {
    try {
      const bg = getComputedStyle(win).backgroundColor;
      if (alphaOf(bg) >= 0.9) { win.style.setProperty(`--${P}-window-bg`, bg); win.style.setProperty(`--${P}-footer-bg`, bg); }
    } catch { /* the default background applies */ }
  }

  /**
   * A labelled checkbox beside the window's submit button (Penumbra's
   * Preview, Slow Doors' Loop). The kit only places and labels it; what it
   * does is the module's onChange(checked, event). Safe to call on every
   * render: the same switch (by key) is kept, its label, tooltip and handler
   * updated, and `checked` set when given. Its change event doesn't reach the
   * sheet's own handlers. Returns { label, box } (hide it with label.hidden).
   */
  function footerSwitch(root, { key = "switch", label, hint, checked, onChange } = {}) {
    const button = root?.querySelector?.('button[type="submit"]');
    if (!button) return null;
    let wrap = root.querySelector(`.${c("footer-switch")}[data-${P}-switch="${key}"]`);
    if (!wrap) {
      wrap = document.createElement("label");
      wrap.className = c("footer-switch");
      wrap.dataset[`${P}Switch`] = key;
      wrap.innerHTML = `<input type="checkbox"><span></span>`;
      wrap.querySelector("input").addEventListener("change", ev => { ev.stopPropagation(); wrap._kitOnChange?.(ev.currentTarget.checked, ev); });
      button.parentElement?.classList.add(c("footer-row"));
      button.before(wrap);
    }
    if (label !== undefined) wrap.querySelector("span").textContent = label;
    if (hint) wrap.dataset.tooltip = hint;
    const box = wrap.querySelector("input");
    if (checked !== undefined) box.checked = !!checked;
    if (onChange) wrap._kitOnChange = onChange;
    return { label: wrap, box };
  }

  /** A fieldset holding at most one row of fields (its other children hold no controls). */
  function singleRow(fs) {
    const controls = "input, select, textarea, button, multi-select, multi-checkbox, range-picker, color-picker, file-picker, string-tags, document-tags";
    const rows = [...fs.children].filter(ch => ch.tagName !== "LEGEND" && (ch.matches(controls) || ch.querySelector(controls)));
    return rows.length <= 1;
  }

  /** A heading's part: following siblings up to the next heading of the same or higher level. */
  function headerPart(h) {
    const level = Number(h.tagName[1]);
    const out = [];
    for (let s = h.nextElementSibling; s; s = s.nextElementSibling) {
      if (/^H[2-4]$/.test(s.tagName) && Number(s.tagName[1]) <= level) break;
      if (s.matches(`footer, .form-footer, .${c("section")}`)) break;
      out.push(s);
    }
    return out;
  }

  /* ---------- fields and the right-click menu ---------- */
  /** Show a value in a field and let the panel react as if typed (input + change events). */
  function setFieldValue(el, v) {
    const tag = el.tagName.toLowerCase();
    if (el.type === "checkbox") el.checked = !!v;
    else if (tag === "select" && el.multiple) {
      const want = new Set((Array.isArray(v) ? v : []).map(String));
      for (const o of el.options) o.selected = want.has(o.value);
    } else {
      const text = blank(v) ? "" : String(v);
      try { el.value = text; } catch { /* read-only element */ }
      if (tag === "range-picker") for (const i of el.querySelectorAll("input")) i.value = text;
      if (tag === "color-picker") {
        const t = el.querySelector('input[type="text"]'); if (t) t.value = text;
        const col = el.querySelector('input[type="color"]'); if (col && text) col.value = text;
      }
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const kindOf = el => (el.type === "checkbox" ? "boolean" : el.tagName === "SELECT" ? "choice" : (el.type === "number" || el.type === "range" || el.tagName === "RANGE-PICKER") ? "number" : "text");

  // { value, kind }, this client: one clipboard for every module's kit, so a value copied in one panel pastes in another.
  const CLIP = "__panelKitClipboard1";
  const clip = () => globalThis[CLIP] ?? null;
  const menuClass = c("field-menu");
  const menu = {
    close() { document.querySelectorAll(`.${menuClass}`).forEach(m => m.remove()); },
    /** items: [{ info, label } | { label, icon, disabled, action }] at screen x, y. */
    open(x, y, items) {
      menu.close();
      const nav = document.createElement("nav");
      nav.className = menuClass;
      nav.setAttribute("role", "menu");
      nav.innerHTML = items.map((it, i) => it.info
        ? `<div class="${c("menu-info")}">${escapeHtml(it.label)}</div>`
        : `<button type="button" role="menuitem" data-i="${i}"${it.disabled ? " disabled" : ""}><i class="${it.icon ?? "fa-solid fa-angle-right"}"></i>${escapeHtml(it.label)}</button>`).join("");
      document.body.append(nav);
      const r = nav.getBoundingClientRect();
      nav.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
      nav.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
      nav.addEventListener("click", async ev => {
        const b = ev.target.closest("button[data-i]");
        if (!b || b.disabled) return;
        menu.close();
        try { await items[Number(b.dataset.i)].action(); }
        catch (err) { console.error(`${P} | panel menu`, err); if (i18n.menuError) globalThis.ui?.notifications?.error(i18n.menuError); }
      });
      const away = ev => { if (!nav.contains(ev.target)) { menu.close(); off(); } };
      const key = ev => { if (ev.key === "Escape") { menu.close(); off(); } };
      const off = () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key, true); };
      setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", key, true); });
      return nav;
    },
    /**
     * Right-click menus on a panel (each render; replaces the last one).
     * - fields(): the panel's editable fields;
     * - fieldItems(el): items for one field (right-click its row);
     * - sectionItems(fields): items for a section's fields (right-click its legend / heading);
     * - enabled(): whether to show menus at all (e.g. GM only).
     * Shift + right-click: the browser's own menu. menuHint (i18n) is added to the (?) tooltips.
     */
    attach(root, { fields, fieldItems, sectionItems = null, enabled = () => true, rows = "" }) {
      const flag = `_${P}Menu`;
      root[flag]?.abort();
      const watch = root[flag] = new AbortController();
      root.addEventListener("contextmenu", async ev => {
        if (ev.shiftKey || !enabled()) return;
        const all = fields();
        const legend = ev.target.closest(`legend, .${c("section-head")}, .${c("sub-head")}`);
        if (legend) {
          if (!sectionItems) return;
          const box = legend.matches(`.${c("sub-head")}`) ? legend.parentElement : legend.closest("fieldset") ?? legend.parentElement;
          const inside = all.filter(el => box?.contains(el));
          if (!inside.length) return;
          const items = await sectionItems(inside);
          if (!items?.length) return;
          ev.preventDefault();
          ev.stopPropagation();   // one menu: an outer module's own menu (the same window) doesn't open too
          menu.open(ev.clientX, ev.clientY, items);
          return;
        }
        const row = ev.target.closest(`.${c("row")}, .form-group${rows ? `, ${rows}` : ""}`);
        if (!row) return;
        const inRow = all.filter(el => row.contains(el));
        const el = inRow.find(f => f.contains(ev.target) || f === ev.target) ?? inRow[0];
        if (!el) return;
        ev.preventDefault();
        ev.stopPropagation();
        menu.open(ev.clientX, ev.clientY, await fieldItems(el));
      }, { signal: watch.signal });
      if (i18n.menuHint) {
        for (const tip of root.querySelectorAll(`.${c("help")}[data-tooltip], .${c("label")}[data-tooltip], .form-group > label[data-tooltip]`)) {
          if (tip.dataset[`${P}MenuHint`]) continue;
          tip.dataset[`${P}MenuHint`] = "1";
          tip.dataset.tooltip = `${tip.dataset.tooltip} ${i18n.menuHint}`;
        }
      }
    },
    /** A Copy item for a field (value as the panel reads it). */
    copyItem(el, value, label) { return { label, icon: "fa-solid fa-copy", action: () => { globalThis[CLIP] = { value, kind: kindOf(el) }; } }; },
    /** A Paste item: enabled when the copied value fits this field. labels: { some(valueShown), none }. */
    pasteItem(el, labels, show = v => String(v)) {
      const cb = clip();
      const ok = cb && cb.kind === kindOf(el)
        && (el.tagName !== "SELECT" || [...el.options].some(o => o.value === String(cb.value)));
      return { label: ok ? labels.some(show(cb.value, el)) : labels.none, icon: "fa-solid fa-paste", disabled: !ok, action: () => setFieldValue(el, cb.value) };
    },
    clipboard: () => clip(),
    /**
     * The ready-made menu (kit 1.6.4): right-click a row for Copy, Paste and Reset to default; right-click a section's
     * legend (or a sub-group's title) to reset all of it. One call per render, on the module's own section:
     *   kit.menu.basic(section, { enabled: () => game.user.isGM });
     * - fields(): the fields it covers (default: every named field in `root`).
     * - defaultOf(el): the field's default, or undefined for none (default: blank, for a field that shows its default
     *   as a placeholder, a weighted or % row included; none otherwise).
     * - rows: extra row selectors besides kit rows and Foundry's (\".pwm-prow\").
     * - labels: { copy, paste(valueShown), pasteNone, reset, resetSection } (English by default; i18n.menu* too).
     * Copied values are shared by every module's kit: copy in Slow Doors, paste in Murals.
     */
    basic(root, { fields = null, defaultOf = null, rows = "", enabled = () => true, labels = {} } = {}) {
      if (!root?.querySelectorAll) return;
      const T = { copy: "Copy", paste: v => `Paste (${v})`, pasteNone: "Paste", reset: "Reset to default", resetSection: "Reset all to defaults", ...(i18n.menuLabels ?? {}), ...labels };
      const all = fields ?? (() => [...root.querySelectorAll("[name]")].filter(el => !el.closest(`.${c("field-menu")}`) && !el.matches(`.${c("legend-toggle")}`)));
      const dflt = defaultOf ?? (el => {
        if (el.type === "checkbox" || el.tagName === "SELECT") return undefined;
        const box = el.closest(`.${c("wslide")}, .${c("weighted-fields")}`)?.querySelector(`.${c("wbox")}`);
        return el.hasAttribute?.("placeholder") || box?.placeholder ? "" : undefined;
      });
      const shown = el => v => (el.type === "checkbox" ? (v ? "✓" : "✗") : el.tagName === "SELECT" ? ([...el.options].find(o => o.value === String(v))?.textContent?.trim() ?? String(v)) : String(v === "" || v === null ? "—" : v));
      const valueOf = el => (el.type === "checkbox" ? !!el.checked : el.value);
      menu.attach(root, {
        rows,
        enabled,
        fields: all,
        fieldItems: el => {
          const items = [menu.copyItem(el, valueOf(el), T.copy), menu.pasteItem(el, { some: T.paste, none: T.pasteNone }, shown(el))];
          const d = dflt(el);
          if (d !== undefined) items.push({ label: T.reset, icon: "fa-solid fa-arrow-rotate-left", disabled: String(valueOf(el)) === String(d), action: () => setFieldValue(el, d) });
          return items;
        },
        sectionItems: inside => {
          const resettable = inside.filter(el => dflt(el) !== undefined);
          return resettable.length ? [{ label: T.resetSection, icon: "fa-solid fa-arrow-rotate-left", action: () => resettable.forEach(el => setFieldValue(el, dflt(el))) }] : [];
        }
      });
    }
  };

  /* ---------- styles and tooltip timing ---------- */
  /** Once, at init: the kit's CSS for this prefix, and quicker (?) tooltips. */
  function installStyles() {
    if (typeof document === "undefined") return;
    installTooltips();
    const id = `kit-styles-${P}`;
    if (document.getElementById(id)) return;
    const style = document.createElement("style");
    style.id = id;
    style.dataset.kitVersion = String(KIT_VERSION);
    style.dataset.kitRevision = KIT_REVISION;
    style.textContent = kitCss(P);
    document.head.append(style);
  }

  /**
   * (?) icons show their tooltip after tooltipDelay ms instead of Foundry's
   * 500: Foundry's own tooltip, opened early (game.tooltip.activate); it still
   * closes it as usual. Only this prefix's icons; every other tooltip keeps
   * Foundry's timing.
   */
  function installTooltips() {
    const flag = `_${P}KitTips`;
    if (document[flag]) return;
    document[flag] = true;
    // 1.10.0: a form the browser won't save (a value off a box's step or range) says so, once per field, instead of
    // the Update button silently doing nothing (the box may be in a closed tab).
    document.addEventListener("invalid", ev => {
      const el = ev.target;
      if (!el?.name || el[`_${P}Invalid`] === el.value) return;
      el[`_${P}Invalid`] = el.value;
      const row = el.closest?.(`.${c("row")}, .form-group`);
      const label = (row?.querySelector(`.${c("label")}, label`)?.textContent ?? el.name).replace(/\s+/g, " ").trim();
      console.warn(`${P} | panel kit ${KIT_REVISION} | the form can't be saved: "${label}" (${el.name}) holds ${el.value}, which its box won't take (${el.validationMessage}); please send this to the UI chat`);
      try { globalThis.ui?.notifications?.warn?.(`"${label}": ${el.validationMessage} (${el.value})`); } catch { /* no notifications */ }
    }, true);
    let timer = null;
    document.addEventListener("pointerover", ev => {
      const el = ev.target?.closest?.(`.${c("help")}[data-tooltip]`);
      if (!el) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const tips = globalThis.game?.tooltip;
        if (!tips || !el.isConnected || !el.matches(":hover") || tips.element === el) return;
        try { tips.activate(el); } catch { /* Foundry shows it at its own pace */ }
      }, tooltipDelay);
    });
    document.addEventListener("pointerout", ev => {
      if (ev.target?.closest?.(`.${c("help")}`)) clearTimeout(timer);
    });
  }

  const kit = {
    version: KIT_VERSION, prefix: P, cls: c,
    escapeAttr, escapeHtml, refit, helpIcon, helpOf, addHelp, addChevron,
    isCollapsed, saveCollapsed, makeCollapsible, linkSliders,
    weighted, weightedOf, wireWeighted, weightedScale, snapNear0, footerSwitch,
    handOver, followSelect, fieldValue, keepScroll, settings, linked, wireLinks,
    ui, compact, menu, setFieldValue, kindOf, installStyles
  };
  /**
   * Shared row sets. rows.fx(name, values, opts): the image-motion rows (fx.js), as kit rows.
   * - name: a field-name prefix ("flags.penumbra.gobo.") or k => the field's name;
   * - values: the saved values by key (blank: the default, shown as the placeholder);
   * - only: the keys to show, in that order (default: all, FX_ROW_ORDER); text: k => label / hint
   *   (FX_TEXT's keys: "spin", "spinHint", "tile_mirror", …; English by default); hints: false for no (?);
   * - follow: true (default): Drift and Direction carry data-<p>-types="repeat,mirror", so
   *   kit.followSelect(root, section, '[name="<Tile's name>"]') dims them while Tile is off.
   * Percent rows (Pulse, Swirl size, Ripple) keep 0–1 in their field; Ripple direction's far right is "Standing"
   * (blank). Wired by ui.finish like any kit row.
   */
  const FX_ROW_ORDER = ["spin", "drift", "driftAngle", "pulse", "pulseSpeed", "pulseShape", "swirl", "swirlRadius", "swirlSpeed", "ripple", "rippleSize", "rippleSpeed", "rippleAngle", "rippleTint", "tile"];
  const FX_NEEDS = { driftAngle: "drift", pulseSpeed: "pulse", pulseShape: "pulse", swirlRadius: "swirl", swirlSpeed: "swirl", rippleSize: "ripple", rippleSpeed: "ripple", rippleAngle: "ripple", rippleTint: "ripple" };
  const FX_SUB = new Set(Object.keys(FX_NEEDS));
  const rows = {
    order: FX_ROW_ORDER,
    fx(name, values = {}, { only = null, text = null, hints = true, follow = true } = {}) {
      const nm = k => (typeof name === "function" ? name(k) : `${name ?? ""}${k}`);
      const T = k => { const t = text?.(k); return t === undefined || t === null || t === "" ? (FX_TEXT[k] ?? k) : t; };
      const raw = k => { const v = values?.[k]; return v === null || v === undefined ? "" : v; };
      const one = k => {
        const r = FX_RANGES[k];
        if (!r) return "";
        let control;
        if (r.options) control = ui.select(nm(k), k === "tile" ? tileOf(values?.tile, values?.repeat) : (raw(k) === "" ? FX_DEFAULTS[k] : raw(k)), r.options.map(o => [o, escapeHtml(T(`${k}_${o}`))]));
        else if (r.none) control = ui.range(nm(k), raw(k), r.min, r.max, r.step, r.unit, { end: { at: "max", value: null, label: T(`${k}_none`) } });
        else if (r.scale) control = ui.range(nm(k), raw(k), r.min * r.scale, r.max * r.scale, r.step * r.scale, r.unit, { scale: r.scale, placeholder: Math.round(FX_DEFAULTS[k] * r.scale * 100) / 100 });
        else control = ui.range(nm(k), raw(k), r.min, r.max, r.step, r.unit, r.mid ? { curve: { mid: r.mid, symmetric: !!r.symmetric }, placeholder: FX_DEFAULTS[k] } : { placeholder: FX_DEFAULTS[k] });
        const types = follow && (k === "drift" || k === "driftAngle") ? "repeat,mirror" : null;
        // 1.9.0: a setting that tunes the one above it (Direction under Drift, Pulse speed under Pulse…) sits in a little;
        // 1.10.0: and is dimmed while that one is 0 (data-<p>-needs; Swirl size and speed do nothing without Swirl).
        const under = FX_SUB.has(k) ? ` ${c("row-sub")}` : "";
        const attrs = {};
        if (types) attrs[`data-${P}-types`] = types;
        if (FX_NEEDS[k] && (only ?? FX_ROW_ORDER).includes(FX_NEEDS[k])) attrs[`data-${P}-needs`] = nm(FX_NEEDS[k]);
        return ui.row(escapeHtml(T(k)), hints ? escapeHtml(T(`${k}Hint`)) : "", control, { cls: `${c(`fx-${k}`)}${under}`, attrs });
      };
      return (only ?? FX_ROW_ORDER).map(one).join("");
    },
    /**
     * An image's placement rows (1.9.0), the same in every panel (Wall Murals' Placement, Penumbra's gobo):
     * Fit, Tile, Scale (X / Y, linked), Offset (X / Y), Rotation, Fill, Opacity. All plain numbers (shares, ×, °).
     * - name, values, only, text, hints: as rows.fx (PLACEMENT_TEXT's keys: "scale", "scaleHint", "fit_cover", …);
     * - fits: the Fit choices, in order (default stretch, fit, cover; Murals adds "height"), labels from text("fit_<k>");
     * - defaults: { scaleX, scaleY, offsetX, offsetY, rotation, fillColor, fillOpacity } (shown as placeholders);
     * - offsetRange: Offset's arrows' step (0.05).
     * What each field does to the image stays the module's. Rows have classes <p>-place-<key>; Fill's two rows
     * <p>-place-fill (dim them with <p>-na while Tile is on: the image covers everything).
     */
    placement(name, values = {}, { only = null, text = null, hints = true, fits = ["stretch", "fit", "cover"], defaults = {} } = {}) {
      const nm = k => (typeof name === "function" ? name(k) : `${name ?? ""}${k}`);
      const T = k => { const t = text?.(k); return t === undefined || t === null || t === "" ? (PLACEMENT_TEXT[k] ?? k) : t; };
      const D = { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0, rotation: 0, fillColor: "#000000", fillOpacity: 0, ...defaults };
      const raw = k => { const v = values?.[k]; return v === null || v === undefined ? "" : v; };
      const row = (k, control, cls = "") => ui.row(escapeHtml(T(k)), hints ? escapeHtml(T(`${k}Hint`)) : "", control, { cls: `${c(`place-${k}`)}${cls ? ` ${cls}` : ""}` });
      const colour = (n, v) => (globalThis.customElements?.get?.("color-picker") ? `<color-picker name="${escapeAttr(n)}" value="${escapeAttr(v)}"></color-picker>` : `<input type="color" name="${escapeAttr(n)}" value="${escapeAttr(v)}">`);
      const build = {
        fit: () => row("fit", ui.select(nm("fit"), raw("fit") === "" ? fits[0] : raw("fit"), fits.map(f => [f, escapeHtml(T(`fit_${f}`))]))),
        tile: () => row("tile", ui.select(nm("tile"), tileOf(values?.tile, values?.repeat), TILE_MODES.map(o => [o, escapeHtml(T(`tile_${o}`))]))),
        scale: () => row("scale", ui.pair(nm("scaleX"), nm("scaleY"), raw("scaleX"), raw("scaleY"), { placeholder: D.scaleX, step: 0.05, link: true, linkHint: T("linkScale") })),
        offset: () => row("offset", ui.pair(nm("offsetX"), nm("offsetY"), raw("offsetX"), raw("offsetY"), { placeholder: D.offsetX, step: 0.05 })),
        rotation: () => row("rotation", ui.range(nm("rotation"), raw("rotation"), -180, 180, 1, "°", { placeholder: D.rotation })),
        fill: () => row("fill", colour(nm("fillColor"), raw("fillColor") || D.fillColor), c("place-fill")),
        opacity: () => row("opacity", ui.range(nm("fillOpacity"), raw("fillOpacity"), 0, 1, 0.05, "", { placeholder: D.fillOpacity }), c("place-fill"))
      };
      return (only ?? ["fit", "tile", "scale", "offset", "rotation", "fill", "opacity"]).map(k => build[k]?.() ?? "").join("");
    }
  };
  kit.rows = rows;
  /** The preview card and window (preview.js): kit.preview.define({ … }). */
  kit.preview = createPreview(kit);
  return kit;
}

/** The kit's CSS for one prefix (injected by installStyles; also handy for tests). */
export function kitCss(p) {
  const s = `.${p}-section`;
  const app = `.application.${p}-compact`;
  return `
/* Panel kit v${KIT_VERSION} (rev ${KIT_REVISION}) (${p}) */
${s} { margin: var(--${p}-section-margin) 0 0; padding: 0.2rem 0.6rem 0.4rem; gap: 0.25rem; flex-shrink: 0; display: flex; flex-direction: column; }
${s} > legend { font-size: var(--${p}-title-size); font-weight: 600; padding: 0 0.3rem; margin-left: var(--${p}-title-indent); line-height: var(--${p}-title-lh); cursor: pointer; user-select: none; }
${s} .${p}-icon { margin-right: 0.35em; opacity: 0.8; }
${s} .${p}-grid { display: grid; grid-template-columns: var(--${p}-label-w) minmax(0, 1fr); align-items: center; gap: var(--${p}-row-gap) 0.5rem; }
${s} .${p}-row { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; min-height: var(--${p}-ctl-h); transition: opacity 120ms; }
${s} .${p}-label { line-height: var(--${p}-ctl-h); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-transform: capitalize; color: var(--${p}-label-colour, var(--color-form-label, inherit)); }
${s} .${p}-row > select.${p}-span { height: var(--${p}-ctl-h); }
${s} .${p}-row > :is(input:not([type="checkbox"]):not([type="range"]), select) { height: var(--${p}-ctl-h); padding-block: 0; }
${s} .${p}-row > input[type="range"] { width: 100%; margin: 0; }
${s} .${p}-row > input[type="checkbox"] { justify-self: start; margin: 0; }
${s} .${p}-slide, ${s} .${p}-field { display: flex; align-items: center; gap: 0.4rem; min-width: 0; }
${s} .${p}-slide > .${p}-slider { flex: 1; min-width: 0; margin: 0; }
${s} .${p}-slide > .${p}-slide-num { flex: 0 0 4.2em; width: 4.2em; height: var(--${p}-ctl-h); padding-block: 0; text-align: right; }
${s} .${p}-field > input { flex: 1; min-width: 0; height: var(--${p}-ctl-h); padding-block: 0; }
${s} .${p}-slide > .${p}-slider { height: var(--${p}-ctl-h); }
:root { --${p}-unit-w: 1.9rem; --${p}-ctl-h: 22px; --${p}-row-gap: 2px; --${p}-label-w: 45%; --${p}-section-gap: 4px; --${p}-section-margin: 0px; --${p}-title-lh: 1.2; --${p}-title-size: calc(var(--font-size-14, 14px) + 1px); --${p}-title-indent: 0.9em; --${p}-setting-line-gap: 7px; --${p}-setting-gap: 16px; --${p}-sub-indent: 0.9em; }
${s} .${p}-slide > .${p}-unit, ${s} .${p}-field > .${p}-unit { flex: 0 0 var(--${p}-unit-w); width: var(--${p}-unit-w); text-align: left; overflow: visible; }
${s} .${p}-readout, ${s} .${p}-unit { white-space: nowrap; font-variant-numeric: tabular-nums; font-size: 0.9em; opacity: 0.75; }
${s} .${p}-slide > .${p}-end { flex: 0 0 auto; font-size: 0.85em; opacity: 0.7; white-space: nowrap; }
${s} .${p}-row[hidden] { display: none; }
${s} .${p}-note { margin: 0.15rem 0 0; font-size: 0.9em; opacity: 0.75; line-height: 1.3; }
${s} .${p}-note i { margin-right: 0.35em; }
${s} .${p}-actions { display: flex; justify-content: flex-end; gap: 0.4rem; margin-top: 0.2rem; }
${s} .${p}-actions button { flex: 0 0 auto; width: auto; height: var(--${p}-ctl-h); line-height: calc(var(--${p}-ctl-h) - 2px); padding: 0 0.6rem; margin: 0; }
${s} .${p}-actions button i { margin-right: 0.35em; }
${s}.${p}-na-section .${p}-grid { opacity: 0.45; }
.${p}-na { opacity: 0.4; }
${s}.${p}-collapsed { padding-bottom: 0; border-bottom-color: transparent; border-left-color: transparent; border-right-color: transparent; }
${s}.${p}-collapsed > :not(legend) { display: none !important; }
${s}:first-child { margin-top: 0.1rem; }

.${p}-chev { font-size: 0.7em; margin-right: 0.35em; transition: transform 120ms; vertical-align: 0.1em; }
.${p}-collapsed > legend .${p}-chev, legend.${p}-collapsed .${p}-chev, .${p}-section-head.${p}-collapsed .${p}-chev, .${p}-sub-head.${p}-collapsed .${p}-chev { transform: rotate(-90deg); }
/* Sub-groups (ui.sub), the legend's on/off box (ui.legend), handed-over parts (handOver). */
${s} .${p}-sub { margin-top: 0.15rem; display: flex; flex-direction: column; gap: var(--${p}-row-gap); transition: opacity 120ms; }
${s} .${p}-sub[hidden] { display: none !important; }
${s} .${p}-sub-head { display: flex; align-items: baseline; gap: 0.3em; font-size: var(--font-size-12, 12px); font-weight: 600; margin: 0.2rem 0 0; padding: 0 0 1px var(--${p}-sub-indent); border-bottom: 1px solid var(--color-border-light-2, rgba(128, 128, 128, 0.35)); cursor: pointer; user-select: none; }
${s} .${p}-sub-head > .${p}-help { margin-left: 0; }
${s} .${p}-sub-note { margin-left: auto; font-weight: 400; font-size: 0.92em; opacity: 0.6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
${s} .${p}-sub.${p}-collapsed > :not(.${p}-sub-head) { display: none !important; }
${s} .${p}-sub.${p}-na .${p}-row.${p}-na, ${s} .${p}-sub.${p}-na .${p}-sub.${p}-na { opacity: 1; }   /* dimmed once, as a whole */
${s} > legend:has(> .${p}-legend-toggle) { display: flex; align-items: center; gap: 0.35em; }
${s} > legend > .${p}-legend-toggle { margin: 0; flex: 0 0 auto; }
${s}.${p}-off > :not(legend):not(.${p}-sub) { opacity: 0.45; transition: opacity 120ms; }
/* A dimmed sub-group keeps its title brighter than its rows, so the title still reads at a glance. */
${s} .${p}-sub.${p}-na, ${s}.${p}-off > .${p}-sub { opacity: 1; }
${s} .${p}-sub.${p}-na > :not(.${p}-sub-head), ${s}.${p}-off > .${p}-sub > :not(.${p}-sub-head) { opacity: 0.4; transition: opacity 120ms; }
${s} .${p}-sub.${p}-na > .${p}-sub-head, ${s}.${p}-off > .${p}-sub > .${p}-sub-head { opacity: 0.75; transition: opacity 120ms; }
.${p}-handed > .${p}-grid { opacity: 0.45; }
.${p}-handed-note { margin: 0.1rem 0 0; font-size: 0.9em; font-style: italic; opacity: 0.75; line-height: 1.3; }
.${p}-help { font-size: 0.8em; margin-left: 0.3em; opacity: 0.55; cursor: help; }

/* Game Settings (settings.compact): this module's rows: a title line, one line of description under it.
   The kit owns the row's layout outright (a grid, its height from its content): Foundry v14 holds its rows to one
   line's height, so a second line spilled into the next row. Tripled class: above Foundry's own page rules.
   1.6.5: the spacing is !important. Something in the settings window (Foundry's or another module's rules, applied
   after the first click) took the rows back to Foundry's spacing, so the page changed as soon as it was touched. */
.form-group.${p}-setting.${p}-setting.${p}-setting { --input-height: var(--${p}-ctl-h) !important; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto; grid-auto-rows: auto; column-gap: 0.5rem !important; row-gap: 0 !important; gap: 0 0.5rem !important; align-items: center; height: auto !important; max-height: none !important; min-height: var(--${p}-ctl-h) !important; margin: 0 !important; padding: 0 !important; overflow: visible; line-height: normal; }
.form-group.${p}-setting.${p}-setting.${p}-setting > label { grid-column: 1; grid-row: 1; display: flex; align-items: baseline; min-width: 0; margin: 0 !important; padding: 0 !important; min-height: 0 !important; line-height: var(--${p}-ctl-h) !important; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.form-group.${p}-setting.${p}-setting.${p}-setting > :not(label):not(p.hint) { grid-column: 2; grid-row: 1; min-width: 0; margin-block: 0 !important; min-height: 0 !important; }
.form-group.${p}-setting > label > .${p}-help { flex: 0 0 auto; }
.form-group.${p}-setting.${p}-setting.${p}-setting > p.hint.${p}-setting-short { grid-column: 1 / -1; grid-row: 2; display: block; position: static; min-width: 0; height: auto; margin: var(--${p}-setting-line-gap) 0 0 !important; padding: 0 !important; line-height: 1.25 !important; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.form-group.${p}-setting.${p}-setting.${p}-setting > p.hint.${p}-hint-tip, .form-group.${p}-setting p.hint.${p}-hint-tip { display: none; }
.form-group.${p}-setting :is(input:not([type="checkbox"]):not([type="range"]), select:not([multiple])) { height: var(--${p}-ctl-h); padding-block: 0; }
/* Between settings: on a page holding only this module's rows. (Doubled class: above Foundry's own page rules.) */
.${p}-settings-page.${p}-settings-page { row-gap: var(--${p}-setting-gap) !important; gap: var(--${p}-setting-gap) !important; }
.${p}-help:hover { opacity: 1; }
/* 1.9.0: a setting that tunes the one above it sits in a little; X / Y pairs with a link button. */
${s} .${p}-row.${p}-row-sub > .${p}-label, .${p}-row.${p}-row-sub > .${p}-label { padding-left: var(--${p}-sub-indent); }
.${p}-row.${p}-idle { opacity: 0.45; }
.${p}-pair { display: flex; align-items: center; gap: 4px; min-width: 0; }
.${p}-pair > input { flex: 1 1 0; min-width: 0; width: 100%; height: var(--${p}-ctl-h); padding-block: 0; text-align: center; }
.${p}-pair > .${p}-axis { flex: 0 0 auto; opacity: 0.7; font-size: 0.9em; }
.${p}-pair > .${p}-link { flex: 0 0 26px; width: 26px; height: var(--${p}-ctl-h); padding: 0; margin: 0; line-height: 1; }
.${p}-pair > .${p}-link[aria-pressed="false"] { opacity: 0.45; }

${app} .window-content { padding: 0.5rem 0.75rem; gap: var(--${p}-section-gap); overflow-y: auto; }
${app} .window-content > form, ${app} .standard-form, ${app} .window-content > .standard-form > * { gap: var(--${p}-section-gap); }
${app} fieldset { margin: var(--${p}-section-margin) 0 0; padding: 0.2rem 0.6rem 0.4rem; gap: 0.2rem; }
${app} fieldset > legend, ${app} .${p}-section-head { font-size: var(--${p}-title-size); font-weight: 600; padding: 0 0.3rem; margin: 0; line-height: var(--${p}-title-lh); cursor: pointer; user-select: none; }
${app} fieldset > legend { margin-left: var(--${p}-title-indent); }
${app} fieldset > legend:not([data-${p}-collapse]) { cursor: default; }
${app} .window-content :is(h2, h3, h4).${p}-section-head { font-size: var(--${p}-title-size); font-family: inherit; margin: 0.35rem 0 0.1rem; padding: 0 0 1px; border-bottom-width: 1px; line-height: 1.4; }
${app} .window-content p { margin: 0; }
${app} fieldset.${p}-collapsed { padding-bottom: 0; border-bottom-color: transparent; border-left-color: transparent; border-right-color: transparent; }
${app} fieldset.${p}-collapsed > :not(legend), ${app} .${p}-hidden-by-header { display: none !important; }
${app} .form-group { margin: 0; padding: 0; gap: 0.5rem; line-height: 1.2; min-height: 0; transition: opacity 120ms; }
${app} { --input-height: var(--${p}-ctl-h); }
${app} .window-content .tab.active { row-gap: var(--${p}-section-gap); gap: var(--${p}-section-gap); }
${app} .window-content fieldset { row-gap: var(--${p}-row-gap); gap: var(--${p}-row-gap); }
${app} .window-content .tab.active > * + .form-group, ${app} fieldset > .form-group + .form-group { margin-top: 0; }
${app} .form-group :is(input:not([type="checkbox"]):not([type="range"]), select:not([multiple])) { height: var(--input-height); }
${app} .form-group :is(input:not([type="checkbox"]):not([type="range"]), select:not([multiple])) { padding-block: 0; }
${app} .form-group { min-height: var(--input-height); }
${app} .window-content :is(fieldset, .form-group, ${s}, .tab) { flex-shrink: 0; }
${app} .form-group > label { line-height: var(--input-height); }
${app} .form-group .form-fields { gap: 0.3rem; }
/* One control column: Foundry's labels take the kit's label width, so its boxes, sliders and tick boxes start where the kit's do. */
${app} .form-group:not(.stacked) > label { flex: 0 0 var(--${p}-label-w); max-width: var(--${p}-label-w); min-width: 0; }
${app} .form-group:not(.stacked) > .form-fields { flex: 1 1 0; min-width: 0; }
${app} .form-group:not(.stacked) > .form-fields:has(> input[type="checkbox"]:only-child) { justify-content: flex-start; }
${app} .form-group:not(.stacked) > .form-fields > input[type="checkbox"]:only-child,
${app} .form-group:not(.stacked) > input[type="checkbox"] { flex: 0 0 auto; margin: 0; }
${app} .form-group:not(.stacked) > label + input[type="checkbox"] { margin-right: auto; }
${app} .form-group .form-fields > input[type="number"], ${app} .form-group .form-fields range-picker > input[type="number"] { margin-right: calc(var(--${p}-unit-w) + 0.4rem); }
${app} p.hint.${p}-hint-tip { display: none; }

/* Pinned footer (compact.pinFooter): the submit row stays at the bottom while the rest scrolls under it. */
.application.${p}-pinned-footer .window-content > :is(footer, .form-footer) {
  position: sticky; bottom: calc(-1 * var(--${p}-pad-bottom, 8px)); z-index: 2; flex-shrink: 0;
  margin: 0 calc(-1 * var(--${p}-pad-x, 12px)) calc(-1 * var(--${p}-pad-bottom, 8px));
  padding: 0.4rem var(--${p}-pad-x, 12px) var(--${p}-pad-bottom, 8px);
  background: var(--${p}-window-bg, var(--${p}-footer-bg, var(--color-cool-5, #1d1f24)));
  border-top: 1px solid var(--color-border-light-2, rgba(128, 128, 128, 0.35));
}
/* Pinned top block (compact.pinTop): one sticky block over the scroller's top and side padding, in whole pixels. */
.application.${p}-pinned-top .${p}-pin-top {
  position: sticky; top: calc(-1 * var(--${p}-pad-top, 0px)); z-index: 3; flex-shrink: 0;
  display: flex; flex-direction: column; gap: var(--${p}-section-gap);
  margin: calc(-1 * var(--${p}-pad-top, 0px)) calc(-1 * var(--${p}-pad-x, 0px)) 0;
  padding: var(--${p}-pad-top, 0px) var(--${p}-pad-x, 0px) 0;
  background: var(--${p}-window-bg, var(--${p}-footer-bg, var(--color-cool-5, #1d1f24)));
  /* Belt and braces over the scroller's top padding (a scroller whose padding wasn't measured): a shadow in the window colour. */
  box-shadow: 0 calc(-1 * var(--${p}-pad-top, 8px)) 0 0 var(--${p}-window-bg, var(--${p}-footer-bg, var(--color-cool-5, #1d1f24)));
}
.application.${p}-pinned-top .${p}-pin-top > :is(nav, fieldset, .form-group, .${p}-section) { position: static; margin: 0; }
/* The scroll bar's room is always kept: no narrowing (and no jump of pinned parts) when one appears. */
.application:is(.${p}-pinned-top, .${p}-pinned-footer) .window-content { scrollbar-gutter: stable; }

/* Footer switch (footerSwitch): a labelled checkbox beside the submit button. */
.${p}-footer-row { display: flex; align-items: center; gap: 0.4rem; }
.${p}-footer-row > button[type="submit"] { flex: 1; }
.${p}-footer-switch { display: inline-flex; align-items: center; gap: 0.3rem; flex: 0 0 auto; white-space: nowrap; margin: 0 0.5rem 0 0; cursor: pointer; }
.${p}-footer-switch input { margin: 0; }
.${p}-footer-switch[hidden] { display: none; }

/* Weighted slider (ui.range with curve / zeroAt / end, and kit.weighted on a Foundry row). */
.${p}-wslide, .${p}-weighted-fields { display: flex; align-items: center; gap: 0.4rem; min-width: 0; }
/* (Parent + element in the selectors: Foundry's own .form-fields input rules would otherwise stretch the box.) */
:is(.${p}-wslide, .${p}-weighted-fields) > input.${p}-wslider { flex: 1; min-width: 0; margin: 0; height: var(--${p}-ctl-h); }
:is(.${p}-wslide, .${p}-weighted-fields) > input.${p}-wbox { flex: 0 0 4.2em; width: 4.2em; min-width: 0; height: var(--${p}-ctl-h); padding-block: 0; text-align: right; }
:is(.${p}-wslide, .${p}-weighted-fields) > input.${p}-wbox.${p}-wbox-wide { flex-basis: 5.5em; width: 5.5em; }
.${p}-wslide > .${p}-unit, .${p}-weighted-fields > .${p}-wunit { flex: 0 0 var(--${p}-unit-w); width: var(--${p}-unit-w); text-align: left; overflow: visible; white-space: nowrap; font-variant-numeric: tabular-nums; font-size: 0.9em; opacity: 0.75; }
.${p}-wvalue[hidden], .${p}-weighted-fields > input[hidden] { display: none !important; }

.${p}-field-menu { position: fixed; z-index: 10000; min-width: 15rem; max-width: 24rem; padding: 0.25rem 0;
  background: var(--color-cool-5, #1d1f24); color: var(--color-text-light-highlight, #f0f0e0);
  border: 1px solid var(--color-cool-3, #555); border-radius: 6px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5); font-size: var(--font-size-13, 13px); }
.${p}-field-menu .${p}-menu-info { padding: 0.2rem 0.7rem 0.3rem; opacity: 0.6; font-style: italic; border-bottom: 1px solid rgba(255, 255, 255, 0.1); margin-bottom: 0.15rem; }
.${p}-field-menu button { display: flex; align-items: center; gap: 0.5rem; width: 100%; height: auto; margin: 0; padding: 0.3rem 0.7rem;
  background: none; border: none; border-radius: 0; color: inherit; text-align: left; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.${p}-field-menu button i { width: 1rem; text-align: center; opacity: 0.8; flex: 0 0 1rem; }
.${p}-field-menu button:hover:not([disabled]) { background: rgba(255, 255, 255, 0.1); }
.${p}-field-menu button[disabled] { opacity: 0.35; cursor: default; }
${previewCss(p)}`;
}
