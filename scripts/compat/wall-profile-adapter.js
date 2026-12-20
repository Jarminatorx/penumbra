// wall-profile-adapter.js — every call a module makes into Wall Profile.
//
// Published by Wall Profile as client/wall-profile-adapter.js, for Wall
// Profile 0.8.0 and later. A module that lists wall-profile under `requires`
// vendors this file unchanged and imports heights from nowhere else; a unit
// test in its repository compares the copy with the published file.
//
// The api is asked for at each call: Wall Profile attaches it at init, and a
// module may load first.

const WALL_PROFILE_ID = "wall-profile";

const call = name => (...args) => game.modules.get(WALL_PROFILE_ID).api[name](...args);

// Heights
export const heightsApply = call("heightsApply");
export const getWallBounds = call("getWallBounds");
export const sweepBounds = call("sweepBounds");
export const edgeBounds = call("edgeBounds");
export const edgeRole = call("edgeRole");
export const eye = call("eye");
export const floorAt = call("floorAt");

// Sweeps
export const sweepSpan = call("sweepSpan");
export const blocks = call("blocks");
export const pushFactor = call("pushFactor");

// Stored heights
export const wallBoundsUpdate = call("wallBoundsUpdate");
export const heightsChanged = call("heightsChanged");
export const wallConfigSection = call("wallConfigSection");

// The edges and walls this module owns
export const registerEdge = call("registerEdge");
export const unregisterEdge = call("unregisterEdge");
export const registerProvider = call("registerProvider");

// Modules that cache wall heights rebuild them when Default Wall Height changes.
export function onDefaultWallHeightChanged(listener) {
  Hooks.on("wallProfile.defaultWallHeightChanged", listener);
}
