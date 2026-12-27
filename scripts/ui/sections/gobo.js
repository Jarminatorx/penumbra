import { FLAGS } from "../../core/flag-schema.js";
import { flagField, flagPrefix, readFlag } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import { alwaysTiles, defaultTile, scaleOf, tileFor } from "../../light/gobo/config.js";
import { FX_FIELDS } from "../../../node_modules/panel-kit/components/motion-fields.js";
import { TILE_MODES } from "../../../node_modules/panel-kit/lib/motion.js";
import { goboPreview } from "../light-sheet/gobo-preview.js";
import { kit } from "../panel.js";
import { errorOnce } from "../../core/report.js";

const GOBO_DEFAULTS = FLAGS.gobo.defaults;
const L = k => game.i18n.localize(`PENUMBRA.Gobo.${k}`);
const esc = kit.escapeHtml;

const worded = key => { const t = game.i18n.localize(key); return t === key ? null : t; };
const fxText = k => worded(`PENUMBRA.Gobo.Fx.${k}`);

const SCALE_HINT = { spot: "ScaleHintSpot", point: "ScaleHintFlat" };
const placeText = lightType => k => worded(`PENUMBRA.Gobo.${k === "scaleHint" ? SCALE_HINT[lightType] ?? "ScaleHintSquares" : `Place.${k}`}`);

// Tile sits with the placement rows.
const MOTION_FIELDS = FX_FIELDS.filter(f => f.key !== "tile");

// A light that always tiles has no Off to offer.
const tileModes = (g, lightType) => (alwaysTiles(g, lightType) ? TILE_MODES.filter(mode => mode !== "off") : TILE_MODES);

function placementFields(g, lightType) {
  const scale = lightType === "directional" ? GOBO_DEFAULTS.scale : 1;
  return [
    { key: "fit", options: ["stretch", "fit", "cover"], default: "stretch" },
    { key: "tile", options: tileModes(g, lightType), default: defaultTile(lightType) },
    { key: "scale", pair: ["scaleX", "scaleY"], step: 0.05, default: scale, link: true },
    { key: "offset", pair: ["offsetX", "offsetY"], step: 0.05, default: 0 },
    { key: "rotation", dial: true, min: -180, max: 180, step: 1, unit: "°", default: 0 }
  ];
}

// image / imageSub, place (beside the preview card), rest (Blur, Brightness, Strength) and motion; also the preview window's side panel.
export function goboRows(ui, lightType, gIn) {
  const own = gIn ?? {}, g = { ...GOBO_DEFAULTS, ...own };
  const name = k => flagField(FLAGS.gobo, k);
  const choices = [["none", L("None")], ["stained", L("Stained")], ["window", L("Window")], ["leaves", L("Leaves")], ["dots", L("Dots")], ["grid", L("Grid")], ["custom", L("Custom")]];
  const pathControl = `<div class="pn-field pn-gobo-path">${ui.text(name("path"), g.path, { placeholder: L("PathPlaceholder") })}${ui.button("", { icon: "fas fa-file-import", hint: L("Browse"), cls: "pn-gobo-browse" })}</div>`;
  const point = lightType === "point";
  // A Tile that older versions saved shows as the mode it draws; with none saved, the row stays at its default.
  const fxValues = { ...own, tile: typeof own.tile === "string" && own.tile ? tileFor(own, lightType) : "" };
  // Scale multiplies a spotlight's pool; for other lights it counts squares per copy.
  const sc = scaleOf(g, lightType);
  const old = (lightType === "spot" ? gIn?.zoom : gIn?.scale) != null;   // a legacy Size (zoom / scale) fills the Scale boxes
  const placeValues = { ...fxValues, scaleX: g.scaleX ?? (old ? sc.scaleX : null), scaleY: g.scaleY ?? (old ? sc.scaleY : null) };
  const placement = kit.rows.fields(flagPrefix(FLAGS.gobo), placeValues, placementFields(g, lightType), { text: placeText(lightType), group: "place" });
  const image = `${ui.row(L("Image"), L("ImageHint"), ui.select(name("image"), g.image, choices), { cls: "pn-gobo-image" })}
      ${ui.row(L("Path"), L("PathHint"), pathControl, { cls: "pn-gobo-custom", sub: true })}`;
  const place = `${point ? ui.row(L("Projection"), L("ProjectionHint"), ui.select(name("projection"), g.projection === "flat" ? "flat" : "omni", [["omni", L("Omni")], ["flat", L("Flat")]])) : ""}
      ${point ? ui.row(L("Copies"), L("CopiesHint"), ui.range(name("copies"), g.copies, { min: 1, max: 24, step: 1, unit: "×", free: true }), { cls: "pn-gobo-around", sub: true }) : ""}
      ${placement}`;
  // Blur is the image's own; Bulb blur and Core offset belong to lamps and spotlights.
  const units = canvas?.scene?.grid?.units || "ft";
  const bulbRows = lightType === "directional" ? "" : `
      ${ui.row(L("BulbBlur"), L("BulbBlurHint"), ui.range(name("bulbBlur"), g.bulbBlur ?? GOBO_DEFAULTS.bulbBlur, { min: 0, max: 4, step: 0.1, unit: "×" }))}
      ${ui.row(L("CoreOffset"), L("CoreOffsetHint"), ui.range(name("coreOffset"), g.coreOffset ?? 0, { min: -50, max: 50, step: 1, unit: units, free: true }))}`;
  const rest = `${ui.row(L("Blur"), L("BlurHint"), ui.range(name("blur"), g.blur, { min: 0, max: 1, step: 0.05 }))}${bulbRows}
      ${ui.row(L("Brightness"), L("BrightnessHint"), ui.range(name("gain"), g.gain, { min: 0, max: 4, step: 0.05 }))}
      ${ui.row(L("Strength"), L("StrengthHint"), ui.range(name("strength"), g.strength, { min: 0, max: 1, step: 0.05 }))}`;
  const imageSub = ui.sub("pn:gobo:image", L("Image"), `${image}${rest}`, { cls: "pn-gobo-imagesub" });
  const motion = ui.sub("pn:gobo:motion", L("Motion"), kit.rows.fields(flagPrefix(FLAGS.gobo), fxValues, MOTION_FIELDS, { text: fxText, group: "fx" }), { hint: L("MotionHint"), cls: "pn-gobo-motion" });
  return { image, imageSub, place, rest, motion };
}

