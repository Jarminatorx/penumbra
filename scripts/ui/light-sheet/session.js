import { drawEdits } from "./draw-edits.js";
import * as fieldMenu from "./field-menu.js";
import { windowOf } from "./sheet.js";

const L = key => game.i18n.localize(`PENUMBRA.LightConfig.${key}`);

const followed = new WeakSet();

function addPreviewSwitch(window) {
  const { session } = window;
  window.footerSwitch({ key: "preview", label: L("Preview"), hint: L("PreviewHint"), checked: !session.held, onChange: on => { session.hold(!on); } });
}

/** Ties Penumbra to the window's live edits, and the field menu to its present rows. Runs after each draw. */
export function followSession(app, root) {
  const window = windowOf(app);
  if (!window) return;
  // Elsewhere Foundry's own preview copy shows the edits.
  if (window.session.live && !followed.has(window)) {
    followed.add(window);
    drawEdits(window.session, window.signal);
    addPreviewSwitch(window);
  }
  fieldMenu.attach(root, window.session);
}

// Foundry's preview copy lacks what the action wrote.
function showOnPreview(app, before) {
  const preview = app._preview, doc = app.document;
  if (preview && preview !== doc) preview.updateSource(foundry.utils.diffObject(before, doc.toObject(), { bidirectional: true }));
}

/** An action that writes the light at once, such as a change of type. The window then draws the light as it stands. */
export async function act(app, action) {
  const session = windowOf(app)?.session, before = app.document.toObject();
  if (session) await session.act(action); else await action();
  showOnPreview(app, before);
  app.render();
}
