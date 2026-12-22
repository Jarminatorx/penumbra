export const getPath = (o, path) => path.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o);
export const setPath = (o, path, v) => { const ks = path.split("."); let x = o; for (const k of ks.slice(0, -1)) x = (x[k] ??= {}); x[ks.at(-1)] = v; };
export const blank = v => v === null || v === undefined || v === "";
const asList = v => (Array.isArray(v) ? v : v instanceof Set ? [...v] : null);
export function same(a, b) {
  const la = asList(a), lb = asList(b);
  if (la || lb) {
    // Lists (levels): same members, in any order; an empty list is blank.
    const x = (la ?? (blank(a) ? [] : [a])).map(String).sort(), y = (lb ?? (blank(b) ? [] : [b])).map(String).sort();
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  return (blank(a) && blank(b)) || a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9);
}

/** Fields the sheet writes live: every named field but hidden bookkeeping. */
export function liveFields(root) {
  return [...root.querySelectorAll("[name]")].filter(el =>
    el.tagName !== "BUTTON" && el.type !== "submit" && el.type !== "hidden" && !el.disabled
    && el.getAttribute("name")
    // Parts inside Foundry's own form elements (multi-select…): the element itself carries the value.
    && !el.parentElement?.closest("multi-select, multi-checkbox, range-picker, color-picker, string-tags, document-tags"));
}

/** A field's value, typed like the light's current value (numbers, booleans, blanks as null). */
export function fieldValue(el, like) {
  if (el.type === "checkbox") return !!el.checked;
  if (el.tagName === "SELECT" && el.multiple) return [...el.selectedOptions].map(o => o.value);
  let v = el.value;
  if (v instanceof Set) return [...v];
  if (Array.isArray(v)) return v;
  if (typeof v === "number") return v;
  if (v === "" || v === undefined) return null;
  if (typeof like === "number" || el.type === "number" || el.type === "range" || el.tagName === "RANGE-PICKER") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof like === "boolean") return v === "true" || v === true;
  return v;
}
