/**
 * A light's macro: one drag-and-drop slot on the light sheet.
 *
 * - Drop a Macro on the slot (flags.penumbra.macro = its uuid); ▶ runs it with
 *   `scope.light` = this light's document (a script macro also gets `light`
 *   as a variable). ✕ clears the slot.
 * - Examples: ready-made macros (Siren sweep, Search, Scan, Pendulum, Breathe, Flash, Pulse, Gobo spin, Gobo drift, Aim at target),
 *   created on request in a "Penumbra" macro folder, to use as they are or to
 *   copy from. Run from the hotbar they act on the selected lights.
 * - API: api.macros.run(light), api.macros.installExamples().
 */

import { MODULE_ID } from "./shared.js";

const L = k => game.i18n.localize(`PENUMBRA.Macros.${k}`);
const F = (k, d) => game.i18n.format(`PENUMBRA.Macros.${k}`, d);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Lights a macro acts on: the one it was run for, else the selected ones (as documents). */
const LIGHTS = `const lights = scope.light ? [scope.light] : canvas.lighting.controlled.map(l => l.document);
if (!lights.length) return ui.notifications.warn("Select a light first (or run this from a light's Macro slot).");`;

/** The example macros (script, run by the GM). */
export const EXAMPLES = [
  {
    name: "Penumbra: Siren sweep",
    img: "icons/svg/sound.svg",
    command: `// Penumbra example: a spotlight's beam sweeps round and round (a siren). Run again to stop.
// Every client turns it from the light's flag and its own clock: no updates while it turns.
${LIGHTS}
const SPEED = 180;   // degrees per second (negative: the other way)
for (const doc of lights) {
  const spot = doc.flags.penumbra?.spot;
  if (spot?.role !== "source") { ui.notifications.warn(\`\${doc.name}: not a spotlight\`); continue; }
  await doc.update({ "flags.penumbra.spot.sweep": spot.sweep ? null : { speed: SPEED, epoch: Date.now() } });
}`
  },
  {
    name: "Penumbra: Search",
    img: "icons/svg/eye.svg",
    command: `// Penumbra example: a spotlight's aim wanders round its target, like a guard scanning a yard. Run again to stop.
// Every client moves it from the light's flag and its own clock: no updates while it moves.
${LIGHTS}
for (const doc of lights) await game.modules.get("penumbra").api.motion.toggle(doc, "search", { radius: 2, speed: 0.15 });`
  },
  {
    name: "Penumbra: Scan",
    img: "icons/svg/clockwork.svg",
    command: `// Penumbra example: a spotlight swings back and forth (90°, resting at each end). Run again to stop.
${LIGHTS}
for (const doc of lights) await game.modules.get("penumbra").api.motion.toggle(doc, "scan", { arc: 90, speed: 30 });`
  },
  {
    name: "Penumbra: Pendulum",
    img: "icons/svg/light.svg",
    command: `// Penumbra example: the lamp swings on a 5-unit rope, its shadows swinging with it (point lights and spotlights).
// The period comes from the rope's length. ellipse 0: a line, 1: a circle. Run again to stop.
${LIGHTS}
for (const doc of lights) await game.modules.get("penumbra").api.motion.toggle(doc, "pendulum", { length: 5, swing: 15, direction: 0, ellipse: 0.2 });`
  },
  {
    name: "Penumbra: Breathe",
    img: "icons/svg/daze.svg",
    command: `// Penumbra example: the light's shadow softness and volumetric glow rise and fall together. Run again to stop.
${LIGHTS}
for (const doc of lights) await game.modules.get("penumbra").api.motion.toggle(doc, "breathe", { period: 3, depth: 0.4 });`
  },
  {
    name: "Penumbra: Flash",
    img: "icons/svg/lightning.svg",
    command: `// Penumbra example: a live change. The light flares bright white with wide soft shadows for 0.4 s on
// every client, then goes back, without saving the light (no server write, no rebuild storm).
// api.live(lights, changes, { duration }) takes the same changes as an update; api.live.clear(lights) puts them back.
${LIGHTS}
const live = game.modules.get("penumbra").api.live;
live(lights, { "config.color": "#ffffff", "config.alpha": 1, "flags.penumbra.shadows.bulb": 4 }, { duration: 400 });`
  },
  {
    name: "Penumbra: Pulse",
    img: "icons/svg/aura.svg",
    command: `// Penumbra example: the light pulses (Foundry's Pulse animation). Run again to put its animation back.
${LIGHTS}
for (const doc of lights) {
  const before = doc.flags.penumbra?.pulseBefore;
  if (before) {
    await doc.update({ "config.animation": before });
    await doc.unsetFlag("penumbra", "pulseBefore");
  } else {
    const anim = doc.toObject().config.animation ?? { type: null, speed: 5, intensity: 5, reverse: false };
    await doc.update({ "flags.penumbra.pulseBefore": anim, "config.animation": { type: "pulse", speed: 4, intensity: 6, reverse: false } });
  }
}`
  },
  {
    name: "Penumbra: Gobo spin",
    img: "icons/svg/windmill.svg",
    command: `// Penumbra example: the light's gobo turns (a mirror ball, a rotating lantern). Run again to stop.
// Every client turns it from its own clock: no updates while it turns.
${LIGHTS}
const SPEED = 30;   // degrees per second (negative: the other way)
for (const doc of lights) {
  if (!doc.flags.penumbra?.gobo?.image || doc.flags.penumbra.gobo.image === "none") { ui.notifications.warn(\`\${doc.name || "Light"}: no gobo\`); continue; }
  await doc.update({ "flags.penumbra.gobo.spin": Number(doc.flags.penumbra.gobo.spin) ? 0 : SPEED });
}`
  },
  {
    name: "Penumbra: Gobo drift",
    img: "icons/svg/wind.svg",
    command: `// Penumbra example: the light's gobo slides (leaves in a breeze, clouds; round a lamp it runs outwards). Run again to stop.
// A spotlight's needs Tile on. Every client moves it from its own clock.
${LIGHTS}
const SPEED = 0.3, DIRECTION = 45;   // grid squares per second, towards (degrees: 0 east, 90 south)
for (const doc of lights) {
  if (!doc.flags.penumbra?.gobo?.image || doc.flags.penumbra.gobo.image === "none") { ui.notifications.warn(\`\${doc.name || "Light"}: no gobo\`); continue; }
  const on = Number(doc.flags.penumbra.gobo.drift);
  await doc.update({ "flags.penumbra.gobo.drift": on ? 0 : SPEED, "flags.penumbra.gobo.driftAngle": DIRECTION });
}`
  },
  {
    name: "Penumbra: Aim at target",
    img: "icons/svg/target.svg",
    command: `// Penumbra example: aim a spotlight at your targeted token (hover a token, press T) and follow it.
// Target another token and run it again to switch.
${LIGHTS}
const token = game.user.targets.first() ?? canvas.tokens.controlled[0];
if (!token) return ui.notifications.warn("Target a token first (hover it and press T).");
for (const doc of lights) {
  const id = doc.flags.penumbra?.spot?.targetId;
  const target = id ? doc.parent.lights.get(id) : null;
  if (!target) { ui.notifications.warn(\`\${doc.name}: not a spotlight\`); continue; }
  await target.update({ x: token.center.x, y: token.center.y, "flags.penumbra.spot.follow": token.id }, { penumbraSnap: true });
}`
  }
];