export function buildSheetSection(doc, ui, lightType) {
  const name = k => flagField(FLAGS.gobo, k);
  const point = lightType === "point";
  const rows = goboRows(ui, lightType, readFlag(doc, FLAGS.gobo));
  const card = game.user?.isGM && previewApi() ? ui.sub("pn:gobo:place", L("Placement"), previewApi().cardHtml({ side: rows.place, sideGrid: true }), { grid: false, cls: "pn-gobo-place" }) : ui.grid(rows.place);
  const fieldset = ui.section("pn:gobo", L("Section"), rows.imageSub + card + rows.motion, { cls: "pn-gobo" });
  const image = fieldset.querySelector(`[name="${name("image")}"]`);
  const path = fieldset.querySelector(`[name="${name("path")}"]`);
  const projection = fieldset.querySelector(`[name="${name("projection")}"]`);
  // The kit dims Drift and its Direction while Tile is off.
  const tile = fieldset.querySelector(`[name="${name("tile")}"]`);
  kit.followSelect(fieldset, fieldset, () => tile);
  const sync = () => {
    kit.dim(fieldset.querySelector(".pn-gobo-custom"), "image", image.value !== "custom");
    const none = image.value === "none";
    for (const el of fieldset.querySelectorAll(".pn-row:not(.pn-gobo-custom, .pn-gobo-image), .pn-gobo-motion")) kit.dim(el, "image", none);
    // Omni gives the image no place to move to and no frame to fit or scale to.
    const around = point && projection?.value !== "flat";
    kit.dim(fieldset.querySelector(".pn-gobo-around"), "projection", !around);
    for (const el of fieldset.querySelectorAll(".pn-place-offset, .pn-place-scale, .pn-place-fit, .pn-fx-driftAngle")) kit.dim(el, "projection", around);
    if (!none) offerOff(tile, !alwaysTiles({ projection: projection?.value }, lightType), placeText(lightType)("tile_off"));
  };
  fieldset.addEventListener("change", sync);
  sync();
  fieldset.querySelector(".pn-gobo-browse")?.addEventListener("click", () => {
    const FP = foundry.applications.apps.FilePicker.implementation;
    new FP({
      type: "image", current: path.value,
      callback: p => {
        path.value = p;
        if (image.value !== "custom") { image.value = "custom"; image.dispatchEvent(new Event("change", { bubbles: true })); }
        path.dispatchEvent(new Event("input", { bubbles: true }));
        path.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }).browse(path.value);
  });
  return fieldset;
}

// A lamp's Projection decides whether Tile lists Off. An Off the field held shows as the Repeat an Omni lamp draws.
function offerOff(tile, offered, word) {
  const off = tile.querySelector('option[value="off"], option[data-stands-for="off"]');
  if (offered && !off) tile.prepend(new Option(word, "off"));
  if (offered || !off) return;
  if (tile.value === "off") kit.showValue(tile, "repeat");
  off.remove();
}

// A sheet without the preview card still works.
const previewApi = () => { try { return goboPreview(); } catch (err) { errorOnce("goboSection.preview", `gobo preview`, err); return null; } };

// The preview window's side panel: the Gobo tab's rows for the light it follows.
export function panelRows(ctl) {
  const doc = ctl?.doc, lightType = typeInForce(doc);
  const r = goboRows(kit.ui, lightType === "target" ? "spot" : lightType, { ...(readFlag(doc, FLAGS.gobo) ?? {}) });
  return `${r.imageSub}${kit.ui.sub("pn:gobo:place", L("Placement"), r.place, { cls: "pn-gobo-place" })}${r.motion}`;
}
