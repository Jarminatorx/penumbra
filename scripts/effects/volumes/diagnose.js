import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { emits, typeInForce } from "../../host/scene/lights.js";
import { frameRate } from "../../host/frame/schedule.js";
import { rawVolume, sceneLookOf, storedVolume, usesDefaults, volumeOf, worldLook } from "./config.js";
import { candidates, idOf, lightObjects } from "./lights.js";
import { stageTree } from "./order.js";
import { isSheetOpen, openSheetIds, unsavedCore, unsavedLook } from "./sheets.js";
import { sightPolygons, sightTarget, sightUniforms } from "./sight.js";
import { rebuildsOf } from "./build.js";
import { takeStats } from "./draw.js";
import { entriesById, entryOf } from "./entries.js";
import { orderFound } from "./order.js";
import { framesRunning, volumeRoot } from "./root.js";
import { setting } from "./setup.js";
import { builtQuality, drawFailed } from "./sync.js";

/** What one light looks like to the renderer right now (for diagnose / watch). */
function lightReport(id, objs, chosen) {
  const desc = o => o ? {
    preview: !!(o.isPreview || o._original), source: !!o.lightSource,
    active: o.lightSource ? emits(o.lightSource) : false,
    shape: (o.lightSource?.shape?.points?.length ?? 0) / 2,
    at: [Math.round(o.document?.x ?? 0), Math.round(o.document?.y ?? 0)]
  } : null;
  const e = entryOf(id);
  const u = e?.mesh?.shader?.uniforms;
  return {
    id, name: chosen?.document?.name ?? objs[0]?.document?.name, lightType: typeInForce((chosen ?? objs[0])?.document),
    from: !chosen ? "nothing" : chosen._pvProxy ? "proxy" : (chosen.isPreview || chosen._original) ? "preview" : "saved",
    objects: objs.map(desc),
    drawn: !!e, origin: u ? [...u.uOrigin].map(Math.round) : null,
    falloff: u?.uFalloff, distance: u ? Math.round(u.uDistance) : null,
    color: u ? [...u.uColor].map(v => Math.round(v * 255)) : null,
    preview: !!chosen && chosen !== canvas.lighting?.placeables?.find?.(l => l.document?.id === id),
    sheetOpen: isSheetOpen(id), unsaved: unsavedLook(id) !== null, unsavedCore: unsavedCore(id),
    rebuilds: rebuildsOf(id),
    texture: e?.rt && e.sprite?.visible ? [e.rt.width, e.rt.height] : null,
    samples: e?.beam ? e.samples : null,
    beamWalls: e?.beam ? e.wallZ ?? [] : null,
    volume: volumeOf((chosen ?? objs[0])?.document),
    stored: storedVolume((chosen ?? objs[0])?.document) ?? null,
    usesDefaults: usesDefaults(rawVolume((chosen ?? objs[0])?.document))
  };
}

function snapshot() {
  const { saved, previews } = lightObjects();
  const byId = new Map();
  for (const o of [...saved, ...previews]) {
    const id = idOf(o) ?? "(no id)";
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(o);
  }
  const chosen = candidates();
  const ids = new Set([...[...entriesById()].map(([id]) => id), ...openSheetIds(), ...previews.map(idOf).filter(Boolean),
    ...saved.filter(o => storedVolume(o.document)).map(idOf).filter(Boolean)]);
  return {
    version: game.modules.get(MODULE_ID)?.version,
    enabled: setting("thisClient"),
    failed: drawFailed(),
    defaultOn: setting("defaultOn"),
    worldLook: worldLook(), sceneLook: sceneLookOf(canvas?.scene),
    root: !!volumeRoot(),
    parent: volumeRoot()?.parent?.constructor?.name ?? null,
    visionFilter: !!volumeRoot()?.mask, sightTexture: sightUniforms().uSightOn ? `${sightTarget()?.width}x${sightTarget()?.height}` : null, sightPolygons: volumeRoot()?.mask ? sightPolygons().length : null, order: orderFound(), stage: volumeRoot() ? stageTree(canvas.stage ?? canvas.app?.stage, volumeRoot()) : null,
    tickerRunning: framesRunning(),
    quality: builtQuality(),
    previews: previews.length,
    previewContainer: canvas.lighting?.preview?.children?.length ?? null,
    openSheets: openSheetIds(),
    lights: [...ids].map(id => lightReport(id, byId.get(id) ?? [], chosen.get(id)))
  };
}

export function diagnose() {
  const out = snapshot();
  console.log(`${MODULE_ID} | volumes | diagnose`, out);
  console.log(`${MODULE_ID} | volumes | diagnose ${JSON.stringify(out)}`);
  return out;
}

/*
 * watch(): one console line a second for a minute (or until watch(false)),
 * each a JSON snapshot: which objects exist for each light (saved, previews),
 * which one is drawn, whether a sheet is open and its unsaved values are
 * read, how often each light was rebuilt, and frame stats (fps, this
 * feature's CPU ms per frame, kilo-pixels shaded per frame).
 */
const watching = { timer: null, until: 0 };

export function stopWatch() {
  clearInterval(watching.timer);
  watching.timer = null;
}

export function watch(on = true, seconds = 60) {
  stopWatch();
  if (!on) { console.log(`${MODULE_ID} | volumes | watch off`); return; }
  watching.until = Date.now() + seconds * 1000;
  console.log(`${MODULE_ID} | volumes | watch on for ${seconds}s: open a light's sheet, move its sliders, drag a light`);
  watching.timer = setInterval(() => {
    if (Date.now() > watching.until) { stopWatch(); console.log(`${MODULE_ID} | volumes | watch off`); return; }
    try {
      const s = snapshot();
      const st = takeStats(), n = Math.max(1, st.frames);
      const frame = { quality: builtQuality(), fps: Math.round(frameRate()), cpuMs: +(st.cpuMs / n).toFixed(2),
        softKpx: Math.round(st.softPx / n / 1000), motesKpx: Math.round(st.motesPx / n / 1000),
        samples: [...entriesById()].filter(([, e]) => e.beam).map(([, e]) => e.samples) };
      const short = { frame, previews: s.previews, sheets: s.openSheets, lights: s.lights.map(l => ({
        id: l.id, from: l.from, objects: l.objects, drawn: l.drawn, origin: l.origin, sheetOpen: l.sheetOpen,
        unsaved: l.unsaved ? { b: l.volume.brightness, rays: l.volume.rays.brightness, falloff: l.volume.falloff } : null,
        core: l.unsavedCore, color: l.color, rebuilds: l.rebuilds })) };
      console.log(`${MODULE_ID} | volumes | watch ${JSON.stringify(short)}`);
    } catch (err) {
      errorOnce("volumes.watch", "the volumetrics watch couldn't take its snapshot", err);
    }
  }, 1000);
}
