/**
 * Penumbra – Volumetrics (feature "volumes"; merged from the standalone
 * penumbra-volumes 0.5.0).
 *
 * Lightweight volumetrics for Ambient Lights: rays, motes and mist in the air,
 * tinted by the light. Works for all three Penumbra light types:
 *   point        rays radiating from the light, cut by walls (its lit shape)
 *   spotlight    a visible beam from the light to its pool
 *   directional  parallel shafts across the scene, through gaps in walls
 *
 * How (kept cheap on purpose)
 * - One PIXI.Mesh per light with volumes on: a quad with a procedural
 *   fragment shader (volume-shader.js), no textures, ADD blend. Lights with
 *   volumes off cost nothing; an element too faint to see is skipped.
 * - Clipped by a Graphics mask = the light source's own lit polygon (the hull
 *   of light + pool for a spotlight), so walls block it exactly as they block
 *   the light. Nothing touches walls, edges or perception.
 * - Real time: every frame, each light is checked cheaply (its source's
 *   shape, position, colour, settings); only a light that changed has its
 *   quad, mask and uniforms rebuilt. Drag clones are drawn instead of the
 *   saved light while they exist, so volumes follow drags; an open sheet's
 *   Volumetrics tab is read every frame (light-config.js also saves its
 *   fields live; its Preview switch, when off, shows the saved values).
 * - Drawn at the bottom of the interface group (above lighting and fog), so a
 *   vision-mask filter keeps it inside what the viewer can see.
 *
 * Per light: flags.penumbra.volumes (flags["penumbra-volumes"].volume, the
 * standalone module's, still read until migrated).
 * Settings: volumes.enabled (world master toggle), volumes.thisClient,
 * strength, quality, daylight, defaultOn, debug. Shift+Alt+V toggles this client.
 * API: game.modules.get("penumbra").api.volumes.
 *
 * Targets Foundry v14 only.
 */

import { VERTEX, fragmentSource, defaultUniforms } from "./volume-shader.js";
import { ELEMENTS, FALLOFF, normalizeVolume, isVisible, volumeFrame, intersectRect, sceneAlpha, falloffDistance, beamNorm, tintRGB, fanApex, beamSamples, motesWide, QUALITY, beamWalls } from "./core/volume-geometry.js";
import { FLAGS } from "./core/flag-schema.js";
import { describeLight, kindState, setKindState } from "./light/descriptor.js";
import { maskService } from "./light/mask-service.js";
import { clearFlag, flagChanged, flagField, flagPrefix, readFlag, writeFlag } from "./host/flags.js";
import { MODULE_ID, lightKind, kindInForce, emits, sourceRadius, pxPerUnit, quality, qualityLevel, debugOn, previewedSetting, liveSwitch, viewTransform, errorOnce } from "./shared.js";
import { tokenHeight } from "./host/heights.js";
import { softEdge } from "./host/lights.js";
import { occluders } from "./host/occluders.js";
import { onLightEvent } from "./host/light-events.js";
import { onTearDown } from "./host/lifetime.js";
import { everyFrame, frameRate } from "./host/schedule.js";
import { scalesFor } from "./motion.js";

const FEATURE = "volumes";
/** Full setting key for this feature. */
const S = k => `${FEATURE}.${k}`;

const L = key => game.i18n.localize(`PENUMBRA.Volumes.${key}`);
// The settings window's unsaved value first (live preview).
const setting = key => previewedSetting(S(key));

let debug = false;
const logged = new Set();
const log = (...parts) => { if (debug) console.log(`${MODULE_ID} | volumes | ${parts.join(" ")}`); };
const logOnce = (key, ...parts) => { if (!logged.has(key)) { logged.add(key); log(...parts); } };

/* -------------------------------------------- */
/*  Flags and light kinds                       */
/* -------------------------------------------- */

/** Unsaved values from an open light sheet's Volumetrics tab, by light id (this client). */
const overrides = new Map();
/** Unsaved core fields from an open light sheet (colour, intensity), by light id. */
const coreLive = new Map();
/** Open light sheets: light id → { section, root }. Read every frame (see pollSheets). */
const sheets = new Map();
/** Lights whose sheet has Preview off (light-config.js): drawn from their saved values. */
const previewOff = new Set();

/** Deep merge of plain objects (b wins). */
function merge(a, b) {
  if (!b || typeof b !== "object") return a;
  const out = a && typeof a === "object" ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(out[k], v) : v;
  return out;
}

/** The saved flags (the merged module's first, then the standalone module's). */
const storedVolume = doc => readFlag(doc, FLAGS.volumes);

/** The raw flags a light is drawn from (unsaved sheet edits over saved values). */
function rawVolume(doc) {
  const saved = storedVolume(doc);
  const live = overrides.get(doc?.id);
  return live ? merge(saved, live) : saved;
}

/*
 * Defaults: a light that uses defaults (the Volumetrics tab's "Use defaults",
 * the default for any light without a look of its own) is drawn with the
 * scene's look (flags.penumbra.volumesLook) or else the world's (setting
 * volumes.look), and only its own Enabled. Otherwise it's drawn with its own.
 */
const OWN_ONLY = new Set(["enabled", "useDefaults"]);
/** A look: everything but Enabled / Use defaults. */
function lookOnly(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (!OWN_ONLY.has(k)) out[k] = v;
  return out;
}
const hasLook = raw => !!raw && Object.entries(raw).some(([k, v]) => !OWN_ONLY.has(k) && v !== null && v !== undefined);
const worldLook = () => game.settings.get(MODULE_ID, S("look"));
const sceneLookOf = scene => readFlag(scene, FLAGS.volumesLook) ?? null;
/** The look lights using defaults get in this scene (raw, not normalized). */
function defaultLook(scene = canvas?.scene) {
  return merge(lookOnly(worldLook()), lookOnly(sceneLookOf(scene)));
}
/** Does this light (unsaved edits first) use the defaults? */
const usesDefaults = raw => (typeof raw?.useDefaults === "boolean" ? raw.useDefaults : !hasLook(raw));

/** A light's volume settings (unsaved sheet edits first). */
function volumeOf(doc) {
  const raw = rawVolume(doc);
  const flags = usesDefaults(raw) ? { ...defaultLook(), enabled: raw?.enabled } : raw;
  return normalizeVolume(flags, setting("defaultOn"));
}


/** A light's colour as [r, g, b] 0–1 (null when untinted); an open sheet's unsaved colour first. */
function rawColorOf(doc) {
  const live = coreLive.get(doc?.id);
  const c = live && live.color !== undefined ? live.color : doc?.config?.color;
  if (c === null || c === undefined || c === "") return null;
  const col = foundry.utils.Color.from(c);
  return col.valid ? [...col.rgb] : null;
}

/** A light's Color Intensity (an open sheet's unsaved value first). */
function alphaOf(doc) {
  const live = coreLive.get(doc?.id)?.alpha;
  return Number.isFinite(Number(live)) && live !== "" && live !== undefined ? Number(live) : Number(doc?.config?.alpha ?? 0.5);
}

/**
 * The air's colour, [r, g, b] 0–1 (0.50.12). As Foundry treats a light's colour: no colour or black is untinted
 * (white light); Color Intensity is how strongly it tints, not how bright: at 0.5 (the default) and above the full
 * colour, below it mixed towards white. Black used to make the air black (gone), and Intensity scaled its brightness.
 */
export function airColor(rgb, alpha = 0.5) {
  if (!rgb || Math.max(rgb[0], rgb[1], rgb[2]) < 1 / 255) return [1, 1, 1];
  const k = Math.min(1, Math.max(0, 2 * (Number.isFinite(alpha) ? alpha : 0.5)));
  return rgb.map(v => 1 + (v - 1) * k);
}
function colorOf(doc) { return airColor(rawColorOf(doc), alphaOf(doc)); }

const AIR_INTENSITY = 1;

