import { MODULE_ID } from "../../core/ids.js";
import { failures } from "../../core/report.js";
import * as softShadows from "../../effects/soft-shadows/index.js";
import { defineFeature, isRunning } from "../../host/lifecycle/feature.js";
import { FRAME_MS, frameReading, measureFrames } from "../../host/frame/schedule.js";

const REFRESH_MS = 1000;

const known = value => value !== null && value !== undefined;
const tenths = value => (value === 0 ? "0" : value < 0.05 ? "<0.1" : value.toFixed(1));
/** Milliseconds as the panel gives every time: one decimal. */
const ms = value => (known(value) ? tenths(value) : "–");
const rate = value => (value < 0.05 ? "0" : value.toFixed(1));
const megabytes = bytes => Number((bytes / 2 ** 20).toFixed(1));
const L = key => game.i18n.localize(`PENUMBRA.Perf.${key}`);
const F = (key, data) => game.i18n.format(`PENUMBRA.Perf.${key}`, data);
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** A label with its explanation, which the panel shows on hover. */
const named = key => ({ text: L(key), tip: L(`${key}Tip`) });

// The total of the figures on show, so that the two parts add up to it as they read.
const shownTotal = ({ rest, own }) => (rest && own ? Number(rest.mean.toFixed(1)) + Number(own.mean.toFixed(1)) : null);

function frameStats({ interval, cost, rest, own }) {
  return [
    { ...named("Rate"), value: interval ? (1000 / interval.mean).toFixed(0) : "–" },
    { ...named("Foundry"), value: ms(rest?.mean), unit: "ms" },
    { ...named("Penumbra"), value: ms(own?.mean), unit: "ms" },
    { ...named("Total"), value: ms(shownTotal({ rest, own })), unit: "ms", warn: cost?.mean > FRAME_MS }
  ];
}

const slowFrames = cost => [
  { ...named("Limit"), value: F("Ms", { ms: FRAME_MS.toFixed(1) }) },
  { ...named("SlowFrames"), value: cost ? F("SlowFramesValue", { n: cost.over, frames: cost.frames }) : "–", warn: cost?.over > 0 }
];

/** The schedule's work summed by effect, the part of its id before the dot: `[{ effect, msPerFrame, worst, pieces }]`. */
function byEffect(work) {
  const effects = new Map();
  for (const piece of work) {
    const effect = piece.id.split(".")[0];
    const sum = effects.get(effect) ?? { effect, msPerFrame: 0, worst: 0, pieces: [] };
    effects.set(effect, { effect, msPerFrame: sum.msPerFrame + piece.msPerFrame, worst: Math.max(sum.worst, piece.worst), pieces: [...sum.pieces, piece] });
  }
  return [...effects.values()];
}

// Soft Shadows leads whatever it costs. Effects that cost about the same keep one order, so rows hold still from one second to the next.
const inOrder = (a, b) => (b.effect === "softShadows") - (a.effect === "softShadows")
  || Math.round(10 * b.msPerFrame) - Math.round(10 * a.msPerFrame) || a.effect.localeCompare(b.effect);

const piecesText = pieces => pieces.map(({ id, runs, msPerRun }) => F("Piece", { id, runs, ms: ms(msPerRun) })).join("; ");

/** Foundry's time in a frame, Penumbra's, each of Penumbra's effects, and the total. */
function frameTimes({ cost, rest, own, work }) {
  return [
    { ...named("Foundry"), values: [ms(rest?.mean), ms(rest?.worst)] },
    { ...named("Penumbra"), values: [ms(own?.mean), ms(own?.worst)] },
    ...byEffect(work).sort(inOrder).map(({ effect, msPerFrame, worst, pieces }) => ({
      text: L(`Effect.${effect}`), tip: F("EffectTip", { pieces: piecesText(pieces) }), values: [ms(msPerFrame), ms(worst)], kind: "part"
    })),
    { ...named("Total"), values: [ms(shownTotal({ rest, own })), ms(cost?.worst)], kind: "total" }
  ];
}

const lightsText = lights => (lights === 0 ? L("OnNoLights") : lights === 1 ? L("OnOneLight") : F("OnLights", { n: lights }));

