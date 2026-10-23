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
 *
 * Class names: `${prefix}-section`, `${prefix}-row`, `${prefix}-label`,
 * `${prefix}-help`, `${prefix}-chev`, `${prefix}-collapsed`, `${prefix}-slide`,
 * `${prefix}-field`, `${prefix}-unit`, `${prefix}-end`, `${prefix}-grid`,
 * `${prefix}-note`, `${prefix}-actions`, `${prefix}-na`, `${prefix}-compact`
 * (on the window, for the whole-sheet tightening), `${prefix}-field-menu`.
 */

export const KIT_VERSION = 1;
/** Revision within a version (look and behaviour tweaks, no markup changes): tells copies apart. */
export const KIT_REVISION = "1.3";

const escapeAttr = s => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const escapeHtml = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const titleOf = el => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const blank = v => v === null || v === undefined || v === "";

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
      } else if (ev.target === p.box && p.box.placeholder !== "") {
        p.slider.value = p.box.placeholder;   // blank: back to the default
      }
    };
    root.addEventListener("input", relay, true);
    root.addEventListener("change", relay, true);
  }

  /* ---------- section builders: rows in a 2-column grid (label (?) | control + unit) ---------- */
  const ui = {
    row(label, hint, control, { cls = "" } = {}) {
      return `<div class="${c("row")} ${cls}">
      <span class="${c("label")}">${label}${hint ? helpIcon(hint) : ""}</span>
      ${control}
    </div>`;
    },
    select(name, current, options) {
      return `<select class="${c("span")}" name="${name}">${options.map(([v, label]) =>
        `<option value="${escapeAttr(v)}" ${String(current ?? "") === String(v) ? "selected" : ""}>${label}</option>`).join("")}</select>`;
    },
    number(name, value, { min, max, step, placeholder, unit } = {}) {
      const attr = (k, v) => (v === undefined || v === null ? "" : ` ${k}="${escapeAttr(v)}"`);
      return `<div class="${c("field")}">
        <input type="number" name="${name}" value="${escapeAttr(value)}"${attr("min", min)}${attr("max", max)}${attr("step", step)}${attr("placeholder", placeholder)}>
        <span class="${c("unit")}">${unit ?? ""}</span>
      </div>`;
    },
    /**
     * A slider and a number box, linked: slide or type. The number box carries
     * the field's name (it's what saves; blank = the default, shown as its
     * placeholder); the slider just drives it. suffix: the unit after them.
     * ends: [left, right] words either side of the slider (a blend of two things).
     */
    range(name, value, min, max, step, suffix = "", { placeholder, ends } = {}) {
      const blankVal = blank(value);
      const slideTo = blankVal ? (placeholder ?? min) : value;
      const ph = placeholder === undefined || placeholder === null ? "" : ` placeholder="${escapeAttr(placeholder)}"`;
      const end = i => (ends ? `<span class="${c("end")}">${ends[i]}</span>` : "");
      return `<div class="${c("slide")}${ends ? ` ${c("ends")}` : ""}">
        ${end(0)}<input type="range" class="${c("slider")}" value="${escapeAttr(slideTo)}" min="${min}" max="${max}" step="${step}" data-${P}-for="${escapeAttr(name)}">${end(1)}
        <input type="number" class="${c("slide-num")}" name="${name}" value="${blankVal ? "" : escapeAttr(value)}" min="${min}" max="${max}" step="${step}"${ph}>
        <span class="${c("unit")}">${suffix ?? ""}</span>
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
      linkSliders(section);
      matchLabelColour(app?.element ?? root, section);
    }
  };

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
      try {
        const bg = getComputedStyle(win).backgroundColor;
        if (alphaOf(bg) >= 0.9) win.style.setProperty(`--${P}-footer-bg`, bg);
      } catch { /* the default background applies */ }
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
        if (fs.classList.contains(c("section"))) continue;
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
  /** "rgb(r, g, b)" / "rgba(r, g, b, a)" → its alpha (1 when none). */
  const alphaOf = col => { const m = /rgba?\(([^)]+)\)/.exec(col ?? ""); const p = m ? m[1].split(/[ ,/]+/).filter(Boolean) : []; return p.length >= 4 ? Number(p[3]) : m ? 1 : 0; };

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

  let clipboard = null;   // { value, kind }, this client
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
    attach(root, { fields, fieldItems, sectionItems = null, enabled = () => true }) {
      const flag = `_${P}Menu`;
      root[flag]?.abort();
      const watch = root[flag] = new AbortController();
      root.addEventListener("contextmenu", async ev => {
        if (ev.shiftKey || !enabled()) return;
        const all = fields();
        const legend = ev.target.closest(`legend, .${c("section-head")}`);
        if (legend) {
          if (!sectionItems) return;
          const box = legend.closest("fieldset") ?? legend.parentElement;
          const inside = all.filter(el => box?.contains(el));
          if (!inside.length) return;
          ev.preventDefault();
          menu.open(ev.clientX, ev.clientY, await sectionItems(inside));
          return;
        }
        const row = ev.target.closest(`.${c("row")}, .form-group`);
        if (!row) return;
        const inRow = all.filter(el => row.contains(el));
        const el = inRow.find(f => f.contains(ev.target) || f === ev.target) ?? inRow[0];
        if (!el) return;
        ev.preventDefault();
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
    copyItem(el, value, label) { return { label, icon: "fa-solid fa-copy", action: () => { clipboard = { value, kind: kindOf(el) }; } }; },
    /** A Paste item: enabled when the copied value fits this field. labels: { some(valueShown), none }. */
    pasteItem(el, labels, show = v => String(v)) {
      const ok = clipboard && clipboard.kind === kindOf(el)
        && (el.tagName !== "SELECT" || [...el.options].some(o => o.value === String(clipboard.value)));
      return { label: ok ? labels.some(show(clipboard.value, el)) : labels.none, icon: "fa-solid fa-paste", disabled: !ok, action: () => setFieldValue(el, clipboard.value) };
    },
    clipboard: () => clipboard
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

  return {
    version: KIT_VERSION, prefix: P, cls: c,
    escapeAttr, escapeHtml, refit, helpIcon, helpOf, addHelp, addChevron,
    isCollapsed, saveCollapsed, makeCollapsible, linkSliders,
    ui, compact, menu, setFieldValue, kindOf, installStyles
  };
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
:root { --${p}-unit-w: 1.9rem; --${p}-ctl-h: 22px; --${p}-row-gap: 3px; --${p}-label-w: 45%; --${p}-section-gap: 4px; --${p}-section-margin: 0px; --${p}-title-lh: 1.2; --${p}-title-size: calc(var(--font-size-14, 14px) + 1px); --${p}-title-indent: 0.9em; }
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
.${p}-collapsed > legend .${p}-chev, legend.${p}-collapsed .${p}-chev, .${p}-section-head.${p}-collapsed .${p}-chev { transform: rotate(-90deg); }
.${p}-help { font-size: 0.8em; margin-left: 0.3em; opacity: 0.55; cursor: help; }
.${p}-help:hover { opacity: 1; }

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
  position: sticky; bottom: 0; z-index: 2; flex-shrink: 0;
  margin: 0 -0.75rem -0.5rem; padding: 0.4rem 0.75rem 0.5rem;
  background: var(--${p}-footer-bg, var(--color-cool-5, #1d1f24));
  border-top: 1px solid var(--color-border-light-2, rgba(128, 128, 128, 0.35));
}

.${p}-field-menu { position: fixed; z-index: 10000; min-width: 15rem; max-width: 24rem; padding: 0.25rem 0;
  background: var(--color-cool-5, #1d1f24); color: var(--color-text-light-highlight, #f0f0e0);
  border: 1px solid var(--color-cool-3, #555); border-radius: 6px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5); font-size: var(--font-size-13, 13px); }
.${p}-field-menu .${p}-menu-info { padding: 0.2rem 0.7rem 0.3rem; opacity: 0.6; font-style: italic; border-bottom: 1px solid rgba(255, 255, 255, 0.1); margin-bottom: 0.15rem; }
.${p}-field-menu button { display: flex; align-items: center; gap: 0.5rem; width: 100%; height: auto; margin: 0; padding: 0.3rem 0.7rem;
  background: none; border: none; border-radius: 0; color: inherit; text-align: left; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.${p}-field-menu button i { width: 1rem; text-align: center; opacity: 0.8; flex: 0 0 1rem; }
.${p}-field-menu button:hover:not([disabled]) { background: rgba(255, 255, 255, 0.1); }
.${p}-field-menu button[disabled] { opacity: 0.35; cursor: default; }
`;
}
