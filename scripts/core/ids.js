/**
 * Penumbra: what the features share.
 *
 * - MODULE_ID, and the old standalone ids (penumbra-soft-shadows, penumbra-spot,
 *   penumbra-sun) for reading their flags until the migration has run.
 * - Per-feature debug logging (plain one-line strings, silent unless debug).
 * - Flag reading with a legacy fallback. Reads go through the raw flags object:
 *   doc.getFlag() throws for a scope whose module isn't active, which the old
 *   standalone modules won't be.
 * - libWrapper-or-plain wrapping.
 * - lightKind(doc): what an Ambient Light is to Penumbra.
 * - softHooks: Soft Shadows registers finishShapes here, so Spot and
 *   Directional can soften their sources without importing it.
 *
 * Terms (shared across heightmap-elevation, slow-doors and penumbra):
 *   Wall = WallDocument (persisted). Edge = canvas.edges entry (client-local).
 *   Segment = plain {ax, ay, bx, by} geometry. Sense = move/sight/light/sound.
 */
export const MODULE_ID = "penumbra";

/** Old standalone module ids, by feature. */
export const LEGACY_IDS = {
  softShadows: "penumbra-soft-shadows",
  spot: "penumbra-spot",
  sun: "penumbra-sun",
  volumes: "penumbra-volumes"
};

/** Features, in the order they appear in settings and on the light sheet. */
export const FEATURES = ["softShadows", "spot", "directional", "volumes", "bounce"];
