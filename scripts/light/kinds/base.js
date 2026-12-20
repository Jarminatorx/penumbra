import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { wrapPath } from "../../host/wrap.js";
import { dropLightSource } from "../../host/lights.js";
import { patchedShader, ensurePatched } from "../../host/shader-patch.js";
import { softHooks } from "../../host/soft-hooks.js";
import { descriptorOf, recordKind, setKindState } from "../descriptor.js";

const PLACEABLE = "foundry.canvas.placeables.AmbientLight.prototype";

const REQUIRED = {
  id: "string",
  isKind: "function",
  patches: "array",
  sizeUnit: "string",
  sourceData: "function",
  writeUniforms: "function",
  log: "function"
};
const OPTIONAL = {
  shape: "function",
  afterInitialize: "function",
  softSpec: "function",
  clipShape: "function",
  pool: "function",
  potential: "object",
  potentialUniforms: "function"
};
const SIZE_UNITS = ["px", "deg"];

const typeOf = value => (Array.isArray(value) ? "array" : typeof value);

function check(definition) {
  const id = typeof definition?.id === "string" ? definition.id : "?";
  const fail = text => { throw new Error(`${MODULE_ID} | light kind "${id}": ${text}`); };
  if (definition === null || typeOf(definition) !== "object") fail("the definition is no object");
  for (const [field, type] of Object.entries(REQUIRED)) {
    if (!(field in definition)) fail(`the required field "${field}" is missing`);
    if (typeOf(definition[field]) !== type) fail(`the field "${field}" is ${typeOf(definition[field])}; it must be ${type}`);
  }
  for (const [field, value] of Object.entries(definition)) {
    if (field in REQUIRED) continue;
    if (!(field in OPTIONAL)) fail(`"${field}" is no field of a light kind`);
    if (typeOf(value) !== OPTIONAL[field]) fail(`the field "${field}" is ${typeOf(value)}; it must be ${OPTIONAL[field]}`);
  }
  if (!SIZE_UNITS.includes(definition.sizeUnit)) fail(`the field "sizeUnit" is "${definition.sizeUnit}"; it must be "px" or "deg"`);
  if (Boolean(definition.potential) !== Boolean(definition.potentialUniforms)) fail('the fields "potential" and "potentialUniforms" come together');
}

/** Swap a source polygon's points in place (keeps its class, origin and config). */
export function replaceShapePoints(shape, points) {
  shape.points = points;
  if ("_isPositive" in shape) shape._isPositive = undefined;
  if ("bounds" in shape) shape.bounds = shape.getBounds();
}

function buildSourceClass(kind) {
  const Base = CONFIG.Canvas.lightSourceClass ?? foundry.canvas.sources.PointLightSource;
  const reportUniforms = err => errorOnce(`${kind.id}.uniforms`, `a ${kind.id} light's uniforms couldn't be set; it draws as a plain light`, err);
  const name = `${kind.id[0].toUpperCase()}${kind.id.slice(1)}LightSource`;
  // A class takes its name from the key it is assigned to.
  const named = { [name]: class extends Base {
    static penumbraFinishesShapes = true;

    constructor(...args) {
      super(...args);
      descriptorOf(this).kind = kind.id;
    }

    // v14 reads each layer's defaultShader from this table; _configureShaders covers code that asks the source.
    static get _layers() {
      const layers = super._layers;
      if (!layers || typeof layers !== "object") return layers;
      const out = {};
      for (const [k, v] of Object.entries(layers)) {
        out[k] = v?.defaultShader ? { ...v, defaultShader: patchedShader(v.defaultShader, kind.patches) } : v;
      }
      return out;
    }

    _configureShaders() {
      const shaders = super._configureShaders();
      for (const k of Object.keys(shaders ?? {})) shaders[k] = patchedShader(shaders[k], kind.patches);
      return shaders;
    }

    _createShapes() {
      super._createShapes();
      if (kind.shape) kind.shape(this);
      softHooks.finishShapes?.(this);
    }

    // The kind's state (a target, an orbit) can change while the light's data stays the same.
    _couldShapesChange() {
      return true;
    }

    _updateCommonUniforms(shader, ...rest) {
      super._updateCommonUniforms(shader, ...rest);
      try { kind.writeUniforms(this, shader?.uniforms ? [shader] : undefined); }
      catch (err) { reportUniforms(err); }
    }

    // v14 creates a layer's shader when it draws the mesh, so this is the last place to patch one.
    _drawMesh(layerId, ...rest) {
      const mesh = super._drawMesh(layerId, ...rest);
      try {
        ensurePatched(this, layerId, mesh, kind.patches);
        kind.writeUniforms(this, mesh?.shader?.uniforms ? [mesh.shader] : []);
      } catch (err) { reportUniforms(err); }
      return mesh;
    }
  } };
  return named[name];
}

const sourceClasses = new Map();

/** The source class of a kind, built on first use from Foundry's own light source class. */
export function sourceClassOf(definition) {
  if (!sourceClasses.has(definition)) {
    check(definition);
    recordKind(definition);
    sourceClasses.set(definition, buildSourceClass(definition));
  }
  return sourceClasses.get(definition);
}

const registered = new Map();

/**
 * Install a light kind: its lights get its source class and the data it writes. Throws when the definition lacks a
 * required field or holds an unknown one.
 */
export function registerKind(definition) {
  check(definition);
  if (registered.has(definition.id)) throw new Error(`${MODULE_ID} | light kind "${definition.id}" is registered twice`);
  registered.set(definition.id, definition);
  recordKind(definition);
  const takes = doc => definition.isKind(doc) && !doc.config?.negative;
  const built = () => sourceClasses.get(definition);
  const missing = path => console.error(`${MODULE_ID} | ${definition.id} | can't patch ${path}: not found`);

  wrapPath(`${PLACEABLE}.initializeLightSource`, function (wrapped, ...args) {
    const want = takes(this.document);
    const has = Boolean(built()) && this.lightSource instanceof built();
    if (this.lightSource && want !== has) dropLightSource(this);
    if (!want) return wrapped(...args);
    const Source = sourceClassOf(definition);
    const prev = CONFIG.Canvas.lightSourceClass;
    CONFIG.Canvas.lightSourceClass = Source;
    try {
      return wrapped(...args);
    } finally {
      CONFIG.Canvas.lightSourceClass = prev;
      const src = this.lightSource;
      if (src && !(src instanceof Source)) definition.log(`light=${this.id} did not get a ${Source.name} (class swap failed)`);
      if (definition.afterInitialize) definition.afterInitialize(this, src);
    }
  }, missing);

  wrapPath(`${PLACEABLE}._getLightSourceData`, function (wrapped, ...args) {
    const data = wrapped(...args);
    if (!takes(this.document)) {
      setKindState(this, definition.id, null);
      return data;
    }
    const out = definition.sourceData(this, data);
    setKindState(this, definition.id, out.state);
    return out.data;
  }, missing);
}

/** Whether a source is of a registered kind's own class. */
export function isKindSource(source, definition) {
  const Source = sourceClasses.get(definition);
  return Boolean(Source) && source instanceof Source;
}
