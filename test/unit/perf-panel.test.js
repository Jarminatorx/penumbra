import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, test } from "vitest";

const strings = JSON.parse(readFileSync(new URL("../../lang/en.json", import.meta.url), "utf8"));
globalThis.game = {
  i18n: {
    localize: key => strings[key] ?? key,
    format: (key, data) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (whole, name) => data[name])
  }
};

const { perfView } = await import("../../scripts/ui/perf-panel.js");

const frames = {
  ms: 1000, frames: 60,
  interval: { mean: 16.7, p95: 18.25, worst: 33.4 },
  cost: { mean: 8.34, p95: 9.6, worst: 21.5, frames: 60, over: 1 },
  work: [
    { id: "volumes.air", slot: "update", msPerFrame: 0.8, msPerRun: 0.8, worst: 1.9, runs: 60 },
    { id: "softShadows.masks", slot: "draw", msPerFrame: 2.5, msPerRun: 2.5, worst: 6.1, runs: 60 },
    { id: "bounce.plan", slot: null, msPerFrame: 0.2, msPerRun: 12, worst: 12, runs: 1 }
  ]
};
const softShadows = {
  masks: { drawnPerSec: 12.34, deferredPerSec: 0, unchangedPerSec: 3, lights: 40, bytes: 48 * 2 ** 20, largest: 1920, budgetBytes: 64 * 2 ** 20, texelFactor: 1 },
  walls: { hitsPerSec: 80.04, missesPerSec: 0.5, builds: 3 }
};
const values = items => Object.fromEntries(items.map(({ text, value }) => [text, value]));
const rows = table => table.rows.map(({ text, values: cells }) => [text, ...cells]);
const warned = items => items.filter(({ warn }) => warn).map(({ text }) => text);

describe("the performance panel", () => {
  const view = perfView({ frames, softShadows, failures: 0 });

  test("the headline: rate, the share of the 60 fps budget used, Penumbra's share of it, frames over it", () => {
    expect(values(view.stats)).toEqual({ fps: "60", "budget used": "50%", "by Penumbra": "21%", "frames over": "1 / 60" });
    expect(warned(view.stats)).toEqual(["frames over"]);
  });
  test("a mean frame over the budget is marked", () => {
    const slow = { ...frames, cost: { ...frames.cost, mean: 20 } };
    expect(warned(perfView({ frames: slow, softShadows, failures: 0 }).stats)).toEqual(["budget used", "frames over"]);
  });
  test("the times: the whole frame, Penumbra's part, then its pieces by plain name, costliest first", () => {
    expect(rows(view.times)).toEqual([
      ["Between frames", "16.70", "33.40"], ["Whole frame", "8.34", "21.50"], ["Penumbra's part", "3.50", ""],
      ["Soft shadows", "2.50", "6.10"], ["Volumetric air", "0.80", "1.90"], ["Bounce, new plan", "0.20", "12.00"]
    ]);
    expect(view.times.rows.at(-1)).toMatchObject({ part: true, tip: "Done 1× in the last second, 12.00 ms each time. In the code: bounce.plan." });
  });
  test("work that costs next to nothing keeps one order from second to second", () => {
    const order = (air, masks) => perfView({ frames: { ...frames, work: [{ ...frames.work[0], msPerFrame: air }, { ...frames.work[1], msPerFrame: masks }] }, softShadows: null, failures: 0 })
      .times.rows.slice(3).map(({ text }) => text);
    expect(order(0.01, 0.03)).toEqual(["Soft shadows", "Volumetric air"]);
    expect(order(0.03, 0.01)).toEqual(["Soft shadows", "Volumetric air"]);
  });
  test("every piece of scheduled work has a plain name", () => {
    const scripts = new URL("../../scripts/", import.meta.url);
    const source = readdirSync(scripts, { recursive: true }).filter(f => f.endsWith(".js") && !f.endsWith("schedule.js")).map(f => readFileSync(new URL(f, scripts), "utf8")).join("\n");
    const ids = [...source.matchAll(/\b(?:everyFrame\("\w+", |nextFrame\(|later\()"([\w.]+)"/g)].map(([, id]) => id);
    expect(ids.length).toBeGreaterThan(15);
    expect(ids.filter(id => !strings[`PENUMBRA.Perf.Work.${id}`])).toEqual([]);
  });
  test("the masks: memory, detail, lights, draws and the wall cache's hits", () => {
    expect(values(view.facts.items)).toEqual({ Memory: "48 / 64 MB", Detail: "Full", Lights: "40", Largest: "1920 px", Drawn: "12.3 /s", "Cache hits": "99%" });
    expect(warned(view.facts.items)).toEqual([]);
  });
  test("masks over the budget show how much coarser they got, and draws put off show when there are some", () => {
    const busy = { masks: { ...softShadows.masks, texelFactor: 1.414, deferredPerSec: 3 }, walls: { hitsPerSec: 0, missesPerSec: 0, builds: 3 } };
    const { items } = perfView({ frames, softShadows: busy, failures: 0 }).facts;
    expect(values(items)).toMatchObject({ Detail: "1.41× coarser", Drawn: "12.3 /s, 3.0 put off", "Cache hits": "–" });
    expect(warned(items)).toEqual(["Detail"]);
  });
  test("failures show their count and where to look", () => {
    expect(view.failures).toMatchObject({ text: "No failures", warn: false });
    const { failures } = perfView({ frames, softShadows, failures: 2 });
    expect(failures).toMatchObject({ text: "Failures: 2", warn: true });
    expect(failures.tip).toContain("api.status().failures");
  });
  test("with Soft Shadows off there is no mask section", () => {
    expect(perfView({ frames, softShadows: null, failures: 0 }).facts).toBeNull();
  });
  test("a second with no frame drawn shows dashes", () => {
    const idle = perfView({ frames: { ms: 1000, frames: 0, interval: null, cost: null, work: [] }, softShadows: null, failures: 0 });
    expect(Object.values(values(idle.stats))).toEqual(["–", "–", "–", "–"]);
    expect(rows(idle.times)).toEqual([["Between frames", "–", "–"], ["Whole frame", "–", "–"], ["Penumbra's part", "–", ""]]);
  });
  test("every string the panel uses is in the language file", () => {
    expect(JSON.stringify([view, perfView({ frames, softShadows, failures: 2 })])).not.toContain("PENUMBRA.");
  });
});