/** Soft Shadows' state, with its figures while it is on. */
function softShadowsView(reading) {
  if (!reading) return { ...named("Masks"), state: { text: L("Off"), tip: L("OffTip"), warn: true }, items: [] };
  return { ...named("Masks"), state: { text: lightsText(reading.masks.lights), tip: L("OnTip"), warn: false }, items: maskFacts(reading.masks) };
}

function maskFacts(masks) {
  return [
    { ...named("MaskMemory"), value: F("MemoryValue", { mb: megabytes(masks.bytes), budget: megabytes(masks.budgetBytes) }) },
    { ...named("MaskDensity"), value: masks.texelFactor > 1 ? F("DensityCut", { factor: masks.texelFactor.toFixed(2) }) : L("DensityFull"), warn: masks.texelFactor > 1 },
    { ...named("MaskDraws"), value: F(masks.deferredPerSec >= 0.05 ? "DrawsPutOff" : "PerSecond", { n: rate(masks.drawnPerSec), off: rate(masks.deferredPerSec) }) },
    { ...named("MaskLargest"), value: F("LargestValue", { px: masks.largest }) }
  ];
}

/**
 * A reading as what the panel shows, every value text: `{ stats, softShadows, times, limits, failures }`. `reading` is
 * `{ frames, softShadows, failures }`: the schedule's frameReading(), Soft Shadows' perfReading() or null when it
 * is off for the world or this client, and the count of reported failures.
 */
export function perfView({ frames, softShadows, failures }) {
  const reading = frames ?? { work: [] };
  return {
    stats: frameStats(reading),
    times: { ...named("Times"), head: [named("Average"), named("Slowest")], rows: frameTimes(reading) },
    limits: slowFrames(reading.cost),
    softShadows: softShadowsView(softShadows),
    failures: failures ? { text: F("FailureCount", { n: failures }), tip: L("FailureTip"), warn: true } : { ...named("NoFailures"), warn: false }
  };
}

const tipped = (tag, { text, tip }) => `<${tag} data-tooltip-text="${escapeHtml(tip)}">${escapeHtml(text)}</${tag}>`;
const heading = ({ text, tip }) => `${escapeHtml(text)} <i class="fa-regular fa-circle-question" data-tooltip-text="${escapeHtml(tip)}"></i>`;
const mark = (name, on) => `class="${on ? name : ""}"`;

function tableHtml({ head, rows, ...title }) {
  const row = ({ values, kind = "", ...label }) => `<tr class="${kind}">${tipped("th", label)}${values.map(value => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`;
  return `<table><thead><tr><th>${heading(title)}</th>${head.map(cell => tipped("th", cell)).join("")}</tr></thead><tbody>${rows.map(row).join("")}</tbody></table>`;
}

/** What other code added: a list to choose from with its button, or a button alone. */
function extraHtml({ text, tip, label, groups }, i) {
  const press = disabled => `<button type="button" data-action="extra" data-index="${i}" data-tooltip-text="${escapeHtml(tip)}"${disabled ? " disabled" : ""}>${escapeHtml(text)}</button>`;
  if (!groups) return press(false);
  const option = ({ value, text: name }) => `<option value="${escapeHtml(value)}">${escapeHtml(name)}</option>`;
  const list = groups.map(group => `<optgroup label="${escapeHtml(group.label)}">${group.options.map(option).join("")}</optgroup>`).join("");
  return `<div class="picker"><label>${escapeHtml(label)} <select data-index="${i}">${list}</select></label>${press(!groups.length)}</div>`;
}

function viewHtml({ stats, softShadows, times, limits, failures }, extras) {
  const pair = ({ value, unit, warn, ...label }) => `<div ${mark("warn", warn)}>${tipped("dt", label)}<dd>${escapeHtml(value)}${unit ? ` <small>${unit}</small>` : ""}</dd></div>`;
  const { state } = softShadows;
  return `<dl class="stats">${stats.map(pair).join("")}</dl>`
    + `<section><h3><span>${heading(softShadows)}</span><span ${mark("warn", state.warn)}>${tipped("span", state)}</span></h3><dl class="facts">${softShadows.items.map(pair).join("")}</dl></section>`
    + `${tableHtml(times)}<dl class="facts">${limits.map(pair).join("")}</dl>`
    + extras.map(extraHtml).join("")
    + `<footer><span ${mark("warn", failures.warn)}>${tipped("span", failures)}</span>`
    + `<button type="button" data-action="copy">${escapeHtml(L("Copy"))}</button></footer>`;
}

