import { BUILTIN_GOBOS, blurFraction, builtinPixels, builtinSize, meanColour, preparePixels } from "../../core/gobo/image.js";
import { errorOnce, reportError } from "../../core/report.js";
import { goboConfig } from "./config.js";

const GOBO_MAX = 1024;
/** The images themselves: key ("stained", "custom:<path>") → { texture, px, w, h, loading }. */
const textures = new Map();
/** Prepared copies: key (image + blur + saturation + contrast + mipmaps + wrap) → { texture, mean, used }. */
const prepared = new Map();
/** The prepared copy each light source shows (copies in use are never freed). */
const inUse = new Map();
/** Prepared copies kept before the least recently used ones not in use are freed. */
const PREPARED_MAX = 24;
/** Each image's mean colour: key → [r, g, b] (0–1). */
const averages = new Map();
const keyOf = cfg => (cfg.image === "custom" ? `custom:${cfg.path}` : cfg.image);

/** A gobo image's shape (width / height): 1 for the built-ins and while a custom image loads. */
export function imageAspect(cfg) {
  if (!cfg || cfg.image !== "custom") return 1;
  const ar = textures.get(keyOf(cfg))?.aspect;
  return ar > 0 && Number.isFinite(ar) ? ar : 1;
}

/**
 * Repeating, with mipmaps (no shimmer when the image is small on screen), or
 * without (round a point light: the angle's seam would pick the blurriest level along a line).
 */
function repeat(texture, mip = true, mirror = false, clamp = false) {
  const base = texture?.baseTexture;
  // Mirror tile (0.50.25): the texture's own mirrored wrap (seamless, and no mipmap seam a fract() in the shader would leave).
  // 0.50.30: a single slide (Tile Off) clamps at its edge (a wrapping one blended the far side into its edge: a dark
  // line round it); anisotropic filtering, so a slide thrown at a slant stays sharp across it.
  if (base) {
    const W = PIXI.WRAP_MODES;
    base.wrapMode = clamp ? W.CLAMP : mirror ? (W.MIRRORED_REPEAT ?? W.REPEAT) : W.REPEAT;
    base.mipmap = mip ? (PIXI.MIPMAP_MODES?.ON ?? 1) : (PIXI.MIPMAP_MODES?.OFF ?? 0);
    if (mip && "anisotropicLevel" in base) base.anisotropicLevel = 8;
    base.update?.();
  }
  return texture;
}
/** Its own texture of the same pixels (a separate base texture: mipmaps are per base texture). */
function twin(texture, mip) {
  const src = texture?.baseTexture?.resource?.source;
  if (!src || !PIXI.BaseTexture) return texture;
  return repeat(new PIXI.Texture(new PIXI.BaseTexture(src)), mip);
}
/** The nearest power of two (mipmaps and repeat on any GPU). */
const pow2 = v => 2 ** Math.max(0, Math.round(Math.log2(Math.max(1, v))));

function canvasTexture(draw, w, h, mip = true, mirror = false, clamp = false) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"));
  return repeat(PIXI.Texture.from(c), mip, mirror, clamp);
}

/** Once an image has loaded: lighting again, so lights pick it up. */
function refreshLights() {
  canvas.perception.update({ initializeLighting: true });
}

async function loadCustom(path) {
  const loader = foundry?.canvas?.loadTexture ?? globalThis.loadTexture;
  let tex = loader ? await loader(path) : await PIXI.Assets.load(path);
  const src = tex?.baseTexture?.resource?.source;
  const w = tex?.width ?? 0, h = tex?.height ?? 0;
  if (!tex || !(w > 0)) throw new Error(`could not load ${path}`);
  // Downsized past GOBO_MAX (a gobo is soft light; a huge image costs memory for nothing). Our own copy either way,
  // so its wrap mode doesn't change Foundry's cached texture. Power-of-two sides (mipmaps; a slight stretch of a
  // light pattern doesn't show).
  const k = Math.min(1, GOBO_MAX / Math.max(w, h));
  const W = Math.min(GOBO_MAX, pow2(w * k)), H = Math.min(GOBO_MAX, pow2(h * k));
  if (!src) return { texture: repeat(tex), px: null, w, h, aspect: w / h };
  let px = null;
  const texture = canvasTexture(ctx => {
    ctx.drawImage(src, 0, 0, W, H);
    try { px = ctx.getImageData(0, 0, W, H).data; }
    catch (err) { errorOnce(`gobo.pixels-${path}`, `gobo image ${path} can't be read (from another site without CORS?); it's shown as it is, never prepared`, err); }
  }, W, H);
  // Its own shape (Fit, 0.50.26): the copy is stretched to powers of two.
  return { texture, px, w: W, h: H, aspect: w / h };
}

