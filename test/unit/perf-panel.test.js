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
  test("the times: the whole frame, Penumbra's part, then its effects by plain name", () => {
    expect(rows(view.times)).toEqual([
      ["Between frames", "16.70", "33.40"], ["Whole frame", "8.34", "21.50"], ["Penumbra's part", "3.50", ""],
      ["Soft shadows", "2.50", "6.10"], ["Volumetric air", "0.80", "1.90"], ["Bounce light", "0.20", "12.00"]
    ]);
  });
  test("one row sums an effect's pieces, and its tooltip lists them", () => {
    const work = [...frames.work, { id: "softShadows.viewRefit", slot: null, msPerFrame: 0.7, msPerRun: 21, worst: 22.8, runs: 2 }];
    const row = perfView({ frames: { ...frames, work }, softShadows, failures: 0 }).times.rows.find(({ text }) => text === "Soft shadows");
    expect(row).toMatchObject({ values: ["3.20", "22.80"], tip: "In the last second: softShadows.masks 60×, 2.50 ms each; softShadows.viewRefit 2×, 21.00 ms each." });
  });
  test("Soft Shadows leads whatever it costs, and effects that cost next to nothing keep one order", () => {
    const order = (air, masks, plan) => perfView({ frames: { ...frames, work: frames.work.map((piece, i) => ({ ...piece, msPerFrame: [air, masks, plan][i] })) }, softShadows, failures: 0 })
      .times.rows.slice(3).map(({ text }) => text);
    expect(order(0.8, 0, 0.01)).toEqual(["Soft shadows", "Volumetric air", "Bounce light"]);
    expect(order(0.03, 0, 0.01)).toEqual(["Soft shadows", "Bounce light", "Volumetric air"]);
    expect(order(0.01, 0, 0.03)).toEqual(["Soft shadows", "Bounce light", "Volumetric air"]);
  });
  test("every effect with scheduled work has a plain name", () => {
    const scripts = new URL("../../scripts/", import.meta.url);
    const source = readdirSync(scripts, { recursive: true }).filter(f => f.endsWith(".js") && !f.endsWith("schedule.js")).map(f => readFileSync(new URL(f, scripts), "utf8")).join("\n");
    const ids = [...source.matchAll(/\b(?:everyFrame\("\w+", |nextFrame\(|later\()"([\w.]+)"/g)].map(([, id]) => id);
    expect(ids.length).toBeGreaterThan(15);
    expect(ids.filter(id => !strings[`PENUMBRA.Perf.Effect.${id.split(".")[0]}`])).toEqual([]);
  });
  test("Soft Shadows says it is on, for how many lights, with its memory, detail and draws", () => {
    expect(view.softShadows.state).toMatchObject({ text: "On, 40 lights", warn: false });
    expect(values(view.softShadows.items)).toEqual({ Memory: "48 / 64 MB", Detail: "Full", Redrawn: "12.3 /s", Largest: "1920 px" });
    expect(warned(view.softShadows.items)).toEqual([]);
    const lit = lights => perfView({ frames, softShadows: { ...softShadows, masks: { ...softShadows.masks, lights } }, failures: 0 }).softShadows.state.text;
    expect([lit(1), lit(0)]).toEqual(["On, 1 light", "On, no lights"]);
  });
  test("Soft Shadows switched off is marked, with no figures", () => {
    const { state, items } = perfView({ frames, softShadows: null, failures: 0 }).softShadows;
    expect(state).toMatchObject({ text: "Off", warn: true });
    expect(items).toEqual([]);
  });
  test("masks over the budget show how much coarser they got, and draws put off show when there are some", () => {
    const busy = { ...softShadows, masks: { ...softShadows.masks, texelFactor: 1.414, deferredPerSec: 3 } };
    const { items } = perfView({ frames, softShadows: busy, failures: 0 }).softShadows;
    expect(values(items)).toMatchObject({ Detail: "1.41× coarser", Redrawn: "12.3 /s, 3.0 put off" });
    expect(warned(items)).toEqual(["Detail"]);
  });
  test("failures show their count and where to look", () => {
    expect(view.failures).toMatchObject({ text: "No failures", warn: false });
    const { failures } = perfView({ frames, softShadows, failures: 2 });
    expect(failures).toMatchObject({ text: "Failures: 2", warn: true });
    expect(failures.tip).toContain("api.status().failures");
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
