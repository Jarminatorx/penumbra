import { MODULE_ID } from "../core/ids.js";
import { failures } from "../core/report.js";
import { host } from "./index.js";
import { getSetting, running } from "./settings.js";

/** `{ version, features: { id: { on, active, error } } }`; api.status() adds the failures met while running. */
const status = { version: null, features: {} };
const statusNow = () => ({ ...structuredClone(status), failures: failures() });

const stateOf = entry => (entry.active ? "on" : entry.error ? `FAILED (${entry.error})` : entry.on ? "not started" : "off (world setting)");

// The parts with a switch, and any other part that failed.
function report(features) {
  const shown = features.filter(feature => feature.toggle || status.features[feature.id].error);
  return `${MODULE_ID} ${status.version} | ${shown.map(feature => `${feature.id} ${stateOf(status.features[feature.id])}`).join(" | ")}`;
}

function checkNames(features) {
  const names = new Set(["status"]);
  for (const name of features.flatMap(feature => [feature.id, ...Object.keys(feature.api)])) {
    if (names.has(name)) throw new Error(`${MODULE_ID} | two features give the name "${name}"`);
    names.add(name);
  }
}

function listed(features, id) {
  const feature = features.find(candidate => candidate.id === id);
  if (!feature) throw new Error(`${MODULE_ID} | no part named "${id}" is listed`);
  return feature;
}

function init(features, services) {
  const mod = game.modules.get(MODULE_ID);
  status.version = mod.version;
  // The status is there from init, so a part that fails to start can still be diagnosed.
  mod.api = Object.assign({ status: statusNow }, ...features.map(feature => feature.api));
  for (const feature of features) feature.registerSettings();
  const given = { ...services, diagnose: id => listed(features, id).diagnose() };
  for (const feature of features) {
    const entry = status.features[feature.id] = { on: feature.toggle ? getSetting(feature.toggle) : true, active: false, error: null };
    if (!entry.on) continue;
    try { feature.init(given); }
    catch (err) {
      entry.error = err instanceof Error ? err.message : String(err);
      console.error(`${MODULE_ID} | ${feature.id} failed to start`, err);
    }
    entry.active = feature.isActive();
    if (entry.active) running.add(feature.id);
  }
  console.info(report(features));
}

function ready(features) {
  const api = game.modules.get(MODULE_ID).api;
  const failed = features.filter(feature => status.features[feature.id].on && !status.features[feature.id].active);
  if (failed.length && game.user.isGM) {
    const names = failed.map(feature => { const { error } = status.features[feature.id]; return `${feature.id}${error ? ` (${error})` : ""}`; });
    ui.notifications.error(game.i18n.format("PENUMBRA.FeatureFailed", { features: names.join(", ") }), { permanent: true });
  }
  // Each part's API is in place before the hook returns to Foundry; work a part answers with a promise goes on after.
  const pending = [];
  for (const feature of features) {
    if (!feature.isActive()) continue;
    try {
      const answer = feature.ready();
      if (answer instanceof Promise) pending.push(answer.catch(err => { reportReady(feature, err); }));
      else if (answer !== undefined) api[feature.id] = answer;
    } catch (err) { reportReady(feature, err); }
  }
  return Promise.all(pending);
}

function reportReady(feature, err) {
  status.features[feature.id].error = err instanceof Error ? err.message : String(err);
  console.error(`${MODULE_ID} | ${feature.id} failed at ready`, err);
}

/**
 * Starts the parts in the order of the list: at Foundry's init every part registers its settings, then every part
 * that is switched on installs itself; at ready each running part gives its API. A part that throws is reported,
 * named in the status, and the parts after it start.
 */
export function start(features, services = host) {
  checkNames(features);
  Hooks.once("init", () => { init(features, services); });
  Hooks.once("ready", () => ready(features));
}
