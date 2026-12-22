/** Labels light names start with: core's ("Ambient Light") and Penumbra's types. */
export function lightLabels() {
  const L = k => game.i18n.localize(k);
  const core = globalThis.CONFIG?.AmbientLight?.documentClass?.metadata?.label;
  return {
    point: L(core ?? "DOCUMENT.AmbientLight"),
    spot: L("PENUMBRA.Spot.SourceName"),
    target: L("PENUMBRA.Spot.TargetName"),
    directional: L("PENUMBRA.Directional.Name")
  };
}

function namesTaken(scene) {
  const lights = scene?.lights;
  const all = lights?.contents ?? (typeof lights?.[Symbol.iterator] === "function" ? [...lights] : []);
  return all.map(l => l?.name);
}

/**
 * A new light's name the way core numbers them: "<label> (n)", n = the
 * number of lights in the scene + 1, raised past any name already taken.
 * `extra`: names about to be created alongside (so two new lights differ).
 */
export function numberedName(scene, label, extra = []) {
  const taken = new Set([...namesTaken(scene), ...extra]);
  let n = (scene?.lights?.size ?? 0) + 1 + extra.length;
  while (taken.has(`${label} (${n})`)) n++;
  return `${label} (${n})`;
}

/**
 * One number free for every label (a spotlight and its target: "Spotlight (12)"
 * and "Spotlight target (12)"), starting at `prefer` (else after the scene's lights).
 */
export function pairedNumber(scene, labels, prefer = null) {
  const taken = new Set(namesTaken(scene));
  let n = Number.isFinite(prefer) && prefer > 0 ? prefer : (scene?.lights?.size ?? 0) + 1;
  while (labels.some(l => taken.has(`${l} (${n})`))) n++;
  return n;
}

/**
 * A light's name after it becomes another type: a default name ("Ambient
 * Light (5)", "Spotlight", empty) takes the new type's label and keeps its
 * number; a name the user chose is kept (null = leave as is).
 */
export function renamedFor(doc, toType) {
  const labels = lightLabels();
  const label = labels[toType];
  if (!label) return null;
  const name = String(doc?.name ?? "").trim();
  const known = Object.values(labels);
  const m = name.match(/^(.*) \((\d+)\)$/);
  if (m && known.includes(m[1])) return m[1] === label ? null : `${label} (${m[2]})`;
  if (!name || known.includes(name)) return numberedName(doc.parent, label);
  return null;
}