/**
 * One example macro (by name), created in the "Penumbra" folder if it isn't
 * there yet; its uuid. Presets use it to fill a light's Macro slot. GM.
 */
export async function exampleUuid(name) {
  const ex = EXAMPLES.find(e => e.name === name);
  if (!ex || !game.user?.isGM) return null;
  let macro = game.macros?.find(m => m.name === name);
  if (!macro) {
    let folder = game.folders?.find(f => f.type === "Macro" && f.name === "Penumbra");
    if (!folder) folder = await Folder.create({ name: "Penumbra", type: "Macro" });
    macro = await Macro.create({ name: ex.name, type: "script", img: ex.img, command: ex.command, folder: folder?.id });
  }
  return macro?.uuid ?? null;
}

/** Create the example macros in a "Penumbra" folder (missing ones only). GM. */
export async function installExamples() {
  if (!game.user?.isGM) return [];
  let folder = game.folders?.find(f => f.type === "Macro" && f.name === "Penumbra");
  if (!folder) folder = await Folder.create({ name: "Penumbra", type: "Macro" });
  const made = [];
  for (const ex of EXAMPLES) {
    if (game.macros?.find(m => m.name === ex.name)) continue;
    made.push(await Macro.create({ name: ex.name, type: "script", img: ex.img, command: ex.command, folder: folder?.id }));
  }
  ui.notifications?.info(made.length ? F("Installed", { n: made.length }) : L("AlreadyInstalled"));
  return made;
}

