import { emits } from "../../host/scene/lights.js";
import { borrowTypeStates } from "../../light/descriptor.js";

/** The saved light a placeable stands for (a drag clone's original, a sheet preview's id). */
export const idOf = light => light?._original?.document?.id ?? light?._original?.id ?? light?.document?.id ?? light?.id ?? null;

/** Does a placeable have a light shape to draw from right now? */
const hasShape = light => (light?.lightSource?.shape?.points?.length ?? 0) >= 6
  && emits(light.lightSource);

const isLightObject = o => !!o?.document && (o.document.documentName === "AmbientLight" || "lightSource" in o);

/**
 * Every Ambient Light object on the lighting layer: its placeables, plus
 * anything light-like in its containers (core's preview container holds drag
 * clones).
 * @returns {{saved: object[], previews: object[]}}
 */
export function lightObjects() {
  const layer = canvas.lighting;
  const saved = new Set(), previews = new Set();
  const previewBox = layer?.preview;
  for (const l of layer?.placeables ?? []) if (isLightObject(l)) (l.isPreview || l._original ? previews : saved).add(l);
  for (const c of [previewBox, layer?.objects, ...(layer?.children ?? [])]) {
    for (const o of c?.children ?? []) {
      if (!isLightObject(o)) continue;
      if (o.isPreview || o._original || c === previewBox) previews.add(o);
      else saved.add(o);
    }
  }
  for (const p of previews) saved.delete(p);
  return { saved: [...saved], previews: [...previews] };
}

/** Proxies, by light id: a preview's document with the saved light's source (kept, so they compare equal frame to frame). */
const proxies = new Map();

function proxyFor(id, preview, original) {
  let p = proxies.get(id);
  if (!p || p._pvPreview !== preview || p._pvOriginal !== original) {
    p = { _pvPreview: preview, _pvOriginal: original, isPreview: true, _pvProxy: true };
    proxies.set(id, p);
  }
  const od = original.document, pd = preview.document;
  Object.assign(p, {
    document: pd, lightSource: original.lightSource,
    _pvShift: { dx: (Number(pd.x) || 0) - (Number(od.x) || 0), dy: (Number(pd.y) || 0) - (Number(od.y) || 0) }
  });
  borrowTypeStates(p, [preview, original]);
  return p;
}

/**
 * The object to draw for each light id. A preview (drag clone) wins while one
 * exists: from its own light shape if it has one, else as a proxy (the saved
 * light's shape moved to the preview's place), since core may hide the saved
 * light's source meanwhile, or leave it where it was.
 */
export function candidates() {
  const { saved, previews } = lightObjects();
  const out = new Map();
  for (const l of saved) out.set(idOf(l), l);
  let n = 0;
  const used = new Set();
  for (const pv of previews) {
    const id = idOf(pv) ?? `preview-${n++}`;
    const original = pv._original?.lightSource ? pv._original : out.get(id);
    if (hasShape(pv)) out.set(id, pv);
    else if ((original?.lightSource?.shape?.points?.length ?? 0) >= 6) { out.set(id, proxyFor(id, pv, original)); used.add(id); }
  }
  for (const id of proxies.keys()) if (!used.has(id)) proxies.delete(id);
  return out;
}

export function forgetProxies() {
  proxies.clear();
}
