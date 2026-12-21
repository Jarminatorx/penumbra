import { MODULE_ID } from "../core/ids.js";
import { FRAME_MS, frameReading, measureFrames } from "../host/schedule.js";

const REFRESH_MS = 1000;

const ms = value => (value === null || value === undefined ? "–" : value < 0.005 ? "0" : value.toFixed(2));
const rate = value => (value < 0.05 ? "0" : value.toFixed(1));
const megabytes = bytes => Number((bytes / 2 ** 20).toFixed(1));
const percent = share => `${(100 * share).toFixed(0)}%`;
const L = key => game.i18n.localize(`PENUMBRA.Perf.${key}`);
const F = (key, data) => game.i18n.format(`PENUMBRA.Perf.${key}`, data);
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** A label with its explanation, which the panel shows on hover. */
const named = key => ({ text: L(key), tip: L(`${key}Tip`) });

const scriptMs = work => work.reduce((sum, { msPerFrame }) => sum + msPerFrame, 0);

function frameStats({ interval, cost, work }) {
  return [
    { ...named("Rate"), value: interval ? (1000 / interval.mean).toFixed(0) : "–" },
    { ...named("Budget"), value: cost ? percent(cost.mean / FRAME_MS) : "–", warn: cost?.mean > FRAME_MS },
    { ...named("Share"), value: interval ? percent(scriptMs(work) / FRAME_MS) : "–" },
    { ...named("Over"), value: cost ? `${cost.over} / ${cost.frames}` : "–", warn: cost?.over > 0 }
  ];
}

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

/** The whole frame, Penumbra's part of it, then each effect in that part. */
function frameTimes({ interval, cost, work }) {
  return [
    { ...named("Interval"), values: [ms(interval?.mean), ms(interval?.worst)] },
    { ...named("Cost"), values: [ms(cost?.mean), ms(cost?.worst)] },
    { ...named("Script"), values: [interval ? ms(scriptMs(work)) : "–", ""] },
    ...byEffect(work).sort(inOrder).map(({ effect, msPerFrame, worst, pieces }) => ({
      text: L(`Effect.${effect}`), tip: F("EffectTip", { pieces: piecesText(pieces) }), values: [ms(msPerFrame), ms(worst)], part: true
    }))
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
 * A reading as what the panel shows, every value text: `{ stats, softShadows, times, failures }`. `reading` is
 * `{ frames, softShadows, failures }`: the schedule's frameReading(), Soft Shadows' perfReading() or null when it
 * is off for the world or this client, and the count of reported failures.
 */
export function perfView({ frames, softShadows, failures }) {
  const { interval, cost, work } = frames ?? { work: [] };
  return {
    stats: frameStats({ interval, cost, work }),
    times: { ...named("Times"), head: [named("Average"), named("Slowest")], rows: frameTimes({ interval, cost, work }) },
    softShadows: softShadowsView(softShadows),
    failures: failures ? { text: F("FailureCount", { n: failures }), tip: L("FailureTip"), warn: true } : { ...named("NoFailures"), warn: false }
  };
}

const tipped = (tag, { text, tip }) => `<${tag} data-tooltip-text="${escapeHtml(tip)}">${escapeHtml(text)}</${tag}>`;
const heading = ({ text, tip }) => `${escapeHtml(text)} <i class="fa-regular fa-circle-question" data-tooltip-text="${escapeHtml(tip)}"></i>`;
const mark = (name, on) => `class="${on ? name : ""}"`;

function tableHtml({ head, rows, ...title }) {
  const row = ({ values, part, ...label }) => `<tr ${mark("part", part)}>${tipped("th", label)}${values.map(value => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`;
  return `<table><thead><tr><th>${heading(title)}</th>${head.map(cell => tipped("th", cell)).join("")}</tr></thead><tbody>${rows.map(row).join("")}</tbody></table>`;
}

function viewHtml({ stats, softShadows, times, failures }) {
  const pair = ({ value, warn, ...label }) => `<div ${mark("warn", warn)}>${tipped("dt", label)}<dd>${escapeHtml(value)}</dd></div>`;
  const { state } = softShadows;
  return `<dl class="stats">${stats.map(pair).join("")}</dl>`
    + `<section><h3><span>${heading(softShadows)}</span><span ${mark("warn", state.warn)}>${tipped("span", state)}</span></h3><dl class="facts">${softShadows.items.map(pair).join("")}</dl></section>`
    + tableHtml(times)
    + `<footer><span ${mark("warn", failures.warn)}>${tipped("span", failures)}</span><button type="button" data-action="copy">${escapeHtml(L("Copy"))}</button></footer>`;
}

/** Bring `old` up to date with `fresh`, keeping its elements: a tooltip closes when the element under the pointer goes. */
function updateNode(old, fresh) {
  if (old.isEqualNode(fresh)) return;
  if (old.nodeName !== fresh.nodeName || old.childNodes.length !== fresh.childNodes.length) return old.replaceWith(fresh);
  if (old.nodeType === Node.TEXT_NODE) { old.data = fresh.data; return; }
  for (const { name, value } of fresh.attributes) old.setAttribute(name, value);
  const next = [...fresh.childNodes];
  [...old.childNodes].forEach((child, i) => updateNode(child, next[i]));
}

let panel = null;

/** Puts a button that opens the panel under the Debug setting in Foundry's settings window. */
export function installPerfButton(sources) {
  Hooks.on("renderSettingsConfig", (app, element) => {
    const root = element instanceof HTMLElement ? element : element[0];
    const group = root.querySelector(`[name="${MODULE_ID}.general.debug"]`)?.closest(".form-group");
    // The window renders its parts separately; a render without Penumbra's settings has no place for the button.
    if (!group || root.querySelector(".penumbra-perf-open")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "penumbra-perf-open";
    button.textContent = L("Open");
    button.addEventListener("click", () => openPerfPanel(sources));
    group.after(button);
  });
}

/**
 * Opens the performance panel, or brings the open one forward. `sources` is `{ softShadows(), failures() }`:
 * softShadows answers Soft Shadows' reading, or null when it is off. Timing runs only while the panel is open.
 */
export function openPerfPanel(sources) {
  if (panel) { panel.bringToFront(); return panel; }
  const read = () => ({ frames: frameReading(), softShadows: sources.softShadows(), failures: sources.failures() });

  class PerfPanel extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: `${MODULE_ID}-perf`, classes: ["penumbra-perf"],
      window: { title: "PENUMBRA.Perf.Title", icon: "fa-solid fa-gauge-high", resizable: true },
      position: { width: 420, height: "auto" },
      actions: { copy() { game.clipboard.copyPlainText(JSON.stringify(this.reading, null, 2)); ui.notifications.info(L("Copied")); } }
    };

    reading = null;
    #timer = null;

    async _renderHTML() {
      const root = document.createElement("div");
      root.dataset.tooltipDirection = "LEFT";
      root.innerHTML = viewHtml(perfView(this.reading));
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