/** The image entry for a gobo config (built-ins at once; a custom image starts loading). */
function imageOf(cfg) {
  const key = keyOf(cfg);
  const known = textures.get(key);
  if (known) return known;
  if (BUILTIN_GOBOS.includes(cfg.image)) {
    const size = builtinSize(cfg.image), px = builtinPixels(cfg.image, size);
    const texture = canvasTexture(ctx => ctx.putImageData(new ImageData(px, size, size), 0, 0), size, size);
    const entry = { texture, px, w: size, h: size };
    textures.set(key, entry);
    averages.set(key, meanColour(px, size, size));
    return entry;
  }
  if (cfg.image !== "custom") return null;
  const entry = { texture: null, px: null, loading: true };
  textures.set(key, entry);
  loadCustom(cfg.path).then(got => {
    Object.assign(entry, got, { loading: false });
    try {
      // Its mean colour, from a 32 × 32 copy.
      const src = got.texture?.baseTexture?.resource?.source;
      if (src) {
        const c = document.createElement("canvas"); c.width = c.height = 32;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(src, 0, 0, 32, 32);
        averages.set(key, meanColour(ctx.getImageData(0, 0, 32, 32).data, 32, 32, 1));
      }
    } catch (err) { errorOnce(`gobo.mean-${cfg.path}`, `gobo image ${cfg.path} can't be read (from another site without CORS?); it tints nothing`, err); }
    refreshLights();
  }).catch(err => {
    entry.loading = false;
    reportError(`gobo | couldn't load ${cfg.path}`, err);
    ui?.notifications?.warn?.(game.i18n.format("PENUMBRA.Gobo.LoadError", { path: cfg.path }));
  });
  return entry;
}

/** A gobo's image pixels ({ px, w, h }; null while a custom image loads, px null when it can't be read): the preview card. */
const builtinPx = new Map();
export function goboPixels(cfg) {
  if (!cfg) return null;
  // Built-ins straight from their pixels (no texture needed for the card).
  if (BUILTIN_GOBOS.includes(cfg.image)) {
    const size = builtinSize(cfg.image);
    if (!builtinPx.has(cfg.image)) builtinPx.set(cfg.image, { px: builtinPixels(cfg.image, size), w: size, h: size });
    return builtinPx.get(cfg.image);
  }
  const img = imageOf(cfg);
  return img && !img.loading ? img : null;
}

/** Free the least recently used prepared copies past PREPARED_MAX that no light shows. */
function prune() {
  if (prepared.size <= PREPARED_MAX) return;
  for (const [src] of inUse) if (!src || src.destroyed) inUse.delete(src);
  const shown = new Set(inUse.values());
  const old = [...prepared].filter(([k]) => !shown.has(k)).sort((a, b) => a[1].used - b[1].used);
  for (const [k, e] of old.slice(0, prepared.size - PREPARED_MAX)) {
    prepared.delete(k);
    e.texture?.destroy(true);
  }
}

export function preparedOf(cfg, mip, slide, source) {
  if (!cfg || !globalThis.PIXI) return null;
  const img = imageOf(cfg);
  if (!img?.texture) return null;
  // An image that can't be read (another site's) is shown as it is: its texture repeats.
  if (!img.px) return { texture: mip ? img.texture : (img.flat ??= twin(img.texture, false)), mean: averages.get(keyOf(cfg)) ?? [1, 1, 1], wrap: "repeat" };
  const frac = blurFraction(cfg.blur);
  const mirror = !slide && cfg.tile === "mirror";
  const key = [keyOf(cfg), frac.toFixed(4), cfg.saturation || 0, cfg.contrast || 0, mip ? 1 : 0, slide ? 0 : 1, mirror ? "m" : ""].join("|");
  let e = prepared.get(key);
  if (!e) {
    const out = preparePixels(img.px, img.w, img.h, { frac, wrap: !slide, saturation: cfg.saturation, contrast: cfg.contrast });
    // How its own wrap tiles (the shader reads it as it is when that's what Tile says: pnGoboHw).
    const wrap = slide ? "off" : mirror ? "mirror" : "repeat";
    e = { texture: canvasTexture(ctx => ctx.putImageData(new ImageData(out.px, out.w, out.h), 0, 0), out.w, out.h, mip, mirror, slide), mean: out.mean, used: 0, frac, wrap };
    prepared.set(key, e);
  }
  e.used = Date.now();
  if (source) inUse.set(source, key);
  prune();
  return e;
}

/**
 * The colour a gobo gives a light's bounce: the image's mean hue (its brightest
 * channel scaled to 1, so the bounce isn't dimmed twice), by Strength. Light
 * through stained glass bounces off the floor in a mix of its colours. White
 * while a custom image loads.
 */
export function goboTint(doc) {
  const cfg = goboConfig(doc);
  if (!cfg) return [1, 1, 1];
  imageOf(cfg);
  const mean = averages.get(keyOf(cfg));
  if (!mean) return [1, 1, 1];
  const top = Math.max(...mean, 1e-6);
  return mean.map(v => 1 + (v / top - 1) * cfg.strength);
}

/** A light source shows no gobo any more: its prepared copy may be freed. */
export function releaseImage(source) {
  inUse.delete(source);
}

export function releaseImages() {
  inUse.clear();
}
