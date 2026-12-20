/**
 * Hooks between features that mustn't import each other.
 * finishShapes(source): set by Soft Shadows when it's on. Spot and Directional
 * call it at the end of their own _createShapes.
 */
export const softHooks = { finishShapes: null, wallBounds: null, maskOf: null, hardShapeOf: null, edgesMovedAt: null, isSoft: null, bulbOf: null };
