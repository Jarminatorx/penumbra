import { MODULE_ID } from "../../core/ids.js";
import { locateLight } from "../../core/soft-shadows/wall-graph.js";
import { pxPerUnit } from "../../host/scene/canvas.js";
import { sourceRadius, lightSources } from "../../host/scene/lights.js";
import { patchReport, layerReport } from "../../host/render/shader-patch.js";
import { describeLight } from "../../light/descriptor.js";
import { lightConfig, storedFlags, lightDocument, shouldSoften } from "./config.js";
import { polygonArea } from "../../core/polygon.js";
import { pendingDraws } from "./mask.js";
import { bulbRadius, maskBudget, softSpec } from "./spec.js";
import { FEATURE, KEY, perf } from "./state.js";
import { visionPatched } from "./vision.js";
import { lightEdges, wallCaches, wallReport } from "./walls.js";
import { previewedUnder } from "../../host/settings/values.js";

export function resetPerf() {
  for (const k of Object.keys(perf)) perf[k] = 0;
  perf.since = performance.now();
  for (const src of lightSources()) if (src?.[KEY]) src[KEY].perf = null;
}
/** What type of light a source is, for timing. */
export function sourceLightType(source) {
  const lightType = describeLight(source).lightType;
  return lightType === "point" && source.object?.document?.documentName === "Token" ? "token" : lightType;
}

export function perfReport() {
  const secs = Math.max(0.001, (performance.now() - perf.since) / 1000);
  const lights = [], byType = {};
  for (const src of lightSources()) {
    const p = src?.[KEY]?.perf;
    if (!p?.n) continue;
    const lightType = sourceLightType(src);
    lights.push({ id: src.sourceId, lightType, updates: p.n, perSec: +(p.n / secs).toFixed(1), avgMs: +(p.ms / p.n).toFixed(2), lastMs: +p.last.toFixed(2), maxMs: +p.max.toFixed(2),
      shapeAvgMs: p.shapes ? +(p.shapeMs / p.shapes).toFixed(2) : 0, walls: src[KEY].cache?.graph.edges.length ?? 0, dynamicWalls: src[KEY].dyn?.cache.graph.edges.length ?? 0,
      mask: src[KEY].rt ? `${src[KEY].rt.width}x${src[KEY].rt.height}` : "none" });
    const k = (byType[lightType] ??= { lights: 0, updates: 0, ms: 0, shapeMs: 0, shapes: 0 });
    k.lights++; k.updates += p.n; k.ms += p.ms; k.shapeMs += p.shapeMs; k.shapes += p.shapes;
  }
  for (const k of Object.values(byType)) {
    k.avgMaskMs = +(k.ms / Math.max(1, k.updates)).toFixed(2);
    k.avgShapeMs = +(k.shapeMs / Math.max(1, k.shapes)).toFixed(2);
    delete k.ms; delete k.shapeMs;
  }
  const rate = v => +(v / secs).toFixed(1);
  return {
    seconds: +secs.toFixed(1),
    cache: { hitsPerSec: rate(perf.hits + perf.keyHits), missesPerSec: rate(perf.misses), staticBuilds: perf.builds, avgBuildMs: perf.builds ? +(perf.buildMs / perf.builds).toFixed(2) : 0, dynamicBuilds: perf.dynBuilds, cached: wallCaches.size },
    masks: { drawnPerSec: rate(perf.draws), unchangedPerSec: rate(perf.unchanged), deferredPerSec: rate(perf.deferred) },
    shapes: { perSec: rate(perf.shapes), avgMs: perf.shapes ? +(perf.shapeMs / perf.shapes).toFixed(2) : 0, sweepsSkipped: perf.sweepsSkipped },
    byType, lights
  };
}

const textureBytes = texture => (texture && !texture.destroyed ? texture.width * texture.height * 4 : 0);

/** For the performance panel: mask and wall-cache rates since the last reading, and what the masks hold now. Resets the counters. */
export function perfReading() {
  const secs = Math.max(0.001, (performance.now() - perf.since) / 1000);
  let lights = 0, bytes = 0, largest = 0;
  for (const src of lightSources()) {
    const st = src?.[KEY];
    if (!st?.rt || st.rt.destroyed) continue;
    lights++;
    bytes += textureBytes(st.rt) + textureBytes(st.baseRt);
    largest = Math.max(largest, st.rt.width, st.rt.height);
  }
  const reading = {
    masks: { drawnPerSec: perf.draws / secs, deferredPerSec: perf.deferred / secs, unchangedPerSec: perf.unchanged / secs, lights, bytes, largest, budgetBytes: maskBudget().bytes, wantedBytes: maskBudget().wanted, texelFactor: maskBudget().factor },
    walls: { hitsPerSec: (perf.hits + perf.keyHits) / secs, missesPerSec: perf.misses / secs, builds: perf.builds + perf.dynBuilds }
  };
  resetPerf();
  return reading;
}