/** Run a light's macro (scope.light = the light's document). */
export async function run(lightOrDoc) {
  const doc = lightOrDoc?.document ?? lightOrDoc;
  const uuid = doc?.flags?.[MODULE_ID]?.macro;
  if (!uuid) return ui.notifications?.warn(L("None"));
  const macro = await fromUuid(uuid);
  if (!macro) return ui.notifications?.warn(L("Missing"));
  try { return await macro.execute({ light: doc }); }
  catch (err) { console.error(`${MODULE_ID} | macros | ${macro.name} failed`, err); ui.notifications?.error(F("Failed", { name: macro.name })); }
}

/** The dropped data, if it's a Macro: its uuid. */
function droppedMacro(event) {
  let data = null;
  try {
    const TE = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
    data = TE?.getDragEventData?.(event) ?? JSON.parse(event.dataTransfer?.getData("text/plain") || "null");
  } catch { data = null; }
  if (data?.type !== "Macro") return null;
  return data.uuid ?? (data.id ? `Macro.${data.id}` : null);
}

/** The Macro row: a drop slot showing the macro, ▶ run, ✕ clear, and Examples. */
export function buildRow(doc) {
  const row = document.createElement("div");
  row.className = "pn-macro-row";
  const btn = (cls, icon, tip) => `<button type="button" class="pn-icon-btn ${cls}" data-tooltip="${esc(L(tip))}" aria-label="${esc(L(tip))}"><i class="${icon}"></i></button>`;
  const paint = () => {
    const uuid = doc.flags?.[MODULE_ID]?.macro ?? null;
    const macro = uuid ? (globalThis.fromUuidSync?.(uuid) ?? null) : null;
    row.innerHTML = `<span class="pn-type-label">${L("Label")}</span>
      <div class="pn-macro-slot${uuid ? " pn-has" : ""}" data-tooltip="${esc(L("SlotHint"))}">
        ${macro ? `<img src="${esc(macro.img)}" alt=""><span>${esc(macro.name)}</span>` : uuid ? `<span class="pn-missing">${L("Missing")}</span>` : `<span class="pn-empty">${L("Drop")}</span>`}
      </div>
      ${uuid ? btn("pn-macro-run", "fa-solid fa-play", "RunHint") + btn("pn-macro-clear", "fa-solid fa-xmark", "ClearHint") : btn("pn-macro-examples", "fa-solid fa-wand-magic-sparkles", "ExamplesHint")}`;
    row.querySelector(".pn-macro-run")?.addEventListener("click", () => run(doc));
    row.querySelector(".pn-macro-clear")?.addEventListener("click", async () => { await doc.unsetFlag(MODULE_ID, "macro"); paint(); });
    row.querySelector(".pn-macro-examples")?.addEventListener("click", async () => { await installExamples(); ui.macros?.renderPopout?.(); });
  };
  row.addEventListener("dragover", ev => { ev.preventDefault(); row.classList.add("pn-drop"); });
  row.addEventListener("dragleave", () => row.classList.remove("pn-drop"));
  row.addEventListener("drop", async ev => {
    ev.preventDefault(); ev.stopPropagation();
    row.classList.remove("pn-drop");
    const uuid = droppedMacro(ev);
    if (!uuid) return ui.notifications?.warn(L("NotMacro"));
    await doc.update({ [`flags.${MODULE_ID}.macro`]: uuid });
    paint();
  });
  paint();
  return row;
}

export const _test = { droppedMacro };
