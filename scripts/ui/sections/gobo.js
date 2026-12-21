import { MODULE_ID } from "../../core/ids.js";
import { FLAGS } from "../../core/flag-schema.js";
import { flagField, flagPrefix, readFlag } from "../../host/flags.js";
import { kindInForce } from "../../host/lights.js";
import { scaleOf, tileFor } from "../../gobo.js";
import { goboPreview, setPanelRows } from "../gobo-preview.js";
import { kit } from "../panel.js";

const GOBO_DEFAULTS = FLAGS.gobo.defaults;
const L = k => game.i18n.localize(`PENUMBRA.Gobo.${k}`);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * The Gobo section's rows (also the preview window's side panel): `image` / `imageSub` (Image and its path, their
 * own sub-group above Placement since kit 1.10.1), `place` (beside the preview card: Projection, Copies, Fit, Tile,
 * Scale, Offset, Rotation), `rest` (Blur, Brightness, Strength) and `motion` (kit
 * fx.js's rows, a collapsible sub-group). values: the gobo's flags (the sheet's, for the window).
 */
export function goboRows(ui, kind, gIn) {
  const g = { ...GOBO_DEFAULTS, ...(gIn ?? {}) };
  const name = k => flagField(FLAGS.gobo, k);
  const choices = [["none", L("None")], ["stained", L("Stained")], ["window", L("Window")], ["leaves", L("Leaves")], ["dots", L("Dots")], ["grid", L("Grid")], ["custom", L("Custom")]];
  const pathControl = `<div class="pn-gobo-path" style="display:flex;gap:4px;align-items:center;width:100%">
    <input type="text" name="${name("path")}" value="${esc(g.path)}" placeholder="${esc(L("PathPlaceholder"))}" style="flex:1">
    <button type="button" class="pn-gobo-browse" data-tooltip="${esc(L("Browse"))}" style="flex:0 0 auto;width:28px"><i class="fas fa-file-import"></i></button></div>`;
  const point = kind === "point";
  // Directional lights and Omni always tile (their Off reads as Repeat); a Flat point light and a spotlight may not.
  const fxValues = { ...g, tile: tileFor(gIn ?? {}, kind) };
  const fxText = k => { const key = `PENUMBRA.Gobo.Fx.${k}`; const t = game.i18n.localize(key); return t === key ? null : t; };
  // Placement (0.50.26): the kit's rows, as Wall Murals' (Fit, Tile, Scale X / Y linked, Offset X / Y, Rotation), plain
  // numbers. Scale: a spotlight's × its pool, the others' squares per copy; blank shows the old Size.
  const sc = scaleOf(g, kind);
  const placeText = k => {
    const own = k === "scaleHint" ? (kind === "spot" ? "ScaleHintSpot" : kind === "point" ? "ScaleHintFlat" : "ScaleHintSquares") : `Place.${k}`;
    const key = `PENUMBRA.Gobo.${own}`; const t = game.i18n.localize(key); return t === key ? null : t;
  };
  const old = (kind === "spot" ? gIn?.zoom : gIn?.scale) != null;   // an older light's Size: shown in the boxes
  const placement = kit.rows.placement(flagPrefix(FLAGS.gobo), { ...fxValues, scaleX: g.scaleX ?? (old ? sc.scaleX : null), scaleY: g.scaleY ?? (old ? sc.scaleY : null), offsetX: g.offsetX, offsetY: g.offsetY, rotation: g.rotation, fit: g.fit },
    { only: ["fit", "tile", "scale", "offset", "rotation"], fits: ["stretch", "fit", "cover"], text: placeText,
      defaults: { scaleX: kind === "directional" ? GOBO_DEFAULTS.scale : 1, scaleY: kind === "directional" ? GOBO_DEFAULTS.scale : 1 } });
  // Kit 1.10.1: Image and Custom image in their own sub-group above Placement (as the mural's Image); 0.50.30: with
  // Blur, Brightness and Strength (how the image looks) under them.
  const image = `${ui.row(L("Image"), L("ImageHint"), ui.select(name("image"), g.image, choices), { cls: "pn-gobo-image" })}
      ${ui.row(L("Path"), L("PathHint"), pathControl, { cls: "pn-gobo-custom pn-row-sub" })}`;
  const place = `${point ? ui.row(L("Projection"), L("ProjectionHint"), ui.select(name("projection"), g.projection === "flat" ? "flat" : "omni", [["omni", L("Omni")], ["flat", L("Flat")]])) : ""}
      ${point ? ui.row(L("Copies"), L("CopiesHint"), ui.range(name("copies"), g.copies, 1, 24, 1, "×"), { cls: "pn-gobo-around pn-row-sub" }) : ""}
      ${placement}`;
  // 0.53.0: Pre-blur (the image's own), then the bulb's: Bulb blur and Core offset (lamps and spotlights).
  const units = canvas?.scene?.grid?.units || "ft";
  const bulbRows = kind === "directional" ? "" : `
      ${ui.row(L("BulbBlur"), L("BulbBlurHint"), ui.range(name("bulbBlur"), g.bulbBlur ?? GOBO_DEFAULTS.bulbBlur, 0, 4, 0.1, "×"))}
      ${ui.row(L("CoreOffset"), L("CoreOffsetHint"), ui.range(name("coreOffset"), g.coreOffset ?? 0, -50, 50, 1, units))}`;
  const rest = `${ui.row(L("Blur"), L("BlurHint"), ui.range(name("blur"), g.blur, 0, 1, 0.05))}${bulbRows}
      ${ui.row(L("Brightness"), L("BrightnessHint"), ui.range(name("gain"), g.gain, 0, 4, 0.05))}
      ${ui.row(L("Strength"), L("StrengthHint"), ui.range(name("strength"), g.strength, 0, 1, 0.05))}`;
  const imageSub = ui.sub("pn:gobo:image", L("Image"), `${image}${rest}`, { cls: "pn-gobo-imagesub" });
  const motion = ui.sub("pn:gobo:motion", L("Motion"), kit.rows.fx(flagPrefix(FLAGS.gobo), fxValues, { only: ["spin", "drift", "driftAngle", "pulse", "pulseSpeed", "pulseShape", "swirl", "swirlRadius", "swirlSpeed", "ripple", "rippleSize", "rippleSpeed", "rippleAngle", "rippleTint"], text: fxText }), { hint: L("MotionHint"), cls: "pn-gobo-motion" });
  return { image, imageSub, place, rest, motion };
}

/**
 * The Gobo section (point lights, spotlights and directional lights). Fields are named after
 * the flags, so the sheet previews and saves them like its own. 0.50.25: the preview card (kit.preview, a GM's
 * sheet) beside Projection, Scale, Offset and Rotation, under the Image sub-group; bound by light-config.js on every render (gobo-preview.js).
 * @param {object} ui  light-config's section helpers (row, select, range)
 */
export function buildSheetSection(doc, ui, kind) {
  const name = k => flagField(FLAGS.gobo, k);
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-gobo";
  fieldset.dataset.pnKey = "pn:gobo";
  const point = kind === "point";
  const rows = goboRows(ui, kind, readFlag(doc, FLAGS.gobo));
  const card = game.user?.isGM && previewApi?.() ? ui.sub("pn:gobo:place", L("Placement"), previewApi().cardHtml({ side: rows.place, sideGrid: true }), { grid: false, cls: "pn-gobo-place" }) : `<div class="pn-grid">${rows.place}</div>`;
  fieldset.innerHTML = `<legend><i class="fas fa-shapes pn-icon"></i>${L("Section")}</legend>
    ${rows.imageSub}
    ${card}
    ${rows.motion}`;
  const image = fieldset.querySelector(`[name="${name("image")}"]`);
  const path = fieldset.querySelector(`[name="${name("path")}"]`);
  const projection = fieldset.querySelector(`[name="${name("projection")}"]`);
  // Drift and its Direction dim while Tile is off (the kit's rule); then ours on top (Omni: no Direction, no Offset).
  const follow = kit.followSelect(fieldset, fieldset, () => fieldset.querySelector(`[name="${name("tile")}"]`));
  const sync = () => {
    fieldset.querySelector(".pn-gobo-custom")?.classList.toggle("pn-na", image.value !== "custom");
    const none = image.value === "none";
    for (const el of fieldset.querySelectorAll(".pn-row")) if (!el.classList.contains("pn-gobo-custom") && !el.classList.contains("pn-gobo-image")) el.classList.toggle("pn-na", none);
    fieldset.querySelector(".pn-gobo-motion")?.classList.toggle("pn-na", none);
    if (none) return;
    // 0.50.30: Tile's dimming again (the loop above had just undone it: Drift never greyed out with Tile Off).
    follow?.();
    const around = point && projection?.value !== "flat";   // Omni
    fieldset.querySelector(".pn-gobo-around")?.classList.toggle("pn-na", !around);
    // Round a lamp (Omni) the image has no place to move to, nor a frame to fit or scale to: Rotation turns it round the
    // light; it drifts outwards.
    for (const el of fieldset.querySelectorAll(".pn-place-offset, .pn-place-scale, .pn-place-fit")) el.classList.toggle("pn-na", around);
    if (around) fieldset.querySelector(".pn-fx-driftAngle")?.classList.add("pn-na");
  };
  fieldset.addEventListener("change", sync);
  sync();
  fieldset.querySelector(".pn-gobo-browse")?.addEventListener("click", () => {
    const FP = foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) return;
    new FP({
      type: "image", current: path.value,
      callback: p => {
        path.value = p;
        if (image.value !== "custom") { image.value = "custom"; image.dispatchEvent(new Event("change", { bubbles: true })); }
        path.dispatchEvent(new Event("input", { bubbles: true }));
        path.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }).browse?.(path.value);
  });
  return fieldset;
}

/** The preview card's definition (made on first use), guarded: a sheet without it still works. */
const previewApi = () => { try { return goboPreview(); } catch (err) { console.error(`${MODULE_ID} | gobo preview`, err); return null; } };

/** The preview window's side panel: the Gobo tab's rows for the light it follows (the sheet's values). */
export function panelRows(ctl) {
  const doc = ctl?.doc, kind = kindInForce(doc);
  const r = goboRows(kit.ui, kind === "target" ? "spot" : kind, { ...(readFlag(doc, FLAGS.gobo) ?? {}) });
  // 0.50.30: the sheet's own layout: Image (with Blur, Brightness, Strength), Placement, Motion.
  return `${r.imageSub}${kit.ui.sub("pn:gobo:place", L("Placement"), r.place, { cls: "pn-gobo-place" })}${r.motion}`;
}
setPanelRows(panelRows);
