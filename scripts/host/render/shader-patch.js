import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";

/** The order patches go into a fragment source, whoever asks first. */
const PATCH_ORDER = ["projection", "gobo", "spot", "mask"];

const registry = new Map();
const failures = {};
const swaps = {};

const DECL = /\b(?:varying|in)\s+(?:(?:highp|mediump|lowp)\s+)?vec2\s+vUvs\s*;/;
const MAIN = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
const OUT = /out\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(\w+)\s*;/;

const rank = id => PATCH_ORDER.indexOf(id);
const inOrder = ids => [...new Set(ids)].sort((a, b) => rank(a) - rank(b));

/**
 * A patch: { id, uniforms(), declare(at), rewrite?(body, at), leave(at), transform?(src, at) }.
 * `declare` returns GLSL placed before main(), `leave` the statements placed at the end of main(), `rewrite` an edited
 * body of main(). A patch with `transform` rewrites the whole source itself.
 */
const PATCH_RULES = [
  [patch => rank(patch.id) >= 0, "has no place in PATCH_ORDER"],
  [patch => !registry.has(patch.id), "is registered already"],
  [patch => typeof patch.uniforms === "function", "has no uniforms()"],
  [patch => patch.transform || (patch.declare && patch.leave), "needs transform(), or declare() and leave()"]
];

export function registerPatch(patch) {
  const broken = PATCH_RULES.find(([holds]) => !holds(patch));
  if (broken) throw new Error(`${MODULE_ID} | shader-patch | "${patch.id}" ${broken[1]}`);
  registry.set(patch.id, patch);
}

function patchOf(id) {
  const patch = registry.get(id);
  if (!patch) throw new Error(`${MODULE_ID} | shader-patch | no patch registered as "${id}"`);
  return patch;
}

function closingBrace(src, from) {
  let depth = 0;
  for (let i = src.indexOf("{", from); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

function outputOf(src, es3) {
  return !es3 && src.includes("gl_FragColor") ? "gl_FragColor" : src.match(OUT)?.[1];
}

function locate(src) {
  const decl = src.match(DECL);
  const main = src.search(MAIN);
  if (!decl || main < 0) return null;
  const close = closingBrace(src, main);
  const es3 = /#version\s+300\s+es/.test(src);
  const out = outputOf(src, es3);
  if (close < 0 || !out) return null;
  return { declEnd: decl.index + decl[0].length, main, close, es3, out, tex: es3 ? "texture" : "texture2D", body: src.slice(main, close) };
}

function applyPatch(src, patch) {
  const at = src === null ? null : locate(src);
  if (!at) return null;
  if (patch.transform) return patch.transform(src, at);
  const body = patch.rewrite ? patch.rewrite(at.body, at) : at.body;
  return `${src.slice(0, at.main)}${patch.declare(at)}\n${body}\n${patch.leave(at)}\n${src.slice(at.close)}`;
}

const applyAll = (src, patches) => patches.reduce(applyPatch, typeof src === "string" ? src : null);

/** Null when the source lacks the vUvs declaration, a closed main() or an output variable. */
export const patchSource = (src, ids) => applyAll(src, inOrder(ids).map(patchOf));

const carriedBy = cls => cls?.penumbraPatches ?? [];

export const rootShader = cls => cls?.penumbraRoot ?? cls;

/** v14 builds the source in _createFragmentShader(); older versions kept a static string. */
function fragmentPath(Base) {
  if (typeof Base._createFragmentShader === "function") return "_createFragmentShader";
  if (typeof Base.fragmentShader === "string") return "fragmentShader";
  return null;
}

export function shaderSource(cls) {
  const via = fragmentPath(cls);
  return via === "_createFragmentShader" ? cls._createFragmentShader() : via ? cls.fragmentShader : undefined;
}

function derive(Root, patches) {
  const via = fragmentPath(Root);
  const src = shaderSource(Root);
  const frag = applyAll(src, patches);
  if (frag === null) {
    return { refused: typeof src === "string"
      ? `unexpected fragment source (via ${via})`
      : `no fragment source (_createFragmentShader: ${typeof Root._createFragmentShader}, fragmentShader: ${typeof Root.fragmentShader})` };
  }
  const uniforms = () => Object.assign({}, ...patches.map(p => p.uniforms()));
  let warned = false;
  const cls = via === "_createFragmentShader"
    ? class extends Root {
      static _createFragmentShader(...args) {
        const out = super._createFragmentShader(...args);
        const patched = applyAll(out, patches);
        if (patched === null && !warned) {
          warned = true;
          refuse(Root, patches, `unexpected fragment source at a later call (via ${via})`);
        }
        return patched ?? out;
      }
      static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...uniforms() }; }
    }
    : class extends Root {
      static fragmentShader = frag;
      static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...uniforms() }; }
    };
  cls.penumbraRoot = Root;
  cls.penumbraPatches = patches.map(p => p.id);
  const names = cls.penumbraPatches.map(id => id[0].toUpperCase() + id.slice(1)).join("");
  // A unique name, in case anything caches programs by class name.
  Object.defineProperty(cls, "name", { value: `Penumbra${names}${Root.name || "Shader"}` });
  return { cls };
}

