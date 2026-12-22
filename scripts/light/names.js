// Labels that light names start with: core's ("Ambient Light") and Penumbra's types.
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

// Core numbers a new light as the scene's light count + 1; `extra` holds names about to be created alongside.
export function numberedName(scene, label, extra = []) {
  const taken = new Set([...namesTaken(scene), ...extra]);
  let n = (scene?.lights?.size ?? 0) + 1 + extra.length;
  while (taken.has(`${label} (${n})`)) n++;
  return `${label} (${n})`;
}

// A spotlight and its target share one number, starting at `prefer`.
export function pairedNumber(scene, labels, prefer = null) {
  const taken = new Set(namesTaken(scene));
  let n = Number.isFinite(prefer) && prefer > 0 ? prefer : (scene?.lights?.size ?? 0) + 1;
  while (labels.some(l => taken.has(`${l} (${n})`))) n++;
  return n;
}

// A default name takes the new type's label and keeps its number; a name the user chose stays (null).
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
