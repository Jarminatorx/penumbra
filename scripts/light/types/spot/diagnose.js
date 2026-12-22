import { MODULE_ID } from "../../../core/ids.js";
import { layerReport, patchReport } from "../../../host/render/shader-patch.js";
import { hiddenByPeel, lightHandles, within, worldPos } from "../../marker/control-icon.js";
import { typeState } from "../../descriptor.js";
import { isTypeSource, sourceClassOf } from "../base.js";
import { isSource } from "./flags.js";
import { shaderState } from "./shader.js";
import { SPOT_TYPE } from "./type.js";

/** Console helper: what the selected (or first) spotlight's shaders look like. */
export function diagnose(light) {
  light ??= canvas.lighting?.controlled?.find(l => isSource(l.document))
    ?? canvas.lighting?.placeables?.find(l => isSource(l.document));
  if (!light) return console.log(`${MODULE_ID} | spot | no spotlight source found`);
  const src = light.lightSource;
  const out = {
    light: light.id,
    sourceClass: src?.constructor?.name ?? "none",
    isSpotSource: isTypeSource(src, SPOT_TYPE),
    shader: src ? shaderState(src) : "none",
    pool: typeState(light, "spot")?.geom ? "yes" : (typeState(light, "spot")?.reason ?? "unknown"),
    failures: patchReport().failures.spot ?? {},
    layers: {}
  };
  out.drawSwaps = patchReport().swaps.spot ?? {};
  const shown = o => o ? `${o.constructor?.name}(children=${o.children?.length ?? 0}, visible=${o.visible}, eventMode=${o.eventMode}, holdsIcon=${within(o, light.controlIcon)})` : "none";
  out.display = { field: shown(light.field), controls: shown(light.controls), controlIcon: shown(light.controlIcon) };
  const kids = o => (o?.children ?? []).map(c => ({
    cls: c.constructor?.name, name: c.name ?? null, visible: c.visible, eventMode: c.eventMode,
    x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0), children: c.children?.length ?? 0
  }));
  out.display.controlsChildren = kids(light.controls);
  out.display.lightChildren = kids(light);
  out.display.handles = lightHandles(light).map(h => {
    const p = worldPos(h);
    return { dx: Math.round(p.x - light.document.x), dy: Math.round(p.y - light.document.y), visible: h.visible, eventMode: h.eventMode, hiddenByUs: hiddenByPeel(h) };
  });
  out.display.controlsProps = light.controls ? Object.keys(light.controls).filter(k => !k.startsWith("_") && typeof light.controls[k] === "object").slice(0, 30) : [];
  try {
    out.layerTable = Object.fromEntries(Object.entries(sourceClassOf(SPOT_TYPE)._layers ?? {})
      .map(([k, v]) => [k, v?.defaultShader?.name ?? typeof v?.defaultShader]));
  } catch (err) { out.layerTable = String(err); }
  out.layers = !src ? {} : layerReport(src, shader => {
    const u = shader?.uniforms ?? {};
    return { patched: "spotEnabled" in u, spotEnabled: u.spotEnabled, cosInner: u.spotCosInner, cosOuter: u.spotCosOuter, dropoff: u.spotDropoff };
  });
  console.log(`${MODULE_ID} | spot | diagnose`, out);
  console.log(JSON.stringify(out));
  return out;
}
