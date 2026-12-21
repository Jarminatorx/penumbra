import { readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { analyze } from 'eslint-scope';

const LAYERS = ['core', 'host', 'light', 'effects', 'ui', 'root'];

export const RULES = {
  layers: '1. A file imports only from its own layer or a lower one.',
  parts: '2. Effects never import each other. Kinds never import each other.',
  coreGlobals: '3. core/ references no host global.',
  rawFlags: '4. Raw flags[MODULE_ID] access appears only in host/flags.js.',
  wraps: '5. libWrapper and direct prototype assignment appear only in host/wrap.js.',
  panelKit: '6. The panel kit is imported only under ui/, apart from fx.js, its image maths and GLSL.',
  wallProfile: "7. Wall Profile's id appears only in host/heights.js.",
  cycles: '8. No import cycles.',
  tickers: '9. A ticker is reached only in host/schedule.js.',
  renderTextures: '10. A render texture is made only in host/gpu.js.',
};

// The one file each of rules 4, 5, 7, 9 and 10 exempts.
const SOLE_HOME = { rawFlags: 'host/flags.js', wraps: 'host/wrap.js', wallProfile: 'host/heights.js', tickers: 'host/schedule.js', renderTextures: 'host/gpu.js' };

// The directory docs/architecture.md gives each file that still sits outside the layers. An entry leaves when its file moves.
export const PLANNED = {
  'migration.js': 'host',
  'shared.js': 'host',
  'brightness-off.js': 'light',
  'follow.js': 'light',
  'gobo.js': 'light',
  'live.js': 'light',
  'motion.js': 'light',
  'projection.js': 'light',
  'directional.js': 'light/kinds/directional',
  'elevated.js': 'light/kinds/point',
  'spot.js': 'light/kinds/spot',
  'exposure.js': 'effects',
  'volume-shader.js': 'effects/volumes',
  'volumes.js': 'effects/volumes',
};

// Present in Node and in browsers alike, so a file that uses them still loads in a unit test.
const RUNTIME_GLOBALS = new Set([
  'Array', 'ArrayBuffer', 'BigInt', 'Boolean', 'DataView', 'Date', 'Error', 'Float32Array', 'Float64Array', 'Infinity',
  'Int8Array', 'Int16Array', 'Int32Array', 'JSON', 'Map', 'Math', 'NaN', 'Number', 'Object', 'Promise', 'Proxy',
  'RangeError', 'Reflect', 'RegExp', 'Set', 'String', 'Symbol', 'TypeError', 'Uint8Array', 'Uint8ClampedArray',
  'Uint16Array', 'Uint32Array', 'WeakMap', 'WeakRef', 'WeakSet', 'clearTimeout', 'console', 'isFinite', 'isNaN',
  'parseFloat', 'parseInt', 'setTimeout', 'structuredClone', 'undefined',
]);

const FLAG_PATH = /flags\??\.(?:penumbra|\$\{MODULE_ID\})/g;
const WALL_PROFILE_ID = /wall-profile/g;
const FLAG_CALLS = new Set(['getFlag', 'setFlag', 'unsetFlag']);
const PROTOTYPE_WRITERS = new Set(['assign', 'defineProperty', 'defineProperties']);

const homeOf = path => (path in PLANNED ? `${PLANNED[path]}/${posix.basename(path)}` : path);

function layerOf(path) {
  if (path === 'penumbra.js') return 'root';
  const top = homeOf(path).split('/')[0];
  if (!LAYERS.includes(top)) throw new Error(`scripts/${path} has no layer: move it under a layer directory or add it to PLANNED`);
  return top;
}

function partOf(path) {
  const [layer, second, third] = homeOf(path).replace(/\.js$/, '').split('/');
  if (layer === 'effects') return { group: 'effect', name: second };
  if (layer === 'light' && second === 'kinds') return { group: 'kind', name: third };
  return null;
}

function* nodesOf(value) {
  if (Array.isArray(value)) {
    for (const item of value) yield* nodesOf(item);
  } else if (value && typeof value.type === 'string') {
    yield value;
    for (const child of Object.values(value)) if (child && typeof child === 'object') yield* nodesOf(child);
  }
}

const named = (node, name) => node?.type === 'Identifier' && node.name === name;
const propertyIs = (node, name) => node?.type === 'MemberExpression' && !node.computed && named(node.property, name);
const isFlagsObject = node => named(node, 'flags') || propertyIs(node, 'flags');
const isModuleId = node => named(node, 'MODULE_ID') || (node?.type === 'Literal' && node.value === 'penumbra');

function reachesPrototype(node) {
  for (let n = node; n?.type === 'MemberExpression'; n = n.object) if (propertyIs(n, 'prototype')) return true;
  return false;
}

function templateText(node) {
  return node.quasis.map((quasi, i) => {
    const hole = node.expressions[i];
    return quasi.value.cooked + (hole ? `\${${hole.type === 'Identifier' ? hole.name : ''}}` : '');
  }).join('');
}

function textMatches(node, pattern) {
  if (node.type === 'Literal') return typeof node.value === 'string' ? [...node.value.matchAll(pattern)].length : 0;
  return node.type === 'TemplateLiteral' ? [...templateText(node).matchAll(pattern)].length : 0;
}

function flagSites(node) {
  switch (node.type) {
    case 'MemberExpression':
      return (node.computed && named(node.property, 'MODULE_ID')) || (propertyIs(node, 'penumbra') && isFlagsObject(node.object)) ? 1 : 0;
    case 'Property':
      return node.computed && named(node.key, 'MODULE_ID') ? 1 : 0;
    case 'CallExpression':
      return node.callee.type === 'MemberExpression' && FLAG_CALLS.has(node.callee.property.name) && isModuleId(node.arguments[0]) ? 1 : 0;
    default:
      return textMatches(node, FLAG_PATH);
  }
}

// An assignment through a computed owner (owner[method] = fn) names no prototype and goes uncounted.
function wrapSites(node) {
  switch (node.type) {
    case 'Identifier':
      return node.name === 'libWrapper' ? 1 : 0;
    case 'AssignmentExpression':
      return reachesPrototype(node.left) ? 1 : 0;
    case 'CallExpression':
      return node.callee.type === 'MemberExpression' && named(node.callee.object, 'Object')
        && PROTOTYPE_WRITERS.has(node.callee.property.name) && reachesPrototype(node.arguments[0]) ? 1 : 0;
    default:
      return 0;
  }
}

// canvas.app.ticker and PIXI.Ticker: a property of either name, whatever its owner.
function tickerSites(node) {
  return node.type === 'MemberExpression' && (propertyIs(node, 'ticker') || propertyIs(node, 'Ticker')) ? 1 : 0;
}

// PIXI.RenderTexture, whatever it is reached through.
function renderTextureSites(node) {
  return node.type === 'MemberExpression' && propertyIs(node, 'RenderTexture') ? 1 : 0;
}

function importSource(node) {
  if (node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration' || node.type === 'ExportNamedDeclaration') return node.source?.value;
  if (node.type === 'ImportExpression' && node.source.type === 'Literal') return node.source.value;
  return undefined;
}

function scan(source) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', ranges: true });
  const found = { imports: new Set(), flags: 0, wraps: 0, wallProfile: 0, tickers: 0, renderTextures: 0 };
  for (const node of nodesOf(ast)) {
    const from = importSource(node);
    if (from) found.imports.add(from);
    found.flags += flagSites(node);
    found.wraps += wrapSites(node);
    found.wallProfile += textMatches(node, WALL_PROFILE_ID);
    found.tickers += tickerSites(node);
    found.renderTextures += renderTextureSites(node);
  }
  const free = analyze(ast, { ecmaVersion: 2022, sourceType: 'module' }).globalScope.through.map(ref => ref.identifier.name);
  found.globals = [...new Set(free)].filter(name => !RUNTIME_GLOBALS.has(name)).sort();
  return found;
}

function resolve(from, specifier, known) {
  const target = specifier.startsWith('.') ? posix.normalize(posix.join(posix.dirname(from), specifier)) : `../node_modules/${specifier}`;
  if (target.startsWith('../node_modules/')) {
    const [first, second, ...rest] = target.slice('../node_modules/'.length).split('/');
    return first.startsWith('@') ? { external: `${first}/${second}`, path: rest.join('/') } : { external: first, path: [second, ...rest].join('/') };
  }
  if (!known.has(target)) throw new Error(`scripts/${from} imports ${specifier}, which is no file under scripts/`);
  return { file: target };
}

function cyclesIn(graph) {
  const index = new Map(), low = new Map(), stack = [], cycles = [];
  const visit = file => {
    index.set(file, index.size);
    low.set(file, index.get(file));
    stack.push(file);
    for (const next of graph.get(file)) {
      if (!index.has(next)) {
        visit(next);
        low.set(file, Math.min(low.get(file), low.get(next)));
      } else if (stack.includes(next)) {
        low.set(file, Math.min(low.get(file), index.get(next)));
      }
    }
    if (low.get(file) !== index.get(file)) return;
    const members = stack.splice(stack.indexOf(file));
    if (members.length > 1 || graph.get(file).has(file)) cycles.push(members.sort().join(' <-> '));
  };
  for (const file of graph.keys()) if (!index.has(file)) visit(file);
  return cycles.sort();
}

function crossesParts(from, to) {
  const part = partOf(from), other = partOf(to);
  return Boolean(part && other) && part.group === other.group && part.name !== other.name && other.name !== 'base';
}

function recordImport(breaches, file, { file: target, external, path }) {
  const layer = layerOf(file);
  if (external) {
    if (external === 'panel-kit' && layer !== 'ui' && path !== 'fx.js') breaches.panelKit.push(`${file} -> ${external}/${path}`);
    return;
  }
  const edge = `${file} -> ${target}`;
  if (LAYERS.indexOf(layerOf(target)) > LAYERS.indexOf(layer)) breaches.layers.push(`${edge} (${layer} -> ${layerOf(target)})`);
  if (crossesParts(file, target)) breaches.parts.push(edge);
}

/** The breaches of each rule in `sources`, a map from a path under scripts/ to the file's text. */
export function findBreaches(sources) {
  const known = new Set(Object.keys(sources));
  const breaches = { layers: [], parts: [], coreGlobals: [], rawFlags: {}, wraps: {}, panelKit: [], wallProfile: {}, cycles: [], tickers: {}, renderTextures: {} };
  const graph = new Map();

  for (const file of [...known].sort()) {
    const { imports, flags, wraps, wallProfile, tickers, renderTextures, globals } = scan(sources[file]);
    const resolved = [...imports].sort().map(specifier => resolve(file, specifier, known));
    for (const target of resolved) recordImport(breaches, file, target);
    graph.set(file, new Set(resolved.filter(target => target.file).map(target => target.file)));

    if (layerOf(file) === 'core') breaches.coreGlobals.push(...globals.map(name => `${file} uses ${name}`));
    if (flags && file !== SOLE_HOME.rawFlags) breaches.rawFlags[file] = flags;
    if (wraps && file !== SOLE_HOME.wraps) breaches.wraps[file] = wraps;
    if (wallProfile && file !== SOLE_HOME.wallProfile) breaches.wallProfile[file] = wallProfile;
    if (tickers && file !== SOLE_HOME.tickers) breaches.tickers[file] = tickers;
    if (renderTextures && file !== SOLE_HOME.renderTextures) breaches.renderTextures[file] = renderTextures;
  }

  breaches.cycles = cyclesIn(graph);
  return breaches;
}

/** The breaches in `found` that `recorded` lacks: a new entry, or a file with more sites than its recorded count. */
export function growth(found, recorded) {
  const grown = [];
  for (const [rule, value] of Object.entries(found)) {
    if (Array.isArray(value)) {
      const was = recorded[rule] ?? [];
      grown.push(...value.filter(breach => !was.includes(breach)).map(breach => `${RULES[rule]} ${breach}`));
      continue;
    }
    for (const [file, sites] of Object.entries(value)) {
      const was = recorded[rule]?.[file] ?? 0;
      if (sites > was) grown.push(`${RULES[rule]} ${file} has ${sites} sites, ${was} recorded`);
    }
  }
  return grown;
}

export function readScripts(dir = fileURLToPath(new URL('../scripts/', import.meta.url))) {
  const files = readdirSync(dir, { recursive: true }).map(name => name.split('\\').join('/')).filter(name => name.endsWith('.js'));
  return Object.fromEntries(files.map(name => [name, readFileSync(posix.join(dir, name), 'utf8')]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(findBreaches(readScripts()), null, 2));
}
