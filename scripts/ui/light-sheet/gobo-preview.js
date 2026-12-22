import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { FLAGS } from "../../core/flag-schema.js";
import { flagField } from "../../host/scene/flags.js";
import { onLightEvent } from "../../host/scene/light-events.js";
import { kit } from "../panel.js";
import { goboConfig } from "../../light/gobo/config.js";
import { draw } from "./gobo-card.js";
import { GOBO_FIELD_DEFAULTS, liveDoc } from "./gobo-geometry.js";
import { handle } from "./gobo-handle.js";

const L = k => game.i18n.localize(`PENUMBRA.Gobo.Preview.${k}`);
const fieldName = k => flagField(FLAGS.gobo, k);

// rows builds the side panel; defaultOf gives the sheet's defaults for the right-click reset.
let sheet = null, panelCtl = null;
function fromSheet() {
  if (!sheet) throw new Error("gobo-preview: the Gobo window was used before installGoboPreview({ rows, defaultOf }) ran");
  return sheet;
}
const menuDefault = el => {
  try {
    const d = fromSheet().defaultOf(panelCtl.doc, el.getAttribute("name"), el);
    return d ? (d.value ?? "") : undefined;
  } catch (err) { errorOnce("gobo-preview.default", "the Gobo panel couldn't find a field's default; its menu offers none", err); return undefined; }
};

const TEXT_KEYS = ["tip", "cardTip", "popOut", "play", "pause", "playHint", "following", "pinned", "pin", "unpin", "empty", "emptyHint", "cardLabel"];

function cardText() {
  const text = {};
  for (const k of TEXT_KEYS) {
    const key = `PENUMBRA.Gobo.Preview.${k}`;
    if (game.i18n.has(key, false)) text[k] = vars => game.i18n.format(key, vars ?? {});
  }
  return text;
}

function lightLabel(ctl) {
  const doc = ctl?.doc;
  return doc ? doc.name || doc.id || "" : "";
}

let defined = null;
// Defined on first use: game.i18n is ready by then.
export function goboPreview() {
  if (defined) return defined;
  defined = kit.preview.define({
    id: "pn-gobo-preview", storeKey: `${MODULE_ID}.goboPreview`,
    title: () => L("Title"), label: lightLabel,
    text: cardText(),
    views: [{ id: "snap", label: L("Snap"), icon: "fa-solid fa-magnet", default: true }],
    panel: ctl => { panelCtl = ctl; return fromSheet().rows(ctl); },
    menu: { defaultOf: menuDefault },
    draw, handle
  });
  return defined;
}

// Light sheets bound to the preview, by light id: an outside change redraws their card.
const bound = new Map();
export function bindGoboPreview(app, section) {
  if (!game.user.isGM) return null;
  const doc = app.document;
  const ctl = goboPreview().bind(app, {
    root: section, name: fieldName, defaults: GOBO_FIELD_DEFAULTS,
    live: () => !!goboConfig(liveDoc(defined.control(app)) ?? doc)
  });
  if (doc.id) bound.set(doc.id, ctl);
  return ctl;
}

// A light that moves or changes on the canvas redraws its card.
export function installGoboPreview({ rows, defaultOf }) {
  if (sheet) return;
  sheet = { rows, defaultOf };
  onLightEvent("refreshAmbientLight", "goboPreview.handle", light => {
    const ctl = bound.get(light.document.id);
    if (!ctl) return;
    if (!ctl.alive) { bound.delete(light.document.id); return; }
    ctl.changed();
  });
}