/** Bring `old` up to date with `fresh`, keeping its elements: a tooltip closes when the element under the pointer goes. */
function updateNode(old, fresh) {
  if (old.isEqualNode(fresh)) return;
  if (old.nodeName !== fresh.nodeName || old.childNodes.length !== fresh.childNodes.length) return old.replaceWith(fresh);
  if (old.nodeType === Node.TEXT_NODE) { old.data = fresh.data; return; }
  for (const { name, value } of fresh.attributes) old.setAttribute(name, value);
  if (!fresh.hasAttribute("disabled")) old.removeAttribute("disabled");
  const next = [...fresh.childNodes];
  [...old.childNodes].forEach((child, i) => updateNode(child, next[i]));
}

let panel = null;

const SOURCES = {
  softShadows: () => (isRunning("softShadows") && game.settings.get(MODULE_ID, "softShadows.thisClient") ? softShadows.perfReading() : null),
  failures: () => failures().length
};

// Puts a button that opens the panel under the Debug setting in Foundry's settings window.
function init(host) {
  host.on("renderSettingsConfig", (app, element) => {
    const root = element instanceof HTMLElement ? element : element[0];
    const group = root.querySelector(`[name="${MODULE_ID}.general.debug"]`)?.closest(".form-group");
    // The window renders its parts separately; a render without Penumbra's settings has no place for the button.
    if (!group || root.querySelector(".penumbra-perf-open")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "penumbra-perf-open";
    button.textContent = L("Open");
    button.addEventListener("click", () => openPerfPanel());
    group.after(button);
  });
}

/**
 * Buttons other code adds to the panel: a "penumbraPerfButtons" listener pushes `{ text, tip, onClick }`. With a `label`
 * and `groups` (`[{ label, options: [{ value, text }] }]`) the button gets a list, and onClick the value chosen. The
 * groups may be filled in later: the panel reads them each time it draws.
 */
function addedButtons() {
  const buttons = [];
  Hooks.callAll("penumbraPerfButtons", buttons);
  return buttons;
}

/** Opens the performance panel, or brings the open one forward. Timing runs only while the panel is open. */
function openPerfPanel() {
  if (panel) { panel.bringToFront(); return panel; }
  const read = () => ({ frames: frameReading(), softShadows: SOURCES.softShadows(), failures: SOURCES.failures() });

  class PerfPanel extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: `${MODULE_ID}-perf`, classes: ["penumbra-perf"],
      window: { title: "PENUMBRA.Perf.Title", icon: "fa-solid fa-gauge-high", resizable: true },
      position: { width: 420, height: "auto" },
      actions: {
        copy() { game.clipboard.copyPlainText(JSON.stringify(this.reading, null, 2)); ui.notifications.info(L("Copied")); },
        extra(event, target) {
          const { index } = target.dataset;
          return this.extraButtons[Number(index)].onClick(this.element.querySelector(`select[data-index="${index}"]`)?.value);
        }
      }
    };

    extraButtons = addedButtons();

    reading = null;
    #timer = null;

    async _renderHTML() {
      const root = document.createElement("div");
      root.dataset.tooltipDirection = "LEFT";
      root.innerHTML = viewHtml(perfView(this.reading), this.extraButtons);
      return root;
    }

    _replaceHTML(result, content) {
      if (content.firstElementChild) updateNode(content.firstElementChild, result);
      else content.replaceChildren(result);
    }

    async _preFirstRender(context, options) {
      await super._preFirstRender(context, options);
      measureFrames(true);
      this.reading = read();
      this.#timer = setInterval(() => { this.reading = read(); this.render(); }, REFRESH_MS);
    }

    _onClose(options) {
      super._onClose(options);
      clearInterval(this.#timer);
      measureFrames(false);
      panel = null;
    }
  }

  panel = new PerfPanel();
  panel.render({ force: true });
  return panel;
}

export const feature = defineFeature({ id: "perf", init, ready: () => ({ open: () => openPerfPanel() }) });
