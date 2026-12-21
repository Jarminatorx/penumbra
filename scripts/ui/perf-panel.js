import { MODULE_ID } from "../core/ids.js";
import { FRAME_MS, frameReading, measureFrames } from "../host/schedule.js";

const REFRESH_MS = 1000;

const ms = value => (value === null || value === undefined ? "–" : value < 0.005 ? "0" : value.toFixed(2));
const rate = value => (value < 0.05 ? "0" : value.toFixed(1));
const megabytes = bytes => (bytes / 2 ** 20).toFixed(1);
const L = key => game.i18n.localize(`PENUMBRA.Perf.${key}`);
const F = (key, data) => game.i18n.format(`PENUMBRA.Perf.${key}`, data);
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/**
 * A reading as the panel's sections: `[{ title, note, head, rows }]`, every cell text. `reading` is
 * `{ frames, softShadows, failures }`: the schedule's frameReading(), Soft Shadows' perfReading() or null with the
 * feature off, and the count of reported failures.
 */
export function perfSections({ frames, softShadows, failures }) {
  const sections = [];
  const interval = frames?.interval, cost = frames?.cost;
  const script = interval ? frames.work.reduce((sum, work) => sum + work.msPerFrame, 0) : null;
  sections.push({
    title: L("Frame"), note: L("FrameNote"),
    rows: [
      [L("Interval"), interval ? F("IntervalValue", { mean: ms(interval.mean), p95: ms(interval.p95), worst: ms(interval.worst) }) : L("NoFrames")],
      [L("Rate"), interval ? F("RateValue", { fps: (1000 / interval.mean).toFixed(0), budget: FRAME_MS.toFixed(1) }) : "–"],
      [L("Cost"), cost ? F("IntervalValue", { mean: ms(cost.mean), p95: ms(cost.p95), worst: ms(cost.worst) }) : "–"],
      [L("Budget"), cost ? F("BudgetValue", { share: (100 * cost.mean / FRAME_MS).toFixed(0), budget: FRAME_MS.toFixed(1), over: cost.over, frames: cost.frames }) : "–"],
      [L("Script"), interval ? F("ScriptValue", { ms: ms(script), share: (100 * script / interval.mean).toFixed(0) }) : "–"]
    ]
  });
  sections.push({
    title: L("Work"), note: L("WorkNote"),
    head: [L("WorkId"), L("PerFrame"), L("PerRun"), L("Worst"), L("Runs")],
    rows: [...(frames?.work ?? [])].sort((a, b) => b.msPerFrame - a.msPerFrame)
      .map(work => [work.slot ? `${work.id} (${work.slot})` : work.id, ms(work.msPerFrame), ms(work.msPerRun), ms(work.worst), String(work.runs)])
  });
  if (softShadows) {
    const { masks, walls } = softShadows;
    sections.push({
      title: L("Masks"),
      rows: [
        [L("MaskDraws"), F("PerSecond", { n: rate(masks.drawnPerSec) })],
        [L("MaskDeferred"), F("PerSecond", { n: rate(masks.deferredPerSec) })],
        [L("MaskMemory"), F("MemoryValue", { mb: megabytes(masks.bytes), budget: megabytes(masks.budgetBytes), lights: masks.lights, largest: masks.largest })],
        [L("MaskDensity"), masks.texelFactor > 1 ? F("DensityCut", { factor: masks.texelFactor.toFixed(2) }) : L("DensityFull")],
        [L("WallCaches"), F("CacheValue", { hits: rate(walls.hitsPerSec), misses: rate(walls.missesPerSec), builds: walls.builds })]
      ]
    });
  }
  sections.push({ title: L("Failures"), rows: [[L("FailureCount"), failures ? F("FailureValue", { n: failures }) : L("None")]] });
  return sections;
}

function sectionHtml({ title, note, head, rows }) {
  const cells = (row, tag) => row.map(cell => `<${tag}>${escapeHtml(cell)}</${tag}>`).join("");
  return `<section><h3>${escapeHtml(title)}</h3>${note ? `<p class="hint">${escapeHtml(note)}</p>` : ""}<table>`
    + `${head ? `<thead><tr>${cells(head, "th")}</tr></thead>` : ""}<tbody>${rows.map(row => `<tr>${cells(row, "td")}</tr>`).join("")}</tbody></table></section>`;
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
 * softShadows answers Soft Shadows' reading or null with the feature off. Timing runs only while the panel is open.
 */
export function openPerfPanel(sources) {
  if (panel) { panel.bringToFront(); return panel; }
  const read = () => ({ frames: frameReading(), softShadows: sources.softShadows(), failures: sources.failures() });

  class PerfPanel extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: `${MODULE_ID}-perf`, classes: ["penumbra-perf"],
      window: { title: "PENUMBRA.Perf.Title", icon: "fa-solid fa-gauge-high", resizable: true },
      position: { width: 440, height: "auto" },
      actions: { copy() { game.clipboard.copyPlainText(JSON.stringify(this.reading, null, 2)); ui.notifications.info(L("Copied")); } }
    };

    reading = null;
    #timer = null;

    async _renderHTML() {
      const root = document.createElement("div");
      root.innerHTML = `${perfSections(this.reading).map(sectionHtml).join("")}<footer><button type="button" data-action="copy">${escapeHtml(L("Copy"))}</button></footer>`;
      return root;
    }

    _replaceHTML(result, content) {
      content.replaceChildren(result);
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
