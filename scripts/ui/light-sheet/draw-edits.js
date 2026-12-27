import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import * as bounce from "../../effects/bounce/index.js";
import { lookOnlyChange, markInteracting } from "../../host/frame/interaction.js";
import { flagField, flagPrefix } from "../../host/scene/flags.js";
import { refreshGobo } from "../../light/gobo/index.js";

const STEP_MS = 40;

const LOOK_ONLY_CORE = /^(config\.(color|alpha|luminosity|saturation|contrast|shadows|coloration|attenuation)$|config\.(animation|darkness)\.)/;
const isLookOnly = name => LOOK_ONLY_CORE.test(name) || name.startsWith(flagPrefix(FLAGS.volumes));
const BOUNCE_LOOK = new Set([...["strength", "spread", "dim"].map(key => flagField(FLAGS.bounce, key)), flagField(FLAGS.shadows, "tintDim")]);

function rebuild(doc, perceptionFlags) {
  doc.object.initializeLightSource();
  doc.object.renderFlags.set({ refresh: true });
  canvas.perception.update(perceptionFlags);
}

const drawGobo = doc => { refreshGobo(doc); };
// A look-only change rebuilds at full quality: drag-quality shadow masks snap back and flicker.
const drawLook = doc => { lookOnlyChange(() => rebuild(doc, { refreshLighting: true })); };
// Is Darkness Source swaps the source's kind: without a new start of lighting and vision a token's vision stays grey.
const drawDarkness = doc => { rebuild(doc, { initializeLighting: true, initializeVision: true, refreshLighting: true, refreshVision: true }); };

// Masks are coarser during a drag; `settle` restores full quality once it stops.
function shapeDrawer(doc) {
  const settle = () => {
    if (!doc.object) return;
    try { rebuild(doc, { refreshLighting: true, refreshVision: true }); }
    catch (err) { errorOnce("lightConfig.redraw", `light config | redraw failed`, err); }
  };
  return () => {
    markInteracting(settle);
    rebuild(doc, { refreshLighting: true, refreshVision: true });
  };
}

/** The cheapest drawing that shows a field's edit. A rebuild for Bounce's look would lag its sliders by most of a second. */
function drawerFor(name, { drawShape, drawBounce }) {
  if (name.startsWith(flagPrefix(FLAGS.gobo))) return drawGobo;
  if (BOUNCE_LOOK.has(name)) return drawBounce;
  if (isLookOnly(name)) return drawLook;
  return name === "config.negative" ? drawDarkness : drawShape;
}

// Foundry announces a saved change itself.
const isUnannounced = ({ phase, origin }) => (phase === "input" && origin === "user") || origin === "restore" || origin === "rejected";

/** Shows on this screen what no save has announced: a drag in progress, and an edit taken back. */
export function drawEdits(session, signal) {
  const doc = session.document, waiting = new Set();
  const drawShape = shapeDrawer(doc), drawBounce = () => { if (!bounce.lookChanged()) drawShape(); };
  let timer = null;
  const draw = () => {
    clearTimeout(timer);
    timer = null;
    if (!waiting.size) return;
    const drawers = new Set([...waiting].map(name => drawerFor(name, { drawShape, drawBounce })));
    waiting.clear();
    if (!doc.object) return;
    try { for (const drawer of drawers) drawer(doc); }
    catch (err) { errorOnce("lightConfig.preview", `light config | preview failed`, err); }
    if (!signal.aborted) timer = setTimeout(draw, STEP_MS);
  };
  session.subscribe(changes => {
    for (const change of changes) if (isUnannounced(change)) waiting.add(change.name);
    if (timer === null) draw();
  });
  signal.addEventListener("abort", draw);
}