/** A light id → a number 0–1 (so neighbouring lights don't look identical). */
function seedOf(id) {
  let h = 2166136261;
  for (const ch of String(id ?? "")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/* -------------------------------------------- */
/*  Renderer                                    */
/* -------------------------------------------- */

const state = {
  root: null,          // PIXI.Container at the bottom of canvas.interface
  entries: new Map(),  // light id → { holder, mesh, mask, key, points, obj, intensity }
  dirty: true,         // rebuild everything on the next frame
  frames: null,        // the tick's place in the schedule, from init()
  t0: 0,
  visionFilter: null,
  rebuilds: new Map(), // light id → rebuild count (for watch())
  quality: null,       // the quality the entries were built for
  stats: { frames: 0, cpuMs: 0, softPx: 0, motesPx: 0, since: 0 }   // for watch()
};

/** This client's quality level. */
function qualityKey() {
  return String(qualityLevel());
}
/** The numbers for a quality key (the general Quality setting's volumetrics part). */
const Qof = () => quality().volumes;

/** Shaders are compiled once per part and quality (PIXI caches programs by source). */
function makeShader(part, q) {
  return PIXI.Shader.from(VERTEX, fragmentSource({ part, maxSamples: Qof().maxSamples }), defaultUniforms());
}

function scheduleSync() { state.dirty = true; }
/** Something about the lights may have changed: they're looked over on the next frame (0.36: every frame). */
function checkLights() { state.check = true; }
/** Looked over anyway this often (ms), in case a change came by a way no hook reports. */
const CHECK_MS = 500;

/**
 * One light's display objects:
 *   holder
 *   ├─ mask      Graphics: the light's lit shape, full resolution (walls cut here)
 *   └─ inner     Container masked by it
 *      ├─ High:  one mesh, everything at full resolution
 *      └─ Medium / Low: a sprite showing `rt` (rays, mist, glow drawn at ½ / ¼
 *                resolution into it each frame by a detached mesh) and a
 *                full-resolution motes mesh (specks stay crisp).
 */
function makeEntry() {
  const q = qualityKey();
  const reduced = Qof().resolution < 1;
  const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(8), 2)
    .addAttribute("aDepthValue", new Float32Array(4), 1).addIndex(new Uint16Array(6));
  const mesh = new PIXI.Mesh(geometry, makeShader(reduced ? "soft" : "all", q));
  mesh.blendMode = PIXI.BLEND_MODES.ADD;
  mesh.eventMode = "none";
  const mask = new PIXI.Graphics();
  mask.eventMode = "none";
  const inner = new PIXI.Container();
  inner.eventMode = "none";
  inner.mask = mask;
  const holder = new PIXI.Container();
  holder.eventMode = "none";
  holder.addChild(mask, inner);
  const e = { holder, inner, mask, geometry, mesh, meshes: [mesh], quality: q, reduced, key: null, points: null, obj: null, samples: null };
  if (reduced) {
    e.rt = PIXI.RenderTexture.create({ width: 16, height: 16, resolution: 1 });
    e.sprite = new PIXI.Sprite(e.rt);
    e.sprite.blendMode = PIXI.BLEND_MODES.ADD;
    e.sprite.eventMode = "none";
    e.motes = new PIXI.Mesh(geometry, makeShader("motes", q));
    e.motes.blendMode = PIXI.BLEND_MODES.ADD;
    e.motes.eventMode = "none";
    e.meshes.push(e.motes);
    inner.addChild(e.sprite, e.motes);
  } else {
    inner.addChild(mesh);
  }
  state.root.addChild(holder);
  return e;
}

function destroyEntry(e) {
  e.holder.parent?.removeChild(e.holder);
  e.inner.mask = null;
  if (e.reduced) e.mesh.destroy();   // detached: not destroyed with the holder
  e.holder.destroy({ children: true });
  e.rt?.destroy(true);
  e.geometry.destroy();
}

/** Set uniforms on every mesh of an entry. */
function setUniforms(e, values) {
  for (const m of e.meshes) Object.assign(m.shader.uniforms, values);
}

/**
 * Whether a light's shadow mask shades its air. A spotlight's air is a beam above the floor, cut by its own walls
 * (spotWalls); a dragged preview's mask sits where the saved light is.
 */
const shadedByMask = (light, kind) => kind !== "spot" && !light._pvProxy && !!light.lightSource && maskService().maskOf(light.lightSource) !== null;

/** The polygon the air is clipped to: the hard shape, or where the mask shades the air, all the light can reach. */
function airClip(light, kind) {
  const src = light.lightSource;
  if (!shadedByMask(light, kind)) return describeLight(src).hardShape?.points;
  if (kind !== "directional") return src.shape?.points;
  const [x, y, w, h] = visibleRect();
  return [x, y, x + w, y, x + w, y + h, x, y + h];
}

/** The width of the fade Foundry gives the edge this air is clipped to (px); 0 where something else shapes the air's edge. */
const airEdge = (light, kind, shaded) => (shaded || kind === "spot" || light._pvProxy || !light.lightSource ? 0 : softEdge(light.lightSource));

/** What the air is drawn on: its rect, or its polygon with a fade `edge` px wide inside it. */
function shapeGeometry(geometry, [x, y, w, h], polygon, edge) {
  if (edge > 0) {
    new foundry.canvas.geometry.PolygonMesher(polygon, { offset: -edge }).triangulate(geometry);
    return;
  }
  geometry.getBuffer("aVertexPosition").update(new Float32Array([x, y, x + w, y, x, y + h, x + w, y + h]));
  geometry.getBuffer("aDepthValue").update(new Float32Array([1, 1, 1, 1]));
  geometry.getIndex().update(new Uint16Array([0, 1, 2, 2, 1, 3]));
}

const NO_SHADE = { uShadeOn: 0 };

function shadeUniforms(e) {
  const mask = e.shaded ? maskService().maskOf(e.obj.lightSource) : null;
  if (!mask) {
    // The mask went (Soft Shadows off for this light): sync rebuilds the clip.
    if (e.shaded) state.check = true;
    return NO_SHADE;
  }
  e.shadeRect ??= new Float32Array(4);
  e.shadeRect.set(mask.rect);
  return { uShadeOn: 1, uShadeTex: mask.texture, uShadeRect: e.shadeRect, uShadeDark: mask.darkness };
}

/** The data volumeFrame needs for one light placeable (or proxy), or null (nothing to draw). */
function lightData(light, kind) {
  const src = light.lightSource;
  const doc = light.document;
  // A proxy may borrow a source core has switched off during the drag: its last shape is still good.
  if (!src || (!light._pvProxy && !emits(src)) || doc.hidden || doc.config?.negative) return null;
  let shape = airClip(light, kind);
  if (!shape || shape.length < 6) return null;
  const shift = light._pvShift;   // a proxy: the saved light's shape, moved to where the preview is
  const d = canvas.dimensions;
  const sr = d.sceneRect;
  if (kind === "directional") {
    // Penumbra keeps the direction it last built the shape for (orbiting lights included).
    const rotation = kindState(light, "directional")?.rotation
      ?? game.modules.get(MODULE_ID)?.api?.directional?.getRotation?.(light)
      ?? doc.rotation;
    return { rotation, sceneRect: [sr.x, sr.y, sr.width, sr.height], shape, icon: [Number(doc.x) || 0, Number(doc.y) || 0] };
  }
  if (kind === "spot") {
    const spot = kindState(light, "spot");
    const t = spot?.target ?? canvas.scene?.lights?.get(readFlag(doc, FLAGS.spot)?.targetId);
    if (!t) return null;
    // The cone from the light's current position to its target (so it follows a drag even
    // before the spotlight re-aims); height and angles from the spot geometry. The pool
    // (shape) stays where the target is.
    const g = spot?.geom;
    let beam = null;
    // The lamp where a pendulum motion has it (spot.lamp), else the document.
    const lx = spot?.lamp?.x ?? doc.x, ly = spot?.lamp?.y ?? doc.y;
    if (g?.frame?.h > 0) {
      const h = g.frame.h, dx = t.x - lx, dy = t.y - ly, len = Math.hypot(dx, dy, h);
      beam = { h, axis: [dx / len, dy / len, -h / len], inner: g.inner, outer: g.outer, dropoff: Number(spot.cfg?.dropoff) || 0, dist: len };
    }
    return { x: lx, y: ly, target: { x: t.x, y: t.y }, shape, beam };
  }
  if (shift) {
    shape = shape.map((v, i) => v + (i % 2 ? shift.dy : shift.dx));
    return { x: doc.x, y: doc.y, radius: sourceRadius(src), shape };
  }
  return { x: src.x, y: src.y, radius: sourceRadius(src), shape };
}

/**
 * The walls that stop a spotlight's beam in the air (volume-shader.js uWallSeg / uWallZ): those that stop
 * light (not an open door's own edge, not Distance walls, not one-way walls the lamp shines through), with their
 * heights from host/heights.js. A light-only edge in an open doorway (a moving door's panel) still stops it.
 * None for a light that isn't stopped by walls.
 */
function spotWalls(light, frame) {
  const none = { seg: new Float32Array(64), z: new Float32Array(32), count: 0 };
  const doc = light.document;
  if (!frame?.beam || doc?.walls === false) return none;
  const ppu = pxPerUnit() || 1;
  const H = frame.beam.h / ppu;
  const z = Number(doc.elevation) || 0;
  const lamp = { x: frame.origin[0], y: frame.origin[1], z };
  const level = light.lightSource?.level;
  const walls = occluders((level?.edges ?? canvas.edges)?.values?.() ?? [], {
    level, oneWay: { from: lamp },
    onHeightError: err => errorOnce("volumes.wallBounds", "volumes | a wall's heights failed; the beam's air treats it as full height", err)
  });
  return beamWalls(walls, lamp, H, frame.rect, 16, frame.mask);
}

/** The saved light a placeable stands for (a drag clone's original, a sheet preview's id). */
const idOf = light => light?._original?.document?.id ?? light?._original?.id ?? light?.document?.id ?? light?.id ?? null;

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
function lightObjects() {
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
  for (const kind of ["spot", "directional"]) setKindState(p, kind, kindState(preview, kind) ?? kindState(original, kind));
  return p;
}

/**
 * The object to draw for each light id. A preview (drag clone) wins while one
 * exists: from its own light shape if it has one, else as a proxy (the saved
 * light's shape moved to the preview's place), since core may hide the saved
 * light's source meanwhile, or leave it where it was.
 */
function candidates() {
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

/** Everything that changes a light's volume, as one string (compared each frame). */
function changeKey(light, kind, vol) {
  const doc = light.document, src = light.lightSource;
  const spot = kind === "spot" ? kindState(light, "spot") : null;
  const t = spot?.target ?? null;
  return [
    kind, doc.x, doc.y, doc.rotation, doc.hidden, doc.config?.color, doc.config?.alpha, doc.config?.negative,
    src?.radius, src?.x, src?.y, src?.active, src?.data?.disabled,
    t ? `${t.x},${t.y}` : "", kindState(light, "directional")?.rotation ?? "",
    spot ? `${spot.geom?.inner},${spot.geom?.outer},${spot.geom?.frame?.h},${spot.cfg?.dropoff}` : "",
    canvas.dimensions?.size, JSON.stringify(vol), JSON.stringify(coreLive.get(doc.id) ?? null)
  ].join("|");
}

/** A tint as a shader vec4: rgb, w = 1 when set. */
const tintVec = hex => new Float32Array(hex ? [...tintRGB(hex), 1] : [1, 1, 1, 0]);

/** Directional fan (see fanApex). */
function fanUniforms(frame, vol) {
  const { dist, apex } = fanApex(frame, vol.fan);
  return { uFanDist: dist, uFanApex: new Float32Array(apex) };
}

/**
 * An element whose brightness × the light's overall brightness is below this
 * can't be seen (a fraction of one colour step): it's sent as 0, and the
 * shader skips its noise entirely.
 */
const INVISIBLE = 0.01;

/** (Re)build one light's quad, mask and uniforms. Returns false if there's nothing to draw. */
function build(e, light, kind, vol, edge) {
  const doc = light.document;
  e.doc = doc;
  let frame = null;
  try {
    const data = lightData(light, kind);
    frame = data ? volumeFrame(kind, data) : null;
  } catch (err) {
    console.error(`${MODULE_ID} | volumes | failed to build the volume of light ${doc.id}`, err);
  }
  if (!frame) return false;

  // Quad: the frame's rect, trimmed to the scene (directional lights cover it all).
  const scene = visibleRect();
  const [x, y, w, h] = intersectRect(frame.rect, scene ?? frame.rect) ?? frame.rect;
  e.rect = [x, y, w, h];
  shapeGeometry(e.geometry, e.rect, frame.mask, edge);
  e.beam = frame.beam ?? null;
  // The pool's floor (ft), for tokens' heights against the beam (tokenCut).
  e.floorZ = Number(kindState(light, "spot")?.target?.elevation ?? kindState(light, "spot")?.target?.document?.elevation ?? 0) || 0;

  e.mask.clear().beginFill(0xffffff, 1).drawPolygon(frame.mask).endFill();
  e.maskPts = frame.mask;

  const el = k => {
    const b = vol[k].brightness * vol.brightness < INVISIBLE ? 0 : vol[k].brightness;
    return new Float32Array([b, vol[k].density, vol[k].scale, vol[k].drift]);
  };
  const grid = canvas.dimensions.size || 100;
  setUniforms(e, {
    uClip: new Float32Array([x, y, x + w, y + h]),
    uMoteWide: motesWide(grid, vol.motes.density, vol.motes.scale) ? 1 : 0,
    uKind: frame.kind,
    uOrigin: new Float32Array(frame.origin),
    uAxis: new Float32Array(frame.axis),
    uLength: Math.max(1, frame.length),
    uSpread: frame.spread || 0.3,
    uBeamOn: frame.beam ? 1 : 0,
    uBeamAxis: new Float32Array(frame.beam?.axis ?? [0, 0, -1]),
    uBeamH: frame.beam?.h ?? 1,
    uBeamCos: new Float32Array(frame.beam ? [Math.cos(frame.beam.inner), Math.cos(frame.beam.outer)] : [0.95, 0.9]),
    uBeamDrop: frame.beam?.dropoff ?? 0,
    uBeamNorm: frame.beam ? beamNorm(frame.beam) : 1,
    // No source to blur or glow for a directional light.
    uBlur: frame.kind === 2 ? 0 : vol.sourceBlur * (canvas.dimensions.size || 100),
    uGlow: frame.kind === 2 || vol.sourceGlow * vol.brightness < INVISIBLE ? 0 : vol.sourceGlow,
    uTintR: tintVec(vol.rays.tint), uTintM: tintVec(vol.motes.tint), uTintF: tintVec(vol.mist.tint),
    ...fanUniforms(frame, vol),
    uFalloff: FALLOFF[vol.falloff],
    uDistance: Math.max(1, falloffDistance(vol, frame, pxPerUnit())),
    uColor: new Float32Array(colorOf(doc)),
    uRays: el("rays"), uMotes: el("motes"), uMist: el("mist"),
    uGrid: canvas.dimensions.size || 100,
    uSeed: seedOf(idOf(light))
  });
  // Walls in a spotlight's beam (0.50.13): the air the lamp can't reach behind them stays dark.
  let walls = null;
  try { walls = frame.kind === 1 ? spotWalls(light, frame) : null; }
  catch (err) { errorOnce(`volumes.walls-${idOf(light)}`, `light ${idOf(light)}: the walls in its beam couldn't be read; its volume ignores them`, err); }
  setUniforms(e, { uWallSeg: walls?.seg ?? new Float32Array(64), uWallZ: walls?.z ?? new Float32Array(32), uWallCount: walls?.count ?? 0 });
  e.walls = walls?.count ?? 0;
  // For diagnose(): the walls fed, nearest first, as [edge id, bottom, top] in the beam's height units (0 the lamp, -1 the floor).
  e.wallZ = walls ? Array.from({ length: walls.count }, (_, i) => [walls.ids?.[i] ?? i, +walls.z[2 * i].toFixed(3), +walls.z[2 * i + 1].toFixed(3)]) : [];
  // Overall brightness (Color Intensity tints, it doesn't brighten: airColor); as Color Intensity 0.5 gave before
  // 0.50.12. A whole-scene directional light is dialled down.
  e.intensity = AIR_INTENSITY * vol.brightness * (frame.kind === 2 ? 0.6 : 1);
  state.rebuilds.set(idOf(light), (state.rebuilds.get(idOf(light)) ?? 0) + 1);
  log(`light=${idOf(light)}${light._pvProxy ? "(proxy)" : light.isPreview ? "(preview)" : ""} kind=${kind} rect=${[x, y, w, h].map(Math.round).join(",")} mask=${frame.mask.length / 2}`);
  return true;
}

/**
 * Bring every light's volume up to date: cheap checks per light, a rebuild
 * only for those that changed (or all, after scheduleSync()).
 */
function sync() {
  if (!state.root) return;
  const all = state.dirty;
  state.dirty = false;
  const seen = new Set();
  for (const [id, light] of candidates()) {
    const doc = light.document;
    const kind = kindInForce(doc);
    if (kind === "target") continue; // target markers never get a volume
    let vol;
    try { vol = volumeOf(doc); }
    catch (err) { errorOnce(`volumes.settings-${id}`, `light ${id}: its volume settings can't be read; it draws no volume`, err); continue; }
    if (!isVisible(vol)) continue;
    const src = light.lightSource;
    const points = src ? describeLight(src).hardShape?.points ?? null : null;
    const key = changeKey(light, kind, vol);
    const shaded = shadedByMask(light, kind);
    const edge = airEdge(light, kind, shaded);
    let e = state.entries.get(id);
    if (e && !all && e.obj === light && e.points === points && e.pointCount === points?.length && e.key === key && e.shaded === shaded && e.edge === edge) {
      seen.add(id);
      continue;
    }
    const fresh = !e;
    e ??= makeEntry();
    if (!build(e, light, kind, vol, edge)) {
      if (fresh) destroyEntry(e);
      continue;
    }
    Object.assign(e, { key, points, pointCount: points?.length, obj: light, shaded, edge, drawnOnce: false });
    state.entries.set(id, e);
    seen.add(id);
  }
  for (const [id, e] of state.entries) {
    if (!seen.has(id)) { destroyEntry(e); state.entries.delete(id); }
  }
  if (all) applyVisionFilter();
}

/** The scene rect (masks and quads never need to go past it). */
function visibleRect() {
  const r = canvas.dimensions?.sceneRect;
  return r ? [r.x, r.y, r.width, r.height] : null;
}

/** The part of the scene on screen, in scene coordinates [x, y, w, h]. */
function viewRect() {
  const scr = canvas.app?.renderer?.screen;
  // The view now (stage position, scale, pivot), not worldTransform: it lags a frame behind a pan, and the
  // reduced-resolution rays and mist trailed by a frame at the screen's edge.
  const t = viewTransform();
  if (!scr || !t) return null;
  const x0 = -t.tx / t.a, y0 = -t.ty / t.d, x1 = (scr.width - t.tx) / t.a, y1 = (scr.height - t.ty) / t.d;
  return [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)];
}

const RT_MAX = 2048;
const roundUp = (v, step) => Math.max(step, Math.ceil(v / step) * step);

/**
 * Medium / Low: draw the light's rays, mist and glow into its small texture,
 * covering only the part of the light on screen, at ½ / ¼ of the screen's
 * pixel density. The sprite stretches it back over that part (smoothly), and
 * the full-resolution mask cuts it. Returns the pixels shaded.
 */
function renderSoft(e, view, density) {
  const r = view ? intersectRect(e.rect, view) : e.rect;
  if (!r) { e.sprite.visible = false; return 0; }
  // Pad by two texture pixels so the smooth stretch has something at the edges.
  const pad = 2 / Math.max(density, 1e-6);
  const x = r[0] - pad, y = r[1] - pad, w = r[2] + 2 * pad, h = r[3] + 2 * pad;
  let tw = Math.ceil(w * density), th = Math.ceil(h * density);
  const fit = Math.min(1, RT_MAX / Math.max(tw, th));
  tw = Math.max(1, Math.ceil(tw * fit)); th = Math.max(1, Math.ceil(th * fit));
  // Resize only when the size class changes (steps of 16 px), not every frame.
  const W = roundUp(tw, 16), H = roundUp(th, 16);
  if (e.rt.width !== W || e.rt.height !== H) e.rt.resize(W, H, true);
  const sx = W / w, sy = H / h;
  canvas.app.renderer.render(e.mesh, { renderTexture: e.rt, clear: true, transform: new PIXI.Matrix(sx, 0, 0, sy, -x * sx, -y * sy) });
  e.sprite.visible = true;
  e.sprite.position.set(x, y);
  e.sprite.width = w;
  e.sprite.height = h;
  return W * H;
}

/*
 * Tokens in the air (0.50.21). The air is drawn over tokens (0.50.20); over each token it's lessened by its
 * silhouette: a token in the air keeps TOKEN_SHOW of itself (the rest is the air over it: a figure in a beam, still
 * readable), and a token out of a spotlight's beam by height (flying over it, or under it) none of the air. One
 * small texture of the tokens' silhouettes in view (alpha = how much air goes), redrawn only when the view or a
 * token changes; the air's shader reads it once per pixel.
 */
const TOKEN_SHOW = 0.15;
/** Is (x, y) inside a flat polygon [x0, y0, x1, y1, …]? */
function insidePolygon(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const NO_CUT = { uTokenOn: 0 };
/** How much of a spotlight's beam is at (x, y) at a height (ft), 0–1 (0 outside its cone, 1 inside its inner cone). */
function beamAt(e, x, y, zft) {
  const b = e.beam, ppu = pxPerUnit() || 1;
  const o = e.mesh.shader.uniforms.uOrigin;
  const cosI = Math.cos(b.inner), cosO = Math.cos(b.outer);
  const z = (zft - (e.floorZ ?? 0)) * ppu - b.h;   // below the lamp: negative
  const vx = x - o[0], vy = y - o[1], len = Math.hypot(vx, vy, z) || 1;
  const c = (vx * b.axis[0] + vy * b.axis[1] + z * b.axis[2]) / len;
  return Math.min(1, Math.max(0, (c - cosO) / Math.max(cosI - cosO, 1e-4)));
}
/** How much of a token's height is inside a spotlight's beam, 0–1 (its centre; its elevation to its top). */
export function beamCoverage(e, x, y, bottom, top) {
  if (!e.beam) return 1;
  const N = 8;
  let sum = 0;
  for (let i = 0; i < N; i++) sum += beamAt(e, x, y, bottom + (top - bottom) * (i + 0.5) / N);
  return Math.min(1, sum / N * 1.5);   // most of a token in the beam: fully in
}
/** Whether a spotlight's beam passes over a token (between its top and the lamp), 0–1 (0.50.27). */
export function beamOver(e, x, y, top) {
  if (!e.beam) return 0;
  const lamp = (e.floorZ ?? 0) + e.beam.h / (pxPerUnit() || 1);
  if (!(lamp > top)) return 0;
  const N = 8;
  let most = 0;
  for (let i = 0; i < N; i++) most = Math.max(most, beamAt(e, x, y, top + (lamp - top) * (i + 0.5) / N));
  return most;
}
function tokenCut(view, scale) {
  const tokens = canvas.tokens?.placeables ?? [];
  if (!tokens.length || !view || !state.entries.size) return null;
  const st = (state.cut ??= { box: new PIXI.Container(), sprites: [], rt: null, key: null, rect: new Float32Array(4) });
  const inv = canvas.stage?.worldTransform ? canvas.stage.worldTransform.clone().invert() : new PIXI.Matrix();
  const parts = [];
  for (const t of tokens) {
    const m = t?.mesh;
    if (!m || m.destroyed || !m.texture || t.visible === false || m.visible === false || m.renderable === false) continue;
    const c = t.center ?? { x: t.x + t.w / 2, y: t.y + t.h / 2 };
    if (!intersectRect([c.x - 1, c.y - 1, 2, 2], view)) continue;
    const bottom = Number(t.document?.elevation) || 0;
    const top = bottom + tokenHeight(t.document);
    // In the beam: the air over it, and the token lit (TOKEN_LIT). Under it (the beam passes over its head): the air
    // over it as well, unlit. Over it (flying above the beam): none of the air.
    let cover = 0, over = 0;
    for (const e of state.entries.values()) {
      if (!e.rect || !intersectRect([c.x - 1, c.y - 1, 2, 2], e.rect) || (e.maskPts && !insidePolygon(e.maskPts, c.x, c.y))) continue;
      cover = Math.max(cover, beamCoverage(e, c.x, c.y, bottom, top));
      if (cover < 1) over = Math.max(over, beamOver(e, c.x, c.y, top));
      if (cover >= 1) break;
    }
    const airOver = Math.max(cover, over);
    const cutBy = 1 - (1 - TOKEN_SHOW) * airOver;
    parts.push({ m, cutBy, lit: cover, M: inv.clone().append(m.worldTransform) });
  }
  if (!parts.length) return null;
  const pad = 4;
  const x = view[0] - pad, y = view[1] - pad, w = view[2] + 2 * pad, h = view[3] + 2 * pad;
  const k = Math.min(0.5 * scale, 1024 / Math.max(w, h));
  const W = roundUp(Math.max(1, Math.ceil(w * k)), 16), H = roundUp(Math.max(1, Math.ceil(h * k)), 16);
  const key = `${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${W}x${H}|` + parts.map(p => `${p.M.a.toFixed(3)},${p.M.b.toFixed(3)},${p.M.tx.toFixed(1)},${p.M.ty.toFixed(1)},${p.cutBy.toFixed(2)},${p.lit.toFixed(2)},${p.m.tint},${p.m.texture.baseTexture.uid}`).join(";");
  if (!st.rt || st.rt.destroyed) st.rt = PIXI.RenderTexture.create({ width: W, height: H, resolution: 1 });
  if (key !== st.key) {
    st.key = key;
    if (st.rt.width !== W || st.rt.height !== H) st.rt.resize(W, H, true);
    while (st.sprites.length < parts.length) { const sp = new PIXI.Sprite(); st.sprites.push(sp); st.box.addChild(sp); }
    st.sprites.forEach((sp, i) => {
      const p = parts[i];
      sp.visible = !!p;
      if (!p) return;
      sp.texture = p.m.texture;
      sp.anchor.set(p.m.anchor?.x ?? 0, p.m.anchor?.y ?? 0);
      sp.transform.setFromMatrix(p.M);
      sp.alpha = p.cutBy;
      // How lit it is, as a grey tint: the texture's colour × it (the shader reads it back, unpremultiplied).
      const k = Math.min(1, Math.max(0, p.lit));
      const own = new PIXI.Color(p.m.tint).toNumber();
      const ch = sh => Math.round(((own >> sh) & 255) * k);
      sp.tint = (ch(16) << 16) | (ch(8) << 8) | ch(0);
    });
    canvas.app.renderer.render(st.box, { renderTexture: st.rt, clear: true, transform: new PIXI.Matrix(W / w, 0, 0, H / h, -x * W / w, -y * H / h) });
    st.rect[0] = x; st.rect[1] = y; st.rect[2] = w; st.rect[3] = h;
  }
  return { uTokenOn: 1, uTokenCut: st.rt, uTokenRect: st.rect };
}

/** Per frame: catch changes, then time, zoom, darkness, beam samples; draw the low-resolution parts. */
function tick() {
  if (!state.root) return;
  // Volumetrics switched off (world, live once started) or off for this client.
  const on = setting("thisClient") && setting("enabled") !== false;
  state.root.visible = on;
  if (!on) return;
  const t0 = performance.now();
  const q = qualityKey();
  if (q !== state.quality) {
    // A new quality: other shaders and display objects; rebuild every light.
    for (const e of state.entries.values()) destroyEntry(e);
    state.entries.clear();
    state.quality = q;
    state.dirty = true;
  }
  try {
    if (state.orderDue) placeAboveTokens();
    pollSheets();
    // Looked over only when something may have changed (a light refreshed, created, updated, a sheet open for
    // live editing), or every CHECK_MS: going over every light every frame (its settings, a key of its state)
    // cost in big scenes.
    if (state.dirty || state.check || sheets.size || t0 - (state.syncedAt ?? -Infinity) >= CHECK_MS) {
      state.check = false;
      state.syncedAt = t0;
      sync();
    }
  } catch (err) {
    // Never silently: once per session in the console (and to the GM), then keep trying each frame.
    if (!state.failed) {
      state.failed = true;
      console.error(`${MODULE_ID} | volumes | drawing failed`, err);
      if (game.user?.isGM) ui.notifications?.error(L("DrawError"));
    }
    return;
  }
  if (!state.entries.size) return;
  const Q = Qof();
  const time = ((performance.now() - state.t0) / 1000) % 3600;
  const zoom = canvas.stage?.scale?.x || 1;
  const res = canvas.app?.renderer?.resolution || 1;
  const px = 1 / zoom;
  const darkness = canvas.environment?.darknessLevel ?? canvas.darknessLevel ?? 1;
  const base = sceneAlpha(darkness, setting("daylight"), 1);
  const view = viewRect();
  const density = zoom * res * Q.resolution;   // texture px per scene px for the soft part
  // The soft part (rays, mist, glow; low resolution) every `every` frames, the lights taking turns; at once when
  // the view moves, a light is (re)built or its sheet is open. Its noise drifts slowly, so 30 or 20 updates a
  // second look the same; the motes stay at full rate.
  const every = Math.max(1, Q.every ?? 1);
  const viewKey = `${view ? view.map(v => Math.round(v)).join(",") : ""}|${density.toFixed(4)}`;
  state.frame = (state.frame ?? 0) + 1;
  let softPx = 0, motesPx = 0, turn = 0;
  let cut = null;
  try { cut = tokenCut(view, zoom * res); } catch (err) { errorOnce("volumes.tokenCut", "tokens couldn't be cut out of volumetric light; the air draws over them", err); }
  for (const [id, e] of state.entries) {
    setUniforms(e, cut ?? NO_CUT);
    setUniforms(e, state.sightU ?? NO_SIGHT);
    setUniforms(e, shadeUniforms(e));
    // Beam samples from how long the beam looks where it's drawn (hysteresis: no flicker while zooming).
    if (e.beam) e.samples = beamSamples(e.beam.dist * density, Q.maxSamples, e.samples);
    setUniforms(e, { uTime: time, uPx: px, uOctaves: Q.octaves, uSamples: e.samples ?? Q.maxSamples, uAlpha: base * (e.intensity ?? 1) * scalesFor(e.doc).glow });
    goboTint(e);
    const onScreen = view ? intersectRect(e.rect, view) : e.rect;
    const screenPx = onScreen ? onScreen[2] * onScreen[3] * (zoom * res) ** 2 : 0;
    if (e.reduced) {
      const due = every === 1 || !e.drawnOnce || e.viewKey !== viewKey || sheets.has(id) || (state.frame + turn) % every === 0;
      turn++;
      if (due) {
        softPx += renderSoft(e, view, density);
        e.viewKey = viewKey;
        e.drawnOnce = true;
      }
      motesPx += screenPx;
    } else {
      softPx += screenPx;
    }
  }
  const st = state.stats;
  st.frames++; st.cpuMs += performance.now() - t0; st.softPx += softPx; st.motesPx += motesPx;
}

/**
 * The light's gobo tints its air: its gobo uniforms (image, map, spin and drift
 * as the light has them this frame) copied from its own shader, with its
 * square. Nothing when it has none.
 */
function goboTint(e) {
  const src = e.obj?.lightSource;
  const layer = src?.layers?.illumination;
  const lu = (layer?.shader ?? layer?.mesh?.shader)?.uniforms;
  if (!lu || !(lu.pnGoboOn > 0) || !lu.pnGobo) {
    if (e.goboOn) { setUniforms(e, { pnGoboOn: 0 }); e.goboOn = false; }
    return;
  }
  const r = sourceRadius(src) || 1;
  e.goboRect ??= new Float32Array(3);
  e.goboRect[0] = (src.data?.x ?? 0) - r; e.goboRect[1] = (src.data?.y ?? 0) - r; e.goboRect[2] = 2 * r;
  const v = { pnGoboOn: lu.pnGoboOn, pnGobo: lu.pnGobo, pnGoboTile: lu.pnGoboTile ?? 0, pnGoboMode: lu.pnGoboMode ?? 0, uGoboRect: e.goboRect };
  for (const k of ["pnGoboA", "pnGoboB", "pnGoboPolar", "pnGoboMove", "pnGoboMean", "pnGoboFxA", "pnGoboFxB", "pnGoboFxC", "pnGoboFxD", "pnGoboOmni", "pnGoboFlow", "pnGoboP", "pnGoboFx", "pnGoboCoreZ"]) if (lu[k]) v[k] = lu[k];
  if ("pnGoboFxTile" in lu) v.pnGoboFxTile = lu.pnGoboFxTile;
  if ("pnGoboHw" in lu) v.pnGoboHw = lu.pnGoboHw;   // 0.50.30: the texture's own wrap (no seam in the air either)
  setUniforms(e, v);
  e.goboOn = true;
}

/**
 * Keep volumes inside what the viewer's tokens can see (0.50.16): their lines of sight (each vision source's `los`,
 * not limited by its vision range), as a mask. The air is lit, so a token sees a beam anywhere in its sight, as it
 * sees a lit floor there; Foundry's vision mask (0.50.15 and before) also cut it to where the floor below was lit or
 * in the token's own vision range, hiding most of a beam crossing unlit floor. Without token vision (the GM with no
 * token selected) everything shows, as for lights; with token vision and no vision source, nothing does.
 */
export function sightPolygons() {
  const out = [];
  for (const src of canvas.effects?.visionSources?.values?.() ?? []) {
    if (!src || src.active === false || src.destroyed) continue;
    const pts = src.los?.points ?? src.shape?.points;
    if (pts?.length >= 6) out.push(pts);
  }
  return out;
}
function applyVisionFilter() {
  if (!state.root) return;
  state.root.filters = null;
  // Masked only when this client looks through tokens: token vision on and a vision source, or a player (who sees
  // nothing without one). The GM with no token selected sees everything, as Foundry shows it (0.50.18).
  const polys = canvas.visibility?.tokenVision ? sightPolygons() : [];
  const want = !!canvas.visibility?.tokenVision && (polys.length > 0 || !game.user?.isGM);
  state.root.mask = null;
  if (state.sight) state.sight.visible = false;
  state.sightU = NO_SIGHT;
  if (!want) return;
  // Foundry's own vision with every place in sight lines counted as lit (0.50.22): the air follows what a token
  // sees, and what a wall's height hides from it (Wall Profile's strips, Murals' eye shadow) stays dark.
  let ok = false;
  try { ok = renderSight(polys); } catch (err) { errorOnce("volumes.sight", "volumetric light couldn't read Foundry's vision; it's masked by the sight lines alone", err); }
  if (ok) {
    // Murals' eye shadow and other modules may redraw their part of the vision after this hook: again next frame.
    if (!state.sightAgain) { state.sightAgain = true; requestAnimationFrame(() => { state.sightAgain = false; try { if (state.sightU !== NO_SIGHT) renderSight(sightPolygons()); } catch (err) { errorOnce("volumes.sightAgain", "volumetric light couldn't redraw what the viewer sees; it keeps the last view", err); } }); }
    return;
  }
  // Foundry's vision parts not found: the sight lines alone (0.50.16), as a stencil mask.
  const host = state.root.parent;
  if (!state.sight || state.sight.destroyed) { state.sight = new PIXI.Graphics(); state.sight.eventMode = "none"; state.sight.name = `${MODULE_ID}-volumes-sight`; }
  const g = state.sight;
  if (host && g.parent !== host) host.addChildAt(g, Math.min(host.children.length, host.children.indexOf(state.root) + 1));
  g.visible = true;
  g.clear().beginFill(0xffffff, 1);
  for (const pts of polys) g.drawPolygon(pts);
  g.endFill();
  state.root.mask = g;
}

/*
 * What the viewer sees, for the air (0.50.22, the user: "sight is sight"). Foundry draws a viewer's vision from parts
 * (canvas.visibility.vision: `light`, masked by the lines of sight; `sight`; `darkness`), and other modules cut into
 * it: Wall Profile's strips behind low walls, Murals' eye shadow beside it. Drawn into a small texture of the
 * whole scene with one change: every place in the lines of sight counts as lit (a white fill first in `light`, and
 * `light` masked by the lines of sight drawn here). So the air shows over unlit floor in sight (0.50.16), and
 * wherever a wall's height hides the floor (the strips, the eye shadow), or darkness, the air is gone too. Redrawn on
 * each sight refresh (and the frame after); the air's shader reads it once per pixel.
 */
const NO_SIGHT = { uSightOn: 0 };
const SIGHT_MAX = 1024;   // a texel ≈ 6 px on a 6000 px scene: strips stay crisp enough at their soft edge
function renderSight(polys) {
  const vision = canvas.visibility?.vision;
  const light = vision?.light, host = vision?.parent;
  if (!light?.addChildAt || !host?.children?.length || !polys.length) return false;
  const d = canvas.dimensions ?? {};
  const r = d.rect ?? { x: 0, y: 0, width: d.width, height: d.height };
  const w = Number(r.width) || 0, h = Number(r.height) || 0;
  if (!(w > 0 && h > 0)) return false;
  const k = Math.min(1, SIGHT_MAX / Math.max(w, h));
  const W = Math.max(1, Math.ceil(w * k)), H = Math.max(1, Math.ceil(h * k));
  const st = (state.seen ??= { rt: null, fill: new PIXI.Graphics(), clip: new PIXI.Graphics(), rect: new Float32Array(4) });
  if (!st.rt || st.rt.destroyed) st.rt = PIXI.RenderTexture.create({ width: W, height: H, resolution: 1 });
  else if (st.rt.width !== W || st.rt.height !== H) st.rt.resize(W, H, true);
  st.fill.clear().beginFill(0xffffff, 1);
  st.clip.clear().beginFill(0xffffff, 1);
  for (const pts of polys) { st.fill.drawPolygon(pts); st.clip.drawPolygon(pts); }
  st.fill.endFill(); st.clip.endFill();
  st.fill.blendMode = PIXI.BLEND_MODES.NORMAL;   // first in `light`: nothing under it (PIXI has no MAX of its own)
  const transform = new PIXI.Matrix(W / w, 0, 0, H / h, -(Number(r.x) || 0) * W / w, -(Number(r.y) || 0) * H / h);
  const renderer = canvas.app.renderer;
  const keepMask = light.mask;
  light.addChildAt(st.fill, 0);
  light.mask = st.clip;   // parentless: scene coordinates, as the parts are drawn here
  try {
    let first = true;
    for (const part of host.children) {
      if (!part || part.visible === false || part.renderable === false) continue;
      renderer.render(part, { renderTexture: st.rt, clear: first, transform });
      first = false;
    }
    if (first) return false;
  } finally {
    light.mask = keepMask;
    light.removeChild(st.fill);
  }
  st.rect[0] = Number(r.x) || 0; st.rect[1] = Number(r.y) || 0; st.rect[2] = w; st.rect[3] = h;
  state.sightU = { uSightOn: 1, uSightTex: st.rt, uSightRect: st.rect };
  return true;
}

/**
 * Draw the air over token art (0.50.18). Where Foundry draws a token's mesh isn't fixed (the user's v14 scene drew
 * it after the bottom of the interface group, so the beam showed under the token): walk the stage in render order,
 * and if a token mesh comes after the Volumetrics layer, move the layer to just after the part of its own parent
 * that holds that mesh. Only within its own parent (the interface group): a move elsewhere could put the air under
 * the lighting's darkening, so then it's only reported (diagnose `order`). Checked once per scene and when tokens
 * are created, not per frame.
 */
export function renderOrder(stage) {
  const idx = new Map(), shown = new Map();   // shown: a render texture's base → the last object drawing it
  let i = 0;
  const walk = o => {
    if (!o || o.visible === false || o.renderable === false) return;
    idx.set(o, i++);
    const base = o.texture?.baseTexture ?? o.shader?.uniforms?.uSampler?.baseTexture ?? null;
    if (base) shown.set(base, o);
    if (o.sortableChildren && o.sortDirty) o.sortChildren?.();
    for (const c of o.children ?? []) walk(c);
  };
  walk(stage);
  return Object.assign(idx, { shown });
}
const nameOf = o => o?.name || o?.constructor?.name || "?";
const flagsOf = o => `${nameOf(o)}${o?.visible === false ? " (hidden)" : ""}${o?.renderable === false ? " (not rendered)" : ""}${o?.renderTexture ? " (to texture)" : ""}`;
/**
 * Where a token mesh shows on screen, in render order: the mesh itself when the stage draws it, else the object that
 * draws the render texture one of its ancestors draws into (Foundry can draw a group into a texture and show that).
 */
function shownAt(mesh, order) {
  if (order.has(mesh)) return mesh;
  for (let o = mesh; o; o = o.parent) {
    const rt = o.renderTexture ?? o._renderTexture ?? null;
    const base = rt?.baseTexture ?? null;
    if (base && order.shown.has(base)) return order.shown.get(base);
  }
  return null;
}
/** The stage's tree, three levels down, with what isn't drawn (for diagnose). */
function stageTree(stage, root) {
  const out = [];
  const walk = (o, depth, path) => {
    for (const [i, c] of (o.children ?? []).entries()) {
      const p = `${path}${i}`;
      out.push(`${"  ".repeat(depth)}${p} ${flagsOf(c)}${c === root ? "  <== Volumetrics" : ""}`);
      if (depth < 2 && (c.children?.length ?? 0) < 40) walk(c, depth + 1, `${p}.`);
    }
  };
  walk(stage, 0, "");
  return out;
}
function placeAboveTokens() {
  state.orderDue = false;
  const root = state.root, stage = canvas.stage ?? canvas.app?.stage;
  if (!root?.parent || !stage) return;
  // Foundry v14's token layer (in the interface group) draws a token's own parts over its art, the art's opaque
  // pixels included: the air goes after the whole layer (0.50.20). Borders, bars and names get the air's light too.
  const layer = canvas.tokens;
  if (layer && layer.parent === root.parent && layer.renderable !== false) {
    const parent = root.parent;
    if (parent.children.indexOf(layer) > parent.children.indexOf(root)) {
      parent.removeChild(root);
      parent.addChildAt(root, parent.children.indexOf(layer) + 1);
      for (const k of ["zIndex", "sort", "elevation", "sortLayer"]) if (typeof layer[k] === "number") root[k] = layer[k];
      if (state.sight?.parent === parent) { parent.removeChild(state.sight); parent.addChildAt(state.sight, parent.children.indexOf(root) + 1); }
    }
    state.order = { tokens: layer.placeables?.length ?? 0, above: true, moved: true, after: nameOf(layer) };
    return;
  }
  const meshes = (canvas.tokens?.placeables ?? []).map(t => t?.mesh).filter(m => m && !m.destroyed);
  if (!meshes.length) { state.order = { tokens: 0 }; return; }
  const order = renderOrder(stage);
  const at = order.get(root) ?? -1;
  let top = null, topAt = -1, sample = meshes[0];
  for (const m of meshes) {
    const s = shownAt(m, order);
    const k = s ? order.get(s) : -1;
    if (k > topAt) { top = s; topAt = k; sample = m; }
  }
  const chain = []; for (let o = sample; o && chain.length < 10; o = o.parent) chain.push(flagsOf(o));
  const info = { tokens: meshes.length, mesh: chain, shownBy: top ? flagsOf(top) : null };
  if (!top) { state.order = { ...info, above: null, moved: false, why: "token art not found in the stage's render order" }; return; }
  if (topAt < at) { state.order = { ...info, above: true }; return; }
  // The part of the layer's own parent that holds what shows the token art (or none: it's in another group).
  let holder = top;
  while (holder && holder.parent !== root.parent) holder = holder.parent;
  if (!holder) { state.order = { ...info, above: false, moved: false, why: "token art shown outside the interface group" }; return; }
  const parent = root.parent;
  parent.removeChild(root);
  parent.addChildAt(root, parent.children.indexOf(holder) + 1);
  // A sorted parent keeps it there: the same sort keys as the holder (ties keep array order).
  for (const k of ["zIndex", "sort", "elevation", "sortLayer"]) if (typeof holder[k] === "number") root[k] = holder[k];
  if (state.sight?.parent === parent) { parent.removeChild(state.sight); parent.addChildAt(state.sight, parent.children.indexOf(root) + 1); }
  state.order = { ...info, above: true, moved: true, after: nameOf(holder) };
}

function drawRoot() {
  // Foundry fires canvasTearDown only for a canvas that was ready: after a failed draw the disposer never ran.
  tearDown();
  const parent = canvas.interface;
  if (!parent) return;
  const root = new PIXI.Container();
  root.eventMode = "none";
  root.name = `${MODULE_ID}-volumes`;
  // Under everything else in the interface group (grid, drawings, rulers); placeAboveTokens moves it past the tokens.
  root.zIndex = -1000; root.sort = -1000; root.elevation = -1000; root.sortLayer = -1000;
  parent.addChildAt(root, 0);
  state.root = root;
  state.orderDue = true;
  state.order = null;
  state.t0 = performance.now();
  state.dirty = true;
  state.quality = qualityKey();
  state.frames.start();
}

function tearDown() {
  state.frames.stop();
  for (const e of state.entries.values()) destroyEntry(e);
  state.entries.clear();
  if (state.root) {
    state.root.filters = null;
    state.root.mask = null;
    state.root.parent?.removeChild(state.root);
    state.root.destroy({ children: true });
  }
  state.root = null;
  state.visionFilter = null;
  state.sight?.parent?.removeChild(state.sight);
  state.sight?.destroy();
  state.sight = null;
  if (state.cut) { state.cut.rt?.destroy(true); state.cut.box.destroy({ children: true }); state.cut = null; }
  if (state.seen) { state.seen.rt?.destroy(true); state.seen.fill.destroy(); state.seen.clip.destroy(); state.seen = null; }
  state.sightU = NO_SIGHT;
}

/* -------------------------------------------- */
/*  Light sheet: a Volumetrics tab              */
/* -------------------------------------------- */

const field = key => flagField(FLAGS.volumes, key);
const TAB_ID = "volumes";

/** A slider: core's <range-picker> (number box included) when available, else a range + readout. */
function slider(name, value, min, max, step) {
  if (globalThis.customElements?.get?.("range-picker")) {
    return `<range-picker name="${name}" value="${value}" min="${min}" max="${max}" step="${step}"></range-picker>`;
  }
  return `<input type="range" name="${name}" value="${value}" min="${min}" max="${max}" step="${step}"><span class="pv-value">${value}</span>`;
}

/** One compact row: "Label (?)" on the left, the input on the right. The hint is a tooltip only. */
function row(label, hint, input, cls = "") {
  return `<div class="form-group pv-row ${cls}">
    <label>${label}<i class="fa-regular fa-circle-question pv-help" data-tooltip="${hint}" aria-label="${hint}"></i></label>
    <div class="form-fields">${input}</div>
  </div>`;
}

/** One particle kind's rows. */
function elementRows(key, v, kind) {
  const e = v[key];
  const f = k => field(`${key}.${k}`);
  const r = k => row(L(`Rows.${key}.${k}`), L(`RowHints.${key}.${k}`), slider(f(k), e[k], ...(SLIDERS[`${key}.${k}`] ?? SLIDERS[k])));
  const tint = row(L(`Rows.${key}.tint`), L("TintHint"), colorField(f("tint"), e.tint));
  const fan = key === "rays" ? row(L("Rows.rays.fan"), kind === "directional" ? L("FanHint") : L("FanOnlyDirectional"),
    slider(field("fan"), v.fan, 0, 30, 0.5), kind === "directional" ? "" : "pv-na") : "";
  return `<div class="pv-group pv-body" data-element="${key}">${r("brightness")}${tint}${r("density")}${r("scale")}${r("drift")}${fan}</div>`;
}

/** Slider ranges [min, max, step] per element setting. */
const SLIDERS = { brightness: [0, 5, 0.05], density: [0, 3, 0.05], scale: [0.1, 8, 0.05], drift: [0, 10, 0.05], "mist.scale": [0.02, 8, 0.01] };

/**
 * A colour field that may be empty (= the light's colour): core's
 * <color-picker> when available, else a text field with a swatch.
 */
function colorField(name, value) {
  const v = value ?? "";
  if (globalThis.customElements?.get?.("color-picker")) {
    return `<color-picker name="${name}" value="${v}" placeholder="${L("TintNone")}"></color-picker>`;
  }
  return `<input type="text" name="${name}" value="${v}" placeholder="${L("TintNone")}" class="pv-tint-text">
    <input type="color" value="${v || "#ffffff"}" class="pv-tint-swatch" data-pv-for="${name}">`;
}

/** The tab's content. */
function buildTab(doc, group) {
  const v = volumeOf(doc);
  const kind = kindInForce(doc);
  const units = canvas.scene?.grid?.units || "";
  const section = document.createElement("section");
  section.className = "tab pv-tab";
  section.dataset.group = group;
  section.dataset.tab = TAB_ID;
  section.dataset.pvFor = doc.id ?? "";
  section.dataset.pvKind = kind;
  const falloffs = Object.keys(FALLOFF).map(k => `<option value="${k}" ${k === v.falloff ? "selected" : ""}>${L(`FalloffModes.${k}`)}</option>`).join("");
  const directional = kind === "directional";
  const na = directional ? "pv-na" : "";
  const falloffHint = directional ? L("FalloffDirectional") : L("FalloffHint");
  const defaults = usesDefaults(rawVolume(doc));
  section.classList.toggle("pv-defaults", defaults);
  section.innerHTML = `
    <div class="pv-group">
      ${row(L("Enabled"), L("EnabledHint"), `<input type="checkbox" name="${field("enabled")}" ${v.enabled ? "checked" : ""}>`)}
      ${row(L("UseDefaults"), L("UseDefaultsHint"), `<input type="checkbox" name="${field("useDefaults")}" ${defaults ? "checked" : ""}>`)}
      <div class="pv-actions">
        <button type="button" class="pv-save-world" data-tooltip="${L("SaveWorldHint")}"><i class="fa-solid fa-globe"></i>${L("SaveWorld")}</button>
        <button type="button" class="pv-save-scene" data-tooltip="${L("SaveSceneHint")}"><i class="fa-solid fa-map"></i>${L("SaveScene")}</button>
      </div>
    </div>
    <div class="pv-group pv-body">
      ${row(L("Brightness"), L("BrightnessHint"), slider(field("brightness"), v.brightness, 0, 5, 0.05))}
      ${row(L("Falloff"), falloffHint, `<select name="${field("falloff")}">${falloffs}</select>`, na)}
      ${row(L("Distance"), directional ? L("FalloffDirectional") : L("DistanceHint"),
        `<input type="number" name="${field("distance")}" value="${v.distance ?? ""}" min="0" step="any" placeholder="${L("Auto")}"><span class="units">${units}</span>`, na)}
      ${row(L("SourceBlur"), directional ? L("NoSource") : L("SourceBlurHint"), slider(field("sourceBlur"), v.sourceBlur, 0, 10, 0.05), na)}
      ${row(L("SourceGlow"), directional ? L("NoSource") : L("SourceGlowHint"), slider(field("sourceGlow"), v.sourceGlow, 0, 5, 0.05), na)}
    </div>
    ${elementRows("rays", v, kind)}
    ${elementRows("motes", v, kind)}
    ${elementRows("mist", v, kind)}`;
  return section;
}

/**
 * A field's current value, as shown (not only once committed): core's
 * <range-picker> may update its own value only when the slider is released,
 * so its inner slider is read while it moves; <color-picker> likewise.
 */
function liveValue(el) {
  if (!el) return undefined;
  const tag = el.tagName?.toLowerCase();
  if (tag === "range-picker") return el.querySelector('input[type="range"]')?.value ?? el.value;
  if (tag === "color-picker") {
    const text = el.querySelector('input[type="text"]');
    return text ? text.value : el.value;
  }
  if (el.type === "checkbox") return el.checked;
  return el.value;
}

/** Read the tab's fields into a nested object (what a save would write; disabled fields aren't saved). */
function readTab(section, { all = false } = {}) {
  const out = {};
  for (const input of section.querySelectorAll("[name]")) {
    const name = input.getAttribute("name");
    if (!name?.startsWith(flagPrefix(FLAGS.volumes))) continue;
    if (input.disabled && !all) continue;
    const path = name.slice(flagPrefix(FLAGS.volumes).length).split(".");
    const raw = liveValue(input);
    let value;
    if (input.type === "checkbox") value = !!raw;
    else if (input.tagName === "SELECT" || name.endsWith(".tint")) value = raw ? String(raw) : null;
    else if (input.type === "number") value = raw === "" ? null : Number(raw);
    else value = Number(raw);
    let o = out;
    for (const k of path.slice(0, -1)) o = (o[k] ??= {});
    o[path.at(-1)] = value;
  }
  return out;
}

/** The open sheet's unsaved colour and intensity (core fields), for drawing before Update. */
function readCore(root) {
  const out = {};
  const color = root.querySelector('[name="config.color"]');
  if (color) out.color = liveValue(color) ?? "";
  const alpha = root.querySelector('[name="config.alpha"]');
  if (alpha) out.alpha = Number(liveValue(alpha));
  return out;
}

/**
 * Every frame, for each open light sheet: what its Volumetrics tab and its
 * colour / intensity fields show right now. Needs no events, so it works
 * whatever the inputs send (or don't) while they move. A closed sheet
 * (section gone from the page) drops its values: the saved light is drawn.
 * A sheet with Preview off is skipped (its light shows its saved values).
 */
function pollSheets() {
  for (const [id, sh] of sheets) {
    if (!sh.section.isConnected) {
      sheets.delete(id); overrides.delete(id); coreLive.delete(id);
      continue;
    }
    if (previewOff.has(id)) { overrides.delete(id); coreLive.delete(id); continue; }
    try {
      overrides.set(id, readTab(sh.section));
      if (sh.root?.isConnected) coreLive.set(id, readCore(sh.root));
    } catch (err) {
      logOnce(`poll-${id}`, `couldn't read the sheet of light ${id}: ${err.message}`);
    }
  }
}

/** Show a look in the tab's fields (Use defaults ticked / unticked). */
function fillTab(section, v) {
  for (const input of section.querySelectorAll("[name]")) {
    const name = input.getAttribute("name");
    if (!name?.startsWith(flagPrefix(FLAGS.volumes))) continue;
    const path = name.slice(flagPrefix(FLAGS.volumes).length).split(".");
    if (OWN_ONLY.has(path[0])) continue;
    let value = v;
    for (const k of path) value = value?.[k];
    const text = value === null || value === undefined ? "" : String(value);
    input.value = text;
    if (input.tagName?.toLowerCase() === "color-picker") {
      const t = input.querySelector('input[type="text"]'); if (t) t.value = text;
    } else if (input.tagName?.toLowerCase() === "range-picker") {
      for (const i of input.querySelectorAll("input")) i.value = text;
    }
    const sw = section.querySelector(`.pv-tint-swatch[data-pv-for="${name}"]`);
    if (sw) sw.value = text || "#ffffff";
  }
}

/** Use defaults: the look's fields show the defaults and can't be edited (nor are they saved). */
function lockLook(section, locked) {
  section.classList.toggle("pv-defaults", locked);
  for (const b of section.querySelectorAll(".pv-body")) {
    for (const el of b.querySelectorAll("[name], input, select")) el.disabled = locked;
  }
}

/** Save the tab's look as the world's / this scene's default (GM). */
async function saveDefault(section, doc, where) {
  const look = lookOnly(readTab(section, { all: true }));
  try {
    if (where === "world") await game.settings.set(MODULE_ID, S("look"), look);
    else {
      const scene = doc?.parent ?? canvas?.scene;
      if (!scene) return;
      await clearFlag(scene, FLAGS.volumesLook);
      await writeFlag(scene, FLAGS.volumesLook, look);
    }
    ui.notifications?.info(L(where === "world" ? "SavedWorld" : "SavedScene"));
  } catch (err) {
    console.error(`${MODULE_ID} | volumes | couldn't save the default look`, err);
    ui.notifications?.error(L("SaveFailed"));
  }
  scheduleSync();
}

/**
 * The Volumetrics part of a scene's config sheet: whether this scene has its
 * own default look (saved from a light's tab) and a button to drop it (back to
 * the world's). The button acts at once; nothing here is a form field.
 */
export function buildSceneSection(scene, ui) {
  const box = document.createElement("div");
  box.className = "pn-grid pn-scene-volumes";
  const paint = () => {
    const own = hasLook(sceneLookOf(scene));
    box.innerHTML = ui.row(L("SceneLook"), L("SceneLookHint"),
      `<div class="pn-field"><span class="pn-scene-state">${L(own ? "SceneLookOwn" : "SceneLookWorld")}</span>
       ${own ? ui.button("pn-scene-clear", "fa-solid fa-eraser", L("SceneLookClear"), L("SceneLookClearHint")) : ""}</div>`);
    box.querySelector(".pn-scene-clear")?.addEventListener("click", async () => {
      try { await clearFlag(scene, FLAGS.volumesLook); } catch (err) { console.error(`${MODULE_ID} | volumes | couldn't clear the scene's look`, err); }
      paint();
    });
  };
  paint();
  return box;
}

/** Live: every edit in the tab is drawn at once (this client). */
function wireTab(section, doc) {
  const useDefaults = section.querySelector(`[name="${field("useDefaults")}"]`);
  if (useDefaults) {
    lockLook(section, useDefaults.checked);
    useDefaults.addEventListener("change", () => {
      if (useDefaults.checked) {
        section._pvOwn = readTab(section, { all: true });
        fillTab(section, normalizeVolume({ ...defaultLook(doc?.parent ?? canvas?.scene), enabled: true }));
      } else {
        const stored = storedVolume(doc);
        const own = section._pvOwn ?? (hasLook(stored) ? normalizeVolume(stored, true) : null);
        if (own) fillTab(section, own);   // else: start from the defaults shown
      }
      lockLook(section, useDefaults.checked);
    }, true);   // before sync (below) reads the tab
  }
  section.querySelector(".pv-save-world")?.addEventListener("click", () => saveDefault(section, doc, "world"));
  section.querySelector(".pv-save-scene")?.addEventListener("click", () => saveDefault(section, doc, "scene"));
  for (const sw of section.querySelectorAll(".pv-tint-swatch")) {
    const text = section.querySelector(`[name="${sw.dataset.pvFor}"]`);
    sw.addEventListener("input", () => { text.value = sw.value; text.dispatchEvent(new Event("change", { bubbles: true })); });
    text.addEventListener("change", () => { if (/^#[0-9a-f]{6}$/i.test(text.value)) sw.value = text.value; });
  }
  const sync = () => {
    for (const input of section.querySelectorAll('input[type="range"]')) {
      const out = input.nextElementSibling;
      if (out?.classList.contains("pv-value")) out.textContent = input.value;
    }
    const live = readTab(section);
    for (const b of section.querySelectorAll(".pv-body")) b.classList.toggle("pv-off", !live.enabled);
    if (!previewOff.has(doc.id)) overrides.set(doc.id, live);   // also read every frame (pollSheets); this just saves a frame
  };
  section.addEventListener("input", sync);
  section.addEventListener("change", sync);
  for (const b of section.querySelectorAll(".pv-body")) b.classList.toggle("pv-off", !volumeOf(doc).enabled);
}

/** The nav entry, cloned from Light Animation's so it looks and behaves like core's. */
function buildNav(model, group) {
  const a = model.cloneNode(false);
  a.classList.remove("active");
  a.dataset.tab = TAB_ID;
  a.dataset.group = group;
  if (a.hasAttribute("aria-selected")) a.setAttribute("aria-selected", "false");
  a.innerHTML = `<i class="fa-solid fa-smog" inert></i> <span>${L("Tab")}</span>`;
  a.removeAttribute("data-tooltip");
  if (!a.dataset.action && a.tagName !== "A") a.dataset.action = "tab";
  return a;
}

/**
 * A Volumetrics tab next to Light Animation (core's tab system: the nav entry
 * and the section carry data-group / data-tab, so core's changeTab switches
 * to and from it). Its fields are in the form, so Update saves them (and
 * light-config.js saves them live). The section isn't one of the sheet's
 * parts, so partial re-renders keep it; the nav entry is re-added when the
 * nav is re-rendered. GMs only (it writes the light's flags).
 */
function onRenderLightConfig(app, html) {
  const doc = app.document ?? app.object;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!doc || !root) return;
  const kind = lightKind(doc);
  if (kind === "target" || !game.user?.isGM) {
    root.querySelectorAll(".pv-tab, [data-tab='volumes']").forEach(el => el.remove());
    return;
  }
  const animSection = root.querySelector(`.tab[data-tab="animation"]`);
  const group = animSection?.dataset.group ?? "sheet";
  const animNav = [...root.querySelectorAll(`[data-tab="animation"]`)].find(el => el !== animSection && !el.classList.contains("tab"));

  let section = root.querySelector(".pv-tab");
  // A different light, or one that changed kind (rows differ per kind): rebuild.
  if (section && (section.dataset.pvFor !== (doc.id ?? "") || section.dataset.pvKind !== kind)) { section.remove(); section = null; }
  if (!section) {
    section = buildTab(doc, group);
    wireTab(section, doc);
    if (animSection && animNav) animSection.after(section);
    else {
      // No tabs found: as a section at the end of the form.
      section.classList.remove("tab");
      const form = root.querySelector("form") ?? root;
      const footer = form.querySelector(".form-footer, footer");
      if (footer) footer.before(section); else form.appendChild(section);
    }
  }
  if (doc.id) sheets.set(doc.id, { section, root });
  if (animNav && !root.querySelector(`.pv-nav[data-tab="${TAB_ID}"]`)) {
    const nav = buildNav(animNav, group);
    nav.classList.add("pv-nav");
    animNav.after(nav);
  }
  const active = app.tabGroups?.[group] === TAB_ID;
  root.querySelector(`.pv-nav`)?.classList.toggle("active", active);
  if (animNav) section.classList.toggle("active", active);
}

/* -------------------------------------------- */
/*  Settings, hooks, API                        */
/* -------------------------------------------- */

export function registerSettings() {
  const reg = (key, data) => game.settings.register(MODULE_ID, S(key), {
    name: `PENUMBRA.Volumes.Settings.${key}.Name`, hint: `PENUMBRA.Volumes.Settings.${key}.Hint`, config: true, ...data
  });
  reg("enabled", { scope: "world", type: Boolean, default: true, requiresReload: true });
  reg("thisClient", { scope: "client", type: Boolean, default: true, onChange: scheduleSync });
  reg("daylight", { scope: "world", type: Number, default: 0.3, range: { min: 0, max: 1, step: 0.05 } });
  reg("defaultOn", { scope: "world", type: Boolean, default: false, onChange: scheduleSync });
  // The look lights using defaults get (Volumetrics tab → Save as world default).
  game.settings.register(MODULE_ID, S("look"), { scope: "world", config: false, type: Object, default: {}, onChange: scheduleSync });

  // Keybindings can only be registered during init; inert while the feature is off.
  game.keybindings.register(MODULE_ID, "volumesToggle", {
    name: "PENUMBRA.Volumes.Settings.toggle.Name",
    editable: [{ key: "KeyV", modifiers: ["Shift", "Alt"] }],
    onDown: () => {
      if (!active) return false;
      const on = !setting("thisClient");
      game.settings.set(MODULE_ID, S("thisClient"), on);
      ui.notifications?.info(L(on ? "ToggledOn" : "ToggledOff"));
      return true;
    }
  });
}

let active = false;
export const isActive = () => active;

/** A saved change to the volume flags replaces any unsaved sheet values for that light. */
function onLightChange(doc, changes) {
  if (flagChanged(changes, FLAGS.volumes) || changes?.flags?.[FLAGS.volumes.legacy.id] !== undefined) overrides.delete(doc.id);
}

/** The feature is on for this world: install everything (called during init). */
export function init() {
  debug = debugOn();
  state.frames = everyFrame("update", "volumes.air", tick);
  Hooks.on("penumbraDebug", v => { debug = v; });
  // Live: the settings window's unsaved values, and the world switch without a reload (it hides / shows).
  Hooks.on("penumbraSettingsPreview", key => { if (!key || key.startsWith(`${FEATURE}.`)) scheduleSync(); });
  liveSwitch(FEATURE, scheduleSync);
  Hooks.on("penumbraQuality", scheduleSync);
  Hooks.on("canvasReady", drawRoot);
  onTearDown("volumes", () => { tearDown(); overrides.clear(); coreLive.clear(); sheets.clear(); proxies.clear(); previewOff.clear(); stopWatch(); });
  Hooks.on("sightRefresh", () => applyVisionFilter());
  for (const h of ["createToken", "drawToken"]) onLightEvent(h, "volumes.order", () => { state.orderDue = true; });
  onLightEvent("updateAmbientLight", "volumes.changed", (...args) => { checkLights(); onLightChange(...args); });
  for (const h of ["refreshAmbientLight", "createAmbientLight", "deleteAmbientLight", "destroyAmbientLight"]) onLightEvent(h, "volumes.check", checkLights);
  for (const h of ["lightingRefresh", "penumbraLive", "penumbraSheetPreview"]) Hooks.on(h, checkLights);
  Hooks.on("updateScene", (scene) => { if (scene === canvas.scene) scheduleSync(); });
  Hooks.on("renderAmbientLightConfig", onRenderLightConfig);
  Hooks.on("closeAmbientLightConfig", app => {
    checkLights();
    const id = (app.document ?? app.object)?.id;
    if (id) { overrides.delete(id); coreLive.delete(id); sheets.delete(id); previewOff.delete(id); }
  });
  // The light sheet's Preview switch (light-config.js).
  Hooks.on("penumbraSheetPreview", (doc, on) => {
    const id = doc?.id;
    if (!id) return;
    if (on) previewOff.delete(id);
    else { previewOff.add(id); overrides.delete(id); coreLive.delete(id); }
  });
  active = true;
}

/** What one light looks like to the renderer right now (for diagnose / watch). */
function lightReport(id, objs, chosen) {
  const desc = o => o ? {
    preview: !!(o.isPreview || o._original), source: !!o.lightSource,
    active: o.lightSource ? emits(o.lightSource) : false,
    shape: (o.lightSource?.shape?.points?.length ?? 0) / 2,
    at: [Math.round(o.document?.x ?? 0), Math.round(o.document?.y ?? 0)]
  } : null;
  const e = state.entries.get(id);
  const u = e?.mesh?.shader?.uniforms;
  return {
    id, name: chosen?.document?.name ?? objs[0]?.document?.name, kind: kindInForce((chosen ?? objs[0])?.document),
    from: !chosen ? "nothing" : chosen._pvProxy ? "proxy" : (chosen.isPreview || chosen._original) ? "preview" : "saved",
    objects: objs.map(desc),
    drawn: !!e, origin: u ? [...u.uOrigin].map(Math.round) : null,
    falloff: u?.uFalloff, distance: u ? Math.round(u.uDistance) : null,
    color: u ? [...u.uColor].map(v => Math.round(v * 255)) : null,
    preview: !!chosen && chosen !== canvas.lighting?.placeables?.find?.(l => l.document?.id === id),
    sheetOpen: sheets.has(id), unsaved: overrides.has(id), unsavedCore: coreLive.get(id) ?? null,
    rebuilds: state.rebuilds.get(id) ?? 0,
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
  const ids = new Set([...state.entries.keys(), ...sheets.keys(), ...previews.map(idOf).filter(Boolean),
    ...saved.filter(o => storedVolume(o.document)).map(idOf).filter(Boolean)]);
  return {
    version: game.modules.get(MODULE_ID)?.version,
    enabled: setting("thisClient"),
    failed: !!state.failed,
    defaultOn: setting("defaultOn"),
    worldLook: worldLook(), sceneLook: sceneLookOf(canvas?.scene),
    root: !!state.root,
    parent: state.root?.parent?.constructor?.name ?? null,
    visionFilter: !!state.root?.mask, sightTexture: state.sightU?.uSightOn ? `${state.seen?.rt?.width}x${state.seen?.rt?.height}` : null, sightPolygons: state.root?.mask ? sightPolygons().length : null, order: state.order ?? null, stage: state.root ? stageTree(canvas.stage ?? canvas.app?.stage, state.root) : null,
    tickerRunning: state.frames.running,
    quality: state.quality,
    previews: previews.length,
    previewContainer: canvas.lighting?.preview?.children?.length ?? null,
    openSheets: [...sheets.keys()],
    lights: [...ids].map(id => lightReport(id, byId.get(id) ?? [], chosen.get(id)))
  };
}

function diagnose() {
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

function stopWatch() {
  clearInterval(watching.timer);
  watching.timer = null;
}

function watch(on = true, seconds = 60) {
  stopWatch();
  if (!on) { console.log(`${MODULE_ID} | volumes | watch off`); return; }
  watching.until = Date.now() + seconds * 1000;
  console.log(`${MODULE_ID} | volumes | watch on for ${seconds}s: open a light's sheet, move its sliders, drag a light`);
  watching.timer = setInterval(() => {
    if (Date.now() > watching.until) { stopWatch(); console.log(`${MODULE_ID} | volumes | watch off`); return; }
    try {
      const s = snapshot();
      const st = state.stats, n = Math.max(1, st.frames);
      const frame = { quality: state.quality, fps: Math.round(frameRate()), cpuMs: +(st.cpuMs / n).toFixed(2),
        softKpx: Math.round(st.softPx / n / 1000), motesKpx: Math.round(st.motesPx / n / 1000),
        samples: [...state.entries.values()].filter(e => e.beam).map(e => e.samples) };
      Object.assign(st, { frames: 0, cpuMs: 0, softPx: 0, motesPx: 0 });
      const short = { frame, previews: s.previews, sheets: s.openSheets, lights: s.lights.map(l => ({
        id: l.id, from: l.from, objects: l.objects, drawn: l.drawn, origin: l.origin, sheetOpen: l.sheetOpen,
        unsaved: l.unsaved ? { b: l.volume.brightness, rays: l.volume.rays.brightness, falloff: l.volume.falloff } : null,
        core: l.unsavedCore, color: l.color, rebuilds: l.rebuilds })) };
      console.log(`${MODULE_ID} | volumes | watch ${JSON.stringify(short)}`);
    } catch (err) {
      console.error(`${MODULE_ID} | volumes | watch failed`, err);
    }
  }, 1000);
}

/** The feature's API: game.modules.get("penumbra").api.volumes. */
export function ready() {
  return {
    /** Rebuild every light's volume now. */
    refresh: () => { scheduleSync(); tick(); },
    /** Element keys and falloff modes. */
    ELEMENTS, FALLOFF: Object.keys(FALLOFF),
    /** Defaults for a light's volume settings. */
    DEFAULTS: FLAGS.volumes.defaults,
    /** A light's (placeable or document) effective volume settings. */
    getVolume: light => volumeOf(light?.document ?? light),
    /** Set a light's volume settings (GM): { enabled, brightness, falloff, distance, rays: { brightness, density, scale, drift, tint }, motes, mist }. */
    setVolume: (light, values) => (light?.document ?? light).update({ [flagField(FLAGS.volumes)]: values }),
    diagnose,
    /** Log what the renderer sees once a second (for a minute): watch(), watch(false). */
    watch
  };
}

/** For tests. */
export const _test = { state, overrides, previewOff, sheets, volumeOf, defaultLook, usesDefaults, readTab, fillTab, viewRect, tokenCut };
