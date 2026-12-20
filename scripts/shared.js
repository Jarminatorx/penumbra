// Re-exports for importers that still name shared.js (docs/architecture.md, step 1).
export { MODULE_ID, LEGACY_IDS, FEATURES } from "./core/ids.js";
export { spanCover } from "./core/span-cover.js";
export { running, getSetting, featureOn, debugOn, previewedSetting, installSettingsPreview, liveSwitch } from "./host/settings.js";
export { registerGeneralSettings } from "./host/general-settings.js";
export { lightBlend, lightLevel, brightnessScale, lightAppears, filterLevel, applyFilterLevel, luminosityOf } from "./host/brightness.js";
export { BLEND_IDS, makeCompanion, placeCompanion } from "./host/companion.js";
export { destroyOnce } from "./host/gpu.js";
export { isLookOnly, lookOnlyChange, markInteracting } from "./host/interaction.js";
export { qualityLevel, quality } from "./host/quality.js";
export { makeLogger } from "./host/log.js";
export { readFlag, flagField } from "./host/flags.js";
export { wrapPath } from "./host/wrap.js";
export { dropLightSource, lightKind, lightLabels, numberedName, pairedNumber, renamedFor, visualized, setVisualized, stashRadius, restoreRadius } from "./host/lights.js";
export { softHooks } from "./host/soft-hooks.js";
export { pxPerUnit, viewTransform } from "./host/canvas.js";
export { errorOnce } from "./core/report.js";