/** The walls in a softened light's range and how its mask used them, from the edges its mask is drawn from. */
function wallsOf(source, st) {
  if (!st || !shouldSoften(source)) return null;
  const spec = st.spec ?? softSpec(source);
  const { from, edges } = lightEdges(source, spec.heights, spec);
  return from === "none" ? null : wallReport(source, edges, spec.heights, spec);
}

/** The light to report on: the one given (a placeable works too), else the selected one, else the softened light with most walls. */
function pickSource(source) {
  const all = [...lightSources()];
  const walls = s => s[KEY].cache?.graph.edges.length ?? 0;
  source ??= canvas.lighting?.controlled?.[0]?.lightSource
    ?? all.filter(s => s?.[KEY]?.on).sort((a, b) => walls(b) - walls(a))[0]
    ?? all[0];
  if (source && !source.data && "lightSource" in source) source = source.lightSource;
  return source?.data ? source : null;
}

function maskReport(source, st) {
  return {
    maskOn: !!st?.on, maskSize: st?.rt ? `${st.rt.width}x${st.rt.height}` : "none",
    edgesFrom: st?.edgesFrom ?? "none", wallCount: st?.cache?.graph.edges.length ?? 0, faces: st?.cache?.graph.faces.length ?? 0, rooms: st?.rooms ? { faces: st.rooms.graph.faces.length, inside: locateLight(st.rooms.graph, source.data.x, source.data.y).face } : null
  };
}

function shapeReport(source, st) {
  return {
    polygonEdges: source.shape?.edges ? (source.shape.edges.size ?? source.shape.edges.length) : "absent",
    shape: st?.shapeInfo ?? "none", hardPoints: (st?.hardShape?.points.length ?? 0) / 2, shapePoints: (source.shape?.points?.length ?? 0) / 2
  };
}

function areaReport(source, st) {
  return {
    hard: Math.round(polygonArea(st?.hardShape?.points ?? source.shape?.points ?? [])),
    shape: Math.round(polygonArea(source.shape?.points ?? [])),
    detect: Math.round(polygonArea(st?.detectShape?.points ?? [])),
    circle: Math.round(Math.PI * sourceRadius(source) ** 2)
  };
}

function reachReport(source, st) {
  return {
    center: [Math.round(source.data?.x), Math.round(source.data?.y)], radius: Math.round(sourceRadius(source)), sweepRadius: Math.round(st?.hardShape?.config?.radius ?? source.shape?.config?.radius ?? NaN), maxR: Math.round(canvas.dimensions?.maxR ?? NaN), bulb: Math.round(bulbRadius(source)),
    sweeps: (st?.sweeps ?? []).map(({ flat, ...rest }) => rest),
    spec: st?.spec ? { x: Math.round(st.spec.x), y: Math.round(st.spec.y), bulb: Math.round(st.spec.bulb), range: Math.round(st.spec.range), rect: st.spec.rect.map(Math.round), hull: st.spec.hull, detect: st.spec.detect, heights: st.spec.heights } : null,
    maskRect: st?.uvRect ? [...st.uvRect].map(v => +v.toFixed(4)) : null
  };
}

/** Console helper: how a light's layer shaders look. Prints a JSON line to copy. */
export function diagnose(source, exposureReport) {
  source = pickSource(source);
  if (!source) return console.log(`${MODULE_ID} | soft-shadows | no light source found (light off or out of reach?)`);
  const st = source[KEY];
  const out = {
    source: source.sourceId, class: source.constructor?.name, softened: shouldSoften(source),
    ...maskReport(source, st),
    ...shapeReport(source, st),
    clipper: !!globalThis.ClipperLib, preview: previewedUnder(`${FEATURE}.`), pendingDraws: pendingDraws.size,
    config: lightConfig(source), flags: storedFlags(lightDocument(source)),
    heights: st?.heights ?? null, pxPerUnit: pxPerUnit(),
    walls: wallsOf(source, st),
    areas: areaReport(source, st),
    ...reachReport(source, st),
    failures: patchReport().failures.mask ?? {}, drawSwaps: patchReport().swaps.mask ?? {}, layers: {}, exposure: exposureReport(), visionPatched,
    perf: perfReport()
  };
  out.layers = layerReport(source, (sh, layer) => ({
    meshShaderSame: layer?.mesh ? layer.mesh.shader === layer.shader : "no mesh",
    patched: !!sh?.uniforms && "penumbraEnabled" in sh.uniforms,
    enabled: sh?.uniforms?.penumbraEnabled,
    maskBound: !!st?.rt && sh?.uniforms?.penumbraMask === st.rt
  }));
  console.log(`${MODULE_ID} | soft-shadows | diagnose`, out);
  console.log(JSON.stringify(out));
  return out;
}