const derived = new WeakMap();

function refuse(Root, patches, reason, err) {
  for (const patch of patches) (failures[patch.id] ??= {})[Root.name] = reason;
  const ids = patches.map(p => p.id).join(", ");
  errorOnce(`shaderPatch.${Root.name}.${ids}`, `shader-patch | ${Root.name} keeps its own shader, without ${ids}: ${reason}`, err ?? new Error(reason));
}

/**
 * The class is built from Foundry's own with every patch it is to carry, in PATCH_ORDER, so the source is the same
 * whichever feature asked first. A class whose source cannot take the patches comes back as given; patchReport()
 * holds the reason.
 */
export function patchedShader(Base, ids) {
  if (!Base) return Base;
  const all = inOrder([...carriedBy(Base), ...ids]);
  if (all.length === carriedBy(Base).length) return Base;
  const Root = rootShader(Base), key = all.join(",");
  const known = derived.get(Root)?.get(key);
  if (known) return known;
  const patches = all.map(patchOf);
  let result = Base;
  try {
    const { cls, refused } = derive(Root, patches);
    if (cls) result = cls;
    else refuse(Root, patches, refused);
  } catch (err) {
    refuse(Root, patches, String(err), err);
  }
  if (!derived.has(Root)) derived.set(Root, new Map());
  derived.get(Root).set(key, result);
  return result;
}

/** v14 creates a layer's shader when it draws the mesh, so a mesh can hold a shader no wrapper saw: swap it here. */
export function ensurePatched(source, layerId, mesh, ids) {
  const shader = mesh?.shader;
  if (!shader?.uniforms) return false;
  const From = shader.constructor, To = patchedShader(From, ids);
  if (To === From || typeof To.create !== "function") return false;
  const swapped = To.create();
  for (const [k, v] of Object.entries(shader.uniforms)) if (k in swapped.uniforms) swapped.uniforms[k] = v;
  mesh.shader = swapped;
  const layer = source.layers?.[layerId];
  if (layer && "shader" in layer) layer.shader = swapped;
  countSwap(From, To);
  return true;
}

function countSwap(From, To) {
  const added = carriedBy(To).filter(id => !carriedBy(From).includes(id));
  const name = rootShader(From).name;
  if (!added.some(id => swaps[id]?.[name])) console.debug(`${MODULE_ID} | shader-patch | shader swapped at draw: ${From.name} -> ${To.name}`);
  for (const id of added) { swaps[id] ??= {}; swaps[id][name] = (swaps[id][name] ?? 0) + 1; }
}

/** What a shader class's root fragment source holds, `{ error }` when it can't be read, or the type of a source that is no string. */
function fragmentFacts(root) {
  if (!root) return "undefined";
  let frag;
  try { frag = shaderSource(root); }
  catch (err) { return { error: String(err) }; }
  if (typeof frag !== "string") return typeof frag;
  const out = frag.match(/out\s+(?:\w+\s+)?vec4\s+\w+/);
  return {
    vUvs: frag.includes("vUvs"), main: /void\s+main/.test(frag), glFragColor: frag.includes("gl_FragColor"),
    outVec4: out ? out[0] : null, es300: /#version\s+300/.test(frag), length: frag.length
  };
}

/** The shaders a source's layers draw with now. v14 keeps one on the layer or on its mesh. */
export function layerShaders(source) {
  return Object.values(source?.layers ?? {}).map(layer => layer?.shader ?? layer?.mesh?.shader).filter(shader => shader?.uniforms);
}

/** For a diagnose(): each layer's shader class and what its root fragment source holds, with `extra(shader, layer)` merged in. */
export function layerReport(source, extra = () => ({})) {
  const out = {};
  for (const [name, layer] of Object.entries(source.layers ?? {})) {
    const shader = layer.shader ?? layer.mesh?.shader;
    const shaderClass = shader ? shader.constructor : null;
    out[name] = {
      shaderClass: shaderClass ? shaderClass.name : "none",
      layerKeys: Object.keys(layer).join(","),
      fragHas: fragmentFacts(shaderClass ? rootShader(shaderClass) : null),
      ...extra(shader, layer)
    };
  }
  return out;
}

export function patchReport() {
  return { failures: structuredClone(failures), swaps: structuredClone(swaps) };
}
