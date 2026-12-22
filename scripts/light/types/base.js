import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { wrapPath } from "../../host/wrap.js";
import { dropLightSource } from "../../host/lights.js";
import { patchedShader, ensurePatched } from "../../host/shader-patch.js";
import { descriptorOf, recordLightType, setTypeState } from "../descriptor.js";
import { finishShapes } from "../shape-finish.js";

const PLACEABLE = "foundry.canvas.placeables.AmbientLight.prototype";

const REQUIRED = {
  id: "string",
  isType: "function",
  patches: "array",
  sizeUnit: "string",
  sourceData: "function",
  writeUniforms: "function",
  log: "function"
};
const OPTIONAL = {
  shape: "function",
  stopsAtLightEdges: "boolean",
  floor: "function",
  afterInitialize: "function",
  softSpec: "function",
  clipShape: "function",
  pool: "function",
  potential: "object",
  potentialUniforms: "function",
  direction: "function",
  beam: "function"
};
const SIZE_UNITS = ["px", "deg"];

const typeOf = value => (Array.isArray(value) ? "array" : typeof value);

function checkField(definition, field, type, fail) {
  const found = typeOf(definition[field]);
  if (found !== type) fail(`the field "${field}" is ${found}; it must be ${type}`);
}

function checkRequired(definition, fail) {
  for (const [field, type] of Object.entries(REQUIRED)) {
    if (!(field in definition)) fail(`the required field "${field}" is missing`);
    checkField(definition, field, type, fail);
  }
  if (!SIZE_UNITS.includes(definition.sizeUnit)) fail(`the field "sizeUnit" is "${definition.sizeUnit}"; it must be "px" or "deg"`);
}

function checkOptional(definition, fail) {
  for (const field of Object.keys(definition).filter(name => !(name in REQUIRED))) {
    if (!(field in OPTIONAL)) fail(`"${field}" is no field of a light type`);
    checkField(definition, field, OPTIONAL[field], fail);
  }
  if (Boolean(definition.potential) !== Boolean(definition.potentialUniforms)) fail('the fields "potential" and "potentialUniforms" come together');
}

function check(definition) {
  const id = typeof definition?.id === "string" ? definition.id : "?";
  const fail = text => { throw new Error(`${MODULE_ID} | light type "${id}": ${text}`); };
  if (definition === null || typeOf(definition) !== "object") fail("the definition is no object");
  checkRequired(definition, fail);
  checkOptional(definition, fail);
}

function buildSourceClass(definition) {
  const Base = CONFIG.Canvas.lightSourceClass ?? foundry.canvas.sources.PointLightSource;
  const reportUniforms = err => errorOnce(`${definition.id}.uniforms`, `a ${definition.id} light's uniforms couldn't be set; it draws as a plain light`, err);
  const name = `${definition.id[0].toUpperCase()}${definition.id.slice(1)}LightSource`;
  // A class takes its name from the key it is assigned to.
  const named = { [name]: class extends Base {
    constructor(...args) {
      super(...args);
      descriptorOf(this).lightType = definition.id;
    }

    // v14 reads each layer's defaultShader from this table; _configureShaders covers code that asks the source.
    static get _layers() {
      const layers = super._layers;
      if (!layers || typeof layers !== "object") return layers;
      const out = {};
      for (const [k, v] of Object.entries(layers)) {
        out[k] = v?.defaultShader ? { ...v, defaultShader: patchedShader(v.defaultShader, definition.patches) } : v;
      }
      return out;
    }

    _configureShaders() {
      const shaders = super._configureShaders();
      for (const k of Object.keys(shaders ?? {})) shaders[k] = patchedShader(shaders[k], definition.patches);
      return shaders;
    }

    _createShapes() {
      super._createShapes();
      if (definition.shape) definition.shape(this);
      finishShapes(this, { stopsAtLightEdges: definition.stopsAtLightEdges === true });
    }

    // The type's state (a target, an orbit) can change while the light's data stays the same.
    _couldShapesChange() {
      return true;
    }

    _updateCommonUniforms(shader, ...rest) {
      super._updateCommonUniforms(shader, ...rest);
      try { definition.writeUniforms(this, shader?.uniforms ? [shader] : undefined); }
      catch (err) { reportUniforms(err); }
    }

    // v14 creates a layer's shader when it draws the mesh, so this is the last place to patch one.
    _drawMesh(layerId, ...rest) {
      const mesh = super._drawMesh(layerId, ...rest);
      try {
        ensurePatched(this, layerId, mesh, definition.patches);
        definition.writeUniforms(this, mesh?.shader?.uniforms ? [mesh.shader] : []);
      } catch (err) { reportUniforms(err); }
      return mesh;
    }
  } };
  return named[name];
}

const sourceClasses = new Map();

/** The source class of a type, built on first use from Foundry's own light source class. */
export function sourceClassOf(definition) {
  if (!sourceClasses.has(definition)) {
    check(definition);
    recordLightType(definition);
    sourceClasses.set(definition, buildSourceClass(definition));
  }
  return sourceClasses.get(definition);
}

const takes = (definition, doc) => definition.isType(doc) && !doc.config?.negative;

/** Give a light of the type the type's source class; drop a source of the wrong class first. */
function initializeAs(definition, light, wrapped, args) {
  const want = takes(definition, light.document);
  if (light.lightSource && want !== isTypeSource(light.lightSource, definition)) dropLightSource(light);
  if (!want) return wrapped(...args);
  const Source = sourceClassOf(definition);
  const prev = CONFIG.Canvas.lightSourceClass;
  CONFIG.Canvas.lightSourceClass = Source;
  try {
    return wrapped(...args);
  } finally {
    CONFIG.Canvas.lightSourceClass = prev;
    const src = light.lightSource;
    if (src && !(src instanceof Source)) {
      errorOnce(`type.class-swap-${definition.id}`, `a ${definition.id} light did not get a ${Source.name} (class swap failed); it's lit as the class it got`, new Error(`light ${light.id} is a ${src.constructor?.name}`));
      definition.log(`light=${light.id} did not get a ${Source.name} (class swap failed)`);
    }
    if (definition.afterInitialize) definition.afterInitialize(light, src);
  }
}

/** The data Foundry gets for a light: the type's own for its lights, with the type's state kept for the placeable. */
function sourceDataAs(definition, light, data) {
  if (!takes(definition, light.document)) {
    setTypeState(light, definition.id, null);
    return data;
  }
  const out = definition.sourceData(light, data);
  setTypeState(light, definition.id, out.state);
  return out.data;
}

const registered = new Set();

/**
 * Install a light type: its lights get its source class and the data it writes. Throws when the definition lacks a
 * required field or holds an unknown one.
 */
export function registerLightType(definition) {
  check(definition);
  if (registered.has(definition.id)) throw new Error(`${MODULE_ID} | light type "${definition.id}" is registered twice`);
  registered.add(definition.id);
  recordLightType(definition);
  const missing = path => console.error(`${MODULE_ID} | ${definition.id} | can't patch ${path}: not found`);
  wrapPath(`${PLACEABLE}.initializeLightSource`, function (wrapped, ...args) { return initializeAs(definition, this, wrapped, args); }, missing);
  wrapPath(`${PLACEABLE}._getLightSourceData`, function (wrapped, ...args) { return sourceDataAs(definition, this, wrapped(...args)); }, missing);
}

/** Whether a source is of a registered type's own class. */
export function isTypeSource(source, definition) {
  const Source = sourceClasses.get(definition);
  return Boolean(Source) && source instanceof Source;
}
