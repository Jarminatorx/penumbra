import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { makeLogger } from "../../host/log.js";
import { debugOn } from "../../host/settings/values.js";

/** What Spot and Directional each need before they define anything: setting keys, labels, a debug log and the on / off setting. */
export function typeScaffold(id, labels) {
  let debug = false;
  const { log } = makeLogger(id, () => debug);
  const key = name => `${id}.${name}`;
  return {
    key,
    log,
    debugging: () => debug,
    label: name => game.i18n.localize(`PENUMBRA.${labels}.${name}`),
    registerEnabled() {
      game.settings.register(MODULE_ID, key("enabled"), {
        name: `PENUMBRA.${labels}.Feature.Name`,
        hint: `PENUMBRA.${labels}.Feature.Hint`,
        scope: "world", config: true, type: Boolean, default: true, requiresReload: true
      });
    },
    watchDebug() {
      debug = debugOn();
      Hooks.on("penumbraDebug", on => { debug = on; });
    }
  };
}

/** Light placeables, saved and dragged previews, whose document passes `test`. */
export function lightsWhere(test) {
  const layer = canvas.lighting;
  if (!layer) return [];
  return [...(layer.placeables ?? []), ...(layer.preview?.children ?? [])].filter(light => test(light.document));
}

/** Creates Ambient Lights on `levels`, and without levels when the scene refuses them. `levels` null: the scene has none. */
export async function createLights(scene, docs, levels, type) {
  if (!levels) return scene.createEmbeddedDocuments("AmbientLight", docs, { keepId: true });
  try {
    return await scene.createEmbeddedDocuments("AmbientLight", docs.map(doc => ({ ...doc, levels })), { keepId: true });
  } catch (err) {
    errorOnce(`${type}.create-levels`, `${type} | creating lights with levels failed; created without them`, err);
    return scene.createEmbeddedDocuments("AmbientLight", docs, { keepId: true });
  }
}
